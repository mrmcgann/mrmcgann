using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Selling: paying for a listing and putting it live, Stripe's webhook, questions, the reserve and the sale.</summary>
[Collection("api")]
public sealed class SellingApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_test_selling";
    private static readonly string[] HighlightAndSubtitle = ["highlight", "subtitle"];
    private static readonly string[] Packages = ["basic", "standard", "premium"];
    private static readonly string[] Extras = ["subtitle", "highlight", "feature"];
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, bool authenticated = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Sal', last_name = 'Seller', mobile = $2, mobile_verified = true,
              authenticated_at = case when $3 then now() end, terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0479{Interlocked.Increment(ref mobiles) + 700000:D6}", authenticated);
        return id;
    }

    /// <summary>Money on a member's balance (a top-up recorded as Stripe would record it).</summary>
    private async Task TopUpAsync(Guid member, decimal amount) => await api.Database.RunAsync("""
        with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, $2, 1, $2 + 1, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
        select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
        """, member, amount);

    /// <summary>A draft of the seller's own, as List an item saves it: the listing, its private details, the seller's terms accepted.</summary>
    private async Task<long> DraftAsync(Guid seller, string title, string category = "cars", decimal start = 15000, decimal? buyNow = 25000, decimal? reserve = null)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        var parts = category is "car-parts" or "car-stereos";
        await api.Database.RunAsync($"""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, seller_id, buy_now_price, registration, year, condition)
            values ($1, 'draft', $2, $3, $4, 'Toyota', 'HiLux', 'NSW', 'Penrith', '2750', $5, now() + interval '30 days', 'auction', $6, $7, $8, 2019, $9)
            """, id, title, category, parts ? "part" : "ute", start, seller, buyNow, parts ? null : "unregistered", parts ? "used" : null);
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price, seller_address) values ($1, $2, 'Sample address, Penrith NSW 2750')", id, reserve);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sal Seller', '{}', '{}')", id, seller);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private async Task<string?> StatusAsync(long lot) => (string?)await api.Database.RunAsync("select status::text from lots where id = $1", lot);

    [Fact]
    public async Task PaidFromTheBalanceThenLive()
    {
        var sal = await MemberAsync("sal.sells@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'sal_sells') on conflict do nothing", sal);
        await TopUpAsync(sal, 100);
        var client = api.MemberClient(sal, "sal.sells@example.com");

        // free to list: parts
        var part = await DraftAsync(sal, "Steel bull bar", "car-parts", 300, buyNow: null);
        var res = await Post(client, "/api/listing-fee", new { lotId = part, method = "balance", plan = new { package = "basic" } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Json(res);
        Assert.True((bool)body["paid"]!);
        Assert.True((bool)body["live"]!, body.ToJsonString());
        Assert.Equal("live", await StatusAsync(part));

        // a $25,000 ute: Basic is $49 from the balance, with how long it runs chosen first
        var ute = await DraftAsync(sal, "2019 Toyota HiLux SR5");
        Assert.Equal("An auction runs from 2 to 30 days.", await ErrorOf(await Post(client, "/api/listing-fee", new { lotId = ute, plan = new { package = "basic" }, method = "balance", options = new { run_days = 1 } })));
        res = await Post(client, "/api/listing-fee", new { lotId = ute, plan = new { package = "basic" }, method = "balance", options = new { run_days = 7, end_hour = 19, subtitle = "One owner, logbooks" } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["live"]!);
        Assert.Equal(51m, (decimal)(await api.Database.RunAsync("select coalesce(sum(amount), 0) from balance_entries where user_id = $1", sal))!);

        // the plan picker for the app: its band, what's paid, how long it runs
        var picker = await Json(await client.GetAsync(new Uri($"/api/listing-fee?lotId={ute}", UriKind.Relative)));
        Assert.Equal(2, (int)picker["band"]!);
        Assert.Equal("$20,000 and over", (string?)picker["bandText"]);
        Assert.Equal(49m, (decimal)picker["paid"]!);
        Assert.True((bool)picker["hasPaid"]!);
        Assert.Equal(7, (int)picker["runDays"]!);
        Assert.Equal("""{"package":"basic","extras":[]}""", picker["current"]!.ToJsonString());
        Assert.Equal(51m, (decimal)picker["balance"]!);
        Assert.True((bool)picker["authenticated"]!);
        Assert.Equal("platform", (string?)picker["prices"]!["model"]);
        // its own prices for the apps, in its band (bandPrices(): the database's listing_price())
        Assert.Equal([49d, 89d, 149d], Packages.Select((k) => (double)picker["packagePrices"]![k]!));
        Assert.Equal([5d, 9d, 29d], Extras.Select((k) => (double)picker["extraPrices"]![k]!));
        // nobody else's
        var other = api.MemberClient(await MemberAsync("ozzie.other@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(new Uri($"/api/listing-fee?lotId={ute}", UriKind.Relative))).StatusCode);
        Assert.Equal("Which listing?", await ErrorOf(await client.GetAsync(new Uri("/api/listing-fee", UriKind.Relative))));

        // once it's live, how long it runs stays; the subtitle can change any time
        Assert.Equal("It's live now, so how long it runs stays as it is.", await ErrorOf(await Post(client, "/api/listing-fee/options", new { lotId = ute, run_days = 10 })));
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/listing-fee/options", new { lotId = ute, subtitle = "Towbar, canopy" })).StatusCode);
        Assert.Equal("A subtitle can't include a phone number, email or website. Buyers contact you through Tyrebiter.",
            await ErrorOf(await Post(client, "/api/listing-fee/options", new { lotId = ute, subtitle = "ring 0412 345 678" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/listing-fee", new { lotId = ute, publish = true })).StatusCode);
    }

    private static string StripeSignature(string body)
    {
        var t = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes($"{t}.{body}"));
        return $"t={t},v1={Convert.ToHexStringLower(mac)}";
    }

    private static async Task<HttpResponseMessage> WebhookAsync(HttpClient client, JsonObject ev, string? signature = null)
    {
        var body = ev.ToJsonString();
        var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/stripe/webhook", UriKind.Relative)) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Add("Stripe-Signature", signature ?? StripeSignature(body));
        return await client.SendAsync(req);
    }

    private static JsonObject PaymentSucceeded(string intent, long cents, JsonObject meta) => new()
    {
        ["id"] = $"evt_{intent}", ["type"] = "payment_intent.succeeded",
        ["data"] = new JsonObject { ["object"] = new JsonObject { ["id"] = intent, ["object"] = "payment_intent", ["amount_received"] = cents, ["metadata"] = meta } },
    };

    [Fact]
    public async Task ListingFeesByCardAndStripesWebhook()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret)
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var sal = await MemberAsync("cara.lists@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'cara_lists') on conflict do nothing", sal);
        var client = Signed(withStripe.CreateClient(), sal, "cara.lists@example.com");
        var ute = await DraftAsync(sal, "2018 Ford Ranger XLT");

        // Standard on a $25,000 ute: Stripe's page, with the website's own words and metadata
        var res = await Post(client, "/api/listing-fee", new { lotId = ute, plan = new { package = "standard", extras = HighlightAndSubtitle } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.StartsWith("https://checkout.stripe.example/", (string?)(await Json(res))["url"], StringComparison.Ordinal);
        var page = Assert.Single(stripe.PaymentPages);
        Assert.Equal("Listing: 2018 Ford Ranger XLT", page.Name);
        Assert.Equal("Standard + Highlight on Tyrebiter. Includes GST.", page.Description);
        Assert.Equal(9800, page.AmountCents);
        Assert.Equal("""{"package":"standard","extras":["highlight"]}""", page.Metadata["plan"]);
        Assert.Equal($"https://tyrebiter.com.au/sell/dashboard?fee={ute}&session={{CHECKOUT_SESSION_ID}}", page.SuccessUrl);
        Assert.StartsWith($"listing-fee-{ute}-Standard-Highlight-9800-", page.IdempotencyKey, StringComparison.Ordinal);

        // Stripe's message: anyone can post here, so a bad signature is turned away (and noted for Site health)
        var anon = withStripe.CreateClient();
        var ev = PaymentSucceeded("pi_fee_1", 9800, new JsonObject { ["kind"] = "listing_fee", ["lot_id"] = ute.ToString(CultureInfo.InvariantCulture), ["seller_id"] = sal.ToString(), ["plan"] = page.Metadata["plan"] });
        res = await WebhookAsync(anon, ev, "t=1,v1=00");
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.NotNull(await api.Database.RunAsync("select at from health_marks where key = 'stripe_webhook_bad'"));
        res = await WebhookAsync(anon, ev);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("standard|highlight", (string?)await api.Database.RunAsync("select package || '|' || array_to_string(extras, ',') from lots where id = $1", ute));
        Assert.Equal(98m, (decimal)(await api.Database.RunAsync("select amount from listing_fees where stripe_payment_intent = 'pi_fee_1'"))!);
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and title = 'Listing paid: 2018 Ford Ranger XLT'", sal))!);
        // the same message again counts once
        Assert.Equal(HttpStatusCode.OK, (await WebhookAsync(anon, ev)).StatusCode);
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from listing_fees where stripe_payment_intent = 'pi_fee_1'"))!);

        // back from Stripe: recorded already, and it goes live
        var meta = new Dictionary<string, string> { ["kind"] = "listing_fee", ["lot_id"] = ute.ToString(CultureInfo.InvariantCulture), ["seller_id"] = sal.ToString(), ["plan"] = page.Metadata["plan"] };
        stripe.Known["cs_test_fee"] = new(true, meta, "pi_fee_1", 9800);
        res = await Post(client, "/api/listing-fee", new { sessionId = "cs_test_fee", lotId = ute });
        var back = await Json(res);
        Assert.True((bool)back["ok"]! && (bool)back["live"]!, back.ToJsonString());
        Assert.Equal("live", await StatusAsync(ute));

        // paid twice for what it already has: the money goes straight back
        ev = PaymentSucceeded("pi_fee_2", 9800, new JsonObject { ["kind"] = "listing_fee", ["lot_id"] = ute.ToString(CultureInfo.InvariantCulture), ["seller_id"] = sal.ToString(), ["plan"] = page.Metadata["plan"] });
        Assert.Equal(HttpStatusCode.OK, (await WebhookAsync(anon, ev)).StatusCode);
        Assert.Contains(stripe.Refunds, (r) => r.Intent == "pi_fee_2" && r.Key == "listing-fee-refund-pi_fee_2");

        // a top-up paid by card, told by the webhook
        var topup = (long)(await api.Database.RunAsync("insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, 20, 1, 21, 'card', 'TU7654321') returning id", sal))!;
        Assert.Equal(HttpStatusCode.OK, (await WebhookAsync(anon, PaymentSucceeded("pi_topup_1", 2100, new JsonObject { ["kind"] = "topup", ["topup_id"] = topup.ToString(CultureInfo.InvariantCulture), ["user_id"] = sal.ToString() }))).StatusCode);
        Assert.Equal("paid", (string?)await api.Database.RunAsync("select status from balance_topups where id = $1", topup));

        // an ID check: verified only when the document's name matches the member's
        stripe.Identities["vs_ok"] = new("verified", false, sal.ToString(), "SAL", "Seller", null);
        stripe.Identities["vs_bad"] = new("verified", false, sal.ToString(), "Someone", "Else", null);
        var idEvent = (string session) => new JsonObject { ["type"] = "identity.verification_session.verified", ["data"] = new JsonObject { ["object"] = new JsonObject { ["id"] = session } } };
        await WebhookAsync(anon, idEvent("vs_bad"));
        Assert.Equal("failed", (string?)await api.Database.RunAsync("select id_status from profiles where id = $1", sal));
        await WebhookAsync(anon, idEvent("vs_ok"));
        Assert.Equal("verified", (string?)await api.Database.RunAsync("select id_status from profiles where id = $1", sal));
    }

    [Fact]
    public async Task TheSellersSide()
    {
        var sal = await MemberAsync("sid.seller@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'sid_sells') on conflict do nothing", sal);
        await TopUpAsync(sal, 100);
        var seller = api.MemberClient(sal, "sid.seller@example.com");
        var ute = await DraftAsync(sal, "2020 Isuzu D-Max", start: 15000, buyNow: 30000, reserve: 20000);
        Assert.True((bool)(await Json(await Post(seller, "/api/listing-fee", new { lotId = ute, method = "balance", plan = new { package = "basic" } })))["live"]!);

        // a question, answered for everyone
        var amy = await MemberAsync("amy.asks.seller@example.com");
        Assert.Equal(HttpStatusCode.OK, (await Post(api.MemberClient(amy), "/api/questions", new { lotId = ute, question = "Has the timing belt been done?" })).StatusCode);
        var questions = (await Json(await seller.GetAsync(new Uri("/api/seller/questions", UriKind.Relative))))["questions"]!.AsArray();
        var question = Assert.Single(questions);
        Assert.Equal(ErrorWords.Friendly("answer_short").Text, await ErrorOf(await Post(seller, "/api/seller/questions", new { id = (string)question!["id"]!, answer = "y" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(seller, "/api/seller/questions", new { id = (string)question["id"]!, answer = "Yes, at 90,000 km." })).StatusCode);
        Assert.Equal("answered", (string?)await api.Database.RunAsync("select status from lot_questions where lot_id = $1", ute));

        // the reserve: theirs to see and lower, never raise
        var reserve = await Json(await seller.GetAsync(new Uri($"/api/seller/reserve?lot={ute}", UriKind.Relative)));
        Assert.Equal(20000m, (decimal)reserve["reserve"]!);
        Assert.Equal(HttpStatusCode.Forbidden, (await api.MemberClient(amy).GetAsync(new Uri($"/api/seller/reserve?lot={ute}", UriKind.Relative))).StatusCode);
        Assert.Equal("Enter the new reserve in whole dollars.", await ErrorOf(await Post(seller, "/api/seller/reserve", new { lotId = ute, reserve = "lots" })));
        var res = await Post(seller, "/api/seller/reserve", new { lotId = ute, reserve = "$18,000" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["ok"]!);
        Assert.Equal(18000m, (decimal)(await api.Database.RunAsync("select reserve_price from lot_private where lot_id = $1", ute))!);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(seller, "/api/seller/reserve", new { lotId = ute, reserve = 25000 })).StatusCode);

        // bought with Buy Now; the seller says the money's arrived
        var bea = await MemberAsync("bea.buys.seller@example.com");
        res = await Post(api.MemberClient(bea), "/api/buy-now", new { lotId = ute });
        var invoice = (string)(await Json(res))["invoiceId"]!;
        Assert.Equal("Choose what to do.", await ErrorOf(await Post(seller, "/api/seller/sale", new { action = "nothing" })));
        Assert.Equal(ErrorWords.Marketplace("not_found") ?? ErrorWords.Friendly("not_found").Text,
            await ErrorOf(await Post(api.MemberClient(amy), "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice })));
        res = await Post(seller, "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("paid", (string?)await api.Database.RunAsync("select status::text from invoices where id = $1::uuid", invoice));

        Assert.Equal("Unknown action.", await ErrorOf(await Post(seller, "/api/seller/decide", new { lotId = ute, action = "sell_it" })));
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(seller, "/api/seller/decide", new { lotId = ute, action = "accept_referral" })).StatusCode);
    }
}
