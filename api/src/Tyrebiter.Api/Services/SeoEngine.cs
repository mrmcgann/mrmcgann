using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Google.Apis.Auth.OAuth2;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Search engine settings: IndexNow's key (Seo__IndexNowKey, else made from the link secret, as the website makes it), and Google Search Console.</summary>
public sealed class SeoOptions
{
    public string IndexNowKey { get; set; } = "";

    /// <summary>The Search Console property ("sc-domain:tyrebiter.com.au" or "https://tyrebiter.com.au/"); empty leaves Search Console off.</summary>
    public string SearchConsoleSite { get; set; } = "";

    /// <summary>A service account's key (JSON, or base64 of it); empty uses the API's own (Cloud Run's) service account, which is added to the property as a user.</summary>
    public string GoogleServiceAccount { get; set; } = "";
}

/// <summary>Sends IndexNow's notice of changed pages: the HTTP status it answered (0 when it didn't).</summary>
public interface IIndexNow
{
    Task<int> SubmitAsync(JsonObject body, CancellationToken cancel = default);
}

public sealed class IndexNowClient(HttpClient http) : IIndexNow
{
    public async Task<int> SubmitAsync(JsonObject body, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(body);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await http.PostAsync(new Uri("https://api.indexnow.org/indexnow"), content, cts.Token);
            return (int)res.StatusCode;
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            return 0;
        }
    }
}

/// <summary>Google Search Console: what people searched to find us, and the sitemap.</summary>
public interface ISearchConsole
{
    bool Connected { get; }

    /// <summary>A page of search analytics rows ([date, query, page]), from startRow (25,000 a page).</summary>
    Task<JsonArray> QueryAsync(string startDate, string endDate, int startRow, CancellationToken cancel = default);

    Task SubmitSitemapAsync(string sitemapUrl, CancellationToken cancel = default);
}

public sealed class NoSearchConsole : ISearchConsole
{
    public bool Connected => false;

    public Task<JsonArray> QueryAsync(string startDate, string endDate, int startRow, CancellationToken cancel = default) => throw new InvalidOperationException("Search Console isn't connected.");

    public Task SubmitSitemapAsync(string sitemapUrl, CancellationToken cancel = default) => Task.CompletedTask;
}

/// <summary>Search Console's API, signed in as the API's own service account (or the key given), with the webmasters scope.</summary>
public sealed class GoogleSearchConsole(HttpClient http, string site, string serviceAccount) : ISearchConsole
{
    private const string Scope = "https://www.googleapis.com/auth/webmasters";
    private GoogleCredential? credential;

    public bool Connected => true;

    private async Task<string> TokenAsync(CancellationToken cancel)
    {
        if (credential is null)
        {
            GoogleCredential c;
            if (serviceAccount.Length > 0)
            {
                var json = serviceAccount.TrimStart().StartsWith('{') ? serviceAccount : Encoding.UTF8.GetString(Convert.FromBase64String(serviceAccount));
                c = CredentialFactory.FromJson<ServiceAccountCredential>(json).ToGoogleCredential();
            }
            else
            {
                c = await GoogleCredential.GetApplicationDefaultAsync(cancel);
            }
            credential = c.CreateScoped(Scope);
        }
        return await ((ITokenAccess)credential).GetAccessTokenForRequestAsync(null, cancel);
    }

    private string SitePath => $"https://searchconsole.googleapis.com/webmasters/v3/sites/{Js.EncodeUriComponent(site)}";

    public async Task<JsonArray> QueryAsync(string startDate, string endDate, int startRow, CancellationToken cancel = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(30));
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{SitePath}/searchAnalytics/query");
        req.Headers.Authorization = new("Bearer", await TokenAsync(cts.Token));
        req.Content = new StringContent(new JsonObject
        {
            ["startDate"] = startDate, ["endDate"] = endDate, ["dimensions"] = new JsonArray("date", "query", "page"), ["rowLimit"] = 25000, ["startRow"] = startRow, ["dataState"] = "all",
        }.ToJsonString(), Encoding.UTF8, "application/json");
        using var res = await http.SendAsync(req, cts.Token);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"Search Console returned {(int)res.StatusCode}.");
        return JsonNode.Parse(await res.Content.ReadAsStringAsync(cts.Token))?["rows"] as JsonArray ?? [];
    }

    public async Task SubmitSitemapAsync(string sitemapUrl, CancellationToken cancel = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(15));
        using var req = new HttpRequestMessage(HttpMethod.Put, $"{SitePath}/sitemaps/{Js.EncodeUriComponent(sitemapUrl)}");
        req.Headers.Authorization = new("Bearer", await TokenAsync(cts.Token));
        using var res = await http.SendAsync(req, cts.Token);
    }
}

/// <summary>
/// The search engine jobs (src/lib/seoEngine.ts), run by the clock: every 10 minutes IndexNow (Bing and the other
/// IndexNow engines) hears about listings that went live, changed or sold; every night the audit checks every live
/// listing for what helps it rank and fetches a sample of our pages the way a search engine does (Admin → SEO), and
/// Search Console's numbers (what people searched on Google to find us) are copied in, with the sitemap resubmitted on
/// Mondays. The checks are the website's own (SeoChecks.cs).
/// </summary>
public sealed class SeoEngine(Db db, IOptions<SiteOptions> site, IOptions<SeoOptions> options, IHostEnvironment env, SignedLinks links, ISiteFetch fetch,
    IIndexNow indexNow, ISearchConsole console)
{
    private const string AuditAgent = "TyrebiterSEOAudit/1.0 (+self-check)";

    private string SiteUrl => site.Value.SiteUrl.TrimEnd('/');

    /// <summary>Only the live site tells search engines anything (a test copy's addresses aren't real ones).</summary>
    public bool Live => env.IsProduction() && SiteUrl.StartsWith("https://", StringComparison.Ordinal) && !site.Value.TestMode;

    /// <summary>indexNowKey(): Seo__IndexNowKey, or the first 32 hex characters of SHA-256("&lt;link secret&gt;|indexnow"), the website's own.</summary>
    public string IndexNowKey() => options.Value.IndexNowKey.Length > 0 ? options.Value.IndexNowKey
        : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{links.SigningSecret("indexnow")}|indexnow"))).ToLowerInvariant()[..32];

    /// <summary>
    /// Where IndexNow's engines check the key: the site's own root, as the website names it (robots.txt keeps crawlers off
    /// /api/, and an engine that honours it couldn't fetch the API's copy). The website serves it there: the first
    /// website from its route, the new one's server from the API's /api/indexnow-key.txt.
    /// </summary>
    public string KeyLocation => $"{SiteUrl}/indexnow-key.txt";

    /// <summary>audit(): every live listing's checks and a sample of pages; issues not seen this run are closed.</summary>
    public async Task<(int Issues, int Crawled)> AuditAsync(DateTimeOffset now, bool crawl = true, TimeSpan? deadline = null, CancellationToken cancel = default)
    {
        var until = Stopwatch.GetTimestamp() + (long)((deadline ?? TimeSpan.FromSeconds(90)).TotalSeconds * Stopwatch.Frequency);
        JsonArray lots;
        try
        {
            lots = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
                "select coalesce(jsonb_agg(to_jsonb(x) order by x.ends_at, x.id), '[]')::text from seo_lot_audit(50000) x", ct: cancel) ?? "[]") as JsonArray ?? [];
        }
        catch (Npgsql.NpgsqlException e)
        {
            // never close open issues on a failed read
            throw new InvalidOperationException("Couldn't read the listings for the audit.", e);
        }
        var listings = lots.OfType<JsonObject>().ToList();
        // in the marketplace each fix says what the seller can do (staff never change a seller's listing)
        var market = await db.ScalarAsync(Caller.Service, "select platform_mode()::text", ct: cancel) == "true";
        var issues = listings.SelectMany((l) => SeoChecks.LotIssues(l, market)).ToList();

        var crawled = new List<string>();
        if (crawl)
        {
            var targets = new List<(string Path, bool Indexable, bool Structured)> { ("/", true, true), ("/auctions", true, false), ("/sell", true, false), ("/makes", true, false) };
            targets.AddRange(listings.Select((l) => Js.String(l["category"])).Distinct(StringComparer.Ordinal).Take(3).Select((c) => ($"/for-sale/{c}", true, true)));
            targets.AddRange(listings.Take(8).Select((l) => ($"/lot/{Js.String(l["id"])}", true, true)));
            for (var i = 0; i < targets.Count && Stopwatch.GetTimestamp() < until; i += 4)
            {
                var batch = targets.Skip(i).Take(4).ToList();
                var pages = await Task.WhenAll(batch.Select((t) => fetch.GetAsync(t.Path, AuditAgent, TimeSpan.FromSeconds(15), readHtml: true, cancel)));
                for (var k = 0; k < batch.Count; k++)
                {
                    crawled.Add(batch[k].Path);
                    issues.AddRange(SeoChecks.PageIssues(batch[k].Path, new PageFetch(pages[k].Status, pages[k].Ms, pages[k].Html, pages[k].Bytes), batch[k].Indexable, batch[k].Structured));
                }
            }
            foreach (var (path, kind) in new[] { ("/sitemap.xml", "sitemap"), ("/robots.txt", "robots") })
            {
                var r = await fetch.GetAsync(path, AuditAgent, TimeSpan.FromSeconds(15), readHtml: false, cancel);
                crawled.Add(path);
                if (r.Status != 200)
                    issues.Add(new($"{kind}_missing:{path}", $"{kind}_missing", path, null, "act", $"{path} returned {(r.Status != 0 ? r.Status.ToString(CultureInfo.InvariantCulture) : "no response")}.", "Search engines need it: check the deploy."));
            }
        }

        foreach (var chunk in issues.Chunk(500))
        {
            await db.ScalarAsync(Caller.Service, """
                insert into seo_issues (key, kind, target, lot_id, severity, message, fix, last_seen, resolved_at)
                select x.key, x.kind, x.target, x.lot_id, x.severity, x.message, x.fix, $2, null
                  from jsonb_to_recordset($1::jsonb) as x(key text, kind text, target text, lot_id bigint, severity text, message text, fix text)
                on conflict (key) do update set kind = excluded.kind, target = excluded.target, lot_id = excluded.lot_id, severity = excluded.severity,
                  message = excluded.message, fix = excluded.fix, last_seen = excluded.last_seen, resolved_at = null
                """, [Db.Json(Clean(new JsonArray([.. chunk.Select((x) => (JsonNode)x.ToJson())])).ToJsonString()), now], cancel);
        }
        // Anything not seen this run is fixed (listings: every live one was checked; pages: only those fetched).
        await db.ScalarAsync(Caller.Service, "update seo_issues set resolved_at = $1 where resolved_at is null and last_seen < $1 and kind like 'lot_%'", [now], cancel);
        if (crawled.Count > 0)
            await db.ScalarAsync(Caller.Service, "update seo_issues set resolved_at = $1 where resolved_at is null and last_seen < $1 and target = any($2)", [now, crawled.ToArray()], cancel);
        return (issues.Count, crawled.Count);
    }

    /// <summary>pingIndexNow(): listings whose page changed since the last ping, oldest first (1,000 at a time; the cursor moves to the last one sent).</summary>
    public async Task<JsonObject> PingIndexNowAsync(DateTimeOffset now, bool force = false, CancellationToken cancel = default)
    {
        var s = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select value::text from settings where key = 'seo'", ct: cancel) ?? "null") as JsonObject ?? [];
        if (s["indexnow"] is JsonValue on && on.GetValueKind() == System.Text.Json.JsonValueKind.False) return new() { ["sent"] = 0, ["reason"] = "IndexNow is switched off." };
        var since = Js.Truthy(s["indexnow_last"]) ? Js.String(s["indexnow_last"]) : now.AddDays(-1).ToString("o", CultureInfo.InvariantCulture);
        var rows = (JsonNode.Parse(await db.ScalarAsync(Caller.Service,
            "select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'changed_at', x.changed_at) order by x.changed_at, x.id), '[]')::text from seo_changed_lots($1::timestamptz, 1000) x",
            [since], cancel) ?? "[]") as JsonArray ?? []).OfType<JsonObject>().ToList();
        if (rows.Count == 0) return new() { ["sent"] = 0 };
        var cursor = Js.String(rows[^1]["changed_at"]);
        var urls = rows.Select((r) => $"{SiteUrl}/lot/{Js.String(r["id"])}").ToList();
        async Task Advance() => await db.ScalarAsync(Caller.Service,
            "update settings set value = coalesce(value, '{}'::jsonb) || jsonb_build_object('indexnow_last', $1::text) where key = 'seo'", [cursor], cancel);
        if (!Live && !force)
        {
            await Advance();
            return new() { ["sent"] = 0, ["reason"] = "Only sent from the live site.", ["urls"] = urls.Count };
        }
        var status = await indexNow.SubmitAsync(new JsonObject
        {
            ["host"] = new Uri(SiteUrl).Authority, ["key"] = IndexNowKey(), ["keyLocation"] = KeyLocation, ["urlList"] = new JsonArray([.. urls.Select((u) => (JsonNode)u)]),
        }, cancel);
        var ok = status is > 0 and < 300;
        if (ok) await Advance();
        return new() { ["sent"] = ok ? urls.Count : 0, ["status"] = status };
    }

    /// <summary>syncSearchConsole(): the last few days of Google searches that found us (queries, pages, clicks, views, position).</summary>
    public async Task<int> SyncSearchConsoleAsync(DateTimeOffset now, int days = 5, CancellationToken cancel = default)
    {
        if (!console.Connected) return 0;
        var end = now.UtcDateTime.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var start = now.UtcDateTime.AddDays(-(days + 1)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var total = 0;
        for (int page = 0, startRow = 0; page < 8; page++, startRow += 25000)
        {
            var got = await console.QueryAsync(start, end, startRow, cancel);
            var rows = SeoChecks.GscRows(got);
            foreach (var chunk in rows.Chunk(1000))
            {
                await db.ScalarAsync(Caller.Service, """
                    insert into seo_search_daily (day, query, page, clicks, impressions, position)
                    select x.day, x.query, x.page, x.clicks, x.impressions, x.position
                      from jsonb_to_recordset($1::jsonb) as x(day date, query text, page text, clicks int, impressions int, position numeric)
                    on conflict (day, query, page) do update set clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position
                    """, [Db.Json(Clean(new JsonArray([.. chunk.Select((r) => (JsonNode)r.ToJson())])).ToJsonString())], cancel);
            }
            total += rows.Count;
            // a full page means there may be more (merged rows make fewer, so count what Google sent)
            if (got.Count < 25000) break;
        }
        // resubmit the sitemap once a week (Mondays)
        if (now.UtcDateTime.DayOfWeek == DayOfWeek.Monday)
        {
            try
            {
                await console.SubmitSitemapAsync($"{SiteUrl}/sitemap.xml", cancel);
            }
            catch (Exception e) when (e is HttpRequestException or OperationCanceledException or InvalidOperationException)
            {
                // next Monday
            }
        }
        return total;
    }

    /// <summary>Every string made whole (half a character becomes U+FFFD), as JavaScript sends text on.</summary>
    internal static JsonNode Clean(JsonNode node) => node switch
    {
        JsonObject o => new JsonObject(o.Select((kv) => KeyValuePair.Create(kv.Key, kv.Value is null ? null : (JsonNode?)Clean(kv.Value)))),
        JsonArray a => new JsonArray([.. a.Select((x) => x is null ? null : Clean(x))]),
        JsonValue v when v.GetValueKind() == System.Text.Json.JsonValueKind.String => JsonValue.Create(Js.WellFormed(v.GetValue<string>())),
        _ => node.DeepClone(),
    };
}
