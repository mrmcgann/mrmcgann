using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// On call and the status page (migration 101). GET /api/admin/on-call (admin_oncall(): who's on call now, the rota, the
/// team, the problem that's open and the last 30 days) and /api/admin/on-call/{id} (admin_incident(): one problem), with
/// the actions 'oncall-shift' { do: "add" | "end" | "delete", shiftId, staffId, role, from, to } (admin_oncall_shift())
/// and 'incident-ack' { incidentId } ("I'm on it": admin_incident_ack()). GET /api/admin/site-status (admin_status(): the
/// posts, the closes moved, the problem a post can be about), with 'status-post' { do: "post" | "update", postId, kind,
/// title, parts, impact, status, body, starts, ends, incident } (admin_status_post()) and 'extend-closing' { from, to,
/// hours, reason, why, postId, dry } (admin_extend_closing()). As the admin, so the database checks too. The page kept
/// apart from the site (status.&lt;domain&gt;, Services/StatusSite.cs): the site-status page's 'apart' (its address, when
/// it was last written, a notice staff put up from GitHub), 'status-notice' { do: "remove" } to take one down, and each
/// post, update and closes moved sent there straight away. The outside watcher (WatchEndpoints.cs): the on-call page's
/// 'watcher'.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapOnCall(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/on-call", OnCallPage);
        app.MapGet("/api/admin/on-call/{id:long}", IncidentPage);
        app.MapGet("/api/admin/site-status", SiteStatusPage);
    }

    /// <summary>
    /// GET /api/admin/on-call: admin_oncall(), and 'watcher': the outside watcher (GitHub, register section 57) as the site
    /// last heard from it: whether its secret is here (set), and when it last checked in and what it said (the mark
    /// 'watcher', watch_check_in(): what it saw, whether it can text and read replies, the round it's on or the last one;
    /// never its code), or null before; and 'replies' (register section 58): whether a reply to an on-call text can come
    /// back here (set), and when one last did, or was last turned away (the mark 'oncall_reply'); and 'waiting': what's
    /// failing that nobody's told of until the morning (oncall_waiting()).
    /// </summary>
    internal static async Task<IResult> OnCallPage(HttpContext ctx, Db db, IOptions<WatchOptions> watch, MessageOptions messages)
    {
        var (who, refused) = await GateAsync(ctx, db, "on-call");
        if (refused is not null) return refused;
        var page = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_oncall()::text", [], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        var marks = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
            "select jsonb_build_object('watcher', (select jsonb_build_object('at', at, 'value', value) from health_marks where key = 'watcher'), "
            + "'reply', (select value from health_marks where key = 'oncall_reply'), 'waiting', oncall_waiting())::text", [], ctx.RequestAborted) ?? "null") as JsonObject;
        var mark = marks?["watcher"] as JsonObject;
        // the watcher's code stays with the site (a reply it gets with it is answered there); it's never shown
        var value = mark?["value"]?.DeepClone();
        if (value is JsonObject v) v.Remove("code");
        page["watcher"] = new JsonObject { ["set"] = watch.Value.Ready, ["at"] = mark?["at"]?.DeepClone(), ["value"] = value };
        // replying to say you're on it (register section 58): whether a reply can come back here, and when one last did,
        // or was last turned away (Twilio's signature didn't match)
        var reply = marks?["reply"] as JsonObject;
        page["replies"] = new JsonObject { ["set"] = messages.RepliesReady, ["last"] = reply?["last"]?.DeepClone(), ["refused"] = reply?["refused"]?.DeepClone() };
        page["waiting"] = marks?["waiting"]?.DeepClone() ?? new JsonArray();
        if (page["open"] is JsonObject open) open["cause"] = await CauseOfAsync(ctx, db, who.Value, open);
        return Edge.Json(page.ToJsonString());
    }

    /// <summary>
    /// GET /api/admin/site-status: admin_status(), and 'apart': the page kept apart from the site (ready, url, when
    /// status.json was last written there, and a notice staff put up from GitHub, or unread when it couldn't be read).
    /// </summary>
    internal static async Task<IResult> SiteStatusPage(HttpContext ctx, Db db, StatusSite statusSite)
    {
        var (who, refused) = await GateAsync(ctx, db, "site-status");
        if (refused is not null) return refused;
        var page = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_status()::text", [], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        var apart = new JsonObject { ["ready"] = statusSite.Ready, ["url"] = statusSite.Url, ["updated"] = null, ["notice"] = null };
        if (statusSite.Ready)
        {
            try
            {
                apart["updated"] = await statusSite.UpdatedAsync(ctx.RequestAborted);
                apart["notice"] = await statusSite.NoticeAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is Google.GoogleApiException or HttpRequestException or IOException)
            {
                apart["unread"] = true;
            }
        }
        page["apart"] = apart;
        // auctions that get more time by themselves when nobody can bid, and the companies that aren't answering (migration 176)
        var outages = JsonNode.Parse(await db.ScalarAsync(who.Value, "select admin_outages()::text", [], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        foreach (var x in (outages["away"] as JsonArray ?? []).OfType<JsonObject>())
            if (OutsideWords.Of((string?)x["company"]) is { } c) (x["name"], x["stops"]) = (c.Name, c.Stops);
        page["outages"] = outages;
        return Edge.Json(page.ToJsonString());
    }

    /// <summary>'outages' { on }: whether auctions get more time by themselves when nobody could bid (migration 176).</summary>
    private static async Task<(int Status, JsonObject Answer)> OutagesAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (b["on"] is not System.Text.Json.Nodes.JsonValue v || v.GetValueKind() is not (System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False)) return Refuse(AdminActions.Word("outagesHow"));
        var on = v.GetValueKind() == System.Text.Json.JsonValueKind.True;
        await db.ScalarAsync(who, "select admin_outages_set($1)::text", [on], ctx.RequestAborted);
        return Done(new JsonObject { ["note"] = AdminActions.Word(on ? "outagesOn" : "outagesOff") });
    }

    private static async Task<(int Status, JsonObject Answer)> StatusNoticeAsync(HttpContext ctx, Body b)
    {
        if (b.Text("do") != "remove") return Refuse(AdminActions.Word("noticeDo"));
        var statusSite = ctx.RequestServices.GetRequiredService<StatusSite>();
        if (!statusSite.Ready) return Refuse(AdminActions.Word("noticeOff"));
        try
        {
            await statusSite.RemoveNoticeAsync(ctx.RequestAborted);
        }
        catch (Exception e) when (e is Google.GoogleApiException or HttpRequestException or IOException)
        {
            return Refuse(AdminActions.Word("noticeFailed"), 502);
        }
        return Done(new JsonObject { ["note"] = AdminActions.Word("noticeRemoved") });
    }

    /// <summary>GET /api/admin/on-call/{id}: one problem, with why it might have happened (migration 180), or 404.</summary>
    internal static async Task<IResult> IncidentPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "on-call");
        if (refused is not null) return refused;
        var json = await db.ScalarAsync(who!.Value, "select admin_incident($1::bigint)::text", [id], ctx.RequestAborted);
        if (JsonNode.Parse(json ?? "null") is not JsonObject one) return Results.Json(new JsonObject { ["error"] = AdminActions.Word("incidentItem") }, statusCode: 404);
        one["cause"] = await CauseOfAsync(ctx, db, who.Value, one);
        return Edge.Json(one.ToJsonString());
    }

    /// <summary>An instant the page sent ("2026-12-23T09:00:00+10:00"), in UTC as Npgsql writes it, or null.</summary>
    private static DateTimeOffset? Instant(JsonNode? v) =>
        v is JsonValue j && j.TryGetValue<string>(out var s) && s.Length <= 40
            && DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out var at) ? at.ToUniversalTime() : null;

    /// <summary>A whole number the page sent (a number, or its digits), or null.</summary>
    private static long? WholeNumber(JsonNode? v)
    {
        var n = Js.Number(v);
        return double.IsFinite(n) && n == Math.Truncate(n) && n is >= 1 and <= 1e12 ? (long)n : null;
    }

    private static async Task<(int Status, JsonObject Answer)> ShiftActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        string? r;
        switch (b.Text("do"))
        {
            case "add":
            {
                if (!Guid.TryParse(Js.String(b["staffId"]), out var staff)) return Refuse(AdminActions.Word("shiftWho"));
                var (from, to) = (Instant(b["from"]), Instant(b["to"]));
                if (from is null || to is null) return Refuse(AdminActions.Word("shiftTimes"));
                r = await db.ScalarAsync(who, "select admin_oncall_shift('add', null, $1::uuid, $2::text, $3, $4)::text",
                    [staff, b.Text("role") ?? "", from.Value, to.Value], ctx.RequestAborted);
                return Done(new JsonObject { ["shift"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("shiftAdded") });
            }
            case "end" or "delete":
            {
                if (WholeNumber(b["shiftId"]) is not { } id) return Refuse(AdminActions.Word("shiftItem"), 404);
                var op = b.Text("do")!;
                r = await db.ScalarAsync(who, "select admin_oncall_shift($1::text, $2::bigint)::text", [op, id], ctx.RequestAborted);
                return Done(new JsonObject { ["shift"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word(op == "end" ? "shiftEnded" : "shiftRemoved") });
            }
            default:
                return Refuse(AdminActions.Word("shiftDo"));
        }
    }

    private static async Task<(int Status, JsonObject Answer)> IncidentAckAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (WholeNumber(b["incidentId"]) is not { } id) return Refuse(AdminActions.Word("incidentItem"), 404);
        var r = await db.ScalarAsync(who, "select admin_incident_ack($1::bigint)::text", [id], ctx.RequestAborted);
        return Done(new JsonObject { ["incident"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("incidentAck") });
    }

    private static readonly string[] PostKeys = ["do", "postId", "kind", "title", "parts", "impact", "status", "body", "starts", "ends", "incident"];

    private static async Task<(int Status, JsonObject Answer)> StatusPostAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        var op = b.Text("do");
        if (op is not ("post" or "update")) return Refuse(AdminActions.Word("statusDo"));
        // only what a post is made of goes to the database, which checks each
        var p = new JsonObject();
        foreach (var k in PostKeys)
        {
            if (b[k] is { } v) p[k] = v.DeepClone();
        }
        var r = await db.ScalarAsync(who, "select admin_status_post($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted);
        ctx.RequestServices.GetRequiredService<StatusSite>().Kick();
        return Done(new JsonObject { ["post"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word(op == "post" ? "statusPosted" : "statusUpdated") });
    }

    private static async Task<(int Status, JsonObject Answer)> ExtendClosingAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        var (from, to, hours) = (Instant(b["from"]), Instant(b["to"]), WholeNumber(b["hours"]));
        if (from is null || to is null || hours is null or > 1000) return Refuse(AdminActions.Word("extendTimes"));
        var dry = !(b["dry"] is JsonValue d && d.GetValueKind() == System.Text.Json.JsonValueKind.False);
        var r = await db.ScalarAsync(who, "select admin_extend_closing($1, $2, $3::int, $4::text, $5::text, $6::bigint, $7)::text",
            [from.Value, to.Value, (int)hours.Value, b.Text("reason") ?? "", b.Text("why") ?? "", WholeNumber(b["postId"]), dry], ctx.RequestAborted);
        var answer = JsonNode.Parse(r ?? "null");
        var done = new JsonObject { ["extend"] = answer };
        if (!dry)
        {
            done["note"] = AdminActions.ExtendedNote(answer);
            // the post it was said on, on the page kept apart too
            ctx.RequestServices.GetRequiredService<StatusSite>().Kick();
        }
        return Done(done);
    }
}
