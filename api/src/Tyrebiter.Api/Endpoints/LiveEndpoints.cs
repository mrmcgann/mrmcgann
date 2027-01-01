using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// GET /api/live?l=10599.57,10600.3: the prices of the listings on somebody's screen, as they change (<see cref="LiveHub"/>; register
/// section 130). Each is a listing's number and the number of the copy they have (its <c>rev</c>), in the order of their numbers so
/// everyone looking at the same ones asks the same thing. It answers <c>{ now, lots }</c> as soon as any of them is newer than that,
/// each as it is now, or after twenty seconds with none; and they ask again. With <c>h=1</c> each comes with its last ten bids.
/// Anyone can ask: it's what anyone looking at the listing sees, and never who's bidding.
/// <para>
/// GET /api/lots/live?l=… is the same question answered at once, by the API: what a screen asks every few seconds while it can't be
/// told (the live service is away, or full).
/// </para>
/// </summary>
public static class LiveEndpoints
{
    /// <summary>The most listings followed at once (LIVE.most in src/lib/livePrices.ts).</summary>
    public const int Most = 60;

    public static void MapLiveEndpoints(this IEndpointRouteBuilder app) => app.MapGet("/api/live", Follow);

    /// <summary><c>x=1</c>: something the page can do without (the cards in a list), the first to be told to look for itself when we're filling up.</summary>
    internal static async Task<IResult> Follow(HttpContext ctx, LiveHub hub, Early.Switches switches, [FromQuery] string? l, [FromQuery] string? h, [FromQuery] string? x)
    {
        if (Read(l) is not { Count: > 0 } asked)
        {
            Edge.Private(ctx);
            return Members.Fail("Which listings?");
        }
        if (switches.Off("live") || await hub.FollowAsync(asked, h == "1", x == "1", Services.Limits.Network(ctx), ctx.RequestAborted) is not { } answer)
        {
            // as many as we take, or our team's turned it off: they look every few seconds instead, and try again in a while
            Edge.Private(ctx);
            ctx.Response.Headers.RetryAfter = "30";
            return Results.Json(new { error = AppConfig.Busy, code = "busy" }, statusCode: StatusCodes.Status503ServiceUnavailable);
        }
        // Something new: whoever has the same copy a moment later is given it too, and asks on from there. Nothing new: only
        // whoever was waiting is told so, and it's never kept, or the next to ask would be told so at once, again and again.
        var keep = answer.Any ? 1 : 0;
        ctx.Response.Headers.CacheControl = $"public, max-age=0, s-maxage={keep}";
        ctx.Response.Headers["Surrogate-Control"] = $"max-age={keep}";
        return Edge.Json(answer.Json);
    }

    internal static async Task<IResult> Look(HttpContext ctx, Db db, PublicCache cache, [FromQuery] string? l, [FromQuery] string? h)
    {
        if (Read(l) is not { Count: > 0 } asked)
        {
            Edge.Private(ctx);
            return Members.Fail("Which listings?");
        }
        var bids = h == "1";
        // (no more than a second old, however many ask: with the database away it's the last there was)
        var json = await cache.GetAsync($"look:{l}:{bids}", TimeSpan.FromSeconds(1), async () =>
        {
            var docs = await db.ScalarAsync(Caller.Anon, "select string_agg(d, E'\n') from live_docs($1, $2) d", [asked.Select((a) => a.Id).ToArray(), asked.Select((a) => a.Rev).ToArray()]);
            return docs is null ? "" : string.Join(',', docs.Split('\n').Select((d) => bids ? d : LiveHub.JustPrices(d)));
        });
        Edge.Public(ctx, 1, 2);
        ctx.Response.Headers["Surrogate-Control"] = "max-age=1, stale-while-revalidate=2";
        return Edge.Json($"{{\"now\":{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()},\"lots\":[{json}]}}");
    }

    /// <summary>"10599.57,10600.3" as numbers; null when it isn't that, or there are too many.</summary>
    internal static List<(long Id, long Rev)>? Read(string? l)
    {
        if (string.IsNullOrEmpty(l) || l.Length > Most * 32) return null;
        var asked = new List<(long, long)>();
        foreach (var part in l.Split(','))
        {
            var dot = part.IndexOf('.', StringComparison.Ordinal);
            if (dot < 1 || part.Length > 31 || !long.TryParse(part.AsSpan(0, dot), NumberStyles.None, CultureInfo.InvariantCulture, out var id) || id <= 0
                || !long.TryParse(part.AsSpan(dot + 1), NumberStyles.None, CultureInfo.InvariantCulture, out var rev)) return null;
            asked.Add((id, rev));
        }
        return asked.Count <= Most && asked.Select((x) => x.Item1).Distinct().Count() == asked.Count ? asked : null;
    }
}
