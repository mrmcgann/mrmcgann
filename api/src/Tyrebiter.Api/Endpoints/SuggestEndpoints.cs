using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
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
    internal static async Task<IResult> Mine(HttpContext ctx, Db db, SearchService search)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var limit = int.TryParse(ctx.Request.Query["limit"].FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0
            ? Math.Min(n, 24) : 8;
        try
        {
            var m = JsonNode.Parse(await db.ScalarAsync(who, "select my_suggestions($1::int)::text", [limit], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
            return Edge.Json(new JsonParts()
                .Add("on", m["on"]?.ToJsonString() ?? "true")
                .Add("items", await search.CardsAsync([.. (m["items"] as JsonArray ?? []).Select((x) => (long)x!)])).Done());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
