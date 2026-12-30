using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Search;

/// <summary>
/// The search engine's settings (Search:*), the way the reference site's Search team runs search: Elasticsearch or OpenSearch,
/// fed from the database (migration 69). No address (or the word "none") means no engine: search is the database's own.
/// </summary>
public sealed class SearchEngineOptions
{
    /// <summary>The engine's address, e.g. https://search.example.com:9200 (a user name and password in it are used to sign in).</summary>
    public string Url { get; set; } = "";
    /// <summary>An Elasticsearch API key (Elastic Cloud), sent as <c>ApiKey …</c>.</summary>
    public string ApiKey { get; set; } = "";
    /// <summary>A user name and password (OpenSearch, Aiven), sent as basic sign-in.</summary>
    public string Username { get; set; } = "";
    public string Password { get; set; } = "";
    /// <summary>The name searches read and the indexer writes: an alias for the index behind it (this name + "-v1").</summary>
    public string Index { get; set; } = "tyrebiter-lots";
    /// <summary>Copies of the index kept on other nodes (0 on a single-node engine, as in the tests).</summary>
    public int Replicas { get; set; } = 1;
    /// <summary>How long a search waits for the engine before the database answers instead.</summary>
    public int SearchTimeoutMs { get; set; } = 2500;

    public bool Enabled => Url.Trim().Length > 0 && !string.Equals(Url.Trim(), "none", StringComparison.OrdinalIgnoreCase);
}

/// <summary>The engine refused or failed: its status and the start of what it said.</summary>
public sealed class SearchEngineException(string message, HttpStatusCode? status = null) : Exception(message)
{
    public HttpStatusCode? Status { get; } = status;
}

/// <summary>The search engine: searches (the query and counts EngineQuery builds) and the index the indexer keeps.</summary>
public interface ISearchEngine
{
    bool Enabled { get; }
    /// <summary>A search: the engine's own answer (hits and aggregations).</summary>
    Task<JsonObject> SearchAsync(JsonObject body, CancellationToken ct = default);
    /// <summary>Several searches in one request (a member's saved searches, counted together): each one's answer, in order.</summary>
    Task<IReadOnlyList<JsonObject>> SearchManyAsync(IReadOnlyList<JsonObject> bodies, CancellationToken ct = default);
    /// <summary>Makes the index and its alias when they aren't there yet; true when it made them (everything then needs indexing).</summary>
    Task<bool> EnsureIndexAsync(CancellationToken ct = default);
    /// <summary>Writes listings to the index: a document to keep (or replace), or null to drop it.</summary>
    Task IndexAsync(IReadOnlyList<(long Id, string? Doc)> docs, CancellationToken ct = default);
    /// <summary>Makes what was written searchable now (the tests; the engine does it every second itself).</summary>
    Task RefreshAsync(CancellationToken ct = default);
}

/// <summary>No engine set up: nothing is sent anywhere, and search stays the database's.</summary>
public sealed class NoSearchEngine : ISearchEngine
{
    public bool Enabled => false;
    public Task<JsonObject> SearchAsync(JsonObject body, CancellationToken ct = default) => throw new SearchEngineException("No search engine is set up (Search:Url).");
    public Task<IReadOnlyList<JsonObject>> SearchManyAsync(IReadOnlyList<JsonObject> bodies, CancellationToken ct = default) => throw new SearchEngineException("No search engine is set up (Search:Url).");
    public Task<bool> EnsureIndexAsync(CancellationToken ct = default) => Task.FromResult(false);
    public Task IndexAsync(IReadOnlyList<(long Id, string? Doc)> docs, CancellationToken ct = default) => Task.CompletedTask;
    public Task RefreshAsync(CancellationToken ct = default) => Task.CompletedTask;
}

/// <summary>
/// Elasticsearch or OpenSearch over their shared REST API (the index, bulk writes and searches), so either can be the
/// engine: Elastic Cloud with an API key, or OpenSearch with a user name and password.
/// </summary>
public sealed class HttpSearchEngine : ISearchEngine
{
    private readonly HttpClient http;
    private readonly SearchEngineOptions options;
    private readonly Uri root;
    private readonly AuthenticationHeaderValue? auth;

    public HttpSearchEngine(HttpClient http, SearchEngineOptions options)
    {
        this.http = http;
        this.options = options;
        var url = new Uri(options.Url.Trim().TrimEnd('/') + "/", UriKind.Absolute);
        if (url.Scheme is not ("https" or "http")) throw new ArgumentException("Search:Url must be an http or https address.", nameof(options));
        var (user, password) = (options.Username, options.Password);
        if (url.UserInfo.Length > 0)
        {
            // https://user:password@host/ (as some hosts hand out the address): signed in with those, never sent in the address
            var parts = url.UserInfo.Split(':', 2);
            if (user.Length == 0) user = Uri.UnescapeDataString(parts[0]);
            if (password.Length == 0 && parts.Length > 1) password = Uri.UnescapeDataString(parts[1]);
            url = new UriBuilder(url) { UserName = "", Password = "" }.Uri;
        }
        root = url;
        auth = options.ApiKey.Length > 0 ? new AuthenticationHeaderValue("ApiKey", options.ApiKey)
            : user.Length > 0 ? new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{user}:{password}"))) : null;
    }

    public bool Enabled => true;

    private string Alias => options.Index;

    private HttpRequestMessage Request(HttpMethod method, string path, HttpContent? content = null)
    {
        var req = new HttpRequestMessage(method, new Uri(root, path)) { Content = content };
        req.Headers.Authorization = auth;
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        return req;
    }

    /// <summary>
    /// A search is worth nothing late (the database answers instead), so it's given a little less than whoever asked waits: one
    /// that's slow counts against the engine, and after a few it's left alone a while (Services/Outside.cs).
    /// </summary>
    private void Soon(HttpRequestMessage req) => req.Options.Set(Services.Outside.Within, Math.Max(150, options.SearchTimeoutMs - 100));

    private static StringContent Json(JsonNode body) => new(body.ToJsonString(), Encoding.UTF8, "application/json");

    private static async Task<JsonObject> ReadAsync(HttpResponseMessage res, string what, CancellationToken ct)
    {
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
            throw new SearchEngineException($"The search engine refused {what} ({(int)res.StatusCode}): {(text.Length > 300 ? text[..300] : text)}", res.StatusCode);
        return JsonNode.Parse(text.Length == 0 ? "{}" : text) as JsonObject ?? [];
    }

    public async Task<JsonObject> SearchAsync(JsonObject body, CancellationToken ct = default)
    {
        using var req = Request(HttpMethod.Post, $"{Uri.EscapeDataString(Alias)}/_search", Json(body));
        Soon(req);
        using var res = await http.SendAsync(req, ct);
        return await ReadAsync(res, "a search", ct);
    }

    public async Task<IReadOnlyList<JsonObject>> SearchManyAsync(IReadOnlyList<JsonObject> bodies, CancellationToken ct = default)
    {
        if (bodies.Count == 0) return [];
        // the multi-search format: a line saying which index (the address's own), then the search, a line each
        var lines = new StringBuilder();
        foreach (var body in bodies) lines.Append("{}\n").Append(body.ToJsonString()).Append('\n');
        using var req = Request(HttpMethod.Post, $"{Uri.EscapeDataString(Alias)}/_msearch", new StringContent(lines.ToString(), Encoding.UTF8, "application/x-ndjson"));
        Soon(req);
        using var res = await http.SendAsync(req, ct);
        var answers = (await ReadAsync(res, "several searches", ct))["responses"] as JsonArray ?? [];
        if (answers.Count != bodies.Count) throw new SearchEngineException($"The search engine answered {answers.Count} of {bodies.Count} searches.");
        // each has its own answer, or its own refusal
        return [.. answers.Select((a) => a is JsonObject one && one["error"] is null ? one
            : throw new SearchEngineException($"The search engine refused one of several searches ({a?["status"]}): {a?["error"]?.ToJsonString()}"))];
    }

    public async Task<bool> EnsureIndexAsync(CancellationToken ct = default)
    {
        using (var head = Request(HttpMethod.Head, Uri.EscapeDataString(Alias)))
        using (var res = await http.SendAsync(head, ct))
        {
            if (res.IsSuccessStatusCode) return await UpgradeAsync(ct);
            if (res.StatusCode != HttpStatusCode.NotFound) await ReadAsync(res, "the index check", ct);
        }
        var body = EngineQuery.IndexDefinition(options.Replicas);
        body["aliases"] = new JsonObject { [Alias] = new JsonObject() };
        using var put = Request(HttpMethod.Put, Uri.EscapeDataString(Alias + "-v1"), Json(body));
        using var made = await http.SendAsync(put, ct);
        if (made.StatusCode == HttpStatusCode.BadRequest && (await made.Content.ReadAsStringAsync(ct)).Contains("resource_already_exists_exception", StringComparison.Ordinal))
            return false; // another instance made it a moment ago
        await ReadAsync(made, "making the index", ct);
        return true;
    }

    /// <summary>
    /// An index made before a field was added (its mapping's _meta version older than EngineQuery.IndexVersion) is given the
    /// new fields: a mapping takes fields added, and nothing it has changes. True then, so the indexer sends every listing
    /// again and the new fields are searched; false when it's up to date.
    /// </summary>
    private async Task<bool> UpgradeAsync(CancellationToken ct)
    {
        using var get = Request(HttpMethod.Get, $"{Uri.EscapeDataString(Alias)}/_mapping");
        using var res = await http.SendAsync(get, ct);
        var mapping = await ReadAsync(res, "the index's fields", ct);
        var version = mapping.Select((kv) => kv.Value?["mappings"]?["_meta"]?["version"]).OfType<JsonValue>()
            .Select((v) => v.TryGetValue<int>(out var n) ? n : 0).DefaultIfEmpty(0).Max();
        if (version >= EngineQuery.IndexVersion) return false;
        var fields = EngineQuery.IndexDefinition(options.Replicas)["mappings"]!.AsObject();
        var body = new JsonObject { ["_meta"] = fields["_meta"]!.DeepClone(), ["properties"] = fields["properties"]!.DeepClone() };
        using var put = Request(HttpMethod.Put, $"{Uri.EscapeDataString(Alias)}/_mapping", Json(body));
        using var done = await http.SendAsync(put, ct);
        await ReadAsync(done, "the index's new fields", ct);
        return true;
    }

    public async Task IndexAsync(IReadOnlyList<(long Id, string? Doc)> docs, CancellationToken ct = default)
    {
        if (docs.Count == 0) return;
        var lines = new StringBuilder();
        foreach (var (id, doc) in docs)
        {
            var key = id.ToString(CultureInfo.InvariantCulture);
            if (doc is null)
            {
                lines.Append(new JsonObject { ["delete"] = new JsonObject { ["_index"] = Alias, ["_id"] = key } }.ToJsonString()).Append('\n');
            }
            else
            {
                lines.Append(new JsonObject { ["index"] = new JsonObject { ["_index"] = Alias, ["_id"] = key } }.ToJsonString()).Append('\n');
                // one document a line, as the bulk format needs (Postgres writes jsonb without line breaks)
                lines.Append(doc.Replace("\n", " ", StringComparison.Ordinal)).Append('\n');
            }
        }
        using var req = Request(HttpMethod.Post, "_bulk", new StringContent(lines.ToString(), Encoding.UTF8, "application/x-ndjson"));
        using var res = await http.SendAsync(req, ct);
        var answer = await ReadAsync(res, "the listings sent to it", ct);
        if (answer["errors"]?.GetValue<bool>() != true) return;
        foreach (var item in answer["items"]?.AsArray() ?? [])
        {
            if (item is not JsonObject one || one.Select((kv) => kv.Value).FirstOrDefault() is not JsonObject result) continue;
            var status = result["status"]?.GetValue<int>() ?? 0;
            // a listing to drop that the index never had is already dropped
            if (status >= 300 && !(one.ContainsKey("delete") && status == 404))
                throw new SearchEngineException($"The search engine refused listing {result["_id"]} ({status}): {result["error"]?.ToJsonString()}");
        }
    }

    public async Task RefreshAsync(CancellationToken ct = default)
    {
        using var req = Request(HttpMethod.Post, $"{Uri.EscapeDataString(Alias)}/_refresh");
        using var res = await http.SendAsync(req, ct);
        await ReadAsync(res, "a refresh", ct);
    }
}
