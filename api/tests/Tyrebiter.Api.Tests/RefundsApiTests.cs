using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Refunds, the reference site's way (migration 142), through the API: a sale that falls through (the seller tells us, the buyer
/// sees it on their purchase and agrees or says it's going ahead, our team decides only then, the seller can withdraw it,
/// and the clock cancels one the buyer doesn't answer), and one refund flow for every fee of ours (checked first, back to
/// the card through Stripe: made, on its way, refused, or asked again by the clock when Stripe didn't answer; onto the
/// balance instead; the member's refunds and their adjustment note; staff's pages; finance only; no card refunds without
/// Stripe).
/// </summary>
[Collection("api")]
public sealed class RefundsApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> PersonAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Refund', mobile = $2, mobile_verified = true, authenticated_at = now(),
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 420000:D6}", char.ToUpperInvariant(who[0]) + who[1..who.IndexOf('.')]);
        if (roles.Length > 0)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            if (roles[0] != "owner") await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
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

    private static string Js(JsonNode? n) => n is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String ? (string)v! : n?.ToJsonString() ?? "";

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<JsonObject> Get(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(new Uri(path, UriKind.Relative))) as JsonObject ?? [];

    /// <summary>A sold auction of the seller's, and its sale to the buyer (unpaid, due in two days), as the marketplace makes it.</summary>
    private async Task<(long Lot, string Invoice)> SoldAsync(Guid seller, Guid buyer, string title, string category = "cars", double price = 900)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, method, start_price, starts_at, ends_at, seller_id, run_days, end_hour,
              fees, registration, collect_from, package)
            values ('sold', $2, $3, 'QLD', 'Rocklea', '4106', 'auction', 100, now() - interval '8 days', now() - interval '1 day', $1, 7, 19,
              '{"pay_mode": "direct"}', 'unregistered', 'seller', 'basic')
            returning id
            """, seller, title, category))!;
        var invoice = (string)(await api.Database.RunAsync("select create_invoice($1, $2, $3::numeric, 'auction', 1)::text", lot, buyer, price))!;
        // the clock's next step for a sale paid to the seller: waiting for the buyer's payment, due in two days
        await api.Database.RunAsync("update invoices set status = 'deposit_paid', due_at = now() + interval '2 days' where id = $1::uuid", invoice);
        return (lot, invoice);
    }

    [Fact]
    public async Task ASaleThatFallsThroughIsCancelledOnceItsAgreedOrUnanswered()
    {
        var (seller, sellerEmail) = await PersonAsync("rhys.fell");
        var (buyer, buyerEmail) = await PersonAsync("bea.fell");
        var (desk, deskEmail) = await PersonAsync("dot.fell", "support");
        using var rhys = Client(api, seller, sellerEmail);
        using var bea = Client(api, buyer, buyerEmail);
        using var staff = Client(api, desk, deskEmail, "aal2");
        var (lot, invoice) = await SoldAsync(seller, buyer, "Test fell-through ute");

        // the seller's sale says what they can tell us now, and from when ("no answer" waits two business days)
        JsonObject Sale(JsonObject listings) => listings["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["sale"]!.AsObject();
        var sale = Sale(await Get(rhys, "/api/seller/listings"));
        var options = sale["fall_through"]!.AsObject();
        Assert.False((bool)options["paid"]!);
        Assert.Equal(["no_contact", "no_pay", "pulled_out", "agreed", "other"], options["reasons"]!.AsArray().Select((r) => (string)r!["reason"]!).ToArray());
        Assert.NotNull(options["reasons"]![0]!["from"]);
        var r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "report", invoiceId = invoice, reason = "no_contact", note = "" });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.StartsWith("Give your buyer two business days to answer you, until ", (string?)(await Json(r))["error"], StringComparison.Ordinal);

        // they both agreed: the buyer's asked to confirm
        r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "report", invoiceId = invoice, reason = "agreed", note = "We talked it over" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        var problemId = (long)(await Json(r))["id"]!;
        Assert.Equal("open", (string?)Sale(await Get(rhys, "/api/seller/listings"))["problem"]!["status"]);
        Assert.Null(Sale(await Get(rhys, "/api/seller/listings"))["fall_through"]);
        var purchase = await Get(bea, $"/api/purchases/{invoice}");
        var problem = purchase["problem"]!.AsObject();
        Assert.Equal(problemId, (long)problem["id"]!);
        Assert.Equal("agreed", (string?)problem["reason"]);
        Assert.Equal("We talked it over", (string?)problem["note"]);
        Assert.NotNull(problem["auto_at"]);

        // the buyer says it's going ahead: a few words, then our team
        r = await bea.PostAsJsonAsync("/api/purchase", new { action = "answer", problemId, agree = false, note = "no" });
        Assert.Equal("Tell us in a few words what's happening (if you've paid, when and how).", (string?)(await Json(r))["error"]);
        r = await rhys.PostAsJsonAsync("/api/purchase", new { action = "answer", problemId, agree = true });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        r = await bea.PostAsJsonAsync("/api/purchase", new { action = "answer", problemId, agree = false, note = "I still want it: I'm paying today." });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("going_ahead", (string?)(await Json(r))["problem"]!["answer"]);
        Assert.Null(Sale(await Get(rhys, "/api/seller/listings"))["problem"]!["answer_note"]);
        var queue = await Get(staff, "/api/admin/queue?kind=sale");
        Assert.True(queue["items"]!.AsArray().Any((i) => (string?)i!["kind"] == "sale" && Js(i!["id"]) == problemId.ToString(System.Globalization.CultureInfo.InvariantCulture)),
            queue.ToJsonString());
        var rows = (await Get(staff, "/api/admin/sales-problems"))["rows"]!.AsArray();
        var row = rows.Single((x) => (long)x!["id"]! == problemId)!;
        Assert.Equal("going_ahead", (string?)row["answer"]);
        Assert.Equal("I still want it: I'm paying today.", (string?)row["answer_note"]);

        // our team: the sale stands, both told
        r = await staff.PostAsJsonAsync("/api/admin/failed-sale", new { id = problemId, approve = false, note = "The buyer has paid since" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("rejected", (string?)(await Get(bea, $"/api/purchases/{invoice}"))["problem"]!["status"]);
        Assert.Equal("We've looked into it and the sale stands: The buyer has paid since", await Row(
            "select body from notifications where user_id = $1 and title like 'About the %' order by created_at desc limit 1", buyer));

        // telling us again, then withdrawing it: the sale stands
        r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "report", invoiceId = invoice, reason = "other", note = "Lost the keys" });
        var second = (long)(await Json(r))["id"]!;
        r = await bea.PostAsJsonAsync("/api/seller/sale", new { action = "withdraw", problemId = second });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "withdraw", problemId = second });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("withdrawn", (string?)(await Get(bea, $"/api/purchases/{invoice}"))["problem"]!["status"]);

        // a third time; the buyer agrees: cancelled at once, both still see it, and it's listed again free
        r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "report", invoiceId = invoice, reason = "agreed", note = "" });
        var third = (long)(await Json(r))["id"]!;
        r = await bea.PostAsJsonAsync("/api/purchase", new { action = "answer", problemId = third, agree = true });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        var contacts = (await Get(bea, $"/api/purchases/{invoice}"))["contacts"]!.AsObject();
        Assert.Equal("cancelled", (string?)contacts["status"]);
        Assert.Equal("seller", (string?)contacts["cancelled_by"]);
        Assert.Equal("agreed", (string?)contacts["cancel_reason"]);
        Assert.Equal("approved|agreed|t", await Row(
            "select status || '|' || how || '|' || (select listing_fee_ok(relist_lot_id))::text::char from sale_problems where id = $1", third));

        // the clock: one the buyer doesn't answer within 3 days is cancelled by itself
        var (_, unpaid) = await SoldAsync(seller, buyer, "Test fell-through trailer", "trailers");
        await api.Database.RunAsync("update invoices set due_at = now() - interval '1 hour' where id = $1::uuid", unpaid);
        r = await rhys.PostAsJsonAsync("/api/seller/sale", new { action = "report", invoiceId = unpaid, reason = "no_pay", note = "Nothing yet" });
        var fourth = (long)(await Json(r))["id"]!;
        var clock = api.Services.GetRequiredService<Clock>();
        var run = await clock.ProcessAsync(DateTimeOffset.UtcNow.AddDays(3).AddHours(1));
        Assert.True(run["fellThrough"] is not null && (long)run["fellThrough"]! >= 1, run.ToJsonString());
        Assert.Equal("approved|no_answer|cancelled|buyer_default", await Row(
            "select sp.status || '|' || sp.how || '|' || i.status || '|' || i.cancel_reason from sale_problems sp join invoices i on i.id = sp.invoice_id where sp.id = $1", fourth));
    }

    [Fact]
    public async Task OurTeamRefundsAFeeBackTheWayItWasPaid()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (seller, sellerEmail) = await PersonAsync("ruth.refund");
        var (other, otherEmail) = await PersonAsync("otto.refund");
        var (money, moneyEmail) = await PersonAsync("fin.refund", "finance");
        var (help, helpEmail) = await PersonAsync("sue.refund", "support");
        using var ruth = Client(host, seller, sellerEmail);
        using var otto = Client(host, other, otherEmail);
        using var finance = Client(host, money, moneyEmail, "aal2");
        using var support = Client(host, help, helpEmail, "aal2");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, method, start_price, ends_at, seller_id, fees, registration, collect_from)
            values ('draft', 'Test refund listing', 'cars', 'QLD', 'Rocklea', '4106', 'auction', 1000, now() + interval '7 days', $1, '{"pay_mode": "direct"}', 'unregistered', 'seller')
            returning id
            """, seller))!;
        var intent = $"pi_refund_api_{Guid.NewGuid():N}";
        var fee = (long)(await api.Database.RunAsync("select record_listing_fee($1, $2, 49, $3)", lot, seller, intent))!;

        // finance only (support sees the fees, but can't give them back)
        var r = await support.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 10, why = "The photos didn't load", dry = true });
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        var page = await Get(support, $"/api/admin/listings/{lot}");
        var taken = page["fee_refunds"]!["fees"]!.AsArray().Single()!;
        Assert.Equal(49, (double)taken["left"]!);
        Assert.Equal("card", (string?)taken["how"]);

        // checked first: what it would do, changing nothing
        r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 10, why = "The photos didn't load", dry = true });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        var check = (await Json(r))["check"]!.AsObject();
        Assert.Equal(10, (double)check["amount"]!);
        Assert.Equal(0.91, (double)check["gst"]!);
        Assert.Equal("card", (string?)check["to"]);
        Assert.Empty(stripe.FeeRefunds);
        r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 100, why = "The photos didn't load" });
        Assert.Equal("That's more than is left of it to refund ($49).", (string?)(await Json(r))["error"]);
        r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "nonsense", feeId = fee, why = "The photos didn't load" });
        Assert.Equal("Choose the fee to refund.", (string?)(await Json(r))["error"]);

        // made: Stripe gives back that much of the payment, with our refund's id, and it's done with its adjustment note
        r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 10, why = "The photos didn't load" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        var made = await Json(r);
        var first = made["refund"]!.AsObject();
        Assert.Equal("done", (string?)first["status"]);
        Assert.Equal($"AN-{(long)first["id"]!:D5}", (string?)first["note"]);
        Assert.Equal("Refunded $10.00 back to their card. They've been told.", (string?)made["note"]);
        var asked = Assert.Single(stripe.FeeRefunds);
        Assert.Equal((intent, 1000L, (long)first["id"]!, $"fee-refund-{(long)first["id"]!}"), (asked.IntentId, asked.AmountCents, asked.RefundId, asked.IdempotencyKey));
        Assert.Equal($"re_test_", (await Row("select stripe_refund from fee_refunds where id = $1", (long)first["id"]!))![..8]);

        // the member: their refunds, and the adjustment note (theirs only)
        var mine = (await Get(ruth, "/api/refunds"))["refunds"]!.AsArray();
        Assert.Equal((string?)first["note"], (string?)mine.Single((x) => (long)x!["id"]! == (long)first["id"]!)!["note"]);
        var pdf = await ruth.GetAsync(new Uri($"/api/refunds/{(long)first["id"]!}/note", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, pdf.StatusCode);
        Assert.Equal("application/pdf", pdf.Content.Headers.ContentType?.MediaType);
        Assert.Contains($"AN-{(long)first["id"]!:D5}", pdf.Content.Headers.ContentDisposition?.ToString() ?? "", StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await otto.GetAsync(new Uri($"/api/refunds/{(long)first["id"]!}/note", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.CreateClient().GetAsync(new Uri("/api/refunds", UriKind.Relative))).StatusCode);

        // on its way (the bank's taking its time): kept with Stripe's id, and the clock asks each hour until it's done
        stripe.NextFeeRefund = new FeeRefundOutcome("pending", null, null);
        made = await Json(await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 5, why = "Part of the Home page spot" }));
        var second = (long)made["refund"]!["id"]!;
        Assert.Equal("pending", (string?)made["refund"]!["status"]);
        Assert.StartsWith("Sent to Stripe: $5.00 back to their card.", (string?)made["note"], StringComparison.Ordinal);
        var stripeId = await Row("select stripe_refund from fee_refunds where id = $1", second);
        Assert.NotNull(stripeId);
        stripe.RefundStates[stripeId!] = new FeeRefundOutcome("succeeded", stripeId, null);
        await api.Database.RunAsync("update fee_refunds set asked_at = now() - interval '2 hours' where id = $1", second);
        var clock = host.Services.GetRequiredService<Clock>();
        var run = await clock.ProcessAsync();
        Assert.True(run["feeRefunds"] is not null && (long)run["feeRefunds"]! >= 1, run.ToJsonString());
        Assert.Equal("done", await Row("select status from fee_refunds where id = $1", second));

        // Stripe didn't answer: asked again by the clock with the same refund, never a second one
        stripe.NextFeeRefund = new FeeRefundOutcome("error", null, null);
        made = await Json(await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, amount = 4, why = "Another part of it" }));
        var third = (long)made["refund"]!["id"]!;
        Assert.Equal("pending", await Row("select status from fee_refunds where id = $1", third));
        await api.Database.RunAsync("update fee_refunds set created_at = now() - interval '5 minutes' where id = $1", third);
        await clock.ProcessAsync();
        Assert.Equal("done|1", await Row("select status || '|' || tries from fee_refunds where id = $1", third));
        Assert.Equal(2, stripe.FeeRefunds.Count((x) => x.RefundId == third));

        // Stripe says no: failed, in its words, and it's left to refund another way (onto the balance)
        stripe.NextFeeRefund = new FeeRefundOutcome("failed", "re_test_no", "Stripe: expired or canceled card");
        made = await Json(await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, why = "The rest, our mistake" }));
        Assert.Equal("failed", (string?)made["refund"]!["status"]);
        Assert.Equal("Stripe didn't make the refund: Stripe: expired or canceled card", (string?)made["note"]);
        var before = (decimal)(await api.Database.RunAsync("select balance_of($1)", seller))!;
        made = await Json(await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, why = "The rest, our mistake", to = "balance" }));
        Assert.Equal("done", (string?)made["refund"]!["status"]);
        Assert.Equal("Refunded $30.00 onto their balance. They've been told.", (string?)made["note"]);
        Assert.Equal(before + 30, (decimal)(await api.Database.RunAsync("select balance_of($1)", seller))!);
        Assert.Equal("refunded", await Row("select status from listing_fees where id = $1", fee));
        page = await Get(finance, $"/api/admin/members/{seller}");
        Assert.Equal(0, (double)page["fee_refunds"]!["fees"]!.AsArray().Single((x) => (long)x!["item_id"]! == fee)!["left"]!);
        Assert.Equal(5, page["fee_refunds"]!["refunds"]!.AsArray().Count);

        // the admin log names the fee
        Assert.Equal($"feeId:{fee}", await Row("select target from admin_audit where action = 'fee-refund' and actor = $1 order by id desc limit 1", money));
    }

    [Fact]
    public async Task WithoutStripeACardPaymentIsRefundedOntoTheBalance()
    {
        var (seller, _) = await PersonAsync("nina.nostripe");
        var (money, moneyEmail) = await PersonAsync("fay.nostripe", "owner");
        using var finance = Client(api, money, moneyEmail, "aal2");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, method, start_price, ends_at, seller_id, fees, registration, collect_from)
            values ('draft', 'Test no-Stripe listing', 'cars', 'QLD', 'Rocklea', '4106', 'auction', 1000, now() + interval '7 days', $1, '{"pay_mode": "direct"}', 'unregistered', 'seller')
            returning id
            """, seller))!;
        var fee = (long)(await api.Database.RunAsync("select record_listing_fee($1, $2, 49, $3)", lot, seller, $"pi_nostripe_{Guid.NewGuid():N}"))!;
        var r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, why = "No Stripe here", dry = true });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("Card refunds need Stripe, which isn't set up here: refund it to their balance instead.", (string?)(await Json(r))["error"]);
        r = await finance.PostAsJsonAsync("/api/admin/fee-refund", new { kind = "listing_fee", feeId = fee, why = "No Stripe here", to = "balance" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("done|balance", await Row("select status || '|' || to_where from fee_refunds where kind = 'listing_fee' and fee_id = $1", fee));
    }
}
