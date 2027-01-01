using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The dealer directory (migration 110; src/lib/dealerDirectory.ts): the reference site's Dealer Directory. Every store on show,
/// A to Z (nobody pays to be higher), by state, suburb and kind of dealer, and (migration 111) by make, among the dealers
/// our team has checked are authorised for it; each with its address, phone, logo and how many listings it has live; and
/// the whole of it in one, for its "All dealer categories" page. Read as the public, a minute here (a search isn't kept)
/// and at the edge.
/// </summary>
public static class DirectoryEndpoints
{
    public static void MapDirectoryEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealers", List);
        app.MapGet("/api/dealers/index", Index);
    }

    private static IResult NotFound(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=30";
        return Results.Json(new { error = "Not found" }, statusCode: 404);
    }

    /// <summary>
    /// GET /api/dealers?state=&amp;town=&amp;type=&amp;make=&amp;q=&amp;page=: a page of the directory (dealer_directory(), 24 a
    /// page), each dealer's logo with its address. Not found for a state or kind there isn't, a suburb with no store on show,
    /// a make no store on show is checked for, or a page past the last.
    /// </summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var query = ctx.Request.Query;
        string? Get(string k, int max) => query[k].ToString() is { Length: > 0 } v ? (v.Length > max ? v[..max] : v) : null;
        var state = Get("state", 10)?.Trim().ToUpperInvariant();
        var town = Get("town", 60)?.Trim().ToLowerInvariant();
        var type = Get("type", 40)?.Trim().ToLowerInvariant();
        var make = Get("make", 60)?.Trim().ToLowerInvariant();
        var q = Get("q", 200);
        var page = 1;
        if (Get("page", 6) is { } p && (!int.TryParse(p, NumberStyles.None, CultureInfo.InvariantCulture, out page) || page < 1)) return NotFound(ctx);
        var sql = $"""
            select (d || jsonb_build_object('dealers', coalesce((select jsonb_agg(e || jsonb_build_object('logo_url', {StoreEndpoints.Picture("e->>'logo_path'")}) order by n)
                       from jsonb_array_elements(d->'dealers') with ordinality x(e, n)), '[]')))::text
              from dealer_directory($2::text, $3::text, $4::text, $5::text, $6::int, $7::text) d
            """;
        object?[] args = [site.Value.PhotoBase, state, town, type, q, page, make];
        // a search isn't kept: what anyone types is never a key here
        var json = string.IsNullOrWhiteSpace(q)
            ? await cache.GetAsync($"dealers:{state}:{town}:{type}:{make}:{page}", TimeSpan.FromSeconds(60), () => db.ScalarAsync(Caller.Anon, sql, args))
            : await db.ScalarAsync(Caller.Anon, sql, args);
        if (json is null) return NotFound(ctx);
        var body = JsonNode.Parse(json)!.AsObject();
        if (town is not null && body["town"] is null) return NotFound(ctx);
        if (make is not null && body["make"] is null) return NotFound(ctx);
        if (page > 1 && page > (int?)body["pages"]) return NotFound(ctx);
        Edge.Public(ctx, 60, 300);
        return Edge.Json(json);
    }

    /// <summary>GET /api/dealers/index: every state, suburb and kind with how many dealers (dealer_directory_index()).</summary>
    internal static async Task<IResult> Index(HttpContext ctx, Db db, PublicCache cache)
    {
        var json = await cache.GetAsync("dealers-index", TimeSpan.FromSeconds(60), () => db.ScalarAsync(Caller.Anon, "select dealer_directory_index()::text"));
        Edge.Public(ctx, 60, 300);
        return Edge.Json(json ?? "{}");
    }
}
