using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The dealer dashboard (migration 76; Trade Me's DealerBase): a business's own numbers, read as its owner for the last
/// 7, 14, 30 or 90 days. The dashboard (views and leads against the days before, each day's, the store and its package,
/// the stock and who looked from where), the stock (each listing's numbers, how long it's been up and how it's doing
/// against similar listings), the market (how quickly its stock sells against similar listings, what buyers searched
/// for and looked at) and the stock as a spreadsheet. The database works it all out and decides who may see it: a
/// member with a store, their own only, and everyone on its team (migration 80: every role sees these). Never kept
/// anywhere: each answer is the member's alone.
/// </summary>
public static class DealerEndpoints
{
    public static void MapDealerEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/dashboard", Dashboard).RequireRateLimiting("member");
        app.MapGet("/api/dealer/stock", Stock).RequireRateLimiting("member");
        app.MapGet("/api/dealer/market", Market).RequireRateLimiting("member");
        app.MapGet("/api/dealer/stock.csv", StockSheet).RequireRateLimiting("member");
    }

    /// <summary>?days=: 30 when it isn't given, else the whole number asked (the database takes only 7, 14, 30 or 90).</summary>
    internal static int Days(HttpContext ctx)
    {
        var raw = ctx.Request.Query["days"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(raw)) return 30;
        var n = Js.StringToNumber(raw);
        return double.IsFinite(n) && n == Math.Floor(n) && n is >= 1 and <= 366 ? (int)n : 0;
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Dealer");

    /// <summary>A refusal in words: a member without a business is told to set up a store (404), a role that doesn't
    /// include it is 403 (TeamEndpoints.Status), anything else is 400.</summary>
    private static IResult Refused(HttpContext ctx, PostgresException e) => Members.Fail(Members.Friendly(e, Log(ctx)), TeamEndpoints.Status(e));

    private static async Task<IResult> Read(HttpContext ctx, Db db, string sql, object?[] args)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see your dealer dashboard.");
        try
        {
            return Edge.Json(await db.ScalarAsync(who, sql, args, ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET ?days=: dealer_dashboard(days).</summary>
    internal static Task<IResult> Dashboard(HttpContext ctx, Db db) =>
        Read(ctx, db, "select dealer_dashboard($1)::text", [Days(ctx)]);

    /// <summary>GET ?days=: { stock: dealer_stock(days) }, each listing with its cover photo's address, as a card has.</summary>
    internal static Task<IResult> Stock(HttpContext ctx, Db db, IOptions<SiteOptions> site) =>
        Read(ctx, db, $"""
            select jsonb_build_object('stock', coalesce((select jsonb_agg(r || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(r->>'cover_path')")}) order by o)
              from jsonb_array_elements(dealer_stock($2)) with ordinality e(r, o)), '[]'::jsonb))::text
            """, [site.Value.PhotoBase, Days(ctx)]);

    /// <summary>GET ?days=: dealer_market(days).</summary>
    internal static Task<IResult> Market(HttpContext ctx, Db db) =>
        Read(ctx, db, "select dealer_market($1)::text", [Days(ctx)]);

    /// <summary>GET ?days=: the stock as a spreadsheet (dealer_stock_csv(days): the database's own cells).</summary>
    internal static async Task<IResult> StockSheet(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Text("Log in first", "text/plain; charset=utf-8", statusCode: 401);
        try
        {
            return Sheets.File(ctx, JsonNode.Parse(await db.ScalarAsync(who, "select dealer_stock_csv($1)::text", [Days(ctx)], ctx.RequestAborted) ?? "null") as JsonObject);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }
}
