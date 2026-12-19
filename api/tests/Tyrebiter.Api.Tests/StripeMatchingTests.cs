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
/// Matching with Stripe (migration 72): a card payment its webhook never told us about recorded from Stripe's events,
/// Stripe's fees and payouts posted from its balance, the rest left for a person on Admin → Money, every hour.
/// </summary>
[Collection("api")]
public sealed class StripeMatchingTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Stella', last_name = 'Stripe', mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 810000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email = "member@example.com")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: "aal2"));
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
    public async Task StripeIsMatchedToTheBooksEveryHour()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (admin, _) = await MemberAsync("match.admin", admin: true);
        var (member, email) = await MemberAsync("match.member");
        using var staff = Client(host, admin);
        using var mine = Client(host, member, email);

        // two card top-ups paid on Stripe: its webhook told us about one and never about the other
        async Task<(long Id, long Cents)> TopUpAsync(int amount)
        {
            var t = (await Json(await mine.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount, method = "card" })))["topup"]!;
            return ((long)t["id"]!, (long)Math.Round((decimal)t["total"]! * 100));
        }
        var told = await TopUpAsync(20);
        var missed = await TopUpAsync(30);
        await api.Database.RunAsync("select record_topup($1, 'pi_match_told')", told.Id);
        var now = DateTimeOffset.UtcNow;
        long Ago(int minutes) => now.AddMinutes(-minutes).ToUnixTimeSeconds();
        JsonObject Paid(string id, string intent, long topup, long cents, int minutes) => new()
        {
            ["id"] = id, ["type"] = "payment_intent.succeeded", ["created"] = Ago(minutes),
            ["data"] = new JsonObject
            {
                ["object"] = new JsonObject
                {
                    ["id"] = intent, ["object"] = "payment_intent", ["amount_received"] = cents,
                    ["metadata"] = new JsonObject { ["kind"] = "topup", ["topup_id"] = topup.ToString(CultureInfo.InvariantCulture), ["user_id"] = member.ToString() },
                },
            },
        };
        stripe.Events.AddRange([Paid("evt_match_missed", "pi_match_missed", missed.Id, missed.Cents, 30), Paid("evt_match_told", "pi_match_told", told.Id, told.Cents, 40),
            Paid("evt_match_old", "pi_match_old", missed.Id, missed.Cents, 5 * 24 * 60)]);
        // Stripe's balance, newest first: a payment from the last ten minutes (left for the next run: its webhook may be on
        // its way), a payout, a payment we never recorded, a store's month we don't know, and the two top-ups less
        // Stripe's fees (with the GST in them)
        JsonObject Txn(string id, string type, long amount, long fee, int minutes, string? intent = null, long tax = 0) => new()
        {
            ["id"] = id, ["object"] = "balance_transaction", ["type"] = type, ["reporting_category"] = type == "payout" ? "payout" : "charge", ["amount"] = amount,
            ["fee"] = fee, ["net"] = amount - fee, ["currency"] = "aud", ["created"] = Ago(minutes), ["description"] = $"Test {id}",
            ["fee_details"] = new JsonArray(new JsonObject { ["type"] = "stripe_fee", ["amount"] = fee - tax }, new JsonObject { ["type"] = "tax", ["amount"] = tax }),
            ["source"] = intent is null ? $"po_{id}" : new JsonObject { ["id"] = $"ch_{id}", ["object"] = "charge", ["payment_intent"] = intent },
        };
        stripe.BalanceTransactions.AddRange([Txn("txn_match_new", "charge", 999, 30, 3, "pi_match_new"), Txn("txn_match_payout", "payout", -4000, 0, 12),
            Txn("txn_match_ghost", "charge", 2500, 73, 13, "pi_match_ghost"),
            Txn("txn_match_store", "charge", 7150, 152, 15, "pi_match_store"), Txn("txn_match_missed", "charge", missed.Cents, 81, 30, "pi_match_missed", tax: 7),
            Txn("txn_match_told", "charge", told.Cents, 66, 40, "pi_match_told", tax: 6)]);
        stripe.IntentInvoices["pi_match_store"] = "in_match_unknown";

        // only staff match, and without Stripe there's nothing to match
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "stripe-match", new { })).Status);
        using (var noStripe = Client(api, admin))
            Assert.Equal((HttpStatusCode.ServiceUnavailable, AdminActions.Word("stripeNoAnswer")), await ErrorOf(noStripe, "stripe-match", new { }));

        // matched now: the payment its webhook missed is recorded, Stripe's fees and its payout are posted, two need a person
        var (status, body) = await Act(staff, "stripe-match", new { });
        Assert.Equal(HttpStatusCode.OK, status);
        var mark = body["stripe"]!;
        Assert.Equal((1, 5, 2, 5), ((int)mark["healed"]!, (int)mark["read"]!, (int)mark["problems"]!, (int)mark["lines"]!));
        Assert.Equal("paid|pi_match_missed", await Row("select status || '|' || provider_ref from balance_topups where id = $1", missed.Id));
        Assert.Equal("50.00", await Row("select balance_of($1)::numeric(14,2)::text", member));
        Assert.Equal($"topup:{told.Id}||;topup:{missed.Id}||;-|A card payment we haven't recorded|in_match_unknown;-|A card payment we haven't recorded|;-||", await Row("""
            select string_agg(coalesce(matched, '-') || '|' || coalesce(problem, '') || '|' || coalesce(invoice, ''), ';' order by created) from stripe_lines where id like 'txn_match_%'
            """));
        Assert.Equal("1110:-0.81|2210:0.07|6120:0.74", await Row("""
            select string_agg(l.account || ':' || l.amount, '|' order by l.account) from ledger_journals j join ledger_lines l on l.journal_id = j.id
             where j.source = 'stripe' and j.ref = 'txn_match_missed' and j.event = 'fee'
            """));
        Assert.Equal("1100:40.00|1110:-40.00", await Row("""
            select string_agg(l.account || ':' || l.amount, '|' order by l.account) from ledger_journals j join ledger_lines l on l.journal_id = j.id
             where j.source = 'stripe' and j.ref = 'txn_match_payout'
            """));
        Assert.Equal("0|0|0", await Row("select (c->>'unbalanced') || '|' || (c->>'unposted') || '|' || (c->>'members_off') from ledger_check() c"));

        // again: nothing twice, and the two that need a person are read again (their payments may have been recorded since)
        (_, body) = await Act(staff, "stripe-match", new { });
        Assert.Equal((0, 2, 2), ((int)body["stripe"]!["healed"]!, (int)body["stripe"]!["read"]!, (int)body["stripe"]!["problems"]!));
        Assert.Equal("4|1", await Row("""
            select count(*) filter (where event = 'fee') || '|' || count(*) filter (where event = 'payout') from ledger_journals where source = 'stripe' and ref like 'txn_match_%'
            """));

        // staff see them on Money, deal with each and say how
        var money = await Json(await staff.GetAsync(new Uri("/api/admin/money", UriKind.Relative)));
        Assert.Equal(["txn_match_store", "txn_match_ghost"], money["stripe"]!["open"]!.AsArray().Select((x) => (string?)x!["id"]));
        Assert.Equal(2, (int)money["stripe"]!["mark"]!["value"]!["problems"]!);
        Assert.Equal((HttpStatusCode.BadRequest, Words("stripe_note")), await ErrorOf(staff, "stripe-resolve", new { id = "txn_match_ghost", note = "ok" }));
        (status, body) = await Act(staff, "stripe-resolve", new { id = "txn_match_ghost", note = "A test payment, refunded on Stripe" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("txn_match_ghost", (string?)body["line"]!["id"]);
        Assert.Equal((HttpStatusCode.BadRequest, Words("stripe_line_closed")),
            await ErrorOf(staff, "stripe-resolve", new { id = "txn_match_ghost", note = "A test payment, refunded on Stripe" }));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "stripe-resolve", new { id = "txn_match_store", note = "Not mine to deal with" })).Status);
        Assert.Equal("1", await Row("select value->>'problems' from health_marks where key = 'stripe'"));

        // Stripe not answering: nothing changes, and staff are told
        stripe.Down = true;
        Assert.Equal((HttpStatusCode.ServiceUnavailable, AdminActions.Word("stripeNoAnswer")), await ErrorOf(staff, "stripe-match", new { }));
        stripe.Down = false;

        Assert.Null(await Row("select id from stripe_lines where id = 'txn_match_new'"));

        // the clock matches every hour, at 17 minutes past
        var at = new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, 17, 0, TimeSpan.Zero);
        if (at < now) at = at.AddHours(1);
        var clock = host.Services.GetRequiredService<Clock>();
        Assert.NotNull((await clock.ProcessAsync(at))["stripeMatched"]);
        Assert.False((await clock.ProcessAsync(at.AddMinutes(1))).ContainsKey("stripeMatched"));
        await api.Database.RunAsync("delete from health_marks where key = 'stripe'");
    }

    [Fact]
    public void ABalanceLineIsReadAsStripeSendsIt()
    {
        var line = StripeMatching.Line(new JsonObject
        {
            ["id"] = "txn_1", ["created"] = 1_766_000_000, ["type"] = "charge", ["reporting_category"] = "charge", ["amount"] = 5125, ["fee"] = 117, ["net"] = 5008,
            ["currency"] = "aud", ["description"] = "Top-up TU0000001",
            ["fee_details"] = new JsonArray(new JsonObject { ["type"] = "stripe_fee", ["amount"] = 106 }, new JsonObject { ["type"] = "tax", ["amount"] = 11 }),
            ["source"] = new JsonObject { ["id"] = "ch_1", ["object"] = "charge", ["payment_intent"] = "pi_1" },
        });
        Assert.Equal("""{"id":"txn_1","created":1766000000,"type":"charge","category":"charge","amount":5125,"fee":117,"fee_gst":11,"net":5008,"currency":"aud","source":"ch_1","intent":"pi_1","description":"Top-up TU0000001"}""",
            line.ToJsonString());
        // a refund names its payment too; a payout is only its id
        Assert.Equal("pi_2", (string?)StripeMatching.Line(new JsonObject { ["id"] = "txn_2", ["source"] = new JsonObject { ["id"] = "re_2", ["payment_intent"] = "pi_2" } })["intent"]);
        var payout = StripeMatching.Line(new JsonObject { ["id"] = "txn_3", ["type"] = "payout", ["source"] = "po_3" });
        Assert.Equal(("po_3", null, 0d), ((string?)payout["source"], (string?)payout["intent"], (double)payout["fee_gst"]!));
    }
}
