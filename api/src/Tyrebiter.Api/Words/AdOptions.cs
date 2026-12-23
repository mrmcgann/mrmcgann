using System.Reflection;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Ads in the apps (migration 121; src/lib/adOptions.ts): what someone reporting an ad can say (the database's
/// ad_complaint_reasons(), in the apps' order), the longest note, and the API's own refusals, word for word. From
/// Search/shared.json ("ads" "report"); the database's own refusals come as ad_complaint:&lt;words&gt;, passed through by
/// ErrorWords.
/// </summary>
public static class AdOptions
{
    private static readonly JsonNode Report = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)?["ads"]?["report"] ?? throw new InvalidOperationException("shared.json has no ads.report: run api/tools/export-shared.mjs");
    }

    /// <summary>AD_REPORT_KEYS: misleading, offensive, age, other.</summary>
    public static readonly string[] Reasons = Report["reasons"]!.AsArray().Select((x) => (string)x!).ToArray();

    /// <summary>AD_REPORT_NOTE_MAX: the most a report's note can say.</summary>
    public static readonly int NoteMax = (int)Report["noteMax"]!;

    /// <summary>AD_REPORT_ERRORS: "many" (too many reports from one network in an hour) or "bad" (no reason that's one of them).</summary>
    public static string Word(string key) => (string)Report["errors"]![key]!;
}
