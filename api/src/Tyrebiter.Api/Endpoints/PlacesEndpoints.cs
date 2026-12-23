using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The suburbs and postcodes to pick from as someone types where to search near (migration 123: place_suggest()):
/// <c>GET /api/places?q=toow</c> gives <c>[{ name, state, postcode, label }]</c>, the label being what a search near it
/// writes in its address ("Toowoomba, QLD 4350"), and a postcode typed in full first as itself (no name, label "4350").
/// The list is GeoNames' Australian postcodes (Creative Commons Attribution 4.0), changed only by a migration, so each
/// answer is kept a day here and at the edge. Nothing about who asked is kept.
/// </summary>
public static class PlacesEndpoints
{
    public const int MaxTyped = 80;

    public static void MapPlacesEndpoints(this IEndpointRouteBuilder app) => app.MapGet("/api/places", Suggest);

    internal static async Task<IResult> Suggest(HttpContext ctx, Db db)
    {
        var typed = ctx.Request.Query["q"].ToString();
        if (typed.Length > MaxTyped) typed = typed[..MaxTyped];
        var n = int.TryParse(ctx.Request.Query["n"].ToString(), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var k)
            ? Math.Clamp(k, 1, 20) : 8;
        var json = await db.ScalarAsync(Caller.Anon, "select place_suggest($1, $2)::text", [typed, n], ctx.RequestAborted);
        Edge.Public(ctx, 86400, 604800);
        return Edge.Json(json ?? "[]");
    }
}
