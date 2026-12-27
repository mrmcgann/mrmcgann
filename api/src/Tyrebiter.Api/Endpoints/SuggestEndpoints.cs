using System.Globalization;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Listings you might like (migration 134; register section 83), the way the reference site's home page has its "Recommended for
/// You": live listings like the ones a member looked at (newer counts more), watched and bid on in the last 90 days, and
/// those their saved searches ask for, never one they've looked at, watch, bid on or are selling. Worked out each time
/// from what's already kept (my_suggestions()), only for the member asking, and never paid for. As the member:
///  - GET /api/suggestions?limit=8: <c>on</c> (their switch, on the Recently viewed page: off, nothing's worked out) and
///    the listings as cards, the most alike first (at most 24).
/// The switch itself is POST /api/recently-viewed { op: "suggest", on } (RecentEndpoints).
/// </summary>
public static class SuggestEndpoints
{
    private const string SignIn = "Log in to see listings you might like.";

    public static void MapSuggestEndpoints(this IEndpointRouteBuilder app) =>
        app.MapGet("/api/suggestions", Mine).RequireRateLimiting("member");

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Suggest");

    /// <summary>GET: theirs, as cards in order; ?limit= at most that many (8 when it isn't said).</summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var limit = int.TryParse(ctx.Request.Query["limit"].FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0
            ? Math.Min(n, 24) : 8;
        try
        {
            var json = await db.ScalarAsync(who, $"""
                with m as (select my_suggestions($2::int) m),
                     r as (select t.x::bigint lot_id, t.n from m, jsonb_array_elements_text(m.m->'items') with ordinality as t(x, n))
                select jsonb_build_object('on', (select m->'on' from m),
                  'items', coalesce((select jsonb_agg({PublicEndpoints.Card("l")} order by r.n) from r join lots l on l.id = r.lot_id), '[]'::jsonb))::text
                """, [site.Value.PhotoBase, limit], ctx.RequestAborted);
            return Edge.Json(json ?? """{"on":true,"items":[]}""");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
