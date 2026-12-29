using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The dealer dashboard (migration 76; the reference site's dealer tool): a business's own numbers, read as its owner for the last
/// 7, 14, 30 or 90 days. The dashboard (views and leads against the days before, each day's, the store and its package,
/// the stock and who looked from where), the stock (each listing's numbers, how long it's been up and how it's doing
/// against similar listings, and its market: MyListings, migration 141), the market (how quickly its stock sells against
/// similar listings, what buyers searched for and looked at), the stock as a spreadsheet, and market insights (migration
/// 141, the reference site's market insights: an Ultimate package's, with their spreadsheet). The database works it all out and decides who may see it: a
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
        app.MapGet("/api/dealer/insights", Insights).RequireRateLimiting("member");
        app.MapGet("/api/dealer/insights.csv", InsightsSheet).RequireRateLimiting("member");
        app.MapGet("/api/dealer/boosts", Boosts).RequireRateLimiting("member");
    }

    /// <summary>Boosts (migration 165; dealer_boosts()): the one that comes with the package, what 7 days would lift and cost now, and the
    /// ones the business has had, with what they did. Bought through <see cref="ServiceEndpoints"/>, by its owner.</summary>
    internal static Task<IResult> Boosts(HttpContext ctx, Db db) => Read(ctx, db, "select dealer_boosts()::text", []);

    /// <summary>
    /// Market insights' filters as they're asked (?cat=&amp;state=&amp;kind=&amp;make=&amp;model=&amp;age=&amp;fuel=&amp;seller=&amp;months=),
    /// each one given (80 characters at most); the database cleans them (insight_filters(): a state not given is the
    /// store's own, "all" is all of Australia).
    /// </summary>
    internal static string InsightFilters(HttpContext ctx)
    {
        var f = new JsonObject();
        foreach (var k in new[] { "cat", "state", "kind", "make", "model", "age", "fuel", "seller", "months" })
        {
            if (ctx.Request.Query[k].FirstOrDefault() is { } v) f[k] = v.Length > 80 ? v[..80] : v;
        }
        return f.ToJsonString();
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

    /// <summary>GET the market insights page (migration 141; the reference site's market insights): dealer_insights(filters), for a store on
    /// show with an Ultimate package (else what it would need: can false), and everyone on its team.</summary>
    internal static Task<IResult> Insights(HttpContext ctx, Db db) =>
        Read(ctx, db, "select dealer_insights($1::jsonb)::text", [InsightFilters(ctx)]);

    /// <summary>GET market insights' groups as a spreadsheet (dealer_insights_csv(filters): the database's own cells).</summary>
    internal static async Task<IResult> InsightsSheet(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Text("Log in first", "text/plain; charset=utf-8", statusCode: 401);
        try
        {
            return Sheets.File(ctx, JsonNode.Parse(await db.ScalarAsync(who, "select dealer_insights_csv($1::jsonb)::text", [InsightFilters(ctx)], ctx.RequestAborted) ?? "null") as JsonObject);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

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
