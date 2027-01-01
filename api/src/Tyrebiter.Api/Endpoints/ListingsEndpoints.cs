using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// List an item (migration 52; src/app/api/listings and listings/photos): the seller's own drafts, written by the server
/// for them and checked step by step with the website's own rules (<see cref="ListItem"/>); the seller terms, the
/// declarations, where it is and how the buyer pays; and the photos, each stripped of everything but the picture before
/// it's stored. Paying to list and going live are /api/listing-fee. Where the website carries on past a write that
/// failed (the reserve, the address, the bank account), so does this.
/// </summary>
public static partial class ListingsEndpoints
{
    public const string PhotoFolder = "lot-photos";
    private const long MaxPhotoBytes = 8 * 1024 * 1024;

    public static void MapListingsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/listings", Draft);
        app.MapPost("/api/listings", Change).RequireRateLimiting("member");
        app.MapPost("/api/listings/photos", AddPhoto).RequireRateLimiting("member");
        app.MapDelete("/api/listings/photos", RemovePhoto).RequireRateLimiting("member");
        app.MapPost("/api/listings/video", SetVideo).RequireRateLimiting("member");
        app.MapPut("/api/listings/photos", OrderPhotos).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Listings");

    /// <summary>txt(): the text (nothing is ""), trimmed, up to n characters.</summary>
    private static string Txt(JsonNode? v, int n = 200)
    {
        var s = Js.Trim(v is null ? "" : Js.String(v));
        return s.Length > n ? s[..n] : s;
    }


    /// <summary>A photo's id as Postgres reads one (any case, braces, hyphens after any four digits), or none.</summary>
    internal static Guid? PgUuid(string s)
    {
        var m = UuidText().Match(s);
        return m.Success ? Guid.ParseExact(m.Groups["hex"].Captures.Aggregate("", (a, c) => a + c.Value), "N") : null;
    }

    /// <summary>Runs a write the website doesn't check: whatever happens, carry on.</summary>
    private static async Task UncheckedAsync(HttpContext ctx, Func<Task> write)
    {
        try
        {
            await write();
        }
        catch (NpgsqlException e)
        {
            Log(ctx).LogWarning(e, "A listing write didn't go through");
        }
    }

    /// <summary>The seller's own listing (any status), as its row; null when it isn't theirs.</summary>
    private static async Task<JsonObject?> MineAsync(Db db, long? id, Guid userId)
    {
        if (id is null) return null;
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(l)::text from lots l where id = $1", [id]) ?? "null") as JsonObject;
        return row is not null && (string?)row["seller_id"] == userId.ToString() ? row : null;
    }

    /// <summary>isMarketLot(): a marketplace listing, known by its locked fees.</summary>
    private static bool IsMarketLot(JsonObject lot) =>
        lot["fees"] is JsonObject fees && fees["pay_mode"] is JsonValue mode && mode.GetValueKind() == JsonValueKind.String && mode.GetValue<string>() == "direct";

    private static double NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>GET ?id=: a listing of theirs, its photos and what they've confirmed; a live one says whether it can be edited.</summary>
    internal static async Task<IResult> Draft(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Js.Id(Js.StringToNumber(ctx.Request.Query["id"].FirstOrDefault() ?? "")) is not { } id || id <= 0) return Members.Fail("Which listing?");
        if (await MineAsync(db, id, who.UserId!.Value) is not { } lot) return Members.Fail("We couldn't find that listing in your account.", 404);
        var extra = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'priv', (select jsonb_build_object('reserve_price', reserve_price, 'seller_address', seller_address, 'pickup_notes', pickup_notes) from lot_private where lot_id = $1),
              'photos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'path', path, 'sort', sort,
                -- its address, for the apps (photoUrl()): a full address or a site path as it is, else the photo base's
                'url', case when path ~ '^(https?:|/)' then path else $3 || '/lot-photos/' || path end) order by sort) from lot_photos where lot_id = $1), '[]'::jsonb),
              'agreed', exists (select 1 from seller_agreements where lot_id = $1 and status = 'signed'),
              'bank', (select jsonb_build_object('name', account_name, 'bsb', bsb, 'account', account_number, 'payid', coalesce(payid, ''))
                         from seller_bank where seller_id = $2),
              'media_max', lot_media_max($1),
              -- a listing's video (migration 124): parts and gear have one from a business with a store on show
              'video_store', exists (select 1 from stores st where st.owner_id = $2 and store_live(st)),
              -- how this seller's asking prices can show (migration 164): in full, or a dealer's other ways
              'price_ways', to_jsonb(seller_price_ways($2)))::text
            """, [id, who.UserId!.Value, site.Value.PhotoBase]) ?? "{}")!;
        var priv = extra["priv"] as JsonObject;
        double? reserve = priv?["reserve_price"] is { } r ? Js.Number(r) : null;
        // a live listing of theirs on the marketplace: whether they can change it now, what stays, and when it closes
        var now = NowMs();
        var state = (string?)lot["status"] == "live" && IsMarketLot(lot) ? ListItem.EditState(lot, now) : null;
        return Edge.Json(new JsonObject
        {
            ["id"] = id, ["status"] = lot["status"]?.DeepClone(), ["form"] = ListItem.FormFromRow(lot, reserve), ["photos"] = extra["photos"]!.DeepClone(),
            // the shipping template it's on (migration 92), for List an item's Shipping step to show
            ["shipTemplate"] = lot["ship_template"]?.DeepClone(),
            // and what it'll be sent in (migration 162), for a courier's prices
            ["parcel"] = lot["parcel"]?.DeepClone(),
            ["confirmed"] = Js.Truthy(extra["agreed"]),
            ["address"] = Js.Truthy(priv?["seller_address"]) ? priv!["seller_address"]!.DeepClone() : "",
            ["addressNotes"] = Js.Truthy(priv?["pickup_notes"]) ? priv!["pickup_notes"]!.DeepClone() : "",
            // the account their buyers pay into, from their last listing (they check it on the last step), and how many
            // photos this one can have (lot_media_max: 10, or 20 on Standard and Premium)
            ["bank"] = Opened(ctx, who.UserId!.Value, extra["bank"] as JsonObject), ["mediaMax"] = Js.Truthy(extra["media_max"]) ? extra["media_max"]!.DeepClone() : 10,
            // its YouTube video (migration 124), and whether this seller can add one to parts and gear
            ["video"] = lot["youtube"]?.DeepClone(), ["videoStore"] = Js.Truthy(extra["video_store"]),
            ["priceWays"] = Ways(extra["price_ways"], lot),
            ["edit"] = state is null ? null : new JsonObject
            {
                ["state"] = state, ["locks"] = new JsonArray([.. ListItem.EditLocks(lot, now).Select((x) => (JsonNode?)x)]), ["closes"] = lot["ends_at"]?.DeepClone(),
            },
        }.ToJsonString());
    }

    /// <summary>POST { op: "save" | "confirm" | "edit" | "delete", … }.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits, IMediaStore media, BackgroundChecks checks)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"listing:{who.UserId}", 120, 3600)) return Members.Fail("Too many changes in an hour. Try again soon.", 429);
        JsonNode? me;
        try
        {
            me = JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null");
        }
        catch (NpgsqlException)
        {
            me = null;
        }
        if (!Js.Truthy(me?["details_done"]) || !Js.Truthy(me?["mobile_verified"])) return Members.Fail("Add your details and check your mobile number first.");
        if (Js.Truthy(me!["suspended"])) return Members.Fail("Your account is suspended. Contact us.");
        // who's selling: a business's buyers keep their rights whatever its listing says (migration 112)
        var business = me["membership"] is JsonValue ms && ms.GetValueKind() == JsonValueKind.String && ms.GetValue<string>() == "business";
        // a vehicle's number plate or VIN, asked for while background checks are on (migration 157)
        var identity = await checks.OnAsync();
        try
        {
            return b.Text("op") switch
            {
                "save" => await SaveAsync(ctx, db, b, who, business, identity),
                "confirm" => await ConfirmAsync(ctx, db, b, who, me!, business, identity),
                "edit" => await EditAsync(ctx, db, b, who, business, identity),
                "delete" => await DeleteAsync(db, media, b, who.UserId!.Value),
                _ => Members.Fail("Unknown request."),
            };
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    private static readonly string[] Order = [.. ListItem.Steps];

    /// <summary>The listing row's columns (fixed names from ListItem.ListingRow), as PostgREST writes a JSON body: jsonb_populate_record.</summary>
    private static string Columns(JsonObject row) => string.Join(", ", row.Select((kv) => $"\"{kv.Key}\""));

    /// <summary>{ op: "save", id?, step, form }: creates or updates the draft, checked up to the step they've reached.</summary>
    private static async Task<IResult> SaveAsync(HttpContext ctx, Db db, Body b, Caller who, bool business, bool identity)
    {
        var userId = who.UserId!.Value;
        await ParcelOkAsync(db, b, who);
        var form = ListItem.Form.From(b.Truthy("form") ? b["form"] : null);
        var step = b.Text("step") is { } s && Order.Contains(s) ? s : "category";
        var idNum = b.Number("id");
        long? id = null;
        JsonObject? lot = null;
        if (!double.IsNaN(idNum) && idNum != 0)
        {
            id = Js.Id(idNum);
            lot = await MineAsync(db, id, userId);
            if (lot is null) return Members.Fail("We couldn't find that listing in your account.", 404);
            if ((string?)lot["status"] != "draft") return Members.Fail("It's listed now, so it can't be changed here. Ask us if something needs correcting.");
        }
        var ways = await WaysAsync(db, userId, form, lot);
        foreach (var each in Order.Take(Array.IndexOf(Order, step) + 1))
            if (ListItem.StepProblem(each, form, business, identity, ways) is { } problem) return Members.Fail(problem);
        var row = ListItem.ListingRow(form);
        var reserve = ReserveOf(form);
        var cols = Columns(row);
        if (lot is not null)
        {
            await db.ScalarAsync(Caller.Service, $"update lots set ({cols}) = (select {cols} from jsonb_populate_record(null::lots, $1)) where id = $2 and status = 'draft'",
                [Db.Json(row.ToJsonString()), id]);
            await TemplateAsync(db, b, userId, id!.Value);
            await ParcelAsync(db, b, who, id!.Value);
            if (Array.IndexOf(Order, step) >= Array.IndexOf(Order, "price")) await SaveReserveAsync(ctx, db, id!.Value, reserve);
            return Results.Json(new { ok = true, id });
        }
        // a new draft: at most 20 at a time
        if (long.Parse(await db.ScalarAsync(Caller.Service, "select count(*) from lots where seller_id = $1 and status = 'draft'", [userId]) ?? "0", CultureInfo.InvariantCulture) >= 20)
            return Members.Fail("You have 20 listings you haven't finished. Finish or delete some first.");
        var made = long.Parse((await db.ScalarAsync(Caller.Service,
            $"insert into lots ({cols}, status, seller_id) select {cols}, 'draft', $2 from jsonb_populate_record(null::lots, $1) returning id",
            [Db.Json(row.ToJsonString()), userId]))!, CultureInfo.InvariantCulture);
        await TemplateAsync(db, b, userId, made);
        await ParcelAsync(db, b, who, made);
        await SaveReserveAsync(ctx, db, made, reserve);
        return Results.Json(new { ok = true, id = made });
    }

    /// <summary>
    /// The shipping template the form says the listing is on (migration 92): put on it, or with null taken off it (its
    /// shipping stays, without combined shipping). Only when the form says (the website's does; the apps' don't yet), and
    /// only while the listing can still change.
    /// </summary>
    private static async Task TemplateAsync(Db db, Body b, Guid userId, long id)
    {
        if (!b.Has("shipTemplate")) return;
        var t = Js.Id(b.Number("shipTemplate"));
        await db.ScalarAsync(Caller.Service, "select shipping_template_link($1, $2, $3::bigint)::text", [userId, id, t is > 0 ? t : null]);
    }

    /// <summary>What it'll be sent in (migration 162), when the form says: checked before anything's saved, in the database's words, then kept
    /// on the listing after its template (whose own parcel it takes otherwise); null takes it away.</summary>
    private static async Task ParcelOkAsync(Db db, Body b, Caller who)
    {
        if (b["parcel"] is { } p) await db.ScalarAsync(who, "select parcel_clean($1::jsonb)::text", [Db.Json(p.ToJsonString())]);
    }

    private static async Task ParcelAsync(Db db, Body b, Caller who, long id)
    {
        if (b.Has("parcel")) await db.ScalarAsync(who, "select parcel_set('lot', $1, $2::jsonb)::text", [id, Db.Json(b["parcel"]?.ToJsonString() ?? "null")]);
    }

    /// <summary>
    /// How this seller's asking prices can show (migration 164; seller_price_ways()), with the way the listing shows its own
    /// already: it keeps that whatever happens to the package. Asked only when the form's price shows some other way than in full.
    /// </summary>
    internal static async Task<string[]?> WaysAsync(Db db, Guid userId, ListItem.Form form, JsonObject? lot) =>
        PriceWays.Special(form["price_type"])
            ? Ways(JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(seller_price_ways($1))::text", [userId]) ?? "[]"), lot).Select((x) => (string)x!).ToArray()
            : null;

    /// <summary>seller_price_ways()' answer, and the listing's own way when it isn't among them.</summary>
    private static JsonArray Ways(JsonNode? ways, JsonObject? lot)
    {
        var all = new JsonArray([.. (ways as JsonArray ?? []).Select((x) => x?.DeepClone())]);
        if (lot is not null && PriceWays.Special(lot["price_type"]) && !all.Any((x) => (string?)x == (string?)lot["price_type"])) all.Add(lot["price_type"]!.DeepClone());
        return all;
    }

    /// <summary>The reserve as the website reads it: its digits and dots, rounded (anything that isn't a number is none).</summary>
    private static double? ReserveOf(ListItem.Form form) =>
        Js.Truthy(form["reserve"]) && Js.Trim(Js.String(form["reserve"])).Length > 0
        && Js.Round(Js.StringToNumber(NotNumber().Replace(Js.String(form["reserve"]), ""))) is var rv && double.IsFinite(rv) ? rv : null;

    /// <summary>
    /// { op: "edit", id, form, pay? }: a change to their live listing until the first bid (migration 57), checked as a draft
    /// is at every step, then against what stays once it's live; the database decides the rest. A higher price band answers
    /// 402 with code "edit_fee" and the amount `due`, taken from the balance once it's sent back as `pay` (on the seller's
    /// account while monthly invoicing is on: `account`).
    /// </summary>
    private static async Task<IResult> EditAsync(HttpContext ctx, Db db, Body b, Caller who, bool business, bool identity)
    {
        var userId = who.UserId!.Value;
        var id = Js.Id(b.Number("id"));
        if (await MineAsync(db, id, userId) is not { } lot) return Members.Fail("We couldn't find that listing in your account.", 404);
        if ((string?)lot["status"] != "live" || !IsMarketLot(lot)) return Members.Fail(ListItem.EditWords("edit_closed"));
        var now = NowMs();
        var state = ListItem.EditState(lot, now);
        if (state != "open") return Members.Fail(ListItem.EditWords(state switch { "bids" => "edit_bids", "sold" => "edit_sold", _ => "edit_closed" }));
        var sent = b.Truthy("form") ? b["form"] : null;
        var form = ListItem.Form.From(sent);
        // a form from before Buy Now only (migration 89) says nothing of how many: the listing keeps its own
        if (sent is JsonObject so && !so.ContainsKey("quantity") && lot["quantity"] is { } had) form.Values["quantity"] = Js.String(had);
        // whether it takes offers (migration 150) is changed on its own, as the seller can any time; a form that doesn't say leaves it
        bool? offers = sent is JsonObject said && said.ContainsKey("takes_offers") && Js.Truthy(said["takes_offers"]) != Js.Truthy(lot["takes_offers"])
            ? Js.Truthy(said["takes_offers"]) : null;
        var ways = await WaysAsync(db, userId, form, lot);
        foreach (var each in Order)
            if (ListItem.StepProblem(each, form, business, identity, ways) is { } problem) return Members.Fail(problem);
        await ParcelOkAsync(db, b, who);
        var before = await db.ScalarAsync(Caller.Service, "select reserve_price::text from lot_private where lot_id = $1", [id]);
        var was = new ListItem.Form(ListItem.FormFromRow(lot, before is null ? null : Js.StringToNumber(before)));
        if (ListItem.EditProblem(was, form, ListItem.EditLocks(lot, now)) is { } locked) return Members.Fail(locked);
        var pay = b.Number("pay");
        try
        {
            var edited = await db.ScalarAsync(Caller.Service, "select seller_edit_listing($1, $2, $3, $4::float8::numeric, $5::float8::numeric)::text",
                [id, userId, Db.Json(ListItem.ListingRow(form).ToJsonString()), ReserveOf(form), double.IsFinite(pay) && pay > 0 ? pay : null]);
            await TemplateAsync(db, b, userId, id!.Value);
            await ParcelAsync(db, b, who, id!.Value);
            if (offers is { } on && !(on && business)) await db.ScalarAsync(who, "select price_offers_switch($1, $2)::text", [id, on]);
            return Edge.Json(edited ?? "{}");
        }
        catch (PostgresException e) when (ErrorWords.EditFee().Match(e.MessageText) is { Success: true } fee)
        {
            // a higher price band: the amount, for the seller to agree to before it comes off their balance (or, with monthly
            // invoicing on, goes on their account: migration 82)
            var due = Js.StringToNumber(fee.Groups[1].Value);
            var account = await db.ScalarAsync(Caller.Service, "select billing_on($1)::text", [userId]) == "true";
            return Results.Json(new JsonObject
            {
                ["error"] = account ? Billing.Said("editFee").Replace("{due}", ErrorWords.Cents(due), StringComparison.Ordinal) : Members.Friendly(e, Log(ctx)),
                ["code"] = "edit_fee", ["due"] = due, ["account"] = account,
            }, statusCode: 402);
        }
    }

    private static Task SaveReserveAsync(HttpContext ctx, Db db, long id, double? reserve) => UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, """
        insert into lot_private (lot_id, reserve_price) values ($1, $2::float8) on conflict (lot_id) do update set reserve_price = excluded.reserve_price
        """, [id, reserve]));

    /// <summary>
    /// { op: "confirm", id, … }: the seller terms and declarations (each ticked), the street address (the buyer gets it
    /// only once they've paid), the account the buyer pays, and their member name if they haven't one. Whether it's a
    /// business selling (with its ABN and GST) is the seller's membership (migration 87), never something asked here.
    /// With an asking price (migration 64) the seller gives a buyer their address and account themselves: we keep neither.
    /// </summary>
    private static async Task<IResult> ConfirmAsync(HttpContext ctx, Db db, Body b, Caller who, JsonNode me, bool business, bool identity)
    {
        var userId = who.UserId!.Value;
        var id = Js.Id(b.Number("id"));
        if (await MineAsync(db, id, userId) is not { } lot) return Members.Fail("We couldn't find that listing in your account.", 404);
        if ((string?)lot["status"] != "draft") return Members.Fail("It's listed already.");
        // a personal membership that's listed its share of vehicles hears it here, before it pays for one that can't go live
        try
        {
            await db.ScalarAsync(Caller.Service, "select platform_listing_limit($1)", [id]);
        }
        catch (PostgresException e) when (e.MessageText.StartsWith("not_ready:", StringComparison.Ordinal))
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
        var form = new ListItem.Form(ListItem.FormFromRow(lot));
        var ways = await WaysAsync(db, userId, form, lot);
        foreach (var each in Order.Take(Array.IndexOf(Order, "delivery") + 1))
            if (ListItem.StepProblem(each, form, business, identity, ways) is { } problem) return Members.Fail(problem);
        var ticked = b["acknowledgements"] as JsonArray;
        var acks = ListItem.SellerAcks
            .Where((k) => ticked?.Any((x) => x is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == k) == true).ToArray();
        if (acks.Length < ListItem.SellerAcks.Count) return Members.Fail("Tick each box to agree to it.");
        if (!b.Truthy("agree")) return Members.Fail("Tick the box to accept the seller terms.");
        var asking = form.Asking;
        var address = asking ? "" : Txt(b["address"]);
        if (!asking && address.Length < 8) return Members.Fail("Add the street address where it is. Buyers get it only once you've confirmed their payment.");
        var bank = b["bank"] as JsonObject;
        string Digits(string key) => NotDigit().Replace(Js.Truthy(bank?[key]) ? Js.String(bank![key]) : "", "");
        var bsb = Digits("bsb");
        var account = Digits("account");
        var bankName = Txt(bank?["name"], 120);
        var payid = Txt(bank?["payid"], 120);
        var needsBank = !asking && form.PayMethods.Any((m) => m is "bank" or "payid");
        if (needsBank && (!SixDigits().IsMatch(bsb) || !AccountDigits().IsMatch(account) || bankName.Length < 2))
            return Members.Fail("Add the account the buyer pays into (name, 6-digit BSB and account number). They see it only once they've won.");
        if (needsBank && form.PayMethods.Contains("payid") && payid.Length < 5) return Members.Fail("Add your PayID (an email address, mobile number or ABN).");
        // the account buyers pay into: the first thing somebody who'd got into a seller's account would change
        var vault = ctx.RequestServices.GetRequiredService<Vault>();
        var bankMoved = needsBank && !await SameBankAsync(db, vault, userId, bankName, bsb, account, payid);
        if (bankMoved && await Fresh.FirstAsync(ctx, "The account your buyers pay can only be added or changed on Tyrebiter itself. Once it's there, list with the same one.") is { } first) return first;
        // a business's listing when its membership is a business one (migration 87), with its ABN and GST as the member
        // gave them; never what this form says (the database holds a listing to its seller's membership too)
        var abn = business && Js.Truthy(me["abn"]) ? Js.String(me["abn"]) : null;
        var gst = business && me["gst_registered"] is JsonValue gv && gv.GetValueKind() == JsonValueKind.True;
        // the member name shows on the listing and with feedback (migration 48)
        if (string.IsNullOrEmpty(await db.ScalarAsync(who, "select name from member_names where user_id = auth.uid()")))
        {
            var name = Txt(b["memberName"], 20);
            if (name.Length == 0) return Members.Fail("Choose your member name: it's shown on your listing instead of your real name.");
            // checked and worded as /api/member-name does it
            if (Words.MemberNameProblem(name) is { } nameProblem) return Members.Fail(nameProblem);
            try
            {
                await db.ScalarAsync(who, "select set_member_name(p_name => $1)", [name]);
            }
            catch (PostgresException e)
            {
                return Members.Fail(e, ErrorWords.Feedback(e.MessageText));
            }
        }
        string? fee = null;
        await UncheckedAsync(ctx, async () => fee = await db.ScalarAsync(Caller.Service, "select listing_fee_amount()::text"));
        await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, "update seller_agreements set status = 'superseded' where lot_id = $1 and status = 'signed'", [id]));
        var signed = Js.Trim($"{(Js.Truthy(me["first_name"]) ? Js.String(me["first_name"]) : "")} {(Js.Truthy(me["last_name"]) ? Js.String(me["last_name"]) : "")}");
        try
        {
            await db.ScalarAsync(Caller.Service, """
                insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures, gst_registered, abn, owner_type, acknowledgements, ip, user_agent)
                values ($1, $2, $3, $4, jsonb_build_object('listing_fee', coalesce($5::numeric, 49)::float8), jsonb_build_object('business', $6::text), $7, $8, $9, $10, $11, $12)
                """, [id, userId, $"market-{ListItem.TermsVersion}", signed.Length > 0 ? signed : await who.EmailAsync(db), fee, business ? "yes" : "no", gst, abn,
                    business ? "company" : "individual", acks, Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString()]);
        }
        catch (NpgsqlException)
        {
            return Members.Fail("We couldn't save that. Try again.");
        }
        var notes = Txt(b["addressNotes"], 300);
        await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, """
            update lots set disclosures = coalesce(disclosures, '{}'::jsonb) || jsonb_build_object('business', $2::text), gst_status = $3 where id = $1
            """, [id, business ? "yes" : "no", gst ? "inc" : "private"]));
        if (!asking)
            await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, """
                insert into lot_private (lot_id, seller_address, pickup_notes) values ($1, $2, $3)
                on conflict (lot_id) do update set seller_address = excluded.seller_address, pickup_notes = excluded.pickup_notes
                """, [id, address, notes.Length > 0 ? notes : null]));
        // (sealed: Security/Vault.cs. The one they had is kept a while, and a buyer who's still to pay is told: migration 181)
        if (bankMoved)
            await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, """
                insert into seller_bank (seller_id, account_name, bsb, account_number, payid, confirmed_at, updated_at) values ($1, $2, $3, $4, $5, null, now())
                on conflict (seller_id) do update set account_name = excluded.account_name, bsb = excluded.bsb, account_number = excluded.account_number,
                  payid = excluded.payid, confirmed_at = null, updated_at = now()
                """, [userId, bankName, $"{bsb[..3]}-{bsb[3..]}", vault.KeepAccount(Vault.Sellers, userId, bsb, account), payid.Length > 0 ? vault.KeepPayId(userId, payid) : null]));
        if (bankMoved) await Fresh.ToldAsync(ctx, "bank", "noticeBank", account[^3..], new() { ["to"] = account[^3..] });
        return Results.Json(new { ok = true });
    }

    /// <summary>Whether that's the account (its name and PayID with it) their buyers pay already.</summary>
    private static async Task<bool> SameBankAsync(Db db, Vault vault, Guid seller, string name, string bsb, string account, string payid)
    {
        if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(b)::text from seller_bank b where seller_id = $1", [seller]) ?? "null") is not JsonObject has) return false;
        string Has(string key) => Js.Truthy(has[key]) ? Js.String(has[key]) : "";
        return NotDigit().Replace(Has("bsb"), "") == bsb && vault.Account(Vault.Sellers, seller, Has("account_number")) == account
            && string.Equals(vault.PayId(seller, Has("payid")) ?? "", payid, StringComparison.OrdinalIgnoreCase) && string.Equals(Has("account_name").Trim(), name, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>The account their own buyers pay, opened for the seller who gave it, to check on List an item's last step.</summary>
    private static JsonObject? Opened(HttpContext ctx, Guid seller, JsonObject? bank)
    {
        if (bank is null) return null;
        var vault = ctx.RequestServices.GetRequiredService<Vault>();
        var mine = bank.DeepClone().AsObject();
        mine["account"] = vault.Account(Vault.Sellers, seller, (string?)bank["account"]) ?? "";
        mine["payid"] = vault.PayId(seller, (string?)bank["payid"]) ?? "";
        return mine;
    }

    /// <summary>{ op: "delete", id }: a draft that isn't paid for is cancelled, and its photos removed.</summary>
    private static async Task<IResult> DeleteAsync(Db db, IMediaStore media, Body b, Guid userId)
    {
        var id = Js.Id(b.Number("id"));
        if (await MineAsync(db, id, userId) is not { } lot) return Members.Fail("We couldn't find that listing in your account.", 404);
        if ((string?)lot["status"] != "draft") return Members.Fail("Only a listing that isn't live yet can be deleted.");
        if (await db.ScalarAsync(Caller.Service, "select id::text from listing_fees where lot_id = $1 and status = 'paid' limit 1", [id]) is not null)
            return Members.Fail("It's paid for, so it can't be deleted. List it, or ask us about a refund.");
        var paths = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(path), '[]')::text from lot_photos where lot_id = $1", [id]) ?? "[]")!
            .AsArray().Select((p) => (string)p!).ToList();
        await db.ScalarAsync(Caller.Service, "update lots set status = 'cancelled' where id = $1 and status = 'draft'", [id]);
        if (paths.Count > 0) await media.DeleteAsync(PhotoFolder, paths);
        return Results.Json(new { ok = true });
    }

    /// <summary>A listing of theirs that can still take photos (a draft, or live).</summary>
    private static async Task<bool> OwnedAsync(Db db, long? lotId, Guid userId) =>
        lotId is not null && await db.ScalarAsync(Caller.Service, "select 1 from lots where id = $1 and seller_id = $2 and status in ('draft', 'live', 'scheduled')", [lotId, userId]) is not null;

    /// <summary>
    /// POST (form data: lotId, file): one photo. The bytes are checked (JPEG, PNG or WebP, by their first bytes), stripped
    /// of everything but the picture (place, camera and the rest), stored, then added; how many a listing can have is the
    /// database's rule (media_limit).
    /// </summary>
    internal static async Task<IResult> AddPhoto(HttpContext ctx, Db db, Limits limits, IMediaStore media, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var userId = who.UserId!.Value;
        if (!await limits.AllowAsync($"listing-photo:{userId}", 200, 3600)) return Members.Fail("Too many photos in an hour. Try again soon.", 429);
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        // Number(form.get("lotId")): nothing is 0; a file sent as the lotId isn't a number
        var lotNumber = form is null ? double.NaN
            : form.TryGetValue("lotId", out var lotText) ? Js.StringToNumber(lotText.FirstOrDefault() ?? "")
            : form.Files.GetFile("lotId") is not null ? double.NaN : 0;
        var lotId = Js.Id(lotNumber);
        var file = form?.Files.GetFile("file");
        if (form is null || lotId is null || file is null) return Members.Fail("Choose a photo.");
        return await PhotoAsync(ctx, db, media, site, userId, lotId.Value, file);
    }

    /// <summary>
    /// One photo for a listing of theirs (the website's and the apps' AddPhoto, and the API for businesses'): checked,
    /// stripped of everything but the picture, stored, then added.
    /// </summary>
    internal static async Task<IResult> PhotoAsync(HttpContext ctx, Db db, IMediaStore media, IOptions<SiteOptions> site, Guid userId, long lotId, IFormFile file)
    {
        if (!await OwnedAsync(db, lotId, userId)) return Members.Fail("We couldn't find that listing in your account.", 404);
        if (file.Length > MaxPhotoBytes) return Members.Fail("That photo is too big. Try a smaller one.");
        byte[] raw;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            raw = ms.ToArray();
        }
        if (ImageMetadata.TooBig(raw)) return Members.Fail("That photo's too big across. Save it smaller, then try again.");
        if (ImageMetadata.Strip(raw) is not { } clean) return Members.Fail("Photos must be JPEG, PNG or WebP.");
        var count = long.Parse(await db.ScalarAsync(Caller.Service, "select count(*) from lot_photos where lot_id = $1", [lotId]) ?? "0", CultureInfo.InvariantCulture);
        var path = $"{lotId}/{Guid.NewGuid()}.{ImageMetadata.Extension(clean.Kind)}";
        if (!await media.PutAsync(PhotoFolder, path, clean.Bytes, ImageMetadata.ContentType(clean.Kind))) return Members.Fail(ctx.RequestServices.GetRequiredService<Outside>().Said("photos") ?? "We couldn't store that photo. Try again.");
        try
        {
            var photo = await db.ScalarAsync(Caller.Service, """
                insert into lot_photos (lot_id, path, sort) values ($1, $2, $3)
                returning jsonb_build_object('id', id, 'path', path, 'sort', sort, 'url', $4 || '/lot-photos/' || path)::text
                """, [lotId, path, (int)count, site.Value.PhotoBase]);
            return Edge.Json($"{{\"ok\":true,\"photo\":{photo}}}");
        }
        catch (PostgresException e)
        {
            await media.DeleteAsync(PhotoFolder, [path]);
            if (!e.MessageText.Contains("media_limit", StringComparison.Ordinal)) return Members.Fail(e, "We couldn't add that photo.");
            // error.message.split("media_limit:")[1]?.split("\n")[0]
            var said = e.MessageText.Split("media_limit:") is { Length: > 1 } parts ? parts[1].Split('\n')[0] : "";
            return Members.Fail(said.Length > 0 ? said : "That's as many photos as this listing can have.");
        }
    }

    /// <summary>
    /// POST { lotId, video }: the listing's video (migration 124), the YouTube link the seller pasted, read as the website
    /// reads it (<see cref="ListingVideo.YouTubeId"/>); "" takes it off. YouTube is asked first whether it plays on other
    /// sites (a slow or down YouTube never stops it); the rest is the database's (listing_video_set(): theirs and open, room
    /// beside its photos, for parts and gear from a business with a store).
    /// </summary>
    internal static async Task<IResult> SetVideo(HttpContext ctx, Db db, Limits limits, IVideoCheck videos)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"listing-video:{who.UserId}", 60, 3600)) return Members.Fail("Too many changes in an hour. Try again soon.", 429);
        if (Js.Id(b.Number("lotId")) is not { } lotId || lotId <= 0) return Members.Fail("Which listing?");
        var text = Js.Trim(b.TextOrEmpty("video"));
        string? id = null;
        if (text.Length > 0)
        {
            if (ListingVideo.YouTubeId(text) is not { } found) return Members.Fail(ListingVideo.Word("notYouTube"));
            if (await videos.CheckAsync(found, ctx.RequestAborted) == VideoState.Not) return Members.Fail(ListingVideo.Word("cantPlay"));
            id = found;
        }
        string? r;
        try
        {
            r = await db.ScalarAsync(who, "select listing_video_set($1::bigint, $2::text)::text", [lotId, id], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
        var cache = ctx.RequestServices.GetRequiredService<PublicCache>();
        cache.Forget($"lot:{lotId}");
        var youtube = (JsonNode.Parse(r ?? "{}") as JsonObject)?["youtube"]?.GetValue<string>();
        return Edge.Json(new JsonObject
        {
            ["ok"] = true, ["video"] = youtube, ["watch"] = youtube is null ? null : ListingVideo.Watch(youtube),
            ["said"] = ListingVideo.Word(youtube is null ? "removed" : "added"),
        }.ToJsonString());
    }

    /// <summary>DELETE { lotId, id }: removes one photo.</summary>
    internal static async Task<IResult> RemovePhoto(HttpContext ctx, Db db, IMediaStore media)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var lotId = Js.Id(b.Number("lotId"));
        if (!await OwnedAsync(db, lotId, who.UserId!.Value)) return Members.Fail("We couldn't find that listing in your account.", 404);
        var photoId = PgUuid(b.TextOrEmpty("id"));
        var path = photoId is null ? null : await db.ScalarAsync(Caller.Service, "select path from lot_photos where id = $1 and lot_id = $2", [photoId, lotId]);
        if (path is null) return Members.Fail("That photo has gone already.");
        await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, "delete from lot_photos where id = $1", [photoId]));
        await media.DeleteAsync(PhotoFolder, [path]);
        return Results.Json(new { ok = true });
    }

    /// <summary>PUT { lotId, order: [ids] }: the photos in the seller's order (the first is the cover); up to 30.</summary>
    internal static async Task<IResult> OrderPhotos(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var lotId = Js.Id(b.Number("lotId"));
        if (!await OwnedAsync(db, lotId, who.UserId!.Value)) return Members.Fail("We couldn't find that listing in your account.", 404);
        // each id at its place in the list (one Postgres can't read is skipped, as the website's update of it fails)
        var order = (b["order"] as JsonArray ?? []).Select((x) => Js.String(x)).Take(30).Select((s, n) => (Id: PgUuid(s), N: n)).Where((p) => p.Id is not null).ToArray();
        if (order.Length > 0)
            await UncheckedAsync(ctx, () => db.ScalarAsync(Caller.Service, """
                update lot_photos p set sort = o.n from unnest($2::uuid[], $3::int[]) o(id, n) where p.id = o.id and p.lot_id = $1
                """, [lotId, order.Select((p) => p.Id!.Value).ToArray(), order.Select((p) => p.N).ToArray()]));
        return Results.Json(new { ok = true });
    }

    [GeneratedRegex("[^0-9.]")] private static partial Regex NotNumber();
    [GeneratedRegex("[^0-9]")] private static partial Regex NotDigit();
    [GeneratedRegex("^[0-9]{6}\\z")] private static partial Regex SixDigits();
    [GeneratedRegex("^[0-9]{5,10}\\z")] private static partial Regex AccountDigits();

    // uuid_in: an optional "{", 32 hex digits with an optional "-" after each group of four (but the last), the "}" to match
    [GeneratedRegex("^(?<open>\\{)?(?<hex>[0-9a-fA-F]{4})(?:-?(?<hex>[0-9a-fA-F]{4})){7}(?(open)\\})\\z")] private static partial Regex UuidText();
}
