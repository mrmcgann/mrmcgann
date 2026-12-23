using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The automatic checks (migration 98): a listing's for its staff page (GET /api/admin/listings/{id}/checks:
/// admin_screen_checks(): the one that counts now, the earlier ones, and its questions' that are waiting on a person),
/// and what staff say about one ('screen' { do: "clear" | "again", checkId, note }: "Looks fine", with what they checked,
/// admin_screen_clear(); "Check again", admin_screen_again()). As the admin, so the database checks too; the check is
/// the admin log's target.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapChecks(IEndpointRouteBuilder app) => app.MapGet("/api/admin/listings/{id:long}/checks", ChecksPage);

    /// <summary>GET /api/admin/listings/{id}/checks.</summary>
    internal static Task<IResult> ChecksPage(HttpContext ctx, Db db, long id) => AsAdminAsync(ctx, db, "listings", "select admin_screen_checks($1)::text", [id]);

    private static async Task<(int Status, JsonObject Answer)> ScreenActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(Js.StringToNumber(Js.String(b["checkId"]))) is not { } id || id <= 0) return Refuse(AdminActions.Word("screenItem"), 404);
        var r = b.Text("do") switch
        {
            "clear" => await db.ScalarAsync(who, "select admin_screen_clear($1, $2)::text", [id, b.Text("note")], ctx.RequestAborted),
            "again" => await db.ScalarAsync(who, "select admin_screen_again($1)::text", [id], ctx.RequestAborted),
            _ => null,
        };
        return r is null ? Refuse(AdminActions.Word("screenDo")) : Done(new JsonObject { ["check"] = JsonNode.Parse(r) });
    }
}
