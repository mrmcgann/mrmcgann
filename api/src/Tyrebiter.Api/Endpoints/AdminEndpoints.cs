using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The staff tools, part 1 (src/app/api/admin and the admin pages' data): Site health (the checks, the errors, the
/// one-press fixes, Claude Code's fixes and Ask Claude), Insights and SEO, and the admin actions that go with them. The
/// database decides who may use them (admin_access(): an admin whose session passed two-step sign-in), and every action
/// and every refused one is written to the append-only admin log, as the website does. The words are the website's
/// (src/lib/adminWords.ts, askWords.ts and claudeBrief.ts); the pages' numbers are the database's own.
/// </summary>
public static partial class AdminEndpoints
{
    private static readonly string[] ErrorTabs = ["open", "fixed", "ignored"];

    public static void MapAdminEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/access", Access);
        app.MapGet("/api/admin/health", HealthPage);
        app.MapGet("/api/admin/health/errors/{id}", ErrorPage);
        app.MapPost("/api/admin/health", HealthAction).RequireRateLimiting("member");
        app.MapPost("/api/admin/health/ask", Ask).RequireRateLimiting("member");
        app.MapGet("/api/admin/insights", InsightsPage);
        app.MapGet("/api/admin/seo", SeoPage);
        app.MapGet("/api/admin/newsletter", NewsletterPage);
        app.MapPost("/api/admin/{action}", Act).RequireRateLimiting("member");
        MapEveryday(app);
    }

    /// <summary>
    /// adminApi(), with staff roles (migration 128): the database says who this is (staff_access()): 'ok' with their
    /// roles goes ahead if one of them includes the page ("" is the dashboard, which everyone on the team has; an action is
    /// checked again on its own: RefusedActionAsync); 'mfa' is sent to two-step sign-in; 'paused' is told why; anyone
    /// else is refused. Someone not signed in is asked to sign in (401), so a website whose hour-long pass has run out gets
    /// a fresh one and asks again, as it does for members' own requests. The caller that comes back carries the request's
    /// staff mark (Caller.Staff), so the database gives a role's rights for it and nothing else.
    /// </summary>
    internal static async Task<(Caller? Who, IResult? Refused)> GateAsync(HttpContext ctx, Db db, string page)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return (null, Members.SignInFirst());
        var (access, paused, roles, key) = await StaffAccessAsync(ctx, db, who);
        // (their passkey first: the website asks for it at the door, or over the page they're on, and the same press goes again)
        if (access == "key")
        {
            Once.NotDone(ctx);
            return (who, Results.Json(new JsonObject { ["error"] = StaffRoles.Word((string?)key?["state"] == "none" ? "noPasskey" : "keyFirst"), ["code"] = (string?)key?["state"] == "touch" ? "fresh" : "staff_key", ["staff"] = true, ["key"] = key?.DeepClone() }, statusCode: 403));
        }
        if (access != "ok")
            return (who, Members.Fail(access switch
            {
                "mfa" => AdminWords.Word("twoStepFirst"),
                "paused" => StaffRoles.Paused(paused),
                _ => AdminWords.Word("adminsOnly"),
            }, 403));
        var staff = who with { Staff = true, Roles = roles };
        if (!StaffRoles.CanOpen(roles, page)) return (staff, Members.Fail(StaffRoles.Word("notYourRole"), 403));
        await SeenAsync(ctx, db, who.UserId!.Value);
        Security.Doors.StaffLetIn(ctx);
        return (staff, null);
    }

    /// <summary>
    /// What the database says about this person (staff_access()): 'no', 'paused' (with why), 'mfa' or 'ok', and their
    /// roles. A database that doesn't answer is "no answer" (null), never "no".
    /// </summary>
    private static async Task<(string? Access, string? Paused, IReadOnlyList<string> Roles, JsonObject? Key)> StaffAccessAsync(HttpContext ctx, Db db, Caller who)
    {
        JsonObject? a;
        try
        {
            a = JsonNode.Parse(await db.ScalarAsync(who, "select staff_access($1::bytea)::text", [Security.OurTeam.Network(ctx) is { } net ? net : DBNull.Value], ctx.RequestAborted) ?? "null") as JsonObject;
        }
        catch (NpgsqlException)
        {
            return (null, null, [], null);
        }
        var roles = (a?["roles"] as JsonArray ?? []).Select((x) => x is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : "")
            .Where((x) => x.Length > 0).ToArray();
        return (a?["access"] is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : null,
            a?["paused"] is JsonValue p && p.GetValueKind() == JsonValueKind.String ? p.GetValue<string>() : null, roles, a?["key"] as JsonObject);
    }

    /// <summary>"Last used Admin" on the Staff page (staff_seen(): at most every 10 minutes); never in the request's way.</summary>
    private static async Task SeenAsync(HttpContext ctx, Db db, Guid user)
    {
        try
        {
            if (Guid.TryParse(ctx.User.FindFirst("session_id")?.Value, out var session)) await db.ScalarAsync(Caller.Service, "select staff_seen($1, $2)::text", [user, session], CancellationToken.None);
            else await db.ScalarAsync(Caller.Service, "select staff_seen($1)::text", [user], CancellationToken.None);
        }
        catch (NpgsqlException)
        {
            // a missed mark only makes the Staff page's "last used" a little older
        }
    }

    /// <summary>
    /// An action the caller's roles don't include (staffCanDo(): a setting by its key, closing a member's account from a
    /// dispute report needs trust &amp; safety too): refused, and written to the admin log as refused. Null when it can go ahead.
    /// </summary>
    internal static async Task<IResult?> RefusedActionAsync(HttpContext ctx, Db db, Caller who, string action, JsonObject? body)
    {
        if (StaffRoles.CanDo(who.Roles, action, body)) return null;
        await AuditAsync(ctx, db, who.UserId, $"refused: {action}", null, new JsonObject { ["roles"] = new JsonArray([.. who.Roles.Select((r) => (JsonNode)r)]) }, "role");
        var refusal = action == "dispute" && StaffRoles.CanDo(who.Roles, action, null) ? StaffRoles.Word("closeAccount") : StaffRoles.Word("notYourRole");
        return Members.Fail(refusal, 403);
    }

    /// <summary>
    /// GET /api/admin/access: whether this member may use the staff pages, for the new website's staff menu (the first
    /// website's requireAdmin()): "no" (not staff: nothing here), "paused" (with why: an owner starts it again), "mfa"
    /// (staff who haven't passed two-step sign-in this session) or "ok", with their roles (the menu shows the pages
    /// they include) and how many of Site health's checks are failing (the menu's red dot); someone not signed in is
    /// asked to sign in (401). The database decides (staff_access()); each page's data is gated again on its own.
    /// </summary>
    internal static async Task<IResult> Access(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var (access, paused, roles, key) = await StaffAccessAsync(ctx, db, who);
        // not "no": someone on the team isn't sent away because the database didn't answer
        if (access is null) return Members.Fail(AdminWords.Word("didntWork"), 503);
        var o = new JsonObject { ["access"] = access is "ok" or "mfa" or "paused" or "key" ? access : "no" };
        // their passkey: to be used, waiting for an owner, or not there yet (Security/OurTeam.cs)
        if (access == "key") o["key"] = key?.DeepClone();
        if (access is "ok" or "mfa") o["roles"] = new JsonArray([.. roles.Select((r) => (JsonNode)r)]);
        if (access == "paused") o["paused"] = paused is "check" or "shut" ? paused : "idle";
        if (access == "ok")
        {
            o["broken"] = int.Parse(await db.ScalarAsync(Caller.Service, "select count(*)::text from health_checks where status = 'fail'", [], ctx.RequestAborted) ?? "0", CultureInfo.InvariantCulture);
            await SeenAsync(ctx, db, who.UserId!.Value);
        }
        return Answer(o);
    }

    /// <summary>audit(): one line in the admin log (Admin → Security); never in the action's way.</summary>
    internal static async Task AuditAsync(HttpContext ctx, Db db, Guid? actor, string action, string? target, JsonNode? detail, string outcome)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, "select audit_admin($1, $2, $3, $4, $5, $6, $7)::text",
                [actor, action, target is null ? null : Js.WellFormed(target), Db.Json(AdminWords.AuditDetail(detail).ToJsonString()), outcome,
                 Limits.ClientIp(ctx), Js.WellFormed(ctx.Request.Headers.UserAgent.ToString())], CancellationToken.None);
        }
        catch (NpgsqlException e)
        {
            // the action itself has already happened; Site health picks up database errors
            ctx.RequestServices.GetRequiredService<ILogger<Db>>().LogWarning(e, "The admin log missed {Action}", action);
        }
    }

    private static IResult Answer(JsonObject o) => Edge.Json(o.ToJsonString());

    private static IResult Ok(string message) => Answer(new JsonObject { ["ok"] = true, ["message"] = message });

    /// <summary>Number(x) || 0 for a row's id: a whole number, else 0 (no such row).</summary>
    private static long Id(double n) => double.IsFinite(n) && n == Math.Floor(n) && Math.Abs(n) < 9e15 ? (long)n : 0;

    /// <summary>Number(x) || null for an error's id.</summary>
    private static long? ErrorId(double n) => Id(n) is var id && id != 0 ? id : null;

    private static async Task<JsonNode?> QueryAsync(Db db, string sql, object?[] args, CancellationToken cancel) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, cancel) ?? "null");

    /// <summary>
    /// GET /api/admin/health?errors=open|fixed|ignored: Site health's page (the checks, run first when they're over 90
    /// seconds old, worst first; what changed; the errors on that tab with the three counts; errors per hour for 48
    /// hours, Brisbane's; the clock's runs in the last hour; Claude Code's latest 15 fixes; the alert settings; and
    /// whether Claude and GitHub are connected).
    /// </summary>
    internal static async Task<IResult> HealthPage(HttpContext ctx, Db db, Health health, Fixes fixes, IClaudeChat chat, IGitHub github,
        Microsoft.Extensions.Options.IOptions<GitHubOptions> gh, ILogger<Health> log)
    {
        var (_, refused) = await GateAsync(ctx, db, "health");
        if (refused is not null) return refused;
        var cancel = ctx.RequestAborted;
        var age = await health.ChecksAgeAsync(cancel);
        if (age is null || age > 90_000)
        {
            try
            {
                // the checks the clock runs every minute, run here too while they're out of date (no probe if there were some)
                await health.RunChecksAsync(DateTimeOffset.UtcNow, age is null ? null : false, cancel);
            }
            catch (Exception e) when (e is NpgsqlException or InvalidOperationException or HttpRequestException)
            {
                log.LogInformation(e, "Site health's checks didn't run as the page opened");
            }
        }
        var asked = ctx.Request.Query["errors"].ToString();
        var tab = ErrorTabs.Contains(asked) ? asked : "open";
        var o = await QueryAsync(db, """
            select jsonb_build_object(
              'checks', coalesce((select jsonb_agg(to_jsonb(c)) from (select key, area, status, title, detail, fix, action, value, since, checked_at from health_checks) c), '[]'),
              'lastChecked', (select max(checked_at) from health_checks),
              'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.at desc, e.id desc) from (
                select id, at, key, area, from_status, to_status, title from health_events order by at desc, id desc limit 40) e), '[]'),
              'errors', coalesce((select jsonb_agg(to_jsonb(x) order by x.last_seen desc, x.id desc) from (
                select id, source, name, message, route, path, count, first_seen, last_seen, status, regressed from app_errors where status = $1 order by last_seen desc, id desc limit 100) x), '[]'),
              'counts', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'fixed', count(*) filter (where status = 'fixed'),
                'ignored', count(*) filter (where status = 'ignored')) from app_errors),
              'hours', error_hours(48),
              'runs', coalesce((select jsonb_agg(to_jsonb(r) order by r.started_at) from (
                select started_at, ms, ok from clock_runs where job = 'process' and started_at >= now() - interval '1 hour' order by started_at limit 400) r), '[]'),
              'fixes', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc, f.id desc) from (
                select id, title, status, issue_number, issue_url, branch, pr_number, pr_url, last_update, last_update_at, created_at, updated_at, error_id
                  from fix_requests order by created_at desc, id desc limit 15) f), '[]'),
              'settings', coalesce((select value from settings where key = 'health'), '{}'::jsonb))::text
            """, [tab], cancel) as JsonObject ?? [];
        // worst first, then by name (RANK)
        var checks = (o["checks"] as JsonArray ?? []).OfType<JsonObject>()
            .OrderBy((c) => HealthChecks.Rank(Js.String(c["status"]))).ThenBy((c) => Js.String(c["key"]), StringComparer.Ordinal).ToList();
        var (status, title) = HealthChecks.Overall([.. checks.Select((c) => new HealthCheck(Js.String(c["key"]), Js.String(c["area"]), Js.String(c["status"]), Js.String(c["title"])))]);
        o["checks"] = new JsonArray([.. checks.Select((c) => (JsonNode)c.DeepClone())]);
        o["overall"] = new JsonObject { ["status"] = status, ["title"] = title };
        o["tab"] = tab;
        o["host"] = "cloud";
        o["claude"] = chat.Ready;
        o["github"] = new JsonObject
        {
            ["connected"] = github.Connected,
            ["repo"] = github.Connected ? gh.Value.Repo : null,
            ["publicRepo"] = github.Connected ? await fixes.RepoIsPublicAsync(cancel) : null,
        };
        return Answer(o);
    }

    /// <summary>GET /api/admin/health/errors/{id}: one error in full, how often per hour (48 hours), and the fixes sent for it.</summary>
    internal static async Task<IResult> ErrorPage(HttpContext ctx, Db db, IClaudeChat chat, IGitHub github, string id)
    {
        var (_, refused) = await GateAsync(ctx, db, "health");
        if (refused is not null) return refused;
        if (!long.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out var n) || n <= 0) return Results.Json(new { error = "Not found" }, statusCode: 404);
        var o = await QueryAsync(db, """
            select (select jsonb_build_object('error', to_jsonb(e), 'hours', error_hours(48, e.id),
              'fixes', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc, f.id desc) from (
                select id, title, status, issue_number, issue_url, branch, pr_number, pr_url, last_update, last_update_at, created_at, updated_at, error_id
                  from fix_requests where error_id = e.id order by created_at desc, id desc limit 10) f), '[]'))
              from (select id, source, name, message, stack, path, route, release, first_release, context, count, first_seen, last_seen, status, status_at,
                      regressed, diagnosis, diagnosed_at from app_errors where id = $1) e)::text
            """, [n], ctx.RequestAborted) as JsonObject;
        if (o is null) return Results.Json(new { error = "Not found" }, statusCode: 404);
        o["host"] = "cloud";
        o["claude"] = chat.Ready;
        o["github"] = new JsonObject { ["connected"] = github.Connected };
        return Answer(o);
    }

    /// <summary>POST /api/admin/health { action, … }: run the checks, a one-press fix, an error's status, the alert settings, and Claude Code's fixes.</summary>
    internal static async Task<IResult> HealthAction(HttpContext ctx, Db db, Health health, QuickFixes quick, Fixes fixes, Outbox outbox, Settings settings)
    {
        var (who, refused) = await GateAsync(ctx, db, "health");
        if (refused is not null) return refused;
        var b = await Body.ReadAsync(ctx);
        if (await RefusedActionAsync(ctx, db, who!.Value, "health", b.Root) is { } notYours) return notYours;
        // (putting a change to the code live is an owner's, and wants their passkey there and then)
        if (Security.OurTeam.WantsTouch("health", b.Root) && await Security.OurTeam.TouchAsync(ctx, db) is { } touch) return touch;
        var userId = who!.Value.UserId!.Value;
        await AuditAsync(ctx, db, userId, "site health", null, b.Root, "ok");
        var cancel = ctx.RequestAborted;
        var id = Id(b.Number("id"));
        string? Key(string k) => b.Truthy(k) ? Js.String(b[k]) : null;
        try
        {
            switch (b.Text("action"))
            {
                case "run":
                {
                    var r = await health.RunChecksAsync(DateTimeOffset.UtcNow, probe: true, cancel);
                    return Ok(AdminWords.RunMessage(r.Checks.Count((c) => c.Status == "fail"), r.Checks.Count((c) => c.Status == "warn")));
                }
                case "quick-fix":
                {
                    if (b.Text("fix") is not { } fix || !AdminWords.QuickFixes.ContainsKey(fix)) return Members.Fail(AdminWords.Word("unknownFix"));
                    var message = await quick.RunAsync(fix, DateTimeOffset.UtcNow, cancel);
                    if (fix == "retry-messages") outbox.Kick(ctx);
                    return Ok(message);
                }
                case "error-status":
                {
                    var status = b.Text("status");
                    if (status is not ("open" or "fixed" or "ignored")) return Members.Fail(AdminWords.Word("unknownStatus"));
                    await db.ScalarAsync(Caller.Service, """
                        update app_errors set status = $2, status_at = now(), status_by = $3, regressed = case when $2 <> 'open' then false else regressed end where id = $1
                        """, [id, status, userId], cancel);
                    return Ok(AdminWords.ErrorStatusMessage(status));
                }
                case "settings":
                {
                    var current = await QueryAsync(db, "select value::text from settings where key = 'health'", [], cancel);
                    await db.ScalarAsync(Caller.Service, "insert into settings (key, value) values ('health', $1) on conflict (key) do update set value = excluded.value",
                        [Db.Json(AdminWords.HealthSettings(current, b.Root).ToJsonString())], cancel);
                    settings.Forget("health");
                    return Ok(AdminWords.Word("saved"));
                }
                case "fix-preview":
                {
                    var preview = await fixes.PreviewAsync(Js.Truthy(b["task"]) ? Js.String(b["task"]) : "", ErrorId(b.Number("errorId")), Key("checkKey"), cancel);
                    var o = new JsonObject { ["ok"] = true };
                    foreach (var (k, v) in preview) o[k] = v?.DeepClone();
                    return Answer(o);
                }
                case "fix-create":
                {
                    var f = await fixes.CreateAsync(Js.Truthy(b["task"]) ? Js.String(b["task"]) : "", ErrorId(b.Number("errorId")), Key("checkKey"), userId, cancel);
                    return Answer(new JsonObject { ["ok"] = true, ["fix"] = f, ["message"] = AdminWords.FixWord("sent") });
                }
                case "fix-sync":
                {
                    var f = await fixes.SyncAsync(id, detail: true, cancel);
                    outbox.Kick(ctx);
                    return Answer(new JsonObject { ["ok"] = true, ["fix"] = f });
                }
                case "fix-reply":
                    await fixes.ReplyAsync(id, Js.Truthy(b["text"]) ? Js.String(b["text"]) : "", cancel);
                    return Ok(AdminWords.FixWord("replySent"));
                case "fix-pr":
                {
                    var f = await fixes.OpenPullAsync(id, cancel);
                    outbox.Kick(ctx);
                    return Answer(new JsonObject { ["ok"] = true, ["fix"] = f, ["message"] = HealthChecks.HostWord("cloud", "prOpened") });
                }
                case "fix-merge":
                    return Ok(await fixes.MergeAsync(id, userId, Js.Truthy(b["sha"]) ? Js.String(b["sha"]) : "", cancel));
                case "fix-close":
                    await fixes.CloseAsync(id, cancel);
                    return Ok(AdminWords.FixWord("closed"));
            }
            return Members.Fail(AdminWords.Word("unknownRequest"));
        }
        catch (Exception e) when (e is not OperationCanceledException || !cancel.IsCancellationRequested)
        {
            // as the website answers: what went wrong, in its own words (FIX_WORDS, GitHub's, the database's)
            return Members.Fail(e is PostgresException p ? p.MessageText : e.Message is { Length: > 0 } m ? m : AdminWords.Word("didntWork"));
        }
    }

    /// <summary>
    /// POST /api/admin/health/ask { messages, errorId, checkKey }: Ask Claude, answered as it works, one JSON event a line
    /// (step, text, action, draft, error, done), so the panel shows what Claude is looking at. Not in the admin log (it changes nothing).
    /// </summary>
    internal static async Task Ask(HttpContext ctx, Db db, AskClaude claude)
    {
        var (who, refused) = await GateAsync(ctx, db, "health");
        refused ??= await RefusedActionAsync(ctx, db, who!.Value, "ask", null);
        if (refused is not null)
        {
            await refused.ExecuteAsync(ctx);
            return;
        }
        var b = await Body.ReadAsync(ctx);
        ctx.Response.ContentType = "application/x-ndjson; charset=utf-8";
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers["X-Accel-Buffering"] = "no";
        // a whole answer within two and a half minutes (the website's ran within Vercel's two)
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        budget.CancelAfter(TimeSpan.FromSeconds(150));
        async Task Send(JsonObject ev)
        {
            await ctx.Response.Body.WriteAsync(Encoding.UTF8.GetBytes(ev.ToJsonString() + "\n"), ctx.RequestAborted);
            await ctx.Response.Body.FlushAsync(ctx.RequestAborted);
        }
        try
        {
            await foreach (var ev in claude.AskAsync(b["messages"], ErrorId(b.Number("errorId")), b.Text("checkKey"), budget.Token)) await Send(ev);
        }
        catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested)
        {
            // the panel was closed: nobody to answer
        }
        catch (OperationCanceledException)
        {
            await Send(new JsonObject { ["type"] = "error", ["text"] = AskWords.Word("tooLong") });
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            await Send(new JsonObject { ["type"] = "error", ["text"] = e.Message is { Length: > 0 } m ? m : AskWords.Word("wentWrong") });
        }
    }

    /// <summary>
    /// GET /api/admin/insights?days=7|30|90: Admin → Insights' numbers (Brisbane days, 30 unless another period is asked
    /// for): the period's totals and the period before's, each charted line day by day, the most searched descriptions
    /// and those that found nothing, what the insights engine noticed in the last three days (latest of each), and the
    /// briefing settings. The page works out the KPIs, changes and breakdowns from these with src/lib/metrics.ts.
    /// </summary>
    internal static async Task<IResult> InsightsPage(HttpContext ctx, Db db)
    {
        var (_, refused) = await GateAsync(ctx, db, "insights");
        if (refused is not null) return refused;
        var asked = ctx.Request.Query["days"].ToString();
        var days = AdminWords.InsightPeriods.FirstOrDefault((d) => d.ToString(CultureInfo.InvariantCulture) == asked) is var d0 && d0 > 0 ? d0 : 30;
        var now = DateTimeOffset.UtcNow;
        string Day(int offset) => Metrics.BrisbaneDay(offset, now);
        var (from, to, pFrom, pTo) = (Day(-(days - 1)), Day(0), Day(-(2 * days - 1)), Day(-days));
        var o = await QueryAsync(db, """
            select jsonb_build_object(
              'cur', metrics_totals($1::date, $2::date), 'prev', metrics_totals($3::date, $4::date),
              'series', metrics_series($1::date, $2::date, $5::text[], ''),
              'searches', search_terms_top($1::date, $2::date, 'search_terms', 15),
              'zero', search_terms_top($1::date, $2::date, 'search_terms_zero', 15),
              'insights', coalesce((select jsonb_agg(to_jsonb(i) order by i.day desc, i.id desc) from (
                select id, key, day, severity, area, title, body, action, link from insights where status = 'open' and day >= $6::date order by day desc, id desc limit 200) i), '[]'),
              'settings', coalesce((select value from settings where key = 'insights'), '{}'::jsonb))::text
            """, [from, to, pFrom, pTo, AdminWords.InsightSeries.ToArray(), Day(-3)], ctx.RequestAborted) as JsonObject ?? [];
        // numbers as numbers (Number(v) || 0), every charted line there even when empty, and one insight per key (the latest)
        static JsonObject Numbers(JsonNode? n)
        {
            var o = new JsonObject();
            foreach (var (k, v) in n as JsonObject ?? []) o[k] = Js.Number(v) is var x && double.IsFinite(x) ? x : 0;
            return o;
        }
        static JsonObject Totals(JsonNode? t) => new() { ["sum"] = Numbers(t?["sum"]), ["latest"] = Numbers(t?["latest"]) };
        var series = new JsonObject();
        foreach (var m in AdminWords.InsightSeries) series[m] = Numbers((o["series"] as JsonObject)?[m]);
        static JsonArray Terms(JsonNode? n) => new([.. (n as JsonArray ?? []).OfType<JsonArray>()
            .Select((t) => (JsonNode)new JsonArray(t[0] is { } q ? Js.String(q) : "", Js.Number(t[1]) is var x && double.IsFinite(x) ? x : 0))]);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var insights = (o["insights"] as JsonArray ?? []).OfType<JsonObject>().Where((r) => seen.Add(Js.String(r["key"]))).Select((r) => (JsonNode)r.DeepClone());
        return Answer(new JsonObject
        {
            ["days"] = days, ["from"] = from, ["to"] = to, ["prevFrom"] = pFrom, ["prevTo"] = pTo,
            ["cur"] = Totals(o["cur"]), ["prev"] = Totals(o["prev"]), ["series"] = series,
            ["searches"] = Terms(o["searches"]), ["zero"] = Terms(o["zero"]),
            ["insights"] = new JsonArray([.. insights]), ["settings"] = o["settings"]?.DeepClone() ?? new JsonObject(),
        });
    }

    /// <summary>
    /// GET /api/admin/newsletter: Admin → Newsletter: when it goes (settings "newsletter"), how many members it goes to
    /// (those who ticked "News and featured listings", as queue_newsletter() picks them), and this week's as it would go
    /// now (the marketplace's).
    /// </summary>
    internal static async Task<IResult> NewsletterPage(HttpContext ctx, Db db, Newsletter newsletter)
    {
        var (_, refused) = await GateAsync(ctx, db, "newsletter");
        if (refused is not null) return refused;
        var o = await QueryAsync(db, """
            select jsonb_build_object('settings', coalesce((select value from settings where key = 'newsletter'), '{}'::jsonb),
              'members', (select count(*) from profiles where not suspended and email is not null
                            and coalesce((notify -> 'marketing' ->> 'email')::boolean, false)))::text
            """, [], ctx.RequestAborted) as JsonObject ?? [];
        var (title, body) = await newsletter.DraftAsync(DateTimeOffset.UtcNow, ctx.RequestAborted);
        o["title"] = title;
        o["body"] = body;
        return Answer(o);
    }

    /// <summary>
    /// GET /api/admin/seo: Admin → SEO (28 days): what the nightly audit found and is still open (worst first), visitors
    /// from Google day by day, Search Console's top searches and pages and the searches nearly on page one, the search
    /// engine settings (IndexNow's last ping), and whether Search Console is connected.
    /// </summary>
    internal static async Task<IResult> SeoPage(HttpContext ctx, Db db, ISearchConsole console)
    {
        var (_, refused) = await GateAsync(ctx, db, "seo");
        if (refused is not null) return refused;
        const int Days = 28;
        var now = DateTimeOffset.UtcNow;
        var (from, to) = (Metrics.BrisbaneDay(-(Days - 1), now), Metrics.BrisbaneDay(0, now));
        var o = await QueryAsync(db, """
            select jsonb_build_object(
              'issues', coalesce((select jsonb_agg(to_jsonb(i) - 'last_seen' order by
                  case i.severity when 'act' then 0 when 'watch' then 1 else 2 end, i.last_seen desc, i.id desc) from (
                select id, kind, target, lot_id, severity, message, fix, first_seen, last_seen from seo_issues where resolved_at is null
                order by case severity when 'act' then 0 when 'watch' then 1 else 2 end, last_seen desc, id desc limit 500) i), '[]'),
              'google', coalesce(metrics_series($1::date, $2::date, array['visitors'], 'src:google') -> 'visitors', '{}'::jsonb),
              'queries', coalesce((select jsonb_agg(jsonb_build_object('key', x.key, 'clicks', x.clicks, 'impressions', x.impressions, 'ctr', x.ctr, 'position', x."position") order by x.n)
                from seo_top($3, 'query', 25) with ordinality as x(key, clicks, impressions, ctr, "position", n)), '[]'),
              'pages', coalesce((select jsonb_agg(jsonb_build_object('key', x.key, 'clicks', x.clicks, 'impressions', x.impressions, 'ctr', x.ctr, 'position', x."position") order by x.n)
                from seo_top($3, 'page', 15) with ordinality as x(key, clicks, impressions, ctr, "position", n)), '[]'),
              'opportunities', coalesce((select jsonb_agg(jsonb_build_object('query', x.query, 'page', x.page, 'impressions', x.impressions, 'clicks', x.clicks,
                  'position', x."position", 'ctr', x.ctr) order by x.n)
                from seo_opportunities($3, 15) with ordinality as x(query, page, impressions, clicks, "position", ctr, n)), '[]'),
              'settings', coalesce((select value from settings where key = 'seo'), '{}'::jsonb))::text
            """, [from, to, Days], ctx.RequestAborted) as JsonObject ?? [];
        var google = new JsonObject();
        foreach (var (k, v) in o["google"] as JsonObject ?? []) google[k] = Js.Number(v) is var x && double.IsFinite(x) ? x : 0;
        o["google"] = google;
        o["days"] = Days;
        o["from"] = from;
        o["to"] = to;
        o["connected"] = console.Connected;
        return Answer(o);
    }

    /// <summary>
    /// POST /api/admin/{action}: the admin actions that have moved here (the information machine's buttons and the
    /// settings), each written to the admin log with what it was about and how it went. The rest stay on the website's
    /// route until they move.
    /// </summary>
    internal static async Task<IResult> Act(HttpContext ctx, Db db, string action, Insights insights, SeoEngine seo, ISearchConsole console, Newsletter newsletter,
        Settings settings, Outbox outbox, Notices notices, ILoggerFactory loggers)
    {
        var (who, refused) = await GateAsync(ctx, db, "");
        if (refused is not null)
        {
            await AuditAsync(ctx, db, who?.UserId, $"refused: {action}", null, new JsonObject(), "403");
            return refused;
        }
        var b = await Body.ReadAsync(ctx);
        // each action is the roles' that include it (staffCanDo(): STAFF_ACTIONS, a setting by its key)
        if (await RefusedActionAsync(ctx, db, who!.Value, action, b.Root) is { } notYours) return notYours;
        // and the riskier ones want their passkey again, or a second person (Security/OurTeam.cs)
        if (Security.OurTeam.WantsTouch(action, b.Root) && await Security.OurTeam.TouchAsync(ctx, db) is { } touch) return touch;
        var body = (JsonObject)b.Root.DeepClone();
        if (await Security.OurTeam.TwoAsync(ctx, db, who!.Value, action, body) is { } two)
        {
            await AuditAsync(ctx, db, who!.Value.UserId, $"asked: {action}", AdminWords.AuditTarget(body), body, "second");
            outbox.Kick(ctx);
            return two;
        }
        if (Security.OurTeam.SecondOf(ctx) is { } second) body["second_person"] = second;
        var (status, answer) = await RunAsync(ctx, db, action, b, insights, seo, console, newsletter, settings)
            is var run && run.Status == 404 && Js.String(run.Answer["error"]) == AdminWords.Word("unknownAction")
            ? await EverydayAsync(ctx, db, who!.Value, action, b, notices, loggers.CreateLogger("Tyrebiter.Api.Endpoints.AdminEndpoints")) : run;
        await AuditAsync(ctx, db, who!.Value.UserId, action, AdminWords.AuditTarget(body), body, status == 200 ? "ok" : status.ToString(CultureInfo.InvariantCulture));
        if (status == 200)
        {
            outbox.Kick(ctx);
            var ok = new JsonObject { ["ok"] = true };
            foreach (var (k, v) in answer) ok[k] = v?.DeepClone();
            return Answer(ok);
        }
        return Results.Json(answer, statusCode: status);
    }

    private static (int, JsonObject) Done(JsonObject? extra = null) => (200, extra ?? []);

    private static (int, JsonObject) Refuse(string message, int status = 400) => (status, new JsonObject { ["error"] = message });

    private static JsonObject Spread(params (string Key, JsonNode? Value)[] fields)
    {
        var o = new JsonObject();
        foreach (var (k, v) in fields) o[k] = v;
        return o;
    }

    private static async Task<(int Status, JsonObject Answer)> RunAsync(HttpContext ctx, Db db, string action, Body b, Insights insights, SeoEngine seo, ISearchConsole console,
        Newsletter newsletter, Settings settings)
    {
        var now = DateTimeOffset.UtcNow;
        var cancel = ctx.RequestAborted;
        switch (action)
        {
            // ---- Insights and SEO ----
            case "insight":
            {
                if (b.Text("status") is not { } status || status is not ("open" or "done" or "dismissed")) return Refuse(AdminWords.Word("insightStatus"));
                await db.ScalarAsync(Caller.Service, "update insights set status = $2 where id = $1", [Id(b.Number("id")), status], cancel);
                return Done();
            }
            case "insights-refresh":
            {
                // one day at a time (each is quick); traffic only for today and yesterday, which can still change
                var asked = b.Number("days");
                var days = (int)Math.Floor(Math.Max(0, Math.Min(35, double.IsNaN(asked) ? 0 : asked)));
                var started = Environment.TickCount64;
                for (var k = 0; k <= days && Environment.TickCount64 - started < 60_000; k++)
                    await db.ScalarAsync(Caller.Service, "select compute_daily_metrics($1::date, $2)::text", [Metrics.BrisbaneDay(-k, now), k <= 1], cancel);
                var found = await insights.RunAsync(now, cancel);
                return Done(Spread(("insights", found.Count)));
            }
            case "briefing-send":
            {
                var (queued, _) = await insights.SendBriefingAsync(b.Text("kind") == "daily" ? "daily" : "weekly", now, force: true, cancel);
                return Done(Spread(("queued", queued)));
            }
            case "seo-audit":
            {
                var (issues, crawled) = await seo.AuditAsync(now, crawl: true, deadline: TimeSpan.FromSeconds(60), cancel);
                return Done(Spread(("issues", issues), ("crawled", crawled)));
            }
            case "indexnow":
                return Done(await seo.PingIndexNowAsync(now, cancel: cancel));
            case "gsc-sync":
            {
                if (!console.Connected) return Done(Spread(("rows", 0), ("reason", "Search Console isn't connected.")));
                try
                {
                    return Done(Spread(("rows", await seo.SyncSearchConsoleAsync(now, 28, cancel))));
                }
                catch (Exception e) when (e is HttpRequestException or InvalidOperationException or JsonException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
                {
                    return Refuse(e.Message);
                }
            }
            case "newsletter-send":
            {
                var (queued, reason) = await newsletter.SendAsync(now, force: true);
                if (queued == 0 && !string.IsNullOrEmpty(reason)) return Refuse(reason);
                return Done(Spread(("queued", queued)));
            }
            case "settings":
            {
                // every setting's checks are the website's (cleanSetting in src/lib/adminWords.ts); ads are tidied there too
                var (value, error) = AdminWords.CleanSetting(b["key"], b["value"]);
                if (error is not null) return Refuse(error);
                var key = Js.String(b["key"]);
                await db.ScalarAsync(Caller.Service, "insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value",
                    [key, Db.Json(value!.ToJsonString())], cancel);
                settings.Forget(key);
                return Done();
            }
        }
        return Refuse(AdminWords.Word("unknownAction"), 404);
    }
}
