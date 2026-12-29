using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Who comes back (migration 173), marketing's: how many members use Tyrebiter each week, what each month's joiners go on to
/// do, and whether buyers and sellers do it again, in totals worked out each night (GET /api/admin/customers?g=: everyone, or
/// one group such as "src:google", "state:QLD" or "as:business": admin_customers()), and the same as a spreadsheet
/// (GET /api/admin-export/customers: admin_customers_csv(), in the admin log). Never who, and nothing about fewer than 20.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapCustomers(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/customers", CustomersPage);
        app.MapGet("/api/admin-export/customers", CustomersExport);
    }

    internal static Task<IResult> CustomersPage(HttpContext ctx, Db db)
    {
        var group = ctx.Request.Query["g"].ToString();
        return AsAdminAsync(ctx, db, "customers", "select admin_customers($1::text)::text", [group.Length <= 80 ? group : ""]);
    }

    internal static async Task<IResult> CustomersExport(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "customers");
        if (refused is not null) return refused;
        var sheet = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_customers_csv()::text", [], ctx.RequestAborted) ?? "null") as JsonObject;
        await AuditAsync(ctx, db, who.Value.UserId, "export customers", null, new JsonObject(), "ok");
        return Sheets.File(ctx, sheet);
    }
}
