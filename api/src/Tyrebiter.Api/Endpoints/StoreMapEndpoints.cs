using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The map on a business's page and its listings (build 16; migration 166): its pictures, public and kept at the edge, and
/// for the business putting its own pin in place, where its street is and the map it moves the pin over. The map's our own
/// (Maps/), so nobody else is asked for anything.
/// </summary>
public static class StoreMapEndpoints
{
    /// <summary>A picture's address changes with what's on it, so it can be kept: a week at the edge and in a browser.</summary>
    private const int KeepSeconds = 7 * 86400;
    private const int HourOfMap = 400, HourOfFinding = 60;

    public static void MapStoreMapEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/stores/{slug}/map/{picture}", Picture);
        app.MapGet("/api/account/store/map", PinMap).RequireRateLimiting("poll");
        app.MapPost("/api/account/store/find", Find).RequireRateLimiting("member");
    }

    /// <summary>
    /// GET /api/stores/{slug}/map/{picture}: one of the pictures a business's page gives (StoreMaps.ShownAsync()), drawn as
    /// it's asked for. Only a business on show with its pin where the address says; anything else is not found, and so is
    /// the same address written any other way (another letter's case, a letter as its code, something after it), which the
    /// edge would keep apart and have drawn again each time.
    /// </summary>
    internal static async Task<IResult> Picture(string slug, string picture, HttpContext ctx, Db db, StoreMaps maps)
    {
        try
        {
            // read each time (the edge keeps the picture): a pin that's just moved never shows in its old place
            var key = Stores.Lower(Js.Trim(slug));
            var only = $"/api/stores/{key}/map/{picture}";
            var own = ctx.Request.Path.Value == only && !ctx.Request.QueryString.HasValue && (ctx.Features.Get<IHttpRequestFeature>()?.RawTarget is not { Length: > 0 } asked || asked == only);
            var pin = !own || key.Length is < 3 or > 40 ? null
                : JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select jsonb_build_array(lat, lng)::text from stores where slug = $1 and lat is not null", [key]) ?? "null") as JsonArray;
            if (pin is not null && StoreMaps.Pin(pin[0], pin[1]) is { } at && await maps.PictureAsync(picture, at.Lat, at.Lng, ctx.RequestAborted) is { } bytes)
            {
                ctx.Response.Headers.CacheControl = $"public, max-age={KeepSeconds}, immutable";
                ctx.Response.Headers["Surrogate-Control"] = $"max-age={KeepSeconds}, stale-if-error=86400";
                return Results.Bytes(bytes, "image/webp");
            }
        }
        catch (MapBusyException)
        {
            return Busy(ctx);
        }
        ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=30";
        return Results.Json(new { error = "Not found" }, statusCode: 404);
    }

    /// <summary>
    /// GET /api/account/store/map?lat=&amp;lng=&amp;zoom=: the map a business moves its pin over, with that place in the
    /// middle and no pin on it (the page draws its own, so it stays still while the map moves).
    /// </summary>
    internal static async Task<IResult> PinMap(HttpContext ctx, Db db, Limits limits, Atlas atlas)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await RefusedAsync(db, who) is { } no) return no;
        var (min, max) = (StoreMapWords.PinZoom.Min, StoreMapWords.PinZoom.Max);
        if (Number(ctx, "lat") is not { } lat || Number(ctx, "lng") is not { } lng || lat is < -85 or > 85 || lng is < -180 or > 180) return Members.Fail(StoreMapWords.Said("nothing"));
        if (!await limits.AllowAsync($"store-map:{who.UserId}", HourOfMap, 3600)) return Members.Fail(StoreMapWords.Said("hour"), 429);
        if (await atlas.NewestAsync() is null) return Members.Fail(StoreMapWords.Said("off"), 503);
        var size = StoreMapWords.PinPicture;
        try
        {
            var bytes = await atlas.PictureAsync(new MapView(lat, lng, Math.Clamp(Number(ctx, "zoom") ?? StoreMapWords.PinZoom.Street, min, max), size.Width, size.Height, size.Scale), dark: false, pin: false, ctx.RequestAborted);
            return bytes is null ? Members.Fail(StoreMapWords.Said("nothing"), 404) : Results.Bytes(bytes, "image/webp");
        }
        catch (MapBusyException)
        {
            return Busy(ctx);
        }
    }

    /// <summary>
    /// POST /api/account/store/find { street, suburb, state, postcode }: where to start putting the pin: { lat, lng, how,
    /// zoom }, how being "number", "street" or "suburb". Only somewhere to start: the business says where it is.
    /// </summary>
    internal static async Task<IResult> Find(HttpContext ctx, Db db, Limits limits, Atlas atlas)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await RefusedAsync(db, who) is { } no) return no;
        if (!await limits.AllowAsync($"store-find:{who.UserId}", HourOfFinding, 3600)) return Members.Fail(StoreMapWords.Said("hour"), 429);
        if (await atlas.NewestAsync() is not { } map) return Members.Fail(StoreMapWords.Said("off"), 503);
        var middle = JsonNode.Parse(await db.ScalarAsync(who, "select to_jsonb(place_point($1::text || ', ' || upper($2::text) || ' ' || $3::text))::text",
            [Js.Trim(Js.String(b["suburb"])), Js.Trim(Js.String(b["state"])), Js.Trim(Js.String(b["postcode"]))]) ?? "null") as JsonArray;
        if (middle is null || StoreMaps.Pin(middle[0], middle[1]) is not { } at) return Members.Fail(StoreMapWords.Said("where"));
        var street = Js.Trim(Js.String(b["street"]));
        var found = await Streets.FindAsync(map, street.Length > 100 ? street[..100] : street, at.Lat, at.Lng);
        var zooms = StoreMapWords.PinZoom;
        return Results.Json(new
        {
            lat = Math.Round(found.Lat, 5), lng = Math.Round(found.Lng, 5), how = found.How,
            zoom = found.How switch { "number" => zooms.Number, "street" => zooms.Street, _ => zooms.Suburb },
        });
    }

    /// <summary>A pin is a business's: a business member's, whose account is open.</summary>
    private static async Task<IResult?> RefusedAsync(Db db, Caller who) =>
        await db.ScalarAsync(who, "select (membership = 'business' and deleted_at is null and suspended_at is null)::text from profiles where id = (select auth.uid())") == "true"
            ? null : Members.Fail(StoreMapWords.Said("business"), 403);

    private static IResult Busy(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers.RetryAfter = "3";
        return Members.Fail(StoreMapWords.Said("busy"), 503);
    }

    private static double? Number(HttpContext ctx, string key) =>
        double.TryParse(ctx.Request.Query[key].ToString(), NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var n) && double.IsFinite(n) ? n : null;
}
