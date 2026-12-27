using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Shipping, the reference site's way (migration 90), through the API: a listing's ways to get it in its bundle, Buy Now with the
/// buyer's choice and address (checked first), the buyer told the total, choosing on the purchase page when they didn't,
/// and the seller sending the shipping cost for shipping they arrange after the sale.
/// </summary>
[Collection("api")]
public sealed class ShippingApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Mel', last_name = 'Ship', mobile = $2, mobile_verified = true,
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 800000:D6}");
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative)) { Content = JsonContent.Create(body) });

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    private static readonly object Address = new { name = "  Mel   Ship ", line1 = "12 Example St", line2 = "", suburb = "Paddington", state = "qld", postcode = "4064" };

    [Fact]
    public async Task TheBuyerChoosesHowTheyGetItAndTheSellerSendsTheCost()
    {
        var seller = await MemberAsync("hal.ships@example.com");
        var buyer = await MemberAsync("mel.buys@example.com");
        var other = await MemberAsync("kit.buys@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour,
              pickup, shipping, ship_arrange)
            values ('live', 'Test alternator 12V 90A', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'used', 'buynow', 289, 10, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19,
              'allowed', '[{"label": "Courier Australia-wide", "cost": 25}, {"label": "Brisbane metro", "cost": 8.5}]', true)
            returning id
            """, seller))!;

        // the listing says its ways to get it, in its order, each item's on a listing of several
        var bundle = await Get(api.CreateClient(), $"/api/lots/{lot}");
        var choices = bundle["delivery"]!.AsArray();
        Assert.Equal(["pickup", "ship:0", "ship:1", "later"], choices.Select((c) => (string)c!["key"]!).ToArray());
        Assert.Equal("Pick-up from Eagle Farm, QLD", (string?)choices[0]!["label"]);
        Assert.Equal("item", (string?)choices[1]!["per"]);
        Assert.Equal(8.5, (double)choices[2]!["cost"]!);
        Assert.Null(choices[3]!["cost"]);
        Assert.False((bool)bundle["lot"]!["ship_free"]!);

        // checked first: one of its ways, and the address to send it to
        var mel = api.MemberClient(buyer);
        Assert.Equal("Choose how you'll get it, from the seller's options.", await ErrorOf(await Post(mel, "/api/buy-now", new { lotId = lot, quantity = 3, delivery = "ship:7", shipTo = Address })));
        Assert.Equal("Add the name to send it to.", await ErrorOf(await Post(mel, "/api/buy-now", new { lotId = lot, quantity = 3, delivery = "ship:0" })));
        Assert.Equal("Add the 4-digit postcode.", await ErrorOf(await Post(mel, "/api/buy-now",
            new { lotId = lot, quantity = 3, delivery = "ship:0", shipTo = new { name = "Mel Ship", line1 = "12 Example St", suburb = "Paddington", state = "QLD", postcode = "40" } })));
        Assert.Equal(0, (int)(await api.Database.RunAsync("select quantity_sold from lots where id = $1", lot))!);

        var res = await Post(mel, "/api/buy-now", new { lotId = lot, quantity = 3, delivery = "ship:0", shipTo = Address });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var first = (string)(await Json(res))["invoiceId"]!;
        Assert.Equal("ship:0|75.00|Mel Ship|QLD", (string?)await api.Database.RunAsync(
            "select delivery->>'key' || '|' || shipping || '|' || (ship_to->>'name') || '|' || (ship_to->>'state') from invoices where id = $1::uuid", first));
        // the buyer is told the total: the price and the shipping
        var told = (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", buyer);
        Assert.StartsWith("You've bought 3 × Test alternator 12V 90A. Pay the seller $942 ($867 plus $75 shipping) directly by bank transfer by ", told, StringComparison.Ordinal);
        Assert.EndsWith("Once the seller confirms the money has arrived, they send it to the address you gave.", told, StringComparison.Ordinal);
        var bought = await Get(mel, $"/api/purchases/{first}");
        Assert.Equal(942, (double)bought["contacts"]!["total"]!);
        Assert.Equal("Courier Australia-wide", (string?)bought["contacts"]!["delivery"]!["label"]);
        Assert.Equal("Paddington", (string?)bought["contacts"]!["ship_to"]!["suburb"]);
        // their address fills in the next one
        Assert.Equal("12 Example St", (string?)(await Get(mel, $"/api/lots/{lot}/me"))["state"]!["ship_to"]!["line1"]);

        // without a choice (an older app): they choose on their purchase page, once
        var kit = api.MemberClient(other);
        var second = (string)(await Json(await Post(kit, "/api/buy-now", new { lotId = lot, quantity = 2 })))["invoiceId"]!;
        told = (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", other);
        Assert.StartsWith("You've bought 2 × Test alternator 12V 90A. First, choose on your purchase page how you'll get it: pick-up, or the seller's shipping.", told, StringComparison.Ordinal);
        var open = await Get(kit, $"/api/purchases/{second}");
        Assert.Null(open["contacts"]!["delivery"]);
        Assert.Equal(4, open["contacts"]!["choices"]!.AsArray().Count);
        // only the buyer chooses
        var notTheirs = await Post(mel, "/api/purchase", new { action = "delivery", invoiceId = second, delivery = "later", shipTo = Address });
        Assert.NotEqual(HttpStatusCode.OK, notTheirs.StatusCode);
        Assert.True((bool)(await api.Database.RunAsync("select delivery is null from invoices where id = $1::uuid", second))!);
        res = await Post(kit, "/api/purchase", new { action = "delivery", invoiceId = second, delivery = "later", shipTo = Address });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sale = (await Json(res))["sale"]!;
        Assert.Equal("later", (string?)sale["delivery"]!["kind"]);
        Assert.Null(sale["shipping"]);
        Assert.Equal(578, (double)sale["total"]!);
        Assert.Equal("You've already chosen how you'll get it: ask the seller if it needs to change.",
            await ErrorOf(await Post(kit, "/api/purchase", new { action = "delivery", invoiceId = second, delivery = "pickup" })));

        // the seller sends the shipping cost, and the buyer hears it
        var hal = api.MemberClient(seller);
        Assert.Equal("Enter the shipping cost, from $0 to $20,000.", await ErrorOf(await Post(hal, "/api/seller/sale", new { action = "shipping", invoiceId = second, amount = "lots" })));
        Assert.Equal("You send a shipping cost only when the buyer asked you to arrange shipping.",
            await ErrorOf(await Post(hal, "/api/seller/sale", new { action = "shipping", invoiceId = first, amount = 30 })));
        res = await Post(hal, "/api/seller/sale", new { action = "shipping", invoiceId = second, amount = 35.5, note = "Courier, tracked" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        sale = (await Json(res))["sale"]!;
        Assert.Equal(35.5, (double)sale["shipping"]!);
        Assert.Equal(613.5, (double)sale["total"]!);
        Assert.Equal("Shipping for the Test alternator 12V 90A: $35.50", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and title like 'Shipping for the%' order by created_at desc limit 1", other));

        // the seller's list carries each sale's way, cost and address
        var mine = await Get(hal, "/api/seller/listings");
        var sales = mine["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["sales"]!.AsArray();
        Assert.Equal(2, sales.Count);
        Assert.Equal("later", (string?)sales[0]!["sale"]!["delivery"]!["kind"]);
        Assert.Equal("Paddington", (string?)sales[1]!["sale"]!["ship_to"]!["suburb"]);
    }

    /// <summary>
    /// Sending it on time (migration 95): a sale whose listing gives no handling time is sent within a week (5 business days)
    /// of being paid; both sides see where it's up to; and the clock reminds the seller at 8 am on their own clock on its
    /// day, then the next business day if it isn't marked as sent.
    /// </summary>
    [Fact]
    public async Task TheSellerIsRemindedToSendItOnItsDayAndToldWhenItsLate()
    {
        var seller = await MemberAsync("pat.sends@example.com");
        var buyer = await MemberAsync("ned.waits@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour,
              pickup, shipping)
            values ('live', 'Test spotlight pair 7in', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'new', 'buynow', 120, 10, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19,
              'allowed', '[{"label": "Courier Australia-wide", "cost": 15}]')
            returning id
            """, seller))!;
        var ned = api.MemberClient(buyer);
        var invoice = (string)(await Json(await Post(ned, "/api/buy-now", new { lotId = lot, quantity = 1, delivery = "ship:0", shipTo = Address })))["invoiceId"]!;
        await api.Database.RunAsync("update invoices set status = 'deposit_paid' where id = $1::uuid and status <> 'paid'", invoice);
        var pat = api.MemberClient(seller);
        Assert.Equal(HttpStatusCode.OK, (await Post(pat, "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice })).StatusCode);
        Assert.Equal("t", (string?)await api.Database.RunAsync("select (send_by = ship_sent_by(now(), 5, null, 'QLD'))::text::char from invoices where id = $1::uuid", invoice));
        Assert.Equal("due", (string?)(await Get(ned, $"/api/purchases/{invoice}"))["contacts"]!["send_state"]);
        JsonNode Mine(JsonNode listings) => listings["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["sales"]![0]!["sale"]!;
        Assert.Equal("due", (string?)Mine(await Get(pat, "/api/seller/listings"))["send_state"]);

        // the clock, at its own time: its day is a Wednesday, confirmed paid on the Monday
        await api.Database.RunAsync("update invoices set send_by = '2031-03-12', balance_paid_at = '2031-03-10 10:00+10' where id = $1::uuid", invoice);
        var clock = api.Services.GetRequiredService<Clock>();
        async Task<string?> Told(string like) => (string?)await api.Database.RunAsync(
            "select title || '|' || link from notifications where user_id = $1 and title like $2 order by created_at desc limit 1", seller, like);
        var early = await clock.ProcessAsync(new DateTimeOffset(2031, 3, 12, 7, 58, 0, TimeSpan.FromHours(10)));
        Assert.True(early["sendReminders"] is not null, early.ToJsonString());
        Assert.Null(await Told("Send it today:%"));
        var due = await clock.ProcessAsync(new DateTimeOffset(2031, 3, 12, 8, 3, 0, TimeSpan.FromHours(10)));
        Assert.True(due["sendReminders"] is not null && (long)due["sendReminders"]! >= 1, due.ToJsonString());
        Assert.Equal("Send it today: the Test spotlight pair 7in|/sell/dashboard", await Told("Send it today:%"));
        // every five minutes only
        Assert.False((await clock.ProcessAsync(new DateTimeOffset(2031, 3, 12, 8, 4, 0, TimeSpan.FromHours(10)))).ContainsKey("sendReminders"));
        await clock.ProcessAsync(new DateTimeOffset(2031, 3, 13, 8, 8, 0, TimeSpan.FromHours(10)));
        Assert.Equal("Late: send the Test spotlight pair 7in|/sell/dashboard", await Told("Late:%"));
        Assert.Null((string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and (title like 'Send it today:%' or title like 'Late:%') limit 1", buyer));
        // late now (by the database's own clock) for the buyer too
        await api.Database.RunAsync("update invoices set send_by = (now() at time zone 'Australia/Brisbane')::date - 1 where id = $1::uuid", invoice);
        Assert.Equal("late", (string?)(await Get(ned, $"/api/purchases/{invoice}"))["contacts"]!["send_state"]);

        // marked as sent: that's where it's up to, for both
        Assert.Equal(HttpStatusCode.OK, (await Post(pat, "/api/seller/sale", new { action = "sent", invoiceId = invoice, courier = "Australia Post" })).StatusCode);
        Assert.Equal("sent", (string?)Mine(await Get(pat, "/api/seller/listings"))["send_state"]);
        Assert.Equal("sent", (string?)(await Get(ned, $"/api/purchases/{invoice}"))["contacts"]!["send_state"]);
    }

    /// <summary>
    /// What a business tells its buyer after a sale (migration 116): the note with a shipping cost it arranged, and the
    /// courier's name as it marks it sent, never saying buyers have no refunds, returns, warranty or guarantees, or that it's
    /// sold as is ("no returns for change of mind" is fine), in the database's words.
    /// </summary>
    [Fact]
    public async Task ABusinessNeverTellsItsBuyerTheyHaveNoRightsAfterTheSale()
    {
        var seller = await MemberAsync("ivy.ships@example.com");
        await api.Database.RunAsync("update profiles set company_name = 'Ivy Parts Pty Ltd' where id = $1", seller);
        var buyer = await MemberAsync("rob.buys@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour,
              pickup, ship_arrange)
            values ('live', 'Test tow bar tongue', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'used', 'buynow', 90, 3, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19,
              'allowed', true)
            returning id
            """, seller))!;
        Assert.Equal("business", (string?)await api.Database.RunAsync("select seller_type from lots where id = $1", lot));
        var invoice = (string)(await Json(await Post(api.MemberClient(buyer), "/api/buy-now", new { lotId = lot, quantity = 1, delivery = "later", shipTo = Address })))["invoiceId"]!;
        var ivy = api.MemberClient(seller);
        Assert.Equal(ListItem.StoreRights("shipNote"),
            await ErrorOf(await Post(ivy, "/api/seller/sale", new { action = "shipping", invoiceId = invoice, amount = 20, note = "Courier, no returns" })));
        Assert.True((bool)(await api.Database.RunAsync("select shipping is null and ship_note is null from invoices where id = $1::uuid", invoice))!);
        Assert.Equal(HttpStatusCode.OK,
            (await Post(ivy, "/api/seller/sale", new { action = "shipping", invoiceId = invoice, amount = 20, note = "Courier. No returns for change of mind." })).StatusCode);
        await api.Database.RunAsync("update invoices set status = 'deposit_paid' where id = $1::uuid and status <> 'paid'", invoice);
        Assert.Equal(HttpStatusCode.OK, (await Post(ivy, "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice })).StatusCode);
        Assert.Equal(ListItem.StoreRights("courier"),
            await ErrorOf(await Post(ivy, "/api/seller/sale", new { action = "sent", invoiceId = invoice, courier = "Sendle no returns" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(ivy, "/api/seller/sale", new { action = "sent", invoiceId = invoice, courier = "Sendle" })).StatusCode);
        Assert.Equal("Sendle", (string?)await api.Database.RunAsync("select sent_courier from invoices where id = $1::uuid", invoice));
    }
}
