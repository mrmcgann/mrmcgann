using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Car ratings (migration 158): what's shown on cars' listings, how many for sale have a safety rating and the ones that
/// don't, and what a year's fuel is worked out on (GET /api/admin/car-ratings: admin_ratings(); 'car-ratings' { safety,
/// kmYear, prices }: admin_ratings_set()), and one listing's taken off when they're for something else, its seller told why,
/// or put back ('listing-ratings' { lotId, off, why }: admin_listing_ratings_set()).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapCarRatings(IEndpointRouteBuilder app) => app.MapGet("/api/admin/car-ratings", CarRatingsPage);

    internal static Task<IResult> CarRatingsPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "car-ratings", "select admin_ratings()::text", []);

    private static async Task<(int Status, JsonObject Answer)> CarRatingsActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (action == "listing-ratings")
        {
            if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
            if (b["off"] is not JsonValue v || !v.TryGetValue<bool>(out var off)) return Refuse(AdminActions.Word("ratingsDo"));
            var why = Js.Trim(b.Text("why") ?? "");
            if (off && why.EnumerateRunes().Count() is < 5 or > 300) return Refuse(AdminActions.Word("ratingsWhy"));
            var now = await db.ScalarAsync(who, "select admin_listing_ratings_set($1::bigint, $2::boolean, $3::text)::text", [lot, off, why], cancel);
            ForgetListing(ctx, lot);
            return Done(new JsonObject { ["ratings"] = JsonNode.Parse(now ?? "null"), ["note"] = AdminActions.Word(off ? "ratingsOff" : "ratingsOn") });
        }
        var p = new JsonObject();
        if (b["safety"] is JsonValue s && s.TryGetValue<bool>(out var on)) p["safety"] = on;
        if (b.Has("kmYear")) p["km_year"] = Js.String(b["kmYear"]);
        if (b["prices"] is JsonObject prices)
            p["prices"] = new JsonObject(prices.Take(20).Select((kv) => KeyValuePair.Create<string, JsonNode?>(kv.Key, JsonValue.Create(Js.String(kv.Value)))));
        var saved = await db.ScalarAsync(who, "select admin_ratings_set($1::jsonb)::text", [Db.Json(p.ToJsonString())], cancel);
        return Done(new JsonObject { ["ratings"] = JsonNode.Parse(saved ?? "null"), ["note"] = AdminActions.Word("ratingsSaved") });
    }
}
