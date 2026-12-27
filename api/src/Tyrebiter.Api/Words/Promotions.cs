using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Promotions for dealers (migration 148; src/lib/promotions.ts, held to it by exported cases): the dealer packages that
/// include them, their limits and the words of the email about a business from shared.json "promotions"
/// (api/tools/export-shared.mjs), never retyped here, and the email made from discover_pick()'s answer: its subject, its
/// words around the cards, and the cards (the business's other listings, as the weekly email shows a listing:
/// SuggestEmailWords.Cards()), which the outbox's sender shows after the first paragraph.
/// </summary>
public static partial class PromotionWords
{
    /// <summary>PROMOTION_LIMITS = promotion_limits().</summary>
    public sealed record Rules(int Depth, int Views, int Gap, int StoreDays, int PerDay, int PerWeek, int Wait, int From, int Until, int Items, int Fewest, int Stale, int Keep);

    private sealed record Lists(string[] Levels, Rules Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["promotions"] ?? throw new InvalidOperationException("shared.json has no promotions: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's promotions is empty");
    }

    public static Rules Limits => Shared.Limits;

    /// <summary>PROMOTION_LEVELS = promotion_levels(): Premium and Ultimate.</summary>
    public static IReadOnlyList<string> Levels => Shared.Levels;

    private static string Word(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;

    // fill(): "{store}" and the like, a blank it doesn't know left as it is
    private static string Fill(string t, Dictionary<string, string> v) => Blank().Replace(t, (m) => v.TryGetValue(m.Groups[1].Value, out var x) ? x : m.Value);

    // text(): a string, trimmed, else ""
    private static string Text(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Trim(v.GetValue<string>()) : "";

    /// <summary>discoverEmailTitle(): the business and the listing that started it.</summary>
    public static string Title(JsonObject p)
    {
        ArgumentNullException.ThrowIfNull(p);
        var store = Text(p["store"]?["name"]);
        var title = Text(p["lot"]?["title"]);
        return title.Length > 0
            ? Fill(Word("title"), new Dictionary<string, string> { ["store"] = store, ["title"] = title })
            : Fill(Word("titleStore"), new Dictionary<string, string> { ["store"] = store });
    }

    /// <summary>discoverEmailBody(): why it came, the business's own words, who it's sent for, and how to stop them.</summary>
    public static string Body(JsonObject p)
    {
        ArgumentNullException.ThrowIfNull(p);
        var store = Text(p["store"]?["name"]);
        var title = Text(p["lot"]?["title"]);
        var where = string.Join(", ", new[] { Text(p["store"]?["suburb"]), Text(p["store"]?["state"]) }.Where((x) => x.Length > 0));
        var place = where.Length > 0 ? Fill(Word("place"), new Dictionary<string, string> { ["place"] = where }) : "";
        var lede = title.Length == 0
            ? Fill(Word("store"), new Dictionary<string, string> { ["store"] = store, ["place"] = place })
            : Fill(Word(p["why"] is JsonValue w && w.GetValueKind() == JsonValueKind.String && w.GetValue<string>() == "views" ? "views" : "watch"),
                new Dictionary<string, string> { ["title"] = title, ["store"] = store, ["place"] = place });
        var tagline = Text(p["store"]?["tagline"]);
        return string.Join("\n\n", new[]
        {
            lede, tagline.Length > 0 ? Fill(Word("words"), new Dictionary<string, string> { ["tagline"] = tagline }) : "", Text(p["sender"]), Word("why"),
        }.Where((x) => x.Length > 0));
    }

    /// <summary>discoverEmailCards(): the business's other listings, as the weekly email shows a listing.</summary>
    public static JsonArray Cards(JsonObject p)
    {
        ArgumentNullException.ThrowIfNull(p);
        return SuggestEmailWords.Cards(p["lots"] is JsonArray lots ? [.. lots.OfType<JsonObject>()] : []);
    }

    [GeneratedRegex(@"\{(\w+)\}")]
    private static partial Regex Blank();
}
