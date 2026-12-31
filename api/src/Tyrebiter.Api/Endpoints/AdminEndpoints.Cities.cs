using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The backup city (migration 179; Cities/Mover.cs moves everyone): GET /api/admin/backup-city (admin_city(): which city's in charge, the last
/// look at the other one, a move that's going, those before, and every backup; with what's set up here), and an owner's actions 'city-move'
/// { to, why } and 'city-cancel'. As the admin, so the database checks too; the job that does it is sent for straight away, in the city they're going
/// to, and by the clock's next minute if that didn't reach it.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapCities(IEndpointRouteBuilder app) => app.MapGet("/api/admin/backup-city", CityPage);

    private static string WithCities(HttpContext ctx, string? page)
    {
        var o = JsonNode.Parse(page ?? "null") as JsonObject ?? [];
        var city = ctx.RequestServices.GetRequiredService<IOptions<CityOptions>>().Value;
        var ready = ctx.RequestServices.GetRequiredService<ICityStart>().Ready;
        var two = city.Here.Length > 0;
        o["set"] = new JsonObject
        {
            ["two"] = two, ["standby"] = two && city.Standby, ["copies"] = two && city.Copies, ["sealed"] = ready && city.Sealed, ["restores"] = ready && city.Restores, ["ready"] = ready,
            ["cities"] = new JsonArray([.. (two ? city.Regions.Keys : city.Regions.Keys.Take(1)).Select((c) => (JsonNode)c)]),
        };
        return o.ToJsonString();
    }

    internal static async Task<IResult> CityPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "backup-city");
        if (refused is not null) return refused;
        return Edge.Json(WithCities(ctx, await db.ScalarAsync(who!.Value, "select admin_city()::text", [], ctx.RequestAborted)));
    }

    private static async Task<(int Status, JsonObject Answer)> CityActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cities = ctx.RequestServices.GetRequiredService<CityStarter>();
        string? page;
        if (action == "city-move")
        {
            // (nothing would ever come and do it)
            if (!cities.Ready) return Refuse(AdminActions.Word("citiesOff"));
            page = await db.ScalarAsync(who, "select admin_city_move($1::text, $2::text)::text", [b.Text("to"), b.Text("why")], ctx.RequestAborted);
        }
        else page = await db.ScalarAsync(who, "select admin_city_cancel()::text", [], ctx.RequestAborted);
        cities.Kick();
        return Done(new JsonObject { ["page"] = JsonNode.Parse(WithCities(ctx, page)), ["note"] = AdminActions.Word(action == "city-move" ? "cityMoving" : "cityLetGo") });
    }
}
