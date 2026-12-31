using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Google Cloud as the updater sees it, kept in memory: the three services with their versions and who's sent to which, the two jobs, and
/// what's been counted; and each version answering at its own address. (tests/updates has one that runs the real servers.)
/// </summary>
internal sealed class FakeCloud : HttpMessageHandler
{
    public const string Run = "https://run.test/v2", Monitoring = "https://monitoring.test/v3", Site = "https://site.test";
    private const string Place = "projects/p/locations/l";

    public Dictionary<string, JsonObject> Services { get; } = [];
    public Dictionary<string, string> Jobs { get; } = new() { ["database"] = "reg/api@old", ["update"] = "reg/api@old" };

    /// <summary>What's been done to them, in order: "api new 5" (five in a hundred sent to its new version), "job database reg/api@…".</summary>
    public List<string> Did { get; } = [];

    /// <summary>Told each time people are sent somewhere: the service, and how many in a hundred are on its new version.</summary>
    public Func<string, int, Task>? Sent { get; set; }

    public bool DatabaseFails { get; set; }
    public HashSet<string> WontStart { get; } = [];

    /// <summary>A version's own answer to something, in place of the usual one: (its image, the path).</summary>
    public Func<string, string, (HttpStatusCode, string)?>? Says { get; set; }

    /// <summary>How many times in a row Google doesn't answer from now on.</summary>
    public int Silent { get; set; }

    /// <summary>What Google counted: (service, version) to asked and failed.</summary>
    public Dictionary<(string, string), (long Asked, long Failed)> Counted { get; } = [];

    private readonly Dictionary<string, (JsonObject Finished, int Asked)> operations = [];
    private readonly Dictionary<string, string> images = [];
    private readonly Dictionary<string, int> made = [];
    private int n;

    public FakeCloud(string old = "old", string registry = "reg")
    {
        foreach (var name in (string[])["api", "live", "web"])
        {
            var image = $"{registry}/{(name == "web" ? "web" : "api")}@{old}";
            images[$"{name}-1"] = image;
            Services[name] = new JsonObject
            {
                ["name"] = $"{Place}/services/{name}", ["uri"] = $"https://{name}.run.test", ["etag"] = "1",
                ["template"] = new JsonObject { ["containers"] = new JsonArray(new JsonObject { ["image"] = image }) },
                ["latestReadyRevision"] = $"{Place}/services/{name}/revisions/{name}-1", ["latestCreatedRevision"] = $"{Place}/services/{name}/revisions/{name}-1",
                ["traffic"] = new JsonArray(new JsonObject { ["type"] = CloudRun.Latest, ["percent"] = 100 }),
            };
            Statuses(name);
        }
    }

    public string Image(string service) => Services[service]["template"]!["containers"]![0]!["image"]!.ToString();

    /// <summary>How many in a hundred are on each version of it.</summary>
    public string On(string service) =>
        string.Join(", ", ((JsonArray)Services[service]["trafficStatuses"]!).Where((t) => (int)t!["percent"]! > 0).Select((t) => $"{t!["revision"]} {t["percent"]}{(t["tag"] is { } g ? $" ({g})" : "")}"));

    private void Statuses(string name)
    {
        var s = Services[name];
        s["trafficStatuses"] = new JsonArray([.. ((JsonArray)s["traffic"]!).Select((t) =>
        {
            var o = new JsonObject { ["percent"] = (int)(t!["percent"] ?? 0), ["revision"] = t["type"]!.ToString() == CloudRun.Latest ? CloudRun.Last(s["latestReadyRevision"]) : t["revision"]!.ToString() };
            if (t["tag"] is { } tag)
            {
                o["tag"] = tag.ToString();
                o["uri"] = $"https://{tag}---{name}.run.test";
            }
            return o;
        })]);
    }

    private static HttpResponseMessage Json(JsonNode? body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body?.ToJsonString() ?? "null", Encoding.UTF8, "application/json") };

    private static HttpResponseMessage Error(HttpStatusCode status, string message) => Json(new JsonObject { ["error"] = new JsonObject { ["code"] = (int)status, ["message"] = message } }, status);

    /// <summary>Something that takes Google a moment: done the second time it's asked about.</summary>
    private HttpResponseMessage Begin(JsonObject? wrong = null)
    {
        var name = $"{Place}/operations/op-{++n}";
        operations[name] = (wrong is null ? new JsonObject { ["name"] = name, ["done"] = true } : new JsonObject { ["name"] = name, ["done"] = true, ["error"] = wrong }, 0);
        return Json(new JsonObject { ["name"] = name, ["done"] = false });
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        await Task.Yield();
        var (host, path) = (request.RequestUri!.Host, request.RequestUri.AbsolutePath);
        if (host is "run.test" or "monitoring.test" && Silent > 0)
        {
            Silent--;
            throw new HttpRequestException("connection refused");
        }
        var body = request.Content is null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(cancellationToken)) as JsonObject;
        return host switch
        {
            "run.test" => await RunAsync(request, path["/v2/".Length..], body),
            "monitoring.test" => Count(Uri.UnescapeDataString(request.RequestUri.Query)),
            "site.test" => path.Contains("missing", StringComparison.Ordinal) ? new HttpResponseMessage(HttpStatusCode.NotFound) : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("export{}") },
            _ => Answer(host, request.RequestUri.PathAndQuery),
        };
    }

    private async Task<HttpResponseMessage> RunAsync(HttpRequestMessage request, string path, JsonObject? body)
    {
        if (request.Headers.Authorization?.Parameter != "a-pass") return Error(HttpStatusCode.Unauthorized, "Who's asking?");
        var last = path[(path.LastIndexOf('/') + 1)..];
        if (path.Contains("/operations/", StringComparison.Ordinal))
        {
            var (finished, asked) = operations[path];
            operations[path] = (finished, asked + 1);
            return Json(asked == 0 ? new JsonObject { ["name"] = path, ["done"] = false } : finished.DeepClone());
        }
        if (path.Contains("/executions/", StringComparison.Ordinal))
        {
            var fails = path.Contains("/jobs/database/", StringComparison.Ordinal) && DatabaseFails;
            return Json(new JsonObject { ["name"] = path, ["completionTime"] = "2027-01-01T00:00:00Z", ["succeededCount"] = fails ? 0 : 1, ["failedCount"] = fails ? 1 : 0 });
        }
        if (path.Contains("/jobs/", StringComparison.Ordinal))
        {
            if (last.EndsWith(":run", StringComparison.Ordinal))
            {
                var job = last[..^4];
                Did.Add($"job {job} {Jobs[job]}");
                return Json(new JsonObject { ["name"] = $"{Place}/operations/run-{++n}", ["metadata"] = new JsonObject { ["name"] = $"{Place}/jobs/{job}/executions/{job}-{n}" } });
            }
            if (request.Method == HttpMethod.Patch)
            {
                Jobs[last] = body!["template"]!["template"]!["containers"]![0]!["image"]!.ToString();
                return Begin();
            }
            return Json(new JsonObject { ["name"] = path, ["template"] = new JsonObject { ["template"] = new JsonObject { ["containers"] = new JsonArray(new JsonObject { ["image"] = Jobs[last] }) } } });
        }
        if (path.Contains("/revisions/", StringComparison.Ordinal))
            return images.TryGetValue(last, out var its) ? Json(new JsonObject { ["name"] = path, ["containers"] = new JsonArray(new JsonObject { ["image"] = its }) }) : Error(HttpStatusCode.NotFound, $"There's no {last}");
        var s = Services[last];
        if (request.Method == HttpMethod.Get) return Json(s.DeepClone());
        if (body!["etag"]?.ToString() != s["etag"]!.ToString()) return Error(HttpStatusCode.Conflict, "Somebody else has changed it");
        s["etag"] = $"{int.Parse(s["etag"]!.ToString(), System.Globalization.CultureInfo.InvariantCulture) + 1}";
        var mask = Uri.UnescapeDataString(request.RequestUri!.Query).Split('=')[1].Split(',');
        if (mask.Contains("template") && body["template"]!.ToJsonString() != s["template"]!.ToJsonString())
        {
            s["template"] = body["template"]!.DeepClone();
            made[last] = made.GetValueOrDefault(last, 1) + 1;
            images[$"{last}-{made[last]}"] = Image(last);
            s["latestCreatedRevision"] = $"{Place}/services/{last}/revisions/{last}-{made[last]}";
            Did.Add($"{last} up {Image(last)}");
            if (WontStart.Contains(Image(last))) return Begin(new JsonObject { ["code"] = 9, ["message"] = "The container didn't start and listen on its port in time." });
            s["latestReadyRevision"] = s["latestCreatedRevision"]!.ToString();
        }
        if (mask.Contains("scaling.minInstanceCount")) s["scaling"] = body["scaling"]?.DeepClone();
        if (mask.Contains("annotations")) s["annotations"] = body["annotations"]?.DeepClone();
        if (mask.Contains("traffic"))
        {
            s["traffic"] = body["traffic"]!.DeepClone();
            var total = ((JsonArray)s["traffic"]!).Sum((t) => (int)(t!["percent"] ?? 0));
            if (total != 100) return Error(HttpStatusCode.BadRequest, $"Traffic adds up to {total}");
            Statuses(last);
            var next = ((JsonArray)s["trafficStatuses"]!).Where((t) => t!["revision"]!.ToString() == CloudRun.Last(s["latestCreatedRevision"])).Sum((t) => (int)t!["percent"]!);
            Did.Add($"{last} new {next}");
            if (Sent is not null) await Sent(last, next);
        }
        return Begin();
    }

    private HttpResponseMessage Count(string query)
    {
        var (service, version) = (Between(query, "service_name=\"", "\""), Between(query, "revision_name=\"", "\""));
        var (asked, failed) = Counted.GetValueOrDefault((service, version));
        static JsonObject Series(string c, long count) => new() { ["metric"] = new JsonObject { ["labels"] = new JsonObject { ["response_code_class"] = c } }, ["points"] = new JsonArray(new JsonObject { ["value"] = new JsonObject { ["int64Value"] = count.ToString(System.Globalization.CultureInfo.InvariantCulture) } }) };
        return Json(new JsonObject { ["timeSeries"] = new JsonArray(Series("2xx", asked - failed), Series("5xx", failed)) });
    }

    private static string Between(string s, string a, string b)
    {
        var from = s.IndexOf(a, StringComparison.Ordinal) + a.Length;
        return s[from..s.IndexOf(b, from, StringComparison.Ordinal)];
    }

    /// <summary>A version answering at its own address, or whichever most people are on.</summary>
    private HttpResponseMessage Answer(string host, string path)
    {
        var (tag, service) = host.Split("---") is [var t, var rest] ? (t, rest[..^".run.test".Length]) : (null, host[..^".run.test".Length]);
        var on = ((JsonArray)Services[service]["trafficStatuses"]!).OrderByDescending((x) => (int)x!["percent"]!).FirstOrDefault((x) => tag is null || x!["tag"]?.ToString() == tag);
        if (on is null) return new HttpResponseMessage(HttpStatusCode.NotFound);
        var image = images[on["revision"]!.ToString()];
        var release = image[(image.IndexOf('@', StringComparison.Ordinal) + 1)..];
        if (path == "/healthz/version") return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(release) };
        var (status, text) = Says?.Invoke(image, path) ?? (HttpStatusCode.OK, service == "web"
            ? $"<!doctype html><html data-release=\"{release}\"><head><link rel=\"stylesheet\" href=\"styles-ABCD1234.css\"></head><body><main></main><script src=\"main-ABCD1234.js\"></script></body></html>"
            : path.StartsWith("/api/lots/search", StringComparison.Ordinal) && !path.Contains("suggest", StringComparison.Ordinal) ? """{"total":2,"lots":[{"id":7,"title":"A ute","price":5},{"id":8,"title":"A boat","price":9,"store":{"name":"x"}}]}"""
            : path.StartsWith("/api/live", StringComparison.Ordinal) ? """{"lots":[{"id":7}]}""" : """{"ok":true}""");
        return new HttpResponseMessage(status) { Content = new StringContent(text) };
    }
}
