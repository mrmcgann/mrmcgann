using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// How an asking price shows (migration 164; src/lib/priceWays.ts): with its GST in it (every listing's, unless its dealer
/// says otherwise), plus GST, or on application for something new. The full price is what's kept, whichever way it shows; the
/// price before GST is only worked out from it. What each way is for and what's wrong with one come from the website
/// (Search/shared.json, "priceWays"), and exported cases hold the sums and the answers to its own.
/// </summary>
public static class PriceWays
{
    public const string Asking = "asking";
    public const string PlusGst = "plus_gst";
    public const string Application = "poa";

    private sealed record Lists(Dictionary<string, string[]> Categories, double Max, Dictionary<string, string> Errors, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["priceWays"] ?? throw new InvalidOperationException("shared.json has no priceWays: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's priceWays is empty");
    }

    /// <summary>PRICE_WAY_ERRORS: what's wrong with how a price shows.</summary>
    public static string Error(string key) => Shared.Errors[key];

    /// <summary>withGst(): the whole price of one before GST, in whole dollars, rounded up.</summary>
    public static double WithGst(double before) => Math.Ceiling(before * 11 / 10);

    /// <summary>beforeGst(): the price before GST of a whole price.</summary>
    public static double BeforeGst(double full) => Math.Floor(full * 10 / 11);

    /// <summary>fullPrice(): the whole price a price before GST comes to; the kept one, while that's still the one it shows.</summary>
    public static double? FullPrice(double? before, double? kept) =>
        before is not { } b ? null : kept is { } k && BeforeGst(k) == b ? k : WithGst(b);

    /// <summary>Whether a category's listings can show their price this way.</summary>
    public static bool Sells(string type, string category) => type == Asking || (Shared.Categories.TryGetValue(type, out var c) && c.Contains(category, StringComparer.Ordinal));

    /// <summary>A value that's plus GST or on application, as it is; anything else is the full price.</summary>
    private static string Said(JsonNode? type) =>
        type is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() is PlusGst or Application ? type.GetValue<string>() : Asking;

    /// <summary>Whether a form or a listing shows its price some other way than in full (so its seller's ways are asked for).</summary>
    public static bool Special(JsonNode? type) => Said(type) != Asking;

    /// <summary>priceTypeOf(): the way a form's price shows, if its category can.</summary>
    public static string TypeOf(ListItem.Form f) => Said(f["price_type"]) is var t && Sells(t, f.S("category")) ? t : Asking;

    /// <summary>
    /// priceWayProblem(): what's wrong with how a form's price shows, or null. <paramref name="ways"/>: what its seller has
    /// (seller_price_ways(): a dealer package's while its store's on show, and plus GST once it's registered for it).
    /// </summary>
    public static string? Problem(ListItem.Form f, IReadOnlyCollection<string>? ways)
    {
        var type = Said(f["price_type"]);
        if (type == Asking) return null;
        if (ways?.Contains(type) != true) return Error(ways?.Contains(Application) == true ? "gst" : "package");
        if (!Sells(type, f.S("category"))) return Error(type == Application ? "poaFor" : "plusFor");
        if (type == Application) return f.S("registration") == "registered" ? Error("registered") : f.S("condition") == "new" ? null : Error("isNew");
        if (ListItem.Whole(f.S("price_before_gst")) is not { } before || before < 1) return Error("missing");
        return WithGst(before) > Shared.Max ? Error("check") : null;
    }

    /// <summary>The kept price of a listing (its asking price, GST in it), or null for one on application.</summary>
    private static double? Kept(JsonObject l)
    {
        var said = l["asking_price"] ?? l["start_price"];
        var full = said is null ? 0 : Js.Number(said);
        if (double.IsNaN(full)) full = 0;
        return Said(l["price_type"]) == Application || (l["price_type"] is null && !(full > 0)) ? null : full;
    }

    /// <summary>
    /// askingText(): an asking price in one line: "$49,500 or near offer", "$45,000 + GST ($49,500 including GST)" or "Price
    /// on application".
    /// </summary>
    public static string Text(JsonObject l, bool near = false)
    {
        ArgumentNullException.ThrowIfNull(l);
        if (Kept(l) is not { } full) return Shared.Words["poa"];
        var price = ErrorWords.Money(full);
        if (Said(l["price_type"]) == PlusGst)
        {
            var plus = Shared.Words["plus"].Replace("{money}", ErrorWords.Money(BeforeGst(full)), StringComparison.Ordinal);
            price = Shared.Words["both"].Replace("{plus}", plus, StringComparison.Ordinal).Replace("{money}", ErrorWords.Money(full), StringComparison.Ordinal);
        }
        return near && Js.Truthy(l["near_offer"]) ? $"{price} {Shared.Words["nearOffer"]}" : price;
    }

    /// <summary>What an email's line says of an asking price: "asking price $49,500 or near offer", or "price on application".</summary>
    public static string Line(JsonObject l) => Kept(l) is null ? OnApplication : $"asking price {Text(l, near: true)}";

    /// <summary>"price on application", in the middle of a line.</summary>
    public static string OnApplication => Shared.Words["poa"].ToLowerInvariant();
}
