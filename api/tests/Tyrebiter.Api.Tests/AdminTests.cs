using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>Claude for Ask Claude: answers in turn (the last one again after that), each request kept.</summary>
internal sealed class FakeChat(params JsonObject[] answers) : IClaudeChat
{
    private int next;

    public List<JsonObject> Asked { get; } = [];

    public bool Ready => true;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default)
    {
        Asked.Add((JsonObject)request.DeepClone());
        return Task.FromResult((JsonObject)answers[Math.Min(next++, answers.Length - 1)].DeepClone());
    }
}

/// <summary>The staff tools, part 1: the door, the admin log, Site health, Claude Code's fixes, Ask Claude, Insights, SEO and the settings.</summary>
[Collection("api")]
public sealed class AdminTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] Ranks = ["fail", "warn", "ok", "off"];

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<Guid> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"{who}.{id:N}@example.com");
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Ada', last_name = 'Admin', mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end
            where id = $1
            """, id, $"0474{Interlocked.Increment(ref mobiles) + 900000:D6}", admin);
        return id;
    }

    /// <summary>Signed in, with two-step sign-in passed this session (aal2) or not (aal1).</summary>
    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string aal = "aal2")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, aal: aal));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private async Task<long> ErrorAsync(string status = "open", string source = "server") => (long)(await api.Database.RunAsync("""
        insert into app_errors (fingerprint, source, name, message, route, status) values ($1, $2, 'TypeError', 'Cannot read properties of undefined', '/lot/[id]', $3) returning id
        """, $"{source}:{Guid.NewGuid():N}", source, status))!;

    private async Task<string?> LastAudit(Guid actor) =>
        await Row("select concat_ws('|', action, coalesce(target, ''), outcome, detail::text) from admin_audit where actor = $1 order by id desc limit 1", actor);

    [Fact]
    public async Task OnlyAnAdminWhoPassedTwoStepGetsIn()
    {
        var member = await MemberAsync("admin.door.member");
        var admin = await MemberAsync("admin.door.admin", admin: true);
        // not signed in: sign in first (a website whose pass ran out refreshes it and asks again)
        using var anon = api.CreateClient();
        var r = await anon.GetAsync("/api/admin/health");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        Assert.Equal("Log in first.", (string?)(await Json(r))["error"]);
        Assert.True(r.Headers.CacheControl is { Private: true, NoStore: true });

        using var plain = Client(api, member);
        r = await plain.PostAsJsonAsync("/api/admin/settings", new { key = "seo", value = new { indexnow = false } });
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("Admins only.", (string?)(await Json(r))["error"]);
        Assert.Equal("refused: settings||403|{}", await LastAudit(member));

        // an admin who hasn't given their authenticator code this session is sent to two-step sign-in, and that's logged too
        using var half = Client(api, admin, "aal1");
        r = await half.PostAsJsonAsync("/api/admin/insight", new { id = 1, status = "done" });
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("Finish two-step sign-in first (Admin asks for your authenticator code).", (string?)(await Json(r))["error"]);
        Assert.Equal("refused: insight||403|{}", await LastAudit(admin));
        r = await half.PostAsJsonAsync("/api/admin/health/ask", new { messages = new[] { new { role = "user", text = "Hi" } } });
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);

        using var full = Client(api, admin);
        r = await full.GetAsync("/api/admin/seo");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.True(r.Headers.CacheControl is { Private: true, NoStore: true });

        // the new website's staff menu asks who may come in: never refused, and never kept anywhere
        r = await anon.GetAsync("/api/admin/access");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        Assert.True(r.Headers.CacheControl is { Private: true, NoStore: true });
        // (staff roles, migration 128: an admin made straight in the database is an owner)
        foreach (var (client, want) in new[] { (plain, """{"access":"no"}"""), (half, """{"access":"mfa","roles":["owner"]}""") })
        {
            r = await client.GetAsync("/api/admin/access");
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.True(r.Headers.CacheControl is { Private: true, NoStore: true });
            Assert.Equal(want, await r.Content.ReadAsStringAsync());
        }
        await api.Database.RunAsync("""
            insert into health_checks (key, area, status, title, detail, fix) values ('test.access', 'test', 'fail', 'A test check', 'Broken on purpose', 'Nothing')
            on conflict (key) do update set status = 'fail'
            """);
        r = await full.GetAsync("/api/admin/access");
        var o = await Json(r);
        Assert.Equal("ok", (string?)o["access"]);
        Assert.Equal("""["owner"]""", o["roles"]!.ToJsonString());
        Assert.Equal(int.Parse((await Row("select count(*) from health_checks where status = 'fail'"))!, CultureInfo.InvariantCulture), (int?)o["broken"]);
        Assert.True((int?)o["broken"] >= 1);
        await api.Database.RunAsync("delete from health_checks where key = 'test.access'");
    }

    [Fact]
    public async Task SiteHealthShowsTheChecksErrorsAndFixes()
    {
        var admin = await MemberAsync("admin.health.page", admin: true);
        var open = await ErrorAsync();
        var ignored = await ErrorAsync("ignored");
        await api.Database.RunAsync("insert into clock_runs (job, started_at, ms, ok) values ('process', now() - interval '2 minutes', 900, true)");
        using var c = Client(api, admin);

        var page = await Json(await c.GetAsync("/api/admin/health?errors=ignored"));
        Assert.Equal("ignored", (string?)page["tab"]);
        Assert.Equal("cloud", (string?)page["host"]);
        Assert.False((bool)page["claude"]!);
        Assert.False((bool)page["github"]!["connected"]!);
        Assert.Contains((page["errors"] as JsonArray)!, (e) => (long)e!["id"]! == ignored);
        Assert.DoesNotContain((page["errors"] as JsonArray)!, (e) => (long)e!["id"]! == open);
        Assert.True((int)page["counts"]!["open"]! >= 1 && (int)page["counts"]!["ignored"]! >= 1, page["counts"]!.ToJsonString());
        Assert.True((page["runs"] as JsonArray)!.Count >= 1);
        Assert.IsType<JsonObject>(page["hours"]);
        Assert.IsType<JsonObject>(page["settings"]);
        // checked as the page opened (they were missing or old), worst first, with the line for the top of the page
        var checks = (page["checks"] as JsonArray)!.Select((x) => x!.AsObject()).ToList();
        Assert.True(checks.Count >= 25, $"{checks.Count}");
        var ranks = checks.Select((x) => Array.IndexOf(Ranks, (string)x["status"]!)).ToList();
        Assert.Equal(ranks.Order(), ranks);
        var overall = (string)page["overall"]!["status"]!;
        Assert.Equal(ranks[0] == 0 ? "fail" : ranks[0] == 1 ? "warn" : "ok", overall);
        Assert.False(string.IsNullOrEmpty((string?)page["lastChecked"]));

        page = await Json(await c.GetAsync("/api/admin/health?errors=whatever"));
        Assert.Equal("open", (string?)page["tab"]);
        Assert.Contains((page["errors"] as JsonArray)!, (e) => (long)e!["id"]! == open);

        // one error in full
        var detail = await Json(await c.GetAsync($"/api/admin/health/errors/{open}"));
        Assert.Equal("Cannot read properties of undefined", (string?)detail["error"]!["message"]);
        Assert.Equal("/lot/[id]", (string?)detail["error"]!["route"]);
        Assert.Empty((detail["fixes"] as JsonArray)!);
        Assert.IsType<JsonObject>(detail["hours"]);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/admin/health/errors/99999999")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/admin/health/errors/abc")).StatusCode);
    }

    [Fact]
    public async Task SiteHealthsButtonsWorkAndAreLogged()
    {
        var admin = await MemberAsync("admin.health.buttons", admin: true);
        var error = await ErrorAsync();
        using var c = Client(api, admin);
        async Task<(HttpStatusCode Status, JsonObject Body)> Post(object body)
        {
            var r = await c.PostAsJsonAsync("/api/admin/health", body);
            return (r.StatusCode, await Json(r));
        }

        var (status, body) = await Post(new { action = "error-status", id = error, status = "fixed" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Marked fixed. If it happens again it reopens here.", (string?)body["message"]);
        Assert.Equal($"fixed|{admin}|false", await Row("select concat_ws('|', status, status_by, regressed::text) from app_errors where id = $1", error));
        Assert.Equal($"site health||ok|{{\"id\": {error}, \"action\": \"error-status\", \"status\": \"fixed\"}}", await LastAudit(admin));
        (status, body) = await Post(new { action = "error-status", id = error, status = "gone" });
        Assert.Equal((HttpStatusCode.BadRequest, "Unknown status."), (status, (string?)body["error"]));
        (status, body) = await Post(new { action = "error-status", id = error, status = "open" });
        Assert.Equal("Reopened.", (string?)body["message"]);

        // the alert settings (kept as they were for the other tests)
        var was = await Row("select value::text from settings where key = 'health'");
        try
        {
            (status, body) = await Post(new { action = "settings", alerts = false, db_limit_gb = 16 });
            Assert.Equal("Saved.", (string?)body["message"]);
            Assert.Equal("false|true|16", await Row("select concat_ws('|', value->>'alerts', value->>'sms', value->>'db_limit_gb') from settings where key = 'health'"));
        }
        finally
        {
            if (was is null) await api.Database.RunAsync("delete from settings where key = 'health'");
            else await api.Database.RunAsync("update settings set value = $1::jsonb where key = 'health'", was);
        }

        // the one-press fixes: messages that gave up go back in the queue; the clock's urgent steps run now
        var failed = (long)(await api.Database.RunAsync("""
            insert into outbox (channel, to_addr, kind, title, status, attempts) values ('email', 'gave.up@example.com', 'account', 'Gave up', 'failed', 5) returning id
            """))!;
        (status, body) = await Post(new { action = "quick-fix", fix = "retry-messages" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Matches(@"^\d+ messages? put back in the queue\. They go out within a minute\.$", (string?)body["message"]);
        Assert.Equal("queued|0", await Row("select status || '|' || attempts from outbox where id = $1", failed));
        (status, body) = await Post(new { action = "quick-fix", fix = "run-clock" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Matches(@"^Done\. Closed \d+ listings?, finished \d+ sales? and sent \d+ messages?( \(\d+ failed\))?\.$", (string?)body["message"]);
        // (somebody really holding the database up is the database's own test: tests/db, migration 180)
        (status, body) = await Post(new { action = "quick-fix", fix = "let-go" });
        Assert.Equal((HttpStatusCode.OK, "Nothing's holding the database up now."), (status, (string?)body["message"]));
        (status, body) = await Post(new { action = "quick-fix", fix = "constructor" });
        Assert.Equal((HttpStatusCode.BadRequest, "Unknown fix."), (status, (string?)body["error"]));

        (status, body) = await Post(new { action = "run" });
        Assert.Matches(@"^Checked\. ", (string?)body["message"]);
        (status, body) = await Post(new { action = "nothing" });
        Assert.Equal((HttpStatusCode.BadRequest, "Unknown action."), (status, (string?)body["error"]));
        (status, body) = await Post(new { action = "fix-sync", id = 99999999 });
        Assert.Equal((HttpStatusCode.BadRequest, "That fix request doesn't exist."), (status, (string?)body["error"]));
    }

    [Fact]
    public async Task ClaudeCodeGetsTheJobAndItsChangeGoesLiveOnlyOnceTested()
    {
        var github = new FakeGitHub();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IGitHub>(github)));
        var admin = await MemberAsync("admin.fixes", admin: true);
        var error = await ErrorAsync();
        using var c = Client(host, admin);
        async Task<(HttpStatusCode Status, JsonObject Body)> Post(object body)
        {
            var r = await c.PostAsJsonAsync("/api/admin/health", body);
            return (r.StatusCode, await Json(r));
        }
        github.Answers["/repos/{repo}"] = new JsonObject { ["private"] = true };
        const string Task = "Find out why this server error happens and fix the cause.";

        // what would be sent, then sent
        var (status, body) = await Post(new { action = "fix-preview", task = Task, errorId = error });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Fix: TypeError: Cannot read properties of undefined", (string?)body["title"]);
        Assert.StartsWith("@claude please fix this problem on the live Tyrebiter site.", (string?)body["body"], StringComparison.Ordinal);
        Assert.Contains("Secret Manager", (string?)body["body"], StringComparison.Ordinal);
        Assert.False((bool)body["publicRepo"]!);
        (status, body) = await Post(new { action = "fix-create", task = "fix it", errorId = error });
        Assert.Equal((HttpStatusCode.BadRequest, "Say what you'd like Claude Code to do (a sentence or two)."), (status, (string?)body["error"]));
        var issue = 7000 + Interlocked.Increment(ref mobiles);
        github.Writes["POST /repos/{repo}/issues"] = new JsonObject { ["number"] = issue, ["html_url"] = $"https://github.com/x/y/issues/{issue}" };
        (status, body) = await Post(new { action = "fix-create", task = Task, errorId = error });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Sent. Claude Code usually starts within a minute; its progress shows here.", (string?)body["message"]);
        var fix = (long)body["fix"]!["id"]!;
        Assert.Equal(issue, (int)body["fix"]!["issue_number"]!);
        var sent = github.Sent.Single();
        Assert.Equal(("POST", "/repos/{repo}/issues"), (sent.Method, sent.Path));
        Assert.Equal("[\"site-health\"]", sent.Body!["labels"]!.ToJsonString());
        Assert.Contains($"(fix #{fix})", (string)sent.Body!["body"]!, StringComparison.Ordinal);
        Assert.Equal($"sent|{error}|{issue}", await Row("select concat_ws('|', status, error_id, issue_number) from fix_requests where id = $1", fix));

        // a reply goes to Claude Code as a comment, and its older comments stop counting
        (status, body) = await Post(new { action = "fix-reply", id = fix, text = "Also check the deposit page." });
        Assert.Equal("Sent to Claude Code.", (string?)body["message"]);
        Assert.Equal(("POST", $"/repos/{{repo}}/issues/{issue}/comments", "@claude Also check the deposit page."),
            (github.Sent[^1].Method, github.Sent[^1].Path, (string?)github.Sent[^1].Body!["body"]));

        // no branch yet: nothing to open a pull request for
        github.Answers[$"/repos/{{repo}}/issues/{issue}"] = new JsonObject { ["state"] = "open" };
        github.Answers[$"/repos/{{repo}}/issues/{issue}/comments?per_page=100"] = new JsonArray();
        (status, body) = await Post(new { action = "fix-pr", id = fix });
        Assert.Equal((HttpStatusCode.BadRequest, "Claude Code hasn't pushed a change for this yet."), (status, (string?)body["error"]));

        // Claude Code finishes on a branch: a pull request is opened for it
        var branch = $"claude/issue-{issue}-20261217";
        var at = DateTime.UtcNow.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        github.Answers[$"/repos/{{repo}}/issues/{issue}/comments?per_page=100"] = new JsonArray(new JsonObject
        {
            ["body"] = $"**Claude finished @rory's task** —— [View job run](https://github.com/x/y/actions/runs/1)\n\n---\nFixed the null check.\n\n[`{branch}`](https://github.com/x/y/tree/{branch})",
            ["updated_at"] = at, ["user"] = new JsonObject { ["login"] = "claude[bot]" },
        });
        github.Answers[$"/repos/{{repo}}/pulls?state=all&head={Uri.EscapeDataString($"tyrebiter:{branch}")}"] = new JsonArray();
        github.Writes["POST /repos/{repo}/pulls"] = new JsonObject { ["number"] = 88, ["html_url"] = "https://github.com/x/y/pull/88" };
        (status, body) = await Post(new { action = "fix-pr", id = fix });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Pull request opened. The tests run now.", (string?)body["message"]);
        Assert.Equal(("pr", 88), ((string?)body["fix"]!["status"], (int)body["fix"]!["pr_number"]!));
        var pull = github.Sent[^1];
        Assert.Equal(("POST", "/repos/{repo}/pulls", branch, "main"), (pull.Method, pull.Path, (string?)pull.Body!["head"], (string?)pull.Body!["base"]));
        Assert.Equal($"Fixes #{issue}.\n\nOpened from Admin → Site health (fix #{fix}). Claude Code's summary is on the issue.", (string?)pull.Body!["body"]);

        // the change as it stands: its tests, size and files (a migration is flagged for a closer look)
        github.Answers["/repos/{repo}/pulls/88"] = new JsonObject
        {
            ["number"] = 88, ["state"] = "open", ["merged"] = false, ["html_url"] = "https://github.com/x/y/pull/88", ["mergeable"] = true,
            ["head"] = new JsonObject { ["sha"] = "abc123" }, ["additions"] = 5, ["deletions"] = 1, ["changed_files"] = 2,
        };
        github.Answers["/repos/{repo}/commits/abc123/check-runs?per_page=100"] = new JsonObject
        {
            ["check_runs"] = new JsonArray(new JsonObject { ["name"] = "test", ["status"] = "completed", ["conclusion"] = "failure" }),
        };
        github.Answers["/repos/{repo}/pulls/88/files?per_page=100"] = new JsonArray(
            new JsonObject { ["filename"] = "src/lib/format.ts" }, new JsonObject { ["filename"] = "supabase/migrations/20261218000058_fix.sql" });
        github.Answers["/repos/{repo}/deployments?sha=abc123&per_page=5"] = new JsonArray();
        (status, body) = await Post(new { action = "fix-sync", id = fix });
        Assert.Equal(HttpStatusCode.OK, status);
        var f = body["fix"]!;
        Assert.Equal(("failing", "abc123", 2, true), ((string?)f["checks"]!["state"], (string?)f["head_sha"], (f["changed"] as JsonArray)!.Count, (bool)f["mergeable"]!));
        Assert.Equal("[\"supabase/migrations/20261218000058_fix.sql\"]", f["sensitive"]!.ToJsonString());
        Assert.Null(f["preview"]);

        // only the change that was shown, and only once its tests pass
        (status, body) = await Post(new { action = "fix-merge", id = fix, sha = "other" });
        Assert.Equal((HttpStatusCode.BadRequest, "Claude Code changed this since you looked at it. Have a look at the new version, then press Put it live again."), (status, (string?)body["error"]));
        (status, body) = await Post(new { action = "fix-merge", id = fix, sha = "abc123" });
        Assert.Equal((HttpStatusCode.BadRequest, "The tests failed (test). Reply to Claude Code and ask it to fix them."), (status, (string?)body["error"]));
        github.Answers["/repos/{repo}/commits/abc123/check-runs?per_page=100"] = new JsonObject
        {
            ["check_runs"] = new JsonArray(new JsonObject { ["name"] = "test", ["status"] = "completed", ["conclusion"] = "success" }),
        };
        github.Writes["PUT /repos/{repo}/pulls/88/merge"] = new JsonObject { ["merged"] = true };
        (status, body) = await Post(new { action = "fix-merge", id = fix, sha = "abc123" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Done. CI is putting it live now (about 10 minutes). If the error comes back, it'll reopen here by itself.", (string?)body["message"]);
        var merge = github.Sent[^1];
        Assert.Equal(("PUT", "squash", "abc123", "Fix: TypeError: Cannot read properties of undefined (#88)"),
            (merge.Method, (string?)merge.Body!["merge_method"], (string?)merge.Body!["sha"], (string?)merge.Body!["commit_title"]));
        Assert.Equal($"merged|{admin}", await Row("select concat_ws('|', status, merged_by) from fix_requests where id = $1", fix));
        Assert.Equal($"fixed|{admin}", await Row("select concat_ws('|', status, status_by) from app_errors where id = $1", error));
        Assert.Equal("site health|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 and detail->>'action' = 'fix-merge' order by id desc limit 1", admin));

        // another, closed: its pull request and issue are closed on GitHub too
        var other = (long)(await api.Database.RunAsync("""
            insert into fix_requests (title, brief, status, issue_number, pr_number, created_by) values ('Not needed', 'brief', 'pr', 9001, 91, $1) returning id
            """, admin))!;
        (status, body) = await Post(new { action = "fix-close", id = other });
        Assert.Equal("Closed.", (string?)body["message"]);
        Assert.Contains(github.Sent, (s) => s.Method == "PATCH" && s.Path == "/repos/{repo}/pulls/91" && (string?)s.Body!["state"] == "closed");
        Assert.Contains(github.Sent, (s) => s.Method == "PATCH" && s.Path == "/repos/{repo}/issues/9001" && (string?)s.Body!["state_reason"] == "not_planned");
        Assert.Equal("closed", await Row("select status from fix_requests where id = $1", other));
    }

    private static List<JsonObject> Events(string text) =>
        [.. text.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select((l) => JsonNode.Parse(l)!.AsObject())];

    [Fact]
    public async Task AskClaudeLooksThenSuggestsButChangesNothing()
    {
        var admin = await MemberAsync("admin.ask", admin: true);
        var error = await ErrorAsync();
        var github = new FakeGitHub();
        github.Files["/repos/{repo}/contents/CLAUDE.md?ref=main"] = "# Tyrebiter\nRead me first.";
        var chat = new FakeChat(
            new JsonObject
            {
                ["stop_reason"] = "tool_use",
                ["content"] = new JsonArray(
                    new JsonObject { ["type"] = "text", ["text"] = "Let me look." },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t1", ["name"] = "site_health", ["input"] = new JsonObject() },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t2", ["name"] = "error_detail", ["input"] = new JsonObject { ["id"] = error } },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t3", ["name"] = "suggest_quick_fix", ["input"] = new JsonObject { ["fix"] = "retry-messages", ["why"] = "Emails gave up." } },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t4", ["name"] = "draft_claude_code_task", ["input"] = new JsonObject { ["task"] = "Fix the null check." } },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t5", ["name"] = "read_file", ["input"] = new JsonObject { ["path"] = "CLAUDE.md" } },
                    new JsonObject { ["type"] = "tool_use", ["id"] = "t6", ["name"] = "read_file", ["input"] = new JsonObject { ["path"] = ".env" } }),
            },
            new JsonObject { ["stop_reason"] = "end_turn", ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "The email sender gave up. Press Retry failed messages." }) });
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) =>
        {
            s.AddSingleton<IGitHub>(github);
            s.AddSingleton<IClaudeChat>(chat);
        }));
        using var c = Client(host, admin);
        var r = await c.PostAsJsonAsync("/api/admin/health/ask", new { messages = new[] { new { role = "user", text = "Why are emails failing?" } }, errorId = error });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("application/x-ndjson; charset=utf-8", r.Content.Headers.ContentType?.ToString());
        var events = Events(await r.Content.ReadAsStringAsync());
        Assert.Equal(["step", "step", "step", "action", "step", "draft", "step", "step", "text", "done"], events.Select((e) => (string)e["type"]!));
        Assert.Equal(["Checking the health checks", $"Opening error #{error}", "Suggesting a fix", "Writing a brief for Claude Code", "Reading CLAUDE.md", "Reading .env"],
            events.Where((e) => (string)e["type"]! == "step").Select((e) => (string)e["text"]!));
        Assert.Equal(("retry-messages", "Retry failed messages", "Emails gave up."), ((string?)events[3]["fix"], (string?)events[3]["label"], (string?)events[3]["why"]));
        Assert.Equal(("Fix the null check.", error), ((string?)events[5]["task"], (long)events[5]["errorId"]!));
        Assert.Null(events[5]["checkKey"]);
        Assert.Equal("The email sender gave up. Press Retry failed messages.", (string?)events[8]["text"]);
        Assert.Equal("The email sender gave up. Press Retry failed messages.", await Row("select diagnosis from app_errors where id = $1", error));

        // what Claude was told: the cloud's prompt, the error being looked at, read-only tools (the code too, with GitHub)
        var first = chat.Asked[0];
        var system = (string)first["system"]![0]!["text"]!;
        Assert.Contains("Google Cloud Run", system, StringComparison.Ordinal);
        Assert.Contains("in Brisbane.", system, StringComparison.Ordinal);
        Assert.EndsWith($"The founder is looking at error #{error}.", system, StringComparison.Ordinal);
        Assert.Equal("claude-sonnet-5-6", (string?)first["model"]);
        var tools = (first["tools"] as JsonArray)!;
        Assert.Contains(tools, (t) => (string)t!["name"]! == "read_file");
        Assert.NotNull(tools[^1]!["cache_control"]);
        Assert.Null(tools[0]!["cache_control"]);
        var results = (chat.Asked[1]["messages"]![2]!["content"] as JsonArray)!.Select((x) => x!.AsObject()).ToList();
        Assert.Equal(6, results.Count);
        Assert.StartsWith("[", (string)results[0]["content"]!, StringComparison.Ordinal);
        Assert.Contains("Cannot read properties of undefined", (string)results[1]["content"]!, StringComparison.Ordinal);
        Assert.Equal("Shown to the founder as a button. They decide whether to press it.", (string?)results[2]["content"]);
        Assert.Equal("CLAUDE.md (lines 1-2 of 2)\n1\t# Tyrebiter\n2\tRead me first.", (string?)results[4]["content"]);
        Assert.Equal(("That didn't work: That file can't be read from here (code and docs only).", true), ((string?)results[5]["content"], (bool)results[5]["is_error"]!));

        // a question first; and without a key, how to add one (worded for Google Cloud)
        events = Events(await (await c.PostAsJsonAsync("/api/admin/health/ask", new { messages = Array.Empty<object>() })).Content.ReadAsStringAsync());
        Assert.Equal("error|Ask a question first.", $"{events.Single()["type"]}|{events.Single()["text"]}");
        using var plain = Client(api, admin);
        events = Events(await (await plain.PostAsJsonAsync("/api/admin/health/ask", new { messages = new[] { new { role = "user", text = "Hi" } } })).Content.ReadAsStringAsync());
        Assert.Equal("error|Ask Claude needs an Anthropic API key (anthropic-api-key in Secret Manager).", $"{events.Single()["type"]}|{events.Single()["text"]}");
    }

    [Fact]
    public async Task InsightsAndSeoServeTheirPages()
    {
        var admin = await MemberAsync("admin.insights", admin: true);
        var key = $"test:{Guid.NewGuid():N}";
        await api.Database.RunAsync("""
            insert into insights (key, day, severity, area, title, body) values
              ($1, (now() at time zone 'Australia/Brisbane')::date - 2, 'watch', 'Sales', 'Older', 'b'),
              ($1, (now() at time zone 'Australia/Brisbane')::date, 'act', 'Sales', 'Newest', 'b')
            """, key);
        using var c = Client(api, admin);

        var page = await Json(await c.GetAsync("/api/admin/insights?days=7"));
        Assert.Equal(7, (int)page["days"]!);
        var today = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane"));
        Assert.Equal((today.AddDays(-6).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
            ((string?)page["from"], (string?)page["to"]));
        Assert.Equal(today.AddDays(-13).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), (string?)page["prevFrom"]);
        Assert.Equal(15, page["series"]!.AsObject().Count);
        Assert.IsType<JsonObject>(page["cur"]!["sum"]);
        Assert.IsType<JsonArray>(page["searches"]);
        Assert.Equal("Newest", (string?)page["insights"]!.AsArray().Single((i) => (string)i!["key"]! == key)!["title"]);
        Assert.Equal(30, (int)(await Json(await c.GetAsync("/api/admin/insights?days=13")))["days"]!);

        // an insight dealt with, then a status that isn't one
        var id = (long)(await api.Database.RunAsync("select id from insights where key = $1 and title = 'Newest'", key))!;
        var r = await c.PostAsJsonAsync("/api/admin/insight", new { id, status = "done" });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("done", await Row("select status from insights where id = $1", id));
        Assert.Equal($"insight|id:{id}|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        r = await c.PostAsJsonAsync("/api/admin/insight", new { id, status = "later" });
        Assert.Equal("Choose done or dismissed.", (string?)(await Json(r))["error"]);

        // SEO: what to fix first (however new the rest are, and however many), Google's numbers, and whether Search Console is
        // connected
        var act = $"page_slow:/{Guid.NewGuid():N}";
        await api.Database.RunAsync("""
            insert into seo_issues (key, kind, target, severity, message, last_seen) values ($1, 'page_slow', '/a', 'act', 'Slow.', now() + interval '1 day'),
              ($2, 'page_h1', '/b', 'info', 'Two headings.', now() + interval '2 days')
            """, act, $"page_h1:/{Guid.NewGuid():N}");
        var seo = await Json(await c.GetAsync("/api/admin/seo"));
        var issues = seo["issues"]!.AsArray().Select((i) => i!.AsObject()).ToList();
        var order = issues.Select((i) => (string)i["severity"]! switch { "act" => 0, "watch" => 1, _ => 2 }).ToList();
        Assert.Equal(order.Order(), order);
        Assert.Contains(issues, (i) => (string)i["message"]! == "Slow." && !i.ContainsKey("last_seen"));
        Assert.Equal((28, false), ((int)seo["days"]!, (bool)seo["connected"]!));
        Assert.IsType<JsonObject>(seo["google"]);
        Assert.IsType<JsonArray>(seo["queries"]);
        Assert.IsType<JsonArray>(seo["opportunities"]);
    }

    [Fact]
    public async Task InsightsCountTheMarketplacesOwnFeesAsRevenue()
    {
        // migration 61: in the marketplace, revenue is Tyrebiter's own fees (ex GST, less refunds), never $0
        var admin = await MemberAsync("admin.revenue", admin: true);
        var seller = await MemberAsync($"revenue.seller.{Guid.NewGuid():N}@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, seller_id) values ('draft', 'Revenue Test Tinnie', 'boats', 'QLD', 'Cleveland', $1) returning id
            """, seller))!;
        await api.Database.RunAsync("insert into listing_fees (lot_id, seller_id, amount, gst, plan) values ($1, $2, 49, 4.45, '{\"package\":\"basic\",\"extras\":[]}')", lot, seller);
        using var c = Client(api, admin);
        var r = await c.PostAsJsonAsync("/api/admin/insights-refresh", new { days = 1 });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);

        const string today = "(now() at time zone 'Australia/Brisbane')::date";
        decimal Line(object? v) => v is null or DBNull ? 0 : Convert.ToDecimal(v, CultureInfo.InvariantCulture);
        var fees = Line(await api.Database.RunAsync($"select value from metric_values where day = {today} and metric = 'listing_fees' and dim = ''"));
        Assert.True(fees >= 44.55m, $"{fees}");
        var money = Line(await api.Database.RunAsync($"select sum(value) from metric_values where day = {today} and dim = '' and metric in ('listing_fees', 'success_fees', 'store_fees', 'balance_fees', 'service_fees')"));
        Assert.Equal(money, Line(await api.Database.RunAsync($"select value from metric_values where day = {today} and metric = 'revenue' and dim = ''")));

        var page = await Json(await c.GetAsync("/api/admin/insights?days=7"));
        Assert.True((decimal)page["cur"]!["sum"]!["listing_fees"]! >= 44.55m);
        Assert.True((decimal)page["cur"]!["sum"]!["revenue"]! >= 44.55m);
    }

    [Fact]
    public async Task TheInformationButtonsAndSettingsAreTheWebsites()
    {
        var admin = await MemberAsync("admin.actions", admin: true);
        using var c = Client(api, admin);
        async Task<(HttpStatusCode Status, JsonObject Body)> Post(string action, object body)
        {
            var r = await c.PostAsJsonAsync($"/api/admin/{action}", body);
            return (r.StatusCode, await Json(r));
        }

        // a setting is checked the website's way before it's saved, and the API reads the new one straight away
        var (status, body) = await Post("settings", new { key = "fees", value = new { surcharge_rate = 0.015 } });
        Assert.Equal((HttpStatusCode.BadRequest, "Card surcharges on Visa, Mastercard and eftpos are banned from 1 October 2026. Keep it at 0."), (status, (string?)body["error"]));
        Assert.Equal("settings|key:fees|400", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        (status, body) = await Post("settings", new { key = "moon", value = new { } });
        Assert.Equal((HttpStatusCode.BadRequest, "Unknown setting."), (status, (string?)body["error"]));
        (status, body) = await Post("settings", new { key = "seo" });
        Assert.Equal((HttpStatusCode.BadRequest, "Nothing to save."), (status, (string?)body["error"]));
        var settings = api.Services.GetRequiredService<Settings>();
        var was = await Row("select value::text from settings where key = 'seo'");
        try
        {
            Assert.NotNull(await settings.GetAsync("seo"));
            (status, body) = await Post("settings", new { key = "seo", value = new { indexnow = false, indexnow_last = "2026-12-17T00:00:00Z" } });
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.True((bool)body["ok"]!);
            Assert.Equal("false", (string?)(await settings.GetAsync("seo"))?["indexnow"]?.ToJsonString());

            // pings to search engines stop when they're switched off
            (status, body) = await Post("indexnow", new { });
            Assert.Equal((true, 0, "IndexNow is switched off."), ((bool)body["ok"]!, (int)body["sent"]!, (string?)body["reason"]));
        }
        finally
        {
            if (was is null) await api.Database.RunAsync("delete from settings where key = 'seo'");
            else await api.Database.RunAsync("update settings set value = $1::jsonb where key = 'seo'", was);
        }

        (status, body) = await Post("gsc-sync", new { });
        Assert.Equal((true, 0, "Search Console isn't connected."), ((bool)body["ok"]!, (int)body["rows"]!, (string?)body["reason"]));
        (status, body) = await Post("insights-refresh", new { days = 1 });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True((int)body["insights"]! >= 0);
        Assert.True(await Row("select count(*) from metric_values where day = (now() at time zone 'Australia/Brisbane')::date") is not "0");
        (status, body) = await Post("briefing-send", new { kind = "daily" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True((int)body["queued"]! >= 1, body.ToJsonString());
        (status, body) = await Post("teleport", new { id = 3 });
        Assert.Equal((HttpStatusCode.NotFound, "Unknown action"), (status, (string?)body["error"]));
        Assert.Equal("teleport|id:3|404", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
    }
}
