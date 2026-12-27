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
/// Saved cards, the reference site's way (migration 132), through the API: a card saved on Stripe's page or in the app's card
/// sheet (kept once, whether the member's return or Stripe's message gets there first; the same card again keeps one row and
/// its old payment method comes off Stripe; never past five), a top-up and a listing fee paid with one (at once, or after the
/// bank's check: by Stripe's page on the website, by the app's own SDK), a declined card (in Stripe's words, the top-up not
/// left waiting), removing one (off Stripe first), Stripe's card updater, Apple Pay and Google Pay in the apps' config, the
/// plan picker's cards, staff seeing them, and test mode without Stripe.
/// </summary>
[Collection("api")]
public sealed class SavedCardsApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_saved_cards_test";
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> PersonAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Sid', last_name = 'Saved', mobile = $2, mobile_verified = $3,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491570{Interlocked.Increment(ref mobiles) % 10 + 230:D3}", !admin);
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

    private static SavedCardFacts Saved(Guid user, string pm, string fp, string last4, int month = 12, string brand = "visa") =>
        new(true, new Dictionary<string, string> { ["kind"] = "saved_card", ["user_id"] = user.ToString() }, $"cus_member_{user:N}", pm, fp, brand, last4,
            month, DateTime.UtcNow.Year + 3, "credit", "AU", null);

    private async Task<long> DraftAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
              vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status)
            values ($1, 'draft', '2018 Ford Ranger', 'cars', 'ute', 2018, 'Ford', 'Ranger', 'QLD', 'Rocklea', '4106', 15000, now() + interval '30 days',
              'unregistered', 'auction', $2, 'MNAUMFF0000' || lpad($1::text, 6, '0'), now(), 'none', 'drives', false, listing_check_keys(), 90000, 'inc')
            """, id, seller);
        return id;
    }

    /// <summary>A draft with everything it needs to go live: its address, the seller terms agreed, and its seller's member name.</summary>
    private async Task<long> ReadyDraftAsync(Guid seller)
    {
        var id = await DraftAsync(seller);
        await api.Database.RunAsync("insert into lot_private (lot_id, seller_address) values ($1, 'Sample address, Rocklea QLD 4106')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sam Saver', '{}', '{}')", id, seller);
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'sam_saves') on conflict do nothing", seller);
        return id;
    }

    [Fact]
    public async Task AMemberSavesCardsAndPaysTyrebitersFeesWithThem()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret).UseSetting("Stripe:PublishableKey", "pk_test_saved")
            .UseSetting("Stripe:ApplePayMerchant", "merchant.au.com.tyrebiter.app").UseSetting("Stripe:GooglePay", "test")
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (sam, samEmail) = await PersonAsync("cards.sam");
        var (tia, tiaEmail) = await PersonAsync("cards.tia");
        var (desk, deskEmail) = await PersonAsync("cards.desk", admin: true);
        using var me = Client(host, sam, samEmail);
        using var other = Client(host, tia, tiaEmail);

        // signed out: nothing
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.CreateClient().GetAsync(new Uri("/api/cards", UriKind.Relative))).StatusCode);

        // the apps learn Apple Pay and Google Pay are set up
        var config = (await Json(await me.GetAsync(new Uri("/api/me", UriKind.Relative))))["config"] as JsonObject;
        Assert.Equal("merchant.au.com.tyrebiter.app", (string?)config?["applePay"]);
        Assert.Equal("test", (string?)config?["googlePay"]);

        // saving one on Stripe's page: the member's own customer is made once, and the page comes back to Saved cards
        var r = await me.PostAsJsonAsync("/api/cards", new { op = "add" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.StartsWith("https://checkout.stripe.example/", (string?)(await Json(r))["url"], StringComparison.Ordinal);
        var page = Assert.Single(stripe.SetupPages);
        Assert.Equal("card", page.Kind);
        Assert.Equal($"cus_member_{sam:N}", page.CustomerId);
        Assert.Equal("saved_card", page.Metadata["kind"]);
        Assert.Contains("/account/cards?saved={CHECKOUT_SESSION_ID}", page.SuccessUrl, StringComparison.Ordinal);
        Assert.Equal($"cus_member_{sam:N}", await Row("select stripe_customer_id from profiles where id = $1", sam));
        stripe.SavedCards["cs_saved_one"] = Saved(sam, "pm_saved_one", "fpSavedApiAAAA", "4242");
        r = await me.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = "cs_saved_one" });
        var card = (await Json(r))["card"] as JsonObject;
        Assert.Equal("Visa ending 4242", (string?)card?["name"]);
        Assert.Null(card?["method"]);
        var cardId = (long)card!["id"]!;
        // kept once: back again (or Stripe's message) changes nothing
        Assert.Equal(cardId, (long)(await Json(await me.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = "cs_saved_one" })))["card"]!["id"]!);
        var mine = await Json(await me.GetAsync(new Uri("/api/cards", UriKind.Relative)));
        Assert.Equal(5, (int)mine["max"]!);
        Assert.True((bool)mine["adding"]!);
        Assert.Single((JsonArray)mine["cards"]!);
        Assert.Single(stripe.CardCustomers);

        // another member can't claim it
        Assert.Equal(HttpStatusCode.BadRequest, (await other.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = "cs_saved_one" })).StatusCode);

        // the same card saved again in the app's sheet: one row, the old payment method off Stripe; Stripe's message keeps it
        r = await me.PostAsJsonAsync("/api/cards", new { op = "add", app = true });
        var sheet = await Json(r);
        Assert.Equal("seti_test_1_secret_x", (string?)sheet["clientSecret"]);
        Assert.Equal("seti_test_1", (string?)sheet["setupIntent"]);
        stripe.SavedCards["seti_test_1"] = Saved(sam, "pm_saved_again", "fpSavedApiAAAA", "4242", month: 6);
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "setup_intent.succeeded",
            new JsonObject { ["id"] = "seti_test_1", ["metadata"] = new JsonObject { ["kind"] = "saved_card", ["user_id"] = sam.ToString() } }));
        Assert.Equal("pm_saved_again|6", await Row("select concat_ws('|', method, exp_month) from saved_cards where id = $1", cardId));
        Assert.Contains("pm_saved_one", stripe.Detached);

        // a second card, then a top-up paid with the first, at once
        stripe.SavedCards["cs_saved_two"] = Saved(sam, "pm_saved_two", "fpSavedApiBBBB", "4444", brand: "mastercard");
        var second = (long)(await Json(await me.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = "cs_saved_two" })))["card"]!["id"]!;
        r = await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 50, method = "card", card = cardId, back = "/account/balance" });
        var paid = await Json(r);
        Assert.True((bool)paid["paid"]!);
        var charge = Assert.Single(stripe.CardCharges);
        Assert.Equal("pm_saved_again", charge.PaymentMethodId);
        Assert.Equal($"cus_member_{sam:N}", charge.CustomerId);
        Assert.Equal("topup", charge.Metadata["kind"]);
        Assert.False(charge.App);
        Assert.Contains("/account/balance?topup=", charge.ReturnUrl, StringComparison.Ordinal);
        Assert.Equal(5125, charge.AmountCents);
        Assert.Equal("paid", await Row("select status from balance_topups where id = $1", (long)paid["topup"]!["id"]!));
        Assert.Equal("50.00", await Row("select balance_of($1)::numeric(12,2)::text", sam));
        // the one used last is offered first
        Assert.Equal(cardId, (long)((JsonArray)(await Json(await me.GetAsync(new Uri("/api/cards", UriKind.Relative))))["cards"]!)[0]!["id"]!);

        // the bank wants to check it's them: the website goes to Stripe's page, then back with Stripe's payment intent
        stripe.NextCardPayment = new("action", "pi_saved_check", "pi_saved_check_secret_x", "https://hooks.stripe.example/3ds/1", null);
        r = await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 20, method = "card", card = second });
        var check = await Json(r);
        Assert.Equal("https://hooks.stripe.example/3ds/1", (string?)check["redirect"]);
        var topupId = (long)check["topup"]!["id"]!;
        Assert.Equal("pending", await Row("select status from balance_topups where id = $1", topupId));
        stripe.Known["pi_saved_check"] = new(true, new Dictionary<string, string>
        {
            ["kind"] = "topup", ["topup_id"] = topupId.ToString(CultureInfo.InvariantCulture), ["user_id"] = sam.ToString(),
        }, "pi_saved_check", 2100);
        Assert.True((bool)(await Json(await me.PostAsJsonAsync("/api/balance", new { op = "confirm-intent", intentId = "pi_saved_check" })))["ok"]!);
        Assert.Equal("paid", await Row("select status from balance_topups where id = $1", topupId));

        // in the app, its own Stripe SDK does the check
        stripe.NextCardPayment = new("action", "pi_saved_app", "pi_saved_app_secret_x", null, null);
        var app = await Json(await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 20, method = "card", card = second, app = true }));
        Assert.Equal("pi_saved_app_secret_x", (string?)app["clientSecret"]);
        Assert.True((bool)app["authenticate"]!);
        Assert.True(stripe.CardCharges[^1].App);

        // declined: in Stripe's words, and the top-up isn't left waiting
        stripe.NextCardPayment = new("failed", "pi_saved_declined", null, null, "Your card has insufficient funds.");
        r = await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 30, method = "card", card = cardId });
        Assert.Equal(HttpStatusCode.PaymentRequired, r.StatusCode);
        Assert.Equal("Your card has insufficient funds. Try another card, or another way to pay.", (string?)(await Json(r))["error"]);
        Assert.Equal("cancelled", await Row("select status from balance_topups where user_id = $1 order by id desc limit 1", sam));
        stripe.NextCardPayment = null;

        // someone else's card isn't theirs to pay with
        r = await other.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 30, method = "card", card = cardId });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("We couldn't find that card. Choose another way to pay.", (string?)(await Json(r))["error"]);

        // a listing fee with a saved card: the plan picker offers the cards, then it's paid at once
        var lot = await DraftAsync(sam);
        var picker = await Json(await me.GetAsync(new Uri($"/api/listing-fee?lotId={lot}", UriKind.Relative)));
        Assert.Equal(2, ((JsonArray)picker["cards"]!).Count);
        Assert.Null(((JsonArray)picker["cards"]!)[0]!["method"]);
        r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot, plan = new { package = "basic", extras = Array.Empty<string>() }, method = "card", card = cardId });
        Assert.True((bool)(await Json(r))["paid"]!);
        Assert.Equal("listing_fee", stripe.CardCharges[^1].Metadata["kind"]);
        Assert.Equal("fee", await Row("select kind from listing_fees where lot_id = $1 and stripe_payment_intent = $2", lot, stripe.CardIntent(stripe.CardCharges.Count)));

        // or after the bank's check: Stripe's page, then back to My listings with Stripe's payment intent
        var lot2 = await DraftAsync(sam);
        stripe.NextCardPayment = new("action", "pi_saved_fee", "pi_saved_fee_secret_x", "https://hooks.stripe.example/3ds/2", null);
        r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot2, plan = new { package = "basic", extras = Array.Empty<string>() }, method = "card", card = second });
        Assert.Equal("https://hooks.stripe.example/3ds/2", (string?)(await Json(r))["url"]);
        Assert.Contains($"/sell/dashboard?fee={lot2}", stripe.CardCharges[^1].ReturnUrl, StringComparison.Ordinal);
        stripe.Known["pi_saved_fee"] = new(true, new Dictionary<string, string>(stripe.CardCharges[^1].Metadata), "pi_saved_fee", stripe.CardCharges[^1].AmountCents);
        Assert.True((bool)(await Json(await me.PostAsJsonAsync("/api/listing-fee", new { intentId = "pi_saved_fee", lotId = lot2 })))["ok"]!);
        Assert.Equal("1", await Row("select count(*) from listing_fees where lot_id = $1 and stripe_payment_intent = 'pi_saved_fee'", lot2));

        // in the app, its own Stripe SDK does the bank's check, then it says which payment it was
        var lot3 = await ReadyDraftAsync(sam);
        stripe.NextCardPayment = new("action", "pi_app_fee", "pi_app_fee_secret_x", null, null);
        r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot3, plan = new { package = "basic", extras = Array.Empty<string>() }, method = "card", card = second, app = true });
        check = await Json(r);
        Assert.Equal("pi_app_fee_secret_x|pi_app_fee|true", $"{check["clientSecret"]}|{check["intentId"]}|{check["authenticate"]?.ToJsonString()}");
        Assert.Null(check["url"]);
        Assert.True(stripe.CardCharges[^1].App);
        Assert.Equal("draft", await Row("select status from lots where id = $1", lot3));
        stripe.Known["pi_app_fee"] = new(true, new Dictionary<string, string>(stripe.CardCharges[^1].Metadata), "pi_app_fee", stripe.CardCharges[^1].AmountCents);
        Assert.True((bool)(await Json(await me.PostAsJsonAsync("/api/listing-fee", new { intentId = "pi_app_fee", lotId = lot3 })))["live"]!);

        // still going through at the bank: said so, never as a mistake, and Stripe's message lists it once it's through
        var lot4 = await ReadyDraftAsync(sam);
        stripe.NextCardPayment = new("processing", "pi_slow_fee", null, null, null);
        r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot4, plan = new { package = "basic", extras = Array.Empty<string>() }, method = "card", card = second });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        check = await Json(r);
        Assert.True((bool)check["processing"]!);
        Assert.Equal("Your bank is still processing the payment. We'll let you know once it's through.", (string?)check["said"]);
        Assert.Equal("draft", await Row("select status from lots where id = $1", lot4));
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", new JsonObject
        {
            ["id"] = "pi_slow_fee", ["object"] = "payment_intent", ["amount_received"] = stripe.CardCharges[^1].AmountCents,
            ["metadata"] = new JsonObject([.. stripe.CardCharges[^1].Metadata.Select((m) => KeyValuePair.Create(m.Key, (JsonNode?)m.Value))]),
        }));
        Assert.Equal("live", await Row("select status from lots where id = $1", lot4));
        stripe.NextCardPayment = null;

        // a new card in the app: a payment for its own card sheet, the same one however often the sheet's opened, for exactly
        // what's due and what Stripe's page would have carried
        var lot5 = await ReadyDraftAsync(sam);
        var ask = new { lotId = lot5, plan = new { package = "standard", extras = Array.Empty<string>() }, method = "card", app = true };
        var feeSheet = await Json(await me.PostAsJsonAsync("/api/listing-fee", ask));
        Assert.Equal($"{stripe.SheetIntent(1)}_secret_x", (string?)feeSheet["clientSecret"]);
        Assert.Null(feeSheet["authenticate"]);
        Assert.Equal((string?)feeSheet["intentId"], (string?)(await Json(await me.PostAsJsonAsync("/api/listing-fee", ask)))["intentId"]);
        var made = Assert.Single(stripe.PaymentSheets);
        Assert.Equal($"listing_fee|{lot5}|{sam}", $"{made.Metadata["kind"]}|{made.Metadata["lot_id"]}|{made.Metadata["seller_id"]}");
        Assert.Contains("Standard on Tyrebiter, including GST", made.Description, StringComparison.Ordinal);
        Assert.Equal(await Row("select ((listing_quote($1, '{\"package\":\"standard\",\"extras\":[]}'::jsonb)->>'due')::numeric * 100)::int::text", lot5), made.AmountCents.ToString(CultureInfo.InvariantCulture));
        // closed without paying: nothing's recorded, and it's still a draft
        Assert.False((bool)(await Json(await me.PostAsJsonAsync("/api/listing-fee", new { intentId = stripe.SheetIntent(1), lotId = lot5 })))["ok"]!);
        Assert.Equal("draft|0", await Row("select status || '|' || (select count(*) from listing_fees f where f.lot_id = l.id) from lots l where id = $1", lot5));
        // paid, but the app never heard: pressing pay again records the one payment, never a second
        stripe.Known[stripe.SheetIntent(1)] = new(true, new Dictionary<string, string>(made.Metadata), stripe.SheetIntent(1), made.AmountCents);
        feeSheet = await Json(await me.PostAsJsonAsync("/api/listing-fee", ask));
        Assert.True((bool)feeSheet["paid"]! && (bool)feeSheet["live"]!, feeSheet.ToJsonString());
        Assert.Equal("live|1", await Row("select status || '|' || (select count(*) from listing_fees f where f.lot_id = l.id) from lots l where id = $1", lot5));
        // nobody else's payment lists it
        Assert.False((bool)(await Json(await other.PostAsJsonAsync("/api/listing-fee", new { intentId = stripe.SheetIntent(1), lotId = lot5 })))["ok"]!);

        // our team sees them on the member's page, never Stripe's ids
        using (var staff = Client(host, desk, deskEmail, "aal2"))
        {
            var page2 = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{sam}", UriKind.Relative)));
            var saved = (JsonArray)page2["saved"]!;
            Assert.Equal(2, saved.Count);
            Assert.DoesNotContain("pm_", saved.ToJsonString(), StringComparison.Ordinal);
        }

        // Stripe's card updater, and a card Stripe says is gone
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_method.automatically_updated",
            new JsonObject { ["id"] = "pm_saved_two", ["card"] = new JsonObject { ["brand"] = "mastercard", ["last4"] = "5555", ["exp_month"] = 3, ["exp_year"] = DateTime.UtcNow.Year + 5 } }));
        Assert.Equal("5555", await Row("select last4 from saved_cards where id = $1", second));

        // removing one: off Stripe first; if Stripe doesn't answer it stays, and the member's told to try again
        stripe.DetachFails = true;
        r = await me.PostAsJsonAsync("/api/cards", new { op = "remove", id = second });
        Assert.Equal("We couldn't remove that card just now. Try again.", (string?)(await Json(r))["error"]);
        Assert.Equal("1", await Row("select count(*) from saved_cards where id = $1", second));
        stripe.DetachFails = false;
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync("/api/cards", new { op = "remove", id = second })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await me.PostAsJsonAsync("/api/cards", new { op = "remove", id = second })).StatusCode);
        Assert.Contains("pm_saved_two", stripe.Detached);
        Assert.Equal("0", await Row("select count(*) from saved_cards where id = $1", second));
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_method.detached", new JsonObject { ["id"] = "pm_saved_again" }));
        Assert.Equal("0", await Row("select count(*) from saved_cards where user_id = $1", sam));

        // never past five: refused before Stripe's asked
        for (var i = 0; i < 5; i++)
        {
            stripe.SavedCards[$"cs_saved_n{i}"] = Saved(sam, $"pm_saved_n{i}", $"fpSavedApiN{i}N{i}N{i}", $"000{i}");
            await me.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = $"cs_saved_n{i}" });
        }
        var pages = stripe.SetupPages.Count;
        r = await me.PostAsJsonAsync("/api/cards", new { op = "add" });
        Assert.Equal("You can save up to 5 cards. Remove one to save another.", (string?)(await Json(r))["error"]);
        Assert.Equal(pages, stripe.SetupPages.Count);
        // and a sixth Stripe saved anyway comes off Stripe again
        stripe.SavedCards["cs_saved_six"] = Saved(sam, "pm_saved_six", "fpSavedApiSIXX", "0006");
        r = await me.PostAsJsonAsync("/api/cards", new { op = "added", sessionId = "cs_saved_six" });
        Assert.Equal("You can save up to 5 cards. Remove one to save another.", (string?)(await Json(r))["error"]);
        Assert.Contains("pm_saved_six", stripe.Detached);
    }

    [Fact]
    public async Task InTestModeWithoutStripeATestCardIsSavedAndPaysAtOnce()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var (zoe, zoeEmail) = await PersonAsync("cards.zoe");
        using var me = Client(testMode, zoe, zoeEmail);
        var added = await Json(await me.PostAsJsonAsync("/api/cards", new { op = "add" }));
        Assert.True((bool)added["added"]!);
        var id = (long)added["card"]!["id"]!;
        Assert.Equal("Visa ending 4242", (string?)added["card"]!["name"]);
        var paid = await Json(await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 25, method = "card", card = id }));
        Assert.True((bool)paid["paid"]!);
        Assert.Equal("25.00", await Row("select balance_of($1)::numeric(12,2)::text", zoe));
        // without Stripe or test mode, there's nothing to add
        var (ivy, ivyEmail) = await PersonAsync("cards.ivy");
        using var off = Client(api, ivy, ivyEmail);
        var r = await off.PostAsJsonAsync("/api/cards", new { op = "add" });
        Assert.Equal("Saving a card isn't available right now.", (string?)(await Json(r))["error"]);
        Assert.False((bool)(await Json(await off.GetAsync(new Uri("/api/cards", UriKind.Relative))))["adding"]!);
        var config = (await Json(await off.GetAsync(new Uri("/api/me", UriKind.Relative))))["config"] as JsonObject;
        Assert.Null(config?["applePay"]);
        Assert.Null(config?["googlePay"]);
    }
}
