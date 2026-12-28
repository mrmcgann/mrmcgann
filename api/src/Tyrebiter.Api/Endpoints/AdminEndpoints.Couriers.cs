using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Couriers (migration 162; register section 116): whether they can be booked, and why not; what goes on top of the courier's price, with what
/// that makes of some; what's been booked, month by month; and the bookings, those that need a hand first (GET /api/admin/couriers?show=trouble |
/// way: admin_couriers(); one at /api/admin/couriers/{id}: admin_courier()). 'courier' { bookingId, do: dealt | refund | extra | waive, note }
/// (admin_courier_do()) and 'courier-settings' { on, percent, least } (admin_courier_settings()).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapCouriers(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/couriers", CouriersPage);
        app.MapGet("/api/admin/couriers/{id:long}", CourierPage);
    }

    internal static Task<IResult> CouriersPage(HttpContext ctx, Db db) =>
        AsAdminAsync(ctx, db, "couriers", "select admin_couriers($1)::text", [ctx.Request.Query["show"].ToString() is "trouble" or "way" ? ctx.Request.Query["show"].ToString() : null]);

    internal static async Task<IResult> CourierPage(HttpContext ctx, long id, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "couriers");
        if (refused is not null) return refused;
        return await db.ScalarAsync(who!.Value, "select admin_courier($1)::text", [id], ctx.RequestAborted) is { Length: > 0 } json ? Edge.Json(json) : Members.Fail(CourierWords.Said("notFound"), 404);
    }

    private static async Task<(int Status, JsonObject Answer)> CourierActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (action == "courier-settings")
        {
            var p = new JsonObject();
            if (b.Has("on")) p["on"] = b["on"]?.DeepClone();
            foreach (var k in (string[])["percent", "least"])
                if (b.Has(k)) p[k] = double.IsFinite(b.Number(k)) && Js.Trim(Js.String(b[k])).Length > 0 ? b.Number(k) : "";
            var page = await db.ScalarAsync(who, "select admin_courier_settings($1::jsonb)::text", [Db.Json(p.ToJsonString())], cancel);
            ctx.RequestServices.GetRequiredService<VehicleState>().Forget();
            return Done(new JsonObject { ["page"] = JsonNode.Parse(page ?? "null"), ["note"] = AdminActions.Word("courierSettings") });
        }
        if (Js.Id(b.Number("bookingId")) is not (> 0 and var id)) return Refuse(AdminActions.Word("courierItem"), 404);
        var what = b.Text("do");
        if (what is not ("dealt" or "refund" or "extra" or "waive")) return Refuse(AdminActions.Word("courierDo"));
        if (Js.Trim(b.TextOrEmpty("note")).Length is < 5 or > 300) return Refuse(AdminActions.Word("courierWhy"));
        var one = await db.ScalarAsync(who, "select admin_courier_do($1, $2, $3)::text", [id, what, b.TextOrEmpty("note")], cancel);
        return Done(new JsonObject
        {
            ["courier"] = JsonNode.Parse(one ?? "null"),
            ["note"] = AdminActions.Word(what switch { "refund" => "courierRefund", "extra" => "courierExtra", "waive" => "courierWaive", _ => "courierDealt" }),
        });
    }
}
