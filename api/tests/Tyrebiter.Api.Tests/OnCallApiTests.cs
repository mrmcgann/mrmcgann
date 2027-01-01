using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// On call and the status page (migration 101), through the API. Staff put someone on call, with a backup, on the rota
/// (someone whose mobile is checked; one on call and one backup at a time; ending and deleting shifts; in the admin log).
/// A check failing pages the person on call by text and email, the backup 10 minutes on and everyone 10 after that;
/// "I'm on it" stops it and tells the others; nothing failing closes it with "Fixed". Staff post a problem on the status
/// page, which anyone reads from /api/status (never who wrote it; 30 seconds at the edge, a day-old copy if we can't
/// answer), and move the close of the auctions due in a window later, checked first, with everyone told. The clock tidies
/// up nightly. Our team's only, with two-step.
/// </summary>
[Collection("api")]
public sealed class OnCallApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] BuyingAndWebsite = ["buying", "website"];
    private static readonly string[] Buying = ["buying"];

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string first, string last, bool admin = true, bool mobile = true)
    {
        var id = Guid.NewGuid();
        var email = $"oncall.{first.ToLowerInvariant()}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = $3, mobile = $4::text, mobile_verified = $4::text is not null,
              role = case when $5 then 'admin' else role end, terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, first, last, mobile ? $"0491570{Interlocked.Increment(ref mobiles) % 9 + 161:D3}" : null, admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, string aal = "aal2")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, await Json(r));
    }

    private static string At(DateTimeOffset t) => t.ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture);

    [Fact]
    public async Task ThePersonOnCallIsPagedThenTheBackupThenEveryoneUntilSomeoneSaysTheyreOnIt()
    {
        var (pia, piaEmail) = await MemberAsync("Pia", "Oncall");
        var (ben, benEmail) = await MemberAsync("Ben", "Backup");
        var (cy, _) = await MemberAsync("Cy", "Nomobile", mobile: false);
        var (member, memberEmail) = await MemberAsync("Mo", "Member", admin: false);
        using var piaClient = Client(api, pia, piaEmail);
        using var benClient = Client(api, ben, benEmail);
        // a clean slate: nobody on the rota, nothing failing, nothing open
        await api.Database.RunAsync("delete from oncall_shifts");
        await api.Database.RunAsync("delete from incidents");
        await api.Database.RunAsync("delete from health_checks");

        // the rota: Pia on call, Ben the backup; one on call at a time, someone whose texts reach them
        var now = DateTimeOffset.UtcNow;
        var (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = pia, role = "primary", from = At(now.AddMinutes(-5)), to = At(now.AddDays(7)) });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(AdminActions.Word("shiftAdded"), (string?)said["note"]);
        Assert.Equal("Pia Oncall", (string?)said["shift"]!["name"]);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = ben, role = "primary", from = At(now.AddDays(1)), to = At(now.AddDays(2)) });
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.StartsWith("Pia Oncall is on call then (until ", (string?)said["error"], StringComparison.Ordinal);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = cy, role = "backup", from = At(now), to = At(now.AddDays(2)) });
        Assert.Equal("Cy Nomobile needs a checked mobile first, so the texts reach them.", (string?)said["error"]);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = "nobody", role = "backup", from = At(now), to = At(now.AddDays(2)) });
        Assert.Equal(AdminActions.Word("shiftWho"), (string?)said["error"]);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = ben, role = "backup", from = "tomorrow", to = At(now.AddDays(2)) });
        Assert.Equal(AdminActions.Word("shiftTimes"), (string?)said["error"]);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "swap" });
        Assert.Equal(AdminActions.Word("shiftDo"), (string?)said["error"]);
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = ben, role = "backup", from = At(now), to = At(now.AddDays(7)) });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal($"staffId:{ben}", await Row("select target from admin_audit where action = 'oncall-shift' and outcome = 'ok' order by at desc, id desc limit 1"));
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "add", staffId = ben, role = "primary", from = At(now.AddDays(20)), to = At(now.AddDays(21)) });
        var later = (long)said["shift"]!["id"]!;
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "delete", shiftId = later });
        Assert.Equal(AdminActions.Word("shiftRemoved"), (string?)said["note"]);
        Assert.Equal($"shiftId:{later}", await Row("select target from admin_audit where action = 'oncall-shift' order by at desc, id desc limit 1"));
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "end", shiftId = later });
        Assert.Equal("We couldn't find that shift.", (string?)said["error"]);

        // our team's only, with two-step
        using var memberClient = Client(api, member, memberEmail);
        Assert.Equal(HttpStatusCode.Forbidden, (await memberClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).StatusCode);
        using var noTwoStep = Client(api, pia, piaEmail, aal: "aal1");
        Assert.NotEqual(HttpStatusCode.OK, (await noTwoStep.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(memberClient, "incident-ack", new { incidentId = 1 })).Status);

        // the clock stops: Pia is texted and emailed straight away
        await api.Database.RunAsync("insert into health_checks (key, area, status, title, detail, fix) values ('clock.running', 'Auction clock', 'fail', 'The auction clock has stopped', 'Auctions aren''t closing.', 'Press Run the clock now.')");
        await api.Database.RunAsync("select oncall_tick(now())");
        var page = await Json(await piaClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative)));
        var open = page["open"]!;
        var id = (long)open["id"]!;
        Assert.Equal("The auction clock has stopped|open|1", $"{open["title"]}|{open["status"]}|{open["level"]}");
        Assert.Equal("Pia Oncall", (string?)page["on"]!["primary"]!["name"]);
        Assert.Equal("Ben Backup", (string?)page["on"]!["backup"]!["name"]);
        Assert.Equal("Ben Backup", (string?)open["next"]!["name"]);
        Assert.Equal("Press Run the clock now.", (string?)open["checks"]![0]!["fix"]);
        Assert.Equal("sms|Site problem: The auction clock has stopped", await Row("select channel || '|' || title from outbox where user_id = $1 and dedupe_key like $2 and channel = 'sms'", pia, $"oncall:{id}:p1.0.r0:%"));

        // 10 minutes on, nobody's on it: Ben
        await api.Database.RunAsync("select oncall_tick(now() + interval '11 minutes')");
        Assert.Equal("Nobody's on it yet: The auction clock has stopped", await Row("select title from outbox where user_id = $1 and dedupe_key like $2 and channel = 'sms'", ben, $"oncall:{id}:p2.0.r0:%"));

        // Ben says he's on it: the paging stops, and Pia hears, by text as she was paged
        (status, said) = await Act(benClient, "incident-ack", new { incidentId = id });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(AdminActions.Word("incidentAck"), (string?)said["note"]);
        Assert.Equal("acknowledged|Ben Backup|true", $"{said["incident"]!["status"]}|{said["incident"]!["ack"]!["name"]}|{said["incident"]!["ack"]!["me"]}");
        Assert.Equal($"incidentId:{id}", await Row("select target from admin_audit where action = 'incident-ack' order by at desc, id desc limit 1"));
        Assert.Equal("Ben Backup's on it: The auction clock has stopped", await Row("select title from outbox where user_id = $1 and dedupe_key like $2 and channel = 'sms'", pia, $"oncall:{id}:ack.r0:%"));
        (status, said) = await Act(piaClient, "incident-ack", new { incidentId = id });
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal("Ben Backup is on it already.", (string?)said["error"]);
        (status, said) = await Act(piaClient, "incident-ack", new { incidentId = "x" });
        Assert.Equal(AdminActions.Word("incidentItem"), (string?)said["error"]);
        Assert.Equal("0", await Row("select count(*) from outbox where dedupe_key like $1", $"oncall:{id}:p3.%"));
        await api.Database.RunAsync("select oncall_tick(now() + interval '30 minutes')");
        Assert.Equal("0", await Row("select count(*) from outbox where dedupe_key like $1", $"oncall:{id}:p3.%"));

        // fixed: everyone who was told hears by email; the problem is on the page with what happened
        await api.Database.RunAsync("update health_checks set status = 'ok'");
        await api.Database.RunAsync("select oncall_tick(now() + interval '40 minutes')");
        Assert.Equal("Fixed: The auction clock has stopped", await Row("select title from outbox where user_id = $1 and dedupe_key like $2", pia, $"oncall:{id}:fixed.r0:%"));
        Assert.Equal("0", await Row("select count(*) from outbox where dedupe_key like $1 and channel = 'sms'", $"oncall:{id}:fixed.r0:%"));
        var one = await Json(await piaClient.GetAsync(new Uri($"/api/admin/on-call/{id}", UriKind.Relative)));
        Assert.Equal("resolved", (string?)one["status"]);
        // (in the order they happened; the ticks above ran ahead of the clock, so here they're counted)
        Assert.Equal("ack,opened,page,page,resolved,told,told,told", string.Join(',', one["events"]!.AsArray().Select((e) => (string?)e!["kind"]).Order(StringComparer.Ordinal)));
        var missing = await piaClient.GetAsync(new Uri("/api/admin/on-call/999999999", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Null((await Json(await piaClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))))["open"]);

        // what can wait is told in the morning (migration 180): at night the page says so, and by day nothing's waiting
        await api.Database.RunAsync("insert into health_checks (key, area, status, title) values ('money.stripe', 'Money', 'fail', '2 lines from Stripe need a person')");
        var night = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(10)).Hour is >= 20 or < 7;
        Assert.Equal(night ? "2 lines from Stripe need a person" : "", string.Join(", ", (await Json(await piaClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))))["waiting"]!.AsArray()));
        await api.Database.RunAsync("delete from health_checks where key = 'money.stripe'");

        // Pia's shift ends early: nobody's on call now
        var shift = (long)page["shifts"]!.AsArray().Single((s) => (string?)s!["role"] == "primary")!["id"]!;
        (status, said) = await Act(piaClient, "oncall-shift", new { @do = "end", shiftId = shift });
        Assert.Equal(AdminActions.Word("shiftEnded"), (string?)said["note"]);
        Assert.Null((await Json(await piaClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))))["on"]!["primary"]);
        await api.Database.RunAsync("delete from oncall_shifts");
    }

    [Fact]
    public async Task TheStatusPageSaysWhatsWrongAndAuctionsCloseLaterAfterAnOutage()
    {
        var (ada, adaEmail) = await MemberAsync("Ada", "Status");
        var (seller, _) = await MemberAsync("Sal", "Seller", admin: false);
        var (bidder, _) = await MemberAsync("Bea", "Bidder", admin: false);
        using var staff = Client(api, ada, adaEmail);
        using var anyone = api.CreateClient();

        // a problem posted: anyone reads it, never who wrote it
        var (status, said) = await Act(staff, "status-post", new { @do = "post", kind = "incident", title = "Bidding isn't working", parts = BuyingAndWebsite, impact = "major",
            body = "Some members can't bid. We're looking into it." });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(AdminActions.Word("statusPosted"), (string?)said["note"]);
        var post = (long)said["post"]!["id"]!;
        Assert.Equal("Ada Status", (string?)said["post"]!["by"]);
        var r = await anyone.GetAsync(new Uri("/api/status", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Contains("s-maxage=30", r.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        Assert.Contains("stale-if-error=86400", string.Join(',', r.Headers.GetValues("Surrogate-Control")), StringComparison.Ordinal);
        var text = await r.Content.ReadAsStringAsync();
        var sp = JsonNode.Parse(text) as JsonObject ?? [];
        Assert.Equal("major", (string?)sp["state"]);
        Assert.Contains(sp["current"]!.AsArray(), (p) => (long)p!["id"]! == post && (string?)p["status"] == "investigating");
        Assert.DoesNotContain("Ada", text, StringComparison.Ordinal);
        (status, said) = await Act(staff, "status-post", new { @do = "post", kind = "incident", title = "Bids", parts = Buying, impact = "major", body = "Some members can't bid." });
        Assert.Equal("Give it a title (5 to 120 characters).", (string?)said["error"]);
        (status, said) = await Act(staff, "status-post", new { @do = "remove", postId = post });
        Assert.Equal(AdminActions.Word("statusDo"), (string?)said["error"]);

        // more time to bid: the auctions due to close then, checked first, then moved later with everyone told
        var ends = DateTimeOffset.UtcNow.AddDays(25).AddMinutes(30);
        var lot = long.Parse(await Row("""
            insert into lots (title, status, method, seller_id, starts_at, ends_at, start_price, current_bid, bid_count, collect_from, category, state)
            values ('Hilux tailgate', 'live', 'auction', $1, now() - interval '2 days', $2, 100, 250, 1, 'seller', 'car-parts', 'QLD') returning id
            """, seller, ends) ?? "0", CultureInfo.InvariantCulture);
        await api.Database.RunAsync("insert into bids (lot_id, bidder_id, amount) values ($1, $2, 250)", lot, bidder);
        var window = new { from = At(ends.AddMinutes(-10)), to = At(ends.AddMinutes(10)), hours = 3, reason = "outage", why = "The site was down at the close.", postId = post };
        (status, said) = await Act(staff, "extend-closing", new { window.from, window.to, window.hours, window.reason, window.why, window.postId, dry = true });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(1, (int)said["extend"]!["listings"]!);
        Assert.Null(said["note"]);
        Assert.Equal(ends.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture), await Row("select floor(extract(epoch from ends_at))::bigint from lots where id = $1", lot));
        (status, said) = await Act(staff, "extend-closing", new { window.from, window.to, window.hours, window.reason, window.why, window.postId, dry = false });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(AdminActions.Word("extendedOne"), (string?)said["note"]);
        Assert.Equal(ends.AddHours(3).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture), await Row("select floor(extract(epoch from ends_at))::bigint from lots where id = $1", lot));
        Assert.Equal("More time to bid: Hilux tailgate", await Row("select title from outbox where user_id = $1 and dedupe_key like 'extended:%' and channel = 'email'", bidder));
        Assert.Equal("Your auction closes later: Hilux tailgate", await Row("select title from outbox where user_id = $1 and dedupe_key like 'extended:%' and channel = 'email'", seller));
        Assert.StartsWith("We've moved the close of 1 auction that was due to close between ", await Row("select body from status_updates where post_id = $1 order by id desc limit 1", post), StringComparison.Ordinal);
        (status, said) = await Act(staff, "extend-closing", new { window.from, window.to, window.hours, window.reason, window.why, dry = false });
        Assert.Equal("No auctions are due to close then (or they've been moved already).", (string?)said["error"]);
        (status, said) = await Act(staff, "extend-closing", new { from = "soon", window.to, window.hours, window.reason, window.why });
        Assert.Equal(AdminActions.Word("extendTimes"), (string?)said["error"]);

        // fixed, and on the staff page with the close moved
        (status, said) = await Act(staff, "status-post", new { @do = "update", postId = post, status = "resolved", body = "Fixed: bidding works again." });
        Assert.Equal(AdminActions.Word("statusUpdated"), (string?)said["note"]);
        Assert.Equal($"postId:{post}", await Row("select target from admin_audit where action = 'status-post' and outcome = 'ok' order by at desc, id desc limit 1"));
        var mine = await Json(await staff.GetAsync(new Uri("/api/admin/site-status", UriKind.Relative)));
        Assert.Contains(mine["recent"]!.AsArray(), (p) => (long)p!["id"]! == post && (string?)p["status"] == "resolved");
        Assert.Contains(mine["extensions"]!.AsArray(), (e) => (long?)e!["post"] == post && (int)e["listings"]! == 1 && (string?)e["by"] == "Ada Status");
        using var member = Client(api, bidder, "bea@example.com");
        Assert.Equal(HttpStatusCode.Forbidden, (await member.GetAsync(new Uri("/api/admin/site-status", UriKind.Relative))).StatusCode);

        // the clock tidies up nightly, at 4:55 in Brisbane
        var clock = api.Services.GetRequiredService<Clock>();
        var at = new DateTimeOffset(2031, 5, 21, 4, 56, 0, TimeSpan.FromHours(10));
        var others = new JsonObject();
        foreach (var name in new[] { "dealer_numbers", "disputes_prune", "entitlements", "health_prune", "insights", "leads_prune", "ledger_check", "locations_prune", "makes_prune", "metrics_backfill",
            "offers_prune", "patterns_prune", "prices", "queue_prune", "risk_sweep", "screen_prune", "seo_audit", "spins_prune", "stock_prune", "success_due" })
            others[name] = "2031-05-21";
        await api.Database.RunAsync("""
            insert into settings (key, value) values ('jobs', $1::jsonb) on conflict (key) do update set value = settings.value || excluded.value
            """, others.ToJsonString());
        var ran = await clock.ProcessAsync(at);
        Assert.Equal(1, (int)ran["oncallPrune"]!);
        Assert.Equal("2031-05-21", await Row("select value->>'oncall_prune' from settings where key = 'jobs'"));
        Assert.Null((await clock.ProcessAsync(at.AddMinutes(1)))["oncallPrune"]);
    }
}
