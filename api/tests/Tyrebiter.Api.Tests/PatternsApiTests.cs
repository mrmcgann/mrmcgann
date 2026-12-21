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
/// Patterns (migration 99), through the API: a card top-up keeps Stripe's code for the card (never the number), so an
/// account topping up with the card of one we've closed is found as it does; our team opens the member's history from
/// the queue (who they're linked to and how, never the details), holds their cash-out while it looks into it (the member
/// told why), says the pattern looks fine, and the clock looks for the rest every hour. Our team's only, with two-step;
/// each action in the admin log, by the pattern.
/// </summary>
[Collection("api")]
public sealed class PatternsApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] FirstLook = ["card", "name", "new", "first", "patterns"];

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, string last, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Pat', last_name = $4, mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491570{Interlocked.Increment(ref mobiles) % 100 + 200:D3}", admin, last);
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

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    [Fact]
    public async Task ACardUsedByAnAccountWeClosedIsFoundAndLookedInto()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        Assert.Equal("True", await Row("select platform_mode()"));
        var (admin, adminEmail) = await MemberAsync("pat.admin", "Desk", admin: true);
        var (gone, goneEmail) = await MemberAsync("pat.gone", "Gonzales");
        var (back, backEmail) = await MemberAsync("pat.back", "Backhouse");
        using var staff = Client(host, admin, adminEmail);
        using var goneClient = Client(host, gone, goneEmail);
        using var backClient = Client(host, back, backEmail);

        // a card top-up, back from Stripe: Stripe's code for the card is kept with it, with its brand, last four and country
        async Task TopUpAsync(HttpClient c, Guid who, string intent, int amount)
        {
            var t = (await Json(await c.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount, method = "card" })))["topup"]!;
            var meta = new Dictionary<string, string> { ["kind"] = "topup", ["topup_id"] = ((long)t["id"]!).ToString(CultureInfo.InvariantCulture), ["user_id"] = who.ToString() };
            stripe.Known[$"cs_{intent}"] = new(true, meta, intent, amount * 100);
            stripe.Cards[intent] = new("fpPatternsCard01", "visa", "4242", "AU");
            Assert.True((bool)(await Json(await c.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "confirm", sessionId = $"cs_{intent}" })))["ok"]!);
        }
        await TopUpAsync(goneClient, gone, "pi_patterns_gone", 40);
        Assert.Equal("fpPatternsCard01|visa|4242|AU", await Row("select concat_ws('|', card_fingerprint, card_brand, card_last4, card_country) from balance_topups where user_id = $1", gone));

        // our team closes that account; the same card on another account is found as it tops up
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "ban", new { userId = gone, reason = "Stolen cards" })).Status);
        await TopUpAsync(backClient, back, "pi_patterns_back", 50);
        var queue = await Json(await staff.GetAsync(new Uri("/api/admin/queue?kind=pattern", UriKind.Relative)));
        var item = queue["items"]!.AsArray().Single((x) => (string?)x!["facts"]!["member"] == back.ToString())!;
        Assert.Equal("linked_closed", (string?)item["facts"]!["pattern"]);
        Assert.Equal(gone.ToString(), (string?)item["facts"]!["other"]!["id"]);
        Assert.Equal("[\"card\"]", item["facts"]!["facts"]!["kinds"]!.ToJsonString());
        Assert.Equal("Pat Backhouse", (string?)item["who"]!["name"]);
        var patternId = (string)item["id"]!;

        // their history: who they're linked to and how, never the details themselves
        var page = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{back}", UriKind.Relative)));
        Assert.Equal("Backhouse", (string?)page["profile"]!["last_name"]);
        var link = page["links"]!.AsArray().Single((x) => (string?)x!["id"] == gone.ToString())!;
        Assert.Equal("[\"card\"]", link["kinds"]!.ToJsonString());
        Assert.True((bool)link["suspended"]!);
        Assert.Contains(page["patterns"]!.AsArray(), (x) => (string?)x!["kind"] == "linked_closed" && (string?)x["other"]!["name"] == "Pat Gonzales");
        Assert.Contains(page["topups"]!.AsArray(), (x) => (string?)x!["card_last4"] == "4242" && (string?)x["card_brand"] == "visa");
        Assert.DoesNotContain("fpPatternsCard01", page.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain(await Row("select hash from identity_keys where user_id = $1 and kind = 'card'", back) ?? "-", page.ToJsonString(), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(new Uri($"/api/admin/members/{Guid.NewGuid()}", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await backClient.GetAsync(new Uri($"/api/admin/members/{back}", UriKind.Relative))).StatusCode);
        using var noStep = Client(host, admin, adminEmail, "aal1");
        Assert.NotEqual(HttpStatusCode.OK, (await noStep.GetAsync(new Uri($"/api/admin/members/{back}", UriKind.Relative))).StatusCode);

        // their cash-out: what to look at first, and a hold while we look into it, the member told why
        var asked = await Json(await backClient.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative),
            new { op = "withdraw", amount = 30, name = "J Other", bsb = "062-000", account = "4417 2093" }));
        var withdrawal = (long)asked["withdrawal"]!["id"]!;
        var balances = await Json(await staff.GetAsync(new Uri("/api/admin/balances", UriKind.Relative)));
        var open = balances["totals"]!["withdrawals_open"]!.AsArray().Single((x) => (long)x!["id"]! == withdrawal)!;
        Assert.Equal(FirstLook, open["risks"]!.AsArray().Select((x) => (string?)x!["key"]));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "balance-withdrawal", new { id = withdrawal, decision = "hold", note = "The account isn't in your name." })).Status);
        Assert.Equal("The account isn't in your name.", await Row("select held_reason from balance_withdrawals where id = $1 and status = 'requested'", withdrawal));
        Assert.Contains("The account isn't in your name.", await Row("select body from notifications where user_id = $1 and title = 'We''re checking your withdrawal'", back) ?? "",
            StringComparison.Ordinal);
        Assert.Equal((HttpStatusCode.BadRequest, Words("withdrawal_held")),
            await ErrorOf(staff, "balance-withdrawal", new { id = withdrawal, decision = "hold", note = "Still looking into it." }));
        Assert.Equal(HttpStatusCode.OK,
            (await Act(staff, "balance-withdrawal", new { id = withdrawal, decision = "cancel", note = "We can only pay an account in your name." })).Status);

        // "Looks fine", saying what they checked; taking bids off is only for a bidding pattern
        Assert.Equal((HttpStatusCode.BadRequest, "Only a bidding pattern's bids can be taken off."),
            await ErrorOf(staff, "pattern", new { @do = "remove-bids", patternId, note = "The card was stolen." }));
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("patternDo")), await ErrorOf(staff, "pattern", new { @do = "maybe", patternId }));
        Assert.Equal((HttpStatusCode.NotFound, AdminActions.Word("patternItem")), await ErrorOf(staff, "pattern", new { @do = "clear", patternId = "x" }));
        Assert.Equal((HttpStatusCode.BadRequest, Words("reason_needed")), await ErrorOf(staff, "pattern", new { @do = "clear", patternId, note = "ok" }));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(backClient, "pattern", new { @do = "clear", patternId, note = "Looks fine to me." })).Status);
        var cleared = await Act(staff, "pattern", new { @do = "clear", patternId, note = "Their partner's card, used with permission: we called them." });
        Assert.Equal(HttpStatusCode.OK, cleared.Status);
        Assert.Equal(AdminActions.Word("patternCleared"), (string?)cleared.Body["note"]);
        Assert.Equal("cleared", await Row("select status from member_patterns where id = $1::bigint", patternId));
        Assert.Equal("1", await Row("select count(*) from admin_audit where action = 'pattern' and target = $1 and outcome = 'ok'", $"patternId:{patternId}"));
        Assert.DoesNotContain((await Json(await staff.GetAsync(new Uri("/api/admin/queue?kind=pattern", UriKind.Relative))))["items"]!.AsArray(),
            (x) => (string?)x!["id"] == patternId);

        // the clock looks for the rest every hour, at 33 minutes past
        var now = DateTimeOffset.UtcNow;
        var at = new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, 33, 0, TimeSpan.Zero);
        if (at < now) at = at.AddHours(1);
        var clock = host.Services.GetRequiredService<Clock>();
        Assert.NotNull((await clock.ProcessAsync(at))["patterns"]?["open"]);
        Assert.False((await clock.ProcessAsync(at.AddMinutes(1))).ContainsKey("patterns"));
    }

    [Fact]
    public void BidsTakenOffAreToldInWords()
    {
        Assert.Equal("Their bids are off 1 live auction. They're told why.", AdminActions.BidsRemovedNote(new JsonObject { ["removed"] = 1 }));
        Assert.Equal("Their bids are off 3 live auctions. They're told why.", AdminActions.BidsRemovedNote(new JsonObject { ["removed"] = 3 }));
        Assert.Equal("Their bids are off 0 live auctions. They're told why.", AdminActions.BidsRemovedNote(null));
    }
}
