using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Addresses on the internet as a test wants them: each one's answer, and what was asked for.</summary>
internal sealed class FakeWeb : IWebFetch
{
    public ConcurrentDictionary<string, WebFile> Files { get; } = new(StringComparer.Ordinal);
    public ConcurrentQueue<string> Asked { get; } = new();

    public Task<WebFile> GetAsync(string url, long maxBytes, CancellationToken cancel = default)
    {
        Asked.Enqueue(url);
        return Task.FromResult(Files.TryGetValue(url, out var f) ? f : WebFile.Failed("status"));
    }
}

/// <summary>
/// Stock uploads and dealer feeds (migration 77): reading a dealer's file (its columns by any name dealer software gives
/// them, its cells as dealer software writes them), the stock settings and declarations, the check, bringing a file in
/// (added, changed, taken down; a package with no room; a stock number taken down by hand), photos from their addresses,
/// a feed's key, and the guard on a feed that leaves out most of its listings. The fetcher's own rules too.
/// </summary>
[Collection("api")]
public sealed class StockUploadApiTests(ApiFactory api)
{
    private static int mobiles;

    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAQEAAAEBCAIAAAABAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(At(path), body);

    private async Task<Guid> DealerAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Stella', last_name = 'Stock', mobile = $2, mobile_verified = true,
              company_name = 'Stella Motors Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 800000:D6}");
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    /// <summary>A business's store, approved, its licence checked, on a Lite package of 10 listings, its first month paid (test mode).</summary>
    private async Task<long> PackageAsync(HttpClient client)
    {
        var slug = "stella-" + Guid.NewGuid().ToString("N")[..10];
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug, name = "Stella Motors", dealer_licence = "3402222", dealer_licence_state = "QLD" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", id);
        await api.Database.RunAsync("update store_private set licence_checked_at = now() where store_id = $1", id);
        Assert.Equal("set", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "lite", limit = 10 })))["when"]);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        return id;
    }

    private static readonly string[] AllAcks = ["stock", "price", "duties", "true", "handover"];
    private static readonly string[] OneAck = ["stock"];

    private const string Head = "Stock No,Make,Model,Variant,Year,Body Type,Odometer,Transmission,Fuel Type,Drive Away Price,Price,Comments,Registered,Image URL 1,Image URL 2\n";

    private static string Row(string stock, string price, string model = "HiLux", string body = "Dual Cab Utility", string comments = "One owner, full service history, new tyres and a tow bar.",
        string photo1 = "", string photo2 = "", string registered = "No") =>
        $"{stock},Toyota,{model},SR5,2019,{body},\"84,500 km\",Automatic,Diesel,\"${price}\",1,\"{comments}\",{registered},{photo1},{photo2}\n";

    private Task<HttpResponseMessage> Act(HttpClient client, object body) => Post(client, "/api/dealer/stock-upload", body);

    // -----------------------------------------------------------------------------------------------------------------
    // Reading a file
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public void AFileIsReadByTheNamesDealerSoftwareGivesItsColumns()
    {
        var (file, problem) = Stock.Read("\uFEFFStock #;Category;Body Style;Make;Model;Year;KMs;Engine Size;Price;Drive Away Price;Description;State;Photo 2;Photo 1;Rego;Rego Expiry\r\n"
            + "B-17;Utes & 4x4;;Ford;Ranger;06/2021;\"12,000\";3.2L;$1;\"$49,990.00\";\"Tidy, one owner; full history.\";Queensland;http://img.example/b17-2.jpg;https://img.example/b17-1.jpg https://img.example/b17-1b.jpg;ABC123;31/08/2027\r\n");
        Assert.Null(problem);
        var row = Assert.Single(file!.Rows);
        Assert.Equal((2, "B-17"), (row.Line, row.Ref));
        // photos by their numbers, then each cell's in order; http asked for as https
        Assert.Equal(["https://img.example/b17-1.jpg", "https://img.example/b17-1b.jpg", "https://img.example/b17-2.jpg"], row.Photos);
        var f = Stock.Form(row, null, new JsonObject { ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009" });
        // "Utes & 4x4" is a car, a ute; the drive-away price wins over a plain price; litres are cc; the state by name
        Assert.Equal(("cars", "ute", "49990", "2021", "3200", "QLD"), (f.S("category"), f.S("kind"), f.S("asking_price"), f.S("year"), f.S("engine_cc"), f.S("state")));
        Assert.Equal(("registered", "ABC123", "2027-08-31", "Eagle Farm", "4009"), (f.S("registration"), f.S("rego_plate"), f.S("rego_expiry"), f.S("suburb"), f.S("postcode")));
        Assert.Equal("2021 Ford Ranger", f.S("title"));
        Assert.True(f.Asking);
        Assert.Null(Stock.Problem(row, f));
        Assert.Equal("classified", (string?)ListItem.ListingRow(f)["method"]);

        // a file that can't be read says why
        Assert.Equal("empty", Stock.Read("  \n").Problem);
        Assert.Equal("noHead", Stock.Read("a,b,c\n1,2,3\n").Problem);
        Assert.Equal("noRefColumn", Stock.Read("Make,Price\nToyota,1\n").Problem);
        Assert.Equal("noPriceColumn", Stock.Read("Stock number,Make\n1,Toyota\n").Problem);
        Assert.Equal("notCsv", Stock.Read("PK\u0003\u0004 a spreadsheet").Problem);
        Assert.Equal("empty", Stock.Read("Stock number,Price\n").Problem);
        Assert.Equal("tooMany", Stock.Read("Stock number,Price\n" + string.Concat(Enumerable.Range(0, Stock.Limits.Rows + 1).Select((n) => $"{n},1\n"))).Problem);
        Assert.Equal("Add a Stock number column: it's how we match each row to its listing.", Stock.Words("noRefColumn"));

        // a row's own problems, in List an item's words
        var (two, _) = Stock.Read("Stock number,Make,Year,Body style,Price,Description,Suburb,State,Postcode\n,Toyota,2019,Sedan,9000,Nice car with a few marks,Rocklea,QLD,4106\nC2,Toyota,2019,Spaceship,9000,Call 0400 000 000 for details,Rocklea,QLD,4106\n");
        Assert.Equal(Stock.Words("noRef"), Stock.Problem(two!.Rows[0], Stock.Form(two.Rows[0], null, null)));
        Assert.Equal(Stock.Words("noKind"), Stock.Problem(two.Rows[1], Stock.Form(two.Rows[1], null, null)));
    }

    [Fact]
    public void AVehiclesRowGivesItsVinAndTheStateItsRegisteredIn()
    {
        const string Words = "One owner with a full service history.";
        var (file, _) = Stock.Read("Stock number,Category,Body style,Make,Model,Year,Price,Description,Registered,Rego,Registration State,VIN Number\n"
            + $"V1,Cars,SUV,Mazda,CX-5,2015,15000,{Words},,abc 12d,New South Wales,\n"
            + $"V2,Cars,SUV,Mazda,CX-5,2015,15000,{Words},No,,,jm0 ke1072a0123456\n"
            + $"V3,Cars,SUV,Mazda,CX-5,2015,15000,{Words},No,,,Unknown\n"
            + $"V4,Cars,SUV,Mazda,CX-5,2015,15000,{Words},No,,,\n"
            + $"V5,Boats & marine,Runabout,Quintrex,Dart,2015,9000,{Words},,,,\n");
        var place = new JsonObject { ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009" };
        var forms = file!.Rows.Select((r) => Stock.Form(r, null, place)).ToList();
        var row = ListItem.ListingRow(forms[0]);
        // registered in New South Wales, and for sale in Queensland; its plate and VIN as the records have them
        Assert.Equal(("registered", "ABC12D", "NSW", "QLD"), ((string?)row["registration"], (string?)row["rego_plate"], (string?)row["rego_state"], (string?)row["state"]));
        Assert.Equal("JM0KE1072A0123456", (string?)ListItem.ListingRow(forms[1])["vin"]);
        Assert.Null(ListItem.ListingRow(forms[2])["vin"]);
        // while background checks are on (migration 157), one that can't have one is listed all the same, and says why
        JsonArray Plan(bool on) => StockImport.Decide(file, new JsonObject { ["settings"] = place.DeepClone(), ["package"] = true, ["limit"] = 10, ["used"] = 0, ["checks"] = on }, [], [], false, false,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())["problems"]!.AsArray();
        Assert.Empty(Plan(false));
        Assert.Equal([$"V3|{Stock.Words("background.vin")}|true", $"V4|{Stock.Words("background.none")}|true"], Plan(true).Select((p) => $"{p!["ref"]}|{p["why"]}|{p["note"]}"));
        // a change to a listing says which column changed
        Assert.Equal(["Rego state", "VIN"], Stock.Changed(ListItem.ListingRow(forms[0]), ListItem.ListingRow(new ListItem.Form(JsonNode.Parse(new JsonObject(forms[0].Values.Select((kv) =>
            KeyValuePair.Create(kv.Key, kv.Key == "rego_state" ? "VIC" : kv.Key == "vin" ? "JM0KE1072A0123456" : kv.Value?.DeepClone()))).ToJsonString())!.AsObject()))).Order());
    }

    [Fact]
    public void TheFetcherOnlyReachesThePublicInternet()
    {
        foreach (var ok in new[] { "https://img.example.com/a.jpg", "https://photos.dealer.com.au/u4521/1.jpg?w=1200" })
            Assert.True(GuardedWebFetch.AddressOk(ok, out _), ok);
        foreach (var bad in new[] { "http://img.example.com/a.jpg", "https://127.0.0.1/a.jpg", "https://[::1]/a.jpg", "https://user:pw@img.example.com/a.jpg",
                     "https://img.example.com:8443/a.jpg", "https://localhost/a.jpg", "https://metadata.google.internal/computeMetadata/v1/", "ftp://img.example.com/a.jpg",
                     "https://printer.local/a.jpg", "not an address" })
            Assert.False(GuardedWebFetch.AddressOk(bad, out _), bad);
        foreach (var ip in new[] { "8.8.8.8", "203.2.218.214", "2404:6800:4006:80a::2004" })
            Assert.True(GuardedWebFetch.Public(IPAddress.Parse(ip)), ip);
        foreach (var ip in new[] { "10.1.2.3", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1",
                     "255.255.255.255", "198.18.0.1", "192.0.2.1", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "2002:a00:1::1", "2001::1" })
            Assert.False(GuardedWebFetch.Public(IPAddress.Parse(ip)), ip);
    }

    /// <summary>A server that answers at once and sends what it's given; "stalls" is one that then says nothing more.</summary>
    private sealed class Sends(byte[] bytes, bool stalls) : HttpMessageHandler
    {
        private sealed class Stalled(byte[] bytes) : MemoryStream(bytes, writable: false)
        {
            public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
            {
                if (Position < Length) return await base.ReadAsync(buffer, cancellationToken);
                await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken);
                return 0;
            }
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = stalls ? new StreamContent(new Stalled(bytes)) : new ByteArrayContent(bytes) });
    }

    /// <summary>HttpClient's own time limit ends with the headers: ours is on all of it, or a server that stops part way holds up the clock.</summary>
    [Fact]
    public async Task AServerThatStopsPartWayIsGivenUpOn()
    {
        byte[] some = [1, 2, 3, 4];
        using (var web = new GuardedWebFetch("Tests/1.0", new Sends(some, stalls: true), TimeSpan.FromMilliseconds(200)))
            Assert.Equal((null, "unreachable"), ((object?)(await web.GetAsync("https://img.example.com/a.jpg", 100).WaitAsync(TimeSpan.FromSeconds(30))).Bytes, (await web.GetAsync("https://img.example.com/a.jpg", 100)).Problem));
        using (var shop = new GuardedShopWeb("Tests/1.0", new Sends(some, stalls: true), TimeSpan.FromMilliseconds(200)))
            Assert.Equal("unreachable", (await shop.SendAsync(new ShopCall(HttpMethod.Get, "https://shop.example.com/products")).WaitAsync(TimeSpan.FromSeconds(30))).Problem);
        // one that sends all of it is read, up to the most it can be
        using var whole = new GuardedWebFetch("Tests/1.0", new Sends(some, stalls: false), TimeSpan.FromSeconds(30));
        Assert.Equal(some, (await whole.GetAsync("https://img.example.com/a.jpg", 4)).Bytes);
        Assert.Equal("too_big", (await whole.GetAsync("https://img.example.com/a.jpg", 3)).Problem);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The stock upload, start to finish
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task ADealerLoadsItsStockAndItsFeedKeepsItUpToDate()
    {
        var web = new FakeWeb();
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:TestMode", "true");
            b.ConfigureTestServices((s) =>
            {
                s.AddSingleton<IWebFetch>(web);
                s.AddSingleton<IMediaStore>(media);
            });
        });
        var stock = host.Services.GetRequiredService<StockImport>();
        // a file writes List an item's columns and nothing else: the database's list is the API's
        Assert.Equal(ListItem.ListingRow(ListItem.Form.From(null)).Select((kv) => kv.Key).Order(StringComparer.Ordinal),
            ((string)(await api.Database.RunAsync("select array_to_string(stock_row_columns(), ',')"))!).Split(',').Order(StringComparer.Ordinal));
        var owner = await DealerAsync("stock-dealer@example.com");
        var client = Signed(host.CreateClient(), owner, "stock-dealer@example.com");

        // signed out, and without a store
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.CreateClient().GetAsync(At("/api/dealer/stock-upload"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(At("/api/dealer/stock-upload"))).StatusCode);
        var store = await PackageAsync(client);

        // the settings first: GST and the declarations
        var home = await Json(await client.GetAsync(At("/api/dealer/stock-upload")));
        Assert.Equal(("gst", true, "lite", 10, 0), ((string?)home["cant"], (bool)home["package"]!, (string?)home["tier"], (int)home["limit"]!, (int)home["used"]!));
        Assert.Equal(Stock.Words("cant.gst"), (string?)home["cantWords"]);
        Assert.Equal("Say whether your business is registered for GST.", (string?)(await Json(await Act(client, new { op = "settings" })))["error"]);
        Assert.Equal("Add the suburb, state and postcode where your stock is (or leave all three empty).",
            (string?)(await Json(await Act(client, new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "40" })))["error"]);
        Assert.Equal("Tick each declaration to accept it.",
            (string?)(await Json(await Act(client, new { op = "settings", gst = true, acks = OneAck })))["error"]);
        Assert.Equal(Stock.Words("feed.badUrl"),
            (string?)(await Json(await Act(client, new { op = "settings", gst = true, feedUrl = "https://10.0.0.1/stock.csv" })))["error"]);
        var settings = await Json(await Act(client, new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", removeMissing = true, acks = AllAcks }));
        Assert.Null(settings["cant"]);
        Assert.Equal(("Eagle Farm", true, ListItem.TermsVersion), ((string?)settings["settings"]!["suburb"], (bool)settings["settings"]!["gst"]!, (string?)settings["settings"]!["acks_version"]));

        // the check: what it would do, changing nothing
        const string P1 = "https://photos.stella.example/u1-1.jpg";
        const string P2 = "https://photos.stella.example/u1-2.jpg";
        web.Files[P1] = new WebFile(Png, "image/png", null);
        var first = Head
            + Row("U1", "52990", photo1: P1, photo2: P2)
            + Row("U2", "38990", model: "Corolla", body: "Hatchback 5dr")
            + Row("U3", "21990", comments: "Ring Sam on 0400 000 000 any time")
            + Row("U1", "1000")
            // no price
            + "U5,Toyota,Camry,,2018,Sedan,,,,,,Low kilometres and a full service history.,No,,\n";
        var check = await Json(await Act(client, new { op = "check", text = first }));
        var c = check["checked"]!;
        Assert.Equal((5, 2, 0, 3), ((int)c["rows"]!, (int)c["add"]!, (int)c["change"]!, (int)c["problems"]!));
        Assert.Null(check["actions"]);
        var why = check["problems"]!.AsArray().ToDictionary((p) => (int)p!["n"]!, (p) => (string?)p!["why"]);
        Assert.Equal("Leave phone numbers, emails and websites out of the description: buyers ask through Tyrebiter.", why[4]);
        Assert.Equal(Stock.Words("sameRef", ("row", "2")), why[5]);
        Assert.Equal("Set the asking price.", why[6]);
        Assert.Equal(["U1", "U2"], check["lists"]!["add"]!.AsArray().Select((a) => (string)a!["ref"]!));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from lots where seller_id = $1", owner));

        // brought in: the one without photos is live at once, the other once its photos are in
        var view = await Json(await Act(client, new { op = "import", text = first, name = "stock.csv" }));
        Assert.Equal(("done", 2, 2), ((string?)view["status"], (int)view["result"]!["added"]!, (int)view["photos"]!["waiting"]!));
        var u2 = (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = 'U2'", owner))!;
        Assert.Equal("live|classified|38990|2019 Toyota Corolla SR5|hatch|lite|inc", (string?)await api.Database.RunAsync(
            "select concat_ws('|', status, method, trim_scale(asking_price), title, kind, dealer_tier, gst_status) from lots where id = $1", u2));
        Assert.Equal("stock-" + ListItem.TermsVersion + "|stock,price,duties,true,handover", (string?)await api.Database.RunAsync(
            "select version || '|' || array_to_string(acknowledgements, ',') from seller_agreements where lot_id = $1", u2));
        var u1 = (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = 'U1'", owner))!;
        Assert.Equal("draft", (string?)await api.Database.RunAsync("select status from lots where id = $1", u1));
        Assert.Equal(2L, await api.Database.RunAsync("select dealer_used($1)::bigint", owner));

        // its photos: one brought in, cleaned and kept; one that couldn't be (tried three times), said why; then it's live
        for (var attempt = 0; attempt < 30 && (string?)await api.Database.RunAsync("select status from lots where id = $1", u1) != "live"; attempt++)
        {
            await api.Database.RunAsync("update stock_photos set lease_until = null, tries = greatest(tries, 3) where lot_id = $1 and status = 'waiting'", u1);
            await stock.PhotosAsync(TimeSpan.FromSeconds(20));
            await Task.Delay(100);
        }
        Assert.Equal("live", (string?)await api.Database.RunAsync("select status from lots where id = $1", u1));
        Assert.Equal(P1, (string?)await api.Database.RunAsync("select source_url from lot_photos where lot_id = $1", u1));
        Assert.Contains(media.Stored.Keys, (k) => k.StartsWith($"{ListingsEndpoints.PhotoFolder}/{u1}/", StringComparison.Ordinal));
        var done = await Json(await client.GetAsync(At($"/api/dealer/stock-upload/{(long)view["id"]!}")));
        var failed = Assert.Single(done["photos"]!["failed"]!.AsArray());
        Assert.Equal((P2, Stock.Words("photo.status")), ((string?)failed!["url"], (string?)failed["why"]));
        Assert.Contains(P1, web.Asked);

        // the next file: a new price, one gone (taken down: chosen for this file), one new
        var second = Head + Row("U1", "51990", photo1: P1, photo2: P2) + Row("U6", "29990", model: "RAV4", body: "SUV");
        check = await Json(await Act(client, new { op = "check", text = second, removeMissing = true }));
        Assert.Equal((1, 1, 1), ((int)check["checked"]!["add"]!, (int)check["checked"]!["change"]!, (int)check["checked"]!["down"]!));
        Assert.Equal(["Price"], check["lists"]!["change"]![0]!["what"]!.AsArray().Select((w) => (string)w!));
        view = await Json(await Act(client, new { op = "import", text = second, removeMissing = true }));
        Assert.Equal((1, 1, 1), ((int)view["result"]!["added"]!, (int)view["result"]!["changed"]!, (int)view["result"]!["down"]!));
        Assert.Equal("51990", (string?)await api.Database.RunAsync("select trim_scale(asking_price)::text from lots where id = $1", u1));
        Assert.Equal("cancelled|Not in the stock file|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', l.status, p.withdrawn_reason, case when l.stock_ended is not null then 't' else 'f' end) from lots l join lot_private p on p.lot_id = l.id where l.id = $1", u2));
        // the same file again changes nothing
        check = await Json(await Act(client, new { op = "check", text = second, removeMissing = true }));
        Assert.Equal((0, 0, 2), ((int)check["checked"]!["add"]!, (int)check["checked"]!["change"]!, (int)check["checked"]!["same"]!));

        // one taken down by hand isn't listed again by a file; one a file took down is
        var u6 = (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = 'U6'", owner))!;
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/seller/sale", new { action = "end", lotId = u6, reason = "sold" })).StatusCode);
        check = await Json(await Act(client, new { op = "check", text = second + Row("U2", "37990", model: "Corolla", body: "Hatchback") }));
        Assert.Equal(1, (int)check["checked"]!["add"]!);
        Assert.Equal("U2", (string?)check["lists"]!["add"]![0]!["ref"]);
        Assert.StartsWith("You marked it sold on ", (string?)check["problems"]!.AsArray().Single((p) => (string?)p!["ref"] == "U6")!["why"], StringComparison.Ordinal);

        // a package with no room left: the rows after wait for the next file
        await api.Database.RunAsync("update store_private set listing_limit = 1 where store_id = $1", store);
        check = await Json(await Act(client, new { op = "check", text = second + Row("U7", "19990", model: "Yaris", body: "Hatchback") }));
        Assert.Equal((0, 1), ((int)check["checked"]!["add"]!, (int)check["checked"]!["full"]!));
        view = await Json(await Act(client, new { op = "import", text = second + Row("U7", "19990", model: "Yaris", body: "Hatchback") }));
        Assert.Equal(1, (int)view["result"]!["full"]!);
        Assert.Contains(view["problems"]!.AsArray(), (p) => (string?)p!["ref"] == "U7" && (string?)p["why"] == Stock.Words("full"));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from lots where seller_id = $1 and stock_ref = 'U7'", owner));
        await api.Database.RunAsync("update store_private set listing_limit = 10 where store_id = $1", store);

        // the feed: a key shown once, its file sent by the dealer's software
        var key = (string)(await Json(await Act(client, new { op = "key" })))["key"]!;
        Assert.StartsWith("tbf_", key, StringComparison.Ordinal);
        Assert.Equal(key[^4..], (string?)(await Json(await client.GetAsync(At("/api/dealer/stock-upload"))))["settings"]!["key_hint"]);
        var software = host.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await software.PostAsync(At("/api/feeds/stock"), new StringContent(second, Encoding.UTF8, "text/csv"))).StatusCode);
        software.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", "tbf_" + new string('x', 43));
        Assert.Equal(HttpStatusCode.Unauthorized, (await software.PostAsync(At("/api/feeds/stock"), new StringContent(second, Encoding.UTF8, "text/csv"))).StatusCode);
        software.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", key);
        var fed = await software.PostAsync(At("/api/feeds/stock"), new StringContent(second + Row("U8", "24990", model: "Camry", body: "Sedan"), Encoding.UTF8, "text/csv"));
        Assert.Equal(HttpStatusCode.OK, fed.StatusCode);
        var fedView = await Json(fed);
        Assert.Equal(("push", 1), ((string?)fedView["source"], (int)fedView["result"]!["added"]!));

        // a feed that leaves out most of its listings takes none down
        for (var n = 0; n < 6; n++) await Act(client, new { op = "import", text = Head + Row($"M{n}", "15990", model: "Echo", body: "Hatchback") });
        var open = (long)(await api.Database.RunAsync("select count(*) from lots where seller_id = $1 and stock_ref is not null and status = 'live'", owner))!;
        fed = await software.PostAsync(At("/api/feeds/stock"), new StringContent(Head + Row("U1", "51990", photo1: P1, photo2: P2), Encoding.UTF8, "text/csv"));
        var guarded = await Json(fed);
        Assert.Equal(0, (int?)guarded["result"]!["down"] ?? 0);
        Assert.Contains(guarded["problems"]!.AsArray(), (p) => ((string?)p!["why"] ?? "").StartsWith("Your feed left out ", StringComparison.Ordinal));
        Assert.Equal(open, await api.Database.RunAsync("select count(*) from lots where seller_id = $1 and stock_ref is not null and status = 'live'", owner));

        // the latest files, and the stock list shows each listing's stock number
        home = await Json(await client.GetAsync(At("/api/dealer/stock-upload")));
        Assert.True(home["imports"]!.AsArray().Count >= 5);
        var list = await Json(await client.GetAsync(At("/api/dealer/stock?days=7")));
        Assert.Contains(list["stock"]!.AsArray(), (r) => (string?)r!["stock_ref"] == "U1");

        // a feed kept at an address: the clock reads it each hour (as its own file, nothing taken down unless chosen), and
        // says why when it can't
        const string FeedAt = "https://feeds.stella.example/stock.csv";
        web.Files[FeedAt] = new WebFile(Encoding.UTF8.GetBytes(Head + Row("U1", "51990", photo1: P1, photo2: P2) + Row("U9", "17990", model: "Yaris", body: "Hatchback")), "text/csv", null);
        settings = await Json(await Act(client, new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", removeMissing = false, feedUrl = FeedAt }));
        Assert.Equal((FeedAt, false), ((string?)settings["settings"]!["feed_url"], (bool)settings["settings"]!["remove_missing"]!));
        // (while our team has other companies' software shut out, nobody's file is read: it's still due the moment it's opened)
        await api.Database.RunAsync("insert into settings (key, value) values ('doors', '{\"software\": {}}') on conflict (key) do update set value = settings.value || excluded.value");
        Assert.Equal(0, await stock.PullAsync(TimeSpan.FromSeconds(30)));
        await api.Database.RunAsync("update settings set value = value - 'software' where key = 'doors'");
        Assert.Equal(1, await stock.PullAsync(TimeSpan.FromSeconds(30)));
        Assert.Equal("pull|stock.csv|1|done", (string?)await api.Database.RunAsync(
            "select concat_ws('|', source, file_name, result->>'added', status) from stock_imports where store_id = $1 order by id desc limit 1", store));
        Assert.Equal(1L, await api.Database.RunAsync("select count(*) from lots where seller_id = $1 and stock_ref = 'U9' and status = 'live'", owner));
        Assert.Equal(0, await stock.PullAsync(TimeSpan.FromSeconds(30)));
        web.Files.TryRemove(FeedAt, out _);
        await api.Database.RunAsync("update stock_feeds set pulled_at = now() - interval '2 hours' where store_id = $1", store);
        Assert.Equal(0, await stock.PullAsync(TimeSpan.FromSeconds(30)));
        Assert.Equal(Stock.Words("feed.pullFailed", ("why", Stock.Words("feed.why.status"))),
            (string?)(await Json(await client.GetAsync(At("/api/dealer/stock-upload"))))["settings"]!["pull_problem"]);

        // a key taken away
        await Act(client, new { op = "key-remove" });
        Assert.Equal(HttpStatusCode.Unauthorized, (await software.PostAsync(At("/api/feeds/stock"), new StringContent(second, Encoding.UTF8, "text/csv"))).StatusCode);
    }

    [Fact]
    public async Task OnlyAStoreOnShowLoadsStock()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await DealerAsync("stock-noplan@example.com");
        var client = Signed(host.CreateClient(), owner, "stock-noplan@example.com");
        var slug = "noplan-" + Guid.NewGuid().ToString("N")[..10];
        await Post(client, "/api/stores", new { slug, name = "No Plan Motors", dealer_licence = "3403333", dealer_licence_state = "QLD" });
        var home = await Json(await client.GetAsync(At("/api/dealer/stock-upload")));
        Assert.Equal(("not_live", false, false), ((string?)home["cant"], (bool)home["live"]!, (bool)home["package"]!));
        var res = await Act(client, new { op = "check", text = Head + Row("U1", "52990") });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal(Stock.Words("cant.not_live"), (string?)(await Json(res))["error"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(client, new { op = "key" })).StatusCode);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Car parts and car stereos (migration 91): Buy Now only, the way the reference site's bulk listing tool takes a seller's products
    // -----------------------------------------------------------------------------------------------------------------

    private const string PartsHead = "Stock number,Category,Part type,Title,Description,Brand,Model,Condition,Buy now price,Qty,Pick up,Shipping,Shipping per item,Year,Kilometres\n";

    private static string Part(string stock, string price, string qty, string title = "Bosch alternator 12V 90A", string category = "Car parts", string type = "Engine",
        string condition = "Used", string pickup = "Yes", string shipping = "15=Courier Australia-wide; 8=Brisbane metro", string perItem = "No") =>
        $"{stock},{category},{type},{title},\"Tested and working, with a three month warranty from us. Fits a HiLux from 2005 to 2015.\",Toyota,HiLux,{condition},\"{price}\",{qty},{pickup},\"{shipping}\",{perItem},,\n";

    [Fact]
    public void APartsRowIsReadTheWayABulkListingFileWritesIt()
    {
        // shipping: each cost and what it is, either way round, up to 10; Free, None, or empty (or Later) for after the sale
        var s = Stock.Shipping("15=Courier Australia-wide; Brisbane metro=8.50|Pick-up point: $0")!;
        Assert.Equal([("Courier Australia-wide", 15d), ("Brisbane metro", 8.5d), ("Pick-up point", 0d)], s.Costs);
        Assert.Equal((false, false), (s.Free, s.Later));
        Assert.Equal((true, false, 0), (Stock.Shipping("Free shipping")!.Free, Stock.Shipping("Free shipping")!.Later, Stock.Shipping("Free shipping")!.Costs.Count));
        Assert.Equal((false, true), (Stock.Shipping("")!.Free, Stock.Shipping("")!.Later));
        Assert.True(Stock.Shipping("TBC")!.Later);
        Assert.Equal((false, false, 0), (Stock.Shipping("None")!.Free, Stock.Shipping("None")!.Later, Stock.Shipping("None")!.Costs.Count));
        Assert.Equal(("Shipping Australia-wide", 12d), Assert.Single(Stock.Shipping("$12")!.Costs));
        Assert.Null(Stock.Shipping("Courier"));
        Assert.Null(Stock.Shipping("15=20"));
        Assert.Null(Stock.Shipping(string.Join(";", Enumerable.Range(1, 11).Select((n) => $"{n}=Zone {n}"))));
        // condition, pick-up and how many, as dealer software writes them
        Assert.Equal(("new", "new", "used", null), (Stock.Condition("Brand new", true), Stock.Condition("Yes", true), Stock.Condition("Second hand", true), Stock.Condition("mint", true)));
        Assert.Equal(("allowed", "none", "must", "must", null), (Stock.Pickup("Yes"), Stock.Pickup("No"), Stock.Pickup("Pick up only"), Stock.Pickup("Only"), Stock.Pickup("maybe")));
        Assert.Equal((12d, 0d, null), (Stock.Quantity("12 units"), Stock.Quantity("0"), Stock.Quantity("-2")));

        // a part's row: Buy Now only, its price for one, how many, its condition, pick-up and shipping, run as long as a listing can
        var (file, problem) = Stock.Read(PartsHead + Part("P1", "$35", "5") + Part("P2", "289", "2", "Pioneer head unit with Apple CarPlay", "Car audio", "Head unit", "New", "Only", "")
            + Part("P3", "$89.50", "3") + Part("P4", "12", "-2") + Part("P5", "640", "1", shipping: "Courier") + Part("P6", "640", "1", pickup: "Sometimes"));
        Assert.Null(problem);
        var place = new JsonObject { ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009" };
        var f = Stock.Form(file!.Rows[0], null, place);
        Assert.Equal(("car-parts", "engine", "buynow", "35", "5", "used"), (f.S("category"), f.S("kind"), f.S("sale"), f.S("buy_now"), f.S("quantity"), f.S("condition")));
        Assert.Equal(("allowed", "order", Plans.RunDaysMax.ToString(System.Globalization.CultureInfo.InvariantCulture)), (f.S("pickup"), f.S("ship_per"), f.S("run_days")));
        Assert.Null(Stock.Problem(file.Rows[0], f));
        var row = ListItem.ListingRow(f);
        Assert.Equal(("buynow", 35d, 5d), ((string?)row["method"], Js.Number(row["buy_now_price"]), Js.Number(row["quantity"])));
        Assert.Equal(2, row["shipping"]!.AsArray().Count);
        // a car stereo picked up only: no shipping to choose
        var stereo = Stock.Form(file.Rows[1], null, place);
        Assert.Equal(("car-stereos", "head-unit", "new", "must"), (stereo.S("category"), stereo.S("kind"), stereo.S("condition"), stereo.S("pickup")));
        Assert.Null(Stock.Problem(file.Rows[1], stereo));
        Assert.False((bool)ListItem.ListingRow(stereo)["ship_arrange"]!);
        // what's wrong with the rest, in words
        Assert.Equal(Stock.Words("wholeDollars"), Stock.Problem(file.Rows[2], Stock.Form(file.Rows[2], null, place)));
        Assert.StartsWith("Say how many you've got", Stock.Problem(file.Rows[3], Stock.Form(file.Rows[3], null, place)), StringComparison.Ordinal);
        Assert.Equal(Stock.Words("badShipping"), Stock.Problem(file.Rows[4], Stock.Form(file.Rows[4], null, place)));
        Assert.Equal(Stock.Words("badPickup"), Stock.Problem(file.Rows[5], Stock.Form(file.Rows[5], null, place)));
    }

    /// <summary>A business's store on show with no dealer package (the store on its own): approved and paid for (test mode).</summary>
    private async Task<long> StoreOnShowAsync(HttpClient client)
    {
        var slug = "parts-" + Guid.NewGuid().ToString("N")[..10];
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug, name = "Pia Parts" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", id);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        return id;
    }

    [Fact]
    public async Task APartsBusinessListsItsPartsFromAFileWithoutAPackage()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await DealerAsync("stock-parts@example.com");
        var client = Signed(host.CreateClient(), owner, "stock-parts@example.com");
        await StoreOnShowAsync(client);
        var home = await Json(await client.GetAsync(At("/api/dealer/stock-upload")));
        Assert.Equal(("gst", true, false), ((string?)home["cant"], (bool)home["live"]!, (bool)home["package"]!));
        Assert.Equal(HttpStatusCode.OK, (await Act(client, new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);

        // the check: parts listed free with no package; anything else needs one; a row's own problems
        var car = "C1,Cars,Ute,,\"One owner, full service history, new tyres and a tow bar.\",Toyota,HiLux,,52990,,,,,2019,84500\n";
        var first = PartsHead + Part("P1", "$35", "5") + Part("P2", "289", "2", "Pioneer head unit with Apple CarPlay", "Car audio", "Head unit", "New", "Only", "")
            + Part("P3", "640", "1", "Set of four 17 inch alloy wheels", "Wheels and tyres", "", "Used", "No", "Free") + Part("P4", "$89.50", "3") + car;
        var check = await Json(await Act(client, new { op = "check", text = first }));
        var c = check["checked"]!;
        Assert.Equal((5, 3, 2, 0), ((int)c["rows"]!, (int)c["add"]!, (int)c["problems"]!, (int)c["full"]!));
        var why = check["problems"]!.AsArray().ToDictionary((p) => (string)p!["ref"]!, (p) => (string?)p!["why"]);
        Assert.Equal((Stock.Words("wholeDollars"), Stock.Words("needPackage")), (why["P4"], why["C1"]));

        // brought in: live straight away, Buy Now only, free
        var view = await Json(await Act(client, new { op = "import", text = first, name = "parts.csv" }));
        Assert.Equal(("done", 3), ((string?)view["status"], (int)view["result"]!["added"]!));
        long Lot(string r) => (long)api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = $2 and status = 'live'", owner, r).Result!;
        var p1 = Lot("P1");
        Assert.Equal("buynow|35|5|used|allowed|order|[{\"cost\": 15, \"label\": \"Courier Australia-wide\"}, {\"cost\": 8, \"label\": \"Brisbane metro\"}]|credit:0", (string?)await api.Database.RunAsync(
            "select concat_ws('|', method, trim_scale(buy_now_price), quantity, condition, pickup, ship_per, shipping::text, (select string_agg(kind || ':' || amount::int, ',') from listing_fees where lot_id = lots.id)) from lots where id = $1", p1));
        Assert.Equal("car-stereos|head-unit|must|f", (string?)await api.Database.RunAsync(
            "select concat_ws('|', category, kind, pickup, case when ship_arrange then 't' else 'f' end) from lots where id = $1", Lot("P2")));
        Assert.Equal("wheels-tyres|none|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', kind, pickup, case when ship_free then 't' else 'f' end) from lots where id = $1", Lot("P3")));

        // two sold: the next file's quantity is how many are left; 0 takes one down; one with no sales changes as it says
        await api.Database.RunAsync("update lots set quantity_sold = 2 where id = $1", p1);
        var p2 = Lot("P2");
        var p3 = Lot("P3");
        var second = PartsHead + Part("P1", "$35", "4") + Part("P2", "289", "0", "Pioneer head unit with Apple CarPlay", "Car audio", "Head unit", "New", "Only", "")
            + Part("P3", "600", "1", "Set of four 17 inch alloy wheels", "Wheels and tyres", "", "Used", "No", "Free");
        check = await Json(await Act(client, new { op = "check", text = second }));
        Assert.Equal((2, 1, 0), ((int)check["checked"]!["change"]!, (int)check["checked"]!["down"]!, (int)check["checked"]!["problems"]!));
        Assert.Equal(["Quantity"], check["lists"]!["change"]!.AsArray().Single((l) => (string?)l!["ref"] == "P1")!["what"]!.AsArray().Select((w) => (string)w!));
        Assert.Equal("stock", (string?)check["lists"]!["down"]![0]!["why"]);
        view = await Json(await Act(client, new { op = "import", text = second }));
        Assert.Equal((2, 1), ((int)view["result"]!["changed"]!, (int)view["result"]!["down"]!));
        Assert.Equal("6|2", (string?)await api.Database.RunAsync("select quantity || '|' || quantity_sold from lots where id = $1", p1));
        Assert.Equal("cancelled|Out of stock", (string?)await api.Database.RunAsync(
            "select l.status || '|' || p.withdrawn_reason from lots l join lot_private p on p.lot_id = l.id where l.id = $1", p2));
        Assert.Equal("600", (string?)await api.Database.RunAsync("select trim_scale(buy_now_price)::text from lots where id = $1", p3));

        // once some have sold, the rest stays as buyers saw it: a new price alone is refused; with a new quantity, a note
        check = await Json(await Act(client, new { op = "check", text = PartsHead + Part("P1", "30", "4") }));
        Assert.Equal((0, 1), ((int)check["checked"]!["change"]!, (int)check["checked"]!["problems"]!));
        Assert.Equal(Stock.Words("soldLocked"), (string?)check["problems"]![0]!["why"]);
        check = await Json(await Act(client, new { op = "check", text = PartsHead + Part("P1", "30", "5") }));
        Assert.Equal((1, 0, 1), ((int)check["checked"]!["change"]!, (int)check["checked"]!["problems"]!, (int)check["checked"]!["notes"]!));
        Assert.Equal((Stock.Words("soldStays"), true), ((string?)check["problems"]![0]!["why"], (bool)check["problems"]![0]!["note"]!));
        view = await Json(await Act(client, new { op = "import", text = PartsHead + Part("P1", "30", "5") }));
        Assert.Equal("7|35", (string?)await api.Database.RunAsync("select quantity || '|' || trim_scale(buy_now_price) from lots where id = $1", p1));
        Assert.Contains(view["problems"]!.AsArray(), (p) => (bool?)p!["note"] == true);
        Assert.Equal(0, (int)(await Json(await client.GetAsync(At("/api/dealer/stock-upload"))))["imports"]![0]!["problems"]!);
        check = await Json(await Act(client, new { op = "check", text = PartsHead + Part("P1", "30", "999") }));
        Assert.Equal(Stock.Words("soldMax", ("sold", "2"), ("left", "998")), (string?)check["problems"]![0]!["why"]);

        // back in stock: listed again
        view = await Json(await Act(client, new { op = "import", text = PartsHead + Part("P2", "289", "3", "Pioneer head unit with Apple CarPlay", "Car audio", "Head unit", "New", "Only", "") }));
        Assert.Equal(1, (int)view["result"]!["added"]!);
        Assert.NotEqual(p2, Lot("P2"));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // A listing's video from the file (migration 126)
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task AFilesVideoIsCheckedWithYouTubeAndAnEmptyCellTakesOffOnlyTheFilesOwn()
    {
        var youtube = new FakeVideoCheck();
        youtube.Says["PrivateVid1"] = VideoState.Not;
        using var host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:TestMode", "true");
            b.ConfigureTestServices((s) => s.AddSingleton<IVideoCheck>(youtube));
        });
        var owner = await DealerAsync("stock-video@example.com");
        var client = Signed(host.CreateClient(), owner, "stock-video@example.com");
        await PackageAsync(client);
        await Act(client, new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", removeMissing = false, acks = AllAcks });

        // the reference site's bulk listing tool column (youtube_video_key) with its key code; one that isn't YouTube's; one YouTube won't
        // play on other sites; none
        const string VideoHead = "Stock No,Make,Model,Variant,Year,Body Type,Drive Away Price,Comments,Registered,youtube_video_key\n";
        static string Car(string stock, string model, string video) =>
            $"{stock},Toyota,{model},SR5,2019,Sedan,\"$21,990\",\"One owner, full service history, new tyres.\",No,{video}\n";
        var file = VideoHead + Car("Y1", "Camry", "v=dQw4w9WgXcQ") + Car("Y2", "Corolla", "https://vimeo.com/123456789")
            + Car("Y3", "Yaris", "https://youtu.be/PrivateVid1?si=x") + Car("Y4", "Aurion", "");
        var check = await Json(await Act(client, new { op = "check", text = file }));
        Assert.Equal((4, 0, 1), ((int)check["checked"]!["add"]!, (int)check["checked"]!["problems"]!, (int)check["checked"]!["notes"]!));
        Assert.Equal(("Y2", Stock.Words("video.bad"), true), ((string?)check["problems"]![0]!["ref"], (string?)check["problems"]![0]!["why"], (bool)check["problems"]![0]!["note"]!));
        var view = await Json(await Act(client, new { op = "import", text = file, name = "videos.csv" }));
        Assert.Equal(4, (int)view["result"]!["added"]!);
        Dictionary<string, string?> Notes(JsonObject v) => v["problems"]!.AsArray().Where((p) => (bool?)p!["note"] == true).ToDictionary((p) => (string)p!["ref"]!, (p) => (string?)p!["why"]);
        Assert.Equal(Stock.Words("video.bad"), Notes(view)["Y2"]);
        Assert.Equal(Stock.Words("video.cantPlay"), Notes(view)["Y3"]);
        Assert.Contains("PrivateVid1", youtube.Asked);
        async Task<string?> Video(string stock) =>
            (string?)await api.Database.RunAsync("select coalesce(youtube, '') || '|' || coalesce(stock_youtube, '') from lots where seller_id = $1 and stock_ref = $2", owner, stock);
        Assert.Equal(("dQw4w9WgXcQ|dQw4w9WgXcQ", "|", "|", "|"), (await Video("Y1"), await Video("Y2"), await Video("Y3"), await Video("Y4")));
        var y1 = (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = 'Y1'", owner))!;
        var y4 = (long)(await api.Database.RunAsync("select id from lots where seller_id = $1 and stock_ref = 'Y4'", owner))!;
        Assert.Equal("dQw4w9WgXcQ", (string?)(await Json(await host.CreateClient().GetAsync(At($"/api/lots/{y1}"))))["lot"]!["youtube"]);

        // one added on Tyrebiter
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/listings/video", new { lotId = y4, video = "https://youtu.be/HandAdded_1" })).StatusCode);

        // the next file: another video for Y1 (said as what changed); Y3's still can't play (a note, and nothing changed);
        // Y4's empty cell leaves the one added on Tyrebiter
        file = VideoHead + Car("Y1", "Camry", "https://www.youtube.com/watch?v=aBcDeFgHiJ_") + Car("Y2", "Corolla", "https://vimeo.com/123456789")
            + Car("Y3", "Yaris", "PrivateVid1") + Car("Y4", "Aurion", "");
        check = await Json(await Act(client, new { op = "check", text = file }));
        Assert.Equal((2, 2), ((int)check["checked"]!["change"]!, (int)check["checked"]!["same"]!));
        Assert.Equal(["Video"], check["lists"]!["change"]!.AsArray().Single((l) => (string?)l!["ref"] == "Y1")!["what"]!.AsArray().Select((w) => (string)w!));
        view = await Json(await Act(client, new { op = "import", text = file }));
        Assert.Equal(1, (int)view["result"]!["changed"]!);
        Assert.Equal(Stock.Words("video.cantPlay"), Notes(view)["Y3"]);
        Assert.Equal(("aBcDeFgHiJ_|aBcDeFgHiJ_", "|", "HandAdded_1|"), (await Video("Y1"), await Video("Y3"), await Video("Y4")));

        // a file without a Video column leaves every video as it is
        static string Plain(string stock, string model) => $"{stock},Toyota,{model},SR5,2019,Sedan,\"$21,990\",\"One owner, full service history, new tyres.\",No\n";
        var plain = "Stock No,Make,Model,Variant,Year,Body Type,Drive Away Price,Comments,Registered\n"
            + Plain("Y1", "Camry") + Plain("Y2", "Corolla") + Plain("Y3", "Yaris") + Plain("Y4", "Aurion");
        check = await Json(await Act(client, new { op = "check", text = plain }));
        Assert.Equal((0, 4), ((int)check["checked"]!["change"]!, (int)check["checked"]!["same"]!));

        // an empty cell takes off only the one a file put on
        file = VideoHead + Car("Y1", "Camry", "") + Car("Y2", "Corolla", "") + Car("Y3", "Yaris", "") + Car("Y4", "Aurion", "");
        check = await Json(await Act(client, new { op = "check", text = file }));
        Assert.Equal((1, 3), ((int)check["checked"]!["change"]!, (int)check["checked"]!["same"]!));
        view = await Json(await Act(client, new { op = "import", text = file }));
        Assert.Equal(1, (int)view["result"]!["changed"]!);
        Assert.Equal(("|", "HandAdded_1|"), (await Video("Y1"), await Video("Y4")));

        // one our team took off doesn't go back on from the file
        await api.Database.RunAsync("insert into lot_private (lot_id, youtube_off) values ($1, 'dQw4w9WgXcQ') on conflict (lot_id) do update set youtube_off = excluded.youtube_off", y1);
        view = await Json(await Act(client, new { op = "import", text = VideoHead + Car("Y1", "Camry", "dQw4w9WgXcQ") }));
        Assert.Equal((0, Stock.Words("video.off")), ((int?)view["result"]!["changed"] ?? 0, Notes(view)["Y1"]));
        Assert.Equal("|", await Video("Y1"));
    }
}
