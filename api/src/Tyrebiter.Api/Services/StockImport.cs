using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Stock uploads and dealer feeds (migration 77; register section 31), the way the reference site's dealer tool takes a dealer's
/// stock. A file (uploaded, sent by the dealer's software with its key, or read from the address the software keeps it
/// at) is read and checked (Words/Stock.cs, with List an item's own rules), compared with the business's listings from
/// its files, and the result decided: the listings to take down, then to change, then to add. That's started as a
/// stock_imports row and applied in order, recorded as it goes, as long as the request allows; the clock carries on with
/// anything left. New listings' photos are fetched on the clock (<see cref="PhotosAsync"/>), and each goes live once its
/// photos are in. A row's video (migration 126) is checked with YouTube as one added by hand is, then put on. A feed never
/// takes down more than half its listings (more than 5): that's left for a person.
/// </summary>
public sealed class StockImport(Db db, IMediaStore media, IWebFetch web, IVideoCheck videos, ILogger<StockImport> log)
{
    private int kicked;

    private static double NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>stock_store(): the business, its package, its stock settings and what stops it, if anything; whether background
    /// checks are on (migration 157), so a vehicle added without a plate or VIN is told what it's missing; and how its
    /// prices can show (migration 164).</summary>
    public async Task<JsonObject> StoreAsync(Guid seller, CancellationToken ct = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select (stock_store($1, $2) || jsonb_build_object('checks', (background_state()->>'on')::boolean, 'price_ways', to_jsonb(seller_price_ways($1))))::text",
            [seller, ListItem.TermsVersion], ct) ?? "{}") as JsonObject ?? [];

    private async Task<JsonNode?> CallAsync(string sql, object?[] args, CancellationToken ct = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, ct) ?? "null");

    // -----------------------------------------------------------------------------------------------------------------
    // Deciding what a file changes
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// What the file changes, worked out from the business's open listings from its files (<paramref name="current"/>,
    /// stock_current()) and the stock numbers it can't list again (<paramref name="ended"/>, stock_ended()): the actions
    /// (take down, change, add, in that order), the problems by row, the counts, and lists to show. With
    /// <paramref name="feed"/>, listings left out of it come down only while that's half of them or fewer (or 5).
    /// </summary>
    public static JsonObject Decide(Stock.StockFile file, JsonObject store, JsonArray current, JsonObject ended, bool removeMissing, bool feed, double now,
        JsonArray? templates = null, bool shop = false)
    {
        var place = store["settings"] as JsonObject;
        // the business's shipping templates, by name, for the rows that name one (migration 92)
        var byName = Stock.Templates(templates);
        // how its prices can show (migration 164): plus GST only while its stock settings say it's registered for it too
        var can = (store["price_ways"] as JsonArray ?? []).Select((x) => Js.String(x))
            .Where((x) => x != PriceWays.PlusGst || Js.Truthy(place?["gst"])).ToArray();
        var open = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var l in current.OfType<JsonObject>())
            if (l["stock_ref"] is JsonValue v) open.TryAdd(v.GetValue<string>().ToLowerInvariant(), l);
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        var downs = new List<JsonObject>();
        var changes = new List<JsonObject>();
        var adds = new List<JsonObject>();
        var problems = new JsonArray();
        int same = 0, skipped = 0;
        foreach (var r in file.Rows)
        {
            var key = r.Ref.ToLowerInvariant();
            open.TryGetValue(key, out var lot);
            var was = lot is null ? null : ListItem.FormFromRow(lot);
            // a listing keeps the way it shows its price already, whatever happens to the package
            var ways = lot is not null && PriceWays.Special(lot["price_type"]) ? [.. can, Js.String(lot["price_type"])] : can;
            var form = Stock.Form(r, was, place, byName, ways);
            var title = form.S("title") is { Length: > 0 } t ? t : r.Ref;
            void Problem(string why) => problems.Add(new JsonObject { ["n"] = r.Line, ["ref"] = r.Ref, ["title"] = title, ["why"] = why });
            // its video (migration 126): a cell that isn't a YouTube link leaves the listing's video as it is, and says so
            var video = Stock.Video(r);
            void NoteVideo()
            {
                if (video is { Bad: true })
                    problems.Add(new JsonObject { ["n"] = r.Line, ["ref"] = r.Ref, ["title"] = title, ["why"] = Stock.Words("video.bad"), ["note"] = true });
            }
            if (key.Length > 0 && seen.TryGetValue(key, out var first))
            {
                Problem(Stock.Words("sameRef", ("row", first.ToString(CultureInfo.InvariantCulture))));
                continue;
            }
            if (key.Length > 0) seen[key] = r.Line;
            var status = Stock.Status(r);
            if (status.Length > 0 && key.Length > 0)
            {
                if (lot is not null) downs.Add(Action("down", r.Line, r.Ref, Title(lot, r.Ref), lot, sold: status == "sold"));
                else skipped++;
                continue;
            }
            // parts or gear with none left come down, as the reference site's stock level of 0 (a file can list it again)
            var parts = ListItem.IsParts(form.S("category"));
            if (parts && key.Length > 0 && r.Cells.TryGetValue("quantity", out var qty) && Stock.Quantity(qty) == 0)
            {
                if (lot is not null) downs.Add(Action("down", r.Line, r.Ref, Title(lot, r.Ref), lot, why: "stock"));
                else skipped++;
                continue;
            }
            var problem = Stock.Problem(r, form, byName, shop, ways);
            // the template a part's row puts its listing on (its id), to link once it's added or changed
            var template = parts && Stock.TemplateOf(r, byName) is { } tpl ? (long?)(long)Js.Number(tpl["id"]) : null;
            // a Buy Now only listing that has sold some: only how many are left changes (the reference site's rule; migration 89)
            if (lot is not null && Js.String(lot["method"]) == "buynow" && Js.Number(lot["quantity_sold"]) > 0)
            {
                if (problem is not null)
                {
                    Problem(problem);
                    continue;
                }
                var sold = (int)Js.Number(lot["quantity_sold"]);
                var left = (int)Js.Number(lot["quantity"]) - sold;
                var want = r.Cells.ContainsKey("quantity") && ListItem.Whole(form.S("quantity")) is { } w ? (int)w : left;
                if (sold + want > ListItem.QuantityMax)
                {
                    Problem(Stock.Words("soldMax", ("sold", Num(sold)), ("left", Num(ListItem.QuantityMax - sold))));
                    continue;
                }
                var quantityHead = Stock.Head("quantity");
                // what else the file says is different, which stays as it is
                var other = Stock.Changed(ListItem.ListingRow(new ListItem.Form(was!)), ListItem.ListingRow(form)).Where((h) => h != quantityHead).ToList();
                var had = (lot["stock_photo_urls"] as JsonArray)?.Select((x) => Js.String(x)).ToList() ?? [];
                if (r.Photos.Count > 0 && !r.Photos.SequenceEqual(had, StringComparer.Ordinal)) other.Add(Stock.Head("photos"));
                if (VideoAct(video, lot) is not null) other.Add(Stock.Head("video"));
                if (want != left)
                {
                    changes.Add(Action("stock", r.Line, r.Ref, title, lot, what: [quantityHead], left: want));
                    if (other.Count > 0) problems.Add(new JsonObject { ["n"] = r.Line, ["ref"] = r.Ref, ["title"] = title, ["why"] = Stock.Words("soldStays"), ["note"] = true });
                    NoteVideo();
                }
                else if (other.Count > 0)
                {
                    Problem(Stock.Words("soldLocked"));
                }
                else
                {
                    same++;
                    NoteVideo();
                }
                continue;
            }
            if (lot is not null)
            {
                problem ??= LockProblem(lot, was!, form, now);
                if (problem is not null)
                {
                    Problem(problem);
                    continue;
                }
                var before = ListItem.ListingRow(new ListItem.Form(was!));
                var after = ListItem.ListingRow(form);
                var what = Stock.Changed(before, after);
                // put on a template it isn't on yet
                if (template is { } on && (lot["ship_template"] is not JsonValue cur || (long)Js.Number(cur) != on)) what.Add(Stock.Head("ship_template"));
                // its own columns (or its template), its photos, its video
                var details = what.Count > 0;
                var had = (lot["stock_photo_urls"] as JsonArray)?.Select((x) => Js.String(x)).ToList() ?? [];
                var photos = r.Photos.Count > 0 && !r.Photos.SequenceEqual(had, StringComparer.Ordinal);
                var videoAct = VideoAct(video, lot);
                NoteVideo();
                if (!details && !photos && videoAct is null)
                {
                    same++;
                    continue;
                }
                if (photos) what.Add(Stock.Head("photos"));
                if (videoAct is not null) what.Add(Stock.Head("video"));
                changes.Add(Action("change", r.Line, r.Ref, title, lot, row: details ? after : null, photos: photos ? r.Photos : null, what: what,
                    template: template, video: videoAct));
                continue;
            }
            if (ended[key] is JsonObject e)
            {
                Problem(Stock.Words($"ended.{Js.String(e["by"])}", ("day", Day(e["at"]))));
                continue;
            }
            // anything but parts and gear is listed from a file with a dealer package (migration 77): said first
            if (!parts && form.S("category").Length > 0 && !Js.Truthy(store["package"])) problem = Stock.Words("needPackage");
            if (problem is not null)
            {
                Problem(problem);
                continue;
            }
            NoteVideo();
            // a vehicle without a number plate or VIN is listed all the same, with no background check (migration 157)
            if (Js.Truthy(store["checks"]) && Stock.IdentityNote(r, form) is { } noCheck)
                problems.Add(new JsonObject { ["n"] = r.Line, ["ref"] = r.Ref, ["title"] = title, ["why"] = noCheck, ["note"] = true });
            adds.Add(Action("add", r.Line, r.Ref, title, null, row: ListItem.ListingRow(form), photos: r.Photos, parts: parts, template: template, video: video?.Id));
        }
        // what's no longer in the file
        var inFile = file.Rows.Select((r) => r.Ref.ToLowerInvariant()).Where((k) => k.Length > 0).ToHashSet(StringComparer.Ordinal);
        var missing = open.Where((kv) => !inFile.Contains(kv.Key)).Select((kv) => kv.Value).ToList();
        var kept = 0;
        if (removeMissing && missing.Count > 0)
        {
            if (feed && missing.Count > Stock.Limits.DownFrom && missing.Count > open.Count * Stock.Limits.DownShare)
            {
                kept = missing.Count;
                problems.Add(new JsonObject { ["why"] = Stock.Words("feed.tooManyDown", ("n", Num(missing.Count)), ("of", Num(open.Count))) });
            }
            else
            {
                foreach (var l in missing) downs.Add(Action("down", null, Js.String(l["stock_ref"]), Title(l, Js.String(l["stock_ref"])), l, sold: false));
            }
        }
        else
        {
            kept = missing.Count;
        }
        // room in the package: what it covers less what's up now, and the covered listings coming down
        static int Whole(JsonNode? n) => Js.Number(n) is var d && double.IsFinite(d) ? (int)d : 0;
        var limit = Whole(store["limit"]);
        var used = Whole(store["used"]);
        var freed = downs.Count((d) => open.Values.Any((l) => Js.Number(l["id"]) == Js.Number(d["lot"]) && Js.Truthy(l["dealer_tier"])));
        var room = Math.Max(0, limit - used + freed);
        // parts and gear list free, so they never wait for room (migration 91)
        var fits = new List<JsonObject>();
        var waits = new List<JsonObject>();
        foreach (var a in adds)
        {
            if (Js.Truthy(a["parts"]) || room > 0)
            {
                if (!Js.Truthy(a["parts"])) room--;
                fits.Add(a);
            }
            else
            {
                waits.Add(a);
            }
        }
        static JsonArray Brief(IEnumerable<JsonObject> list, params string[] keys) =>
            new(list.Take(200).Select((a) => (JsonNode?)new JsonObject(keys.Where((k) => a[k] is not null).Select((k) => KeyValuePair.Create(k, (JsonNode?)a[k]!.DeepClone())))).ToArray());
        var actions = new JsonArray(downs.Concat(changes).Concat(adds).Select((a) => (JsonNode?)a).ToArray());
        return new JsonObject
        {
            ["checked"] = new JsonObject
            {
                ["rows"] = file.Rows.Count, ["add"] = fits.Count, ["change"] = changes.Count, ["same"] = same,
                ["notes"] = problems.Count((p) => Js.Truthy(p?["note"])),
                ["down"] = downs.Count((d) => !Js.Truthy(d["sold"])), ["sold"] = downs.Count((d) => Js.Truthy(d["sold"])),
                ["full"] = waits.Count, ["problems"] = problems.Count((p) => !Js.Truthy(p?["note"])), ["skipped"] = skipped, ["kept"] = kept, ["photos"] = file.HasPhotos,
            },
            ["actions"] = actions,
            ["problems"] = problems,
            ["lists"] = new JsonObject
            {
                ["add"] = Brief(fits, "n", "ref", "title"), ["full"] = Brief(waits, "n", "ref", "title"), ["change"] = Brief(changes, "n", "ref", "title", "lot", "what"),
                ["down"] = Brief(downs, "n", "ref", "title", "lot", "sold", "why"),
            },
        };
    }

    private static string Num(int n) => n.ToString("N0", CultureInfo.GetCultureInfo("en-AU"));

    private static string Title(JsonObject l, string fallback) => l["title"] is JsonValue t && Js.String(t) is { Length: > 0 } s ? s : fallback;

    /// <summary>A day as the words say it: "18 December".</summary>
    private static string Day(JsonNode? at) =>
        DateTimeOffset.TryParse(Js.String(at), CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? TimeZoneInfo.ConvertTime(d, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).ToString("d MMMM", CultureInfo.GetCultureInfo("en-AU"))
            : "";

    private static JsonObject Action(string act, int? line, string reference, string title, JsonObject? lot, JsonObject? row = null, List<string>? photos = null,
        bool sold = false, List<string>? what = null, string? why = null, int? left = null, bool parts = false, long? template = null, string? video = null)
    {
        var a = new JsonObject { ["act"] = act, ["ref"] = reference, ["title"] = title };
        if (line is { } n) a["n"] = n;
        if (lot is not null) a["lot"] = lot["id"]?.DeepClone();
        if (row is not null) a["row"] = row;
        if (photos is not null) a["photos"] = new JsonArray(photos.Select((p) => (JsonNode?)p).ToArray());
        if (act == "down") a["sold"] = sold;
        // out of stock (a quantity of 0), as its listing says why it came down
        if (why is not null) a["why"] = why;
        if (what is not null) a["what"] = new JsonArray(what.Select((w) => (JsonNode?)w).ToArray());
        // how many are left on a Buy Now only listing that has sold some
        if (left is { } l) a["left"] = l;
        // parts and gear: free to list, so they never wait for room in a package
        if (parts) a["parts"] = true;
        // the shipping template it goes on (migration 92)
        if (template is { } t) a["template"] = t;
        // its video (migration 126): the id to put on, or "" to take off the one a file put on
        if (video is not null) a["video"] = video;
        return a;
    }

    /// <summary>
    /// What a row does to its listing's video (migration 126): puts one on, or another (its id); takes off the one a file
    /// put on ("": an empty cell, while the listing's video is the one its file last gave, lots.stock_youtube); or
    /// nothing (null: no Video column, a cell that isn't a YouTube link, the video it has, or one added on Tyrebiter).
    /// </summary>
    private static string? VideoAct(Stock.VideoCell? video, JsonObject lot)
    {
        var has = lot["youtube"] is JsonValue y ? Js.String(y) : null;
        var fromFile = lot["stock_youtube"] is JsonValue f ? Js.String(f) : null;
        return video switch
        {
            { Id: { } id } => id != has ? id : null,
            { Bad: false } => has is not null && has == fromFile ? "" : null,
            _ => null,
        };
    }

    /// <summary>
    /// What a listing from the file can't change (List an item's edit rules: a live listing's category, state and how it's
    /// sold, and after a week a vehicle's make, model, year and kind; one waiting for its photos, its category and state).
    /// </summary>
    private static string? LockProblem(JsonObject lot, JsonObject was, ListItem.Form now, double at)
    {
        var live = Js.String(lot["status"]) == "live";
        if (live && ListItem.EditState(lot, at) != "open") return Stock.Words("gone");
        var locks = live ? ListItem.EditLocks(lot, at) : ["category", "state", "sale"];
        return ListItem.EditProblem(new ListItem.Form(was), now, locks);
    }

    /// <summary>The file checked against the business's listings, changing nothing: what bringing it in would do.</summary>
    public async Task<(JsonObject? Plan, string? Problem, string? Code)> CheckAsync(Guid seller, string? text, bool? removeMissing, bool feed, CancellationToken ct = default)
    {
        var store = await StoreAsync(seller, ct);
        // a file can be checked before the settings are finished; without a store on show, there's nothing to check
        if (store["cant"] is JsonValue c && Js.String(c) is "no_store" or "not_live") return (null, Stock.Words($"cant.{Js.String(c)}"), Js.String(c));
        var (file, problem) = Stock.Read(text);
        if (file is null) return (null, Stock.Words(problem!), problem);
        var current = await CallAsync("select stock_current($1)::text", [seller], ct) as JsonArray ?? [];
        var ended = await CallAsync("select stock_ended($1, $2)::text", [seller, Stock.Limits.EndedDays], ct) as JsonObject ?? [];
        var templates = await CallAsync("select shipping_templates_of($1)::text", [seller], ct) as JsonArray ?? [];
        // a feed's listings that aren't in it come down if the business chose that; an upload's only when it's asked
        var remove = removeMissing ?? (feed && store["settings"]?["remove_missing"] is JsonValue r && r.GetValue<bool>());
        var plan = Decide(file, store, current, ended, remove, feed, NowMs(), templates);
        plan["remove"] = remove;
        plan["store"] = store.DeepClone();
        return (plan, null, null);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Bringing it in
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The file brought in: checked again, started (one at a time for a business), and applied for as long as
    /// <paramref name="budget"/> allows (the clock carries on). Its view, or why it couldn't start.
    /// </summary>
    public async Task<(JsonObject? View, string? Problem, string? Code)> StartAsync(Guid seller, Guid? by, string source, string? name, string? text, bool? removeMissing,
        string? ip, string? agent, TimeSpan budget, CancellationToken ct = default)
    {
        var store = await StoreAsync(seller, ct);
        if (store["cant"] is JsonValue c) return (null, Stock.Words($"cant.{Js.String(c)}"), Js.String(c));
        var (plan, problem, code) = await CheckAsync(seller, text, removeMissing, source != "upload", ct);
        if (plan is null) return (null, problem, code);
        long id;
        try
        {
            id = long.Parse(await db.ScalarAsync(Caller.Service, "select stock_import_start($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)::text",
                [(long)Js.Number(store["store"]), seller, by, source, name, (bool)plan["remove"]!, Db.Json(plan["actions"]!.ToJsonString()),
                 Db.Json(plan["checked"]!.ToJsonString()), Db.Json(plan["problems"]!.ToJsonString()), ip, agent], ct) ?? "", CultureInfo.InvariantCulture);
        }
        catch (PostgresException e) when (e.MessageText.Contains("stock_running", StringComparison.Ordinal))
        {
            return (null, Stock.Words("cant.running"), "running");
        }
        await ApplyAsync(id, budget, ct);
        return (await ViewAsync(seller, id, ct), null, null);
    }

    /// <summary>
    /// Applies a file's actions from where it got to, for as long as <paramref name="budget"/> allows, recording each
    /// step; done once there are none left. A package with no room left adds nothing more (each row after waits).
    /// </summary>
    public async Task<bool> ApplyAsync(long id, TimeSpan budget, CancellationToken ct = default)
    {
        if (await CallAsync("select stock_import_claim($1)::text", [id], ct) is not JsonObject claim) return false;
        var seller = Guid.Parse(Js.String(claim["seller"]));
        var next = (int)Js.Number(claim["next"]);
        var actions = (claim["actions"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var started = Stopwatch.GetTimestamp();
        var saved = started;
        var done = next;
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        var problems = new JsonArray();
        var full = false;
        var photos = false;
        void Count(string k) => counts[k] = counts.GetValueOrDefault(k) + 1;
        void Problem(JsonObject a, string why) => problems.Add(new JsonObject { ["n"] = a["n"]?.DeepClone(), ["ref"] = a["ref"]?.DeepClone(), ["title"] = a["title"]?.DeepClone(), ["why"] = why });
        // only part of a row went in (its video): the rest did
        void Note(JsonObject a, string why) =>
            problems.Add(new JsonObject { ["n"] = a["n"]?.DeepClone(), ["ref"] = a["ref"]?.DeepClone(), ["title"] = a["title"]?.DeepClone(), ["why"] = why, ["note"] = true });
        // a row's video (migration 126): asked of YouTube once a file, as one added by hand is, then put on (or taken off);
        // true when it was, false when it couldn't be (a note says why), null when the row says nothing of it
        var heard = new Dictionary<string, VideoState>(StringComparer.Ordinal);
        async Task<bool?> VideoAsync(JsonObject a, JsonNode? lot)
        {
            if (a["video"] is not JsonValue v || lot is not JsonValue l) return null;
            var key = Js.String(v);
            if (key.Length > 0)
            {
                if (!heard.TryGetValue(key, out var said)) heard[key] = said = await videos.CheckAsync(key, ct);
                if (said == VideoState.Not)
                {
                    Note(a, Stock.Words("video.cantPlay"));
                    return false;
                }
            }
            try
            {
                var done = await CallAsync("select stock_video($1, $2, $3, $4)::text", [id, seller, (long)Js.Number(l), key.Length > 0 ? key : null], ct);
                await RemoveAsync(done?["gone"]);
                if (Js.Truthy(done?["photos"])) photos = true;
                if (Js.Truthy(done?["ok"])) return true;
                Note(a, Stock.Words($"video.{Js.String(done?["why"])}"));
            }
            catch (PostgresException e)
            {
                Note(a, e.MessageText.StartsWith("stock_gone", StringComparison.Ordinal) ? Stock.Words("gone") : Members.Friendly(e, log));
            }
            return false;
        }
        async Task Save(bool finished)
        {
            var add = new JsonObject();
            foreach (var (k, v) in counts) add[k] = v;
            await db.ScalarAsync(Caller.Service, "select stock_import_step($1, $2, $3, $4, $5)",
                [id, done, Db.Json(add.ToJsonString()), Db.Json(problems.ToJsonString()), finished], ct);
            counts.Clear();
            problems.Clear();
            saved = Stopwatch.GetTimestamp();
        }
        foreach (var a in actions)
        {
            if (Stopwatch.GetElapsedTime(started) > budget) break;
            var act = Js.String(a["act"]);
            string[]? Photos() => a["photos"] is JsonArray p ? p.Select((x) => Js.String(x)).ToArray() : null;
            try
            {
                switch (act)
                {
                    case "down":
                        var down = await CallAsync("select stock_down($1, $2, $3, $4, $5)::text",
                            [id, seller, (long)Js.Number(a["lot"]), Js.Truthy(a["sold"]), a["why"] is JsonValue why ? Js.String(why) : null], ct);
                        if (Js.Truthy(down?["ok"])) Count(Js.Truthy(a["sold"]) ? "sold" : "down");
                        await RemoveAsync(down?["gone"]);
                        break;
                    case "change":
                        var change = await CallAsync("select stock_change($1, $2, $3, $4, $5)::text",
                            [id, seller, (long)Js.Number(a["lot"]), a["row"] is JsonObject row ? Db.Json(row.ToJsonString()) : null, Photos()], ct);
                        await LinkAsync(seller, a["lot"], a["template"], ct);
                        if (a["photos"] is not null) photos = true;
                        await RemoveAsync(change?["gone"]);
                        // a change of only its video that couldn't be made changed nothing (its note says why)
                        if (await VideoAsync(a, a["lot"]) != false || a["row"] is not null || a["photos"] is not null || a["template"] is not null) Count("changed");
                        break;
                    case "stock":
                        await CallAsync("select stock_quantity($1, $2, $3, $4)::text", [id, seller, (long)Js.Number(a["lot"]), (int)Js.Number(a["left"])], ct);
                        Count("changed");
                        break;
                    case "add" when full && !Js.Truthy(a["parts"]):
                        Count("full");
                        Problem(a, Stock.Words("full"));
                        break;
                    case "add":
                        var add = await CallAsync("select stock_add($1, $2, $3, $4, $5)::text",
                            [id, seller, Js.String(a["ref"]), Db.Json(a["row"]!.ToJsonString()), Photos() ?? []], ct);
                        await LinkAsync(seller, add?["id"], a["template"], ct);
                        Count("added");
                        if (Js.String(add?["state"]) == "photos") photos = true;
                        await VideoAsync(a, add?["id"]);
                        break;
                }
            }
            catch (PostgresException e) when (e.MessageText.StartsWith("stock_full", StringComparison.Ordinal))
            {
                full = true;
                Count("full");
                Problem(a, Stock.Words("full"));
            }
            catch (PostgresException e)
            {
                Count("failed");
                Problem(a, e.MessageText.StartsWith("stock_gone", StringComparison.Ordinal) ? Stock.Words("gone") : Members.Friendly(e, log));
            }
            done++;
            if (done % 20 == 0 || Stopwatch.GetElapsedTime(saved) > TimeSpan.FromSeconds(3)) await Save(false);
        }
        var finished = done >= next + actions.Count;
        await Save(finished);
        if (!finished) await db.ScalarAsync(Caller.Service, "select stock_import_release($1)", [id], ct);
        if (photos) KickPhotos();
        return finished;
    }

    /// <summary>A listing from the file put on the shipping template its row named (migration 92).</summary>
    private async Task LinkAsync(Guid seller, JsonNode? lot, JsonNode? template, CancellationToken ct)
    {
        if (lot is JsonValue l && template is JsonValue t)
            await db.ScalarAsync(Caller.Service, "select shipping_template_link($1, $2, $3)::text", [seller, (long)Js.Number(l), (long)Js.Number(t)], ct);
    }

    private async Task RemoveAsync(JsonNode? gone)
    {
        if (gone is JsonArray g && g.Count > 0) await media.DeleteAsync(ListingsEndpoints.PhotoFolder, g.Select((x) => Js.String(x)).ToArray());
    }

    /// <summary>The clock: files nobody is working on, carried on while the minute allows. How many finished.</summary>
    public async Task<int> ContinueAsync(TimeSpan budget, CancellationToken ct = default)
    {
        var started = Stopwatch.GetTimestamp();
        var ids = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(stock_imports_due())::text", null, ct) ?? "[]") as JsonArray ?? [];
        var finished = 0;
        foreach (var id in ids.Select((x) => (long)Js.Number(x)))
        {
            var left = budget - Stopwatch.GetElapsedTime(started);
            if (left < TimeSpan.FromSeconds(2)) break;
            if (await ApplyAsync(id, left, ct)) finished++;
        }
        return finished;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // What the owner sees
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>stock_import_view(): a file's progress, in words (a listing left as a draft says why; a photo, why not).</summary>
    public async Task<JsonObject?> ViewAsync(Guid seller, long id, CancellationToken ct = default)
    {
        if (await CallAsync("select stock_import_view($1, $2)::text", [seller, id], ct) is not JsonObject v) return null;
        var lots = v["lots"] as JsonObject ?? [];
        var problems = new JsonArray();
        foreach (var p in (v["problems"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (p["code"] is JsonValue code)
            {
                var c = Js.String(code);
                var lot = p["lot"] is null ? null : lots[Js.String(p["lot"])] as JsonObject;
                problems.Add(new JsonObject
                {
                    ["lot"] = p["lot"]?.DeepClone(), ["ref"] = lot?["ref"]?.DeepClone(), ["title"] = lot?["title"]?.DeepClone(),
                    ["why"] = c == "stopped" ? Stock.Words("feed.stopped") : ErrorWords.Friendly(c).Text,
                });
            }
            else
            {
                problems.Add(p.DeepClone());
            }
        }
        v["problems"] = problems;
        v.Remove("lots");
        if (v["photos"]?["failed"] is JsonArray failed)
            foreach (var f in failed.OfType<JsonObject>()) f["why"] = Stock.Words($"photo.{Js.String(f["why"])}");
        return v;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Photos
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>The photos waiting, fetched (six at a time) for as long as <paramref name="budget"/> allows. How many were answered.</summary>
    public async Task<int> PhotosAsync(TimeSpan budget, CancellationToken ct = default)
    {
        var started = Stopwatch.GetTimestamp();
        var answered = 0;
        while (Stopwatch.GetElapsedTime(started) < budget)
        {
            var batch = (await CallAsync("select stock_photo_claim($1)::text", [12], ct) as JsonArray ?? []).OfType<JsonObject>().ToList();
            if (batch.Count == 0) break;
            await Parallel.ForEachAsync(batch, new ParallelOptions { MaxDegreeOfParallelism = 6, CancellationToken = ct }, async (p, c) => await OnePhotoAsync(p, c));
            answered += batch.Count;
        }
        return answered;
    }

    private async Task OnePhotoAsync(JsonObject p, CancellationToken ct)
    {
        var lot = (long)Js.Number(p["lot"]);
        var file = await web.GetAsync(Js.String(p["url"]), Stock.Limits.PhotoBytes, ct);
        string? path = null;
        var why = file.Problem;
        if (file.Bytes is { } bytes)
        {
            if (ImageMetadata.Strip(bytes) is not { } clean)
            {
                why = "not_image";
            }
            else
            {
                path = $"{lot}/{Guid.NewGuid()}.{ImageMetadata.Extension(clean.Kind)}";
                if (!await media.PutAsync(ListingsEndpoints.PhotoFolder, path, clean.Bytes, ImageMetadata.ContentType(clean.Kind)))
                {
                    path = null;
                    why = "unreachable";
                }
            }
        }
        try
        {
            var done = await CallAsync("select stock_photo_done($1, $2, $3)::text", [(long)Js.Number(p["id"]), path, path is null ? why ?? "unreachable" : null], ct);
            if (done?["remove"] is JsonValue r && Js.String(r) is { Length: > 0 } remove) await media.DeleteAsync(ListingsEndpoints.PhotoFolder, [remove]);
        }
        catch (PostgresException e)
        {
            log.LogWarning(e, "Stock photo {Id} wasn't recorded", Js.String(p["id"]));
            if (path is not null) await media.DeleteAsync(ListingsEndpoints.PhotoFolder, [path]);
        }
    }

    /// <summary>Photos fetched straight after a file's brought in, for up to 20 seconds (the clock carries on).</summary>
    public void KickPhotos()
    {
        if (Interlocked.Exchange(ref kicked, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(100);
                await PhotosAsync(TimeSpan.FromSeconds(20));
            }
            catch (Exception e) when (e is NpgsqlException or HttpRequestException or IOException or InvalidOperationException or TaskCanceledException)
            {
                log.LogWarning(e, "Stock photos: what's waiting waits for the clock");
            }
            finally
            {
                Interlocked.Exchange(ref kicked, 0);
            }
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The partner API (migration 81): one listing at a time, as a stock import of one row (source "api")
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// What one call did: its result ("added", "changed", "unchanged", "sold", "down", or "pending" while the clock
    /// finishes it), or why not: a code ("not_ready" with its reason, "problem", "full", "running", "not_found") and the
    /// words to say.
    /// </summary>
    public sealed record OneResult(string? Result, string? Code = null, string? Problem = null, string? Reason = null);

    /// <summary>
    /// One listing listed or changed from its fields (a row of one, as a stock file's): checked with a file's own rules,
    /// then brought in straight away as an "api" import named for the software. It never takes anything else down.
    /// </summary>
    public async Task<OneResult> PutAsync(Guid seller, string software, Stock.Row row, string? ip, string? agent, CancellationToken ct = default)
    {
        var store = await StoreAsync(seller, ct);
        if (store["cant"] is JsonValue c) return new(null, "not_ready", Stock.Words($"cant.{Js.String(c)}"), Js.String(c));
        var file = new Stock.StockFile([.. row.Cells.Keys], row.Photos.Count > 0, [row]);
        var current = await CallAsync("select stock_current($1)::text", [seller], ct) as JsonArray ?? [];
        var ended = await CallAsync("select stock_ended($1, $2)::text", [seller, Stock.Limits.EndedDays], ct) as JsonObject ?? [];
        var templates = await CallAsync("select shipping_templates_of($1)::text", [seller], ct) as JsonArray ?? [];
        var plan = Decide(file, store, current, ended, removeMissing: false, feed: false, NowMs(), templates);
        var problems = (plan["problems"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        if (problems.FirstOrDefault((x) => !Js.Truthy(x["note"])) is { } p) return new(null, "problem", Js.String(p["why"]));
        // what it didn't change (a Buy Now only listing that has sold some changes only how many are left; a video that
        // isn't a YouTube link isn't put on)
        var notes = problems.Select((x) => Js.String(x["why"])).ToList();
        if ((plan["actions"] as JsonArray ?? []).Count == 0) return new("unchanged", Problem: Notes(notes));
        if (Js.Number(plan["checked"]?["full"]) > 0) return new(null, "full", Stock.Words("full"));
        var done = await OneAsync(seller, store, software, plan, ip, agent, ct);
        // and what bringing it in couldn't do (a video YouTube won't play elsewhere, or with no room for it)
        if (done.Result is null) return done;
        if (done.Problem is { } more) notes.Add(more);
        return done with { Problem = Notes(notes) };
    }

    /// <summary>A listing's notes as one answer: each once, in order; none is null.</summary>
    private static string? Notes(IEnumerable<string> notes) => string.Join(" ", notes.Where((n) => n.Length > 0).Distinct(StringComparer.Ordinal)) is { Length: > 0 } all ? all : null;

    /// <summary>A listing taken down by its stock number: marked sold, or no longer for sale.</summary>
    public async Task<OneResult> DownAsync(Guid seller, string software, string reference, bool sold, string? ip, string? agent, CancellationToken ct = default)
    {
        var store = await StoreAsync(seller, ct);
        if (store["store"] is null) return new(null, "not_ready", Stock.Words("cant.no_store"), "no_store");
        var current = await CallAsync("select stock_current($1)::text", [seller], ct) as JsonArray ?? [];
        var lot = current.OfType<JsonObject>().FirstOrDefault((l) => string.Equals(Js.String(l["stock_ref"]), reference, StringComparison.OrdinalIgnoreCase));
        if (lot is null) return new(null, "not_found", Partner.Words("notFound"));
        var plan = new JsonObject
        {
            ["actions"] = new JsonArray(Action("down", 1, Js.String(lot["stock_ref"]), Title(lot, reference), lot, sold: sold)),
            ["checked"] = new JsonObject { ["rows"] = 1, ["down"] = sold ? 0 : 1, ["sold"] = sold ? 1 : 0 },
        };
        return await OneAsync(seller, store, software, plan, ip, agent, ct);
    }

    /// <summary>A call's actions brought in as an "api" import (never while a file is coming in), and what it did.</summary>
    private async Task<OneResult> OneAsync(Guid seller, JsonObject store, string software, JsonObject plan, string? ip, string? agent, CancellationToken ct)
    {
        long id;
        try
        {
            id = long.Parse(await db.ScalarAsync(Caller.Service, "select stock_import_start($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)::text",
                [(long)Js.Number(store["store"]), seller, null, "api", software, false, Db.Json(plan["actions"]!.ToJsonString()),
                 Db.Json(plan["checked"]!.ToJsonString()), Db.Json("[]"), ip, agent], ct) ?? "", CultureInfo.InvariantCulture);
        }
        catch (PostgresException e) when (e.MessageText.Contains("stock_running", StringComparison.Ordinal))
        {
            return new(null, "running", Partner.Words("running"));
        }
        // one listing is a moment's work; if it isn't done in time, the clock finishes it
        if (!await ApplyAsync(id, TimeSpan.FromSeconds(15), ct)) return new("pending");
        var done = await CallAsync("select jsonb_build_object('result', result, 'problems', problems)::text from stock_imports where id = $1", [id], ct);
        var result = done?["result"] as JsonObject ?? [];
        var said = (done?["problems"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        string? Why(bool note) => said.Where((x) => Js.Truthy(x["note"]) == note).Select((x) => x["why"]).OfType<JsonValue>().Select((x) => Js.String(x)).FirstOrDefault();
        if (Js.Number(result["full"]) > 0) return new(null, "full", Stock.Words("full"));
        if (Js.Number(result["failed"]) > 0) return new(null, "problem", Why(false) ?? Stock.Words("gone"));
        // what only partly went in (its video), said with what it did
        var note = Why(true);
        foreach (var k in new[] { "added", "changed", "sold", "down" })
            if (Js.Number(result[k]) > 0) return new(k, Problem: note);
        // a listing a file already took down (or a change that came to nothing) leaves it as it is
        return new("unchanged", Problem: note);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // An online shop (migration 139): its products as a stock file's rows, brought in as a "shop" import
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>The columns a shop's rows have (shop_rows()).</summary>
    public static readonly string[] ShopColumns = ["category", "kind", "title", "description", "asking_price", "quantity", "condition", "ship_template"];

    /// <summary>
    /// A business's online shop's listings brought in (migration 139): its products as rows of a stock file, checked with a
    /// file's own rules (each stock number SHOP- and its product's number), against the shop's own listings only
    /// (shop_current(): a file's never change, and never change these), with the listings to take down besides (not
    /// listed now, no longer in the shop, its stock not counted, or the shop held back). Started as a "shop" import named
    /// for the shop and applied for as long as <paramref name="budget"/> allows (the clock carries on). What stops the
    /// business listing (its store, its stock settings: <c>cant</c>) adds and changes nothing, but what should come down
    /// still does. What it did: the import, the counts, and the problems by stock number.
    /// </summary>
    public async Task<JsonObject> ShopAsync(Guid seller, long link, string name, List<Stock.Row> rows, List<JsonObject> downs, TimeSpan budget, CancellationToken ct = default)
    {
        var store = await StoreAsync(seller, ct);
        var current = await CallAsync("select shop_current($1)::text", [link], ct) as JsonArray ?? [];
        var open = current.OfType<JsonObject>().ToDictionary((l) => (long)Js.Number(l["id"]));
        var cant = store["cant"] is JsonValue c ? Js.String(c) : null;
        JsonObject plan;
        if (cant is null)
        {
            var templates = await CallAsync("select shipping_templates_of($1)::text", [seller], ct) as JsonArray ?? [];
            var file = new Stock.StockFile([.. ShopColumns], rows.Any((r) => r.Photos.Count > 0), rows);
            plan = Decide(file, store, current, [], removeMissing: false, feed: false, NowMs(), templates, shop: true);
        }
        else
        {
            plan = new JsonObject { ["checked"] = new JsonObject { ["rows"] = rows.Count }, ["actions"] = new JsonArray(), ["problems"] = new JsonArray() };
        }
        var actions = plan["actions"] as JsonArray ?? [];
        var problems = plan["problems"] as JsonArray ?? [];
        var checkedCounts = plan["checked"] as JsonObject ?? [];
        // what comes down besides, before anything else
        var downing = actions.OfType<JsonObject>().Where((a) => Js.String(a["act"]) == "down").Select((a) => (long)Js.Number(a["lot"])).ToHashSet();
        var more = new List<JsonNode?>();
        foreach (var d in downs)
        {
            var lot = (long)Js.Number(d["lot"]);
            if (!open.TryGetValue(lot, out var l) || !downing.Add(lot)) continue;
            more.Add(Action("down", null, Js.String(l["stock_ref"]), Title(l, Js.String(l["stock_ref"])), l, sold: false));
        }
        if (more.Count > 0)
        {
            actions = new JsonArray([.. more, .. actions.Select((a) => a?.DeepClone())]);
            checkedCounts["down"] = (int)Js.Number(checkedCounts["down"] ?? 0) + more.Count;
        }
        var answer = new JsonObject { ["checked"] = checkedCounts.DeepClone(), ["cant"] = cant };
        if (actions.Count == 0)
        {
            answer["problems"] = problems.DeepClone();
            return answer;
        }
        long id;
        try
        {
            id = long.Parse(await db.ScalarAsync(Caller.Service, "select stock_import_start($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)::text",
                [(long)Js.Number(store["store"]), seller, null, "shop", name, false, Db.Json(actions.ToJsonString()), Db.Json(checkedCounts.ToJsonString()),
                 Db.Json(problems.ToJsonString()), null, null], ct) ?? "", CultureInfo.InvariantCulture);
        }
        catch (PostgresException e) when (e.MessageText.Contains("stock_running", StringComparison.Ordinal))
        {
            // the last one is still being brought in: this waits for the next check
            answer["running"] = true;
            answer["problems"] = problems.DeepClone();
            return answer;
        }
        var finished = await ApplyAsync(id, budget, ct);
        answer["import"] = id;
        answer["finished"] = finished;
        // once it's done, its problems in words (a listing left a draft says why), by stock number
        answer["problems"] = finished && await ViewAsync(seller, id, ct) is { } view ? view["problems"]?.DeepClone() ?? new JsonArray() : problems.DeepClone();
        return answer;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Feeds: a key for the dealer's software to send its file with, or an address to read it from each hour
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>A key as it's kept: its SHA-256, in hex.</summary>
    public static string KeyHash(string key) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));

    /// <summary>A new key for the business's feed (shown once; only its hash and last 4 characters are kept).</summary>
    public async Task<string> NewKeyAsync(Guid seller, CancellationToken ct = default)
    {
        var key = "tbf_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        await db.ScalarAsync(Caller.Service, "select stock_feed_key($1, $2, $3)::text", [seller, KeyHash(key), key[^4..]], ct);
        return key;
    }

    public Task RemoveKeyAsync(Guid seller, CancellationToken ct = default) =>
        db.ScalarAsync(Caller.Service, "select stock_feed_key($1, null, null)::text", [seller], ct);

    /// <summary>Whose feed a key is (the store's owner), or null.</summary>
    public async Task<Guid?> SellerForKeyAsync(string? key, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(key) || key.Length > 200) return null;
        var who = await CallAsync("select stock_feed_by_key($1)::text", [KeyHash(key.Trim())], ct);
        return who?["seller"] is JsonValue s && Guid.TryParse(Js.String(s), out var g) ? g : null;
    }

    /// <summary>The clock: each feed due (its address not read for an hour), read and brought in, three a minute at most.</summary>
    public async Task<int> PullAsync(TimeSpan budget, CancellationToken ct = default)
    {
        if (await db.NothingFromOthersAsync(ct)) return 0;
        var started = Stopwatch.GetTimestamp();
        var due = await CallAsync("select stock_feeds_due($1::numeric)::text", [Stock.Limits.FeedHours], ct) as JsonArray ?? [];
        var read = 0;
        foreach (var f in due.OfType<JsonObject>().Take(3))
        {
            var left = budget - Stopwatch.GetElapsedTime(started);
            if (left < TimeSpan.FromSeconds(10)) break;
            var store = (long)Js.Number(f["store"]);
            var url = Js.String(f["url"]);
            string? problem = null;
            var file = await web.GetAsync(url, Stock.Limits.Bytes, ct);
            if (file.Bytes is not { } bytes)
            {
                problem = Stock.Words("feed.pullFailed", ("why", Stock.Words($"feed.why.{file.Problem}")));
            }
            else
            {
                var name = Uri.TryCreate(url, UriKind.Absolute, out var u) ? Path.GetFileName(u.AbsolutePath) : null;
                var (_, why, _) = await StartAsync(Guid.Parse(Js.String(f["seller"])), null, "pull", string.IsNullOrEmpty(name) ? "feed" : name,
                    Encoding.UTF8.GetString(bytes), null, null, null, left - TimeSpan.FromSeconds(5), ct);
                problem = why;
                read++;
            }
            await db.ScalarAsync(Caller.Service, "select stock_feed_pulled($1, $2)", [store, problem], ct);
        }
        return read;
    }
}
