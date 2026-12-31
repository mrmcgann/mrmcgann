using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Google.Apis.Auth.OAuth2;

namespace Tyrebiter.Api.Updates;

/// <summary>Google said no, or couldn't be reached however many times it was asked.</summary>
public sealed class CloudException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// The little of Google Cloud the updater uses, by its own published addresses: Cloud Run's services and jobs (Admin API v2), and what
/// Cloud Run has counted (Cloud Monitoring v3). Everything it asks can be asked again safely, so it's asked again until it's answered:
/// a change says how things should be, never what to do to them.
/// </summary>
public sealed class CloudRun(HttpClient http, UpdateOptions options, Action<string>? say = null)
{
    public const string Latest = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST";
    public const string Named = "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION";

    private GoogleCredential? credential;

    private string Place => $"projects/{options.Project}/locations/{options.Region}";

    private async Task<string> TokenAsync(CancellationToken ct)
    {
        if (options.Token.Length > 0) return options.Token;
        credential ??= (await GoogleCredential.GetApplicationDefaultAsync(ct)).CreateScoped("https://www.googleapis.com/auth/cloud-platform");
        return await ((ITokenAccess)credential).GetAccessTokenForRequestAsync(null, ct);
    }

    /// <summary>
    /// Asks until there's an answer: nothing's lost by asking twice. What Google refuses (a setting that's wrong, something we aren't
    /// allowed) is said at once, as it says it.
    /// </summary>
    private async Task<JsonObject> AskAsync(HttpMethod method, string url, JsonNode? body, CancellationToken ct, int tries = 8)
    {
        for (var go = 1; ; go++)
        {
            string why;
            Exception? inner = null;
            try
            {
                using var ask = new HttpRequestMessage(method, url);
                ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await TokenAsync(ct));
                if (body is not null) ask.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromSeconds(20));
                using var answer = await http.SendAsync(ask, limit.Token);
                var said = await answer.Content.ReadAsStringAsync(limit.Token);
                if (answer.IsSuccessStatusCode) return (said.Length > 0 ? JsonNode.Parse(said) as JsonObject : null) ?? [];
                why = $"Google answered {(int)answer.StatusCode} to {method.Method} {Short(url)}: {Reason(said)}";
                if (answer.StatusCode is not (HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout or HttpStatusCode.Conflict) && (int)answer.StatusCode < 500)
                    throw new CloudException(why);
            }
            catch (Exception e) when (e is HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested))
            {
                why = $"Google didn't answer {method.Method} {Short(url)}";
                inner = e;
            }
            if (go >= tries) throw new CloudException(why, inner);
            var pause = Math.Min(15, Math.Pow(2, go - 1)) * (0.5 + Random.Shared.NextDouble() / 2);
            say?.Invoke($"{why}. Asking again in {pause.ToString("0.0", CultureInfo.InvariantCulture)} seconds.");
            await Task.Delay(TimeSpan.FromSeconds(pause), ct);
        }
    }

    private static string Short(string url) => new Uri(url).AbsolutePath;

    /// <summary>What it says is wrong, from its own answer ({ error: { message } }).</summary>
    private static string Reason(string said)
    {
        try
        {
            if (JsonNode.Parse(said)?["error"]?["message"] is { } m) return m.ToString();
        }
        catch (System.Text.Json.JsonException)
        {
            // not one of its own
        }
        return said.Length > 200 ? said[..200] : said;
    }

    /// <summary>Waits for something Google's begun, saying so to whoever's looking after it.</summary>
    private async Task WaitAsync(JsonObject operation, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var until = Environment.TickCount64 + seconds * 1000L;
        while (operation["done"]?.GetValue<bool>() != true)
        {
            if (Environment.TickCount64 > until) throw new CloudException($"Google hadn't finished after {seconds} seconds.");
            await Task.Delay(options.Pace.Poll, ct);
            if (meanwhile is not null) await meanwhile();
            operation = await AskAsync(HttpMethod.Get, $"{options.RunUrl}/{operation["name"]}", null, ct);
        }
        if (operation["error"] is JsonObject wrong) throw new CloudException(wrong["message"]?.ToString() ?? "Google couldn't do it, and didn't say why.");
    }

    // ---- services

    public Task<JsonObject> ServiceAsync(string name, CancellationToken ct) => AskAsync(HttpMethod.Get, $"{options.RunUrl}/{Place}/services/{name}", null, ct);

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
                await WaitAsync(await AskAsync(HttpMethod.Patch, $"{options.RunUrl}/{Place}/services/{name}?updateMask={Uri.EscapeDataString(mask)}", service, ct, tries: 1), seconds, meanwhile, ct);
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
            await Task.Delay(options.Pace.Poll, ct);
        }
    }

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
        var job = await AskAsync(HttpMethod.Get, $"{options.RunUrl}/{Place}/jobs/{name}", null, ct);
        var container = job["template"]?["template"]?["containers"]?[0] as JsonObject ?? throw new CloudException($"The job {name} isn't set up (infra/README.md).");
        if (container["image"]?.ToString() == image) return;
        container["image"] = image;
        await WaitAsync(await AskAsync(HttpMethod.Patch, $"{options.RunUrl}/{Place}/jobs/{name}", job, ct), 120, null, ct);
    }

    /// <summary>
    /// Runs a job as it's set up and waits for it: whether it did what it's for. It's asked for once: a job that may have been started isn't
    /// started again.
    /// </summary>
    public async Task<bool> RunJobAsync(string name, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var started = await AskAsync(HttpMethod.Post, $"{options.RunUrl}/{Place}/jobs/{name}:run", new JsonObject(), ct, tries: 1);
        var execution = started["metadata"]?["name"]?.ToString() ?? started["response"]?["name"]?.ToString() ?? throw new CloudException($"Google didn't say it had started the job {name}.");
        var until = Environment.TickCount64 + seconds * 1000L;
        while (true)
        {
            var e = await AskAsync(HttpMethod.Get, $"{options.RunUrl}/{execution}", null, ct);
            if (e["completionTime"] is not null) return (int)(e["succeededCount"] ?? 0) > 0 && (int)(e["failedCount"] ?? 0) == 0;
            if (Environment.TickCount64 > until) throw new CloudException($"The job {name} hadn't finished after {seconds} seconds.");
            await Task.Delay(options.Pace.Poll, ct);
            if (meanwhile is not null) await meanwhile();
        }
    }

    /// <summary>Starts a job and leaves it to it (the API's button for the updater).</summary>
    public Task StartJobAsync(string name, CancellationToken ct) => AskAsync(HttpMethod.Post, $"{options.RunUrl}/{Place}/jobs/{name}:run", new JsonObject(), ct, tries: 3);

    // ---- what Google counted

    /// <summary>
    /// How many requests reached a version and how many of those failed, as Cloud Run itself counted them: what a server can't say about
    /// itself when it's crashed. It's a few minutes behind.
    /// </summary>
    public async Task<Answers> CountedAsync(string service, string revision, DateTimeOffset from, DateTimeOffset to, CancellationToken ct)
    {
        var filter = $"metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"{service}\" AND resource.labels.revision_name=\"{revision}\"";
        var url = $"{options.MonitoringUrl}/projects/{options.Project}/timeSeries?filter={Uri.EscapeDataString(filter)}&interval.startTime={Time(from)}&interval.endTime={Time(to)}&aggregation.alignmentPeriod=60s&aggregation.perSeriesAligner=ALIGN_SUM";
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
