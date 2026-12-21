using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Shipping, the Trade Me way (migration 90), through the API: a listing's ways to get it in its bundle, Buy Now with the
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
}
