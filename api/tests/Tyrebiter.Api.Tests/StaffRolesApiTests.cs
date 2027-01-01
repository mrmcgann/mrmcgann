using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Staff roles (migration 128), through the API: the door gives each person on the team their roles; a page or action
/// their roles don't include is refused in words (and the action is in the admin log as refused); the queue shows only
/// their kinds; banning someone on the team is an owner's; an owner adds someone with a Tyrebiter account with roles,
/// changes their roles (never their own) and takes access away saying why; and access pauses after 45 days without
/// use, or a year since an owner last confirmed it, until an owner confirms it again. An owner's never pauses.
/// </summary>
[Collection("api")]
public sealed class StaffRolesApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] SupportKinds = ["dispute", "sale", "message", "courier"];
    private static readonly string[] OwnerRole = ["owner"], FinanceRole = ["finance"], SalesRole = ["sales"], SupportRole = ["support"], UnknownRole = ["chief"];
    private static readonly string[] TechFinanceUnknown = ["tech", "finance", "chief"];

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A member; with roles, on the team (made an admin in the database, so an owner, then given those roles).</summary>
    private async Task<(Guid Id, string Email)> PersonAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Staffroles', mobile = $2, mobile_verified = true,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0474{Interlocked.Increment(ref mobiles) + 300000:D6}", char.ToUpperInvariant(who[0]) + who[1..]);
        if (roles.Length > 0)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
            // every owner's urgent "New admin" alert (an email and a text each) is this test's setup, not what it's about:
            // left queued, the shared outbox grows past what other tests' sends get through (texts go 8 a second)
            await api.Database.RunAsync("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{id}:%");
        }
        return (id, email);
    }

    private HttpClient Desk(Guid id, string email, string aal = "aal2")
    {
        var c = api.MemberClient(id, email);
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: aal));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync($"/api/admin/{action}", body);
        return (r.StatusCode, await Json(r));
    }

    private static async Task<(HttpStatusCode Status, string? Error)> Get(HttpClient c, string path)
    {
        var r = await c.GetAsync(path);
        return (r.StatusCode, r.StatusCode == HttpStatusCode.OK ? null : (string?)(await Json(r))["error"]);
    }

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    [Fact]
    public async Task EachPersonOnTheTeamUsesOnlyWhatTheirRolesInclude()
    {
        var (support, supportEmail) = await PersonAsync("sasha", "support");
        var (safety, safetyEmail) = await PersonAsync("tai", "safety");
        var (both, bothEmail) = await PersonAsync("bo", "support", "finance");
        using var s = Desk(support, supportEmail);
        using var t = Desk(safety, safetyEmail);
        using var b = Desk(both, bothEmail);

        // the door says who they are and what they can use
        var door = await Json(await s.GetAsync("/api/admin/access"));
        Assert.Equal("ok", (string?)door["access"]);
        Assert.Equal("""["support"]""", door["roles"]!.ToJsonString());
        Assert.Equal("""["support","finance"]""", (await Json(await b.GetAsync("/api/admin/access")))["roles"]!.ToJsonString());

        // a page their roles include, the dashboard and the queue are theirs; one their roles don't include is refused in words
        Assert.Equal(HttpStatusCode.OK, (await Get(s, "/api/admin/messages")).Status);
        Assert.Equal(HttpStatusCode.OK, (await Get(s, "/api/admin/home")).Status);
        Assert.Equal(HttpStatusCode.OK, (await Get(s, "/api/admin/on-call")).Status);
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), await Get(s, "/api/admin/balances"));
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), await Get(s, "/api/admin/staff"));
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), await Get(s, "/api/admin/health"));
        Assert.Equal(HttpStatusCode.OK, (await Get(b, "/api/admin/balances")).Status);
        Assert.Equal(HttpStatusCode.OK, (await Get(t, "/api/admin/reports")).Status);
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), await Get(t, "/api/admin/messages"));

        // an action too, written to the admin log as refused; a setting goes by its key
        var adjust = await Act(s, "balance-adjust", new { userId = both, amount = 10, reason = "A test of roles" });
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), (adjust.Status, (string?)adjust.Body["error"]));
        Assert.Equal("refused: balance-adjust|role", await Row("select action || '|' || outcome from admin_audit where actor = $1 order by id desc limit 1", support));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(s, "settings", new { key = "ads", value = new { } })).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(s, "settings", new { key = "fees", value = new { } })).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(s, "staff-add", new { email = safetyEmail, roles = OwnerRole })).Status);

        // closing a member's account from a dispute report is trust & safety's as well as support's
        var close = await Act(s, "dispute", new { disputeId = 999_999_999, @do = "close", outcome = "no_action", body = "Testing the roles", closeAccount = true });
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("closeAccount")), (close.Status, (string?)close.Body["error"]));
        Assert.NotEqual(HttpStatusCode.Forbidden, (await Act(s, "dispute", new { disputeId = 999_999_999, @do = "close", outcome = "no_action", body = "Testing the roles" })).Status);

        // the queue shows only the kinds their roles deal with (a message waits on support, a listing report on trust & safety)
        await api.Database.RunAsync("""
            insert into contact_messages (name, email, topic, message) values ('Sam Visitor', 'sam.staffroles@example.com', 'Buying', 'Is it still for sale?')
            """);
        var queue = await Json(await s.GetAsync("/api/admin/queue"));
        Assert.All(queue["items"]!.AsArray(), (x) => Assert.Contains((string?)x!["kind"], SupportKinds));
        Assert.Equal(["courier", "dispute", "message", "sale"], queue["counts"]!.AsObject().Select((kv) => kv.Key).Order(StringComparer.Ordinal));
        Assert.Contains(queue["items"]!.AsArray(), (x) => (string?)x!["kind"] == "message");
        var theirs = await Json(await t.GetAsync("/api/admin/queue?kind=message"));
        Assert.DoesNotContain(theirs["items"]!.AsArray(), (x) => (string?)x!["kind"] == "message");
        var item = queue["items"]!.AsArray().First((x) => (string?)x!["kind"] == "message")!;
        var take = await Act(t, "queue", new { @do = "take", queueItem = $"message:{(string?)item["id"]}" });
        Assert.Equal((HttpStatusCode.BadRequest, Words("queue:that isn't part of your role")), (take.Status, (string?)take.Body["error"]));
        Assert.Equal(HttpStatusCode.OK, (await Act(s, "queue", new { @do = "take", queueItem = $"message:{(string?)item["id"]}" })).Status);

        // banning or suspending someone on the team is an owner's: trust & safety can't lock anyone out
        var ban = await Act(t, "ban", new { userId = support, reason = "Testing the team rule" });
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("ownerOnly")), (ban.Status, (string?)ban.Body["error"]));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(t, "member", new { userId = support, suspended = true })).Status);
        Assert.Equal("false|admin", await Row("select suspended::text || '|' || role from profiles where id = $1", support));
    }

    [Fact]
    public async Task AnOwnerGivesChangesAndTakesAwayStaffAccessWithItsRoles()
    {
        var (owner, ownerEmail) = await PersonAsync("olive", "owner");
        var (helper, helperEmail) = await PersonAsync("hugo", "support");
        var (member, memberEmail) = await PersonAsync("mia");
        using var o = Desk(owner, ownerEmail);
        using var h = Desk(helper, helperEmail);
        using var m = Desk(member, memberEmail);
        Assert.Equal("no", (string?)(await Json(await m.GetAsync("/api/admin/access")))["access"]);

        // the team, each with their roles and two-step; not for anyone else on it
        var page = await Json(await o.GetAsync("/api/admin/staff"));
        Assert.Equal(owner.ToString(), (string?)page["me"]);
        // (somebody else signs members in here, so nothing's said of passkeys)
        Assert.False((bool)page["own"]!);
        var listed = page["staff"]!.AsArray();
        Assert.Equal("""["support"]""", listed.Single((x) => (string?)x!["id"] == helper.ToString())!["roles"]!.ToJsonString());
        Assert.Null(listed.Single((x) => (string?)x!["id"] == owner.ToString())!["pauses_at"]);
        Assert.NotNull(listed.Single((x) => (string?)x!["id"] == helper.ToString())!["pauses_at"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await Get(h, "/api/admin/staff")).Status);

        // adding someone: they need an account, and at least one role
        var nobody = await Act(o, "staff-add", new { email = "nobody.staffroles@example.com", roles = FinanceRole });
        Assert.Equal(Words("staff:nobody has a Tyrebiter account with that email address: they need to join first"), (string?)nobody.Body["error"]);
        Assert.Equal(Words("staff:choose at least one role"), (string?)(await Act(o, "staff-add", new { email = memberEmail, roles = UnknownRole })).Body["error"]);
        var added = await Act(o, "staff-add", new { email = memberEmail.ToUpperInvariant(), roles = TechFinanceUnknown });
        Assert.Equal(HttpStatusCode.OK, added.Status);
        Assert.Equal("""["finance","tech"]""", added.Body["staff"]!["roles"]!.ToJsonString());
        Assert.Equal("admin|{finance,tech}", await Row("select p.role || '|' || s.roles::text from profiles p join staff_members s on s.user_id = p.id where p.id = $1", member));
        Assert.Equal("You're on Tyrebiter's team", await Row("select title from notifications where user_id = $1 order by created_at desc, id desc limit 1", member));
        Assert.Contains("now has staff access to Tyrebiter: Finance and Tech.",
            await Row("select body from notifications where user_id = $1 and kind = 'health' and title = $2", owner, $"New admin: {memberEmail}"));
        Assert.Null(await Row("select title from notifications where user_id = $1 and kind = 'health' and title = $2", helper, $"New admin: {memberEmail}"));
        Assert.Equal("""["finance","tech"]""", (await Json(await m.GetAsync("/api/admin/access")))["roles"]!.ToJsonString());
        Assert.Equal(Words("staff:they're on the team already: change their roles instead"), (string?)(await Act(o, "staff-add", new { email = memberEmail, roles = SalesRole })).Body["error"]);

        // tech sends problems to Claude Code; only an owner puts a fix live
        var merge = await Act(m, "health", new { action = "fix-merge", id = 1, sha = "0123456789abcdef" });
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), (merge.Status, (string?)merge.Body["error"]));
        Assert.Equal("refused: health|role", await Row("select action || '|' || outcome from admin_audit where actor = $1 order by id desc limit 1", member));

        // their roles: an owner changes anyone's but their own; they're told, and so are the owners
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(h, "staff-roles", new { userId = member, roles = OwnerRole })).Status);
        Assert.Equal(Words("staff:another owner changes your own roles"), (string?)(await Act(o, "staff-roles", new { userId = owner, roles = SupportRole })).Body["error"]);
        var roles = await Act(o, "staff-roles", new { userId = member, roles = FinanceRole });
        Assert.Equal((HttpStatusCode.OK, true), (roles.Status, (bool?)roles.Body["staff"]!["changed"]));
        Assert.Equal("Your staff roles changed|You now have: Finance.", await Row("select title || '|' || body from notifications where user_id = $1 order by created_at desc, id desc limit 1", member));
        Assert.StartsWith("Now: Finance (was: Finance and Tech).", await Row("select body from notifications where user_id = $1 and title = $2", owner, $"Staff roles changed: {memberEmail}"));
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), await Get(m, "/api/admin/health"));

        // taking access away says why; they're told, keep their account, and have no staff access left
        Assert.Equal(Words("reason_needed"), (string?)(await Act(o, "staff-remove", new { userId = member, why = "no" })).Body["error"]);
        Assert.Equal(HttpStatusCode.OK, (await Act(o, "staff-remove", new { userId = member, why = "Moved to another job" })).Status);
        Assert.Equal("buyer|0", await Row("select role || '|' || (select count(*) from staff_members where user_id = $1) from profiles where id = $1", member));
        Assert.Equal("Your staff access has ended|An owner took away your staff access to Tyrebiter: Moved to another job. Your Tyrebiter account is just as it was.",
            await Row("select title || '|' || body from notifications where user_id = $1 order by created_at desc, id desc limit 1", member));
        Assert.Equal("no", (string?)(await Json(await m.GetAsync("/api/admin/access")))["access"]);

        // every change is in the admin log, and on the Staff page
        Assert.Equal("staff-add,staff-roles,staff-remove", await Row("""
            select string_agg(action, ',' order by id) from admin_audit where actor = $1 and action in ('staff-add', 'staff-roles', 'staff-remove') and outcome = 'ok'
            """, owner));
        var log = (await Json(await o.GetAsync("/api/admin/staff")))["log"]!.AsArray();
        Assert.Contains(log, (x) => (string?)x!["action"] == "staff-remove" && (string?)x["target"] == $"userId:{member}");
    }

    [Fact]
    public async Task AccessPausesAfterFortyFiveDaysWithoutUseOrAYearUncheckedUntilAnOwnerConfirmsIt()
    {
        var (owner, ownerEmail) = await PersonAsync("ottilie", "owner");
        var (quiet, quietEmail) = await PersonAsync("quentin", "support");
        using var o = Desk(owner, ownerEmail);
        using var q = Desk(quiet, quietEmail);

        // 50 days without opening the staff pages: paused, and told why
        await api.Database.RunAsync("update staff_members set added_at = now() - interval '50 days', confirmed_at = now() - interval '50 days', seen_at = null where user_id = $1", quiet);
        Assert.Equal("""{"access":"paused","paused":"idle"}""", await (await q.GetAsync("/api/admin/access")).Content.ReadAsStringAsync());
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Paused("idle")), await Get(q, "/api/admin/messages"));
        Assert.Equal("idle", (string?)(await Json(await o.GetAsync("/api/admin/staff")))["staff"]!.AsArray().Single((x) => (string?)x!["id"] == quiet.ToString())!["paused"]);

        // an owner's never pauses
        await api.Database.RunAsync("update staff_members set added_at = now() - interval '400 days', confirmed_at = now() - interval '400 days', seen_at = null where user_id = $1", owner);
        Assert.Equal("ok", (string?)(await Json(await o.GetAsync("/api/admin/access")))["access"]);

        // an owner says they still need it: on again, and using it keeps it on
        Assert.Equal(HttpStatusCode.OK, (await Act(o, "staff-confirm", new { userId = quiet })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Get(q, "/api/admin/messages")).Status);
        Assert.Equal("true", await Row("select (seen_at > now() - interval '1 minute')::text from staff_members where user_id = $1", quiet));

        // used, but a year since anyone checked it's needed: paused again until an owner confirms it
        await api.Database.RunAsync("update staff_members set added_at = now() - interval '400 days', confirmed_at = now() - interval '400 days', seen_at = now() where user_id = $1", quiet);
        Assert.Equal("""{"access":"paused","paused":"check"}""", await (await q.GetAsync("/api/admin/access")).Content.ReadAsStringAsync());
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Paused("check")), await Get(q, "/api/admin/messages"));
    }
}
