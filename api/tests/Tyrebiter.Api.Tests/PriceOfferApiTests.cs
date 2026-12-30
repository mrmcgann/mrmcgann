using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Make an offer, with counter-offers (migration 150; the reference site's): through the API, a buyer offers less than the price on a
/// private seller's open listing; the seller sees who by member name and feedback, sends one counter-offer, declines or
/// accepts; the sale is finished at once and both are told; the listing says it sold, never for how much. And the choice
/// itself, from Start a listing, a change to a live listing and My listings.
/// </summary>
[Collection("api")]
public sealed class PriceOfferApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string? name = null)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Offa', last_name = 'Pryce', mobile = $2, mobile_verified = true,
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 150000:D6}");
        if (name is not null) await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", id, name);
        return id;
    }

    /// <summary>A private seller's live listing that takes offers: an asking price, a Buy Now only part, or an auction.</summary>
    private async Task<long> ListedAsync(Guid seller, string title, string method, decimal price, int quantity = 1, bool offers = true)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, state, suburb, postcode, condition, method, start_price, asking_price, buy_now_price, quantity,
              starts_at, ends_at, seller_id, run_days, end_hour, pickup, shipping, takes_offers)
            values ('live', $1, case when $3 = 'classified' then 'cars' else 'car-parts' end, case when $3 = 'classified' then 'sedan' end, 'QLD', 'Eagle Farm', '4009',
              case when $3 <> 'classified' then 'used' end, $3, $4, case when $3 = 'classified' then $4 end, case when $3 = 'buynow' then $4 end, $5,
              now() - interval '1 day', now() + interval '6 days', $2, case when $3 <> 'classified' then 7 end, case when $3 <> 'classified' then 19 end, 'allowed',
              case when $3 = 'buynow' then '[{"label":"Courier Australia-wide","cost":15}]'::jsonb else '[]'::jsonb end, $6)
            returning id
            """, title, seller, method, price, quantity, offers))!;
        await api.Database.RunAsync("update lots set fees = coalesce(fees, '{}'::jsonb) || '{\"pay_mode\":\"direct\"}'::jsonb where id = $1", lot);
        return lot;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative)) { Content = JsonContent.Create(body) });

    /// <summary>A number as it's read, however many decimals the database wrote ("8500.00" is 8500).</summary>
    private static string N(JsonNode? v) => v is null ? "" : v.GetValue<decimal>().ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>An amount wherever it's said, and never the same digits in a time ("…22.870001").</summary>
    private static string Amount(int amount) => $@"(?<![\d.]){amount}(?!\d)|{amount.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)}";

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    private async Task<JsonNode> MineAsync(HttpClient client, long lot) =>
        (await Get(client, "/api/seller/listings"))["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;

    [Fact]
    public async Task ABuyerOffersTheSellerCountersAndItsSold()
    {
        var seller = await MemberAsync("sam.offers@example.com", "SamOffers");
        var ava = await MemberAsync("ava.offers@example.com", "AvaOffers");
        var ben = await MemberAsync("ben.offers@example.com");
        var lot = await ListedAsync(seller, "2008 Holden Commodore Omega", "classified", 8500);
        var sam = api.MemberClient(seller);
        var buyer = api.MemberClient(ava);

        // the listing says it takes them, and the member's side what one can be; nobody's own listing, and never logged out
        var card = (await Get(api.CreateClient(), $"/api/lots/{lot}"))["lot"]!;
        Assert.True((bool)card["takes_offers"]!);
        var me = (await Get(buyer, $"/api/lots/{lot}/me"))["state"]!["price_offer"]!;
        Assert.Equal("true|1|8500|7|", $"{me["can"]}|{N(me["min"])}|{N(me["max"])}|{me["left"]}|{me["offer"]}");
        Assert.Null((await Get(sam, $"/api/lots/{lot}/me"))["state"]!["price_offer"]);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(api.CreateClient(), "/api/price-offer", new { lotId = lot, op = "make", amount = 7000 })).StatusCode);

        // what's wrong with one, in the database's words
        Assert.Equal("Offer an amount in whole dollars.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = 7000.5, delivery = "pickup" })));
        Assert.Equal("Offer an amount in whole dollars.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", delivery = "pickup" })));
        Assert.Equal("Offer the asking price of $8,500 or less.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = 9000, delivery = "pickup" })));
        Assert.Equal("Choose how you'd get it.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = 7000 })));
        Assert.Equal("There's only one of these.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = 7000, quantity = 2, delivery = "pickup" })));
        Assert.Equal("This is your listing, so you can't make an offer on it.", await ErrorOf(await Post(sam, "/api/price-offer", new { lotId = lot, op = "make", amount = 7000, delivery = "pickup" })));
        Assert.Equal("Which listing?", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = "x", op = "make", amount = 7000 })));
        Assert.Equal("That didn't work. Try again.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "haggle", amount = 7000 })));

        // made: their side of the listing, their watchlist, and the seller's bell
        var made = await Json(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = "7000", delivery = "pickup" }));
        Assert.Equal("false|6|open|7000|1|pickup", $"{made["can"]}|{made["left"]}|{made["offer"]!["status"]}|{N(made["offer"]!["amount"])}|{made["offer"]!["quantity"]}|{made["offer"]!["delivery"]!["kind"]}");
        var watching = (await Get(buyer, "/api/watchlist"))["items"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal("true|open|7000", $"{watching["watched"]}|{watching["price_offer"]!["status"]}|{N(watching["price_offer"]!["amount"])}");
        Assert.Equal("An offer of $7,000 on your 2008 Holden Commodore Omega", (string?)await api.Database.RunAsync("select title from notifications where user_id = $1 order by created_at desc limit 1", seller));
        Assert.StartsWith("The seller has your offer already.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "make", amount = 7500, delivery = "pickup" })), StringComparison.Ordinal);

        // the seller sees who by member name and feedback alone, on My listings; nobody else sees it at all
        var theirs = (await MineAsync(sam, lot))["price_offers"]!;
        var open = theirs["open"]!.AsArray().Single()!;
        Assert.Equal("true|AvaOffers|7000|0", $"{theirs["on"]}|{open["from"]}|{N(open["amount"])}|{open["feedback"]!["total"]}");
        Assert.DoesNotContain(ava.ToString(), theirs.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotMatch(Amount(7000), (await Get(api.MemberClient(ben), $"/api/lots/{lot}/me")).ToJsonString());
        Assert.DoesNotMatch(Amount(7000), (await Get(api.CreateClient(), $"/api/lots/{lot}")).ToJsonString());

        // a counter-offer: more than theirs, up to the asking price; one a time
        var id = (long)open["id"]!;
        Assert.Equal("We couldn't find that offer.", await ErrorOf(await Post(api.MemberClient(ben), "/api/seller/price-offer", new { offerId = id, op = "accept" })));
        Assert.Equal("A counter-offer is more than their offer of $7,000.", await ErrorOf(await Post(sam, "/api/seller/price-offer", new { offerId = id, op = "counter", amount = 7000 })));
        Assert.Equal("Give your counter-offer in whole dollars.", await ErrorOf(await Post(sam, "/api/seller/price-offer", new { offerId = id, op = "counter" })));
        var countered = await Json(await Post(sam, "/api/seller/price-offer", new { offerId = id, op = "counter", amount = 7800 }));
        Assert.Equal("countered|7800", $"{countered["open"]![0]!["status"]}|{N(countered["open"]![0]!["counter"])}");
        Assert.StartsWith("You've sent a counter-offer: ", await ErrorOf(await Post(sam, "/api/seller/price-offer", new { offerId = id, op = "accept" })), StringComparison.Ordinal);
        me = (await Get(buyer, $"/api/lots/{lot}/me"))["state"]!["price_offer"]!;
        Assert.Equal("true|countered|7800", $"{me["can"]}|{me["offer"]!["status"]}|{N(me["offer"]!["counter"])}");

        // accepted: bought, at the counter-offer, and told how to go about it (an asking price: the two of them arrange it)
        var bought = await Json(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "accept" }));
        var invoice = (string?)bought["invoice_id"];
        Assert.NotNull(invoice);
        Assert.Equal("accepted", (string?)bought["offer"]!["status"]);
        Assert.Equal("deposit_paid|7800|direct", (string?)await api.Database.RunAsync("select concat_ws('|', status, price::int, pay_method) from invoices where id = $1::uuid", invoice!));
        var won = (string?)await api.Database.RunAsync("select title || '|' || body from notifications where user_id = $1 and link = $2", ava, $"/account/invoices/{invoice}");
        Assert.StartsWith("You've bought the 2008 Holden Commodore Omega|You've bought the 2008 Holden Commodore Omega. Pay the seller $7,800 directly, the way you agree with them, by ", won, StringComparison.Ordinal);
        Assert.DoesNotContain("bank transfer", won!, StringComparison.Ordinal);
        Assert.Equal("Sold: your 2008 Holden Commodore Omega for $7,800", (string?)await api.Database.RunAsync("select title from notifications where user_id = $1 and title like 'Sold: %'", seller));

        // the listing says it sold, never for how much; the purchase and the seller's sale do, with no account to pay into
        var after = await Get(api.CreateClient(), $"/api/lots/{lot}?v=2");
        Assert.Equal("sold|offer|", $"{after["lot"]!["status"]}|{after["lot"]!["sold_via"]}|{after["lot"]!["sold_price"]}");
        Assert.DoesNotMatch(Amount(7800), after.ToJsonString());
        var purchase = await Get(buyer, $"/api/purchases/{invoice}");
        Assert.Equal("7800|true|", $"{N(purchase["purchase"]!["price"])}|{purchase["contacts"]!["arrange"]}|{purchase["contacts"]!["pay"]}");
        var sale = (await MineAsync(sam, lot))["sale"]!;
        Assert.Equal("7800|true", $"{N(sale["price"])}|{sale["arrange"]}");
        Assert.StartsWith("That offer has been accepted already.", await ErrorOf(await Post(buyer, "/api/price-offer", new { lotId = lot, op = "accept" })), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ASellerAnswersTheOffersOnABuyNowListing()
    {
        var seller = await MemberAsync("sue.offers@example.com", "SueOffers");
        var cat = await MemberAsync("cat.offers@example.com", "CatOffers");
        var dee = await MemberAsync("dee.offers@example.com", "DeeOffers");
        var lot = await ListedAsync(seller, "Bosch relay kit", "buynow", 40, 5);
        var sue = api.MemberClient(seller);
        var c = api.MemberClient(cat);
        var d = api.MemberClient(dee);
        var to = new { name = "Cat Pryce", line1 = "5 Sample Street", suburb = "Toowoomba", state = "QLD", postcode = "4350" };

        // each, and how many of what's left, with the shipping they'd pay; under the Buy Now price
        Assert.Equal("Offer less than the Buy Now price of $40, or buy it now.", await ErrorOf(await Post(c, "/api/price-offer", new { lotId = lot, op = "make", amount = 40, delivery = "pickup" })));
        Assert.Equal("Choose how many, from 1 to 5.", await ErrorOf(await Post(c, "/api/price-offer", new { lotId = lot, op = "make", amount = 30, quantity = 6, delivery = "pickup" })));
        var made = await Json(await Post(c, "/api/price-offer", new { lotId = lot, op = "make", amount = 30, quantity = 2, delivery = "ship:0", shipTo = to }));
        Assert.Equal("open|30|2|30", $"{made["offer"]!["status"]}|{N(made["offer"]!["amount"])}|{made["offer"]!["quantity"]}|{N(made["offer"]!["shipping"])}");
        await Json(await Post(d, "/api/price-offer", new { lotId = lot, op = "make", amount = 20, delivery = "pickup" }));

        // the seller's offers, the first to run out first; one declined, the other accepted: two sold, three still listed
        var open = (await MineAsync(sue, lot))["price_offers"]!["open"]!.AsArray();
        Assert.Equal("CatOffers,DeeOffers", string.Join(',', open.Select((o) => (string?)o!["from"])));
        var declined = await Json(await Post(sue, "/api/seller/price-offer", new { offerId = (long)open[1]!["id"]!, op = "decline" }));
        Assert.Equal("1|declined", $"{declined["open"]!.AsArray().Count}|{declined["earlier"]![0]!["status"]}");
        Assert.Equal("Your offer on the Bosch relay kit wasn't accepted", (string?)await api.Database.RunAsync("select title from notifications where user_id = $1 order by created_at desc limit 1", dee));
        var sold = await Json(await Post(sue, "/api/seller/price-offer", new { offerId = (long)open[0]!["id"]!, op = "accept" }));
        var invoice = (string?)sold["invoice_id"];
        Assert.Equal("60|2|30|30|ship", (string?)await api.Database.RunAsync(
            "select concat_ws('|', price::int, quantity, unit_price::int, shipping::int, delivery->>'kind') from invoices where id = $1::uuid", invoice!));
        Assert.Equal("live|2", (string?)await api.Database.RunAsync("select concat_ws('|', status, quantity_sold) from lots where id = $1", lot));
        var told = (string?)await api.Database.RunAsync("select title || '|' || body from notifications where user_id = $1 and link = $2", cat, $"/account/invoices/{invoice}");
        Assert.StartsWith("You've bought 2 × Bosch relay kit|You've bought 2 × Bosch relay kit. Pay the seller $90 ($60 plus $30 shipping) directly by bank transfer by ", told, StringComparison.Ordinal);

        // a counter-offer taken back, and the buyer's own offer taken back
        await Json(await Post(d, "/api/price-offer", new { lotId = lot, op = "make", amount = 25, delivery = "pickup" }));
        var again = (long)(await MineAsync(sue, lot))["price_offers"]!["open"]![0]!["id"]!;
        await Json(await Post(sue, "/api/seller/price-offer", new { offerId = again, op = "counter", amount = 35 }));
        var back = await Json(await Post(sue, "/api/seller/price-offer", new { offerId = again, op = "take-back" }));
        Assert.Equal("withdrawn", (string?)back["earlier"]![0]!["status"]);
        Assert.Equal("The seller has taken that counter-offer back.", await ErrorOf(await Post(d, "/api/price-offer", new { lotId = lot, op = "accept" })));
        await Json(await Post(d, "/api/price-offer", new { lotId = lot, op = "make", amount = 26, delivery = "pickup" }));
        var mine = await Json(await Post(d, "/api/price-offer", new { lotId = lot, op = "withdraw" }));
        Assert.Equal("true|withdrawn|4", $"{mine["can"]}|{mine["offer"]!["status"]}|{mine["left"]}");

        // she stops taking them: nothing on the listing, and a buyer hears why
        var off = await Json(await Post(sue, "/api/seller/price-offer", new { lotId = lot, op = "switch", on = false }));
        Assert.False((bool)off["on"]!);
        Assert.Equal("The seller isn't taking offers on it.", await ErrorOf(await Post(d, "/api/price-offer", new { lotId = lot, op = "make", amount = 27, delivery = "pickup" })));
        Assert.Equal("We couldn't find that listing in your account.", await ErrorOf(await Post(c, "/api/seller/price-offer", new { lotId = lot, op = "switch", on = true })));

        // our team sees every one, with who made it
        var admin = await MemberAsync("staff.offers@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", admin);
        using var staff = api.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(admin, "staff.offers@example.com", aal: "aal2"));
        var seen = (await Get(staff, $"/api/admin/listings/{lot}"))["price_offers"]!.AsArray();
        Assert.Equal(4, seen.Count);
        Assert.Contains(seen, (o) => (string?)o!["buyer"]!["email"] == "cat.offers@example.com" && (string?)o["status"] == "accepted" && (string?)o["invoice_id"] == invoice);
    }

    [Fact]
    public async Task TheChoiceIsMadeWithTheListingAndChangedAnyTime()
    {
        var seller = await MemberAsync("tick.offers@example.com", "TickOffers");
        var client = api.MemberClient(seller);
        var form = new Dictionary<string, object>
        {
            ["category"] = "car-parts", ["kind"] = "interior", ["title"] = "VN Commodore door handle", ["description"] = "Tidy, off a wreck in the shed, both screws.",
            ["condition"] = "used", ["make"] = "Holden", ["model"] = "Commodore", ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009", ["sale"] = "buynow",
            ["buy_now"] = "40", ["quantity"] = "3", ["run_days"] = "7", ["end_hour"] = "19", ["pickup"] = "allowed", ["pay_methods"] = new[] { "bank" }, ["takes_offers"] = true,
        };
        async Task<string?> Row(string sql, long lot) => (string?)await api.Database.RunAsync(sql, lot);

        // a draft keeps the tick, and gives it back
        var saved = await Post(client, "/api/listings", new { op = "save", step = "delivery", form });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var id = (long)(await Json(saved))["id"]!;
        Assert.Equal("true", await Row("select takes_offers::text from lots where id = $1", id));
        Assert.True((bool)(await Get(client, $"/api/listings?id={id}"))["form"]!["takes_offers"]!);

        // live, it's changed with the rest of the listing, or on its own; a form that doesn't say leaves it
        await api.Database.RunAsync("update lots set status = 'live', starts_at = now(), published_at = now(), ends_at = now() + interval '7 days' where id = $1", id);
        var live = (await Get(client, $"/api/listings?id={id}"))["form"]!.AsObject();
        live["takes_offers"] = false;
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/listings", new { op = "edit", id, form = live })).StatusCode);
        Assert.Equal("false", await Row("select takes_offers::text from lots where id = $1", id));
        await Json(await Post(client, "/api/seller/price-offer", new { lotId = id, op = "switch", on = true }));
        live.Remove("takes_offers");
        live["title"] = "VN Commodore door handle, tidy";
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/listings", new { op = "edit", id, form = live })).StatusCode);
        Assert.Equal("true|VN Commodore door handle, tidy", await Row("select takes_offers::text || '|' || title from lots where id = $1", id));

        // a business member's never takes them, whatever the form says
        await api.Database.RunAsync("update profiles set company_name = 'Tick Parts Pty Ltd', abn = '51824753556' where id = $1", seller);
        var trade = (long)(await Json(await Post(client, "/api/listings", new { op = "save", step = "delivery", form })))["id"]!;
        Assert.Equal("false|business", await Row("select takes_offers::text || '|' || seller_type from lots where id = $1", trade));
        Assert.Equal("Offers are for private sellers' listings.", await ErrorOf(await Post(client, "/api/seller/price-offer", new { lotId = trade, op = "switch", on = true })));
    }
}
