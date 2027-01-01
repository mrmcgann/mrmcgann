using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Alarms, and the doors our team can shut in a hurry (migration 184; Security/Alarms.cs): GET /api/admin/alarms (admin_alarms(): what's gone off,
/// what the last ones were, each door and who can shut it, and how many wrong passwords are being tried), with the actions 'alarm-close'
/// { alarmId, note } (what it was), 'door' { door, open, why } (shut by anyone whose role includes it, opened only by an owner; 'everyone' logs
/// everybody out but whoever pressed it), 'account-lock' { userId, why } (a member rings to say somebody's in their account) and
/// 'account-lock-seen' { lockId, note } (what we found). As whoever pressed it, so the database checks too; this server hears at once, and
/// the others within a second.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapAlarms(IEndpointRouteBuilder app) => app.MapGet("/api/admin/alarms", AlarmsPage);

    internal static async Task<IResult> AlarmsPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "alarms");
        if (refused is not null) return refused;
        return Edge.Json(await db.ScalarAsync(who!.Value, "select admin_alarms()::text", [], ctx.RequestAborted));
    }

    private static async Task<(int Status, JsonObject Answer)> AlarmActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var everyServer = ctx.RequestServices.GetRequiredService<EndedSessions>();
        // (finance can stop cash-outs, and sees no more of it than that they're stopped)
        JsonNode? Seen(string? page) => StaffRoles.CanOpen(who.Roles, "alarms") ? JsonNode.Parse(page ?? "null") : null;
        switch (action)
        {
            case "alarm-close":
            {
                if (WholeNumber(b["alarmId"]) is not { } alarm) return Refuse(AdminActions.Word("alarmItem"), 404);
                var page = await db.ScalarAsync(who, "select admin_alarm_close($1::bigint, $2::text)::text", [alarm, b.Text("note")], ctx.RequestAborted);
                return Done(new JsonObject { ["page"] = Seen(page), ["note"] = AdminActions.Word("alarmClosed") });
            }
            case "door":
            {
                var door = b.TextOrEmpty("door");
                var open = IsTrue(b["open"]);
                if (door.Length == 0 || !(open || b.IsFalse("open"))) return Refuse(AdminActions.Word("doorWhich"));
                var page = await db.ScalarAsync(who, "select admin_door($1::text, $2::boolean, $3::text)::text", [door, open, b.Text("why")], ctx.RequestAborted);
                await everyServer.LookAsync();
                ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
                if (door != "everyone") return Done(new JsonObject { ["page"] = Seen(page), ["note"] = AdminActions.Word(open ? "doorOpen" : "doorShut") });
                // (nobody's token is taken from now on: this is only the writing down of it, which the clock finishes if this server doesn't)
                ctx.RequestServices.GetRequiredService<Alarms>().WriteDownEveryoneOut();
                return Done(new JsonObject { ["page"] = Seen(page), ["note"] = AdminActions.Word("doorEveryone") });
            }
            case "account-lock":
            {
                if (!Guid.TryParse(Js.String(b["userId"]), out var member)) return Refuse(AdminActions.Word("lockWho"), 404);
                var said = JsonNode.Parse(await db.ScalarAsync(who, "select admin_account_lock($1::uuid, $2::text)::text", [member, b.Text("why")], ctx.RequestAborted) ?? "{}");
                await everyServer.LookAsync();
                ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
                return Done(new JsonObject { ["note"] = AdminActions.Word(Js.Number(said?["held"]) > 0 ? "lockHeld" : "lockDone"), ["locks"] = await LocksOfAsync(db, who, member, ctx.RequestAborted) });
            }
            default:
            {
                if (WholeNumber(b["lockId"]) is not { } one) return Refuse(AdminActions.Word("lockWho"), 404);
                var said = JsonNode.Parse(await db.ScalarAsync(who, "select admin_account_lock_seen($1::bigint, $2::text)::text", [one, b.Text("note")], ctx.RequestAborted) ?? "{}");
                return Done(new JsonObject { ["note"] = AdminActions.Word("lockSeen"), ["locks"] = Guid.TryParse((string?)said?["user"], out var member) ? await LocksOfAsync(db, who, member, ctx.RequestAborted) : null });
            }
        }
    }

    private static async Task<JsonNode?> LocksOfAsync(Db db, Caller who, Guid member, CancellationToken ct) =>
        JsonNode.Parse(await db.ScalarAsync(who, "select admin_account_locks($1::uuid)::text", [member], ct) ?? "null");
}
