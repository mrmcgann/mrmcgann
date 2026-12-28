using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Stock uploads and dealer feeds (migration 77; src/lib/stockFile.ts): reading a dealer's stock file. Its first row
/// names its columns (ours, or the names dealer software gives them); each row after is a listing with an asking price,
/// matched by its stock number, or (migration 91, the reference site's bulk listing tool) parts and gear Buy Now only, with how
/// many there are, its condition, pick-up and shipping. A row becomes List an item's own form (<see cref="ListItem.Form"/>), so it's checked by
/// List an item's own rules, with the words they say. The columns, the names, what a cell can say and the words come
/// from shared.json "stock" (api/tools/export-shared.mjs).
/// </summary>
public static partial class Stock
{
    private sealed record Column(string Key, string Head, string[] Names);

    public sealed record Limit(int Rows, int Bytes, int Photos, int PhotoBytes, int RefChars, double FeedHours, int EndedDays, double DownShare, int DownFrom);

    private sealed record CategoryWords(string Key, string[] Names, string[][] Kinds);

    private sealed record Value(string[] Yes, string[] No, string[] Sold, string[] Off, Dictionary<string, string> Categories,
        Dictionary<string, Dictionary<string, string>> Kinds, Dictionary<string, string[]> Fuels, Dictionary<string, string[]> Transmissions,
        Dictionary<string, string> States, Dictionary<string, string[]> Conditions, string[] PickupOnly, string[] ShipFree, string[] ShipNone, string[] ShipLater);

    private sealed record Lists(Limit Limits, Column[] Columns, JsonObject PhotoColumn, Value Values, CategoryWords[] Categories, string[] Acks, JsonObject Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();
    private static readonly Regex PhotoColumn = JsRegex.Create((string)Shared.PhotoColumn["source"]!, ((string?)Shared.PhotoColumn["flags"] ?? "").Contains('i', StringComparison.Ordinal));

    /// <summary>Every name a column goes by, normalised, to its key and how strongly it's that column (lower first).</summary>
    private static readonly Dictionary<string, (string Key, int Rank)> Names = BuildNames();

    /// <summary>A category's words (its key, name, short name and one, and its aliases) to "category" or "category:kind".</summary>
    private static readonly Dictionary<string, string> CategoryOf = BuildCategories();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["stock"] ?? throw new InvalidOperationException("shared.json has no stock: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's stock is empty");
    }

    private static Dictionary<string, (string Key, int Rank)> BuildNames()
    {
        var d = new Dictionary<string, (string, int)>(StringComparer.Ordinal);
        foreach (var c in Shared.Columns)
        {
            // the names in their order (the head first, unless it's among them: then where it stands)
            var names = c.Names.Select(Norm).ToList();
            if (!names.Contains(Norm(c.Head))) names.Insert(0, Norm(c.Head));
            for (var i = 0; i < names.Count; i++) d.TryAdd(names[i], (c.Key, i));
        }
        return d;
    }

    private static Dictionary<string, string> BuildCategories()
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var c in Shared.Categories)
            foreach (var n in c.Names) d.TryAdd(Norm(n), c.Key);
        foreach (var (k, v) in Shared.Values.Categories) d.TryAdd(Norm(k), v);
        return d;
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>DEALER_STOCK_ACKS' keys: what a business declares once for every listing its file makes.</summary>
    public static IReadOnlyList<string> Acks => Shared.Acks;

    /// <summary>The template's column heads, by key (what changed is said in them).</summary>
    public static string Head(string key) => Shared.Columns.FirstOrDefault((c) => c.Key == key)?.Head ?? key;

    /// <summary>STOCK_WORDS: a word by its path ("noRef", "ended.sold"), with {row}, {n}, {of}, {day} and {why} filled in.</summary>
    public static string Words(string path, params (string Name, string Value)[] fill)
    {
        JsonNode? n = Shared.Words;
        foreach (var part in path.Split('.')) n = n?[part];
        var text = n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : path;
        foreach (var (name, value) in fill) text = text.Replace("{" + name + "}", value, StringComparison.Ordinal);
        return text;
    }

    /// <summary>A name as it's matched: lower case, everything but letters and digits a single space.</summary>
    public static string Norm(string? s) => Spaces().Replace(NotWord().Replace((s ?? "").ToLowerInvariant(), " "), " ").Trim();

    // -----------------------------------------------------------------------------------------------------------------
    // The file
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>A row: its number in the file (the column names are row 1), its cells by column, and its photos.</summary>
    public sealed record Row(int Line, string Ref, Dictionary<string, string> Cells, List<string> Photos);

    /// <summary>A file read: the columns it has, and its rows.</summary>
    public sealed record StockFile(HashSet<string> Keys, bool HasPhotos, List<Row> Rows);

    /// <summary>The file read, or the words' key for why it can't be.</summary>
    public static (StockFile? File, string? Problem) Read(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return (null, "empty");
        if (Encoding.UTF8.GetByteCount(text) > Shared.Limits.Bytes) return (null, "tooBig");
        // a spreadsheet saved as itself, not as text
        if (text.StartsWith("PK", StringComparison.Ordinal) || text.Contains('\0', StringComparison.Ordinal)) return (null, "notCsv");
        var rows = Csv.Read(text.TrimStart('\uFEFF'), byHead: true).Where((r) => r.Any((c) => c.Trim().Length > 0)).ToList();
        if (rows.Count == 0) return (null, "empty");
        // the columns: each key from the name it's given most strongly; numbered photo columns in their numbers' order
        var head = rows[0];
        var at = new Dictionary<string, (int Index, int Rank)>(StringComparer.Ordinal);
        var photoAt = new List<(int Index, int Number)>();
        for (var i = 0; i < head.Count; i++)
        {
            var name = Norm(head[i]);
            if (name.Length == 0) continue;
            if (Names.TryGetValue(name, out var k))
            {
                if (!at.TryGetValue(k.Key, out var was) || k.Rank < was.Rank) at[k.Key] = (i, k.Rank);
            }
            else if (PhotoColumn.Match(name) is { Success: true } m)
            {
                photoAt.Add((i, int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)));
            }
        }
        if (at.Count == 0 && photoAt.Count == 0) return (null, "noHead");
        if (!at.ContainsKey("stock_ref")) return (null, "noRefColumn");
        if (!at.ContainsKey("asking_price")) return (null, "noPriceColumn");
        if (rows.Count - 1 > Shared.Limits.Rows) return (null, "tooMany");
        if (rows.Count == 1) return (null, "empty");
        photoAt = [.. photoAt.OrderBy((p) => p.Number).ThenBy((p) => p.Index)];
        var list = new List<Row>();
        for (var r = 1; r < rows.Count; r++)
        {
            var row = rows[r];
            string Cell(int i) => i < row.Count ? row[i].Trim() : "";
            var cells = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (key, (index, _)) in at)
                if (Cell(index) is { Length: > 0 } v) cells[key] = v;
                // a part's shipping left empty is shipping its seller arranges after the sale (the reference site's: costs unknown);
                // a video left empty takes off one a file put on (migration 126)
                else if (key is "shipping" or "video") cells[key] = "";
            var photos = new List<string>();
            if (at.TryGetValue("photos", out var p)) photos.AddRange(Addresses(Cell(p.Index)));
            foreach (var (index, _) in photoAt) photos.AddRange(Addresses(Cell(index)));
            photos = [.. photos.Distinct(StringComparer.Ordinal).Take(Shared.Limits.Photos)];
            list.Add(new(r + 1, cells.GetValueOrDefault("stock_ref") ?? "", cells, photos));
        }
        return (new([.. at.Keys], at.ContainsKey("photos") || photoAt.Count > 0, list), null);
    }

    /// <summary>
    /// A cell's photo addresses, in order: split at semicolons, pipes, spaces and new lines (and a comma before the next
    /// address); an http:// one is asked for as https://; anything that isn't an https:// address is left out.
    /// </summary>
    public static IEnumerable<string> Addresses(string cell)
    {
        foreach (var part in AddressSplit().Split(cell))
        {
            var u = part.Trim().Trim('"', '\'');
            if (u.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) u = "https://" + u[7..];
            if (u.Length is > 12 and <= 2000 && u.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                && Uri.TryCreate(u, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.Host.Length > 0)
                yield return "https://" + u[8..];
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // A row as List an item's form
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// A row's video (migration 126), when its file has a Video column: <see cref="Id"/>, the video's id (its link or key
    /// read as List an item reads a pasted link, <see cref="ListingVideo.YouTubeId"/>); none for an empty cell (a video the
    /// file put on comes off); or <see cref="Bad"/>, a cell that isn't a YouTube link (its video stays as it is).
    /// </summary>
    public sealed record VideoCell(string? Id, bool Bad);

    /// <summary>The row's video, or null when its file has no Video column (its listing's video stays as it is).</summary>
    public static VideoCell? Video(Row r) =>
        !r.Cells.TryGetValue("video", out var cell) ? null
        : cell.Trim().Length == 0 ? new(null, false)
        : ListingVideo.YouTubeId(cell) is { } id ? new(id, false) : new(null, true);

    /// <summary>What a status cell says: for sale (""), "sold", or "off" (take it down).</summary>
    public static string Status(Row r) => r.Cells.GetValueOrDefault("status") is { } s
        ? Shared.Values.Sold.Contains(Norm(s)) ? "sold" : Shared.Values.Off.Contains(Norm(s)) ? "off" : ""
        : "";

    private static bool? YesNo(string s)
    {
        var n = Norm(s);
        return Shared.Values.Yes.Contains(n) ? true : Shared.Values.No.Contains(n) ? false : null;
    }

    /// <summary>A category's key and the kind its name says ("Utes" is a car, a ute), or null.</summary>
    public static (string Category, string? Kind)? Category(string cell)
    {
        if (!CategoryOf.TryGetValue(Norm(cell), out var v)) return null;
        var parts = v.Split(':', 2);
        return (parts[0], parts.Length > 1 ? parts[1] : null);
    }

    /// <summary>A kind of the category by its key, its name or another name dealer software gives it, or null.</summary>
    public static string? Kind(string category, string cell)
    {
        var n = Norm(cell);
        var c = Shared.Categories.FirstOrDefault((x) => x.Key == category);
        if (c is null) return null;
        foreach (var k in c.Kinds)
            if (Norm(k[0]) == n || Norm(k[1]) == n) return k[0];
        if (Shared.Values.Kinds.TryGetValue(category, out var more) && more.TryGetValue(n, out var key)) return key;
        // "Hatchback 5dr", "Dual Cab Utility 4x4": the longest name that starts it
        return c.Kinds.Select((k) => (Key: k[0], Name: Norm(k[1])))
            .Concat(more?.Select((kv) => (Key: kv.Value, Name: Norm(kv.Key))) ?? [])
            .Where((k) => k.Name.Length >= 3 && n.StartsWith(k.Name + " ", StringComparison.Ordinal))
            .OrderByDescending((k) => k.Name.Length).Select((k) => k.Key).FirstOrDefault();
    }

    private static string? OneOf(Dictionary<string, string[]> lists, string cell)
    {
        var n = Norm(cell);
        foreach (var (key, names) in lists)
            if (names.Contains(n)) return key;
        foreach (var (key, names) in lists)
            if (names.Any((x) => x.Length >= 3 && n.StartsWith(x + " ", StringComparison.Ordinal))) return key;
        return null;
    }

    /// <summary>How many a cell says (a number, "12 units"; 0 is out of stock), or null: never one with a minus.</summary>
    public static double? Quantity(string cell) =>
        cell.Contains('-') || cell.Contains('\u2212') ? null : ListItem.Num(cell);

    /// <summary>A part's condition: "new" or "used" (the reference site's is_new: Yes is new, No is used), or null.</summary>
    public static string? Condition(string cell)
    {
        if (OneOf(Shared.Values.Conditions, cell) is { } c) return c;
        return YesNo(cell) switch { true => "new", false => "used", _ => null };
    }

    /// <summary>Who can pick it up: Yes ("allowed"), No ("none"), or Only ("must"); null for anything else.</summary>
    public static string? Pickup(string cell)
    {
        var n = Norm(cell);
        if (n is "allowed" or "must" or "none") return n;
        if (Shared.Values.PickupOnly.Contains(n)) return "must";
        return YesNo(cell) switch { true => "allowed", false => "none", _ => null };
    }

    /// <summary>A part's shipping as a file writes it.</summary>
    public sealed record ShipCell(bool Free, bool Later, List<(string Label, double Cost)> Costs);

    /// <summary>
    /// A shipping cell as the reference site's bulk listing tool writes it: each cost and what it is ("15=Courier Australia-wide;
    /// 8=Brisbane metro", either way round, or "Courier: 15"), up to 10; Free (free shipping Australia-wide), None
    /// (pick-up only), or empty or Later (shipping its seller arranges after the sale). Null when it can't be read.
    /// </summary>
    public static ShipCell? Shipping(string cell)
    {
        var n = Norm(cell);
        if (n.Length == 0 || Shared.Values.ShipLater.Contains(n)) return new(false, true, []);
        if (Shared.Values.ShipFree.Contains(n)) return new(true, false, []);
        if (Shared.Values.ShipNone.Contains(n)) return new(false, false, []);
        var costs = new List<(string, double)>();
        foreach (var raw in ShipSplit().Split(cell))
        {
            var part = raw.Trim();
            if (part.Length == 0) continue;
            var at = part.IndexOfAny(['=', ':']);
            if (at < 0)
            {
                // a cost alone is shipping Australia-wide
                if (BankStatement.Money(part) is { } only && only >= 0) costs.Add(("Shipping Australia-wide", (double)only));
                else return null;
                continue;
            }
            var a = part[..at].Trim();
            var b = part[(at + 1)..].Trim();
            // the side that's an amount is the cost (the reference site writes it first); "Free" is nothing
            static decimal? Cost(string s) => Norm(s) == "free" ? 0 : BankStatement.Money(s);
            var (label, cost) = Cost(a) is { } x && Cost(b) is null ? (b, x) : Cost(b) is { } y && Cost(a) is null ? (a, y) : ("", (decimal?)null);
            if (cost is null || cost < 0 || cost > 20_000 || label.Length < 2) return null;
            costs.Add((label.Length > 40 ? label[..40].Trim() : label, (double)decimal.Round(cost.Value, 2, MidpointRounding.AwayFromZero)));
        }
        if (costs.Count == 0 || costs.Count > ListItem.ShipMax) return null;
        return new(false, false, costs);
    }

    /// <summary>The year in a cell ("2019", "06/2019", "2019 model"), or the cell as it is.</summary>
    private static string Year(string cell) => YearIn().Match(cell) is { Success: true } m ? m.Value : cell;

    /// <summary>Whole dollars from a price as dealer software writes it ("$52,990.00"), or the cell as it is.</summary>
    private static string Dollars(string cell) =>
        BankStatement.Money(cell) is { } d && d > 0 ? decimal.Round(d, 0, MidpointRounding.AwayFromZero).ToString(CultureInfo.InvariantCulture) : cell;

    /// <summary>An engine's size in cc: given in litres (under 30) it's made cc.</summary>
    private static string Cc(string cell) =>
        ListItem.Num(cell) is { } n && n > 0 ? (n < 30 ? Math.Round(n * 1000) : Math.Round(n)).ToString(CultureInfo.InvariantCulture) : cell;

    private static readonly string[] TitleParts = ["year", "make", "model", "variant"];

    /// <summary>suggestTitle(): the year, make, model and variant, the way the reference site titles a vehicle.</summary>
    public static string SuggestTitle(ListItem.Form f)
    {
        if (ListItem.IsParts(f.S("category"))) return "";
        var t = string.Join(' ', TitleParts.Select((k) => f.S(k).Trim()).Where((s) => s.Length > 0));
        return t.Length > 80 ? t[..80] : t;
    }

    /// <summary>
    /// The row as List an item's form: over <paramref name="current"/> (the listing's own form, when it has one: only what
    /// the row says changes it) or a new listing's (the blank form, with an asking price and the stock settings' place for
    /// a row that doesn't say where).
    /// </summary>
    public static ListItem.Form Form(Row r, JsonObject? current, JsonObject? place, IReadOnlyDictionary<string, JsonObject>? templates = null)
    {
        var f = current is not null ? (JsonObject)current.DeepClone() : ListItem.Form.From(null).Values;
        if (current is null && place is not null)
            foreach (var k in new[] { "suburb", "state", "postcode" })
                if (place[k] is JsonValue v && v.GetValueKind() == JsonValueKind.String) f[k] = v.GetValue<string>();
        string? C(string key) => r.Cells.TryGetValue(key, out var v) ? v : null;
        // the category (a car unless it says), and the kind it names or the row's body style
        if (C("category") is { } cat)
        {
            var found = Category(cat);
            f["category"] = found?.Category ?? "";
            if (found?.Kind is { } implied && C("kind") is null) f["kind"] = implied;
        }
        else if (current is null)
        {
            f["category"] = "cars";
        }
        if (C("kind") is { } kind) f["kind"] = Kind(Js.String(f["category"]), kind) ?? "";
        // parts and gear are Buy Now only (the reference site's bulk listing tool); anything else, an asking price
        var parts = ListItem.IsParts(Js.String(f["category"]));
        f["sale"] = parts ? "buynow" : "classified";
        if (parts && current is null) f["run_days"] = Plans.RunDaysMax.ToString(CultureInfo.InvariantCulture);
        foreach (var k in new[] { "title", "subtitle", "make", "model", "variant", "colour" })
            if (C(k) is { } v) f[k] = v;
        if (C("description") is { } d) f["description"] = d;
        if (C("year") is { } y) f["year"] = Year(y);
        foreach (var k in new[] { "odometer", "hours", "gvm_kg", "berths", "length_m" })
            if (C(k) is { } v) f[k] = v;
        if (C("engine_cc") is { } cc) f["engine_cc"] = Cc(cc);
        if (C("lams") is { } lams) f["lams"] = YesNo(lams) switch { true => "yes", false => "no", _ => "" };
        if (C("transmission") is { } tr && OneOf(Shared.Values.Transmissions, tr) is { } t) f["transmission"] = t;
        if (C("fuel") is { } fu && OneOf(Shared.Values.Fuels, fu) is { } fuel) f["fuel"] = fuel;
        // registration: Yes or No; a plate or an expiry date says it's registered
        bool? registered = C("registered") is { } reg ? YesNo(reg) : null;
        if (C("rego_plate") is { } plate)
        {
            if (YesNo(plate) is { } said) registered ??= said;
            else
            {
                f["rego_plate"] = plate.ToUpperInvariant();
                registered ??= true;
            }
        }
        if (C("rego_expiry") is { } exp)
        {
            f["rego_expiry"] = BankStatement.Day(exp) is { } day ? day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : exp;
            registered ??= true;
        }
        if (C("rego_state") is { } rs) f["rego_state"] = Shared.Values.States.TryGetValue(Norm(rs), out var regoIn) ? regoIn : rs;
        if (registered is { } isReg) f["registration"] = isReg ? "registered" : "unregistered";
        // its VIN or chassis number (migration 157): one that can't be right is left off, and said (IdentityNote)
        if (C("vin") is { } vin && Background.VinProblem(vin) is null) f["vin"] = Background.CleanVin(vin);
        if (C("suburb") is { } sub) f["suburb"] = sub;
        if (C("state") is { } st) f["state"] = Shared.Values.States.TryGetValue(Norm(st), out var code) ? code : st;
        if (C("postcode") is { } pc) f["postcode"] = pc;
        if (C("asking_price") is { } price)
        {
            if (parts) f["buy_now"] = Dollars(price);
            else f["asking_price"] = Dollars(price);
        }
        if (C("near_offer") is { } ono && YesNo(ono) is { } near) f["near_offer"] = near;
        if (parts)
        {
            // how many: one the file can't say (a minus, a word) is left empty, which List an item's own check refuses
            if (C("quantity") is { } q) f["quantity"] = Quantity(q) is { } n ? n.ToString(CultureInfo.InvariantCulture) : "";
            if (C("condition") is { } cond) f["condition"] = Condition(cond) ?? "";
            if (C("ship_per") is { } per && YesNo(per) is { } each) f["ship_per"] = each ? "item" : "order";
            if (C("shipping") is { } ship && Shipping(ship) is { } s)
            {
                f["ship_free"] = s.Free;
                f["ship_arrange"] = s.Later;
                f["shipping"] = new JsonArray(s.Costs.Select((c) => (JsonNode?)new JsonObject { ["label"] = c.Label, ["cost"] = c.Cost }).ToArray());
            }
            if (C("pickup") is { } pu && Pickup(pu) is { } pickup) f["pickup"] = pickup;
            // one of the business's shipping templates (migration 92): its pick-up and shipping, whatever the row's own say
            if (TemplateOf(r, templates) is { } tpl)
            {
                f["pickup"] = Js.String(tpl["pickup"]) is { Length: > 0 } tp ? tp : "allowed";
                f["ship_free"] = Js.Truthy(tpl["ship_free"]);
                f["ship_arrange"] = Js.Truthy(tpl["ship_arrange"]);
                f["ship_per"] = Js.String(tpl["ship_per"]) == "order" ? "order" : "item";
                f["shipping"] = tpl["shipping"] is JsonArray costs ? costs.DeepClone() : new JsonArray();
            }
        }
        var form = new ListItem.Form(f);
        // a title from the details when the row has none (a new listing, or one whose details it gives)
        if (C("title") is null && (current is null || TitleParts.Any((k) => C(k) is not null)))
            f["title"] = SuggestTitle(form);
        return form;
    }

    /// <summary>
    /// Why the row can't be listed (or change its listing), if it can't: its stock number, then List an item's checks. A
    /// stock number like SHOP-123 is an online shop's product's own (migration 139): only the shop's own rows
    /// (<paramref name="shop"/>) have one.
    /// </summary>
    public static string? Problem(Row r, ListItem.Form f, IReadOnlyDictionary<string, JsonObject>? templates = null, bool shop = false)
    {
        if (r.Ref.Length == 0) return Words("noRef");
        if (r.Ref.Length > Shared.Limits.RefChars || r.Ref.Any(char.IsControl)) return Words("longRef");
        if (!shop && ShopRef(r.Ref)) return Words("shopRef");
        if (f.S("category").Length == 0) return Words("noCategory");
        if (f.S("kind").Length == 0) return Words("noKind");
        if (ListItem.IsParts(f.S("category")))
        {
            // a shipping template it names, that the business has (migration 92)
            var template = TemplateOf(r, templates);
            if (r.Cells.TryGetValue("ship_template", out var named) && named.Trim().Length > 0 && template is null) return Words("noTemplate", ("name", named.Trim()));
            if (template is null && r.Cells.TryGetValue("pickup", out var pu) && Pickup(pu) is null) return Words("badPickup");
            if (r.Cells.TryGetValue("asking_price", out var price) && BankStatement.Money(price) is { } d && d != decimal.Truncate(d)) return Words("wholeDollars");
            if (template is null && r.Cells.TryGetValue("shipping", out var ship) && Shipping(ship) is null) return Words("badShipping");
        }
        // a stock file is a business's (its store's), so its buyers' rights are checked too (migration 112)
        foreach (var step in new[] { "category", "details", "price", "delivery" })
            if (ListItem.StepProblem(step, f, business: true) is { } p) return p;
        return null;
    }

    /// <summary>
    /// What a new listing's row says of its background check (migration 157), while they're on: its VIN couldn't be read,
    /// or it gives neither a number plate nor a VIN, so there's no check. The listing goes up either way.
    /// </summary>
    public static string? IdentityNote(Row r, ListItem.Form f)
    {
        if (!Background.Has(f.S("category")) || Background.Identified(f.S("registration"), f.S("rego_plate"), f.S("vin"))) return null;
        return Words(r.Cells.TryGetValue("vin", out var vin) && Background.VinProblem(vin) is not null ? "background.vin" : "background.none");
    }

    /// <summary>An online shop's product's stock number (migration 139): SHOP- and its number, in any case.</summary>
    public static bool ShopRef(string reference) =>
        reference.Length is > 5 and <= 24 && reference.StartsWith("SHOP-", StringComparison.OrdinalIgnoreCase) && reference[5..].All(char.IsAsciiDigit);

    /// <summary>A business's shipping templates by name (migration 92), as shipping_templates_of() gives them.</summary>
    public static Dictionary<string, JsonObject> Templates(JsonArray? list)
    {
        var byName = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var t in (list ?? []).OfType<JsonObject>())
            byName.TryAdd(TemplateKey(Js.String(t["name"])), t);
        return byName;
    }

    private static string TemplateKey(string name) => Spaces().Replace(name, " ").Trim().ToLowerInvariant();

    /// <summary>
    /// The shipping template a parts or gear row names (migration 92): its "Shipping template" column, or its
    /// Shipping cell when that's exactly one of the business's templates' names (the reference site's bulk listing tool takes a template's
    /// name in its delivery price). Null when it names none, or one the business hasn't got.
    /// </summary>
    public static JsonObject? TemplateOf(Row r, IReadOnlyDictionary<string, JsonObject>? templates)
    {
        if (templates is null || templates.Count == 0) return null;
        if (r.Cells.TryGetValue("ship_template", out var named) && named.Trim().Length > 0) return templates.GetValueOrDefault(TemplateKey(named));
        return r.Cells.TryGetValue("shipping", out var ship) ? templates.GetValueOrDefault(TemplateKey(ship)) : null;
    }

    /// <summary>What changed between two of a listing's rows, in the template's words ("Price", "Description").</summary>
    public static List<string> Changed(JsonObject before, JsonObject after)
    {
        static string Key(string column) => column switch
        {
            "take" => "description", "registration" => "registered", "start_price" or "buy_now_price" => "asking_price",
            "vehicle_type" or "backdrop" => "category", "ship_free" or "ship_arrange" => "shipping", _ => column,
        };
        return before.Select((kv) => kv.Key).Union(after.Select((kv) => kv.Key))
            .Where((k) => (before[k]?.ToJsonString() ?? "null") != (after[k]?.ToJsonString() ?? "null"))
            .Select((k) => Head(Key(k))).Distinct().ToList();
    }

    [GeneratedRegex("[^a-z0-9]+")] private static partial Regex NotWord();
    [GeneratedRegex("\\s+")] private static partial Regex Spaces();
    [GeneratedRegex("[;|\\s]+|,(?=\\s*https?://)", RegexOptions.IgnoreCase)] private static partial Regex AddressSplit();
    [GeneratedRegex("(?<![0-9])(19|20)[0-9]{2}(?![0-9])")] private static partial Regex YearIn();
    [GeneratedRegex("[;|\\n]+")] private static partial Regex ShipSplit();
}
