using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Autobiller (migration 133; src/lib/autobiller.ts): its rules, and what the API says, from shared.json "autobiller"
/// (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class AutobillerWords
{
    /// <summary>AUTOBILLER_LIMITS = autobiller_limits(): the charge day (ISO, 4 is Thursday), its hour, how far below zero fees can go while it's on, the least it charges, its tries and how late it may still charge.</summary>
    public sealed record Rules(int Day, int Hour, int Limit, int Least, int Tries, int Late);

    private sealed record Lists(Rules Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["autobiller"] ?? throw new InvalidOperationException("shared.json has no autobiller: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's autobiller is empty");
    }

    public static Rules Limits => Shared.Limits;

    /// <summary>AUTOBILLER_SAID: a sentence by its key ("notStarted"), its blanks filled ("{why}") as fillCard() fills them.</summary>
    public static string Said(string key, IReadOnlyDictionary<string, string>? blanks = null)
    {
        var text = Shared.Words.TryGetValue(key, out var w) ? w : key;
        if (blanks is null) return text;
        foreach (var (k, v) in blanks) text = text.Replace("{" + k + "}", v, StringComparison.Ordinal);
        return text;
    }

    /// <summary>The bank said no to the card for later charges: in Stripe's words when it gave some, then what to do.</summary>
    public static string Declined(string? why) =>
        Said("declined", new Dictionary<string, string> { ["why"] = string.IsNullOrWhiteSpace(why) ? "" : $" ({why.Trim().TrimEnd('.')})" });
}
