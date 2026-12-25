using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// API applications (migration 140), for tech: the list, those waiting first (GET /api/admin/api-apps?status=:
/// admin_api_apps()), one of them (GET /api/admin/api-apps/{id}: admin_api_app()), and our decision on one ('api-app'
/// { appId, do: approve | decline | suspend | reinstate, note }: admin_api_app_decide(), its business told). As the admin,
/// so the database checks too.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapApiApps(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/api-apps", ApiAppsPage);
        app.MapGet("/api/admin/api-apps/{id:long}", ApiAppPage);
    }

    /// <summary>GET /api/admin/api-apps?status=waiting|approved|declined|suspended (none: all).</summary>
    internal static Task<IResult> ApiAppsPage(HttpContext ctx, Db db) =>
        AsAdminAsync(ctx, db, "api-apps", "select admin_api_apps($1::text)::text",
            [ctx.Request.Query["status"].ToString() is "waiting" or "approved" or "declined" or "suspended" ? ctx.Request.Query["status"].ToString() : ""]);

    /// <summary>GET /api/admin/api-apps/{id}: one application, or 404 in its words.</summary>
    internal static async Task<IResult> ApiAppPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "api-apps");
        if (refused is not null) return refused;
        try
        {
            return Edge.Json(await db.ScalarAsync(who!.Value, "select admin_api_app($1::bigint)::text", [id], ctx.RequestAborted) ?? "null");
        }
        catch (Npgsql.PostgresException e) when (e.MessageText.StartsWith("api_app:", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = ErrorWords.Friendly(e.MessageText).Text }, statusCode: 404);
        }
    }

    /// <summary>'api-app': approved, declined, suspended or set going again, saying how it was checked or why.</summary>
    private static async Task<(int Status, JsonObject Answer)> ApiAppActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(b.Number("appId")) is not { } app || app <= 0) return Refuse(AdminActions.Word("apiAppItem"), 404);
        var step = b.Text("do");
        if (step is not ("approve" or "decline" or "suspend" or "reinstate")) return Refuse(AdminActions.Word("apiAppDo"));
        var json = await db.ScalarAsync(who, "select admin_api_app_decide($1::bigint, $2::text, $3::text)::text",
            [app, step, AskWords.CutText(Or(b, "note"), 300)], ctx.RequestAborted);
        ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
        var note = step switch { "approve" => "apiApproved", "decline" => "apiDeclined", "suspend" => "apiSuspended", _ => "apiReinstated" };
        return Done(new JsonObject { ["app"] = JsonNode.Parse(json ?? "null"), ["note"] = AdminActions.Word(note) });
    }
}
