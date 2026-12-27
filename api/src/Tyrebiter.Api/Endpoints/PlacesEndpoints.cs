using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The suburbs and postcodes to pick from as someone types where to search near (migration 123: place_suggest()):
/// <c>GET /api/places?q=toow</c> gives <c>[{ name, state, postcode, label }]</c>, the label being what a search near it
/// writes in its address ("Toowoomba, QLD 4350"), and a postcode typed in full first as itself (no name, label "4350").
/// The list is GeoNames' Australian postcodes (Creative Commons Attribution 4.0), changed only by a migration, so each
/// answer is kept a day here and at the edge. Nothing about who asked is kept.
///
/// And the suburb nearest a phone, for the apps' Pick-up near me (migration 125; register section 73: the reference site's "Pickup
/// near me", in its apps only): <c>POST /api/places/nearest { lat, lng }</c> gives the same <c>{ name, state, postcode,
/// label }</c>, or 404 in words when the phone's further than 500 km from any suburb (overseas). The point is rounded to two
/// decimal places before anything else (about a kilometre), sent in the body so it's never in an address or a log, with no
/// sign-in, and kept nowhere: the database's place_nearest() only reads the list, and the answer is never cached.
/// </summary>
public static class PlacesEndpoints
{
    public const int MaxTyped = 80;

    public static void MapPlacesEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/places", Suggest);
        app.MapPost("/api/places/nearest", Nearest);
    }

    /// <summary>nearMeRound() in src/lib/places.ts: two decimal places (about a kilometre), halves away from zero.</summary>
    public static double Round(double x) => Math.Round(x, 2, MidpointRounding.AwayFromZero);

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

    /// <summary>POST: the suburb nearest a phone (Pick-up near me), as a search near it writes it.</summary>
    internal static async Task<IResult> Nearest(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var (lat, lng) = (b.Number("lat"), b.Number("lng"));
        if (!b.Parsed || !double.IsFinite(lat) || !double.IsFinite(lng) || Math.Abs(lat) > 90 || Math.Abs(lng) > 180)
            return Members.Fail(SearchFilters.NearMe("failed"));
        // a few a tap at most: anyone can work this out from the list, so the limit only keeps it from being a bulk lookup
        if (!await limits.AllowAsync($"nearest:{Traffic.IpKey(Limits.ClientIp(ctx))}", 120, 3600)) return Members.Fail(SearchFilters.NearMe("failed"), 429);
        var json = await db.ScalarAsync(Caller.Anon, "select place_nearest($1::numeric, $2::numeric)::text", [Round(lat), Round(lng)], ctx.RequestAborted);
        return json is null ? Members.Fail(SearchFilters.NearMe("none"), 404) : Edge.Json(json);
    }
}
