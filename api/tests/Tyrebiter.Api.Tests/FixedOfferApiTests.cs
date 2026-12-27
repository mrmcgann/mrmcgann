using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Fixed Price Offers (migration 131; the reference site's): through the API, a seller's one offer to the members who bid on or
/// watched a listing that closed without selling, checked and sent, seen by each member on the listing and their
/// watchlist, declined or accepted (the first to accept buys it, told how to pay the seller), withdrawn, and asked for.
/// </summary>
[Collection("api")]
public sealed class FixedOfferApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Fixie', last_name = 'Price', mobile = $2, mobile_verified = true,
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 810000:D6}");
        return id;
    }

    /// <summary>A part of the seller's that closed without selling an hour ago, with a bid and a member watching.</summary>
    private async Task<long> ClosedAsync(Guid seller, string title, Guid? bidder, Guid? watcher, string method = "auction")
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, start_price, buy_now_price, quantity,
              starts_at, ends_at, seller_id, run_days, end_hour, pickup)
            values ('live', $1, 'car-parts', 'QLD', 'Eagle Farm', '4009', 'used', $3, 40, case when $3 = 'buynow' then 40 end,
              case when $3 = 'buynow' then 4 else 1 end, now() - interval '8 days', now() + interval '1 day', $2, 7, 19, 'allowed')
            returning id
            """, title, seller, method))!;
        await api.Database.RunAsync("update lots set fees = coalesce(fees, '{}'::jsonb) || '{\"pay_mode\":\"direct\"}'::jsonb where id = $1", lot);
        if (bidder is { } b)
        {
            await api.Database.RunAsync("insert into bids (lot_id, bidder_id, amount) values ($1, $2, 200)", lot, b);
            await api.Database.RunAsync("update lots set current_bid = 200, bid_count = 1, leader_id = $2 where id = $1", lot, b);
        }
        if (watcher is { } w) await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", w, lot);
        await api.Database.RunAsync("update lots set status = 'passed', notified_status = 'passed', ends_at = now() - interval '1 hour' where id = $1", lot);
        return lot;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative)) { Content = JsonContent.Create(body) });

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    [Fact]
    public async Task ASellerSendsOneAndTheFirstMemberToAcceptBuysIt()
    {
        var seller = await MemberAsync("fern.fpo@example.com");
        var bea = await MemberAsync("bea.fpo@example.com");
        var cal = await MemberAsync("cal.fpo@example.com");
        var dan = await MemberAsync("dan.fpo@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'FernApi131')", seller);
        var lot = await ClosedAsync(seller, "Test Holden VN bonnet", bea, cal);
        var fern = api.MemberClient(seller);

        // the seller's view: its bidder by the name bid history shows them by, and how many others are watching
        var view = await Get(fern, $"/api/seller/fixed-offer?lotId={lot}");
        Assert.True((bool)view["can"]!);
        var bidder = view["bidders"]!.AsArray().Single()!;
        Assert.Equal(200m, (decimal)bidder["top"]!);
        Assert.True((bool)bidder["highest"]!);
        Assert.Equal(1, (int)view["watchers"]!);
        Assert.DoesNotContain(bea.ToString(), view.ToJsonString(), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await api.MemberClient(dan).GetAsync(new Uri($"/api/seller/fixed-offer?lotId={lot}", UriKind.Relative))).StatusCode);

        // checked first: what they'd get, and how many, changing nothing; a refusal in words
        var key = (string)bidder["key"]!;
        var check = await Json(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "check", price = 180, days = 3, bidders = new[] { key }, watchers = true }));
        Assert.True((bool)check["dry"]!);
        Assert.Equal(2, (int)check["to"]!);
        Assert.Equal("A Fixed Price Offer on the Test Holden VN bonnet", (string?)check["title"]);
        Assert.StartsWith("FernApi131 is offering you the Test Holden VN bonnet for $180, until ", (string?)check["body"], StringComparison.Ordinal);
        Assert.Equal("Give your price in whole dollars, from $1.", await ErrorOf(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 0, days = 3, bidders = new[] { key }, watchers = true })));
        Assert.Equal("Choose 1, 3 or 7 days.", await ErrorOf(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 180, days = 2, bidders = new[] { key }, watchers = true })));
        Assert.Equal("Choose who to send it to.", await ErrorOf(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 180, days = 3, watchers = false })));
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from fixed_offers where lot_id = $1", lot))!);

        // sent: the seller sees how it's going, and My listings has it
        var sent = await Json(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 180, days = 3, bidders = new[] { key }, watchers = true }));
        Assert.Equal("open", (string?)sent["offer"]!["status"]);
        Assert.Equal(2, (int)sent["offer"]!["sent_to"]!);
        Assert.Equal("You've sent this listing's Fixed Price Offer: there's one a listing.",
            await ErrorOf(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 170, days = 1, watchers = true })));
        var mine = (await Get(fern, "/api/seller/listings"))["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal("open", (string?)mine["fixed_offer"]!["offer"]!["status"]);

        // each member it went to sees it on the listing and their watchlist; nobody else does
        var me = await Get(api.MemberClient(bea), $"/api/lots/{lot}/me");
        Assert.Equal("open", (string?)me["state"]!["fixed_offer"]!["status"]);
        Assert.Equal(180m, (decimal)me["state"]!["fixed_offer"]!["price"]!);
        Assert.Equal("FernApi131", (string?)me["state"]!["fixed_offer"]!["seller"]);
        Assert.Null(await Get(api.MemberClient(dan), $"/api/lots/{lot}/me") is { } d ? d["state"]!["fixed_offer"] : null);
        var watched = (await Get(api.MemberClient(cal), "/api/watchlist"))["items"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal("sent", (string?)watched["fixed_offer"]!["mine"]);

        // one says no thanks; the other accepts, and has bought it, told how to pay the seller
        var cal1 = await Json(await Post(api.MemberClient(cal), "/api/fixed-offer", new { lotId = lot, op = "decline" }));
        Assert.Equal("declined", (string?)cal1["mine"]);
        Assert.Equal("That offer wasn't sent to you.", await ErrorOf(await Post(api.MemberClient(dan), "/api/fixed-offer", new { lotId = lot, op = "accept" })));
        var bought = await Json(await Post(api.MemberClient(bea), "/api/fixed-offer", new { lotId = lot, op = "accept", delivery = "pickup" }));
        var invoice = (string?)bought["invoice_id"];
        Assert.NotNull(invoice);
        Assert.Equal("sold", (string?)bought["status"]);
        Assert.Equal("fixed_offer", (string?)await api.Database.RunAsync("select sold_via from lots where id = $1", lot));
        Assert.Equal("You've bought the Test Holden VN bonnet", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and link = $2", bea, $"/account/invoices/{invoice}"));
        Assert.Equal("Sold by Fixed Price Offer: your Test Holden VN bonnet for $180", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and title like 'Sold by Fixed Price Offer:%'", seller));
        Assert.Equal("You've answered this offer already.", await ErrorOf(await Post(api.MemberClient(cal), "/api/fixed-offer", new { lotId = lot, op = "accept" })));
        Assert.Equal("It isn't open any more.", await ErrorOf(await Post(fern, "/api/seller/fixed-offer", new { lotId = lot, op = "withdraw" })));
    }

    [Fact]
    public async Task AMemberAsksForOneAndTheSellerWithdrawsIt()
    {
        var seller = await MemberAsync("gus.fpo@example.com");
        var hal = await MemberAsync("hal.fpo@example.com");
        var ivy = await MemberAsync("ivy.fpo@example.com");
        var lot = await ClosedAsync(seller, "Test NGK spark plugs", null, hal, "buynow");
        var gus = api.MemberClient(seller);

        // a member watching it asks, once; one who didn't bid or watch can't; the seller's told how many asked, never who
        var me = await Get(api.MemberClient(hal), $"/api/lots/{lot}/me");
        Assert.True((bool)me["state"]!["fixed_ask"]!["can"]!);
        var asked = await Json(await Post(api.MemberClient(hal), "/api/fixed-offer", new { lotId = lot, op = "ask" }));
        Assert.True((bool)asked["asked"]!);
        Assert.Equal("You've asked the seller already.", await ErrorOf(await Post(api.MemberClient(hal), "/api/fixed-offer", new { lotId = lot, op = "ask" })));
        Assert.Equal("You can ask once a listing you bid on or watched closes without selling.",
            await ErrorOf(await Post(api.MemberClient(ivy), "/api/fixed-offer", new { lotId = lot, op = "ask" })));
        Assert.Equal("A member asked about your Test NGK spark plugs", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and title like 'A member asked%'", seller));
        var view = await Get(gus, $"/api/seller/fixed-offer?lotId={lot}");
        Assert.Equal(1, (int)view["asks"]!);
        Assert.Equal(4, (int)view["left"]!);

        // a Buy Now listing's: each and how many, up to what's left; then withdrawn
        Assert.Equal("Choose how many, from 1 to 4.", await ErrorOf(await Post(gus, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 30, days = 1, quantity = 5, watchers = true })));
        var sent = await Json(await Post(gus, "/api/seller/fixed-offer", new { lotId = lot, op = "send", price = 30, days = 1, quantity = 4, watchers = true }));
        Assert.Equal(4, (int)sent["offer"]!["quantity"]!);
        var withdrawn = await Json(await Post(gus, "/api/seller/fixed-offer", new { lotId = lot, op = "withdraw" }));
        Assert.Equal("withdrawn", (string?)withdrawn["offer"]!["status"]);
        Assert.Equal("The seller has withdrawn this offer.", await ErrorOf(await Post(api.MemberClient(hal), "/api/fixed-offer", new { lotId = lot, op = "accept", quantity = 1 })));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(api.CreateClient(), "/api/fixed-offer", new { lotId = lot, op = "ask" })).StatusCode);
    }
}
