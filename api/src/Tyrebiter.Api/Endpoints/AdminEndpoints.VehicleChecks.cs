using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Vehicle checks (migrations 159 and 160): whether background checks and history reports are on, and why not when they aren't,
/// what the supplier charges us for each, every price against what the checks built into it cost, what's been asked for and
/// sold, and who there is to book with (GET /api/admin/vehicle-checks: admin_vehicle_checks()); 'vehicle-costs' { records,
/// owing, report, dry }: what each costs us, checked first (dry), which says the prices that wouldn't cover them
/// (admin_vehicle_costs()); 'vehicle-switch' { what: checks | reports, on } (admin_vehicle_switch()). Value my car (migration 161)
/// is here too: its page (what: value), its place in the menus before enough models can be priced (value_show), and valuing by
/// number plate (plates), with what the valuer charges and the most to spend on it in a month (value, value_month).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapVehicleChecks(IEndpointRouteBuilder app) => app.MapGet("/api/admin/vehicle-checks", VehicleChecksPage);

    internal static Task<IResult> VehicleChecksPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "vehicle-checks", "select admin_vehicle_checks()::text", []);

    private static async Task<(int Status, JsonObject Answer)> VehicleActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (action == "vehicle-switch")
        {
            bool? on = b["on"] is JsonValue v && v.TryGetValue<bool>(out var given) ? given : null;
            var page = await db.ScalarAsync(who, "select admin_vehicle_switch($1, $2::boolean)::text", [b.Text("what"), on], cancel);
            ctx.RequestServices.GetRequiredService<VehicleState>().Forget();
            return Done(new JsonObject { ["page"] = JsonNode.Parse(page ?? "null"), ["note"] = AdminActions.Word(b.Text("what") == "value_show" ? on == true ? "valueShown" : "valueWaits" : on == true ? "vehicleOn" : "vehicleOff") });
        }
        var p = new JsonObject();
        foreach (var k in (string[])["records", "owing", "report", "value", "value_month"])
            if (b[k] is { } cost) p[k] = Js.Trim(Js.String(cost));
        var dry = b.Truthy("dry");
        var said = await db.ScalarAsync(who, "select admin_vehicle_costs($1::jsonb, $2)::text", [Db.Json(p.ToJsonString()), dry], cancel);
        if (dry) return Done(new JsonObject { ["check"] = JsonNode.Parse(said ?? "null") });
        ctx.RequestServices.GetRequiredService<VehicleState>().Forget();
        return Done(new JsonObject { ["check"] = JsonNode.Parse(said ?? "null"), ["note"] = AdminActions.Word("vehicleCosts") });
    }
}
