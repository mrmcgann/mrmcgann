using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The clock's two jobs, every minute (src/app/api/cron): /api/cron/process and /api/cron/send. Cloud Scheduler posts to
/// them with its Google-signed token, straight to Cloud Run (not through Fastly, so the edge check lets them by and
/// this check stands instead); the cron secret works too.
/// </summary>
public static class ClockEndpoints
{
    public static void MapClockEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapMethods("/api/cron/process", ["GET", "POST"], Process);
        app.MapMethods("/api/cron/send", ["GET", "POST"], Send);
        app.MapGet("/api/indexnow-key.txt", IndexNowKey);
    }

    /// <summary>
    /// The key IndexNow's engines check before they believe a notice of changed pages. The clock names the site's root,
    /// /indexnow-key.txt, which the new website's server serves from here (the first website makes the same key itself).
    /// </summary>
    internal static IResult IndexNowKey(HttpContext ctx, SeoEngine seo)
    {
        string key;
        try
        {
            key = seo.IndexNowKey();
        }
        catch (InvalidOperationException)
        {
            // no link secret on the live site: no key to show (and the clock sends nothing)
            return Results.NotFound();
        }
        Edge.Public(ctx, 86_400, 86_400);
        return Results.Text(key, "text/plain; charset=utf-8");
    }

    /// <summary>A city that isn't in charge (or is just handing over) has nothing to do each minute: the other one's clock does it (Cities/InCharge.cs).</summary>
    private static IResult StandingBy(InCharge city) => Results.Json(new { ok = true, standing_by = city.Why });

    internal static async Task<IResult> Process(HttpContext ctx, CronAuth cron, Clock clock, InCharge city)
    {
        Edge.Private(ctx);
        if (!await cron.AuthorisedAsync(ctx)) return Results.Text("Unauthorised", statusCode: 401);
        if (!city.Yes) return StandingBy(city);
        // ?lane=prompt or chores: that half of the minute (Services/Clock.cs); neither: all of it
        var lane = ctx.Request.Query["lane"].ToString();
        return Results.Json(await clock.ProcessAsync(lane: lane is "prompt" or "chores" ? lane : null));
    }

    internal static async Task<IResult> Send(HttpContext ctx, CronAuth cron, Clock clock, InCharge city)
    {
        Edge.Private(ctx);
        if (!await cron.AuthorisedAsync(ctx)) return Results.Text("Unauthorised", statusCode: 401);
        if (!city.Yes) return StandingBy(city);
        return Results.Json(await clock.SendAsync(ctx.Request.Query["kick"] == "1"));
    }
}
