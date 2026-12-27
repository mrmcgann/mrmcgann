using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Buy Now only listings with a quantity (migration 89; the reference site's multiple-quantity listings), through the API: buying
/// how many, each purchase its own sale with the buyer told how to pay, the listing kept current, the seller's list of
/// every purchase, and the buyer's purchases saying how many.
/// </summary>
[Collection("api")]
public sealed class QuantityApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Quin', last_name = 'Tity', mobile = $2, mobile_verified = true,
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 700000:D6}");
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative)) { Content = JsonContent.Create(body) });

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    [Fact]
    public async Task HowManyFromABuyNowOnlyListing()
    {
        var seller = await MemberAsync("quin.parts@example.com");
        var buyer = await MemberAsync("bo.buys@example.com");
        var other = await MemberAsync("cy.buys@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour)
            values ('live', 'Test wheel nuts, set of 20', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'new', 'buynow', 25, 5, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19)
            returning id
            """, seller))!;
        var auction = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, buy_now_price, starts_at, ends_at, seller_id)
            values ('live', 'Test Piper Cub', 'aircraft', 'QLD', 100, 30000, now() - interval '1 hour', now() + interval '20 days', $1) returning id
            """, seller))!;
        Assert.Equal(25m, (decimal)(await api.Database.RunAsync("select start_price from lots where id = $1", lot))!);
        var bo = api.MemberClient(buyer);

        // how many: a whole number, as many as are left, one if it isn't said
        Assert.Equal("Choose how many, from 1 to 5.", await ErrorOf(await Post(bo, "/api/buy-now", new { lotId = lot, quantity = 0 })));
        Assert.Equal("Choose how many, from 1 to 5.", await ErrorOf(await Post(bo, "/api/buy-now", new { lotId = lot, quantity = 2.5 })));
        Assert.Equal("There are only 5 left.", await ErrorOf(await Post(bo, "/api/buy-now", new { lotId = lot, quantity = 6 })));
        Assert.Equal("There's only one of these.", await ErrorOf(await Post(bo, "/api/buy-now", new { lotId = auction, quantity = 2 })));
        Assert.NotNull(await ErrorOf(await Post(api.MemberClient(seller), "/api/buy-now", new { lotId = lot, quantity = 1 })));

        var res = await Post(bo, "/api/buy-now", new { lotId = lot, quantity = 2 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var first = (string)(await Json(res))["invoiceId"]!;
        // finished straight away: waiting on the buyer's payment to the seller, and the buyer told how to pay
        Assert.Equal("deposit_paid|2|25.00|50.00", (string?)await api.Database.RunAsync(
            "select status || '|' || quantity || '|' || unit_price || '|' || price from invoices where id = $1::uuid", first));
        var told = (string?)await api.Database.RunAsync("select title || '|' || body from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", buyer);
        Assert.StartsWith("You've bought 2 × Test wheel nuts, set of 20|You've bought 2 × Test wheel nuts, set of 20. Pay the seller $50 directly", told, StringComparison.Ordinal);
        // pick-up is its only way, so that's how they get it (migration 90)
        Assert.EndsWith("Once the seller confirms the money has arrived, you get the pick-up address.", told, StringComparison.Ordinal);

        // the listing as everyone sees it, kept current
        var live = await Get(api.CreateClient(), $"/api/lots/{lot}/live");
        Assert.Equal(5, (int)live["quantity"]!);
        Assert.Equal(2, (int)live["quantity_sold"]!);
        Assert.Equal("live", (string?)live["status"]);
        var me = await Get(bo, $"/api/lots/{lot}/me");
        Assert.Equal(2, (int)me["state"]!["purchases"]![0]!["quantity"]!);

        // the last of them closes it
        var cy = api.MemberClient(other);
        var second = (string)(await Json(await Post(cy, "/api/buy-now", new { lotId = lot, quantity = 3 })))["invoiceId"]!;
        Assert.Equal("You've bought 3 × Test wheel nuts, set of 20", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", other));
        await Task.Delay(1100); // the live copy is kept a second
        live = await Get(api.CreateClient(), $"/api/lots/{lot}/live");
        Assert.Equal("sold", (string?)live["status"]);
        Assert.Equal(5, (int)live["quantity_sold"]!);
        Assert.Equal("It's sold out, or the listing has closed.", await ErrorOf(await Post(bo, "/api/buy-now", new { lotId = lot, quantity = 1 })));

        // the seller sees every purchase, newest first, each with its buyer
        var mine = await Get(api.MemberClient(seller), "/api/seller/listings");
        var listing = mine["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!;
        var sales = listing["sales"]!.AsArray();
        Assert.Equal(2, sales.Count);
        Assert.Equal(second, (string?)sales[0]!["invoice"]);
        Assert.Equal(3, (int)sales[0]!["quantity"]!);
        Assert.Equal(2, (int)sales[1]!["quantity"]!);
        Assert.Equal("Quin Tity", (string?)sales[1]!["sale"]!["buyer"]!["name"]);
        Assert.Null(mine["listings"]!.AsArray().Single((l) => (long)l!["id"]! == auction)!["sales"]);

        // the buyer's purchases say how many, and the price each
        var bought = (await Get(bo, "/api/purchases")).AsArray().Single((p) => (string?)p!["id"] == first)!;
        Assert.Equal(2, (int)bought["quantity"]!);
        Assert.Equal(25m, (decimal)bought["unit_price"]!);
        var purchase = await Get(bo, $"/api/purchases/{first}");
        Assert.Equal(2, (int)purchase["purchase"]!["quantity"]!);
        Assert.Equal(2, (int)purchase["contacts"]!["quantity"]!);

        // an auction's Buy Now is still one, and closes it
        var one = (string)(await Json(await Post(bo, "/api/buy-now", new { lotId = auction })))["invoiceId"]!;
        Assert.Equal("1|", (string?)await api.Database.RunAsync("select quantity || '|' || coalesce(unit_price::text, '') from invoices where id = $1::uuid", one));
        Assert.Equal("You won the Test Piper Cub", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", buyer));
    }
}
