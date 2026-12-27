using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// An advertiser's own (migration 119; register section 67), the way the reference site reports to its advertisers: the views shown
/// (of those booked), the clicks and the click-through rate, by banner size and by what each page was about. Their
/// campaigns are the ones booked with the email address they log in with (the campaign's contact), so nothing is linked
/// by hand; the database decides, as the member asking:
///  - GET /api/account/advertising: their campaigns (my_ad_campaigns()), latest first.
///  - GET /api/account/advertising/{id}: one of theirs with its report (my_ad_campaign(): each day, banner, size and
///    page); someone else's, or none, is 404.
///  - GET /api/account/advertising/{id}/report: its report as a spreadsheet (my_ad_campaign_csv(): the database's own
///    cells, the same sheet our team downloads).
/// Totals only, never who saw or clicked; never our team's note or the other bookings of its spot.
/// </summary>
public static class AdvertiserEndpoints
{
    private const string SignIn = "Log in to see your advertising.";

    public static void MapAdvertiserEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/account/advertising", Mine).RequireRateLimiting("member");
        app.MapGet("/api/account/advertising/{id:long}", One).RequireRateLimiting("member");
        app.MapGet("/api/account/advertising/{id:long}/report", Sheet).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Advertising");

    private static IResult NotFound() => Results.Json(new JsonObject { ["error"] = AdminActions.Word("campaignItem") }, statusCode: 404);

    /// <summary>GET: their campaigns.</summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select my_ad_campaigns()::text", [], ctx.RequestAborted) ?? "[]");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>GET: one of theirs, with its report; 404 when it isn't theirs.</summary>
    internal static async Task<IResult> One(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            var json = await db.ScalarAsync(who, "select my_ad_campaign($1::bigint)::text", [id], ctx.RequestAborted);
            return json is null or "null" ? NotFound() : Edge.Json(json);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>GET: its report as a spreadsheet; 404 when it isn't theirs.</summary>
    internal static async Task<IResult> Sheet(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            var sheet = JsonNode.Parse(await db.ScalarAsync(who, "select my_ad_campaign_csv($1::bigint)::text", [id], ctx.RequestAborted) ?? "null") as JsonObject;
            return sheet is null ? NotFound() : Sheets.File(ctx, sheet);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
