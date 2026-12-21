using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The outside watcher's numbers (src/lib/watchLimits.ts WATCH_LIMITS, from shared.json "watch"; watch_limits() in
/// migration 102): after how many minutes without a check-in Site health says nothing's watching, and how long a
/// check-in's "the website can't be reached" counts for. Never retyped here.
/// </summary>
public static class WatchLimits
{
    private sealed record Limits(int Every, int Confirm, int Tries, int Gap, int Timeout, int AheadDays, int Silent, int Fresh);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Limits Shared = Load();

    private static Limits Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["watch"]?["limits"] ?? throw new InvalidOperationException("shared.json has no watch: run api/tools/export-shared.mjs"))
            .Deserialize<Limits>(ReadOptions) ?? throw new InvalidOperationException("shared.json's watch is empty");
    }

    /// <summary>Minutes without a check-in before Site health says nothing has watched the site from outside.</summary>
    public static int SilentMinutes => Shared.Silent;

    /// <summary>Minutes a check-in's "the website can't be reached" counts for.</summary>
    public static int FreshMinutes => Shared.Fresh;
}
