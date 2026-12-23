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
/// checks too; the item is the admin log's target.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapQueue(IEndpointRouteBuilder app) => app.MapGet("/api/admin/queue", QueuePage);

    /// <summary>GET /api/admin/queue?kind=: every kind, or one.</summary>
    internal static Task<IResult> QueuePage(HttpContext ctx, Db db)
    {
        var kind = ctx.Request.Query["kind"].ToString().Trim();
        return AsAdminAsync(ctx, db, "queue", "select admin_queue($1::text)::text", [kind.Length is > 0 and <= 20 ? kind : null]);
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
