using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Saved cards (migration 132; src/lib/savedCards.ts): how many a member can save, and what the API says, from shared.json
/// "cards" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class SavedCards
{
    public sealed record Limit(int Max, int SoonDays);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["cards"] ?? throw new InvalidOperationException("shared.json has no cards: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's cards are empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>SAVED_CARD_SAID: a sentence by its key ("notSaved"), its blanks filled ("{why}", "{max}") as fillCard() fills them.</summary>
    public static string Said(string key, IReadOnlyDictionary<string, string>? blanks = null)
    {
        var text = Shared.Words.TryGetValue(key, out var w) ? w : key;
        if (blanks is null) return text;
        foreach (var (k, v) in blanks) text = text.Replace("{" + k + "}", v, StringComparison.Ordinal);
        return text;
    }

    /// <summary>A card that wasn't charged, in Stripe's words when it gave some ("Your card has insufficient funds."), then what to do.</summary>
    public static string Declined(string? why) =>
        string.IsNullOrWhiteSpace(why) ? Said("declinedPlain") : Said("declined", new Dictionary<string, string> { ["why"] = EndWithStop(why.Trim()) });

    private static string EndWithStop(string s) => s.Length > 0 && s[^1] is '.' or '!' or '?' ? s : s + ".";
}
