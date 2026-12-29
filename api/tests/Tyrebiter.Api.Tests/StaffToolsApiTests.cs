using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The last of the staff tools, through the API: how long members wait for our team (migration 171), a person checking some of
/// what Claude passed (migration 170), month-end (migration 172), and who comes back (migration 173). Each is only for the roles
/// whose work it is, and everything done is in the admin log.
/// </summary>
[Collection("api")]
public sealed class StaffToolsApiTests(ApiFactory api)
{
    private async Task<(HttpClient Client, Guid Id)> StaffAsync(string tag, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{tag}.tools@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set first_name = $2, last_name = 'Tools', role = case when $3 then 'admin' else role end where id = $1", id, tag, roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        var client = api.MemberClient(id, email);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return (client, id);
    }

    private static readonly string[] NoRule = ["nope"], PhotoRule = ["photos"];

    private static Uri At(string path) => new(path, UriKind.Relative);
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
    private static async Task<(HttpStatusCode Status, JsonObject Answer)> Post(HttpClient c, string action, object body)
    {
        using var res = await c.PostAsJsonAsync(At($"/api/admin/{action}"), body);
        return (res.StatusCode, await Json(res));
    }

    [Fact]
    public async Task HowLongMembersWaitIsForTheRolesThatDealWithThem()
    {
        var (sue, _) = await StaffAsync("sue", "support");
        var (mark, _) = await StaffAsync("mark", "marketing");
        var (member, _) = await StaffAsync("wes");
        Assert.Equal(HttpStatusCode.Forbidden, (await member.GetAsync(At("/api/admin/waits"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mark.GetAsync(At("/api/admin/waits"))).StatusCode);

        // one message came in two days ago and was dealt with a day later; one's still waiting, overdue
        await api.Database.RunAsync("""
            insert into queue_waits (kind, item, came, due, left_at, dealt) values
              ('message', 'tools-1', now() - interval '50 hours', now() - interval '20 hours', now() - interval '26 hours', true),
              ('message', 'tools-2', now() - interval '90 hours', now() - interval '60 hours', null, null)
            """);
        var page = JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=28")))!;
        Assert.Equal(28, (int)page["days"]!);
        var kinds = page["kinds"]!.AsArray().ToDictionary((k) => (string)k!["kind"]!, (k) => k!);
        Assert.Equal(["courier", "dispute", "message", "sale"], kinds.Keys.Order(StringComparer.Ordinal));
        Assert.True((int)kinds["message"]["done"]! >= 1 && (int)kinds["message"]["overdue"]! >= 1, kinds["message"].ToJsonString());
        Assert.Equal(28, page["over"]!.AsArray().Count);
        // a length of time that isn't one of the three is four weeks
        Assert.Equal(28, (int)JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=abc")))!["days"]!);
        Assert.Equal(91, (int)JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=91")))!["days"]!);

        // the spreadsheet: only their kinds, never whose they were; and it's in the admin log
        using var sheet = await sue.GetAsync(At("/api/admin-export/waits"));
        Assert.Equal("text/csv", sheet.Content.Headers.ContentType!.MediaType);
        var csv = await sheet.Content.ReadAsStringAsync();
        Assert.StartsWith("Month,What,Dealt with,On time", csv.TrimStart('\uFEFF'), StringComparison.Ordinal);
        Assert.Contains(",Message,", csv, StringComparison.Ordinal);
        Assert.DoesNotContain("Cash-out", csv, StringComparison.Ordinal);
        Assert.Equal(1L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'export waits'"));
        await api.Database.RunAsync("delete from queue_waits where item in ('tools-1', 'tools-2')");
    }

    [Fact]
    public async Task APersonChecksSomeOfWhatClaudePassed()
    {
        var (sam, samId) = await StaffAsync("sam", "safety");
        var (sue, _) = await StaffAsync("suzy", "support");
        var (olive, _) = await StaffAsync("olive", "owner");
        Assert.Equal(HttpStatusCode.Forbidden, (await sue.GetAsync(At("/api/admin/checks"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(sue, "screen-sample", new { sampleId = 1, right = true })).Status);

        // two live listings Claude passed, picked for someone to look at
        var picked = JsonNode.Parse((string)(await api.Database.RunAsync("""
            with l as (select id from lots where status = 'live' order by id limit 2),
                 c as (update screen_checks x set current = false from l where x.kind = 'listing' and x.item = l.id::text and x.current returning x.id),
                 n as (insert into screen_checks (kind, item, lot_id, fingerprint, current, status, checked_at, model, verdict)
                       select 'listing', l.id::text, l.id, 'tools', true, 'done', now() - interval '1 hour', 'claude-check', 'ok' from l where (select count(*) from c) >= 0 returning id, lot_id, item, checked_at),
                 s as (insert into screen_samples (check_id, kind, item, lot_id, model, checked_at) select id, 'listing', item, lot_id, 'claude-check', checked_at from n returning id, lot_id)
            select jsonb_agg(jsonb_build_object('id', id, 'lot', lot_id) order by id)::text from s
            """))!)!.AsArray();
        var (first, second) = ((long)picked[0]!["id"]!, (long)picked[1]!["id"]!);

        var page = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/checks")))!;
        var one = page["waiting"]!.AsArray().Single((x) => (long)x!["id"]! == first)!;
        Assert.Contains("Title: ", (string)one["text"]!, StringComparison.Ordinal);
        Assert.Contains("Description:", (string)one["text"]!, StringComparison.Ordinal);
        // and it's in trust and safety's queue
        var queue = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/queue?kind=sample")))!;
        Assert.Contains(queue["items"]!.AsArray(), (x) => (string?)x!["id"] == first.ToString(System.Globalization.CultureInfo.InvariantCulture));

        // refusals in words
        Assert.Equal((HttpStatusCode.BadRequest, "Say whether Claude was right."), Said(await Post(sam, "screen-sample", new { sampleId = first })));
        Assert.Equal((HttpStatusCode.NotFound, "That one isn't there any more."), Said(await Post(sam, "screen-sample", new { sampleId = "x", right = true })));
        Assert.Equal((HttpStatusCode.BadRequest, "Say which rule it broke."), Said(await Post(sam, "screen-sample", new { sampleId = second, right = false, reasons = NoRule, note = "Something" })));

        Assert.Equal(HttpStatusCode.OK, (await Post(sam, "screen-sample", new { sampleId = first, right = true })).Status);
        var missed = await Post(sam, "screen-sample", new { sampleId = second, right = false, reasons = PhotoRule, note = "Photo 2 is someone else's ad." });
        Assert.Equal(HttpStatusCode.OK, missed.Status);
        Assert.Equal((long)picked[1]!["lot"]!, (long)missed.Answer["sample"]!["lot"]!);
        page = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/checks")))!;
        Assert.Contains(page["missed"]!.AsArray(), (x) => (long)x!["id"]! == second && (string?)x["by"] == "sam Tools" && (string?)x["note"] == "Photo 2 is someone else's ad.");
        Assert.Equal(2L, await api.Database.RunAsync("select count(*) from admin_audit where actor = $1 and action = 'screen-sample' and outcome = 'ok'", samId));

        // a flag that was right, saying what was done
        var flag = await api.Database.RunAsync("""
            update screen_checks set status = 'done', verdict = 'flag', reasons = '{contact}', checked_at = now(), cleared_at = null where id = (select check_id from screen_samples where id = $1) returning id
            """, first);
        Assert.Equal((HttpStatusCode.BadRequest, "Say why, in a few words."), Said(await Post(sam, "screen", new { @do = "right", checkId = flag, note = "ok" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(sam, "screen", new { @do = "right", checkId = flag, note = "Took the number out." })).Status);
        Assert.Equal(true, await api.Database.RunAsync("select cleared_right from screen_checks where id = $1", flag));

        // how many a week is trust and safety's; the checks themselves are an owner's
        Assert.Equal(12, (int)(await Post(sam, "screen-settings", new { sample = 12 })).Answer["settings"]!["sample"]!);
        Assert.Equal((HttpStatusCode.BadRequest, "Only an owner can turn the checks on or off, or change how many photos they see."), Said(await Post(sam, "screen-settings", new { on = false })));
        Assert.False((bool)(await Post(olive, "screen-settings", new { on = false })).Answer["settings"]!["on"]!);
        Assert.True((bool)(await Post(olive, "screen-settings", new { on = true, sample = 10 })).Answer["settings"]!["on"]!);
        await api.Database.RunAsync("delete from screen_samples");
    }

    private static (HttpStatusCode, string?) Said((HttpStatusCode Status, JsonObject Answer) a) => (a.Status, (string?)a.Answer["error"]);

    [Fact]
    public async Task AMonthIsClosedOnceItsDoneAndItsReportGoesToTheAccountant()
    {
        var (finn, _) = await StaffAsync("finn", "finance");
        var (olive, _) = await StaffAsync("olive", "owner");
        var (susan, _) = await StaffAsync("susan", "support");
        var (mel, melId) = await StaffAsync("mel");
        foreach (var c in new[] { susan, mel })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync(At("/api/admin/month-end"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync(At("/api/admin-export/month-end?m=2023-01&what=report"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(c, "month-close", new { month = "2023-01" })).Status);
        }

        // January 2023: one member puts $100 on their balance by bank transfer, and the fee for it is ours
        await api.Database.RunAsync("""
            with t as (insert into balance_topups (user_id, amount, fee, total, method, status, created_at, paid_at)
                       values ($1, 100, 2.20, 102.20, 'bank', 'paid', '2023-01-10 09:00+10', '2023-01-10 09:00+10') returning id)
            insert into balance_entries (user_id, kind, amount, topup_id, created_at) select $1, 'topup', 100, id, '2023-01-10 09:00+10' from t
            """, melId);
        try
        {
            // it opens on the first month that's over and isn't closed, and says what's left
            var page = JsonNode.Parse(await finn.GetStringAsync(At("/api/admin/month-end")))!;
            Assert.Equal("2023-01", (string)page["month"]!);
            Assert.Null(page["closed"]);
            var steps = page["steps"]!.AsArray().ToDictionary((x) => (string)x!["key"]!, (x) => (bool)x!["done"]!);
            Assert.True(steps["ended"] && steps["earlier"] && steps["stripe"] && !steps["bank"], page["steps"]!.ToJsonString());
            Assert.Equal((2.20, 0.20), ((double)page["bas"]!["sales"]!, (double)page["bas"]!["gst_sales"]!));
            // a month that isn't one is the same as none
            Assert.Equal("2023-01", (string)JsonNode.Parse(await finn.GetStringAsync(At("/api/admin/month-end?m=2023-13")))!["month"]!);

            // the statement isn't in: not without saying why
            var (status, answer) = await Post(finn, "month-close", new { month = "2023-01" });
            Assert.Equal((HttpStatusCode.BadRequest, "There's something left to do first."), (status, (string)answer["error"]!));
            (status, answer) = await Post(finn, "month-close", new { month = "2023-01", anyway = true, note = " " });
            Assert.Equal((HttpStatusCode.BadRequest, "Say why you're closing it with that left to do."), (status, (string)answer["error"]!));
            (status, answer) = await Post(finn, "month-close", new { month = "2023-01", anyway = true, note = "The statement's on its way" });
            Assert.True(status == HttpStatusCode.OK, answer.ToJsonString());
            Assert.Equal("bank", (string)answer["month"]!["undone"]![0]!);

            // the report: a PDF named for its month, and each spreadsheet
            using (var pdf = await finn.GetAsync(At("/api/admin-export/month-end?m=2023-01&what=report")))
            {
                Assert.Equal("application/pdf", pdf.Content.Headers.ContentType!.MediaType);
                Assert.Equal("Tyrebiter-month-end-2023-01.pdf", pdf.Content.Headers.ContentDisposition!.FileName!.Trim('"'));
                Assert.StartsWith("%PDF-", System.Text.Encoding.ASCII.GetString((await pdf.Content.ReadAsByteArrayAsync())[..5]), StringComparison.Ordinal);
            }
            var csv = await finn.GetStringAsync(At("/api/admin-export/month-end?m=2023-01&what=accounts"));
            Assert.Contains("2110,Members' balances,2110,0,0,100,-100", csv, StringComparison.Ordinal);
            Assert.Contains("2023-01-10,2023-01-10 09:00,topup paid", await finn.GetStringAsync(At("/api/admin-export/month-end?m=2023-01&what=journals")), StringComparison.Ordinal);
            using (var none = await finn.GetAsync(At("/api/admin-export/month-end?m=2023-01&what=everything")))
            {
                Assert.Equal((HttpStatusCode.BadRequest, "Choose which spreadsheet."), (none.StatusCode, await none.Content.ReadAsStringAsync()));
            }

            // a top-up from that January that's only found now goes on the first open day, not into the month that's closed
            Assert.Equal("2023-02-01 (from 20 January 2023)", (string)(await api.Database.RunAsync("""
                with t as (insert into balance_topups (user_id, amount, fee, total, method, status, created_at, paid_at)
                           values ($1, 50, 1.10, 51.10, 'bank', 'paid', '2023-01-20 09:00+10', '2023-01-20 09:00+10') returning id),
                     e as (insert into balance_entries (user_id, kind, amount, topup_id, created_at) select $1, 'topup', 50, id, '2023-01-20 09:00+10' from t)
                select id from t
                """, melId) is long late ? await api.Database.RunAsync("select day::text || ' ' || substring(memo from '\\(from.*$') from ledger_journals where source = 'topup' and ref = $1", late.ToString(System.Globalization.CultureInfo.InvariantCulture)) : null)!);

            // opening it again is an owner's, saying why
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(finn, "month-reopen", new { month = "2023-01", why = "The statement came" })).Status);
            (status, answer) = await Post(olive, "month-reopen", new { month = "2023-01", why = "" });
            Assert.Equal((HttpStatusCode.BadRequest, "Say why, in a few words."), (status, (string)answer["error"]!));
            (status, answer) = await Post(olive, "month-reopen", new { month = "2023-01", why = "The statement came" });
            Assert.True(status == HttpStatusCode.OK, answer.ToJsonString());
            page = JsonNode.Parse(await olive.GetStringAsync(At("/api/admin/month-end?m=2023-01")))!;
            Assert.Null(page["closed"]);
            Assert.Equal(["reopened", "closed"], page["log"]!.AsArray().Take(2).Select((x) => (string)x!["what"]!));

            // how GST is reported
            (status, answer) = await Post(finn, "month-settings", new { every = "month", basis = "cash" });
            Assert.Equal((HttpStatusCode.OK, "cash"), (status, (string)answer["settings"]!["basis"]!));
            Assert.Equal("2023-01-31", (string)JsonNode.Parse(await finn.GetStringAsync(At("/api/admin/month-end?m=2023-01")))!["bas"]!["to"]!);
            (status, answer) = await Post(finn, "month-settings", new { every = "week" });
            Assert.Equal((HttpStatusCode.BadRequest, "Say whether it's each month or each quarter."), (status, (string)answer["error"]!));
            await Post(finn, "month-settings", new { every = "quarter", basis = "accruals" });

            // all of it in the admin log, by its month
            Assert.Equal(4L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'export month-end'"));
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'month-close' and target = 'month:2023-01' and outcome = 'ok'"));
        }
        finally
        {
            // the books other tests read go back to how they were
            await api.Database.RunAsync("""
                do $$ begin
                  perform set_config('session_replication_role', 'replica', true);
                  delete from ledger_lines where journal_id in (select id from ledger_journals where day < '2023-03-01');
                  delete from ledger_journals where day < '2023-03-01';
                  delete from balance_entries where created_at < '2023-03-01';
                  delete from balance_topups where created_at < '2023-03-01';
                  delete from month_closes;
                end $$
                """);
        }
    }

    [Fact]
    public async Task ADayOnTyrebiterIsMarkedOnceAndWhoComesBackIsTotalsOnly()
    {
        var (mari, mariId) = await StaffAsync("mari", "marketing");
        var (sal, _) = await StaffAsync("sal", "support");
        var (kit, kitId) = await StaffAsync("kit");
        var (dot, dotId) = await StaffAsync("dot");
        async Task Come(HttpClient c, string agent, string? header = null)
        {
            using var ask = new HttpRequestMessage(HttpMethod.Get, At("/api/me"));
            Assert.True(ask.Headers.TryAddWithoutValidation("User-Agent", agent));
            if (header is not null) ask.Headers.Add(header, "1");
            using var res = await c.SendAsync(ask);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        }
        const string Browser = "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";
        Task<object?> Weeks(Guid id) => api.Database.RunAsync("select coalesce(string_agg(length(replace(days::int::bit(7)::text, '0', '')) || ' day by ' || via, ', '), 'none') from member_weeks where member = $1", id);

        // on the website twice, then in each app: one day, and the three ways they came
        await Come(kit, Browser);
        await Come(kit, Browser);
        Assert.Equal("1 day by 1", await Weeks(kitId));
        await Come(kit, "Tyrebiter/1 CFNetwork/1568 Darwin/24.0.0");
        await Come(kit, "okhttp/5.0.0");
        Assert.Equal("1 day by 7", await Weeks(kitId));
        // a browser that asks not to be tracked isn't, and neither is our own team
        await Come(dot, Browser, "DNT");
        await Come(dot, Browser, "Sec-GPC");
        await Come(mari, Browser);
        Assert.Equal("none", await Weeks(dotId));
        Assert.Equal("none", await Weeks(mariId));

        // marketing's page, and nobody else's
        foreach (var c in new[] { sal, kit })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync(At("/api/admin/customers"))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync(At("/api/admin-export/customers"))).StatusCode);
        }
        try
        {
            await api.Database.RunAsync("""
                insert into member_groups (kind, at, dim, n, v) values
                  ('week', '2023-05-01', '', 60, '{"new": 10, "back": 30, "days": 120, "web": 50, "ios": 8, "android": 6}'),
                  ('joined', '2023-05-01', '', 60, '{"whole": true, "topped": [30, 60], "p1": [24, 60], "fees": [90, 60]}'),
                  ('joined', '2023-05-01', 'src:google', 45, '{"whole": true, "topped": [25, 45]}'),
                  ('joined', '2023-05-01', 'state:ACT', 19, '{"whole": true, "topped": [19, 19]}')
                """);
            var page = JsonNode.Parse(await mari.GetStringAsync(At("/api/admin/customers")))!;
            Assert.Equal("", (string)page["dim"]!);
            var may = page["joined"]!.AsArray().Single((g) => (string)g!["at"]! == "2023-05-01")!;
            Assert.Equal("[24,60]", may["v"]!["p1"]!.ToJsonString());
            // one group, by its name; one that isn't there is everyone
            Assert.Equal("src:google", (string)JsonNode.Parse(await mari.GetStringAsync(At("/api/admin/customers?g=src%3Agoogle")))!["dim"]!);
            Assert.Equal("", (string)JsonNode.Parse(await mari.GetStringAsync(At("/api/admin/customers?g=nobody")))!["dim"]!);
            // nothing about fewer than 20, not even how many
            var act = JsonNode.Parse(await mari.GetStringAsync(At("/api/admin/customers?g=state%3AACT")))!["joined"]!.AsArray().Single()!;
            Assert.True(act["n"] is null && act["v"] is null, act.ToJsonString());

            using var res = await mari.GetAsync(At("/api/admin-export/customers"));
            Assert.Equal("text/csv", res.Content.Headers.ContentType!.MediaType);
            var sheet = await res.Content.ReadAsStringAsync();
            Assert.Contains("Members who,In,Group,What,How many,Out of", sheet, StringComparison.Ordinal);
            Assert.Contains("src:google", sheet, StringComparison.Ordinal);
            Assert.DoesNotContain("state:ACT", sheet, StringComparison.Ordinal);
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'export customers' and actor = $1", mariId));
        }
        finally { await api.Database.RunAsync("delete from member_groups"); }
    }
}
