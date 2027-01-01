using System.Threading.RateLimiting;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>
/// One machine asking for everything as fast as it can, to copy the whole site or to slow it down for everybody else, is held to a pace: so many a
/// minute for each member, or for the network somebody who isn't logged in is on. A phone company puts a great many people behind one address, so
/// it's far more than a busy office would ask for, and each server counts for itself; what goes past our memory to the database (closed listings
/// above all) costs the most, and is held to a tenth of it. Over it they're told so, and their page or app asks again by itself in a moment.
/// <para>
/// Our own servers are never held: the website's, drawing a page, doesn't say whose it is, and holds them to a pace of its own (web/src/pace.ts).
/// Floods from thousands of machines at once are for the edge (infra/fastly.tf: its protection against those, and the firewall).
/// </para>
/// </summary>
public static class Floods
{
    /// <summary>What one member or network may ask of one server in a minute, and how much of that may be what goes to the database.</summary>
    public const int Everything = 3000, Far = 300;

    /// <summary>Read from the database each time it's a new question: nobody asks it three hundred of them a minute.</summary>
    private static readonly string[] FarAlways = ["/api/value", "/api/estimate", "/api/places", "/api/dealers", "/api/mechanics", "/api/members"];
    private static readonly string[] FarWhenClosed = ["/api/lots/search", "/api/lots/facets"];

    public static PartitionedRateLimiter<HttpContext> Limiter() => PartitionedRateLimiter.CreateChained(
        PartitionedRateLimiter.Create<HttpContext, string>((ctx) => Theirs(ctx) ? AMinute(ctx, Everything) : RateLimitPartition.GetNoLimiter("ours")),
        PartitionedRateLimiter.Create<HttpContext, string>((ctx) => Theirs(ctx) && IsFar(ctx.Request) ? AMinute(ctx, Far) : RateLimitPartition.GetNoLimiter("near")));

    private static RateLimitPartition<string> AMinute(HttpContext ctx, int most) =>
        RateLimitPartition.GetFixedWindowLimiter(Limits.Who(ctx), (_) => new() { PermitLimit = most, Window = TimeSpan.FromMinutes(1) });

    /// <summary>Somebody's own asking, which came through the edge: it says where from.</summary>
    private static bool Theirs(HttpContext ctx) => ctx.Request.Headers.ContainsKey("Fastly-Client-IP");

    internal static bool IsFar(HttpRequest r) =>
        FarAlways.Any((p) => r.Path.StartsWithSegments(p))
        || (FarWhenClosed.Any((p) => r.Path.StartsWithSegments(p)) && r.Query.TryGetValue("view", out var view) && view.ToString() is { Length: > 0 } v && v != "live");

    /// <summary>Told so, in words. Nobody's been let down by us, so it's counted as nobody being let down (Early/Journeys.cs).</summary>
    public static ValueTask RefusedAsync(HttpContext ctx, CancellationToken ct)
    {
        Early.Journeys.Held(ctx);
        ctx.Response.Headers.RetryAfter = "30";
        ctx.Response.Headers.CacheControl = "no-store";
        return new ValueTask(ctx.Response.WriteAsJsonAsync(new { error = AppConfig.TooFast, code = "too_fast" }, ct));
    }
}
