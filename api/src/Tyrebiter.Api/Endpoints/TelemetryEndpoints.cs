using System.Collections.Concurrent;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>A count per key for a window, kept on this server (as the website's in-memory maps): over max is limited.</summary>
internal sealed class HitCounter(int max, TimeSpan window)
{
    private readonly ConcurrentDictionary<string, (int N, long Reset)> hits = new();

    public bool Limited(string key)
    {
        var now = Environment.TickCount64;
        if (!hits.TryGetValue(key, out var h) || h.Reset < now)
        {
            hits[key] = (1, now + (long)window.TotalMilliseconds);
            if (hits.Count > 50_000) hits.Clear();
            return false;
        }
        hits[key] = (h.N + 1, h.Reset);
        return h.N + 1 > max;
    }
}

/// <summary>
/// The site's own counters (src/app/api/t, errors, health and ads/seen): visits for Insights (no cookies and no
/// addresses kept: a visitor is an anonymous code for the day), error reports from browsers and the app for Site health,
/// a yes or no for outside uptime monitors, and banner views (totals only). Only from our own pages or the app.
/// </summary>
public static class TelemetryEndpoints
{
    private static readonly HashSet<string> Kinds = ["view", "search", "click", "identify"];
    private static readonly string[] Spots = LoadSpots();
    private static readonly string[] VideoEvents = LoadVideoEvents();
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");
    private static readonly HitCounter TrafficHits = new(120, TimeSpan.FromMinutes(1));
    private static readonly HitCounter ErrorHits = new(20, TimeSpan.FromMinutes(1));
    private static readonly HitCounter BannerViews = new(30, TimeSpan.FromHours(1));
    private static readonly HitCounter VideoPlays = new(30, TimeSpan.FromHours(1));
    private static HealthAnswer? lastHealth;

    private sealed record HealthAnswer(long At, int Status, string Body);

    /// <summary>For the tests: forget the kept health answer.</summary>
    internal static void ForgetHealth() => Volatile.Write(ref lastHealth, null);

    private static string[] LoadSpots()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["ads"]!["spots"]!.AsArray().Select((x) => (string)x!).ToArray();
    }

    private static string[] LoadVideoEvents()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["ads"]!["videoEvents"]!.AsArray().Select((x) => (string)x!).ToArray();
    }

    public static void MapTelemetryEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/t", Track);
        app.MapPost("/api/errors", Errors);
        app.MapGet("/api/health", Health);
        app.MapPost("/api/ads/seen", BannerSeen);
    }

    /// <summary>
    /// await req.text().catch(() =&gt; ""): the body as UTF-8 text (a leading byte order mark dropped, bad bytes replaced, as
    /// a browser decodes), "" when it can't be read. Only up to limit + 2 characters are read, so a body over the limit is
    /// refused as too big without reading the rest of it.
    /// </summary>
    private static async Task<string> TextAsync(HttpContext ctx, int limit)
    {
        try
        {
            using var reader = new StreamReader(ctx.Request.Body, new UTF8Encoding(false), detectEncodingFromByteOrderMarks: false);
            var buffer = new char[limit + 2];
            var n = 0;
            while (n < buffer.Length)
            {
                var read = await reader.ReadAsync(buffer.AsMemory(n), ctx.RequestAborted);
                if (read == 0) break;
                n += read;
            }
            var start = n > 0 && buffer[0] == (char)0xFEFF ? 1 : 0;
            return new string(buffer, start, n - start);
        }
        catch (Exception e) when (e is IOException or BadHttpRequestException or OperationCanceledException)
        {
            return "";
        }
    }

    /// <summary>From one of our own pages (the Origin header), or anywhere when the site's own address isn't known.</summary>
    private static bool OwnOrigin(HttpContext ctx, string siteUrl)
    {
        var own = Traffic.HostOf(siteUrl);
        var origin = ctx.Request.Headers.Origin.ToString();
        if (origin.Length == 0) return false;
        var host = Traffic.HostOf(origin);
        return string.IsNullOrEmpty(own) || host == own || (host?.EndsWith($".{own}", StringComparison.Ordinal) ?? false);
    }

    /// <summary>
    /// Where the visitor is, from Fastly's headers (infra/fastly.tf), with its "can't place it" values (** for the country;
    /// ***, NO REGION or ? for the state) read as not known, as the website reads a header its host leaves out.
    /// </summary>
    private static string? Geo(HttpContext ctx, string header)
    {
        var v = ctx.Request.Headers[header].FirstOrDefault();
        return string.IsNullOrEmpty(v) || v.Contains('*', StringComparison.Ordinal) || v is "NO REGION" or "?" ? null : v;
    }

    /// <summary>The app's own HTTP client saying it's the app ("ios" or "android"), or null.</summary>
    private static string? AppOf(JsonObject b, string ua) =>
        b["app"] is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() is "ios" or "android" && Traffic.IsAppAgent(ua) ? v.GetValue<string>() : null;

    /// <summary>
    /// POST { k: view | search | click | identify, p, r, u: { s, m, c }, q, n, m, app }: one visit's step, for Insights.
    /// "identify" records where a new member first came from (once, for accounts under two weeks old).
    /// </summary>
    internal static async Task<IResult> Track(HttpContext ctx, Db db, SignedLinks links, IOptions<SiteOptions> site)
    {
        var ua = ctx.Request.Headers.UserAgent.ToString();
        var raw = await TextAsync(ctx, 4000);
        if (raw.Length > 4000) return Results.StatusCode(413);
        if (!Body.TryParse(raw.Length == 0 ? "{}" : raw, out var node)) return Results.StatusCode(400);
        var b = node as JsonObject ?? [];
        var app = AppOf(b, ua);
        if (app is null && Traffic.IsBot(ua)) return Results.NoContent();
        var kind = Js.Truthy(b["k"]) ? Js.String(b["k"]) : "";
        if (!Kinds.Contains(kind)) return Results.StatusCode(400);
        var ownHost = Traffic.HostOf(site.Value.SiteUrl);
        if (app is null && !OwnOrigin(ctx, site.Value.SiteUrl)) return Results.StatusCode(403);
        var ip = Limits.ClientIp(ctx);
        if (TrafficHits.Limited(Traffic.IpKey(ip))) return Results.StatusCode(429);
        var u = b["u"] as JsonObject;
        var src = Traffic.ClassifySource(Js.Truthy(b["r"]) ? Js.String(b["r"]) : null, u?["s"], u?["m"], u?["c"], ownHost, app is not null);
        try
        {
            if (kind == "identify")
            {
                if (ctx.Member() is not { } who) return Results.NoContent();
                await db.ScalarAsync(Caller.Service, """
                    insert into member_attribution (user_id, source, medium, campaign, landing, referrer)
                    select p.id, $2, $3, $4, $5, $6 from profiles p where p.id = $1 and p.created_at > now() - interval '14 days'
                    on conflict (user_id) do nothing
                    """, [who.UserId, src.Name, src.Medium, src.Campaign, Traffic.CleanPath(b["l"]), src.Referrer]);
                return Results.NoContent();
            }
            var path = Traffic.CleanPath(b["p"]);
            var (page, lotId) = Traffic.PageOf(path);
            var day = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Brisbane).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            var visitor = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{links.SoftSecret("visitor")}|{day}|{ip}|{ua}|{app ?? ""}"))).ToLowerInvariant()[..20];
            var n = b["n"] is null ? double.NaN : Js.Number(b["n"]);
            long? results = double.IsFinite(n) ? (long)Math.Max(0, Math.Min(1_000_000, Js.Round(n))) : null;
            await db.ScalarAsync(Caller.Service, """
                insert into web_events (kind, path, page, lot_id, visitor, source, medium, campaign, referrer, device, region, query, results, member)
                values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                """, [kind, path, page, lotId, visitor, src.Name, src.Medium, src.Campaign, src.Referrer, Traffic.DeviceOf(ua, app),
                    Traffic.RegionOf(Geo(ctx, "X-Geo-Country"), Geo(ctx, "X-Geo-Region")),
                    kind == "view" ? null : Traffic.CleanQuery(b["q"]), kind == "search" ? results : null,
                    b["m"] is JsonValue m && (m.GetValueKind() == JsonValueKind.True || (m.GetValueKind() == JsonValueKind.Number && Js.Number(m) == 1))]);
        }
        catch (NpgsqlException)
        {
            // a count that didn't go in: the website carries on the same way
        }
        return Results.NoContent();
    }

    /// <summary>
    /// POST { m, n, s, p, r, k, app, v }: an error from a browser or the app, for Site health. Small, from our own pages
    /// or the app, at most 20 a minute from one network, and cleaned of personal details before it's kept.
    /// </summary>
    internal static async Task<IResult> Errors(HttpContext ctx, ErrorReports reports, IOptions<SiteOptions> site)
    {
        var ua = ctx.Request.Headers.UserAgent.ToString();
        var raw = await TextAsync(ctx, 8000);
        if (raw.Length > 8000) return Results.StatusCode(413);
        if (!Body.TryParse(raw.Length == 0 ? "{}" : raw, out var node)) return Results.StatusCode(400);
        var b = node as JsonObject ?? [];
        var app = AppOf(b, ua);
        if (app is null && Traffic.IsBot(ua)) return Results.NoContent();
        if (app is null && !OwnOrigin(ctx, site.Value.SiteUrl)) return Results.StatusCode(403);
        if (ErrorHits.Limited(Traffic.IpKey(Limits.ClientIp(ctx)))) return Results.StatusCode(429);
        string? Text(string key) => b[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;
        static string Cut(string s, int n) => s.Length > n ? s[..n] : s;
        var message = Text("m") ?? "";
        if (message.Length == 0) return Results.StatusCode(400);
        var release = app is not null ? Js.Trim($"app {Cut(Js.Truthy(b["v"]) ? Js.String(b["v"]) : "", 20)}") : Text("r");
        await reports.ReportAsync(new ErrorReport(app is not null ? "app" : "web", Text("n") is { } name ? Cut(name, 120) : "Error", message, Text("s") ?? "",
            Text("p") ?? "/", null, new Dictionary<string, JsonNode?>
            {
                ["kind"] = Text("k") is { } k ? Cut(k, 20) : null,
                ["device"] = app is not null ? $"{app}-app" : Traffic.DeviceOf(ua),
                ["browser"] = Traffic.BrowserOf(ua),
            }, release));
        return Results.NoContent();
    }

    /// <summary>
    /// GET: for an outside uptime monitor. 200 when the database is up and nothing is failing, 503 otherwise, and nothing
    /// more (the details are in Admin → Site health). Each server keeps its answer for 10 seconds; Fastly for 30.
    /// </summary>
    internal static async Task<IResult> Health(HttpContext ctx, Db db)
    {
        // never kept by Fastly: it serves what it kept when the API can't be reached (stale-if-error), which would tell an
        // outside monitor all's well while it's down; each server keeps the answer 10 seconds instead
        Edge.Private(ctx);
        ctx.Response.Headers["X-Robots-Tag"] = "noindex";
        var now = Environment.TickCount64;
        if (Volatile.Read(ref lastHealth) is { } l && now - l.At < 10_000) return Edge.Json(l.Body, l.Status);
        int status;
        string body;
        try
        {
            var r = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                select jsonb_build_object('fails', exists (select 1 from health_checks where status = 'fail'),
                  'stale', coalesce((select max(checked_at) from health_checks) < now() - interval '10 minutes', true))::text
                """) ?? "{}")!;
            var reason = Js.Truthy(r["fails"]) ? "check" : Js.Truthy(r["stale"]) ? "clock" : null;
            (status, body) = reason is null ? (200, """{"ok":true}""") : (503, $$"""{"ok":false,"reason":"{{reason}}"}""");
        }
        catch (NpgsqlException)
        {
            (status, body) = (503, """{"ok":false,"reason":"database"}""");
        }
        Volatile.Write(ref lastHealth, new HealthAnswer(now, status, body));
        return Edge.Json(body, status);
    }

    /// <summary>
    /// POST { id, s, z?, c?, st?, app? }: a banner seen (half of it on screen for a second). One more on the day's total for
    /// that banner and spot, by the size it was shown at and the page's category and state (migration 119: the advertiser's
    /// report gives both, as the reference site's does; ad_count() keeps each only when it's one there is), and nothing else; capped
    /// per network so nobody can run a count up. Counted after the answer has gone. From our own pages, or (migration 121)
    /// the apps' own HTTP clients saying they're the app, as their visits and errors are. With `e` (migration 146), one of a
    /// large banner's video's events instead (it started playing, got a quarter, half or three quarters through, or to the
    /// end; or `watched` with `sec`, the seconds watched), each capped per network as views are.
    /// </summary>
    internal static async Task<IResult> BannerSeen(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var ua = ctx.Request.Headers.UserAgent.ToString();
        var raw = await TextAsync(ctx, 200);
        if (raw.Length > 200) return Results.StatusCode(413);
        if (!Body.TryParse(raw.Length == 0 ? "{}" : raw, out var node)) return Results.StatusCode(400);
        var b = node as JsonObject ?? [];
        var app = AppOf(b, ua);
        if (app is null && Traffic.IsBot(ua)) return Results.NoContent();
        if (app is null && !OwnOrigin(ctx, site.Value.SiteUrl)) return Results.StatusCode(403);
        var id = Js.Id(b["id"] is null ? double.NaN : Js.Number(b["id"]));
        var spot = b["s"] is JsonValue sv && sv.GetValueKind() == JsonValueKind.String ? sv.GetValue<string>() : null;
        if (id is not > 0 || spot is null || !Spots.Contains(spot)) return Results.StatusCode(400);
        string? Part(string key) => b[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() is { Length: > 0 and <= 40 } x ? x : null;
        var (size, cat, state) = (Part("z"), Part("c"), Part("st"));
        if (b["e"] is not null)
        {
            var e = b["e"] is JsonValue ev && ev.GetValueKind() == JsonValueKind.String ? ev.GetValue<string>() : null;
            if (e is null || !VideoEvents.Contains(e) || spot != "large") return Results.StatusCode(400);
            var sec = e == "watched" && b["sec"] is JsonValue sv2 && sv2.GetValueKind() == JsonValueKind.Number && sv2.GetValue<double>() is var x && double.IsFinite(x) && x > 0 ? Math.Min(x, 3600) : (double?)null;
            if (e == "watched" && sec is null) return Results.StatusCode(400);
            if (VideoPlays.Limited($"{Traffic.IpKey(Limits.ClientIp(ctx))}:{id}:{e}")) return Results.NoContent();
            ctx.Response.OnCompleted(async () =>
            {
                try
                {
                    await db.ScalarAsync(Caller.Service, "select ad_count($1, $2, $3, $4::text, $5::text, $6::text, $7::numeric)::text",
                        [id, spot, e, size, cat, state, sec is null ? null : (decimal)Math.Round(sec.Value, 1)]);
                }
                catch (NpgsqlException)
                {
                    // a play that didn't count
                }
            });
            return Results.NoContent();
        }
        if (BannerViews.Limited($"{Traffic.IpKey(Limits.ClientIp(ctx))}:{id}")) return Results.NoContent();
        ctx.Response.OnCompleted(async () =>
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select ad_count($1, $2, 'view', $3::text, $4::text, $5::text)::text", [id, spot, size, cat, state]);
            }
            catch (NpgsqlException)
            {
                // a view that didn't count
            }
        });
        return Results.NoContent();
    }
}
