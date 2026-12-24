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
/// Autobiller, the Trade Me way (migration 133), through the API: turned on with a saved card once the bank has checked it
/// for later charges (at once, or after the bank's own page, finished by the member's return or Stripe's message, once),
/// never while something's owed; fees taking the balance below zero by up to $500 while it's on (the plan picker says so,
/// and a fee past it is refused); Wednesday's email of exactly what Thursday's charge will be, from 9 am Brisbane; Thursday's
/// charge off session with its own key, paid onto the balance as a top-up (Stripe's message after it changes nothing); a
/// charge that doesn't go through turning it off (in Stripe's words, the member told what they owe); paying exactly what's
/// owed below the usual minimum; changing its card; the bank saying no; our team turning it off saying why; removing its
/// card; and test mode without Stripe.
/// </summary>
[Collection("api")]
public sealed class AutobillerApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_autobiller_test";
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> PersonAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Abe', last_name = 'Biller', mobile = $2, mobile_verified = true,
              authenticated_at = now(), stripe_customer_id = $3, terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0491571{Interlocked.Increment(ref mobiles) % 10 + 330:D3}", $"cus_member_{id:N}");
        if (admin)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            await api.Database.RunAsync("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{id}:%");
        }
        return (id, email);
    }

    private async Task<long> CardAsync(Guid user, string pm, string brand, string last4) =>
        (long)JsonNode.Parse((await api.Database.RunAsync("select saved_card_add($1, $2, $3, $4, $5, 12, $6, 'credit', 'AU')::text",
            user, pm, $"fp{pm.Replace("_", "", StringComparison.Ordinal)}XYZ", brand, last4, DateTime.UtcNow.Year + 3))!.ToString()!)!["card"]!["id"]!;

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

    /// <summary>A Wednesday at a Brisbane time, at least `weeks` weeks away (Brisbane has no daylight saving: always UTC+10).</summary>
    private static DateTimeOffset Wednesday(int weeks, int hour, int minute)
    {
        var today = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Brisbane).Date;
        var wed = today.AddDays(((int)DayOfWeek.Wednesday - (int)today.DayOfWeek + 7) % 7 + 7 * weeks);
        return new DateTimeOffset(wed.AddHours(hour).AddMinutes(minute), TimeSpan.FromHours(10));
    }

    private async Task<string?> NoticeAsync(Guid user, string title) =>
        await Row("select body from notifications where user_id = $1 and title = $2 order by created_at desc limit 1", user, title);

    private async Task<long> DraftAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, seller_id, buy_now_price, registration, year)
            values ($1, 'draft', $2, 'cars', 'ute', 'Toyota', 'HiLux', 'NSW', 'Penrith', '2750', 15000, now() + interval '30 days', 'auction', $3, 25000, 'unregistered', 2019)
            """, id, title, seller);
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price, seller_address) values ($1, null, 'Sample address, Penrith NSW 2750')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Abe Biller', '{}', '{}')", id, seller);
        return id;
    }

    private async Task<decimal> BalanceAsync(Guid user) => (decimal)(await api.Database.RunAsync("select balance_of($1)", user))!;

    [Fact]
    public async Task AutobillerChargesTheWeeksFeesToASavedCardTheWayTradeMesDoes()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret)
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var autobiller = host.Services.GetRequiredService<Autobiller>();
        var (abe, abeEmail) = await PersonAsync("autobiller.abe");
        var (kit, kitEmail) = await PersonAsync("autobiller.kit");
        var (desk, deskEmail) = await PersonAsync("autobiller.desk", admin: true);
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2) on conflict do nothing", abe, $"abe_{abe.ToString("N")[..6]}");
        var visa = await CardAsync(abe, "pm_auto_visa", "visa", "4242");
        var master = await CardAsync(abe, "pm_auto_master", "mastercard", "5555");
        using var me = Client(host, abe, abeEmail);
        using var other = Client(host, kit, kitEmail);
        var version = await Row("select value->>'buyer_version' from settings where key = 'terms'");
        try
        {
            // signed out: nothing
            Assert.Equal(HttpStatusCode.Unauthorized, (await host.CreateClient().GetAsync(new Uri("/api/autobiller", UriKind.Relative))).StatusCode);

            // off to start with: their cards to choose, the terms' version, and it can be turned on here
            var page = await Json(await me.GetAsync(new Uri("/api/autobiller", UriKind.Relative)));
            Assert.False((bool)page["on"]!);
            Assert.True((bool)page["ready"]!);
            Assert.True((bool)page["authenticated"]!);
            Assert.Equal(version, (string?)page["version"]);
            Assert.Equal(2, ((JsonArray)page["cards"]!).Count);
            Assert.DoesNotContain("pm_auto", page.ToJsonString(), StringComparison.Ordinal);

            // the terms ticked, the terms they read, a card of their own
            var r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, version });
            Assert.Equal("Tick to agree to Autobiller's terms first.", (string?)(await Json(r))["error"]);
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version = "2026-01-01" });
            Assert.Contains("terms have changed since you opened this page", (string?)(await Json(r))["error"], StringComparison.Ordinal);
            r = await other.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version });
            Assert.Contains("couldn't find that card", (string?)(await Json(r))["error"], StringComparison.Ordinal);
            Assert.Empty(stripe.CardChecks);

            // turned on: the bank checks the card for later charges, off session, under their own customer
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version });
            Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
            var on = (JsonObject)(await Json(r))["autobiller"]!;
            Assert.True((bool)on["on"]!);
            Assert.Equal("Visa ending 4242", (string?)on["card"]!["name"]);
            var check = Assert.Single(stripe.CardChecks);
            Assert.Equal($"cus_member_{abe:N}", check.CustomerId);
            Assert.Equal("pm_auto_visa", check.PaymentMethodId);
            Assert.Equal("autobiller", check.Metadata["kind"]);
            Assert.Equal(abe.ToString(), check.Metadata["user_id"]);
            Assert.EndsWith("/account/autobiller", check.ReturnUrl, StringComparison.Ordinal);
            Assert.Contains("by up to $500 between charges", await NoticeAsync(abe, "Autobiller is on"), StringComparison.Ordinal);
            // the balance says so, everywhere
            Assert.True((bool)(await Json(await me.GetAsync(new Uri("/api/balance", UriKind.Relative))))["autobiller"]!["on"]!);

            // a fee can take the balance below zero, by up to $500: the plan picker says so, and the listing goes live
            var lot = await DraftAsync(abe, "2019 Toyota HiLux SR5");
            var picker = await Json(await me.GetAsync(new Uri($"/api/listing-fee?lotId={lot}", UriKind.Relative)));
            Assert.True((bool)picker["autobiller"]!["on"]!);
            Assert.Equal(500m, (decimal)picker["autobiller"]!["room"]!);
            r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot, method = "balance", plan = new { package = "basic" }, options = new { run_days = 7, end_hour = 19 } });
            var paid = await Json(r);
            Assert.True((bool)paid["paid"]!, paid.ToJsonString());
            Assert.True((bool)paid["live"]!, paid.ToJsonString());
            Assert.Equal(-49m, await BalanceAsync(abe));
            // never past it
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', -446, 'Test: owing')", abe);
            var lot2 = await DraftAsync(abe, "2018 Toyota HiLux Workmate");
            r = await me.PostAsJsonAsync("/api/listing-fee", new { lotId = lot2, method = "balance", plan = new { package = "basic" }, options = new { run_days = 7, end_hour = 19 } });
            Assert.Equal("This needs $49. Autobiller lets your fees take your balance below zero by up to $500 between its Thursday charges, and this would take you past that. Pay it by card, or top up first.",
                (string?)(await Json(r))["error"]);
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', 446, 'Test: owing back')", abe);

            // Wednesday from 9 am Brisbane: told exactly what Thursday's charge will be, once
            Assert.Equal(0, (int)(await autobiller.RunAsync(Wednesday(1, 9, 30).AddDays(-1)))["told"]!);
            Assert.Equal(0, (int)(await autobiller.RunAsync(Wednesday(1, 8, 30)))["told"]!);
            Assert.Equal(1, (int)(await autobiller.RunAsync(Wednesday(1, 9, 30)))["told"]!);
            Assert.Equal(0, (int)(await autobiller.RunAsync(Wednesday(1, 9, 35)))["told"]!);
            var told = await NoticeAsync(abe, "Autobiller charges $50.23 tomorrow");
            Assert.StartsWith("Tomorrow, Thursday", told, StringComparison.Ordinal);
            Assert.Contains("your Visa ending 4242 $50.23: the $49.00 you owe in Tyrebiter fees, and the $1.23 top-up fee (GST included).", told, StringComparison.Ordinal);
            var charge = (JsonObject)(await Json(await me.GetAsync(new Uri("/api/autobiller", UriKind.Relative))))["charge"]!;
            Assert.Equal("told", (string?)charge["status"]);
            Assert.Equal(49m, (decimal)charge["owed"]!);
            Assert.Empty(stripe.Charges);

            // Thursday from 9 am: charged off session, the same key every try, onto the balance as a top-up
            await autobiller.RunAsync(Wednesday(1, 8, 55).AddDays(1));
            Assert.Empty(stripe.Charges);
            var ran = await autobiller.RunAsync(Wednesday(1, 9, 5).AddDays(1));
            Assert.Equal(1L, (long)ran["charged"]!);
            var taken = Assert.Single(stripe.Charges);
            var chargeId = (long)(await api.Database.RunAsync("select id from autobiller_charges where user_id = $1", abe))!;
            Assert.Equal($"autobiller-{chargeId}", taken.IdempotencyKey);
            Assert.Equal(5023, taken.AmountCents);
            Assert.Equal("card", taken.Kind);
            Assert.Equal("pm_auto_visa", taken.PaymentMethodId);
            Assert.Equal("topup", taken.Metadata["kind"]);
            Assert.Equal(chargeId.ToString(System.Globalization.CultureInfo.InvariantCulture), taken.Metadata["autobiller"]);
            Assert.Equal(0m, await BalanceAsync(abe));
            Assert.Equal("paid", await Row("select status from autobiller_charges where id = $1", chargeId));
            Assert.Equal("autobiller", await Row("select t.source from balance_topups t join autobiller_charges x on x.topup_id = t.id where x.id = $1", chargeId));
            Assert.Contains("We charged your Visa ending 4242 $50.23: $49.00 for the Tyrebiter fees you owed", await NoticeAsync(abe, "Autobiller paid your fees"), StringComparison.Ordinal);
            Assert.Equal(0L, (long)(await autobiller.RunAsync(Wednesday(1, 9, 10).AddDays(1)))["mark"]!["overdue"]!);
            // Stripe's message about the same payment changes nothing
            var topup = (long)(await api.Database.RunAsync("select topup_id from autobiller_charges where id = $1", chargeId))!;
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", new JsonObject
            {
                ["id"] = "pi_test_debit_1", ["amount_received"] = 5023,
                ["metadata"] = new JsonObject { ["kind"] = "topup", ["topup_id"] = topup.ToString(System.Globalization.CultureInfo.InvariantCulture), ["autobiller"] = chargeId.ToString(System.Globalization.CultureInfo.InvariantCulture) },
            }));
            Assert.Equal(0m, await BalanceAsync(abe));

            // the next week: a charge Stripe is still processing, then Stripe says it didn't go through
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', -7.5, 'Test: a promotion')", abe);
            await autobiller.RunAsync(Wednesday(2, 9, 30));
            stripe.NextCharge = new ChargeOutcome("processing", "pi_auto_slow", null);
            await autobiller.RunAsync(Wednesday(2, 9, 5).AddDays(1));
            var slow = (long)(await api.Database.RunAsync("select id from autobiller_charges where user_id = $1 and status = 'charging'", abe))!;
            stripe.NextCharge = null;
            var slowTopup = (long)(await api.Database.RunAsync("select topup_id from autobiller_charges where id = $1", slow))!;
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", new JsonObject
            {
                ["id"] = "pi_auto_slow",
                ["metadata"] = new JsonObject { ["kind"] = "topup", ["topup_id"] = slowTopup.ToString(System.Globalization.CultureInfo.InvariantCulture), ["autobiller"] = slow.ToString(System.Globalization.CultureInfo.InvariantCulture) },
                ["last_payment_error"] = new JsonObject { ["message"] = "Your card was declined." },
            }));
            Assert.Equal("failed", await Row("select status from autobiller_charges where id = $1", slow));
            Assert.Equal("We couldn't charge your Visa ending 4242 $8.50 for your Tyrebiter fees (Your card was declined), so Autobiller is off now. You owe $7.50: top up your balance to clear it before you list again. You can turn Autobiller back on once nothing's owed.",
                await NoticeAsync(abe, "Your Autobiller charge didn't go through"));
            page = await Json(await me.GetAsync(new Uri("/api/autobiller", UriKind.Relative)));
            Assert.False((bool)page["on"]!);
            Assert.Equal("failed", (string?)page["off"]!["why"]);
            Assert.Equal(7.5m, (decimal)page["owe"]!);

            // not back on until what's owed is paid, which can be exactly that, below the usual $10
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version });
            Assert.Equal("You owe $7.50 in fees. Pay it first, then turn Autobiller on.", (string?)(await Json(r))["error"]);
            Assert.Single(stripe.CardChecks);
            r = await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 7.5, method = "card", card = visa });
            Assert.True((bool)(await Json(r))["paid"]!, await r.Content.ReadAsStringAsync());
            Assert.Equal(0m, await BalanceAsync(abe));

            // back on with the other card, after the bank's own page: the member's return finishes it, once
            stripe.NextCardCheck = new CardCheckResult("action", "seti_auto_master", null, null);
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = master, agree = true, version });
            Assert.Equal("https://hooks.stripe.com/3d_secure/seti_auto_master", (string?)(await Json(r))["redirect"]);
            stripe.NextCardCheck = null;
            Assert.False((bool)(await Json(await me.GetAsync(new Uri("/api/autobiller", UriKind.Relative))))["on"]!);
            stripe.SavedCards["seti_auto_master"] = stripe.SavedCards["seti_auto_master"] with { Done = true };
            r = await other.PostAsJsonAsync("/api/autobiller", new { op = "checked", setupIntent = "seti_auto_master" });
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "checked", setupIntent = "seti_auto_master" });
            on = (JsonObject)(await Json(r))["autobiller"]!;
            Assert.True((bool)on["on"]!);
            Assert.Equal("Mastercard ending 5555", (string?)on["card"]!["name"]);
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "setup_intent.succeeded",
                new JsonObject { ["id"] = "seti_auto_master", ["metadata"] = new JsonObject { ["kind"] = "autobiller", ["user_id"] = abe.ToString() } }));
            Assert.Equal("on", await Row("select status from autobiller where user_id = $1", abe));

            // changing its card; the bank saying no to another leaves it as it was
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version });
            Assert.Equal("Visa ending 4242", (string?)(await Json(r))["autobiller"]!["card"]!["name"]);
            Assert.StartsWith("From now on, Autobiller charges your Visa ending 4242", await NoticeAsync(abe, "Autobiller now charges your Visa ending 4242"), StringComparison.Ordinal);
            stripe.NextCardCheck = new CardCheckResult("failed", "seti_auto_no", null, "Your card does not support this type of purchase.");
            r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = master, agree = true, version });
            Assert.Equal(HttpStatusCode.PaymentRequired, r.StatusCode);
            Assert.Equal("Your bank didn't approve this card for Autobiller (Your card does not support this type of purchase). Choose another card, or try again.", (string?)(await Json(r))["error"]);
            stripe.NextCardCheck = null;
            page = await Json(await me.GetAsync(new Uri("/api/autobiller", UriKind.Relative)));
            Assert.True((bool)page["on"]!);
            Assert.Equal("Visa ending 4242", (string?)page["card"]!["name"]);

            // our team turns it off, saying why: the member is told
            using (var staff = Client(host, desk, deskEmail, "aal2"))
            {
                var member = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{abe}", UriKind.Relative)));
                Assert.True((bool)member["autobiller"]!["on"]!);
                Assert.Equal(2, ((JsonArray)member["autobiller"]!["charges"]!).Count);
                Assert.DoesNotContain("pm_auto", member["autobiller"]!.ToJsonString(), StringComparison.Ordinal);
                r = await staff.PostAsJsonAsync("/api/admin/autobiller-off", new { userId = abe, why = "no" });
                Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
                r = await staff.PostAsJsonAsync("/api/admin/autobiller-off", new { userId = abe, why = "Asked us to by phone" });
                Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
                Assert.Equal("Autobiller is off on their account. They've been told why.", (string?)(await Json(r))["note"]);
                member = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{abe}", UriKind.Relative)));
                Assert.Equal("staff", (string?)member["autobiller"]!["off"]!["why"]);
                Assert.Equal("Abe Biller", (string?)member["autobiller"]!["off_by"]);
            }
            Assert.Equal("Our team turned Autobiller off on your account: Asked us to by phone. We won't charge your card for your fees.",
                await NoticeAsync(abe, "Autobiller is off"));

            // the member turns it off, and removing its card turns it off too
            Assert.True((bool)(await Json(await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version })))["ok"]!);
            Assert.False((bool)(await Json(await me.PostAsJsonAsync("/api/autobiller", new { op = "off" })))["autobiller"]!["on"]!);
            Assert.Contains("already off", (string?)(await Json(await me.PostAsJsonAsync("/api/autobiller", new { op = "off" })))["error"], StringComparison.Ordinal);
            Assert.True((bool)(await Json(await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card = visa, agree = true, version })))["ok"]!);
            Assert.Equal(HttpStatusCode.OK, (await me.PostAsJsonAsync("/api/cards", new { op = "remove", id = visa })).StatusCode);
            Assert.Equal("card", await Row("select off_why from autobiller where user_id = $1", abe));
            Assert.NotNull(await NoticeAsync(abe, "Autobiller is off: its card isn't saved any more"));
        }
        finally
        {
            // Site health's mark was written for a day ahead: other tests' checks shouldn't read it
            await api.Database.RunAsync("delete from health_marks where key = 'autobiller'");
        }
    }

    [Fact]
    public async Task InTestModeWithoutStripeTheCardCheckPassesAndTheChargeIsPaidAtOnce()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var autobiller = testMode.Services.GetRequiredService<Autobiller>();
        var (zed, zedEmail) = await PersonAsync("autobiller.zed");
        using var me = Client(testMode, zed, zedEmail);
        var version = await Row("select value->>'buyer_version' from settings where key = 'terms'");
        try
        {
            var added = await Json(await me.PostAsJsonAsync("/api/cards", new { op = "add" }));
            var card = (long)added["card"]!["id"]!;
            var r = await me.PostAsJsonAsync("/api/autobiller", new { op = "on", card, agree = true, version });
            Assert.True((bool)(await Json(r))["autobiller"]!["on"]!, await r.Content.ReadAsStringAsync());
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', -20, 'Test: fees')", zed);
            await autobiller.RunAsync(Wednesday(5, 9, 30));
            await autobiller.RunAsync(Wednesday(5, 9, 5).AddDays(1));
            Assert.Equal(0m, await BalanceAsync(zed));
            Assert.StartsWith("test_autobiller_charge_", await Row("select intent from autobiller_charges where user_id = $1", zed), StringComparison.Ordinal);
            Assert.False((bool)(await Json(await me.PostAsJsonAsync("/api/autobiller", new { op = "off" })))["autobiller"]!["on"]!);

            // without Stripe or test mode it can't be turned on
            var (ivy, ivyEmail) = await PersonAsync("autobiller.ivy");
            var ivyCard = await CardAsync(ivy, "pm_auto_ivy", "visa", "1111");
            using var off = Client(api, ivy, ivyEmail);
            Assert.False((bool)(await Json(await off.GetAsync(new Uri("/api/autobiller", UriKind.Relative))))["ready"]!);
            r = await off.PostAsJsonAsync("/api/autobiller", new { op = "on", card = ivyCard, agree = true, version });
            Assert.Equal("Autobiller isn't set up yet.", (string?)(await Json(r))["error"]);
            Assert.Equal("off", await Row("select coalesce((select status from autobiller where user_id = $1), 'off')", ivy));
        }
        finally
        {
            await api.Database.RunAsync("delete from health_marks where key = 'autobiller'");
        }
    }
}
