using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Risk scores (migration 100), through the API: a card top-up keeps Stripe Radar's rating of the payment with the card,
/// and a new account with a card it rated elevated risk is elevated: on the members list's riskiest and the member's page,
/// with each reason. A chargeback on it makes them high: in the queue, where our team says it looks fine (saying what was
/// checked, in the admin log by the member) and they leave it until their risk goes up; Balances shows the member's risk
/// beside their cash-out, and the clock works each one out again daily. Our team's only, with two-step.
/// </summary>
[Collection("api")]
public sealed class RiskApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] Reasons = ["card_elevated", "new"];

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, string last, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Risa', last_name = $4, mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491570{Interlocked.Increment(ref mobiles) % 14 + 300:D3}", admin, last);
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

    private static async Task<(HttpStatusCode, string?)> ErrorOf(HttpClient c, string action, object body)
    {
        var (status, answer) = await Act(c, action, body);
        return (status, (string?)answer["error"]);
    }

    [Fact]
    public async Task StripesRatingAndTheReasonsPutTheRiskiestFirst()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (admin, adminEmail) = await MemberAsync("risk.admin", "Desk", admin: true);
        var (kit, kitEmail) = await MemberAsync("risk.kit", "Chargeback");
        using var staff = Client(host, admin, adminEmail);
        using var kitClient = Client(host, kit, kitEmail);

        // a card top-up, back from Stripe: Radar's rating of the payment is kept with the card
        var t = (await Json(await kitClient.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount = 50, method = "card" })))["topup"]!;
        var meta = new Dictionary<string, string> { ["kind"] = "topup", ["topup_id"] = ((long)t["id"]!).ToString(CultureInfo.InvariantCulture), ["user_id"] = kit.ToString() };
        stripe.Known["cs_risk_kit"] = new(true, meta, "pi_risk_kit", 5000);
        stripe.Cards["pi_risk_kit"] = new("fpRiskCard0001", "visa", "4242", "AU", "elevated", 68);
        Assert.True((bool)(await Json(await kitClient.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "confirm", sessionId = "cs_risk_kit" })))["ok"]!);
        Assert.Equal("fpRiskCard0001|elevated|68", await Row("select concat_ws('|', card_fingerprint, card_risk, card_risk_score) from balance_topups where user_id = $1", kit));

        // a new account with a card Stripe rated elevated risk: elevated, on the members list's riskiest and their page
        var riskiest = await Json(await staff.GetAsync(new Uri("/api/admin/members?risk=1", UriKind.Relative)));
        Assert.True((bool)riskiest["risky"]!);
        var row = riskiest["rows"]!.AsArray().Single((x) => (string?)x!["id"] == kit.ToString())!;
        Assert.Equal("elevated", (string?)row["risk"]!["level"]);
        Assert.Equal(30, (int)row["risk"]!["score"]!);
        Assert.Equal("card_elevated", (string?)row["risk"]!["top"]);
        var found = await Json(await staff.GetAsync(new Uri("/api/admin/members?q=Chargeback", UriKind.Relative)));
        Assert.Equal(30, (int)found["rows"]!.AsArray().Single((x) => (string?)x!["id"] == kit.ToString())!["risk"]!["score"]!);
        var page = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{kit}", UriKind.Relative)));
        Assert.Equal("Chargeback", (string?)page["profile"]!["last_name"]);
        Assert.Equal(30, (int)page["risk"]!["score"]!);
        Assert.Equal(Reasons, page["risk"]!["reasons"]!.AsArray().Select((x) => (string?)x!["key"]));
        Assert.Equal(68, (int)page["risk"]!["reasons"]![0]!["facts"]!["score"]!);
        Assert.Null(page["risk"]!["seen"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await kitClient.GetAsync(new Uri("/api/admin/members?risk=1", UriKind.Relative))).StatusCode);

        // the payment disputed with their bank: high, and in the queue with their risk on it
        await api.Database.RunAsync("select stripe_line($1::jsonb)", new JsonObject
        {
            ["id"] = "txn_risk_kit_dispute", ["created"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(), ["type"] = "adjustment", ["category"] = "dispute",
            ["amount"] = -5000, ["fee"] = 0, ["net"] = -5000, ["currency"] = "aud", ["source"] = "du_risk_kit", ["intent"] = "pi_risk_kit",
        }.ToJsonString());
        var queue = await Json(await staff.GetAsync(new Uri("/api/admin/queue?kind=risk", UriKind.Relative)));
        var item = queue["items"]!.AsArray().Single((x) => (string?)x!["id"] == kit.ToString())!;
        Assert.Equal("risk", (string?)item["kind"]);
        Assert.Equal("Risa Chargeback", (string?)item["who"]!["name"]);
        Assert.Equal(kit.ToString(), (string?)item["who"]!["id"]);
        Assert.Equal(80, (int)item["facts"]!["score"]!);
        Assert.Equal("high", (string?)item["risk"]!["level"]);
        Assert.True((int)queue["risky"]! >= 1);

        // "Looks fine", saying what was checked: in the admin log by the member, and out of the queue
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("riskDo")), await ErrorOf(staff, "risk", new { @do = "maybe", userId = kit }));
        Assert.Equal((HttpStatusCode.NotFound, AdminActions.Word("riskMember")), await ErrorOf(staff, "risk", new { @do = "seen", userId = "x", note = "Looks fine." }));
        Assert.Equal((HttpStatusCode.BadRequest, ErrorWords.Friendly("reason_needed").Text), await ErrorOf(staff, "risk", new { @do = "seen", userId = kit, note = "ok" }));
        Assert.Equal((HttpStatusCode.BadRequest, "Their risk isn't elevated or high now."),
            await ErrorOf(staff, "risk", new { @do = "seen", userId = admin, note = "Looks fine to me." }));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(kitClient, "risk", new { @do = "seen", userId = kit, note = "Looks fine to me." })).Status);
        using var noStep = Client(host, admin, adminEmail, "aal1");
        Assert.NotEqual(HttpStatusCode.OK, (await Act(noStep, "risk", new { @do = "seen", userId = kit, note = "Looks fine to me." })).Status);
        var seen = await Act(staff, "risk", new { @do = "seen", userId = kit, note = "Called their bank: the card was stolen and is replaced." });
        Assert.Equal(HttpStatusCode.OK, seen.Status);
        Assert.Equal(AdminActions.Word("riskSeen"), (string?)seen.Body["note"]);
        Assert.Equal(80, (int)seen.Body["risk"]!["score"]!);
        Assert.Equal("1", await Row("select count(*) from admin_audit where action = 'risk' and target = $1 and outcome = 'ok'", $"userId:{kit}"));
        Assert.DoesNotContain((await Json(await staff.GetAsync(new Uri("/api/admin/queue?kind=risk", UriKind.Relative))))["items"]!.AsArray(),
            (x) => (string?)x!["id"] == kit.ToString());
        page = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{kit}", UriKind.Relative)));
        Assert.Equal(80, (int)page["risk"]!["seen"]!["score"]!);
        Assert.Equal("Risa Desk", (string?)page["risk"]!["seen"]!["by"]);

        // Balances: the member's risk beside their cash-out
        var asked = await Json(await kitClient.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative),
            new { op = "withdraw", amount = 20, name = "J Other", bsb = "062-000", account = "5512 7788" }));
        var withdrawal = (long)asked["withdrawal"]!["id"]!;
        var balances = await Json(await staff.GetAsync(new Uri("/api/admin/balances", UriKind.Relative)));
        var open = balances["totals"]!["withdrawals_open"]!.AsArray().Single((x) => (long)x!["id"]! == withdrawal)!;
        Assert.Equal("high", (string?)open["risk"]!["level"]);
        Assert.Equal(99, (int)open["risk"]!["score"]!);
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "balance-withdrawal", new { id = withdrawal, decision = "cancel", note = "We can only pay an account in your name." })).Status);

        // the clock works each one out again daily, at 4:50 in Brisbane
        var clock = host.Services.GetRequiredService<Clock>();
        var at = new DateTimeOffset(2031, 5, 20, 4, 55, 0, TimeSpan.FromHours(10));
        var others = new JsonObject();
        foreach (var name in new[] { "dealer_numbers", "disputes_prune", "entitlements", "health_prune", "insights", "leads_prune", "ledger_check", "locations_prune", "makes_prune", "metrics_backfill",
            "offers_prune", "patterns_prune", "prices", "queue_prune", "screen_prune", "seo_audit", "spins_prune", "stock_prune", "success_due" })
            others[name] = "2031-05-20";
        await api.Database.RunAsync("""
            insert into settings (key, value) values ('jobs', $1::jsonb) on conflict (key) do update set value = settings.value || excluded.value
            """, others.ToJsonString());
        await api.Database.RunAsync("update member_risks set worked_at = now() - interval '2 days' where user_id = $1", kit);
        var ran = await clock.ProcessAsync(at);
        Assert.Equal(1, (int)ran["riskSweep"]!);
        Assert.Equal("True", await Row("select worked_at > now() - interval '5 minutes' from member_risks where user_id = $1", kit));
        Assert.Equal("2031-05-20", await Row("select value->>'risk_sweep' from settings where key = 'jobs'"));
        Assert.Null((await clock.ProcessAsync(at.AddMinutes(1)))["riskSweep"]);
    }
}
