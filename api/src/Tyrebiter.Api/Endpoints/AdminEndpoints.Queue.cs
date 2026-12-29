using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The queue (migration 97): everything members are waiting on our team for, most urgent first, each by the time we told
/// them (GET /api/admin/queue?kind=: admin_queue(), what's ready first, then what's waiting on a member, with the counts
/// for each kind and who's on each). Staff say they're on one, take one over, or let it go ('queue' { do: "take" |
/// "release", queueItem: "kind:id", force }: admin_queue_take(), admin_queue_release()). As the admin, so the database
/// checks too; the item is the admin log's target. Each item about a member carries the notes pinned to the top of
/// their page (migration 129: member_notes_pinned(), asked as the server once the caller's roles are checked), so
/// whoever deals with it reads them first. How long members waited once things were dealt with is GET /api/admin/waits
/// (migration 171: queue_waits, kept by the clock's sweep each minute, without whose they were).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapQueue(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/queue", QueuePage);
        app.MapGet("/api/admin/waits", WaitsPage);
        app.MapGet("/api/admin-export/waits", WaitsExport);
    }

    /// <summary>GET /api/admin/waits?days=28|91|364: how long the kinds this person deals with have waited, and whether it was on time (admin_waits()).</summary>
    internal static Task<IResult> WaitsPage(HttpContext ctx, Db db) =>
        AsAdminAsync(ctx, db, "waits", "select admin_waits($1::int)::text", [int.TryParse(ctx.Request.Query["days"].ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var days) ? days : null]);

    /// <summary>GET /api/admin-export/waits: every month we've kept, kind by kind, as a spreadsheet (admin_waits_csv()). Only times and how many: never who.</summary>
    internal static async Task<IResult> WaitsExport(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "waits");
        if (refused is not null) return refused;
        await AuditAsync(ctx, db, who!.Value.UserId, "export waits", null, new JsonObject(), "ok");
        return Sheets.File(ctx, JsonNode.Parse(await db.ScalarAsync(who.Value, "select admin_waits_csv()::text", ct: ctx.RequestAborted) ?? "null") as JsonObject);
    }

    /// <summary>GET /api/admin/queue?kind=: every kind, or one, each item about a member with its pinned notes.</summary>
    internal static async Task<IResult> QueuePage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "queue");
        if (refused is not null) return refused;
        var kind = ctx.Request.Query["kind"].ToString().Trim();
        var page = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_queue($1::text)::text", [kind.Length is > 0 and <= 20 ? kind : null], ctx.RequestAborted) ?? "null");
        if (page?["items"] is not JsonArray items) return Edge.Json(page?.ToJsonString() ?? "null");
        var members = items.Select((x) => Guid.TryParse(Js.String(x?["who"]?["id"]), out var g) ? g : (Guid?)null).OfType<Guid>().Distinct().ToArray();
        if (members.Length > 0
            && JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select member_notes_pinned($1::uuid[])::text", [members], ctx.RequestAborted) ?? "{}") is JsonObject pins)
        {
            foreach (var x in items)
                if (x is JsonObject item && item["who"]?["id"] is JsonValue id && pins[Js.String(id)] is JsonNode notes) item["pinned"] = notes.DeepClone();
        }
        return Edge.Json(page.ToJsonString());
    }

    private static async Task<(int Status, JsonObject Answer)> QueueActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        // "kind:id", as the page sends it and the admin log keeps it
        var key = b.Text("queueItem") ?? "";
        var cut = key.IndexOf(':', StringComparison.Ordinal);
        if (cut < 1 || cut == key.Length - 1 || key.Length > 80) return Refuse(AdminActions.Word("queueItem"), 404);
        var (kind, item) = (key[..cut], key[(cut + 1)..]);
        var r = b.Text("do") switch
        {
            "take" => await db.ScalarAsync(who, "select admin_queue_take($1::text, $2::text, $3)::text", [kind, item, IsTrue(b["force"])], ctx.RequestAborted),
            "release" => await db.ScalarAsync(who, "select admin_queue_release($1::text, $2::text)::text", [kind, item], ctx.RequestAborted),
            _ => null,
        };
        return r is null ? Refuse(AdminActions.Word("queueDo")) : Done(new JsonObject { ["queue"] = JsonNode.Parse(r) });
    }
}
