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
        "iVBORw0KGgoAAAANSUhEUgEBAQEBAQEBAQEBAQEBAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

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
    public async Task OnlyABusinessWithADealerPackageLoadsStock()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await DealerAsync("stock-noplan@example.com");
        var client = Signed(host.CreateClient(), owner, "stock-noplan@example.com");
        var slug = "noplan-" + Guid.NewGuid().ToString("N")[..10];
        await Post(client, "/api/stores", new { slug, name = "No Plan Motors", dealer_licence = "3403333", dealer_licence_state = "QLD" });
        var home = await Json(await client.GetAsync(At("/api/dealer/stock-upload")));
        Assert.Equal(("no_package", false), ((string?)home["cant"], (bool)home["package"]!));
        var res = await Act(client, new { op = "check", text = Head + Row("U1", "52990") });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal(Stock.Words("cant.no_package"), (string?)(await Json(res))["error"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(client, new { op = "key" })).StatusCode);
    }
}
