using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// A new version tried at its own address, where nobody's sent to it yet: what most people ask for, asked of it and of the version
/// before, and the answers held to each other. Pages already open, both apps and other businesses' software all go by what the version
/// before says, so anything it says that the new one doesn't is as bad as a page that won't open.
/// </summary>
public sealed partial class Tries(HttpClient http, UpdateOptions options, string secret)
{
    private const string Agent = "Tyrebiter-Update";

    /// <summary>What a version says about itself (the first seven of its commit).</summary>
    public async Task<string?> ReleaseAsync(string address, CancellationToken ct)
    {
        var (status, body, _) = await GetAsync(address, "/healthz/version", ct);
        return status == 200 ? body.Trim() : null;
    }

    private async Task<(int Status, string Body, double Ms)> GetAsync(string address, string path, CancellationToken ct, int seconds = 15)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(seconds));
        var from = Stopwatch.GetTimestamp();
        try
        {
            using var ask = new HttpRequestMessage(HttpMethod.Get, address + path);
            ask.Headers.TryAddWithoutValidation("User-Agent", Agent);
            if (secret.Length > 0) ask.Headers.TryAddWithoutValidation(EdgeGuard.Header, secret);
            // (the website draws only for its own hosts, so it's told which one the visitor asked for, as the edge tells it)
            if (Uri.TryCreate(options.SiteUrl, UriKind.Absolute, out var site))
            {
                ask.Headers.TryAddWithoutValidation("X-Forwarded-Host", site.Authority);
                ask.Headers.TryAddWithoutValidation("X-Forwarded-Proto", site.Scheme);
            }
            using var answer = await http.SendAsync(ask, limit.Token);
            var body = await answer.Content.ReadAsStringAsync(limit.Token);
            return ((int)answer.StatusCode, body, Stopwatch.GetElapsedTime(from).TotalMilliseconds);
        }
        catch (Exception e) when (e is HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return (0, "", Stopwatch.GetElapsedTime(from).TotalMilliseconds);
        }
    }

    private static string Said(int status) => status == 0 ? "no answer" : $"{status.ToString(CultureInfo.InvariantCulture)}{(Enum.IsDefined((HttpStatusCode)status) ? "" : " (whatever that is)")}";

    // ---- the API

    private static readonly string[] Questions =
    [
        "/api/app/config", "/api/home", "/api/lots/search", "/api/lots/search?cat=cars&sort=price", "/api/lots/search?q=toyota%20under%2020k", "/api/lots/facets?cat=cars",
        "/api/lots/search/suggest?text=toyota", "/api/stores", "/api/dealers", "/api/places?q=4350", "/api/legal/terms", "/api/legal/help", "/api/partners", "/api/status", "/api/sitemap", "/api/v1/catalogue",
        "/api/me",
    ];

    /// <summary>What's wrong with the API's answers, in words: none when they're all as they should be.</summary>
    public async Task<List<string>> ApiAsync(string next, string? before, CancellationToken ct)
    {
        var wrong = new List<string>();
        var paths = new List<string>(Questions);
        // and a few listings, whichever are for sale now
        var (status, page, _) = await GetAsync(next, "/api/lots/search", ct);
        if (status == 200 && Read(page)?["lots"] is JsonArray lots)
            foreach (var id in lots.Take(3).Select((l) => l?["id"]?.ToString()).Where((x) => x is not null)) paths.AddRange([$"/api/lots/{id}", $"/api/lots/{id}/live"]);
        foreach (var path in paths)
        {
            var is_ = await GetAsync(next, path, ct);
            var was = before is null ? (Status: is_.Status, Body: "", Ms: 0.0) : await GetAsync(before, path, ct);
            if (is_.Status != was.Status || (before is null && is_.Status is not (200 or 401)))
            {
                // (one that's just changed for everyone, a listing that's sold say, is asked for again)
                is_ = await GetAsync(next, path, ct);
                if (before is not null) was = await GetAsync(before, path, ct);
            }
            if (before is null ? is_.Status is 0 or >= 500 : is_.Status != was.Status) wrong.Add($"{path}: {Said(is_.Status)}{(before is null ? "" : $", where the version before says {Said(was.Status)}")}");
            else if (before is not null && Gone(Read(was.Body), Read(is_.Body)) is { Count: > 0 } gone)
            {
                if (await StillGoneAsync(gone, next, before, path, ct) is { Count: > 0 } still)
                    wrong.Add($"{path}: it doesn't say {string.Join(", ", still.Take(4))} any more, which pages and apps in people's hands still go by");
            }
            else if (before is not null && is_.Ms > 1_000 && is_.Ms > 4 * was.Ms + 500)
            {
                // once might be anything
                var again = Math.Min((await GetAsync(next, path, ct)).Ms, (await GetAsync(next, path, ct)).Ms);
                if (again > 1_000 && again > 4 * was.Ms + 500) wrong.Add($"{path}: it takes {Verdict.Ms(again)}, and the version before {Verdict.Ms(was.Ms)}");
            }
            if (wrong.Count >= 5) break;
        }
        return wrong;
    }

    /// <summary>
    /// What's gone however often both are asked. What's for sale changes between one question and the next, and each of the two keeps its
    /// answers a little while, so something that's missing once may only be a listing that's changed.
    /// </summary>
    private async Task<List<string>> StillGoneAsync(List<string> gone, string next, string before, string path, CancellationToken ct)
    {
        foreach (var wait in (int[])[2, 5, 10, 20])
        {
            await Task.Delay(options.Pace.Poll * wait, ct);
            var (was, now) = (await GetAsync(before, path, ct), await GetAsync(next, path, ct));
            gone = [.. gone.Intersect(Gone(Read(was.Body), Read(now.Body)))];
            if (gone.Count == 0) break;
        }
        return gone;
    }

    private static JsonNode? Read(string body)
    {
        try { return JsonNode.Parse(body); }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// What one answer says that the other doesn't, by its name: "lots[].price". Only the names: what they say changes by the minute. Things in
    /// a list that go by a number are held to themselves, when they're in both; the rest of a list is looked at together, as any one of them
    /// can leave something out.
    /// </summary>
    public static List<string> Gone(JsonNode? was, JsonNode? now)
    {
        var gone = new List<string>();
        Compare(was, now, "", gone, 0);
        return gone;
    }

    private static void Compare(JsonNode? was, JsonNode? now, string at, List<string> gone, int deep, bool listed = false)
    {
        // (nothing now is as good as it saying nothing: a listing without a store, say)
        if (was is null || now is null || deep > 8) return;
        if (was is JsonObject a)
        {
            if (now is not JsonObject b)
            {
                gone.Add($"{(at.Length > 0 ? at : "it")} as it was");
                return;
            }
            foreach (var (name, value) in a)
            {
                // (an answer kept by names that are data, a listing's number or a make, isn't a shape)
                if (!Word().IsMatch(name)) continue;
                var here = at.Length > 0 ? $"{at}.{name}" : name;
                if (!b.ContainsKey(name))
                {
                    if ((listed || !Counted(a)) && !gone.Contains(here)) gone.Add(here);
                }
                else Compare(value, b[name], here, gone, deep + 1);
            }
        }
        else if (was is JsonArray x)
        {
            if (now is not JsonArray y)
            {
                gone.Add($"{(at.Length > 0 ? at : "it")} as a list");
                return;
            }
            if (x.Count == 0 || y.Count == 0) return;
            if (Numbered(x) is not { } before || Numbered(y) is not { } after) Compare(Together(x), Together(y), $"{at}[]", gone, deep + 1, listed: true);
            else if (before.Keys.Where(after.ContainsKey).ToList() is { Count: > 0 } both)
                foreach (var id in both) Compare(before[id], after[id], $"{at}[]", gone, deep + 1, listed: true);
            // (none of the same things: one listing has a store, or a subtitle, and the next hasn't, so only what every one of a few said counts)
            else if (x.Count >= Few) Compare(Every(x), Together(y), $"{at}[]", gone, deep + 1, listed: true);
        }
        else if (was.GetValueKind() != now.GetValueKind() && !(was.GetValueKind() is JsonValueKind.True or JsonValueKind.False && now.GetValueKind() is JsonValueKind.True or JsonValueKind.False))
            gone.Add($"{at} as {Kind(was)}");
    }

    private static string Kind(JsonNode x) => x.GetValueKind() switch { JsonValueKind.Number => "a number", JsonValueKind.String => "words", JsonValueKind.True or JsonValueKind.False => "yes or no", _ => "it was" };

    /// <summary>How many of each there are (cars 12, boats 3): what's in it is data, so one that's gone isn't something taken away.</summary>
    private static bool Counted(JsonObject x) => x.Count > 0 && x.All((p) => p.Value?.GetValueKind() == JsonValueKind.Number);

    /// <summary>How many it takes to say what every one of them has.</summary>
    private const int Few = 5;

    /// <summary>A list's things by the number each goes by: null when they don't go by one (or two go by the same).</summary>
    private static Dictionary<string, JsonNode>? Numbered(JsonArray all)
    {
        var by = new Dictionary<string, JsonNode>(StringComparer.Ordinal);
        foreach (var x in all)
            if (x is not JsonObject o || o["id"] is not JsonValue id || !by.TryAdd(id.ToJsonString(), o)) return null;
        return by;
    }

    /// <summary>What every one of them says.</summary>
    private static JsonObject Every(JsonArray all)
    {
        var things = all.OfType<JsonObject>().ToList();
        var one = new JsonObject();
        foreach (var (name, value) in things[0])
            if (value is not null && things.All((x) => x[name] is not null)) one[name] = value.DeepClone();
        return one;
    }

    /// <summary>Everything any of the first of them says.</summary>
    private static JsonNode? Together(JsonArray all)
    {
        if (all.FirstOrDefault((x) => x is not null) is not JsonObject) return all.FirstOrDefault((x) => x is not null)?.DeepClone();
        var one = new JsonObject();
        foreach (var x in all.Take(12).OfType<JsonObject>())
            foreach (var (name, value) in x)
                if (value is not null && one[name] is null) one[name] = value.DeepClone();
        return one;
    }

    [GeneratedRegex("^[a-z][A-Za-z_]*$")]
    private static partial Regex Word();

    // ---- live prices

    public async Task<List<string>> LiveAsync(string next, string api, CancellationToken ct)
    {
        var (status, page, _) = await GetAsync(api, "/api/lots/search", ct);
        if (status != 200 || Read(page)?["lots"] is not JsonArray { Count: > 0 } lots) return [];
        // one that's changed since it was listed, asked about as if we had the copy before: there's something to say at once. When none
        // has, it's kept waiting as anyone would be, and told there's nothing after twenty seconds.
        var changed = lots.FirstOrDefault((l) => l?["rev"]?.GetValueKind() == JsonValueKind.Number && (long)l["rev"]! > 0);
        var (id, rev) = ((changed ?? lots[0])!["id"]!.ToString(), changed is null ? 0 : (long)changed["rev"]!);
        var live = await GetAsync(next, $"/api/live?l={id}.{Math.Max(0, rev - 1).ToString(CultureInfo.InvariantCulture)}", ct, 30);
        return live.Status == 200 && Read(live.Body)?["lots"] is JsonArray told && (changed is null || told.Count == 1) ? [] : [$"/api/live: {Said(live.Status)} about a listing that's for sale{(live.Status == 200 ? ", without its price" : "")}"];
    }

    // ---- the website

    private static readonly string[] Pages = ["/", "/auctions", "/auctions?cat=cars", "/sell", "/stores", "/dealers", "/help", "/terms", "/signin", "/value-my-car", "/status"];

    [GeneratedRegex("""(?:src|href)="/?((?:main|chunk|styles|polyfills)-[A-Za-z0-9_-]+\.(?:js|css))"?""")]
    private static partial Regex Files();

    /// <summary>What's wrong with the website's pages: each has to be drawn whole, by this version, and the files it names have to be where a browser will look for them.</summary>
    public async Task<List<string>> WebsiteAsync(string next, string release, string api, CancellationToken ct)
    {
        var wrong = new List<string>();
        var files = new HashSet<string>(StringComparer.Ordinal);
        var paths = new List<string>(Pages);
        var (found, page, _) = await GetAsync(api, "/api/lots/search", ct);
        if (found == 200 && Read(page)?["lots"] is JsonArray lots)
            foreach (var id in lots.Take(3).Select((l) => l?["id"]?.ToString()).Where((x) => x is not null)) paths.Add($"/lot/{id}");
        foreach (var path in paths)
        {
            var (status, html, ms) = await GetAsync(next, path, ct, 25);
            if (status != 200) (status, html, ms) = await GetAsync(next, path, ct, 25);
            if (status != 200) wrong.Add($"{path}: {Said(status)}");
            else if (!html.Contains("</html>", StringComparison.Ordinal) || !html.Contains("<main", StringComparison.Ordinal)) wrong.Add($"{path}: it isn't a whole page");
            else if (!html.Contains($"data-release=\"{release}\"", StringComparison.Ordinal)) wrong.Add($"{path}: it wasn't drawn by this version");
            else if (ms > 8_000) wrong.Add($"{path}: it takes {Verdict.Ms(ms)}");
            foreach (Match m in Files().Matches(html)) files.Add(m.Groups[1].Value);
            if (wrong.Count >= 5) return wrong;
        }
        if (files.Count == 0) wrong.Add("no page names the files it needs");
        foreach (var file in options.SiteUrl.Length > 0 ? files.Take(40) : [])
        {
            var (status, body, _) = await GetAsync(options.SiteUrl.TrimEnd('/'), "/" + file, ct);
            if (status == 200 && body.Length > 0 && !body.StartsWith("<!", StringComparison.Ordinal)) continue;
            wrong.Add($"/{file}: {Said(status)} at the site's own address, where browsers will look for it");
            if (wrong.Count >= 5) break;
        }
        return wrong;
    }

    /// <summary>A quick look that it's still answering, while people are on it.</summary>
    public async Task<string?> StillAsync(string service, string address, CancellationToken ct)
    {
        var path = service switch { "web" => "/auctions", "live" => "/healthz", _ => "/api/home" };
        var (status, _, _) = await GetAsync(address, path, ct);
        return status == 200 ? null : $"{path}: {Said(status)}";
    }
}
