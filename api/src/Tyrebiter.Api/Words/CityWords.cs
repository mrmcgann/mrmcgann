using System.Reflection;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The backup city's limits and what Site health says of each kind of backup (src/lib/cityWords.ts CITY_LIMITS, BACKUP_HEALTH, behindBy(), from
/// shared.json "city"). Never retyped here.
/// </summary>
public static class CityWords
{
    private static readonly JsonNode Shared = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["city"] ?? throw new InvalidOperationException("shared.json has no city: run api/tools/export-shared.mjs");
    }

    private static double Limit(string name) => (double?)Shared["limits"]?[name] ?? throw new InvalidOperationException($"shared.json's city has no limit \"{name}\"");

    /// <summary>How long a move that's asked for can take before something's wrong (minutes).</summary>
    public static double Asked { get; } = Limit("asked");

    /// <summary>How old the last look at the other city, the backup kept there and the sealed one can be (hours), and the last one put back (days).</summary>
    public static double Check { get; } = Limit("check");
    public static double Copy { get; } = Limit("copy");
    public static double Sealed { get; } = Limit("sealed");
    public static double Restored { get; } = Limit("restored");

    /// <summary>What's said of a kind of backup: "good", "late", "never" or "wrong", with {t} for how long.</summary>
    public static string Said(string kind, string how) => (string?)Shared["health"]?[kind]?[how] ?? throw new InvalidOperationException($"shared.json's city has nothing to say of \"{kind}\" when it's {how}");

    /// <summary>behindBy(): how far behind the copy is, from thousandths of a second.</summary>
    public static string BehindBy(double ms) => ms < 1000 ? "less than a second" : Lasted(ms / 1000);

    /// <summary>lasted(): "0.2 seconds", "7 seconds", "12 minutes", "2 hours".</summary>
    public static string Lasted(double seconds)
    {
        if (seconds < 10) return Js.ToFixed(seconds, 1) is var s && s == "1.0" ? "1 second" : $"{s} seconds";
        var (n, word) = seconds < 100 ? (Js.Round(seconds), "second") : seconds < 5400 ? (Js.Round(seconds / 60), "minute") : (Js.Round(seconds / 3600), "hour");
        return $"{Js.NumberToString(n)} {word}{(n == 1 ? "" : "s")}";
    }
}
