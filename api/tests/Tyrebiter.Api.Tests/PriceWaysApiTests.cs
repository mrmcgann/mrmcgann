using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// How an asking price shows (migration 164): a dealer with a package lists plus GST, with the full price always beside it, or
/// with its price on application for something new; nobody else can; a stock file or dealer software says it the way dealers
/// write it, and a price that isn't the whole of what a buyer pays is refused, never listed as if it were; and one with no
/// price comes last however prices are sorted, and in no price range.
/// </summary>
[Collection("api")]
public sealed class PriceWaysApiTests(ApiFactory api)
{
    private static int mobiles;

    private static readonly string[] AllAcks = ["stock", "price", "duties", "true", "handover"];
    private static readonly string[] Three = [PriceWays.Asking, PriceWays.PlusGst, PriceWays.Application];
    private static readonly string[] NoGst = [PriceWays.Asking, PriceWays.Application];
    private static readonly string[] StockOnly = ["stock"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, bool business, bool gst)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Gwen', last_name = 'Price', mobile = $2, mobile_verified = true, id_status = 'verified', authenticated_at = now(),
              company_name = case when $3 then 'Saltbush Trucks Pty Ltd' end, abn = case when $3 then '51824753556' end, gst_registered = $4
            where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 640000:D6}", business, gst);
        return id;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Reading a dealer's file
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public void APriceIsReadTheWayDealersWriteIt()
    {
        static (string?, decimal?, bool) Read(string cell) => Stock.Price(cell) is var p ? (p.Way, p.Amount, p.More) : default;
        foreach (var plain in new[] { "52990", "$52,990", "52,990.00", "$52 990", "$52,990 drive away", "Drive away $52,990", "AUD 52990", "$52,990 inc. on road costs", "52990 with no govt charges" })
            Assert.Equal((null, 52990m, false), Read(plain));
        foreach (var poa in new[] { "POA", "p.o.a.", "Price on application", "PRICE ON REQUEST", "Contact us for price" })
            Assert.Equal((PriceWays.Application, null, false), Read(poa));
        foreach (var plus in new[] { "$45,000 + GST", "$45,000+GST", "45000 ex GST", "$45,000 (ex. GST)", "45,000 plus gst", "$45,000 excl. GST", "$45 000 + GST", "$45k + GST", "$45,000 + 10% GST", "$45,000 drive away + GST", "45000 exGST" })
            Assert.Equal((PriceWays.PlusGst, 45000m, false), Read(plus));
        foreach (var with in new[] { "$49,500 inc GST", "49,500 GST included", "$49,500 including GST, drive away", "$49,500 including GST and on road costs" })
            Assert.Equal((PriceWays.Asking, 49500m, false), Read(with));
        // more to pay than it says
        foreach (var more in new[] { "$45,000 + ORC", "$45,000 plus on road costs", "$45,000+", "45,000 excl. charges", "$45,000 EGC", "$45,000 + GST + ORC", "$49,500 inc GST + on road costs", "$45,000 ORC", "45000 ex" })
            Assert.True(Stock.Price(more).More, more);
        foreach (var none in new[] { "TBA", "", "sold", "0", "$0" }) Assert.Equal((null, null, false), Read(none));
    }

    private const string Head = "Stock No,Category,Body,Make,Model,Year,Price,Price ex GST,Condition,Description,Registered\n";

    private static string Row(string reference, string price, string ex = "", string condition = "", string category = "Truck", string body = "Tipper") =>
        $"{reference},{category},{body},Isuzu,FRR 110-240,2027,\"{price}\",\"{ex}\",{condition},Factory tipper body with a towbar and toolbox.,No\n";

    private static (ListItem.Form Form, string? Problem) One(string row, string[] ways, JsonObject? current = null)
    {
        var (file, problem) = Stock.Read(Head + row);
        Assert.Null(problem);
        var place = new JsonObject { ["suburb"] = "Yatala", ["state"] = "QLD", ["postcode"] = "4207" };
        var form = Stock.Form(file!.Rows[0], current, place, null, ways);
        return (form, Stock.Problem(file.Rows[0], form, null, false, ways));
    }

    private static (string?, string?, string?, string?) Said((ListItem.Form Form, string? Problem) r) =>
        (r.Form.S("price_type"), r.Form.S("asking_price"), r.Form.S("price_before_gst"), r.Problem);

    [Fact]
    public void ARowsPriceIsTheWholeOneOrItsRefused()
    {
        // plus GST: from the Price column, from its own, or both, when they're the same price
        Assert.Equal((PriceWays.PlusGst, "49500", "45000", null), Said(One(Row("T1", "$45,000 + GST"), Three)));
        Assert.Equal((PriceWays.PlusGst, "49500", "45000", null), Said(One(Row("T1", "", "45000"), Three)));
        Assert.Equal((PriceWays.PlusGst, "49500", "45000", null), Said(One(Row("T1", "$49,500", "$45,000.00"), Three)));
        // cents before GST: the full price to the dollar, and what shows before it
        Assert.Equal((PriceWays.PlusGst, "50000", "45454", null), Said(One(Row("T1", "", "45454.55"), Three)));
        Assert.Equal((PriceWays.PlusGst, "50000", "45454", null), Said(One(Row("T1", "50000", "45454.55"), Three)));
        // the full price
        Assert.Equal((PriceWays.Asking, "49500", "", null), Said(One(Row("T1", "49500"), Three)));
        Assert.Equal((PriceWays.Asking, "49500", "", null), Said(One(Row("T1", "$49,500 inc GST"), Three)));
        // never a price before GST as if it were the full one
        Assert.Equal(Stock.Words("priceMatch", ("ex", "$45,000"), ("full", "$49,500")), One(Row("T1", "45000", "45000"), Three).Problem);
        Assert.Equal(Stock.Words("priceMatch", ("ex", "$45,000"), ("full", "$49,500")), One(Row("T1", "$45,000 + GST", "46000"), Three).Problem);
        Assert.Equal(Stock.Words("priceMore"), One(Row("T1", "$45,000 + on road costs"), Three).Problem);
        Assert.Equal(Stock.Words("priceGst"), One(Row("T1", "$45,000 + GST"), NoGst).Problem);
        Assert.Equal(Stock.Words("priceFull"), One(Row("T1", "$45,000 + GST", category: "Car", body: "Sedan"), Three).Problem);
        Assert.Equal(Stock.Words("priceFull"), One(Row("T1", "", "45000", category: "Boat", body: "Runabout"), Three).Problem);
        // a price before GST beside the full one, where it can't show: the full price, as it always was
        Assert.Equal((PriceWays.Asking, "49500", "", null), Said(One(Row("T1", "49500", "45000", category: "Car", body: "Sedan"), Three)));
        Assert.Equal((PriceWays.Asking, "49500", "", null), Said(One(Row("T1", "49500", "45000"), NoGst)));
        // on application: something new, of a kind that's built to order
        var poa = One(Row("T1", "POA", condition: "New"), Three);
        Assert.Equal((PriceWays.Application, "", "", null), Said(poa));
        var row = ListItem.ListingRow(poa.Form);
        Assert.Equal(("poa", null, 0d, "new"), ((string?)row["price_type"], (string?)row["asking_price"], Js.Number(row["start_price"]), (string?)row["condition"]));
        foreach (var no in new[] { Row("T1", "POA"), Row("T1", "POA", condition: "Used"), Row("T1", "POA", condition: "New", category: "Car", body: "Sedan") })
            Assert.Equal(Stock.Words("poaNew"), One(no, Three).Problem);
        Assert.Equal("Set the asking price.", One(Row("T1", ""), Three).Problem);
        Assert.Equal("Set the asking price.", One(Row("T1", "TBA"), Three).Problem);
        // new is only said of one with no price: a used truck's row never marks it new
        Assert.Null((string?)ListItem.ListingRow(One(Row("T1", "49500", condition: "New"), Three).Form)["condition"]);

        // a listing that's up: a number is the full price of one shown plus GST, and gives one on application its price
        var plus = ListItem.FormFromRow(ListItem.ListingRow(One(Row("T1", "$45,000 + GST"), Three).Form));
        Assert.Equal((PriceWays.PlusGst, "55000", "50000", null), Said(One(Row("T1", "55000"), Three, plus)));
        Assert.Equal((PriceWays.Asking, "55000", "", null), Said(One(Row("T1", "55000 inc GST"), Three, plus)));
        Assert.Equal((PriceWays.PlusGst, "49500", "45000", null), Said(One(Row("T1", ""), Three, plus)));
        Assert.Equal((PriceWays.Asking, "49500", "", null), Said(One(Row("T1", "49500"), Three, ListItem.FormFromRow(row))));
        Assert.Equal(["Price"], Stock.Changed(ListItem.ListingRow(new ListItem.Form(plus)), ListItem.ListingRow(One(Row("T1", "49500 inc GST"), Three, plus).Form)));
        // a file needs one price column or the other
        Assert.Equal("noPriceColumn", Stock.Read("Stock No,Make\nT1,Isuzu\n").Problem);
        Assert.Null(Stock.Read("Stock No,Make,Price ex GST\nT1,Isuzu,45000\n").Problem);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // A dealer's listings
    // -----------------------------------------------------------------------------------------------------------------

    private static object Draft(string category, string kind, object? price = null, string? type = null, string? before = null, string condition = "", string registration = "unregistered") => new
    {
        category, kind, title = "2027 Isuzu FRR 110-240 tipper", make = "Isuzu", model = "FRR 110-240", year = "2027", registration, condition, sale = "classified",
        description = "Factory tipper body with a towbar and a toolbox. Ready to work.", suburb = "Yatala", state = "QLD", postcode = "4207", pickup = "allowed",
        asking_price = price ?? "", price_type = type, price_before_gst = before ?? "",
    };

    [Fact]
    public async Task ADealersPriceShowsPlusGstOrOnApplicationAndNobodyElses()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var anon = host.CreateClient();
        var tag = Guid.NewGuid().ToString("N")[..8];
        var dealer = await MemberAsync($"ways-{tag}@example.com", business: true, gst: true);
        var person = await MemberAsync($"ways-p-{tag}@example.com", business: false, gst: false);
        var client = Signed(host.CreateClient(), dealer, $"ways-{tag}@example.com");
        var personal = Signed(host.CreateClient(), person, $"ways-p-{tag}@example.com");
        Task<HttpResponseMessage> Save(HttpClient c, object form, long? id = null, string step = "price", string op = "save") =>
            c.PostAsJsonAsync(At("/api/listings"), new { op, id, step, form });
        async Task<JsonObject> Mine(HttpClient c, long id) => await Json(await c.GetAsync(At($"/api/listings?id={id}")));
        async Task<JsonObject> Lot(long id)
        {
            host.Services.GetRequiredService<PublicCache>().Forget($"lot:{id}");
            return (await Json(await anon.GetAsync(At($"/api/lots/{id}"))));
        }

        // without a dealer package it's the full price, for a business or a person, and the form says what it takes
        Assert.Equal(PriceWays.Error("package"), await Error(await Save(personal, Draft("trucks", "tipper", type: "poa", condition: "new"))));
        Assert.Equal(PriceWays.Error("package"), await Error(await Save(client, Draft("trucks", "tipper", type: "plus_gst", before: "45000"))));
        var private_ = (long)(await Json(await Save(personal, Draft("trucks", "tipper", "49500"))))["id"]!;
        Assert.Equal([PriceWays.Asking], (await Mine(personal, private_))["priceWays"]!.AsArray().Select((x) => (string)x!));

        // a store on show with a dealer package (any level): all three
        var slug = "ways-" + tag;
        var store = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Saltbush Trucks", dealer_licence = "3402222", dealer_licence_state = "QLD" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        await api.Database.RunAsync("update store_private set licence_checked_at = now() where store_id = $1", store);
        Assert.Equal("set", (string?)(await Json(await client.PostAsJsonAsync(At("/api/stores/plan"), new { plan = "lite", limit = 10 })))["when"]);
        Assert.True((bool)(await Json(await client.PostAsJsonAsync(At("/api/stores/subscribe"), new { })))["live"]!);
        var made = await Json(await Save(client, Draft("trucks", "tipper", type: "plus_gst", before: "45,000")));
        var draft = (long)made["id"]!;
        var mine = await Mine(client, draft);
        Assert.Equal(Three, mine["priceWays"]!.AsArray().Select((x) => (string)x!));
        Assert.Equal((PriceWays.PlusGst, "45000", "49500"), ((string?)mine["form"]!["price_type"], (string?)mine["form"]!["price_before_gst"], (string?)mine["form"]!["asking_price"]));
        Assert.Equal("49500|plus_gst|49500", (string?)await api.Database.RunAsync("select concat_ws('|', trim_scale(asking_price), price_type, trim_scale(start_price)) from lots where id = $1", draft));
        // on application is only for something new that's never been registered, and only what's built to order
        Assert.Equal(PriceWays.Error("isNew"), await Error(await Save(client, Draft("trucks", "tipper", type: "poa"), draft)));
        Assert.Equal(PriceWays.Error("poaFor"), await Error(await Save(client, Draft("cars", "ute", type: "poa", condition: "new"), draft)));
        Assert.Equal(PriceWays.Error("plusFor"), await Error(await Save(client, Draft("boats", "tinny", type: "plus_gst", before: "45000"), draft)));
        Assert.Equal(PriceWays.Error("missing"), await Error(await Save(client, Draft("trucks", "tipper", type: "plus_gst"), draft)));
        // a business that isn't registered for GST has no price before it
        await api.Database.RunAsync("update profiles set gst_registered = false where id = $1", dealer);
        Assert.Equal(PriceWays.Error("gst"), await Error(await Save(client, Draft("boats", "tinny", type: "plus_gst", before: "45000"), null)));
        await api.Database.RunAsync("update profiles set gst_registered = true where id = $1", dealer);
        await client.PostAsJsonAsync(At("/api/listings"), new { op = "delete", id = draft });

        // from a stock file: each as its row says, one that isn't the whole price left out with why
        Task<HttpResponseMessage> Act(object body) => client.PostAsJsonAsync(At("/api/dealer/stock-upload"), body);
        Assert.Null((await Json(await Act(new { op = "settings", gst = true, suburb = "Yatala", state = "QLD", postcode = "4207", removeMissing = true, acks = AllAcks })))["cant"]);
        var text = Head + Row("W1", "49500") + Row("W2", "$45,000 + GST") + Row("W3", "POA", condition: "New") + Row("W4", "$45,000 + ORC") + Row("W5", "60000") + Row("W6", "POA");
        var view = await Json(await Act(new { op = "import", text, name = "trucks.csv" }));
        Assert.Equal(4, (int)view["result"]!["added"]!);
        var why = view["problems"]!.AsArray().Where((p) => p!["note"] is null).ToDictionary((p) => (string)p!["ref"]!, (p) => (string?)p!["why"]);
        Assert.Equal((2, Stock.Words("priceMore"), Stock.Words("poaNew")), (why.Count, why["W4"], why["W6"]));
        async Task<long> Of(string reference) => (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = $2 order by id desc limit 1", dealer, reference))!;
        long w1 = await Of("W1"), w2 = await Of("W2"), w3 = await Of("W3"), w5 = await Of("W5");
        Assert.Equal("asking:49500:49500:,plus_gst:49500:49500:,poa::0:new,asking:60000:60000:", (string?)await api.Database.RunAsync(
            "select string_agg(concat(price_type, ':', trim_scale(asking_price), ':', trim_scale(start_price), ':', condition), ',' order by stock_ref) from lots where seller_id = $1 and status = 'live'", dealer));

        // what buyers get: the full price whichever way it shows, or none
        var lot2 = (await Lot(w2))["lot"]!;
        Assert.Equal(("plus_gst", 49500d), ((string?)lot2["price_type"], Js.Number(lot2["asking_price"])));
        var bundle3 = await Lot(w3);
        Assert.Equal(("poa", null, null), ((string?)bundle3["lot"]!["price_type"], (string?)bundle3["lot"]!["asking_price"], bundle3["finance"]));
        // sorted by price, one with none is last both ways; and it's in no price range
        async Task<long[]> Search(string q)
        {
            var found = await Json(await anon.GetAsync(At($"/api/lots/search?cat=trucks&make=Isuzu&{q}")));
            long[] ours = [w1, w2, w3, w5];
            return [.. found["lots"]!.AsArray().Select((l) => (long)l!["id"]!).Where((id) => ours.Contains(id))];
        }
        var dear = await Search("sort=price_desc");
        var cheap = await Search("sort=price");
        Assert.Equal((4, w5, w3, w3), (dear.Length, dear[0], dear[^1], cheap[^1]));
        Assert.Equal([w1, w2, w5], (await Search("min=1")).Order());
        Assert.Equal([w1, w2], (await Search("max=50000")).Order());

        // the seller changes how a live one shows: a price to plus GST and back, and one on application gets its price
        var form = (await Mine(client, w1))["form"]!.AsObject();
        form["price_type"] = "plus_gst";
        form["price_before_gst"] = "50000";
        Assert.True((bool)(await Json(await Save(client, form, w1, op: "edit")))["ok"]!);
        Assert.Equal("plus_gst|55000|55000", (string?)await api.Database.RunAsync("select concat_ws('|', price_type, trim_scale(asking_price), trim_scale(start_price)) from lots where id = $1", w1));
        form = (await Mine(client, w3))["form"]!.AsObject();
        Assert.Equal(("poa", "new", ""), ((string?)form["price_type"], (string?)form["condition"], (string?)form["asking_price"]));
        form["price_type"] = "asking";
        form["asking_price"] = "61500";
        Assert.True((bool)(await Json(await Save(client, form, w3, op: "edit")))["ok"]!);
        Assert.Equal("asking|61500", (string?)await api.Database.RunAsync("select concat_ws('|', price_type, trim_scale(asking_price), condition) from lots where id = $1", w3));
        // and it takes something new to go back
        form["price_type"] = "poa";
        form["condition"] = "";
        Assert.Equal(PriceWays.Error("isNew"), await Error(await Save(client, form, w3, op: "edit")));
        form["condition"] = "new";
        Assert.True((bool)(await Json(await Save(client, form, w3, op: "edit")))["ok"]!);

        // the same file again changes nothing it doesn't say: W1 keeps showing plus GST with the file's own price
        view = await Json(await Act(new { op = "import", text = Head + Row("W1", "49500") + Row("W2", "$46,000 + GST") + Row("W3", "POA", condition: "New") + Row("W5", "60000"), name = "trucks.csv" }));
        Assert.Equal((0, 2), ((int?)view["result"]!["added"] ?? 0, (int)view["result"]!["changed"]!));
        Assert.Equal("plus_gst:49500,plus_gst:50600,poa:,asking:60000", (string?)await api.Database.RunAsync(
            "select string_agg(concat(price_type, ':', trim_scale(asking_price)), ',' order by stock_ref) from lots where seller_id = $1 and status = 'live'", dealer));

        // dealer software: the same, one listing at a time
        var link = (await Json(await client.PostAsJsonAsync(At("/api/dealer/software"), new { op = "connect", name = "YardDesk", scopes = StockOnly })))["made"]!;
        var token = await Json(await anon.PostAsync(At("/api/partner/token"), new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials", ["client_id"] = (string)link["client_id"]!, ["client_secret"] = (string)link["secret"]!,
        })));
        var software = host.CreateClient();
        software.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", (string)token["access_token"]!);
        var put = await software.PutAsJsonAsync(At("/api/partner/v1/stock/W2"), new { price_before_gst = 47000 });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        var doc = (await Json(await software.GetAsync(At("/api/partner/v1/stock/W2"))));
        Assert.Equal(("plus_gst", 51700d, 47000d), ((string?)doc["price_type"], Js.Number(doc["price"]), Js.Number(doc["price_before_gst"])));
        put = await software.PutAsJsonAsync(At("/api/partner/v1/stock/W5"), new { asking_price = "POA" });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, Stock.Words("poaNew")), (put.StatusCode, await Error(put)));
        doc = await Json(await software.GetAsync(At("/api/partner/v1/stock/W3")));
        Assert.Equal(("poa", null, null), ((string?)doc["price_type"], (string?)doc["price"], (string?)doc["price_before_gst"]));

        // one that's up keeps the way it shows when the package ends its store; it can't be chosen again
        await api.Database.RunAsync("update stores set paid_until = now() - interval '9 days' where id = $1", store);
        Assert.Equal([PriceWays.Asking, PriceWays.PlusGst], (await Mine(client, w2))["priceWays"]!.AsArray().Select((x) => (string)x!));
        Assert.Equal([PriceWays.Asking], (await Mine(client, w5))["priceWays"]!.AsArray().Select((x) => (string)x!));
    }
}
