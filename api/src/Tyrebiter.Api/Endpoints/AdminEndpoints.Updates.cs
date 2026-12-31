using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Updates (migration 178; Updates/Updater.cs puts them up): GET /api/admin/updates (admin_updates(): what everyone's on, the one going
/// up, the one waiting, whether they're on hold and the ones before; with whether the updater's set up here, ready, and the version of the
/// server that answered) and /api/admin/updates/{id} (admin_update(): one, with what happened and what each version answered), with the
/// actions 'update-hold' { on, why }, 'update-now' { updateId, why } and 'update-undo' { updateId, why }. As the admin, so the database
/// checks too; the updater's sent for straight away, and by the clock's next minute if that didn't reach it.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapUpdates(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/updates", UpdatesPage);
        app.MapGet("/api/admin/updates/{id:long}", UpdatePage);
    }

    private static string WithUpdater(HttpContext ctx, string? page)
    {
        var o = JsonNode.Parse(page ?? "null") as JsonObject ?? [];
        o["ready"] = ctx.RequestServices.GetRequiredService<IUpdateStart>().Ready;
        o["version"] = ErrorReports.ReleaseOf(ctx.RequestServices.GetRequiredService<IConfiguration>());
        return o.ToJsonString();
    }

    internal static async Task<IResult> UpdatesPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "updates");
        if (refused is not null) return refused;
        return Edge.Json(WithUpdater(ctx, await db.ScalarAsync(who!.Value, "select admin_updates()::text", [], ctx.RequestAborted)));
    }

    internal static async Task<IResult> UpdatePage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "updates");
        if (refused is not null) return refused;
        try
        {
            return Edge.Json(await db.ScalarAsync(who!.Value, "select admin_update($1::bigint)::text", [id], ctx.RequestAborted));
        }
        catch (Npgsql.PostgresException e) when (e.SqlState == "P0001")
        {
            return Results.Json(new JsonObject { ["error"] = ErrorWords.Friendly(e.MessageText).Text }, statusCode: 404);
        }
    }

    private static async Task<(int Status, JsonObject Answer)> UpdateActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        string? page;
        string note;
        if (action == "update-hold")
        {
            var on = b["on"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.True;
            page = await db.ScalarAsync(who, "select admin_update_hold($1, $2::text)::text", [on, b.Text("why")], ctx.RequestAborted);
            note = AdminActions.Word(on ? "updatesHeld" : "updatesLetGo");
        }
        else
        {
            if (WholeNumber(b["updateId"]) is not { } id) return Refuse(AdminActions.Word("updateItem"), 404);
            var undo = action == "update-undo";
            page = await db.ScalarAsync(who, undo ? "select admin_update_undo($1::bigint, $2::text)::text" : "select admin_update_now($1::bigint, $2::text)::text", [id, b.Text("why")], ctx.RequestAborted);
            note = AdminActions.Word(undo ? "updateUndone" : "updateNow");
        }
        ctx.RequestServices.GetRequiredService<UpdateStarter>().Kick();
        return Done(new JsonObject { ["page"] = JsonNode.Parse(WithUpdater(ctx, page)), ["note"] = note });
    }
}
