using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Ads in the apps (migration 121; register section 69; src/lib/adOptions.ts). The iPhone and Android apps show the
/// website's ad spots where they fit on a phone, picked as the website picks them (GET /api/ads, with each picture's
/// address for an app), and count a view as the website does (POST /api/ads/seen, saying they're the app). Here:
///  - POST /api/ads/click { id, s, z?, c?, st?, app }: a tap on an ad in an app, counted as /go/ad counts a click from the
///    website (by its size and what the page is about; 5 an hour from one network), answering where it goes ({ go }: our
///    own page on the site's address, or the advertiser's page tagged with the spot), so the app opens our pages in the
///    app and anything else in the phone's browser; { go: null } for an ad that isn't running any more. Only the apps'
///    own HTTP clients, saying they're the app.
///  - POST /api/ads/report { id, s, reason, note?, app? }: anyone reporting an ad (Apple's App Review Guideline 2.5.18),
///    in the apps or on the website, logged in or not: ad_complain(), at most 10 an hour from one network. Our team sees it
///    in the queue (the kind "adcomplaint") and says it looks fine or takes it down.
///  - GET /api/ads/mine (migration 149; register section 98): the Dealer Ads a logged-in member's in the audience of, by why
///    (ad_audience_mine(): { on, place, looked }: where they live, or what they looked at), for their own browser's or
///    app's spots to pick from beside /api/ads (which is the same for everyone). Never kept anywhere, never told to a
///    business, and empty while they have "Show me ads based on what I look at" off.
/// </summary>
public static class AdEndpoints
{
    public static void MapAdEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/ads/click", Click);
        app.MapPost("/api/ads/report", Report);
        app.MapGet("/api/ads/mine", Mine).RequireRateLimiting("member");
    }

    /// <summary>GET: the Dealer Ads this member's in the audience of, as their own browser or app asks; never at the edge.</summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see ads based on what you look at.");
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select ad_audience_mine()::text", [], ctx.RequestAborted) ?? """{"on":false,"place":[],"looked":[]}""");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Ads");

    /// <summary>The app's own HTTP client saying it's the app ("ios" or "android"), or null.</summary>
    private static string? AppOf(Body b, HttpContext ctx) =>
        b.Text("app") is "ios" or "android" && Traffic.IsAppAgent(ctx.Request.Headers.UserAgent.ToString()) ? b.Text("app") : null;

    /// <summary>A whole, positive number as sent (an ad's id), else null.</summary>
    private static long? Id(Body b)
    {
        var n = b.Number("id");
        return double.IsFinite(n) && n == Math.Floor(n) && n is >= 1 and <= long.MaxValue ? (long)n : null;
    }

    /// <summary>A short part as sent (its size, the page's category or state), else null: ad_count() keeps each only when it's one there is.</summary>
    private static string? Part(Body b, string key) => b.Text(key) is { Length: > 0 and <= 40 } x ? x : null;

    /// <summary>POST: a tap on an ad in an app, counted, and where it goes.</summary>
    internal static async Task<IResult> Click(HttpContext ctx, Db db, Limits limits, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (!b.Parsed || AppOf(b, ctx) is null) return Results.StatusCode(403);
        var spot = b.Text("s");
        if (Id(b) is not { } banner || spot is null || !Links.IsSpot(spot)) return Results.StatusCode(400);
        // as /go/ad reads it: running (switched on, on its dates, its campaign not paused or cancelled), and its link
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('runs', ad_banner_runs(b.id), 'link', coalesce(p.link, ''))::text
            from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.id = $1
            """, [banner]) ?? "null");
        var link = (string?)row?["link"] ?? "";
        if (row?["runs"]?.GetValue<bool>() != true || !Links.AdLinkOk(link) || Links.AdTarget(link, spot, site.Value.SiteUrl) is not { } target)
            return Results.Json(new { go = (string?)null });
        var (size, cat, state) = (Part(b, "z"), Part(b, "c"), Part(b, "st"));
        var ip = Limits.ClientIp(ctx);
        ctx.Response.OnCompleted(async () =>
        {
            try
            {
                // the same cap as /go/ad's, so a tap in the app and a click on the website share it
                if (await limits.AllowAsync($"adclick:{banner}:{ip}", 5, 3600))
                    await db.ScalarAsync(Caller.Service, "select ad_count($1, $2, 'click', $3::text, $4::text, $5::text)::text", [banner, spot, size, cat, state]);
            }
            catch (NpgsqlException)
            {
                // a click that didn't count
            }
        });
        return Results.Json(new { go = target });
    }

    /// <summary>POST: someone reporting an ad.</summary>
    internal static async Task<IResult> Report(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var reason = b.Text("reason");
        if (!b.Parsed || Id(b) is not { } banner || reason is null || !AdOptions.Reasons.Contains(reason)) return Members.Fail(AdOptions.Word("bad"));
        // a note longer than the database keeps is the database's to word; anything much longer isn't read at all
        var note = b.Text("note");
        if (note is { Length: > 4000 }) note = note[..4000];
        if (!await limits.AllowAsync($"adreport:{Traffic.IpKey(Limits.ClientIp(ctx))}", 10, 3600)) return Members.Fail(AdOptions.Word("many"), 429);
        try
        {
            await db.ScalarAsync(Caller.Service, "select ad_complain($1, $2, $3, $4, $5::uuid, $6)::text",
                [banner, Part(b, "s") ?? "", reason, note, ctx.Member()?.UserId, AppOf(b, ctx) ?? "web"], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
        return Results.Json(new { ok = true });
    }
}
