using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Card payments Stripe blocked as too risky (migration 147), through the API: Stripe's message that a card payment to us
/// failed has its attempt looked up once, and one Stripe Radar blocked (its default rule for the highest risk, or one of
/// its rules) is kept with whose it was, what it was for, the card tried and Radar's rating; a bank's decline, Stripe's
/// Adaptive Acceptance, or a payment that never reached a card isn't; a store's month that carries nothing of ours is tied
/// to its store by its invoice's subscription; matching with Stripe keeps one whose message never came; it counts in the
/// member's risk score and links the accounts the card was tried on; and our team sees it on the member's page.
/// </summary>
[Collection("api")]
public sealed class CardBlocksApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_blocks_test_secret";
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A member, or (admin) an owner on our team without a checked mobile, so other tests' alerts don't text them.</summary>
    private async Task<(Guid Id, string Email)> PersonAsync(string who, string last, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bo', last_name = $3, mobile = $2, mobile_verified = $4,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491571{Interlocked.Increment(ref mobiles) % 10 + 310:D3}", last, !admin);
        if (admin)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            await api.Database.RunAsync("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{id}:%");
        }
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, string aal = "aal1")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static string Signature(string body)
    {
        var t = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes($"{t}.{body}"));
        return $"t={t},v1={Convert.ToHexStringLower(mac)}";
    }

    private static async Task<HttpStatusCode> WebhookAsync(WebApplicationFactory<Program> host, string type, JsonObject obj)
    {
        var body = new JsonObject { ["id"] = $"evt_{Guid.NewGuid():N}", ["type"] = type, ["data"] = new JsonObject { ["object"] = obj } }.ToJsonString();
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/stripe/webhook", UriKind.Relative)) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Add("Stripe-Signature", Signature(body));
        return (await host.CreateClient().SendAsync(req)).StatusCode;
    }

    /// <summary>A payment intent Stripe says failed: its attempt (charge) and what it was for, as Stripe's message has them.</summary>
    private static JsonObject Failed(string intent, string? charge, JsonObject meta, string? customer = null, string method = "card") => new()
    {
        ["id"] = intent, ["object"] = "payment_intent", ["status"] = "requires_payment_method", ["metadata"] = meta.DeepClone(), ["customer"] = customer,
        ["latest_charge"] = charge,
        ["last_payment_error"] = new JsonObject
        {
            ["type"] = "card_error", ["code"] = "card_declined", ["decline_code"] = "generic_decline", ["message"] = "Your card was declined.", ["charge"] = charge,
            ["payment_method"] = new JsonObject { ["id"] = $"pm_{intent}", ["type"] = method },
        },
    };

    private static ChargeFacts Attempt(string charge, string intent, string type, string? reason, string? risk, int? score, string? fingerprint, long cents = 5125,
        string? customer = null) =>
        new(charge, type, reason, risk, score, cents, "aud", DateTimeOffset.UtcNow.AddMinutes(-20).ToUnixTimeSeconds(), intent, customer, fingerprint, "visa", "4242", "AU");

    [Fact]
    public async Task ACardPaymentStripeBlockedAsTooRiskyCountsInTheMembersRiskScore()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret)
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (desk, deskEmail) = await PersonAsync("blocks.desk", "Desk", admin: true);
        var (ivy, ivyEmail) = await PersonAsync("blocks.ivy", "Topup");
        var (gus, _) = await PersonAsync("blocks.gus", "Twin");
        var (sol, _) = await PersonAsync("blocks.sol", "Store");
        using var staff = Client(host, desk, deskEmail, "aal2");
        using var ivyClient = Client(host, ivy, ivyEmail);

        // a card top-up Stripe Radar blocked as highest risk: Stripe's message, the attempt looked up once, kept as the top-up's
        var topup = (await Json(await ivyClient.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount = 50, method = "card" })))["topup"]!;
        var topupId = (long)topup["id"]!;
        var meta = new JsonObject { ["kind"] = "topup", ["topup_id"] = topupId.ToString(CultureInfo.InvariantCulture), ["user_id"] = ivy.ToString() };
        stripe.Attempts["ch_blocks_ivy"] = Attempt("ch_blocks_ivy", "pi_blocks_ivy", "blocked", "highest_risk_level", "highest", 93, "fpBlocksIvy0001");
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_ivy", "ch_blocks_ivy", meta)));
        Assert.Equal("topup|51.25|highest_risk_level|highest|93|fpBlocksIvy0001|visa|4242|AU|pi_blocks_ivy", await Row("""
            select concat_ws('|', kind, amount, reason, risk, risk_score, fingerprint, brand, last4, country, intent) from card_blocks where charge = 'ch_blocks_ivy' and user_id = $1 and item = $2
            """, ivy, topupId));
        // the top-up stays as it was: a block is only something our team looks at
        Assert.Equal("pending", await Row("select status from balance_topups where id = $1", topupId));

        // Stripe sends it again: already kept, so Stripe isn't asked again
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_ivy", "ch_blocks_ivy", meta)));
        Assert.Single(stripe.AttemptsAsked, "ch_blocks_ivy");
        Assert.Equal("1", await Row("select count(*) from card_blocks where user_id = $1", ivy));

        // a bank's decline and Stripe's Adaptive Acceptance aren't Radar's blocks; a payment that never reached a card isn't asked about
        stripe.Attempts["ch_blocks_bank"] = Attempt("ch_blocks_bank", "pi_blocks_bank", "issuer_declined", "insufficient_funds", "normal", 4, "fpBlocksIvy0002");
        stripe.Attempts["ch_blocks_aa"] = Attempt("ch_blocks_aa", "pi_blocks_aa", "blocked", "low_probability_of_authorization", "normal", 9, "fpBlocksIvy0003");
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_bank", "ch_blocks_bank", meta)));
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_aa", "ch_blocks_aa", meta)));
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_none", null, meta)));
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_debit", "py_blocks_debit", meta, method: "au_becs_debit")));
        Assert.Equal(["ch_blocks_ivy", "ch_blocks_bank", "ch_blocks_aa"], stripe.AttemptsAsked);
        Assert.Equal("1", await Row("select count(*) from card_blocks where user_id = $1", ivy));

        // it counts in the member's risk score, and our team sees it on their page with what it was for, the card tried and why
        var page = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{ivy}", UriKind.Relative)));
        Assert.Contains(page["risk"]!["reasons"]!.AsArray(), (x) => (string?)x!["key"] == "card_blocked" && (int)x["points"]! == 30 && (int)x["facts"]!["score"]! == 93);
        var blocked = page["card_blocks"]!.AsArray().Single()!;
        Assert.Equal(("topup", (string?)topup["reference"], 51.25m, "highest_risk_level"), ((string?)blocked["kind"], (string?)blocked["what"], (decimal)blocked["amount"]!, (string?)blocked["reason"]));
        Assert.Equal(("visa", "4242", "AU", "highest", 93), ((string?)blocked["brand"], (string?)blocked["last4"], (string?)blocked["country"], (string?)blocked["risk"], (int)blocked["score"]!));
        // never the member's to see
        Assert.Equal(HttpStatusCode.Forbidden, (await ivyClient.GetAsync(new Uri($"/api/admin/members/{ivy}", UriKind.Relative))).StatusCode);

        // a store's month carries nothing of ours: its invoice's subscription says whose (its first month, before we know its customer)
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status) values ($1, $2, 'Sol Spares', 'approved', 'active') returning id
            """, sol, $"sol-spares-{sol.ToString("N")[..8]}"))!;
        stripe.IntentInvoices["pi_blocks_store"] = "in_blocks_store";
        stripe.Invoices["in_blocks_store"] = new JsonObject
        {
            ["id"] = "in_blocks_store", ["object"] = "invoice", ["customer"] = "cus_blocks_new",
            ["parent"] = new JsonObject { ["subscription_details"] = new JsonObject { ["metadata"] = new JsonObject
            {
                ["kind"] = "store", ["store_id"] = store.ToString(CultureInfo.InvariantCulture), ["owner_id"] = sol.ToString(),
            } } },
        };
        stripe.Attempts["ch_blocks_store"] = Attempt("ch_blocks_store", "pi_blocks_store", "blocked", "rule", "elevated", 71, "fpBlocksSol0001", 7150, "cus_blocks_new");
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", Failed("pi_blocks_store", "ch_blocks_store", [], "cus_blocks_new")));
        Assert.Equal($"store|{store}|71.50|rule|elevated", await Row("select concat_ws('|', kind, item, amount, reason, risk) from card_blocks where charge = 'ch_blocks_store' and user_id = $1", sol));
        var solPage = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{sol}", UriKind.Relative)));
        Assert.Equal("Sol Spares", (string?)solPage["card_blocks"]![0]!["what"]);

        // matching with Stripe keeps one whose message never came: a listing fee blocked by one of Stripe's rules, with Ivy's card
        var lot = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, state, suburb, postcode, start_price, ends_at, method, seller_id)
            values ($1, 'draft', 'Patrol snorkel', 'car-parts', 'QLD', 'Rocklea', '4106', 100, now() + interval '30 days', 'auction', $2)
            """, lot, gus);
        stripe.Attempts["ch_blocks_gus"] = Attempt("ch_blocks_gus", "pi_blocks_gus", "blocked", "rule", "normal", 8, "fpBlocksIvy0001", 4900);
        stripe.Events.Add(new JsonObject
        {
            ["id"] = "evt_blocks_gus", ["type"] = "payment_intent.payment_failed", ["created"] = DateTimeOffset.UtcNow.AddMinutes(-30).ToUnixTimeSeconds(),
            ["data"] = new JsonObject
            {
                ["object"] = Failed("pi_blocks_gus", "ch_blocks_gus", new JsonObject
                {
                    ["kind"] = "listing_fee", ["lot_id"] = lot.ToString(CultureInfo.InvariantCulture), ["seller_id"] = gus.ToString(),
                }),
            },
        });
        var matched = await Json(await staff.PostAsJsonAsync(new Uri("/api/admin/stripe-match", UriKind.Relative), new { }));
        Assert.Equal(1, (int)matched["stripe"]!["blocks"]!);
        Assert.Equal($"listing_fee|{lot}|49.00|rule", await Row("select concat_ws('|', kind, item, amount, reason) from card_blocks where charge = 'ch_blocks_gus' and user_id = $1", gus));
        // a second run doesn't ask Stripe about it again
        matched = await Json(await staff.PostAsJsonAsync(new Uri("/api/admin/stripe-match", UriKind.Relative), new { }));
        Assert.Equal(0, (int)matched["stripe"]!["blocks"]!);
        Assert.Single(stripe.AttemptsAsked, "ch_blocks_gus");

        // the card tried on both accounts links them, by Stripe's code for it
        var gusPage = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{gus}", UriKind.Relative)));
        Assert.Contains(gusPage["links"]!.AsArray(), (l) => (string?)l!["id"] == ivy.ToString() && l["kinds"]!.AsArray().Any((k) => (string?)k == "card"));
        Assert.Equal("Patrol snorkel", (string?)gusPage["card_blocks"]![0]!["what"]);
        Assert.Equal(lot, (long)gusPage["card_blocks"]![0]!["lot"]!);
    }

    [Fact]
    public void OnlyStripeRadarsBlocksCount()
    {
        static ChargeFacts Facts(string? type, string? reason) => new("ch_x", type, reason, null, null, 0, "aud", 0, null, null, null, null, null, null);
        Assert.True(CardBlocks.IsRadarBlock(Facts("blocked", "highest_risk_level")));
        Assert.True(CardBlocks.IsRadarBlock(Facts("blocked", "rule")));
        Assert.False(CardBlocks.IsRadarBlock(Facts("blocked", "low_probability_of_authorization")));
        Assert.False(CardBlocks.IsRadarBlock(Facts("issuer_declined", "stolen_card")));
        Assert.False(CardBlocks.IsRadarBlock(Facts("authorized", null)));
        Assert.False(CardBlocks.IsRadarBlock(Facts("manual_review", "rule")));
    }
}
