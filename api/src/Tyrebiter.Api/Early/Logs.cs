using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>
/// What our servers write down, as Google Cloud reads it: one line of JSON each, saying how bad it is, so a fault is a fault there and not
/// a dozen loose lines of text. Only on Cloud Run; anywhere else it's written for people (AddCloudLines).
/// </summary>
public sealed class CloudLines() : ConsoleFormatter(FormatterName)
{
    public const string FormatterName = "tyrebiter-cloud";

    private static readonly JsonWriterOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static string Severity(LogLevel level) => level switch
    {
        LogLevel.Critical => "CRITICAL", LogLevel.Error => "ERROR", LogLevel.Warning => "WARNING", LogLevel.Information => "INFO", _ => "DEBUG",
    };

    public override void Write<TState>(in LogEntry<TState> logEntry, IExternalScopeProvider? scopeProvider, TextWriter textWriter)
    {
        ArgumentNullException.ThrowIfNull(textWriter);
        var said = logEntry.Formatter?.Invoke(logEntry.State, logEntry.Exception);
        if (said is null && logEntry.Exception is null) return;
        using var bytes = new MemoryStream();
        using (var json = new Utf8JsonWriter(bytes, Plain))
        {
            json.WriteStartObject();
            json.WriteString("severity", Severity(logEntry.LogLevel));
            // (the exception's in the message too: that's where Google looks for one)
            json.WriteString("message", logEntry.Exception is { } e ? $"{said}\n{e}" : said);
            json.WriteString("category", logEntry.Category);
            json.WriteEndObject();
        }
        textWriter.WriteLine(Encoding.UTF8.GetString(bytes.GetBuffer(), 0, (int)bytes.Length));
    }

    /// <summary>Written this way on Cloud Run, which says so itself (K_SERVICE; K_REVISION's its version).</summary>
    public static void Use(ILoggingBuilder logging)
    {
        if (Environment.GetEnvironmentVariable("K_SERVICE") is not { Length: > 0 }) return;
        logging.AddConsole((o) => o.FormatterName = FormatterName).AddConsoleFormatter<CloudLines, ConsoleFormatterOptions>();
    }
}

/// <summary>What our servers, the database and Google itself have written down, for finding out what's gone wrong.</summary>
public interface ILogs
{
    bool Ready { get; }

    /// <summary>What's been written since then that hadn't been in the hour before, or far less often, with how many times and one of them as it was; or in words, that there's nothing.</summary>
    Task<string> NewSinceAsync(DateTimeOffset began, DateTimeOffset now, CancellationToken ct = default);
}

public sealed class NoLogs : ILogs
{
    public bool Ready => false;

    public Task<string> NewSinceAsync(DateTimeOffset began, DateTimeOffset now, CancellationToken ct = default) => Task.FromResult("There are no logs to read here.");
}

/// <summary>
/// Google Cloud's own record (Cloud Logging's entries:list; the API's account may read it: roles/logging.viewer, infra/run.tf): warnings and
/// faults from every service, the jobs and the database, the hour before it began and since, put beside each other. Nobody's details come
/// out of it: each line's cleaned as Site health's errors are.
/// </summary>
public sealed partial class CloudLogs(HttpClient http, CloudToken token, string project, string address = "https://logging.googleapis.com") : ILogs
{
    /// <summary>The most lines read of each side: the newest of them.</summary>
    private const int Most = 1_000;

    private sealed record Line(DateTimeOffset At, string From, string Severity, string Said);

    public bool Ready => true;

    public async Task<string> NewSinceAsync(DateTimeOffset began, DateTimeOffset now, CancellationToken ct = default)
    {
        var google = new CloudApi(http, token, 1000);
        // (a couple of minutes' grace: what broke it is often written just before anybody's stopped by it)
        var from = began.AddMinutes(-3);
        var before = await ReadAsync(google, from.AddHours(-1), from, ct);
        var after = await ReadAsync(google, from, now, ct);
        return Compare(before.Lines, after.Lines, from, now, before.Cut || after.Cut);
    }

    private async Task<(List<Line> Lines, bool Cut)> ReadAsync(CloudApi google, DateTimeOffset from, DateTimeOffset to, CancellationToken ct)
    {
        static string Iso(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        var ask = new JsonObject
        {
            ["resourceNames"] = new JsonArray($"projects/{project}"), ["orderBy"] = "timestamp desc", ["pageSize"] = Most,
            // (what somebody was turned away from, 400 to 499, isn't a fault of ours, and there are always plenty)
            ["filter"] = $"timestamp>=\"{Iso(from)}\" AND timestamp<\"{Iso(to)}\" AND (severity>=WARNING OR logName:\"stderr\") AND NOT httpRequest.status<500 AND resource.type=(\"cloud_run_revision\" OR \"cloud_run_job\" OR \"alloydb.googleapis.com/Instance\")",
        };
        var said = await google.AskAsync(HttpMethod.Post, $"{address}/v2/entries:list", ask, ct, tries: 2);
        var lines = (said["entries"] as JsonArray ?? []).OfType<JsonObject>().Select(Read).OfType<Line>().ToList();
        return (lines, said["nextPageToken"]?.ToString() is { Length: > 0 });
    }

    private static Line? Read(JsonObject e)
    {
        if (!DateTimeOffset.TryParse(e["timestamp"]?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at)) return null;
        var labels = e["resource"]?["labels"];
        var from = labels?["service_name"]?.ToString() ?? labels?["job_name"]?.ToString() ?? (labels?["instance_id"] is not null ? "database" : "?");
        var said = e["httpRequest"] is JsonObject r
            ? $"{r["requestMethod"]} {Path(r["requestUrl"]?.ToString())} answered {r["status"]}{(r["latency"]?.ToString() is { Length: > 0 } l ? $" after {l}" : "")}"
            : e["jsonPayload"]?["message"]?.ToString() ?? e["textPayload"]?.ToString();
        return string.IsNullOrWhiteSpace(said) ? null : new(at, from, e["severity"]?.ToString() ?? "DEFAULT", ErrorTrack.Scrub(said, 700));
    }

    private static string Path(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? ErrorTrack.RouteOf(u.AbsolutePath) : "?";

    /// <summary>The two sides put together: what's only there since, or ten times as common for its time, the commonest first.</summary>
    private static string Compare(IReadOnlyList<Line> before, IReadOnlyList<Line> after, DateTimeOffset from, DateTimeOffset now, bool cut)
    {
        static string Kind(Line l) => $"{l.From}: {Numbers().Replace(l.Said.Split('\n')[0], "#")}";
        var was = before.GroupBy(Kind).ToDictionary((g) => g.Key, (g) => g.Count(), StringComparer.Ordinal);
        var minutes = Math.Max(1, (now - from).TotalMinutes);
        var found = after.GroupBy(Kind).Select((g) => (Kind: g.Key, N: g.Count(), Was: was.GetValueOrDefault(g.Key), First: g.MinBy((l) => l.At)!, Last: g.Max((l) => l.At)))
            .Where((g) => g.Was == 0 || g.N / minutes > 10 * (g.Was / 60.0)).OrderByDescending((g) => g.N).ThenBy((g) => g.First.At).Take(25).ToList();
        var said = new StringBuilder();
        said.Append(CultureInfo.InvariantCulture, $"Warnings and faults since {Suspects.Clock(from)} (Brisbane), against the hour before: {after.Count} lines since, {before.Count} before{(cut ? " (only the newest of them could be read)" : "")}.\n");
        if (found.Count == 0) return said.Append("Nothing's being written now that wasn't being written before it.").ToString();
        foreach (var g in found)
            said.Append(CultureInfo.InvariantCulture, $"\n[{g.First.From}] {g.First.Severity}, {g.N} time{(g.N == 1 ? "" : "s")} from {Suspects.Clock(g.First.At)} to {Suspects.Clock(g.Last)}{(g.Was == 0 ? ", never in the hour before" : $", {g.Was} in the hour before")}:\n{g.First.Said}\n");
        return AskWords.CapText(said.ToString(), 14_000);
    }

    [GeneratedRegex("[0-9a-f]{8,}|[0-9]+", RegexOptions.IgnoreCase)] private static partial Regex Numbers();
}
