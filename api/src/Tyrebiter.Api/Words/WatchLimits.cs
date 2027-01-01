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

    /// <summary>The ones Site health goes by, of the watcher that looks every minute (WATCH_MINUTE).</summary>
    private sealed record MinuteLimits(int Silent, int Fresh);

    private sealed record Both(Limits Limits, MinuteLimits Minute);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Both Shared = Load();

    private static Both Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["watch"] ?? throw new InvalidOperationException("shared.json has no watch: run api/tools/export-shared.mjs"))
            .Deserialize<Both>(ReadOptions) is { Limits: not null, Minute: not null } both ? both : throw new InvalidOperationException("shared.json's watch is empty");
    }

    /// <summary>Minutes without a check-in before Site health says nothing has watched the site from outside.</summary>
    public static int SilentMinutes => Shared.Limits.Silent;

    /// <summary>Minutes a check-in's "the website can't be reached" counts for.</summary>
    public static int FreshMinutes => Shared.Limits.Fresh;

    /// <summary>Minutes without a look from Cloudflare's watcher before Site health says it has stopped.</summary>
    public static int MinuteSilent => Shared.Minute.Silent;

    /// <summary>Minutes its last look counts for: after that GitHub's does the texting, and says whether the website can be reached.</summary>
    public static int MinuteFresh => Shared.Minute.Fresh;
}
