using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Shipping templates, combined shipping and the success fee on shipping (migration 92), through the API: a seller's
/// templates checked with List an item's own words, a listing put on one from List an item (and off it when its shipping
/// changes), a template changed changing its listings, a stock file's row naming one (its own column, or the reference site's way, by
/// name in its shipping), combined shipping chosen as a buyer buys, and a business's success fee on the price and the
/// shipping.
/// </summary>
[Collection("api")]
public sealed class ShipTemplateApiTests(ApiFactory api)
{
    private static int mobiles;

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(At(path), body);

    private async Task<Guid> MemberAsync(string email, bool business = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Tia', last_name = 'Template', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0479{Interlocked.Increment(ref mobiles) + 800000:D6}");
        if (business) await api.Database.RunAsync("update profiles set company_name = 'Tia Parts Pty Ltd', abn = '51824753556' where id = $1", id);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static readonly object[] Courier = [new { label = "Courier Australia-wide", cost = 15 }, new { label = "Brisbane metro", cost = 8 }];

    /// <summary>The same, each with where it delivers to (migration 94): a template with delivery times names one for each.</summary>
    private static readonly object[] CourierTo = [new { label = "Courier Australia-wide", cost = 15, to = "AU" }, new { label = "Brisbane metro", cost = 8, to = "QLD" }];

    /// <summary>A car part as List an item's form, whole (every step passes), with its own shipping.</summary>
    private static Dictionary<string, object?> PartForm(object[]? shipping = null) => new()
    {
        ["category"] = "car-parts", ["kind"] = "engine", ["title"] = "Bosch alternator 12V 90A", ["description"] = "Tested and working. Fits a HiLux from 2005 to 2015.",
        ["condition"] = "used", ["make"] = "Toyota", ["model"] = "HiLux", ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009",
        ["sale"] = "buynow", ["buy_now"] = "100", ["quantity"] = "5", ["run_days"] = "7", ["end_hour"] = "19",
        ["pickup"] = "allowed", ["shipping"] = shipping ?? [new { label = "Own courier", cost = 20 }], ["ship_free"] = false, ["ship_arrange"] = false, ["ship_per"] = "item",
        ["pay_methods"] = new[] { "bank" },
    };

    [Fact]
    public async Task ASellerKeepsTemplatesAndListsWithThem()
    {
        var seller = await MemberAsync("tia.templates@example.com");
        var client = Signed(api.CreateClient(), seller, "tia.templates@example.com");
        var none = await Json(await client.GetAsync(At("/api/seller/shipping-templates")));
        Assert.Equal((0, 20), (none["templates"]!.AsArray().Count, (int)none["max"]!));
        Assert.Null(none["listings"]);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(At("/api/seller/shipping-templates"))).StatusCode);

        // checked first with List an item's words, then the database's
        Assert.Equal("Choose one: free shipping, your shipping costs, or shipping you'll arrange later.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier parcel", ship_free = true, shipping = Courier } })));
        Assert.Equal("Each shipping option needs a description (like \"Sydney metro\") and a price ($0 for free).", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier parcel", shipping = new[] { new { label = "x", cost = 5 } } } })));
        Assert.Equal("Give it a name of 2 to 40 letters, numbers and spaces.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier & parcel", shipping = Courier } })));
        Assert.Equal("Give it a name of 2 to 40 letters, numbers and spaces.", await ErrorOf(await Post(client, "/api/seller/shipping-templates", new { op = "save" })));
        Assert.Equal("Combined shipping goes with your shipping costs: add one first.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Free one", ship_free = true, combine = 2 } })));
        var saved = await Json(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier parcel", shipping = Courier, ship_per = "item", combine = 2 } }));
        var template = (long)saved["id"]!;
        Assert.Equal("Courier parcel", (string?)saved["templates"]![0]!["name"]);
        Assert.Equal("You already have a template called that.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "courier parcel", shipping = Courier } })));

        // List an item: a draft put on it takes its shipping, and says so when it's opened again
        var made = await Json(await Post(client, "/api/listings", new { op = "save", step = "delivery", form = PartForm(), shipTemplate = template }));
        var id = (long)made["id"]!;
        Assert.Equal($"{template}|2.00|Courier Australia-wide", (string?)await api.Database.RunAsync(
            "select ship_template || '|' || ship_combine || '|' || (shipping->0->>'label') from lots where id = $1", id));
        var opened = await Json(await client.GetAsync(At($"/api/listings?id={id}")));
        Assert.Equal(template, (long)opened["shipTemplate"]!);
        Assert.Equal(15, Js.Number(opened["form"]!["shipping"]![0]!["cost"]));
        // its shipping changed there: off it, and its combined shipping with it
        await Post(client, "/api/listings", new { op = "save", id, step = "delivery", form = PartForm([new { label = "Own courier", cost = 25 }]), shipTemplate = (long?)null });
        Assert.Equal("|Own courier|t", (string?)await api.Database.RunAsync(
            "select coalesce(ship_template::text, '') || '|' || (shipping->0->>'label') || '|' || case when ship_combine is null then 't' else 'f' end from lots where id = $1", id));
        Assert.Null((await Json(await client.GetAsync(At($"/api/listings?id={id}"))))["shipTemplate"]);
        // a form that says nothing of a template (the apps') leaves the listing as it is
        await Post(client, "/api/listings", new { op = "save", id, step = "delivery", form = PartForm(Courier), shipTemplate = template });
        await Post(client, "/api/listings", new { op = "save", id, step = "delivery", form = PartForm(Courier) });
        Assert.Equal(template, (long)(await api.Database.RunAsync("select ship_template from lots where id = $1", id))!);

        // the template changed: the listing changes with it; the page counts it
        saved = await Json(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { id = template, name = "Courier parcel", shipping = new[] { new { label = "Courier Australia-wide", cost = 18 } }, ship_per = "order", combine = 0 } }));
        Assert.Equal((1, 0), ((int)saved["changed"]!, (int)saved["kept"]!));
        Assert.Equal("18|order|0.00", (string?)await api.Database.RunAsync("select (shipping->0->>'cost') || '|' || ship_per || '|' || ship_combine from lots where id = $1", id));
        var page = await Json(await client.GetAsync(At("/api/seller/shipping-templates?listings=1")));
        Assert.Equal(1, (int)page["templates"]![0]!["listings"]!);
        var mine = Assert.Single(page["listings"]!.AsArray());
        Assert.Equal((id, true, template), ((long)mine!["id"]!, (bool)mine["can"]!, (long)mine["template"]!));

        // on another template by the page, then deleted: the listing keeps its shipping
        var free = (long)(await Json(await Post(client, "/api/seller/shipping-templates", new { op = "save", template = new { name = "Free shipping", ship_free = true } })))["id"]!;
        var applied = await Json(await Post(client, "/api/seller/shipping-templates", new { op = "apply", id = free, lots = new[] { id, 999999999 } }));
        Assert.Equal((1, 1), ((int)applied["applied"]!, (int)applied["kept"]!));
        Assert.Equal($"{free}|t", (string?)await api.Database.RunAsync("select ship_template || '|' || case when ship_free then 't' else 'f' end from lots where id = $1", id));
        Assert.Equal("Choose the listings to use it on.", await ErrorOf(await Post(client, "/api/seller/shipping-templates", new { op = "apply", id = free, lots = Array.Empty<long>() })));
        var other = Signed(api.CreateClient(), await MemberAsync("xan.templates@example.com"), "xan.templates@example.com");
        Assert.Equal("We couldn't find that template.", await ErrorOf(await Post(other, "/api/seller/shipping-templates", new { op = "delete", id = free })));
        var deleted = await Json(await Post(client, "/api/seller/shipping-templates", new { op = "delete", id = free }));
        Assert.Equal(1, (int)deleted["listings"]!);
        Assert.Equal("|t", (string?)await api.Database.RunAsync("select coalesce(ship_template::text, '') || '|' || case when ship_free then 't' else 'f' end from lots where id = $1", id));
    }

    /// <summary>
    /// A business member's shipping options follow its listings' rule (migration 116): never saying buyers have no refunds,
    /// returns, warranty or guarantees, or that it's sold as is ("no returns for change of mind" is fine); a private seller's
    /// template isn't checked.
    /// </summary>
    [Fact]
    public async Task ABusinesssTemplateNeverSaysItsBuyersHaveNoRights()
    {
        var owner = await MemberAsync("tia.words@example.com", business: true);
        var shop = Signed(api.CreateClient(), owner, "tia.words@example.com");
        var person = Signed(api.CreateClient(), await MemberAsync("pat.words@example.com"), "pat.words@example.com");
        object Parcels(string label) => new { op = "save", template = new { name = "Parcels", shipping = new[] { new { label = "Brisbane metro", cost = 8 }, new { label, cost = 15 } } } };
        Assert.Equal(ListItem.ListingWord("rights", "shipping options"), await ErrorOf(await Post(shop, "/api/seller/shipping-templates", Parcels("Courier, no returns"))));
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from shipping_templates where seller_id = $1", owner))!);
        Assert.Equal(HttpStatusCode.OK, (await Post(shop, "/api/seller/shipping-templates", Parcels("Courier (no returns for change of mind)"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(person, "/api/seller/shipping-templates", Parcels("Courier, sold as is"))).StatusCode);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // A stock file's row naming one, combined shipping as a buyer buys, and a business's success fee on the shipping
    // -----------------------------------------------------------------------------------------------------------------

    private const string PartsHead = "Stock number,Category,Part type,Title,Description,Brand,Model,Condition,Buy now price,Qty,Pick up,Shipping,Shipping template\n";

    private static string Part(string stock, string price, string shipping, string template, string title = "Bosch alternator 12V 90A") =>
        $"{stock},Car parts,Engine,\"{title}\",\"Tested and working. Fits a HiLux from 2005 to 2015.\",Toyota,HiLux,Used,{price},5,Yes,\"{shipping}\",{template}\n";

    private static readonly string[] AllAcks = ["stock", "price", "duties", "true", "handover"];

    /// <summary>A template's delivery times (migration 93): one for each shipping cost, and one too few.</summary>
    private static readonly string[] CourierTimes = ["2-5", "1-2"];
    private static readonly string[] OneTime = ["2-5"];

    [Fact]
    public async Task AFileNamesATemplateAndBuyersCombineShipping()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await MemberAsync("tia.parts@example.com", business: true);
        var client = Signed(host.CreateClient(), owner, "tia.parts@example.com");
        var slug = "tia-" + Guid.NewGuid().ToString("N")[..10];
        var store = (long)(await Json(await Post(client, "/api/stores", new { slug, name = "Tia Parts" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/dealer/stock-upload",
            new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);
        var template = (long)(await Json(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier parcel", shipping = CourierTo, ship_per = "item", combine = 3, handling = 2, cutoff = "14:00", times = CourierTimes } })))["id"]!;
        // its delivery times are checked in the database's words (migration 93), and with them where each delivers to (migration 94)
        Assert.Equal("Choose how long delivery takes for each shipping option.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier times", shipping = CourierTo, handling = 2, cutoff = "14:00", times = OneTime } })));
        Assert.Equal("Choose where each shipping option delivers to.", await ErrorOf(await Post(client, "/api/seller/shipping-templates",
            new { op = "save", template = new { name = "Courier times", shipping = Courier, handling = 2, cutoff = "14:00", times = CourierTimes } })));

        // by its own column, by name in the shipping (the reference site's bulk listing tool), and one the business hasn't got
        var file = PartsHead + Part("P1", "100", "", "Courier parcel") + Part("P2", "60", "courier  PARCEL", "", "Narva spotlights, pair") + Part("P3", "80", "", "Pallet");
        var check = await Json(await Post(client, "/api/dealer/stock-upload", new { op = "check", text = file }));
        Assert.Equal((2, 1), ((int)check["checked"]!["add"]!, (int)check["checked"]!["problems"]!));
        Assert.Equal(Stock.Words("noTemplate", ("name", "Pallet")), (string?)check["problems"]![0]!["why"]);
        var view = await Json(await Post(client, "/api/dealer/stock-upload", new { op = "import", text = file, name = "parts.csv" }));
        Assert.Equal(2, (int)view["result"]!["added"]!);
        long Lot(string r) => (long)api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = $2 and status = 'live'", owner, r).Result!;
        var p1 = Lot("P1");
        var p2 = Lot("P2");
        foreach (var p in new[] { p1, p2 })
            Assert.Equal($"{template}|3.00|2|business", (string?)await api.Database.RunAsync(
                "select ship_template || '|' || ship_combine || '|' || jsonb_array_length(shipping) || '|' || seller_type from lots where id = $1", p));
        // the same file again changes nothing; on another template by the file, it's a change
        check = await Json(await Post(client, "/api/dealer/stock-upload", new { op = "check", text = PartsHead + Part("P1", "100", "", "Courier parcel") }));
        Assert.Equal((0, 1), ((int)check["checked"]!["change"]!, (int)check["checked"]!["same"]!));

        // combined shipping: only once there's another purchase from the seller on its way
        var buyer = await MemberAsync("bea.buys@example.com");
        var bea = api.MemberClient(buyer, "bea.buys@example.com");
        var bundle = JsonNode.Parse(await api.CreateClient().GetStringAsync(At($"/api/lots/{p2}")))!;
        Assert.Contains(bundle["delivery"]!.AsArray(), (c) => (string?)c!["key"] == "combine" && Js.Number(c["cost"]) == 3);
        Assert.Equal(3, Js.Number(bundle["lot"]!["ship_combine"]));
        // each shipped way with its delivery time and the estimated delivery if it's paid now (migration 93)
        var courier = bundle["delivery"]!.AsArray().First((c) => (string?)c!["key"] == "ship:0")!;
        Assert.Equal("[2,5]", courier["days"]!.ToJsonString());
        Assert.Equal((string?)await api.Database.RunAsync("select to_char(ship_add_days(ship_sent_by(now(), 2, '14:00', 'QLD'), 5, 'QLD'), 'YYYY-MM-DD')"), (string?)courier["arrive"]![1]);
        Assert.Equal(2, Js.Number(bundle["lot"]!["ship_handling"]));
        // and where each delivers to (migration 94): the listing's shipping, its choices and its search card carry it
        Assert.Equal("AU,QLD", string.Join(",", bundle["lot"]!["shipping"]!.AsArray().Select((o) => (string?)o!["to"])));
        Assert.Equal("QLD", (string?)bundle["delivery"]!.AsArray().First((c) => (string?)c!["key"] == "ship:1")!["to"]);
        var card = JsonNode.Parse(await api.CreateClient().GetStringAsync(At("/api/lots/search?q=narva")))!["lots"]!.AsArray().First((l) => Js.Number(l!["id"]) == p2)!;
        Assert.Equal("AU,QLD", string.Join(",", card["shipping"]!.AsArray().Select((o) => (string?)o!["to"])));
        Assert.Equal("[\"2-5\",\"1-2\"]", card["ship_times"]!.ToJsonString());
        // Brisbane metro goes only to an address in Queensland
        var sydney = new { name = "Bea Buyer", line1 = "3 Example Rd", suburb = "Newtown", state = "NSW", postcode = "2042" };
        Assert.Equal("That shipping option only delivers to Queensland.", await ErrorOf(await Post(bea, "/api/buy-now", new { lotId = p1, quantity = 1, delivery = "ship:1", shipTo = sydney })));
        Assert.Equal("Combined shipping is only for an item sent with another you've bought from this seller and haven't paid for yet.",
            await ErrorOf(await Post(bea, "/api/buy-now", new { lotId = p2, quantity = 1, delivery = "combine" })));
        var address = new { name = "Bea Buyer", line1 = "12 Example St", suburb = "Paddington", state = "QLD", postcode = "4064" };
        var first = (string)(await Json(await Post(bea, "/api/buy-now", new { lotId = p1, quantity = 2, delivery = "ship:0", shipTo = address })))["invoiceId"]!;
        var me = JsonNode.Parse(await bea.GetStringAsync(At($"/api/lots/{p2}/me")))!["state"]!["combine"]!;
        Assert.Equal((first, "12 Example St"), ((string?)me["invoice"], (string?)me["ship_to"]!["line1"]));
        var res = await Post(bea, "/api/buy-now", new { lotId = p2, quantity = 2, delivery = "combine" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var second = (string)(await Json(res))["invoiceId"]!;
        Assert.Equal("combine|6.00|12 Example St", (string?)await api.Database.RunAsync(
            "select (delivery->>'kind') || '|' || shipping || '|' || (ship_to->>'line1') from invoices where id = $1::uuid", second));
        var told = (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'won' order by created_at desc limit 1", buyer);
        Assert.StartsWith("You've bought 2 × Narva spotlights, pair. Pay the seller $126 ($120 plus $6 combined shipping) directly by bank transfer by ", told, StringComparison.Ordinal);
        Assert.EndsWith("they send it with your other purchase, to the address you gave.", told, StringComparison.Ordinal);

        // sending it (migration 93): only once it's paid; confirming sets the day it's sent by, then it's marked sent with its tracking
        Assert.Equal("Confirm the payment's in your account first, and send it only once it is.", await ErrorOf(await Post(client, "/api/seller/sale",
            new { action = "sent", invoiceId = first, courier = "Australia Post" })));
        await api.Database.RunAsync("update invoices set status = 'deposit_paid' where id = $1::uuid and status <> 'paid'", first);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/seller/sale", new { action = "confirm_paid", invoiceId = first })).StatusCode);
        Assert.Equal("t", (string?)await api.Database.RunAsync("select (send_by = ship_sent_by(now(), 2, '14:00', 'QLD'))::text::char from invoices where id = $1::uuid", first));
        Assert.Equal("Give the courier's name in up to 40 letters and numbers.", await ErrorOf(await Post(client, "/api/seller/sale",
            new { action = "sent", invoiceId = first, courier = "Aus Post!!" })));
        var sent = await Json(await Post(client, "/api/seller/sale", new { action = "sent", invoiceId = first, courier = "Australia Post", number = "33 ABC 1234" }));
        Assert.Equal(("33ABC1234", "Australia Post"), ((string?)sent["sale"]!["sent_number"], (string?)sent["sale"]!["sent_courier"]));
        Assert.Equal("Sent: the Bosch alternator 12V 90A", (string?)await api.Database.RunAsync(
            "select title from notifications where user_id = $1 and title like 'Sent:%' order by created_at desc limit 1", buyer));
        Assert.Contains("33ABC1234", await bea.GetStringAsync(At($"/api/purchases/{first}")), StringComparison.Ordinal);

        // the Free shipping filter (the reference site's): none of these ship free, and its chip says so
        var found = JsonNode.Parse(await api.CreateClient().GetStringAsync(At("/api/lots/search?free=1&q=narva")))!;
        Assert.Empty(found["lots"]!.AsArray());
        Assert.Contains(found["chips"]!.AsArray(), (c) => (string?)c![0] == "free" && (string?)c[1] == "Free shipping");

        // a business's success fee: on the price and the shipping it chose (9.9% of $200 and $30; of $120 and $6)
        Assert.Equal("-22.77", (string?)await api.Database.RunAsync("select amount::text from balance_entries where invoice_id = $1::uuid and kind = 'success_fee'", first));
        Assert.Equal("-12.47", (string?)await api.Database.RunAsync("select amount::text from balance_entries where invoice_id = $1::uuid and kind = 'success_fee'", second));
    }
}
