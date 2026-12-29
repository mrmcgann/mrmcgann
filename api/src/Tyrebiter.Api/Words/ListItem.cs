using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// List an item (migration 52; src/lib/listItem.ts): the seller's form, each step's checks, the lots row it becomes and
/// back. The website's form, its server and the app all check a draft with the same rules, and so does this: exported
/// cases (api/tools/export-words.mjs) hold every function to the website's answers, and the lists come from the website
/// (Search/shared.json, "listItem").
/// </summary>
public static partial class ListItem
{
    private sealed record Category(string One, string Usage, string[] Extras, string Silhouette, string Backdrop, string[] Kinds, bool Road, string[]? Parts, bool OwnBrand);

    private sealed record Lists(Dictionary<string, Category> Categories, JsonObject Blank, string[] Steps, string[] States, string[] PayMethods, string[] Pickups,
        string[] SellerAcks, string TermsVersion, int SubtitleMax, int WordMax, Dictionary<string, string> ListingWords, ListingPatterns ListingRx,
        Dictionary<string, string> StoreWhere, ConditionRules Condition);

    /// <summary>New, a demonstrator or used (src/lib/newOrUsed.ts): what never says, the most a new one has on it, and what's wrong.</summary>
    private sealed record ConditionRules(string[] All, string[] Never, int KmMax, Dictionary<string, string> Errors);

    /// <summary>The listing word rules' patterns (src/lib/listingWords.ts), run with JavaScript's meaning.</summary>
    private sealed record ListingPatterns(string LongWord, string Marks, string Split, string[] Lawful, string Excluded);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();
    private static readonly string[] MarketCategories = LoadMarket();
    private static readonly string[] VehicleDetail = ["cars", "specialist-cars", "wrecked-cars", "trucks", "buses"];

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["listItem"] ?? throw new InvalidOperationException("shared.json has no listItem: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's listItem is empty");
    }

    private static string[] LoadMarket()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json")!;
        return JsonNode.Parse(stream)!["appConfig"]!["marketCategories"]!.AsArray().Select((x) => (string)x!).ToArray();
    }

    // what a seller writes, checked the way the reference site checks it (migration 112; src/lib/listingWords.ts)
    private static readonly Regex LongWordRx = JsRegex.Create(Shared.ListingRx.LongWord);
    private static readonly Regex MarksRx = JsRegex.Create(Shared.ListingRx.Marks);
    private static readonly Regex SplitRx = JsRegex.Create(Shared.ListingRx.Split);
    private static readonly Regex[] LawfulRx = [.. Shared.ListingRx.Lawful.Select((x) => JsRegex.Create(x))];
    private static readonly Regex ExcludedRx = JsRegex.Create(Shared.ListingRx.Excluded);

    public static IReadOnlyList<string> Steps => Shared.Steps;
    /// <summary>A subtitle's most characters (the reference site's 50).</summary>
    public static int SubtitleMax => Shared.SubtitleMax;

    /// <summary>LISTING_WORDS: a refusal in the seller's words (rights with its place: title, subtitle or description).</summary>
    public static string ListingWord(string key, string? where = null) =>
        Shared.ListingWords[key].Replace("{where}", where ?? "", StringComparison.Ordinal);

    /// <summary>LISTING_WORDS.storeRights() at STORE_WORDS_WHERE's place (tagline, about, page with its title, banner,
    /// viewing, reply): a business's store page or enquiry forms taking away its buyers' rights (migration 114).</summary>
    public static string StoreRights(string part, string? title = null) =>
        ListingWord("storeRights", Shared.StoreWhere[part].Replace("{title}", title ?? "", StringComparison.Ordinal));

    /// <summary>hasLongWord(): a word longer than 20 characters.</summary>
    public static bool HasLongWord(string? s) => LongWordRx.IsMatch(s ?? "");

    /// <summary>hasSubtitleMarks(): what a subtitle leaves out ("&lt;" and "&gt;").</summary>
    public static bool HasSubtitleMarks(string? s) => MarksRx.IsMatch(s ?? "");

    /// <summary>excludesRights(): words telling buyers they have no rights the consumer guarantees give them ("no refunds
    /// for change of mind" is fine), as listing_text_excludes_rights() reads them.</summary>
    public static bool ExcludesRights(string? s)
    {
        var t = " " + SplitRx.Replace(s ?? "", " ").ToLowerInvariant() + " ";
        foreach (var lawful in LawfulRx) t = lawful.Replace(t, " |");
        return ExcludedRx.IsMatch(t);
    }

    /// <summary>rightsProblem(): a business's title, subtitle or description taking away its buyers' rights, the first.</summary>
    public static string? RightsProblem(string? title, string? subtitle, string? description)
    {
        foreach (var (where, text) in new[] { ("title", title), ("subtitle", subtitle), ("description", description) })
            if (text is not null && ExcludesRights(text)) return ListingWord("rights", where);
        return null;
    }

    /// <summary>listingWordsProblem(): the subtitle's length, a long word in the title or subtitle, the subtitle's marks,
    /// and for a business its buyers' rights (a part left null isn't checked).</summary>
    public static string? ListingWordsProblem(string? title, string? subtitle, string? description, bool business)
    {
        if (subtitle is not null && subtitle.Length > Shared.SubtitleMax) return ListingWord("subtitleLong");
        if (title is not null && HasLongWord(title)) return ListingWord("titleWord");
        if (subtitle is not null && HasLongWord(subtitle)) return ListingWord("subtitleWord");
        if (subtitle is not null && HasSubtitleMarks(subtitle)) return ListingWord("subtitleMarks");
        return business ? RightsProblem(title, subtitle, description) : null;
    }
    public static IReadOnlyList<string> SellerAcks => Shared.SellerAcks;
    public static string TermsVersion => Shared.TermsVersion;
    public static IReadOnlyList<string> States => Shared.States;

    /// <summary>The seller's form: what they sent over the blank one ({ ...BLANK_LISTING, ...form }).</summary>
    public sealed class Form(JsonObject values)
    {
        public JsonObject Values { get; } = values;

        public static Form From(JsonNode? sent)
        {
            var f = (JsonObject)Shared.Blank.DeepClone();
            if (sent is JsonObject o)
                foreach (var (k, v) in o) f[k] = v?.DeepClone();
            return new(f);
        }

        /// <summary>A text field as the form holds it (anything else as JavaScript would write it; nothing is "").</summary>
        public string S(string key) => Values[key] switch
        {
            null => "",
            JsonValue v when v.GetValueKind() == JsonValueKind.String => v.GetValue<string>(),
            var other => Js.String(other),
        };

        public JsonNode? this[string key] => Values[key];

        public IReadOnlyList<string> PayMethods => Values["pay_methods"] is JsonArray a ? a.Select((x) => Js.String(x)).ToList() : [];

        /// <summary>Sold with an asking price (migration 64), as the form says it: <c>form.sale === "classified"</c>.</summary>
        public bool Asking => Values["sale"] is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == "classified";
    }

    /// <summary>QUANTITY_MAX: the most of one thing a Buy Now only listing holds (migration 89, the reference site's 1,000).</summary>
    public const int QuantityMax = 1000;

    /// <summary>isPartsCategory(): parts and gear, listed free and described by their condition and kind.</summary>
    public static bool IsParts(string c) => Shared.Categories.TryGetValue(c, out var cat) && cat.Parts is not null;

    /// <summary>ownBrand(): whether its make is its own brand (a Yamaha outboard), not what it suits (a bull bar for a HiLux).</summary>
    public static bool OwnBrand(string c) => Shared.Categories.TryGetValue(c, out var cat) && cat.OwnBrand;

    /// <summary>saysCondition() in src/lib/newOrUsed.ts (migration 168): whether a listing in this category says if it's new.</summary>
    public static bool SaysCondition(string category) => category.Length > 0 && !Shared.Condition.Never.Contains(category);

    /// <summary>
    /// conditionProblem(): what's wrong with new, a demonstrator or used, or null. Parts and gear always say new or used; a
    /// demonstrator is a business's own; and what's been registered, or has more than 5,000 km on it, isn't new.
    /// </summary>
    public static string? ConditionProblem(Form f, bool business)
    {
        var category = f.S("category");
        var errors = Shared.Condition.Errors;
        if (!SaysCondition(category)) return null;
        var c = f.S("condition");
        if (IsParts(category)) return c is "new" or "used" ? null : errors["none"];
        if (c.Length > 0 && !Shared.Condition.All.Contains(c)) return errors["none"];
        if (c == "demo" && !business) return errors["demo"];
        if (c != "new") return null;
        if (f.S("registration") == "registered") return errors["registered"];
        return Whole(f.S("odometer")) > Shared.Condition.KmMax ? errors["far"] : null;
    }

    private static bool IsRoad(string c) => Shared.Categories.TryGetValue(c, out var cat) && cat.Road;

    /// <summary>detailFields(): what the details step asks for, by category.</summary>
    public static List<string> DetailFields(string category)
    {
        if (!Shared.Categories.TryGetValue(category, out var c)) return [];
        if (c.Parts is { } asks) return ["condition", .. asks];
        List<string> f = SaysCondition(category) ? ["condition", "make", "model", "variant", "year"] : ["make", "model", "variant", "year"];
        if (c.Usage == "km") f.Add("odometer");
        if (c.Usage == "hours" || c.Extras.Contains("hours")) f.Add("hours");
        if (VehicleDetail.Contains(category)) f.AddRange(["transmission", "fuel"]);
        if (c.Extras.Contains("cc")) f.Add("engine_cc");
        if (c.Extras.Contains("lams")) f.Add("lams");
        if (c.Extras.Contains("gvm")) f.Add("gvm_kg");
        if (c.Extras.Contains("berths")) f.Add("berths");
        if (c.Extras.Contains("length")) f.Add("length_m");
        if (category != "aircraft") f.Add("colour");
        if (IsRoad(category)) f.Add("registration");
        return f;
    }

    /// <summary>num(): the number in the text (only its digits and dots), or null.</summary>
    public static double? Num(string v)
    {
        var n = Js.StringToNumber(NotNumber().Replace(v, ""));
        return Js.Trim(v).Length == 0 || !double.IsFinite(n) ? null : n;
    }

    public static double? Whole(string v) => Num(v) is { } n ? Js.Round(n) : null;

    /// <summary>SHIP_MAX: up to ten shipping costs on a listing, as the reference site takes them (migration 90; it was six).</summary>
    public const int ShipMax = 10;

    /// <summary>
    /// cleanShipping(): up to ten options, each with a label and a price (0 is free), and where it delivers to when it says
    /// (a template's destination, migration 94: "AU" for Australia-wide or one of the states, in capitals; anything else is
    /// dropped).
    /// </summary>
    public static JsonArray CleanShipping(JsonNode? list)
    {
        var out_ = new JsonArray();
        if (list is not JsonArray a) return out_;
        foreach (var o in a.Take(ShipMax))
        {
            var labelNode = (o as JsonObject)?["label"];
            var label = Js.Trim(labelNode is null ? "" : Js.String(labelNode));
            if (label.Length > 40) label = label[..40];
            var costNode = (o as JsonObject)?["cost"];
            var cost = Js.Round((Num(costNode is null ? "" : Js.String(costNode)) ?? -1) * 100) / 100;
            var toNode = (o as JsonObject)?["to"];
            var to = toNode is null ? "" : Js.Trim(Js.String(toNode)).ToUpperInvariant();
            if (label.Length < 2 || cost < 0 || cost > 20000) continue;
            var item = new JsonObject { ["label"] = label, ["cost"] = Number(cost) };
            if (to == "AU" || States.Contains(to)) item["to"] = to;
            out_.Add(item);
        }
        return out_;
    }

    private static JsonValue Number(double d) => d == Math.Floor(d) && Math.Abs(d) < 1e15 ? JsonValue.Create((long)d) : JsonValue.Create(d);

    private static JsonValue? Number(double? d) => d is { } v ? Number(v) : null;

    /// <summary>stepProblem(): what's wrong with a step, or null. A business seller's buyers keep their rights whatever its
    /// listing says (migration 112: its membership, or a stock file's, which is always a business's). While background
    /// checks are on (identity: migration 157), a road vehicle gives its number plate or its VIN.</summary>
    public static string? StepProblem(string step, Form f, bool business = false, bool identity = false, IReadOnlyCollection<string>? ways = null)
    {
        var category = f.S("category");
        Shared.Categories.TryGetValue(category, out var cat);
        switch (step)
        {
            case "category":
                if (category.Length == 0 || !MarketCategories.Contains(category)) return "Choose a category.";
                var kind = f.S("kind");
                if (kind.Length == 0 || cat is null || !cat.Kinds.Contains(kind)) return $"Choose what kind of {cat?.One ?? "item"} it is.";
                return null;
            case "details":
            {
                var title = Js.Trim(f.S("title"));
                if (title.Length is < 5 or > 80) return "The title is 5 to 80 characters.";
                if (Words.HasContactDetails(title) || Words.HasContactDetails(f.S("subtitle"))) return "Leave phone numbers, emails and websites out of the title and subtitle: buyers contact you through Tyrebiter.";
                // the reference site's word rules (migration 112): the subtitle's length, no word over 20 characters, no "<" or ">" in a subtitle
                if (ListingWordsProblem(title, f.S("subtitle"), null, false) is { } words) return words;
                var description = f.S("description");
                if (Js.Trim(description).Length < 20) return "Describe it in a sentence or two at least: its condition, what's included and anything a buyer should know.";
                if (description.Length > 6000) return "The description is up to 6,000 characters.";
                if (Words.HasContactDetails(description)) return "Leave phone numbers, emails and websites out of the description: buyers ask through Tyrebiter.";
                // a business's buyers have the consumer guarantees whatever its listing says (a private seller may sell as is)
                if (business && RightsProblem(title, f.S("subtitle"), description) is { } rights) return rights;
                var fields = DetailFields(category);
                // new, a demonstrator or used: a part or gear always says; anything else is checked with its registration
                var condition = ConditionProblem(f, business);
                if (condition is not null && IsParts(category)) return condition;
                if (!IsParts(category))
                {
                    if (fields.Contains("make") && Js.Trim(f.S("make")).Length < 2) return "Add the make.";
                    var y = Whole(f.S("year"));
                    if (fields.Contains("year") && (y is null || y < 1900 || y > DateTime.UtcNow.Year + 1)) return "Add the year it was built.";
                    var odo = Whole(f.S("odometer"));
                    if (Js.Trim(f.S("odometer")).Length > 0 && (odo is null || odo < 0 || odo > 3_000_000)) return "Check the odometer reading.";
                    var hrs = Whole(f.S("hours"));
                    if (Js.Trim(f.S("hours")).Length > 0 && (hrs is null || hrs < 0 || hrs > 200_000)) return "Check the hours.";
                    if (fields.Contains("registration") && f.S("registration").Length == 0) return "Say whether it's registered.";
                    if (f.S("registration") == "registered" && f.S("rego_expiry").Length > 0 && !IsoDate().IsMatch(f.S("rego_expiry"))) return "Check the registration expiry date.";
                    if (condition is not null) return condition;
                    if (Background.IdentityProblem(category, f.S("registration"), f.S("rego_plate"), f.S("rego_state"), f.S("vin"), identity) is { } wrong) return wrong;
                }
                if (Js.Trim(f.S("suburb")).Length < 2 || !Shared.States.Contains(f.S("state")) || !Postcode().IsMatch(f.S("postcode"))) return "Add the suburb, state and postcode where it is.";
                return null;
            }
            case "price":
            {
                // Buy Now only, with a quantity (migration 89): parts and gear, its price and how many
                if (IsText(f["sale"], "buynow"))
                {
                    if (!IsParts(category)) return "Buy Now only is for parts and gear. Choose an auction or an asking price.";
                    var price = Whole(f.S("buy_now"));
                    var qty = Whole(f.S("quantity"));
                    if (price is null || price < 1) return "Set the Buy Now price.";
                    if (price > 5_000_000) return "Check the Buy Now price.";
                    if (qty is null || qty < 1 || qty > QuantityMax || f.S("quantity").Contains('.'))
                        return $"Say how many you've got, from 1 to {QuantityMax.ToString("#,0", CultureInfo.InvariantCulture)}.";
                    var runDays = Whole(f.S("run_days"));
                    var endHour = Whole(f.S("end_hour"));
                    if (runDays is null || runDays < 2 || runDays > 30) return "It runs 2 to 30 days.";
                    if (endHour is null || endHour < 0 || endHour > 23) return "Choose the hour it closes.";
                    return null;
                }
                // an asking price (migration 64): that and nothing else; never for parts
                if (IsText(f["sale"], "classified"))
                {
                    if (category.Length == 0 || IsParts(category)) return "Parts and gear sell by auction (or Buy Now), not with an asking price.";
                    // plus GST, or on application (migration 164): who can, for what, and the price before GST
                    if (PriceWays.Special(f["price_type"])) return PriceWays.Problem(f, ways);
                    var asking = Whole(f.S("asking_price"));
                    if (asking is null || asking < 1) return "Set the asking price.";
                    if (asking > 10_000_000) return "Check the asking price.";
                    return null;
                }
                var start = Whole(f.S("start_price"));
                var reserve = Whole(f.S("reserve"));
                var buyNow = Whole(f.S("buy_now"));
                if (start is null || start < 1) return "Set a starting price of at least $1.";
                if (start > 5_000_000) return "Check the starting price.";
                if (Js.Trim(f.S("reserve")).Length > 0 && (reserve is null || reserve < start)) return "The reserve can't be below the starting price.";
                if (Js.Trim(f.S("buy_now")).Length > 0 && (buyNow is null || buyNow <= start)) return "The Buy Now price is more than the starting price.";
                if (buyNow is not null && reserve is not null && buyNow < reserve) return "The Buy Now price can't be below your reserve.";
                var days = Whole(f.S("run_days"));
                var hour = Whole(f.S("end_hour"));
                if (days is null || days < 2 || days > 30) return "It runs 2 to 30 days.";
                if (hour is null || hour < 0 || hour > 23) return "Choose the hour it closes.";
                return null;
            }
            case "delivery":
            {
                // a buyer who must pick it up has no shipping to choose (ListingRow leaves it off)
                if (f.S("pickup") != "must")
                {
                    var sent = f["shipping"] switch
                    {
                        JsonArray a => a.Count,
                        JsonValue v when v.GetValueKind() == JsonValueKind.String => v.GetValue<string>().Length,
                        var x when !Js.Truthy(x) => 0,
                        _ => -1,
                    };
                    if (sent > ShipMax) return $"Offer up to {ShipMax} shipping options.";
                    var ship = CleanShipping(f["shipping"]);
                    if (ship.Count != sent) return "Each shipping option needs a description (like \"Sydney metro\") and a price ($0 for free).";
                    var free = Js.Truthy(f["ship_free"]);
                    if (free && (ship.Count > 0 || Js.Truthy(f["ship_arrange"]))) return "Choose one: free shipping, your shipping costs, or shipping you'll arrange later.";
                    if (f.S("pickup") == "none" && ship.Count == 0 && !Js.Truthy(f["ship_arrange"]) && !free)
                        return "With no pick-ups, offer shipping: free, your shipping costs, or shipping you'll arrange later.";
                    // a business's shipping options show on its listing, so its buyers' rights stand there too (migration 116)
                    if (business && ship.OfType<JsonObject>().Any((o) => ExcludesRights(Js.String(o["label"])))) return ListingWord("rights", "shipping options");
                }
                if (f.PayMethods.Count == 0) return "Choose at least one way the buyer can pay you.";
                if (f.PayMethods.Contains("other") && Js.Trim(f.S("pay_note")).Length < 3) return "Say what the other way to pay is.";
                if (Words.HasContactDetails(f.S("pay_note"))) return "Leave phone numbers, emails and websites out of how to pay.";
                // a business's note on how to pay shows on its listing, so its buyers' rights stand there too (migration 115)
                if (business && f.PayMethods.Contains("other") && ExcludesRights(f.S("pay_note"))) return ListingWord("rights", "other way to pay");
                return null;
            }
            default:
                return null;
        }
    }

    private static string? OrNull(string s) => s.Length == 0 ? null : s;

    /// <summary>listingRow(): the form as the lots row it becomes (the server adds the seller and status).</summary>
    public static JsonObject ListingRow(Form f)
    {
        var category = f.S("category");
        var parts = IsParts(category);
        var asking = IsText(f["sale"], "classified") && !parts;
        var buyOnly = IsText(f["sale"], "buynow") && parts;
        Shared.Categories.TryGetValue(category, out var c);
        var reg = !parts && IsRoad(category) ? OrNull(f.S("registration")) : null;
        var registered = reg == "registered";
        var payMethods = f.PayMethods;
        var payNote = Js.Trim(f.S("pay_note"));
        var must = IsText(f["pickup"], "must");
        var shipFree = Js.Truthy(f["ship_free"]);
        // the full price whichever way it shows, and none on application (migration 164)
        var way = asking ? PriceWays.TypeOf(f) : PriceWays.Asking;
        var poa = way == PriceWays.Application;
        var price = !asking || poa ? null : way == PriceWays.PlusGst ? PriceWays.FullPrice(Whole(f.S("price_before_gst")), Whole(f.S("asking_price"))) : Whole(f.S("asking_price"));
        return new JsonObject
        {
            ["method"] = asking ? "classified" : buyOnly ? "buynow" : "auction",
            ["asking_price"] = Number(price), ["price_type"] = way, ["near_offer"] = asking && !poa && Js.Truthy(f["near_offer"]),
            ["show_phone"] = !IsFalse(f["show_phone"]),
            // buyers can make an offer (migration 150): a private seller's choice; the database keeps a business's off
            ["takes_offers"] = Js.Truthy(f["takes_offers"]),
            ["category"] = f["category"]?.DeepClone(), ["kind"] = Js.Truthy(f["kind"]) ? f["kind"]!.DeepClone() : null,
            ["vehicle_type"] = c?.Silhouette ?? "car", ["backdrop"] = c?.Backdrop ?? "sun",
            ["title"] = Js.Trim(f.S("title")), ["subtitle"] = OrNull(Js.Trim(f.S("subtitle"))), ["take"] = Js.Trim(f.S("description")),
            ["condition"] = SaysCondition(category) && Js.Truthy(f["condition"]) ? f["condition"]!.DeepClone() : null,
            ["make"] = OrNull(Js.Trim(f.S("make"))), ["model"] = OrNull(Js.Trim(f.S("model"))), ["variant"] = DetailFields(category).Contains("variant") ? OrNull(Js.Trim(f.S("variant"))) : null,
            ["year"] = parts ? null : Number(Whole(f.S("year"))), ["odometer"] = parts ? null : Number(Whole(f.S("odometer"))), ["hours"] = parts ? null : Number(Whole(f.S("hours"))),
            ["transmission"] = Js.Truthy(f["transmission"]) ? f["transmission"]!.DeepClone() : null, ["fuel"] = Js.Truthy(f["fuel"]) ? f["fuel"]!.DeepClone() : null,
            ["colour"] = OrNull(Js.Trim(f.S("colour"))),
            ["engine_cc"] = Number(Whole(f.S("engine_cc"))), ["gvm_kg"] = Number(Whole(f.S("gvm_kg"))), ["berths"] = Number(Whole(f.S("berths"))), ["length_m"] = Number(Num(f.S("length_m"))),
            ["lams"] = Js.Truthy(f["lams"]) ? f.S("lams") == "yes" : null,
            ["registration"] = reg, ["rego_plate"] = registered ? OrNull(Background.CleanPlate(f.S("rego_plate"))) : null,
            // the state it's registered in, its own unless they say, and its VIN (migration 157)
            ["rego_state"] = registered ? (Js.Truthy(f["rego_state"]) ? f["rego_state"] : f["state"])?.DeepClone() : null,
            ["vin"] = IsRoad(category) ? OrNull(Background.CleanVin(f.S("vin"))) : null,
            ["rego_expiry"] = registered && IsoDate().IsMatch(f.S("rego_expiry")) ? f.S("rego_expiry") : null,
            ["suburb"] = Js.Trim(f.S("suburb")), ["state"] = f["state"]?.DeepClone(), ["postcode"] = Js.Trim(f.S("postcode")),
            ["start_price"] = Number((asking ? price : buyOnly ? Whole(f.S("buy_now")) : Whole(f.S("start_price"))) ?? (poa ? 0 : 1)),
            ["buy_now_price"] = asking ? null : Number(Whole(f.S("buy_now"))),
            ["quantity"] = buyOnly ? Number(Whole(f.S("quantity")) ?? 1) : 1,
            ["run_days"] = asking ? null : Number(Whole(f.S("run_days"))), ["end_hour"] = asking ? null : Number(Whole(f.S("end_hour"))),
            ["pickup"] = f["pickup"]?.DeepClone(),
            // shipping, as one of the reference site's (migration 90): free, the seller's costs, or arranged after the sale; none when
            // the buyer must pick it up
            ["shipping"] = must || shipFree ? new JsonArray() : CleanShipping(f["shipping"]),
            ["ship_arrange"] = !must && !shipFree && Js.Truthy(f["ship_arrange"]), ["ship_free"] = !must && shipFree,
            ["ship_per"] = IsText(f["ship_per"], "order") ? "order" : "item",
            ["pay_methods"] = payMethods.Count > 0 ? f["pay_methods"]!.DeepClone() : new JsonArray("bank"),
            ["pay_note"] = payMethods.Contains("other") ? OrNull(payNote.Length > 200 ? payNote[..200] : payNote) : null,
        };
    }

    /// <summary>formFromRow(): a lots row (and its reserve) back into the form, for editing a draft.</summary>
    public static JsonObject FormFromRow(JsonObject l, double? reserve = null)
    {
        string S(string key) => l[key] is null ? "" : Js.String(l[key]);
        var f = (JsonObject)Shared.Blank.DeepClone();
        foreach (var (key, from) in new[] { ("category", "category"), ("kind", "kind"), ("title", "title"), ("subtitle", "subtitle"), ("description", "take"),
            ("condition", "condition"), ("make", "make"), ("model", "model"), ("variant", "variant"), ("year", "year"), ("odometer", "odometer"), ("hours", "hours"),
            ("transmission", "transmission"), ("fuel", "fuel"), ("colour", "colour"), ("engine_cc", "engine_cc"), ("gvm_kg", "gvm_kg"), ("berths", "berths"),
            ("length_m", "length_m"), ("registration", "registration"), ("rego_plate", "rego_plate"), ("rego_state", "rego_state"), ("vin", "vin"), ("suburb", "suburb"), ("state", "state"),
            ("postcode", "postcode"), ("start_price", "start_price"), ("buy_now", "buy_now_price"), ("pay_note", "pay_note"), ("asking_price", "asking_price") })
            f[key] = S(from);
        var classified = IsText(l["method"], "classified");
        var buyOnly = IsText(l["method"], "buynow");
        f["sale"] = classified ? "classified" : buyOnly ? "buynow" : "auction";
        f["near_offer"] = Js.Truthy(l["near_offer"]);
        f["price_type"] = PriceWays.Special(l["price_type"]) ? l["price_type"]!.DeepClone() : PriceWays.Asking;
        f["price_before_gst"] = IsText(l["price_type"], PriceWays.PlusGst) && l["asking_price"] is { } kept && Js.Number(kept) > 0 ? Js.NumberToString(PriceWays.BeforeGst(Js.Number(kept))) : "";
        f["show_phone"] = !IsFalse(l["show_phone"]);
        f["takes_offers"] = Js.Truthy(l["takes_offers"]);
        if (classified || buyOnly) f["start_price"] = "";
        f["quantity"] = S("quantity") is { Length: > 0 } q ? q : "1";
        f["lams"] = l["lams"] is null ? "" : Js.Truthy(l["lams"]) ? "yes" : "no";
        var expiry = S("rego_expiry");
        f["rego_expiry"] = expiry.Length > 10 ? expiry[..10] : expiry;
        f["reserve"] = reserve is { } r ? Js.NumberToString(r) : "";
        f["run_days"] = S("run_days") is { Length: > 0 } d ? d : (string)Shared.Blank["run_days"]!;
        f["end_hour"] = S("end_hour") is { Length: > 0 } h ? h : (string)Shared.Blank["end_hour"]!;
        f["pickup"] = S("pickup") is { Length: > 0 } p ? p : "allowed";
        f["shipping"] = CleanShipping(l["shipping"]);
        f["ship_arrange"] = Js.Truthy(l["ship_arrange"]);
        f["ship_free"] = Js.Truthy(l["ship_free"]);
        f["ship_per"] = IsText(l["ship_per"], "order") ? "order" : "item";
        f["pay_methods"] = l["pay_methods"] is JsonArray { Count: > 0 } pm ? pm.DeepClone() : new JsonArray("bank");
        return f;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Editing a live listing (migration 57; src/lib/listItem.ts): until the first bid, and never what it was listed under
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>EDIT_LOCK_DAYS: how long after going live a vehicle's make, model, year and kind can still change.</summary>
    public const int EditLockDays = 7;

    private static readonly string[] VehicleLocks = ["kind", "make", "model", "year"];

    /// <summary>EDIT_WORDS: a refusal's words, the same as the database's code says through friendly().</summary>
    public static string EditWords(string code) => ErrorWords.Friendly(code).Text;

    private static bool IsText(JsonNode? n, string text) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == text;

    /// <summary>x === false: exactly the value false (not null, not missing, not "false").</summary>
    private static bool IsFalse(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.False;

    /// <summary>new Date(x).getTime() for a listing's time: its text, or a number of milliseconds.</summary>
    private static double TimeOf(JsonNode? n) => n switch
    {
        JsonValue v when v.GetValueKind() == JsonValueKind.String => Js.DateMs(v.GetValue<string>()),
        JsonValue v when v.GetValueKind() == JsonValueKind.Number => Js.Number(v),
        _ => double.NaN,
    };

    /// <summary>editState(): "open" while it's live with no bid, else why not ("bids", "sold" for Buy Now only once one
    /// has sold, or "closed").</summary>
    public static string EditState(JsonObject l, double now)
    {
        if (!IsText(l["status"], "live") || Js.Truthy(l["live_state"]) || !Js.Truthy(l["ends_at"]) || !(TimeOf(l["ends_at"]) > now)) return "closed";
        if (IsText(l["method"], "buynow")) return Js.Number(l["quantity_sold"]) > 0 ? "sold" : "open";
        return Js.Number(l["bid_count"]) > 0 ? "bids" : "open";
    }

    /// <summary>editLocks(): what a live listing's seller can't change.</summary>
    public static List<string> EditLocks(JsonObject l, double now)
    {
        var locks = new List<string> { "category", "state", "sale", "run_days", "end_hour" };
        if (!IsText(l["method"], "classified") && !IsText(l["method"], "buynow") && (l["buy_now_price"] is null || IsText(l["buy_now_price"], ""))) locks.Add("buy_now");
        // new Date(String(l.published_at || l.starts_at || "")).getTime()
        var since = Js.Truthy(l["published_at"]) ? Js.DateMs(Js.String(l["published_at"]))
            : Js.Truthy(l["starts_at"]) ? Js.DateMs(Js.String(l["starts_at"])) : double.NaN;
        var category = Js.Truthy(l["category"]) ? Js.String(l["category"]) : "";
        if (!IsParts(category) && double.IsFinite(since) && now - since >= EditLockDays * 86_400_000.0) locks.AddRange(VehicleLocks);
        return locks;
    }

    /// <summary>editProblem(): why the changed form can't be saved (null when it can): something it can't change has.</summary>
    public static string? EditProblem(Form before, Form after, IReadOnlyCollection<string> locks)
    {
        var a = ListingRow(before);
        var b = ListingRow(after);
        bool Changed(string k) => (a[k]?.ToJsonString() ?? "null") != (b[k]?.ToJsonString() ?? "null");
        if (locks.Contains("category") && Changed("category")) return EditWords("edit_category");
        if (locks.Contains("sale") && Changed("method")) return EditWords("edit_method");
        if (locks.Contains("state") && Changed("state")) return EditWords("edit_state");
        if ((locks.Contains("run_days") && Changed("run_days")) || (locks.Contains("end_hour") && Changed("end_hour"))) return EditWords("edit_close");
        if (locks.Contains("buy_now") && a["buy_now_price"] is null && b["buy_now_price"] is not null) return EditWords("edit_buy_now");
        if (VehicleLocks.Any((k) => locks.Contains(k) && Changed(k))) return EditWords("edit_vehicle");
        return null;
    }

    /// <summary>cleanAbn(): the ABN without its spaces and dashes.</summary>
    public static string CleanAbn(string v) => AbnMarks().Replace(v, "");

    private static readonly int[] AbnWeights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

    /// <summary>isAbn(): 11 digits, not starting with 0, with the ATO's check digits.</summary>
    public static bool IsAbn(string v)
    {
        var d = CleanAbn(v);
        if (!ElevenDigits().IsMatch(d) || d[0] == '0') return false;
        var sum = 0;
        for (var i = 0; i < 11; i++) sum += (d[i] - '0' - (i == 0 ? 1 : 0)) * AbnWeights[i];
        return sum % 89 == 0;
    }

    [GeneratedRegex("[^0-9.]")] private static partial Regex NotNumber();
    [GeneratedRegex("^[0-9]{4}-[0-9]{2}-[0-9]{2}\\z")] private static partial Regex IsoDate();
    [GeneratedRegex("^[0-9]{4}\\z")] private static partial Regex Postcode();
    [GeneratedRegex("[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff-]")] private static partial Regex AbnMarks();
    [GeneratedRegex("^[0-9]{11}\\z")] private static partial Regex ElevenDigits();
}
