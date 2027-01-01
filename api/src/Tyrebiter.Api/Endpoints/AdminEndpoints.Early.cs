using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Early warning (migration 180): GET /api/admin/early-warning (admin_early(): what people do here and how much of it works, our own rounds,
/// what's going to run out, the parts that can be turned off and why things went wrong; with the names of what people do and what's set up
/// here), and the actions 'kept-date' { do: save | done | remove, dateId, what, dueOn, every, note }, 'switch' { part, on, why }, 'cause-again'
/// { incidentId } and 'cause-verdict' { causeId, verdict, note }. As the admin, so the database checks too. Why a problem might have
/// happened is on On call as well (<see cref="CauseOfAsync"/>).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapEarly(IEndpointRouteBuilder app) => app.MapGet("/api/admin/early-warning", EarlyPage);

    internal static async Task<IResult> EarlyPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "early-warning");
        return refused ?? Edge.Json((await EarlyDocAsync(ctx, db, who!.Value)).ToJsonString());
    }

    private static async Task<JsonObject> EarlyDocAsync(HttpContext ctx, Db db, Caller who)
    {
        var o = JsonNode.Parse(await db.ScalarAsync(who, "select admin_early()::text", [], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        var here = ctx.RequestServices;
        o["names"] = new JsonArray([.. JourneyList.All.Select((j) => (JsonNode)new JsonObject { ["key"] = j.Key, ["name"] = j.Name, ["how"] = j.Follows ? "follows" : j.More ? "more" : "done" })]);
        o["set"] = new JsonObject
        {
            ["on"] = here.GetRequiredService<EarlyWarning>().On, ["claude"] = here.GetRequiredService<IClaudeChat>().Ready, ["logs"] = here.GetRequiredService<ILogs>().Ready, ["code"] = here.GetRequiredService<IGitHub>().Connected,
            ["most"] = here.GetRequiredService<IOptions<CauseOptions>>().Value.MostADay,
        };
        return o;
    }

    /// <summary>Why a problem might have happened, as far as it's been worked out (admin_incident_cause()), or null.</summary>
    private static async Task<JsonNode?> CauseOfAsync(HttpContext ctx, Db db, Caller who, JsonNode? incident) =>
        incident?["id"] is { } id && long.TryParse(id.ToString(), out var n) ? JsonNode.Parse(await db.ScalarAsync(who, "select admin_incident_cause($1::bigint)::text", [n], ctx.RequestAborted) ?? "null") : null;

    private static async Task<(int Status, JsonObject Answer)> EarlyActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        switch (action)
        {
            case "kept-date":
            {
                var id = WholeNumber(b["dateId"]);
                var what = b.Text("do");
                if (what == "save")
                {
                    var p = new JsonObject { ["what"] = b.Text("what"), ["due_on"] = b.Text("dueOn"), ["every"] = b.Text("every") is { Length: > 0 } every ? every : "year", ["note"] = b.Text("note") };
                    if (id is not null) p["id"] = id;
                    await db.ScalarAsync(who, "select admin_kept_date_save($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted);
                }
                else if (id is null || what is not ("done" or "remove")) return Refuse(AdminActions.Word("keptDateDo"));
                else await db.ScalarAsync(who, what == "done" ? "select admin_kept_date_done($1::bigint)::text" : "select admin_kept_date_remove($1::bigint)::text", [id], ctx.RequestAborted);
                return await DoneAsync(what == "save" ? "keptDateSaved" : what == "done" ? "keptDateDone" : "keptDateGone");
            }
            case "switch":
            {
                if (b["on"] is not JsonValue v || v.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return Refuse(AdminActions.Word("switchWhich"));
                var on = v.GetValueKind() == JsonValueKind.True;
                await db.ScalarAsync(who, "select admin_switch($1::text, $2::boolean, $3::text)::text", [b.Text("part"), on, b.Text("why")], ctx.RequestAborted);
                // (this server hears at once, the others in a few seconds)
                await ctx.RequestServices.GetRequiredService<Switches>().LookAsync();
                if (b.Text("part") is { } part) ctx.RequestServices.GetRequiredService<Settings>().Forget(part);
                return await DoneAsync(on ? "switchedOn" : "switchedOff");
            }
            case "cause-again":
            {
                if (WholeNumber(b["incidentId"]) is not { } incident) return Refuse(AdminActions.Word("incidentItem"), 404);
                var cause = await db.ScalarAsync(who, "select admin_cause_again($1::bigint)::text", [incident], ctx.RequestAborted);
                return Done(new JsonObject { ["cause"] = JsonNode.Parse(cause ?? "null"), ["note"] = AdminActions.Word("causeAgain") });
            }
            default:
            {
                if (WholeNumber(b["causeId"]) is not { } id) return Refuse(AdminActions.Word("incidentItem"), 404);
                var cause = await db.ScalarAsync(who, "select admin_cause_verdict($1::bigint, $2::text, $3::text)::text", [id, b.Text("verdict"), b.Text("note")], ctx.RequestAborted);
                return Done(new JsonObject { ["cause"] = JsonNode.Parse(cause ?? "null"), ["note"] = AdminActions.Word("causeVerdict") });
            }
        }

        async Task<(int, JsonObject)> DoneAsync(string word) => Done(new JsonObject { ["page"] = await EarlyDocAsync(ctx, db, who), ["note"] = AdminActions.Word(word) });
    }
}
