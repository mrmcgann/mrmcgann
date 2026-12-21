using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The status page kept apart from the site (src/lib/statusWords.ts STATUS_SITE_TIMES, from shared.json "statusSite"):
/// how often the page reads its files, how often the API writes status.json even when nothing's changed, and after how
/// long without one the page (and Site health) says the API has stopped. Never retyped here.
/// </summary>
public static class StatusSiteTimes
{
    private sealed record Times(int RefreshSeconds, int HeartbeatSeconds, int StaleMinutes);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Times Shared = Load();

    private static Times Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["statusSite"]?["times"] ?? throw new InvalidOperationException("shared.json has no statusSite: run api/tools/export-shared.mjs"))
            .Deserialize<Times>(ReadOptions) ?? throw new InvalidOperationException("shared.json's statusSite is empty");
    }

    /// <summary>How often the API writes status.json even when nothing on it has changed (its "updated" time).</summary>
    public static int HeartbeatSeconds => Shared.HeartbeatSeconds;

    /// <summary>After how many minutes without status.json the page says Tyrebiter may not be working.</summary>
    public static int StaleMinutes => Shared.StaleMinutes;
}
