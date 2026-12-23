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
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Fraud checks on card payments (migration 130), through the API: a listing fee paid by card keeps the card it was paid
/// with and Stripe Radar's rating of the payment, once whichever way it's recorded (Stripe's message, then the seller's
/// return, asks Stripe once); a second account paying with the same card is linked to the first; a store's month keeps the
/// card of the payment Stripe says paid its invoice; a business's monthly invoicing paid by card keeps its card; each
/// rating adds to the member's risk; and our team sees every card payment on the member's page, top-ups included.
/// </summary>
[Collection("api")]
public sealed class PaymentCardsApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_cards_test_secret";
    private const string BasicPlan = """{"package":"basic","extras":[]}""";
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A member, or (admin) an owner on our team without a checked mobile, so other tests' alerts don't text them.</summary>
    private async Task<(Guid Id, string Email)> PersonAsync(string who, string last, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Cass', last_name = $3, mobile = $2, mobile_verified = $4,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491570{Interlocked.Increment(ref mobiles) % 10 + 210:D3}", last, !admin);
        if (admin)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            // every owner's urgent "New admin" alert is this test's setup, not what it's about (texts go 8 a second)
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

    /// <summary>A draft listing of the seller's, ready to pay for.</summary>
    private async Task<long> DraftAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
              vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status)
            values ($1, 'draft', '2017 Toyota Hilux', 'cars', 'ute', 2017, 'Toyota', 'Hilux', 'QLD', 'Rocklea', '4106', 15000, now() + interval '30 days',
              'unregistered', 'auction', $2, 'JTDKB000000' || lpad($1::text, 6, '0'), now(), 'none', 'drives', false, listing_check_keys(), 90000, 'inc')
            """, id, seller);
        return id;
    }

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

    private static JsonObject Paid(string intent, long cents, JsonObject meta) => new()
    {
        ["id"] = intent, ["object"] = "payment_intent", ["amount_received"] = cents, ["metadata"] = meta,
    };

    private static JsonObject FeeMeta(long lot, Guid seller) => new()
    {
        ["kind"] = "listing_fee", ["lot_id"] = lot.ToString(CultureInfo.InvariantCulture), ["seller_id"] = seller.ToString(), ["plan"] = BasicPlan,
    };

    [Fact]
    public async Task EveryCardPaymentToUsKeepsItsCardAndStripesRating()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret)
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (desk, deskEmail) = await PersonAsync("cards.desk", "Desk", admin: true);
        var (cara, caraEmail) = await PersonAsync("cards.cara", "Fee");
        var (tom, _) = await PersonAsync("cards.tom", "Twin");
        var (bree, _) = await PersonAsync("cards.bree", "Store");
        using var staff = Client(host, desk, deskEmail, "aal2");
        using var caraClient = Client(host, cara, caraEmail);

        // a listing fee paid by card: Stripe's message keeps the card and Stripe's rating of the payment
        var lot = await DraftAsync(cara);
        stripe.Cards["pi_cards_fee"] = new("fpCardsShared01", "visa", "4242", "AU", "elevated", 72);
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", Paid("pi_cards_fee", 4900, FeeMeta(lot, cara))));
        Assert.Equal("listing_fee|fpCardsShared01|visa|4242|AU|elevated|72", await Row(
            "select concat_ws('|', kind, fingerprint, brand, last4, country, risk, risk_score) from payment_cards where intent = 'pi_cards_fee' and user_id = $1", cara));

        // back from Stripe: recorded already, and Stripe isn't asked about the card again
        stripe.Known["cs_cards_fee"] = new(true, new Dictionary<string, string>
        {
            ["kind"] = "listing_fee", ["lot_id"] = lot.ToString(CultureInfo.InvariantCulture), ["seller_id"] = cara.ToString(), ["plan"] = BasicPlan,
        }, "pi_cards_fee", 4900);
        var back = await Json(await caraClient.PostAsJsonAsync(new Uri("/api/listing-fee", UriKind.Relative), new { sessionId = "cs_cards_fee", lotId = lot }));
        Assert.True((bool)back["ok"]!, back.ToJsonString());
        Assert.Single(stripe.CardsAsked, "pi_cards_fee");

        // Stripe's rating adds to the seller's risk, and our team sees the payment on their page with its card
        var page = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{cara}", UriKind.Relative)));
        Assert.Contains(page["risk"]!["reasons"]!.AsArray(), (x) => (string?)x!["key"] == "card_elevated" && (int)x["facts"]!["score"]! == 72);
        var fee = page["cards"]!.AsArray().Single()!;
        Assert.Equal(("listing_fee", "2017 Toyota Hilux", lot, 49m), ((string?)fee["kind"], (string?)fee["what"], (long)fee["lot"]!, (decimal)fee["amount"]!));
        Assert.Equal(("visa", "4242", "AU", "elevated", 72), ((string?)fee["brand"], (string?)fee["last4"], (string?)fee["country"], (string?)fee["risk"], (int)fee["score"]!));
        // never the member's to see
        Assert.Equal(HttpStatusCode.Forbidden, (await caraClient.GetAsync(new Uri($"/api/admin/members/{cara}", UriKind.Relative))).StatusCode);

        // a second account paying with the same card is linked to the first, by Stripe's code for it
        var tomLot = await DraftAsync(tom);
        stripe.Cards["pi_cards_twin"] = new("fpCardsShared01", "visa", "4242", "AU", "normal", 3);
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", Paid("pi_cards_twin", 4900, FeeMeta(tomLot, tom))));
        var tomPage = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{tom}", UriKind.Relative)));
        Assert.Contains(tomPage["links"]!.AsArray(), (l) => (string?)l!["id"] == cara.ToString() && l["kinds"]!.AsArray().Any((k) => (string?)k == "card"));

        // a store's month: Stripe's message names the invoice, and Stripe says which payment paid it
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until) values ($1, $2, 'Bree Parts', 'approved', 'active', now() + interval '30 days') returning id
            """, bree, $"bree-parts-{bree.ToString("N")[..8]}"))!;
        stripe.IntentInvoices["pi_cards_store"] = "in_cards_store";
        stripe.Cards["pi_cards_store"] = new("fpCardsStore002", "mastercard", "4444", "NZ", "highest", 91);
        var start = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "invoice.paid", new JsonObject
        {
            ["id"] = "in_cards_store", ["object"] = "invoice", ["amount_paid"] = 7150, ["billing_reason"] = "subscription_cycle", ["customer"] = "cus_cards",
            ["parent"] = new JsonObject { ["subscription_details"] = new JsonObject { ["metadata"] = new JsonObject { ["kind"] = "store", ["store_id"] = store.ToString(CultureInfo.InvariantCulture) } } },
            ["lines"] = new JsonObject { ["data"] = new JsonArray(new JsonObject { ["amount"] = 7150, ["period"] = new JsonObject { ["start"] = start, ["end"] = start + (30 * 86400) } }) },
        }));
        Assert.Equal("store|pi_cards_store|mastercard|4444|NZ|highest|91", await Row(
            "select concat_ws('|', kind, intent, brand, last4, country, risk, risk_score) from payment_cards where user_id = $1", bree));

        // a business's monthly invoicing paid by card
        await api.Database.RunAsync("insert into billing_accounts (user_id, status, credit_limit, pay_by) values ($1, 'open', 3000, 'card')", bree);
        stripe.Cards["pi_cards_bill"] = new("fpCardsStore002", "mastercard", "4444", "NZ", "normal", 5);
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", Paid("pi_cards_bill", 12000,
            new JsonObject { ["kind"] = "billing", ["user_id"] = bree.ToString() })));
        Assert.Equal("billing|normal|5", await Row("select concat_ws('|', kind, risk, risk_score) from payment_cards where intent = 'pi_cards_bill'"));

        // the store's owner: Stripe rated their store's month highest risk, and our team sees both payments, newest first
        var breePage = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{bree}", UriKind.Relative)));
        Assert.Contains(breePage["risk"]!["reasons"]!.AsArray(), (x) => (string?)x!["key"] == "card_highest" && (int)x["facts"]!["score"]! == 91);
        Assert.Equal(["billing", "store"], breePage["cards"]!.AsArray().Select((x) => (string?)x!["kind"]));
        Assert.Equal("Bree Parts", (string?)breePage["cards"]![1]!["what"]);
    }

    [Fact]
    public void TheInvoicesPaymentIsTheOneStripesMessageNames()
    {
        // an older API version names it on the invoice; a newer one lists the invoice's payments when they're included
        Assert.Equal("pi_named", StripeWebhook.InvoiceIntentOf(new JsonObject { ["payment_intent"] = "pi_named" }));
        Assert.Equal("pi_expanded", StripeWebhook.InvoiceIntentOf(new JsonObject { ["payment_intent"] = new JsonObject { ["id"] = "pi_expanded" } }));
        Assert.Equal("pi_listed", StripeWebhook.InvoiceIntentOf(JsonNode.Parse("""
            {"payments": {"data": [{"payment": {"type": "charge", "charge": "ch_1"}}, {"payment": {"type": "payment_intent", "payment_intent": "pi_listed"}}]}}
            """)!.AsObject()));
        // anything else names none, so Stripe is asked
        Assert.Null(StripeWebhook.InvoiceIntentOf(new JsonObject { ["payments"] = "nonsense" }));
        Assert.Null(StripeWebhook.InvoiceIntentOf(JsonNode.Parse("""{"payments": {"data": ["x", {"payment": "y"}, {"payment": {"type": 7}}]}}""")!.AsObject()));
        Assert.Null(StripeWebhook.InvoiceIntentOf([]));
    }
}
