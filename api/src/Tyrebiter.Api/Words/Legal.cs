using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The legal documents (LEGAL_DOCS and legalDoc() in src/content/marketplace.ts): the marketplace terms, the seller
/// terms, the website terms, the privacy policy and Help, as both websites show them and the apps read them. The copy
/// comes from the website's own (shared.json "legal", written by api/tools/export-shared.mjs) and is filled here the way
/// fillLegal() and marketLegal() fill it: paragraphs picked by their [[tags]], then each {{TOKEN}} with the live
/// settings (the marketplace's) and the business's details. Exported cases hold every document to the website's, word
/// for word. Values are escaped for the documents that carry markup, never for the plain ones.
/// </summary>
public static partial class Legal
{
    private sealed record Raw(string? Version, bool Html, JsonArray Content);

    /// <summary>
    /// The business's own details (the API's Site options; blank ones show the copy's placeholders), who signs members in
    /// ("own": ours, whose second steps the copy marked [[signin]] describes), whether log-in codes can go by WhatsApp
    /// ([[whatsapp]]), whether vehicles' background checks are on ([[background]]) and whether cars show the Green Vehicle
    /// Guide's fuel figures ([[fuel]]); and before you buy (register section 114): whether history reports are sold ([[reports]]),
    /// and whether there's anyone to book an inspection or a mechanic with ([[inspections]], [[mechanics]]; [[booking]] is either).
    /// Value my car (section 115): whether it's in the menus ([[value]]) and values number plates ([[plates]]); and whether couriers
    /// can be booked (section 116: [[couriers]]). And (section 122) whether there's anything in Reviews &amp; advice ([[reading]]), and
    /// whether our own New Car Showroom is open ([[showroom]]).
    /// </summary>
    public sealed record Site(string? LegalName, string? Abn, string? Phone, string? Email, string? SiteUrl, string? SignIn = null, bool WhatsApp = false, bool Background = false, bool Fuel = false,
        bool Reports = false, bool Inspections = false, bool Mechanics = false, bool Value = false, bool Plates = false, bool Couriers = false, bool Reading = false, bool Showroom = false);

    private static readonly Dictionary<string, Raw> Docs = Load();

    /// <summary>The documents there are, by name (terms, seller-terms, website-terms, api-terms, privacy, help).</summary>
    public static IReadOnlyCollection<string> Names => Docs.Keys;

    private static Dictionary<string, Raw> Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var legal = JsonNode.Parse(stream)?["legal"] as JsonObject ?? throw new InvalidOperationException("shared.json has no legal: run api/tools/export-shared.mjs");
        return legal.ToDictionary((kv) => kv.Key, (kv) => new Raw((string?)kv.Value!["version"], (bool)kv.Value["html"]!, kv.Value["content"]!.AsArray()), StringComparer.Ordinal);
    }

    /// <summary>legalDoc(name, settings, site): { doc, version, html, sections }, or null for a document there isn't.</summary>
    public static JsonObject? Doc(string name, JsonObject settings, Site site)
    {
        if (!Docs.TryGetValue(name, out var d)) return null;
        var ctx = Context(settings, site);
        var picked = PickItems(d.Content, ctx);
        var values = Values(settings, site);
        var market = MarketValues(settings);
        var sections = Map(picked, (text) => MarketToken().Replace(Token().Replace(text, (m) => values.TryGetValue(m.Groups[1].Value, out var v) ? (d.Html ? Html(v) : v) : m.Value),
            (m) => market[m.Groups[1].Value]));
        return new JsonObject { ["doc"] = name, ["version"] = d.Version, ["html"] = d.Html, ["sections"] = sections };
    }

    // ----- which paragraphs show: [[tags]] (fillLegal's context: how winners pay, how the auctions run, registration, who
    // signs members in) -----

    private static string[] Context(JsonObject s, Site site)
    {
        var fees = s["fees"] as JsonObject;
        var mode = fees is not null && fees.TryGetPropertyValue("pay_mode", out var m) && m is not null ? Js.String(m) : "hold";
        var pay = mode == "deposit" ? "deposit" : mode is "transfer" or "card" ? "transfer" : "hold";
        var format = (s["auction"] as JsonObject)?["format"] is JsonValue f && f.GetValueKind() == JsonValueKind.String ? f.GetValue<string>() : null;
        var auction = format == "live" ? "live" : format == "own" ? "own" : "weekly";
        var unreg = (s["selling"] as JsonObject)?["unregistered_only"] is JsonValue u && u.GetValueKind() == JsonValueKind.True;
        // our own sign-in (register section 87): its second steps, and WhatsApp codes while they're on
        var own = site.SignIn == "own";
        return [pay, auction, unreg ? "unreg" : "rego", own ? "signin" : "supabase", .. own && site.WhatsApp ? new[] { "whatsapp" } : [],
            // vehicles' background checks, while they're on (register section 111)
            .. site.Background ? new[] { "background" } : [],
            // cars' fuel figures, once the Green Vehicle Guide is connected (register section 112)
            .. site.Fuel ? new[] { "fuel" } : [],
            // history reports, inspections and mechanics, while there are any (register section 114)
            .. site.Reports ? new[] { "reports" } : [], .. site.Inspections ? new[] { "inspections" } : [], .. site.Mechanics ? new[] { "mechanics" } : [],
            .. site.Inspections || site.Mechanics ? new[] { "booking" } : [],
            // Value my car, once it's in the menus, and by number plate once a valuer's connected (register section 115)
            .. site.Value ? new[] { "value" } : [], .. site.Plates ? new[] { "plates" } : [],
            // Book a courier, once there's a company to book them through (register section 116)
            .. site.Couriers ? new[] { "couriers" } : [],
            // Reviews & advice, once there's something in it, and our own New Car Showroom while it's open (register section 122)
            .. site.Reading ? new[] { "reading" } : [], .. site.Showroom ? new[] { "showroom" } : []];
    }

    private static List<string[]>? TagsOf(JsonNode? v)
    {
        if (v is not JsonValue s || s.GetValueKind() != JsonValueKind.String) return null;
        var m = Tags().Match(s.GetValue<string>());
        return m.Success ? Tag().Matches(m.Value).Select((t) => t.Groups[1].Value.Split('|')).ToList() : null;
    }

    private static bool Fits(JsonNode? v, string[] ctx) => (TagsOf(v) ?? []).All((alts) => alts.Any(ctx.Contains));

    private static JsonNode? Strip(JsonNode? v) =>
        v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? JsonValue.Create(Tags().Replace(s.GetValue<string>(), "", 1)) : v?.DeepClone();

    /// <summary>pickItems(): records whose id and title fit, paragraphs and questions that fit, each without its tags.</summary>
    private static JsonArray PickItems(JsonArray items, string[] ctx)
    {
        var o = new JsonArray();
        foreach (var v in items)
        {
            if (v is JsonArray r)
            {
                if (!Fits(r.Count > 0 ? r[0] : null, ctx) || !Fits(r.Count > 1 ? r[1] : null, ctx)) continue;
                o.Add(new JsonArray(r.Select((x) => x is JsonArray a ? PickItems(a, ctx) : Strip(x)).ToArray()));
            }
            else if (Fits(v, ctx)) o.Add(Strip(v));
        }
        return o;
    }

    private static JsonArray Map(JsonArray items, Func<string, string> text) =>
        new(items.Select((x) => x switch
        {
            JsonArray a => Map(a, text),
            JsonValue s when s.GetValueKind() == JsonValueKind.String => JsonValue.Create(text(s.GetValue<string>())),
            _ => x?.DeepClone(),
        }).ToArray());

    private static string Html(string v) => v.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");

    // ----- legalValues(): the tokens the marketplace's documents use -----

    private static Dictionary<string, string> Values(JsonObject s, Site site)
    {
        var a = s["auction"] as JsonObject;
        string Day(string key, double d) => a is not null && a.TryGetPropertyValue(key, out var v) ? Js.String(v) : Js.NumberToString(d);
        return new(StringComparer.Ordinal)
        {
            ["EXTEND"] = Day("extend_minutes", 10),
            ["REFERRAL_DAYS"] = Day("referral_days", 2),
            ["OFFER_DAYS"] = Day("offer_days", 2),
            ["PAY_DAYS"] = Day("payment_days", 3),
            ["DOMAIN"] = Domain(site.SiteUrl),
            ["LEGAL_NAME"] = Or(site.LegalName, "[Company name Pty Ltd]"),
            ["ABN"] = Or(site.Abn, "[ABN]"),
            ["PHONE"] = Or(site.Phone, "[1300 XXX XXX]"),
            ["EMAIL"] = Or(site.Email, "help@tyrebiter.com.au"),
        };
    }

    private static string Or(string? v, string fallback) => string.IsNullOrEmpty(v) ? fallback : v;

    /// <summary>siteDomain(): the website's host without "www.", e.g. tyrebiter.com.au.</summary>
    private static string Domain(string? siteUrl)
    {
        var u = WebUrl.Parse(Or(siteUrl, "https://tyrebiter.com.au"));
        if (u is null) return "tyrebiter.com.au";
        var host = u.Hostname + (u.Port is { } p ? ":" + p.ToString(System.Globalization.CultureInfo.InvariantCulture) : "");
        return host.StartsWith("www.", StringComparison.Ordinal) ? host[4..] : host;
    }

    // ----- marketLegal()'s own values: the listing prices, the balance, the success fee and a store -----

    private static readonly Dictionary<string, double[]> DefaultPrices = new(StringComparer.Ordinal)
    {
        ["basic"] = [19, 39, 49], ["standard"] = [39, 69, 89], ["premium"] = [69, 109, 149],
    };
    private static readonly Dictionary<string, double> DefaultExtras = new(StringComparer.Ordinal) { ["subtitle"] = 5, ["highlight"] = 9, ["feature"] = 29, ["owing"] = 3.3 };

    /// <summary>An asking price's packages (migration 64): $10 less than an auction's in each band.</summary>
    private static readonly Dictionary<string, double[]> DefaultClassified = new(StringComparer.Ordinal)
    {
        ["basic"] = [9, 29, 39], ["standard"] = [29, 59, 79], ["premium"] = [59, 99, 139],
    };

    /// <summary>num(v, d) in listingPlans.ts and balance.ts: Number(v) when it's finite and v isn't null or "", else d.</summary>
    private static double Num(JsonNode? v, double d)
    {
        if (v is null || (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0)) return d;
        var n = Js.Number(v);
        return double.IsFinite(n) ? n : d;
    }

    /// <summary>moneyAuto() (and marketLegal()'s money2()): whole dollars, or dollars and cents when there are cents.</summary>
    private static string MoneyAuto(double n) => ErrorWords.Money(n, double.IsNaN(n) || Js.Round(n * 100) % 100 != 0);

    private static double PackagePrice(JsonObject? sel, string pkg, int band)
    {
        var p = (sel?["packages"] as JsonObject)?[pkg];
        return Num(p is JsonArray a && band < a.Count ? a[band] : null, DefaultPrices[pkg][band]);
    }

    /// <summary>packagePrice() in an asking price's band (4 to 6), b being 0 to 2.</summary>
    private static double AskingPrice(JsonObject? sel, string pkg, int b)
    {
        var p = (sel?["classified_packages"] as JsonObject)?[pkg];
        return Num(p is JsonArray a && b < a.Count ? a[b] : null, DefaultClassified[pkg][b]);
    }

    /// <summary>askingPricesText(): "Basic $9, $29 or $39; Standard …; Premium … (for an asking price under $5,000, …)".</summary>
    internal static string AskingPricesText(JsonObject? sel)
    {
        string List(string k) => $"{MoneyAuto(AskingPrice(sel, k, 0))}, {MoneyAuto(AskingPrice(sel, k, 1))} or {MoneyAuto(AskingPrice(sel, k, 2))}";
        var b = sel?["package_bands"] as JsonArray;
        var lo = Num(b is { Count: > 0 } ? b[0] : null, 5000);
        var hi = Num(b is { Count: > 1 } ? b[1] : null, 20000);
        return $"Basic {List("basic")}; Standard {List("standard")}; Premium {List("premium")} (for an asking price under {ErrorWords.Money(lo)}, from {ErrorWords.Money(lo)} to {ErrorWords.Money(hi - 1)}, and from {ErrorWords.Money(hi)})";
    }

    private static double ExtraPrice(JsonObject? sel, string e) => Num((sel?["extras"] as JsonObject)?[e], DefaultExtras[e]);

    /// <summary>pricesText(): "Basic $19, $39 or $49; Standard …; Premium … (for a vehicle under $5,000, …)".</summary>
    internal static string PricesText(JsonObject? sel)
    {
        string List(string k) => $"{MoneyAuto(PackagePrice(sel, k, 0))}, {MoneyAuto(PackagePrice(sel, k, 1))} or {MoneyAuto(PackagePrice(sel, k, 2))}";
        var b = sel?["package_bands"] as JsonArray;
        var lo = Num(b is { Count: > 0 } ? b[0] : null, 5000);
        var hi = Num(b is { Count: > 1 } ? b[1] : null, 20000);
        return $"Basic {List("basic")}; Standard {List("standard")}; Premium {List("premium")} (for a vehicle under {ErrorWords.Money(lo)}, from {ErrorWords.Money(lo)} to {ErrorWords.Money(hi - 1)}, and from {ErrorWords.Money(hi)}, going by the reserve, or the Buy Now price if there's no reserve)";
    }

    /// <summary>extrasText(): "a subtitle on the search card $5, a highlighted card $9 and a spot on the home page $29".</summary>
    internal static string ExtrasText(JsonObject? sel) =>
        $"a subtitle on the search card {MoneyAuto(ExtraPrice(sel, "subtitle"))}, a highlighted card {MoneyAuto(ExtraPrice(sel, "highlight"))} and a spot on the home page {MoneyAuto(ExtraPrice(sel, "feature"))}";

    /// <summary>dealerPricesText(): "Lite $47.30, Standard $81.40, Enhanced $95.70, Premium $162.80 and Ultimate $234.30".</summary>
    internal static string DealerPricesText(JsonObject? sel)
    {
        var p = Dealers.Prices(sel);
        var each = Dealers.Tiers.Select((t) => $"{Dealers.Name(t)} {MoneyAuto(p[t])}").ToList();
        return $"{string.Join(", ", each.Take(each.Count - 1))} and {each[^1]}";
    }

    private static Dictionary<string, string> MarketValues(JsonObject s)
    {
        var selNode = s["selling"];
        var sel = selNode as JsonObject;
        JsonNode? Of(string key) => sel?[key];
        // listingFee() and privateLimit(): Number(x ?? d) || fallback
        var fee = Js.Number(Of("listing_fee") ?? JsonValue.Create(49));
        var limit = Js.Number(Of("private_limit") ?? JsonValue.Create(3));
        var relist = Js.Number(Of("free_relist_days"));
        // classifiedDays(), renewDays() and renewWindowDays(): Number(x) > 0 ? Number(x) : d
        string Days(string key, double d) { var n = Js.Number(Of(key)); return Js.NumberToString(n > 0 ? n : d); }
        var bal = s["balance"] as JsonObject;
        double B(string key, double d) => Num(bal?[key], d);
        var parts = Of("parts") is JsonObject po ? po : null;
        var rate = parts is null ? double.NaN : Js.Number(parts["success_rate"]);
        var cap = parts is null ? double.NaN : Js.Number(parts["success_cap"]);
        var successRate = rate > 0 ? rate : 0.099;
        var successCap = cap > 0 ? cap : 409;
        var feeRate = B("topup_fee_rate", 0.025);
        return new(StringComparer.Ordinal)
        {
            ["LISTING_FEE"] = "$" + Js.Locale(double.IsNaN(fee) || fee == 0 ? 0 : fee),
            ["PRIVATE_LIMIT"] = Js.NumberToString(double.IsNaN(limit) || limit == 0 ? 3 : limit),
            ["LISTING_FROM"] = "$" + Js.Locale(Math.Min(PackagePrice(sel, "basic", 0), AskingPrice(sel, "basic", 0))),
            ["LISTING_PRICES"] = PricesText(sel),
            ["ASKING_PRICES"] = AskingPricesText(sel),
            ["CLASSIFIED_DAYS"] = Days("classified_days", 90),
            ["RENEW_WINDOW"] = Days("renew_window_days", 45),
            ["RENEW_DAYS"] = Days("renew_days", 30),
            ["LISTING_EXTRAS"] = ExtrasText(sel),
            ["OWING_PRICE"] = MoneyAuto(ExtraPrice(sel, "owing")),
            ["CHECK_PRICE"] = MoneyAuto(ServiceWords.Price("check", selNode)),
            ["REPORT_PRICE"] = MoneyAuto(ServiceWords.Price("report", selNode)),
            ["BOOST_PRICE"] = MoneyAuto(ServiceWords.Price("boost", selNode)),
            ["FREE_RELIST_DAYS"] = Js.NumberToString(relist > 0 ? relist : 90),
            ["STORE_PRICE"] = MoneyAuto(Stores.StorePrice(selNode)),
            ["STORE_SETUP"] = MoneyAuto(Stores.StoreSetup(selNode)),
            // dealer packages (migration 75): dealerPricesText() and dealerLimits()
            ["DEALER_PRICES"] = DealerPricesText(sel),
            ["DEALER_MIN"] = Js.NumberToString(Dealers.Limits(sel).Min),
            ["DEALER_MAX"] = Js.NumberToString(Dealers.Limits(sel).Max),
            ["MIN_TOPUP"] = MoneyAuto(B("min_topup", 10)),
            ["TOPUP_FEE"] = $"{Js.NumberToString(Js.Round(feeRate * 1000) / 10)}% of the top-up, at least {MoneyAuto(B("topup_fee_min", 1))}",
            ["CASHOUT_FEE"] = MoneyAuto(B("withdrawal_fee", 4.1)),
            ["SUCCESS_RATE"] = $"{Js.NumberToString(Js.Round(successRate * 1000) / 10)}%",
            ["SUCCESS_CAP"] = MoneyAuto(successCap),
        };
    }

    [GeneratedRegex(@"^(?:\[\[[a-z|]+\]\])+")] private static partial Regex Tags();
    [GeneratedRegex(@"\[\[([a-z|]+)\]\]")] private static partial Regex Tag();
    [GeneratedRegex(@"\{\{([A-Za-z0-9_]+)\}\}")] private static partial Regex Token();
    [GeneratedRegex(@"\{\{(LISTING_FEE|PRIVATE_LIMIT|LISTING_FROM|LISTING_PRICES|ASKING_PRICES|CLASSIFIED_DAYS|RENEW_WINDOW|RENEW_DAYS|LISTING_EXTRAS|OWING_PRICE|CHECK_PRICE|REPORT_PRICE|BOOST_PRICE|FREE_RELIST_DAYS|STORE_PRICE|STORE_SETUP|DEALER_PRICES|DEALER_MIN|DEALER_MAX|MIN_TOPUP|TOPUP_FEE|CASHOUT_FEE|SUCCESS_RATE|SUCCESS_CAP)\}\}")]
    private static partial Regex MarketToken();
}
