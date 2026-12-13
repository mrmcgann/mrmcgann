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
    }

    internal static async Task<IResult> Process(HttpContext ctx, CronAuth cron, Clock clock)
    {
        Edge.Private(ctx);
        if (!await cron.AuthorisedAsync(ctx)) return Results.Text("Unauthorised", statusCode: 401);
        return Results.Json(await clock.ProcessAsync());
    }

    internal static async Task<IResult> Send(HttpContext ctx, CronAuth cron, Clock clock)
    {
        Edge.Private(ctx);
        if (!await cron.AuthorisedAsync(ctx)) return Results.Text("Unauthorised", statusCode: 401);
        return Results.Json(await clock.SendAsync(ctx.Request.Query["kick"] == "1"));
    }
}
