using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Dealer packages (migration 75; src/lib/dealers.ts): the five levels, their names, and the words the server uses for a
/// plan by the month on Stripe and a change that didn't happen. From shared.json "dealers" (api/tools/export-shared.mjs).
/// </summary>
public static partial class Dealers
{
    private sealed record Lists(string[] Tiers, Dictionary<string, string> Names, Dictionary<string, string> Words, Dictionary<string, double> Prices, Limit Limits);

    /// <summary>DEALER_DEFAULT_LIMITS: the fewest and most listings a package covers at once.</summary>
    private sealed record Limit(double Min, double Max);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["dealers"] ?? throw new InvalidOperationException("shared.json has no dealers: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's dealers is empty");
    }

    /// <summary>DEALER_TIERS: Lite to Ultimate.</summary>
    public static IReadOnlyList<string> Tiers => Shared.Tiers;

    /// <summary>isDealerTier().</summary>
    public static bool IsTier(string? plan) => plan is not null && Shared.Tiers.Contains(plan);

    /// <summary>isStorePlan(): the store on its own, or a level.</summary>
    public static bool IsPlan(string? plan) => plan == "store" || IsTier(plan);

    /// <summary>dealerName(): "Premium", or "" for anything else.</summary>
    public static string Name(string? tier) => tier is not null && Shared.Names.TryGetValue(tier, out var n) ? n : "";

    /// <summary>DEALER_SERVER_WORDS, as they're written.</summary>
    public static string Words(string key) => Shared.Words[key];

    /// <summary>dealerPrices(): each level's price a listing a month, GST included, the settings' or the default.</summary>
    public static IReadOnlyDictionary<string, double> Prices(JsonObject? selling)
    {
        var p = selling?["dealer_packages"] as JsonObject;
        return Shared.Tiers.ToDictionary((t) => t, (t) => Js.Number(p?[t]) is var n && n > 0 ? n : Shared.Prices[t], StringComparer.Ordinal);
    }

    /// <summary>dealerLimits(): the fewest and most listings a package covers at once, the settings' (whole numbers) or the default.</summary>
    public static (double Min, double Max) Limits(JsonObject? selling)
    {
        var l = selling?["dealer_limits"] as JsonObject;
        static bool Whole(double n) => double.IsFinite(n) && n == Math.Floor(n);
        var min = Js.Number(l?["min"]) is var a && Whole(a) && a > 0 ? a : Shared.Limits.Min;
        var max = Js.Number(l?["max"]) is var b && Whole(b) && b >= min ? b : Math.Max(Shared.Limits.Max, min);
        return (min, max);
    }

    /// <summary>fillWords(): each {name} in the text, filled in.</summary>
    public static string Fill(string text, IReadOnlyDictionary<string, string> values) =>
        Blank().Replace(text, (m) => values.TryGetValue(m.Groups[1].Value, out var v) ? v : "");

    /// <summary>Stripe's line for a plan by the month: its name and what it is.</summary>
    public static (string Name, string About) Line(string plan, int? limit, string store) => IsTier(plan)
        ? (Fill(Words("dealerLine"), new Dictionary<string, string> { ["name"] = Name(plan), ["store"] = store }),
            Fill(Words("dealerAbout"), new Dictionary<string, string> { ["limit"] = Js.NumberToString(limit ?? 0) }))
        : (Fill(Words("storeLine"), new Dictionary<string, string> { ["store"] = store }), Words("storeAbout"));

    [GeneratedRegex("\\{(\\w+)\\}")] private static partial Regex Blank();
}
