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
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Monthly invoicing (migration 82): a business saves a way to pay and asks, staff approve it with a limit, its listing
/// fees and its store's months go on its account, the month's invoice (a PDF, and the tax invoice for each fee on it),
/// the direct debit on the due day and Stripe's word on it, Pay now, and staff's tools.
/// </summary>
[Collection("api")]
public sealed class BillingApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_test_billing";
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool business = true, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Billie', last_name = 'Bizz', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), role = case when $4 then 'admin' else role end,
              company_name = case when $3 then 'Billie Bizz Wreckers Pty Ltd' end, abn = case when $3 then '51824753556' end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0474{Interlocked.Increment(ref mobiles) + 300000:D6}", business, admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static Task<HttpResponseMessage> Get(HttpClient c, string path) => c.GetAsync(new Uri(path, UriKind.Relative));

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    /// <summary>A draft of the seller's, ready to list (a car auction with a reserve).</summary>
    private async Task<long> DraftAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
              vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status)
            values ($1, 'draft', '2019 Toyota Corolla', 'cars', 'hatch', 2019, 'Toyota', 'Corolla', 'QLD', 'Rocklea', '4106', 15000, now() + interval '30 days',
              'unregistered', 'auction', $2, 'JTDKB000000' || lpad($1::text, 6, '0'), now(), 'none', 'drives', false, listing_check_keys(), 60000, 'inc')
            """, id, seller);
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values ($1, 15000, now(), '1 Sample Street, Rocklea QLD 4106')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Billie', '{}', '{}')", id, seller);
        return id;
    }

    /// <summary>The month's invoice now, as the clock issues it on the 1st (the month after next's 1st, so this month's are on it).</summary>
    private async Task<long> IssueAsync(Guid user)
    {
        await api.Database.RunAsync("select billing_issue((date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '1 month' + interval '1 hour') at time zone 'Australia/Brisbane')");
        return (long)(await api.Database.RunAsync("select max(id) from billing_invoices where user_id = $1", user))!;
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

    [Fact]
    public async Task ABusinessIsInvoicedMonthlyForWhatItPutsOnItsAccount()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true").UseSetting("Site:BankBsb", "064-000").UseSetting("Site:BankAccount", "12345678")
            .UseSetting("Site:BankName", "Commonwealth Bank"));
        var (admin, adminEmail) = await MemberAsync("billing.admin", business: false, admin: true);
        var (biz, email) = await MemberAsync("billing.biz");
        var (plain, plainEmail) = await MemberAsync("billing.plain", business: false);
        using var staff = Client(testMode, admin, adminEmail, staff: true);
        using var mine = Client(testMode, biz, email);
        using var other = Client(testMode, plain, plainEmail);

        // who: a business; a member who isn't is told so, and visitors log in first
        Assert.Equal(HttpStatusCode.Unauthorized, (await Get(testMode.CreateClient(), "/api/account/invoicing")).StatusCode);
        var page = await Json(await Get(other, "/api/account/invoicing"));
        Assert.Equal((false, true), ((bool)page["business"]!, page["account"] is null));
        Assert.Equal(Words("billing_business"), (string?)(await Json(await Post(other, "/api/account/invoicing", new { op = "ask", agree = true, version = ListItem.TermsVersion })))["error"]);
        page = await Json(await Get(mine, "/api/account/invoicing"));
        Assert.Equal((true, ListItem.TermsVersion, "064-000", true), ((bool)page["business"]!, (string?)page["version"], (string?)page["bank"]!["bsb"], (bool)page["payments_on"]!));

        // a way to pay first (test mode saves one straight away), then asking, the terms agreed
        Assert.Equal(Words("billing_no_method"), (string?)(await Json(await Post(mine, "/api/account/invoicing", new { op = "ask", agree = true, version = ListItem.TermsVersion })))["error"]);
        Assert.Equal(Billing.Said("payBy"), (string?)(await Json(await Post(mine, "/api/account/invoicing", new { op = "method", pay = "cheque" })))["error"]);
        var saved = await Json(await Post(mine, "/api/account/invoicing", new { op = "method", pay = "direct_debit" }));
        Assert.Equal((true, "new", "direct_debit", "3456"), ((bool)saved["saved"]!, (string?)saved["page"]!["account"]!["status"], (string?)saved["page"]!["account"]!["pay_by"],
            (string?)saved["page"]!["account"]!["last4"]));
        Assert.Equal(Billing.Said("agree"), (string?)(await Json(await Post(mine, "/api/account/invoicing", new { op = "ask", version = ListItem.TermsVersion })))["error"]);
        var asked = await Json(await Post(mine, "/api/account/invoicing", new { op = "ask", agree = true, version = ListItem.TermsVersion }));
        Assert.Equal((Billing.Said("asked"), "asked"), ((string?)asked["said"], (string?)asked["page"]!["account"]!["status"]));

        // staff see it first and approve it with a limit
        var list = JsonNode.Parse(await (await Get(staff, "/api/admin/invoicing")).Content.ReadAsStringAsync())!.AsArray();
        var account = list.OfType<JsonObject>().First((a) => (string?)a["user_id"] == biz.ToString());
        var id = (long)account["id"]!;
        Assert.Equal(HttpStatusCode.Forbidden, (await Get(mine, "/api/admin/invoicing")).StatusCode);
        Assert.Equal(Words("billing_limit_value"), (string?)(await Json(await Post(staff, "/api/admin/billing", new { id, @do = "approve", limit = 50 })))["error"]);
        Assert.Equal("open", (string?)(await Json(await Post(staff, "/api/admin/billing", new { id, @do = "approve", limit = 2000 })))["account"]!["status"]);
        var one = await Json(await Get(staff, $"/api/admin/invoicing/{id}"));
        Assert.Equal(("open", 2000d), ((string?)one["account"]!["status"], (double)one["account"]!["credit_limit"]!));
        Assert.Null(one["account"]!["stripe_method"]);

        // a listing put on the account from the plan picker: the account's room shown, then paid, then live
        var lot = await DraftAsync(biz);
        var picker = await Json(await Get(mine, $"/api/listing-fee?lotId={lot}"));
        Assert.Equal((false, 2000d), ((bool)picker["account"]!["hold"]!, (double)picker["account"]!["room"]!));
        var paid = await Json(await Post(mine, "/api/listing-fee", new { lotId = lot, plan = new { package = "standard" }, method = "account" }));
        Assert.Equal((true, true), ((bool)paid["paid"]!, (bool)paid["live"]!));
        var fee = (await Json(await Get(mine, "/api/seller/listings")))["listings"]!.AsArray().OfType<JsonObject>().First((l) => (long)l["id"]! == lot)["fees"]![0]!;
        Assert.Equal((true, (string?)null), ((bool)fee["account"]!, (string?)fee["invoice"]));
        var feeId = (long)fee["id"]!;
        var early = await Get(mine, $"/api/listing-fee/{feeId}");
        Assert.Equal((HttpStatusCode.Conflict, Billing.Said("notYet")), (early.StatusCode, (string?)(await Json(early))["error"]));

        // its store's months go on the account too
        var slug = "billie-" + Guid.NewGuid().ToString("N")[..8];
        var store = (long)(await Json(await Post(mine, "/api/stores", new { slug, name = "Billie Bizz Wreckers" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        Assert.True((bool)(await Json(await Post(mine, "/api/stores/subscribe", new { })))["live"]!);
        var payments = (await Json(await Get(mine, "/api/account/store")))["payments"]!.AsArray();
        Assert.Equal((true, 431.2), ((bool)payments[0]!["account"]!, (double)payments[0]!["amount"]!));
        Assert.Equal("account", (string?)(await Json(await Get(mine, "/api/account/store")))["private"]!["billing"]);
        page = await Json(await Get(mine, "/api/account/invoicing"));
        Assert.Equal(3, page["unbilled"]!.AsArray().Count);

        // the month's invoice: its PDF (the business's own, and staff's), and each fee's tax invoice is it
        var invoice = await IssueAsync(biz);
        var pdf = await Get(mine, $"/api/account/invoicing/{invoice}");
        Assert.Equal(("application/pdf", $"Tyrebiter-INV-{invoice:D5}.pdf"), (pdf.Content.Headers.ContentType?.MediaType, pdf.Content.Headers.ContentDisposition?.FileName));
        Assert.StartsWith("%PDF-", Encoding.ASCII.GetString((await pdf.Content.ReadAsByteArrayAsync())[..5]), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(other, $"/api/account/invoicing/{invoice}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Get(staff, $"/api/account/invoicing/{invoice}")).StatusCode);
        var feePdf = await Get(mine, $"/api/listing-fee/{feeId}");
        Assert.Equal(("application/pdf", $"Tyrebiter-INV-{invoice:D5}.pdf"), (feePdf.Content.Headers.ContentType?.MediaType, feePdf.Content.Headers.ContentDisposition?.FileName));
        fee = (await Json(await Get(mine, "/api/seller/listings")))["listings"]!.AsArray().OfType<JsonObject>().First((l) => (long)l["id"]! == lot)["fees"]![0]!;
        Assert.Equal($"INV-{invoice:D5}", (string?)fee["invoice"]);
        page = await Json(await Get(mine, "/api/account/invoicing"));
        var total = (double)page["invoices"]![0]!["total"]!;
        Assert.Equal(("open", 0, total), ((string?)page["invoices"]![0]!["status"], page["unbilled"]!.AsArray().Count, (double)page["numbers"]!["owing"]!));

        // Pay now (test mode: paid straight away), and nothing more to pay
        var payNow = await Json(await Post(mine, "/api/account/invoicing", new { op = "pay" }));
        Assert.Equal((true, "paid", 0d), ((bool)payNow["paid"]!, (string?)payNow["page"]!["invoices"]![0]!["status"], (double)payNow["page"]!["numbers"]!["owing"]!));
        Assert.Equal(Billing.Page("nothing"), (string?)(await Json(await Post(mine, "/api/account/invoicing", new { op = "pay" })))["error"]);

        // staff record money that came another way, and turn it off
        Assert.Equal(Words("reason_needed"), (string?)(await Json(await Post(staff, "/api/admin/billing-payment", new { id, amount = 10, note = "x" })))["error"]);
        Assert.Equal(HttpStatusCode.OK, (await Post(staff, "/api/admin/billing-payment", new { id, amount = 10, note = "Cheque 001234" })).StatusCode);
        var closed = await Json(await Post(mine, "/api/account/invoicing", new { op = "close" }));
        Assert.Equal((Billing.Said("closed"), "closed"), ((string?)closed["said"], (string?)closed["page"]!["account"]!["status"]));
        Assert.Equal(Words("billing_off"), (string?)(await Json(await Post(mine, "/api/listing-fee", new { lotId = await DraftAsync(biz), plan = new { package = "standard" }, method = "account" })))["error"]);
    }

    [Fact]
    public async Task StripeSavesTheWayToPayAndTakesWhatsOwingOnTheDueDay()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret).ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (biz, email) = await MemberAsync("billing.stripe");
        using var mine = Client(withStripe, biz, email);

        // a bank account saved on Stripe's own page, under the business's own customer, with its Direct Debit Request
        var start = await Json(await Post(mine, "/api/account/invoicing", new { op = "method", pay = "direct_debit" }));
        Assert.StartsWith("https://checkout.stripe.example/c/setup/", (string?)start["url"], StringComparison.Ordinal);
        var setup = stripe.SetupPages.Single();
        Assert.Equal(("direct_debit", $"cus_test_{biz:N}", "billing_setup", biz.ToString()), (setup.Kind, setup.CustomerId, setup.Metadata["kind"], setup.Metadata["user_id"]));
        Assert.Contains("/account/invoicing?setup={CHECKOUT_SESSION_ID}", setup.SuccessUrl, StringComparison.Ordinal);
        stripe.Setups["cs_test_setup_x"] = new(true, setup.Metadata, setup.CustomerId, "pm_becs_1", "direct_debit", null, "3456", "mandate_1", "https://stripe.example/mandates/1");
        stripe.Setups["cs_test_setup_other"] = new(true, new Dictionary<string, string> { ["kind"] = "billing_setup", ["user_id"] = Guid.NewGuid().ToString() }, "cus_x", "pm_x", "card", "visa", "4242", null, null);
        Assert.False((bool)(await Json(await Post(mine, "/api/account/invoicing", new { op = "method-done", session = "cs_test_setup_other" })))["saved"]!);
        var done = await Json(await Post(mine, "/api/account/invoicing", new { op = "method-done", session = "cs_test_setup_x" }));
        Assert.Equal((true, "3456", "https://stripe.example/mandates/1"), ((bool)done["saved"]!, (string?)done["page"]!["account"]!["last4"], (string?)done["page"]!["account"]!["mandate_url"]));
        Assert.Equal("pm_becs_1|mandate_1|" + $"cus_test_{biz:N}", (string?)await api.Database.RunAsync(
            "select concat_ws('|', stripe_method, stripe_mandate, stripe_customer) from billing_accounts where user_id = $1", biz));

        // on (as staff would have it), a listing on it, invoiced
        await api.Database.RunAsync("update billing_accounts set status = 'open', credit_limit = 2000, opened_at = now() where user_id = $1", biz);
        var lot = await DraftAsync(biz);
        Assert.True((bool)(await Json(await Post(mine, "/api/listing-fee", new { lotId = lot, plan = new { package = "standard" }, method = "account" })))["paid"]!);
        var invoice = await IssueAsync(biz);
        var total = (decimal)(await api.Database.RunAsync("select total from billing_invoices where id = $1", invoice))!;

        // the due day, from 9 am Brisbane: taken by direct debit on the Direct Debit Request, once; on its way until Stripe says
        var due = (DateTime)(await api.Database.RunAsync("select due_on::timestamp from billing_invoices where id = $1", invoice))!;
        var dueDay = new DateTimeOffset(due.Year, due.Month, due.Day, 10, 0, 0, TimeSpan.FromHours(10));
        var invoicing = withStripe.Services.GetRequiredService<Invoicing>();
        await invoicing.RunAsync(dueDay.AddHours(-2), askStripe: false);
        Assert.Empty(stripe.Charges);
        var ran = await invoicing.RunAsync(dueDay, askStripe: false);
        Assert.Equal(1, (long)ran["debits"]!);
        var charge = stripe.Charges.Single();
        Assert.Equal(((long)(total * 100), "direct_debit", "pm_becs_1", "mandate_1", "billing"), (charge.AmountCents, charge.Kind, charge.PaymentMethodId, charge.MandateId, charge.Metadata["kind"]));
        Assert.StartsWith("billing-debit-", charge.IdempotencyKey, StringComparison.Ordinal);
        await invoicing.RunAsync(dueDay.AddMinutes(5), askStripe: false);
        Assert.Single(stripe.Charges);
        Assert.Equal("processing", (string?)await api.Database.RunAsync("select status from billing_payments where account_id = (select id from billing_accounts where user_id = $1)", biz));

        // Stripe's word: it went through
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(withStripe, "payment_intent.succeeded", new JsonObject
        {
            ["id"] = "pi_test_debit_1", ["object"] = "payment_intent", ["amount_received"] = (long)(total * 100),
            ["metadata"] = new JsonObject { ["kind"] = "billing", ["payment_id"] = charge.Metadata["payment_id"], ["user_id"] = biz.ToString() },
        }));
        Assert.Equal("paid", (string?)await api.Database.RunAsync("select status from billing_payments where stripe_payment_intent = 'pi_test_debit_1'"));

        // next month, one that didn't go through: the business is told
        var lot2 = await DraftAsync(biz);
        await Post(mine, "/api/listing-fee", new { lotId = lot2, plan = new { package = "standard" }, method = "account" });
        await api.Database.RunAsync("update billing_charges set charged_at = charged_at + interval '1 month' where lot_id = $1", lot2);
        await api.Database.RunAsync("select billing_issue((date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '2 months' + interval '1 hour') at time zone 'Australia/Brisbane')");
        await invoicing.RunAsync(dueDay.AddMonths(1), askStripe: false);
        var second = stripe.Charges[^1];
        Assert.Equal(HttpStatusCode.OK, await WebhookAsync(withStripe, "payment_intent.payment_failed", new JsonObject
        {
            ["id"] = "pi_test_debit_2", ["object"] = "payment_intent", ["last_payment_error"] = new JsonObject { ["message"] = "Insufficient funds" },
            ["metadata"] = new JsonObject { ["kind"] = "billing", ["payment_id"] = second.Metadata["payment_id"], ["user_id"] = biz.ToString() },
        }));
        Assert.Equal("failed|Insufficient funds", (string?)await api.Database.RunAsync("select concat_ws('|', status, failure) from billing_payments where id = $1::bigint",
            long.Parse(second.Metadata["payment_id"], CultureInfo.InvariantCulture)));

        // Pay now, on Stripe's own page by card, recorded when they're back
        var pay = await Json(await Post(mine, "/api/account/invoicing", new { op = "pay" }));
        Assert.StartsWith("https://checkout.stripe.example/", (string?)pay["url"], StringComparison.Ordinal);
        var paymentPage = stripe.PaymentPages[^1];
        Assert.Equal(("billing", biz.ToString()), (paymentPage.Metadata["kind"], paymentPage.Metadata["user_id"]));
        stripe.Known["cs_test_paynow"] = new PaymentFacts(true, paymentPage.Metadata, "pi_paynow", paymentPage.AmountCents);
        var back = await Json(await Post(mine, "/api/account/invoicing", new { op = "paid", session = "cs_test_paynow" }));
        Assert.Equal((true, 0d), ((bool)back["paid"]!, (double)back["page"]!["numbers"]!["owing"]!));
        // and a second word from Stripe about the same payment changes nothing
        await WebhookAsync(withStripe, "payment_intent.succeeded", new JsonObject
        {
            ["id"] = "pi_paynow", ["object"] = "payment_intent", ["amount_received"] = paymentPage.AmountCents,
            ["metadata"] = new JsonObject { ["kind"] = "billing", ["user_id"] = biz.ToString() },
        });
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from billing_payments where stripe_payment_intent = 'pi_paynow'"))!);
    }

    [Fact]
    public async Task ApprovingMovesAStorePaidByCardOntoTheAccount()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (admin, adminEmail) = await MemberAsync("billing.mover", business: false, admin: true);
        var (biz, email) = await MemberAsync("billing.store");
        using var staff = Client(withStripe, admin, adminEmail, staff: true);
        using var mine = Client(withStripe, biz, email);
        var slug = "move-" + Guid.NewGuid().ToString("N")[..8];
        var store = (long)(await Json(await Post(mine, "/api/stores", new { slug, name = "Move Motors" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        var sub = $"sub_move_{store}";
        stripe.Subscriptions[sub] = new JsonObject { ["id"] = sub, ["cancel_at_period_end"] = true };
        await api.Database.RunAsync("select record_store_payment($1, 431.2, $2, now(), now() + interval '30 days', 'cus_move', $3)", store, $"in_move_{store}", sub);
        await api.Database.RunAsync("select billing_method_saved($1, 'card', 'cus_move', 'pm_card_move', null, null, 'visa', '4242')", biz);
        await api.Database.RunAsync("update billing_accounts set status = 'asked', asked_at = now() where user_id = $1", biz);
        var id = (long)(await api.Database.RunAsync("select id from billing_accounts where user_id = $1", biz))!;

        // approved: Stripe's subscription stops at the end of its month, and the store renews on the account from then
        var approved = await Json(await Post(staff, "/api/admin/billing", new { id, @do = "approve", limit = 5000 }));
        Assert.Equal((store, true), ((long)approved["account"]!["move_store"]!, (bool)approved["account"]!["store_moved"]!));
        Assert.Equal([sub], stripe.Cancelled);
        Assert.Equal($"account|account:{store}", (string?)await api.Database.RunAsync("select concat_ws('|', billing, stripe_subscription) from store_private where store_id = $1", store));

        // staff try the card again once the business has said to (nothing due yet: said so)
        Assert.Equal(Words("billing_nothing"), (string?)(await Json(await Post(staff, "/api/admin/billing-retry", new { id })))["error"]);
        await api.Database.RunAsync("update stores set paid_until = now() + interval '1 day' where id = $1", store);
        await api.Database.RunAsync("select billing_sweep(now())");
        Assert.Equal("store", (string?)await api.Database.RunAsync("select kind from billing_charges where store_id = $1 order by id desc limit 1", store));
        var invoice = await IssueAsync(biz);
        await api.Database.RunAsync("update billing_invoices set due_on = (now() at time zone 'Australia/Brisbane')::date where id = $1", invoice);
        stripe.NextCharge = new ChargeOutcome("paid", "pi_card_retry", null);
        Assert.Equal("paid", (string?)(await Json(await Post(staff, "/api/admin/billing-retry", new { id })))["debit"]);
        Assert.Equal(("card", "pm_card_move"), (stripe.Charges[^1].Kind, stripe.Charges[^1].PaymentMethodId));
        Assert.Equal("paid", (string?)await api.Database.RunAsync("select status from billing_payments where stripe_payment_intent = 'pi_card_retry'"));

        // staff hold it, and the account's buttons say so
        Assert.Equal(Words("reason_needed"), (string?)(await Json(await Post(staff, "/api/admin/billing", new { id, @do = "hold" })))["error"]);
        Assert.Equal("staff", (string?)(await Json(await Post(staff, "/api/admin/billing", new { id, @do = "hold", why = "Checking a payment" })))["account"]!["hold"]);
        var lot = await DraftAsync(biz);
        Assert.Equal(Words("billing_hold"), (string?)(await Json(await Post(mine, "/api/listing-fee", new { lotId = lot, plan = new { package = "standard" }, method = "account" })))["error"]);
        var log = (string?)await api.Database.RunAsync("select count(*)::text from admin_audit where target like 'id:' || $1 || '%'", id.ToString(CultureInfo.InvariantCulture));
        Assert.NotEqual("0", log);
    }
}
