using System.Globalization;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// The little of Google Cloud Run the updater and the backup city use, by its own published addresses: its services and jobs (Admin API v2)
/// in one region, and what it's counted (Cloud Monitoring v3).
/// </summary>
public sealed class CloudRun
{
    public const string Latest = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST";
    public const string Named = "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION";

    private readonly CloudApi google;
    private readonly string project, runUrl, monitoringUrl;
    private readonly int pollMs;
    private readonly Action<string>? say;

    public CloudRun(HttpClient http, UpdateOptions options, Action<string>? say = null)
        : this(new CloudApi(http, new CloudToken(options.Token), options.Pace.Poll, say), options.Project, options.Region, options.RunUrl, options.Pace.Poll, say, options.MonitoringUrl) { }

    /// <summary>The same in another region: the other city's.</summary>
    public CloudRun(CloudApi google, string project, string region, string runUrl, int pollMs, Action<string>? say = null, string monitoringUrl = "")
    {
        (this.google, this.project, Region, this.runUrl, this.pollMs, this.say, this.monitoringUrl) = (google, project, region, runUrl, pollMs, say, monitoringUrl);
    }

    public string Region { get; }

    private string Place => $"projects/{project}/locations/{Region}";

    private Task<JsonObject> AskAsync(HttpMethod method, string url, JsonNode? body, CancellationToken ct, int tries = 8) => google.AskAsync(method, url, body, ct, tries);

    private Task<JsonObject> WaitAsync(JsonObject operation, int seconds, Func<Task>? meanwhile, CancellationToken ct) => google.WaitAsync(runUrl, operation, seconds, meanwhile, ct);

    // ---- services

    public Task<JsonObject> ServiceAsync(string name, CancellationToken ct, int tries = 8) => AskAsync(HttpMethod.Get, $"{runUrl}/{Place}/services/{name}", null, ct, tries);

    /// <summary>How many of a service's servers are kept going whether or not anybody's asking anything of it (shared among its versions by how many people each has).</summary>
    public static int Kept(JsonObject service) => (int?)service["scaling"]?["minInstanceCount"] ?? 0;

    /// <summary>And how many its newest version has of its own, whoever's on it.</summary>
    public static int KeptOwn(JsonObject service) => (int?)service["template"]?["scaling"]?["minInstanceCount"] ?? 0;

    public static void KeepOwn(JsonObject template, int servers)
    {
        if (template["scaling"] is not JsonObject scaling)
        {
            if (servers == 0) return;
            template["scaling"] = scaling = [];
        }
        if (servers == 0) scaling.Remove("minInstanceCount");
        else scaling["minInstanceCount"] = servers;
    }

    /// <summary>
    /// Changes a service and waits until it's so. <paramref name="change"/> is given it as it is now and says how it should be; when somebody
    /// else has changed it in between, it's read and changed again.
    /// </summary>
    public async Task<JsonObject> ChangeAsync(string name, string mask, Action<JsonObject> change, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        for (var go = 1; ; go++)
        {
            var service = await ServiceAsync(name, ct);
            change(service);
            try
            {
                await WaitAsync(await AskAsync(HttpMethod.Patch, $"{runUrl}/{Place}/services/{name}?updateMask={Uri.EscapeDataString(mask)}", service, ct, tries: 1), seconds, meanwhile, ct);
                break;
            }
            catch (CloudException e) when (go < 8 && (e.InnerException is not null || e.Message.Contains("answered 409", StringComparison.Ordinal) || e.Message.Contains("answered 412", StringComparison.Ordinal)
                || e.Message.Contains("answered 5", StringComparison.Ordinal) || e.Message.Contains("answered 429", StringComparison.Ordinal)))
            {
                say?.Invoke($"{e.Message}. Trying that again.");
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(10, go)), ct);
            }
        }
        while (true)
        {
            var now = await ServiceAsync(name, ct);
            if (now["reconciling"]?.GetValue<bool>() != true) return now;
            await Task.Delay(pollMs, ct);
        }
    }

    /// <summary>The image of the version most people are on: what a service would put up next says nothing of that once one's been put back.</summary>
    public async Task<string?> ImageAsync(string name, JsonObject service, CancellationToken ct)
    {
        return Serving(service) is { } on ? await ImageOfAsync(name, on, ct) : null;
    }

    /// <summary>The image of one of its versions, or null when there's none of that name here (each city names its own).</summary>
    public async Task<string?> ImageOfAsync(string name, string version, CancellationToken ct) =>
        (await google.FindAsync($"{runUrl}/{Place}/services/{name}/revisions/{version}", ct))?["containers"]?[0]?["image"]?.ToString();

    /// <summary>A name without where it is: "projects/…/revisions/api-00012-abc" is "api-00012-abc".</summary>
    public static string? Last(JsonNode? name) => name?.ToString() is { Length: > 0 } s ? s[(s.LastIndexOf('/') + 1)..] : null;

    /// <summary>
    /// The version most people are on: by its share, whatever it's called. (Until an update's named one, Cloud Run sends everyone to the
    /// newest that's ready.)
    /// </summary>
    public static string? Serving(JsonObject service)
    {
        var most = (service["trafficStatuses"] as JsonArray ?? []).OfType<JsonObject>().OrderByDescending((t) => (int)(t["percent"] ?? 0)).FirstOrDefault((t) => (int)(t["percent"] ?? 0) > 0);
        return Last(most?["revision"]) ?? Last(service["latestReadyRevision"]);
    }

    /// <summary>Where a version answers by itself, whoever's sent to it or not.</summary>
    public static string? AddressOf(JsonObject service, string tag) =>
        (service["trafficStatuses"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((t) => t["tag"]?.ToString() == tag)?["uri"]?.ToString().TrimEnd('/');

    public static JsonObject To(string revision, int percent, string? tag = null)
    {
        var t = new JsonObject { ["type"] = Named, ["revision"] = revision, ["percent"] = percent };
        if (tag is not null) t["tag"] = tag;
        return t;
    }

    // ---- jobs

    public async Task JobImageAsync(string name, string image, CancellationToken ct)
    {
        var job = await AskAsync(HttpMethod.Get, $"{runUrl}/{Place}/jobs/{name}", null, ct);
        var container = job["template"]?["template"]?["containers"]?[0] as JsonObject ?? throw new CloudException($"The job {name} isn't set up (infra/README.md).");
        if (container["image"]?.ToString() == image) return;
        container["image"] = image;
        await WaitAsync(await AskAsync(HttpMethod.Patch, $"{runUrl}/{Place}/jobs/{name}", job, ct), 120, null, ct);
    }

    /// <summary>
    /// Runs a job as it's set up and waits for it: whether it did what it's for. It's asked for once: a job that may have been started isn't
    /// started again.
    /// </summary>
    public async Task<bool> RunJobAsync(string name, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var started = await AskAsync(HttpMethod.Post, $"{runUrl}/{Place}/jobs/{name}:run", new JsonObject(), ct, tries: 1);
        var execution = started["metadata"]?["name"]?.ToString() ?? started["response"]?["name"]?.ToString() ?? throw new CloudException($"Google didn't say it had started the job {name}.");
        var until = Environment.TickCount64 + seconds * 1000L;
        while (true)
        {
            var e = await AskAsync(HttpMethod.Get, $"{runUrl}/{execution}", null, ct);
            if (e["completionTime"] is not null) return (int)(e["succeededCount"] ?? 0) > 0 && (int)(e["failedCount"] ?? 0) == 0;
            if (Environment.TickCount64 > until) throw new CloudException($"The job {name} hadn't finished after {seconds} seconds.");
            await Task.Delay(pollMs, ct);
            if (meanwhile is not null) await meanwhile();
        }
    }

    /// <summary>Starts a job and leaves it to it (the API's button for the updater), with words of its own to run with if they're given.</summary>
    public Task StartJobAsync(string name, CancellationToken ct, params string[] args) => AskAsync(HttpMethod.Post, $"{runUrl}/{Place}/jobs/{name}:run",
        args.Length == 0 ? new JsonObject() : new JsonObject { ["overrides"] = new JsonObject { ["containerOverrides"] = new JsonArray(new JsonObject { ["args"] = new JsonArray([.. args.Select((a) => (JsonNode)a)]) }) } }, ct, tries: 3);

    // ---- what Google counted

    /// <summary>
    /// How many requests reached a version and how many of those failed, as Cloud Run itself counted them: what a server can't say about
    /// itself when it's crashed. It's a few minutes behind.
    /// </summary>
    public async Task<Answers> CountedAsync(string service, string revision, DateTimeOffset from, DateTimeOffset to, CancellationToken ct)
    {
        var filter = $"metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"{service}\" AND resource.labels.revision_name=\"{revision}\"";
        var url = $"{monitoringUrl}/projects/{project}/timeSeries?filter={Uri.EscapeDataString(filter)}&interval.startTime={Time(from)}&interval.endTime={Time(to)}&aggregation.alignmentPeriod=60s&aggregation.perSeriesAligner=ALIGN_SUM";
        long asked = 0, failed = 0;
        var answer = await AskAsync(HttpMethod.Get, url, null, ct, tries: 2);
        foreach (var series in (answer["timeSeries"] as JsonArray ?? []).OfType<JsonObject>())
        {
            var n = (series["points"] as JsonArray ?? []).Sum((p) => long.Parse(p?["value"]?["int64Value"]?.ToString() ?? "0", CultureInfo.InvariantCulture));
            asked += n;
            if (series["metric"]?["labels"]?["response_code_class"]?.ToString() == "5xx") failed += n;
        }
        return Answers.None with { Asked = asked, Failed = failed };
    }

    private static string Time(DateTimeOffset at) => Uri.EscapeDataString(at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture));
}
