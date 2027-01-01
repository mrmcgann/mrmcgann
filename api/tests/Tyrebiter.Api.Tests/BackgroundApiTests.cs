using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A supplier that answers what the test has said for a plate or VIN (clear, and the listing's own, unless it's said),
/// and keeps what it was asked. "Down" fails, "Never" doesn't answer until it's given up on.
/// </summary>
internal sealed class FakeChecks : IVehicleChecks
{
    public ConcurrentQueue<VehicleAsk> Asked { get; } = new();

    public ConcurrentDictionary<string, Func<VehicleAsk, VehicleAnswer>> Says { get; } = new(StringComparer.Ordinal);

    public ConcurrentDictionary<string, bool> Never { get; } = new(StringComparer.Ordinal);

    public bool Ready => true;

    public bool OwingReady { get; set; } = true;

    public string Name => "Sample records";

    public const string Vin = "JM0KE1072A0123456";

    public static VehicleRecords Clear(VehicleAsk a) => new(true, (a.Make ?? "MAZDA").ToUpperInvariant(), (a.Model ?? "CX-5").ToUpperInvariant(), a.Year, a.Vin ?? Vin, false, "none", null, null,
        a.Plate is null ? "unregistered" : "registered", a.Plate is null ? null : a.State, a.Plate is null ? null : new DateOnly(2027, 3, 14));

    public async Task<VehicleAnswer> AskAsync(VehicleAsk ask, CancellationToken cancel = default)
    {
        Asked.Enqueue(ask);
        var by = ask.Plate ?? ask.Vin ?? "";
        if (Never.ContainsKey(by)) await Task.Delay(Timeout.Infinite, cancel);
        if (Says.TryGetValue(by, out var says)) return says(ask);
        return new VehicleAnswer(ask.Records ? Clear(ask) : null, ask.Owing ? new MoneyOwing(false, []) : null, $"S-{ask.Id}");
    }
}

/// <summary>
/// Background checks on vehicle listings (migrations 157 and 159), through the API: nothing's asked for, sold or shown until a
/// supplier's connected, our team has said what it charges us and every price covers that; then Start a listing asks for a
/// number plate or VIN, and the clock asks the supplier about what's been paid for (never who's selling). Buyers, the
/// seller and our team each see their side; the seller buys another one; an offer being accepted is checked again first,
/// once, where the listing's price paid for that, and something new stops the sale; and an answer that doesn't come never does.
/// </summary>
[Collection("api")]
public sealed class BackgroundApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bea', last_name = 'Records', mobile = $2, mobile_verified = true,
              authenticated_at = now(), role = case when $3 then 'admin' else role end, terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 157000:D6}", roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        else await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", id, $"{who.Replace(".", "", StringComparison.Ordinal)}{id.ToString("N")[..4]}");
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    /// <summary>What the supplier charges us, before GST: the listing prices cover it, so checks can be on.</summary>
    private async Task CostsAsync(string costs = """{"records": 2, "owing": 1.5}""") => await api.Database.RunAsync("update settings set value = $1::jsonb where key = 'vehicle_costs'", costs);

    /// <summary>What it cost to list, paid, so its checks are paid for (migration 159), and the first one asked for.</summary>
    private async Task PaidAsync(long lot, Guid seller, string package)
    {
        await api.Database.RunAsync("""
            insert into listing_fees (lot_id, seller_id, kind, amount, gst, status, stripe_payment_intent, plan)
            values ($1, $2, 'fee', 29, 2.64, 'paid', 'test_bg_' || $1::text, jsonb_build_object('package', $3::text, 'band', 4))
            """, lot, seller, package);
        await api.Database.RunAsync("select background_queue($1::bigint, 'listed')", lot);
    }

    /// <summary>The API with this supplier connected; what's waiting is left for the clock.</summary>
    private WebApplicationFactory<Program> With(IVehicleChecks checks) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Checks:Kick", "false");
        b.ConfigureTestServices((s) => s.AddSingleton(checks));
    });

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (string?)(await Json(r))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static async Task<JsonNode> Get(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    private static Task<JsonObject> RunAsync(WebApplicationFactory<Program> host) =>
        host.Services.GetRequiredService<BackgroundChecks>().RunAsync(new DateTimeOffset(2026, 12, 28, 1, 1, 0, TimeSpan.Zero), TimeSpan.FromSeconds(20));

    private static async Task<JsonNode> MineAsync(HttpClient c, long lot) => (await Get(c, "/api/seller/listings"))["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;

    /// <summary>A private seller's live car at an asking price, by its number plate (or without one).</summary>
    private async Task<long> ListedAsync(Guid seller, string title, string? plate, string package = "basic", string? vin = null)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, registration, rego_plate, rego_state, vin, state, suburb, postcode, method, start_price, asking_price,
              starts_at, ends_at, seller_id, pickup, shipping, takes_offers, package, fees)
            values ('live', $1, 'cars', 'suv', 'Mazda', 'CX-5', 2015, case when $3::text is null then 'unregistered' else 'registered' end, $3, case when $3::text is not null then 'QLD' end, $5,
              'QLD', 'Eagle Farm', '4009', 'classified', 15000, 15000, now() - interval '1 day', now() + interval '60 days', $2, 'must', '[]', true, $4, '{"pay_mode":"direct"}')
            returning id
            """, title, seller, plate, package, vin))!;
        await api.Database.RunAsync("update lots set fees = coalesce(fees, '{}'::jsonb) || '{\"pay_mode\":\"direct\"}'::jsonb where id = $1", lot);
        await PaidAsync(lot, seller, package);
        return lot;
    }

    private async Task OffAsync()
    {
        await api.Database.RunAsync("delete from health_marks where key = 'background'");
        await CostsAsync("{}");
        await api.Database.RunAsync("delete from background_checks where status = 'waiting'");
    }

    /// <summary>List an item's form for a car, as the website sends it.</summary>
    private static Dictionary<string, object> Car(string registration, string plate = "", string regoState = "", string vin = "") => new()
    {
        ["category"] = "cars", ["kind"] = "suv", ["title"] = "2015 Mazda CX-5 Maxx", ["description"] = "One owner, serviced on time, a few stone chips on the bonnet.", ["make"] = "Mazda", ["model"] = "CX-5",
        ["year"] = "2015", ["registration"] = registration, ["rego_plate"] = plate, ["rego_state"] = regoState, ["vin"] = vin, ["suburb"] = "Rocklea", ["state"] = "QLD", ["postcode"] = "4106",
    };

    /// <summary>One of the legal pages, as people read it.</summary>
    private static async Task<string> PageAsync(WebApplicationFactory<Program> host, string doc)
    {
        using var client = host.CreateClient();
        return ((await client.GetFromJsonAsync<JsonObject>(new Uri($"/api/legal/{doc}", UriKind.Relative)))!).ToJsonString(Plain);
    }

    private static readonly System.Text.Json.JsonSerializerOptions Plain = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    [Fact]
    public async Task NothingIsAskedForSoldOrShownUntilASupplierIsConnected()
    {
        await OffAsync();
        var seller = await MemberAsync("bg.nobody");
        using var mine = api.MemberClient(seller.Id, seller.Email);
        Assert.Equal("""{"on":false,"owing":false}""", (await Get(api.CreateClient(), "/api/app/config"))["background"]!.ToJsonString());
        // a car's details save without its number plate, one that can't be right is still said
        var saved = await Json(await Post(mine, "/api/listings", new { op = "save", step = "details", form = Car("registered") }));
        Assert.True((bool)saved["ok"]!, saved.ToJsonString());
        Assert.Equal(Background.Identity("badVin"), await ErrorOf(await Post(mine, "/api/listings", new { op = "save", step = "details", form = Car("unregistered", vin: "JM0KE1072AO123456") })));
        // the clock's step says nobody's there to ask
        Assert.False((bool)(await RunAsync(api))["on"]!);
        Assert.Equal("false", await api.Database.RunAsync("select value->>'ready' from health_marks where key = 'background'"));
        var lot = await ListedAsync(seller.Id, "2015 Mazda CX-5, before the checks", "BGN100");
        Assert.Null((await Get(api.CreateClient(), $"/api/lots/{lot}"))["background"]);
        Assert.Null((await MineAsync(mine, lot))["background"]);
        var plan = await Get(mine, $"/api/listing-fee?lotId={lot}");
        Assert.Null(plan["background"]);
        Assert.False(plan["extraPrices"]!.AsObject().ContainsKey("owing"));
        Assert.Equal("Background checks aren't available right now. Try again later.", await ErrorOf(await Post(mine, "/api/services", new { kind = "check", lotId = lot, method = "balance" })));
        // nor with a supplier, until our team says what each costs us, and while a listing's price wouldn't cover it
        using (var ready = With(new FakeChecks()))
        {
            Assert.Equal("false|costs", await StateAsync(ready));
            await CostsAsync("""{"records": 9, "owing": 9}""");
            Assert.Equal("false|price", await StateAsync(ready));
            await CostsAsync();
            Assert.Equal("true|", await StateAsync(ready));
        }
        await OffAsync();
        // Help and Privacy don't describe them yet; the terms say what one is either way
        Assert.DoesNotContain("What's a background check?", await PageAsync(api, "help"), StringComparison.Ordinal);
        Assert.DoesNotContain("Background checks", await PageAsync(api, "privacy"), StringComparison.Ordinal);
        Assert.Contains("While a vehicle is recorded as stolen, nobody can bid on it", await PageAsync(api, "terms"), StringComparison.Ordinal);
        await OffAsync();
    }

    private async Task<string> StateAsync(WebApplicationFactory<Program> host)
    {
        var on = (bool)(await RunAsync(host))["on"]!;
        Assert.Equal(on, (bool)(await Get(host.CreateClient(), "/api/app/config"))["background"]!["on"]!);
        return $"{(on ? "true" : "false")}|{await api.Database.RunAsync("select background_why_off()->>'why'")}";
    }

    [Fact]
    public async Task AVehicleIsCheckedAsItsListedAndEachSeesTheirSideOfIt()
    {
        await OffAsync();
        await CostsAsync();
        var checks = new FakeChecks();
        using var host = With(checks);
        try
        {
            await RunAsync(host);
            using var anon = host.CreateClient();
            var seller = await MemberAsync("bg.seller");
            var other = await MemberAsync("bg.other");
            using var mine = Client(host, seller);
            using var theirs = Client(host, other);
            Assert.Equal("""{"on":true,"owing":true}""", (await Get(anon, "/api/app/config"))["background"]!.ToJsonString());
            // and Help and Privacy say what one is, with what adding money owing costs
            var help = await PageAsync(host, "help");
            Assert.Contains("What's a background check?", help, StringComparison.Ordinal);
            Assert.Contains("with Basic you can add it for $3.30", help, StringComparison.Ordinal);
            Assert.Contains("Nothing else goes with it: not your name, your account or where it is", await PageAsync(host, "privacy"), StringComparison.Ordinal);

            // Start a listing asks for what it's checked by: a registered one's plate, an unregistered one's VIN
            Task<HttpResponseMessage> Save(Dictionary<string, object> form) => Post(mine, "/api/listings", new { op = "save", step = "details", form });
            Assert.Equal(Background.Identity("noPlate"), await ErrorOf(await Save(Car("registered"))));
            Assert.Equal(Background.Identity("noVin"), await ErrorOf(await Save(Car("unregistered"))));
            var draft = (long)(await Json(await Save(Car("registered", "abc 12d", "NSW"))))["id"]!;
            Assert.Equal("ABC12D|NSW", await api.Database.RunAsync("select concat_ws('|', rego_plate, rego_state) from lots where id = $1", draft));
            var form = (await Get(mine, $"/api/listings?id={draft}"))["form"]!;
            Assert.Equal("ABC12D|NSW|", $"{form["rego_plate"]}|{form["rego_state"]}|{form["vin"]}");

            // live: the clock asks by the plate alone, and buyers see each line, never the whole VIN
            var lot = await ListedAsync(seller.Id, "2015 Mazda CX-5, checked", "BGA101");
            Assert.Equal("waiting", (string?)(await Get(anon, $"/api/lots/{lot}"))["background"]!["state"]);
            var ran = await RunAsync(host);
            Assert.True((int)ran["done"]! >= 1, ran.ToJsonString());
            var ask = checks.Asked.Single((a) => a.Plate == "BGA101");
            Assert.Equal(("listed", "QLD", null, true, false), (ask.Why, ask.State, ask.Vin, ask.Records, ask.Owing));
            var page = await Get(anon, $"/api/lots/{lot}");
            var b = page["background"]!;
            Assert.Equal("done|false|none|registered|QLD|2027-03-14|123456|", $"{b["state"]}|{b["stolen"]}|{b["written_off"]}|{b["registered"]}|{b["rego_state"]}|{b["rego_until"]}|{b["vin_end"]}|{b["owing"]}".Replace("False", "false", StringComparison.Ordinal));
            Assert.DoesNotContain(FakeChecks.Vin, page.ToJsonString(), StringComparison.Ordinal);

            // its seller can add money owing, which Standard and Premium have already
            var plan = await Get(mine, $"/api/listing-fee?lotId={lot}");
            Assert.Equal("true|||6.6", $"{plan["background"]!["owing"]}|{plan["background"]!["pays"]}|{plan["background"]!["at"]}|{(double)plan["background"]!["price"]!}".ToLowerInvariant());
            Assert.Equal(3.3, (double)plan["extraPrices"]!["owing"]!, 2);
            var side = (await MineAsync(mine, lot))["background"]!;
            Assert.Equal("BGA101|QLD|3.3|6.6|true", $"{side["plate"]}|{side["plate_state"]}|{(double)side["owing_price"]!}|{(double)side["check_price"]!}|{side["open"]}");

            // paid off, say: they buy another one, at what the app config says it costs; nobody else can, and nobody has one for nothing
            Assert.Equal(6.6, (double)(await Get(anon, "/api/app/config"))["vehicle"]!["check"]!, 2);
            object Another(object listing) => new { kind = "check", lotId = listing, method = "balance" };
            Assert.Equal("Log in first.", await ErrorOf(await Post(anon, "/api/services", Another(lot))));
            Assert.Equal(ServiceWords.Said("which"), await ErrorOf(await Post(mine, "/api/services", Another("x"))));
            Assert.Equal("We couldn't find that listing in your account.", await ErrorOf(await Post(theirs, "/api/services", Another(lot))));
            var short_ = await ErrorOf(await Post(mine, "/api/services", Another(lot)));
            Assert.Contains("$6.60", short_, StringComparison.Ordinal);
            Assert.Equal("0", await api.Database.RunAsync("select count(*)::text from background_checks where lot_id = $1 and why = 'again'", lot));
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', 20, 'For the test')", seller.Id);
            var bought = await Json(await Post(mine, "/api/services", Another(lot)));
            Assert.Equal("True|check|paid|balance|6.6|True", $"{bought["paid"]}|{bought["sale"]!["kind"]}|{bought["sale"]!["status"]}|{bought["sale"]!["how"]}|{(double)bought["sale"]!["amount"]!}|{bought["background"]!["checking"]}", ignoreCase: true);
            Assert.Equal("13.40", await api.Database.RunAsync("select balance_of($1)::numeric(10,2)::text", seller.Id));
            Assert.Equal("It's being checked now. Have another look in a few minutes.", await ErrorOf(await Post(mine, "/api/services", Another(lot))));
            // the clock asks for what was bought: the records and money owing both
            await RunAsync(host);
            ask = checks.Asked.Last((a) => a.Vin == FakeChecks.Vin && a.Why == "again");
            Assert.Equal((true, true), (ask.Records, ask.Owing));
            Assert.Equal("done|false", $"{(await Get(anon, $"/api/lots/{lot}?v=3"))["background"]!["state"]}|{(await Get(anon, $"/api/lots/{lot}?v=3"))["background"]!["owing"]}".ToLowerInvariant());

            // a Standard listing has money owing with the rest; who it's owed to is its seller's to see
            checks.Says["BGA102"] = (a) => new VehicleAnswer(FakeChecks.Clear(a), new MoneyOwing(true, ["Sample Finance Pty Ltd"]), "S-2");
            var owed = await ListedAsync(seller.Id, "2015 Mazda CX-5, money owing", "BGA102", "standard");
            await RunAsync(host);
            page = await Get(anon, $"/api/lots/{owed}");
            Assert.True((bool)page["background"]!["owing"]!);
            Assert.DoesNotContain("Sample Finance", page.ToJsonString(), StringComparison.Ordinal);
            Assert.Equal("""["Sample Finance Pty Ltd"]""", (await MineAsync(mine, owed))["background"]!["holders"]!.ToJsonString());

            // the plate of something else: buyers are told only that it couldn't be matched
            checks.Says["BGA103"] = (_) => new VehicleAnswer(new VehicleRecords(true, "HOLDEN", "COMMODORE", 2009, "6G1EK52B49L000001", false, "none"), null, "S-3");
            var wrong = await ListedAsync(seller.Id, "2015 Mazda CX-5, wrong plate", "BGA103");
            // and one the records don't know
            checks.Says["BGA104"] = (_) => new VehicleAnswer(new VehicleRecords(false), null, "S-4");
            var unknown = await ListedAsync(seller.Id, "2015 Mazda CX-5, not found", "BGA104");
            await RunAsync(host);
            Assert.Equal("""{"state":"unmatched"}""", (await Get(anon, $"/api/lots/{wrong}"))["background"]!.ToJsonString());
            Assert.Equal("a 2009 Holden Commodore", (string?)(await MineAsync(mine, wrong))["background"]!["is"]);
            side = (await MineAsync(mine, unknown))["background"]!;
            Assert.Equal("unmatched|", $"{side["state"]}|{side["is"]}");

            // no plate or VIN: said, so a buyer knows there was no check
            var none = await ListedAsync(seller.Id, "2015 Mazda CX-5, nothing to go by", null);
            b = (await Get(anon, $"/api/lots/{none}"))["background"]!;
            Assert.Equal("none|vin", $"{b["state"]}|{b["need"]}");

            // the supplier's down: tried again, with why; a plate never in it
            checks.Says["BGA105"] = (_) => throw new HttpRequestException("503 from the records");
            var down = await ListedAsync(seller.Id, "2015 Mazda CX-5, the records are down", "BGA105");
            await RunAsync(host);
            Assert.Equal("waiting", (string?)(await Get(anon, $"/api/lots/{down}"))["background"]!["state"]);
            Assert.Equal("waiting|1|503 from the records", await api.Database.RunAsync("select concat_ws('|', status, tries, problem) from background_checks where lot_id = $1", down));
            Assert.Equal("true|true|Sample records|503 from the records", await api.Database.RunAsync("select concat_ws('|', v->>'ready', v->>'owing', v->>'supplier', v->>'problem') from (select background_mark(true, true, 'Sample records') v) x"));
            // the supplier is told what to look up, and nothing about who's selling
            Assert.DoesNotContain(seller.Email, string.Join(" ", checks.Asked), StringComparison.Ordinal);
        }
        finally
        {
            await OffAsync();
        }
    }

    [Fact]
    public async Task AStolenOneStopsAndOurTeamDealsWithIt()
    {
        await OffAsync();
        await CostsAsync();
        var checks = new FakeChecks();
        using var host = With(checks);
        try
        {
            await RunAsync(host);
            var seller = await MemberAsync("bg.taken");
            var buyer = await MemberAsync("bg.wants");
            using var safety = Client(host, await MemberAsync("bg.safety", "safety"), staff: true);
            using var finance = Client(host, await MemberAsync("bg.finance", "finance"), staff: true);
            using var wants = Client(host, buyer);
            checks.Says["BGT201"] = (a) => new VehicleAnswer(FakeChecks.Clear(a) with { Stolen = true }, null, "S-201");
            checks.Says["BGT202"] = (_) => new VehicleAnswer(new VehicleRecords(true, "MAZDA MOTORS", "CX5", 2019, FakeChecks.Vin, false, "none", Registered: "registered", RegoState: "QLD"), null, "S-202");
            var lot = await ListedAsync(seller.Id, "2015 Mazda CX-5, taken", "BGT201");
            var odd = await ListedAsync(seller.Id, "2015 Mazda CX-5, odd year", "BGT202");
            await RunAsync(host);

            // nobody's put in touch with its seller or can offer
            Assert.True((bool)(await Get(host.CreateClient(), $"/api/lots/{lot}"))["background"]!["stolen"]!);
            Assert.StartsWith("It's recorded as stolen", await ErrorOf(await Post(wants, "/api/price-offer", new { lotId = lot, op = "make", amount = 14000, delivery = "pickup" })), StringComparison.Ordinal);
            Assert.StartsWith("It's recorded as stolen", await ErrorOf(await Post(wants, $"/api/lots/{lot}/enquiry", new { message = "Is this still for sale? I could look at it tomorrow." })), StringComparison.Ordinal);

            // the queue has both, and only the roles they're for
            var queue = await Get(safety, "/api/admin/queue?kind=background");
            var items = queue["items"]!.AsArray();
            Assert.True((bool)items.Single((x) => (long)x!["facts"]!["lot"]! == lot)!["facts"]!["stolen"]!);
            Assert.Equal("a 2019 Mazda Motors CX5", (string?)items.Single((x) => (long)x!["facts"]!["lot"]! == odd)!["facts"]!["is"]);
            // (asked for a kind that isn't theirs, they're shown their own: the cash-outs other tests have left, say)
            Assert.DoesNotContain((await Get(finance, "/api/admin/queue?kind=background"))["items"]!.AsArray(), (x) => (string?)x!["kind"] == "background");
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(finance, "/api/admin/background", new { lotId = lot, @do = "dealt", note = "Rang the police" })).StatusCode);

            // on its staff page: each time we asked, and what our team does
            var page = await Get(safety, $"/api/admin/listings/{lot}");
            Assert.Equal("true|listed|Sample records|S-201", $"{page["background"]!["state"]!["on"]}|{page["background"]!["checks"]![0]!["why"]}|{page["background"]!["checks"]![0]!["supplier"]}|{page["background"]!["checks"]![0]!["reference"]}");
            Assert.Equal(AdminActions.Word("backgroundDo"), await ErrorOf(await Post(safety, "/api/admin/background", new { lotId = lot, @do = "clear", note = "Fine" })));
            Assert.Equal(AdminActions.Word("backgroundWhy"), await ErrorOf(await Post(safety, "/api/admin/background", new { lotId = lot, @do = "dealt", note = "ok" })));
            var dealt = await Json(await Post(safety, "/api/admin/background", new { lotId = lot, @do = "dealt", note = "Police are talking to the seller" }));
            Assert.Equal(AdminActions.Word("backgroundDealt"), (string?)dealt["note"]);
            Assert.Equal("Police are talking to the seller", (string?)dealt["background"]!["checks"]![0]!["dealt"]!["note"]);
            Assert.True((bool)(await Get(host.CreateClient(), $"/api/lots/{lot}?v=2"))["background"]!["stolen"]!);
            Assert.DoesNotContain((await Get(safety, "/api/admin/queue?kind=background"))["items"]!.AsArray(), (x) => (long)x!["facts"]!["lot"]! == lot);
            Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from admin_audit where action = 'background' and target = $1 and outcome = 'ok'", $"lotId:{lot}"));

            // the right one after all (its first year on the road): buyers see its check
            Assert.Equal("unmatched", (string?)(await Get(host.CreateClient(), $"/api/lots/{odd}"))["background"]!["state"]);
            var match = await Json(await Post(safety, "/api/admin/background", new { lotId = odd, @do = "match", note = "Build plate in photo 4 says 2015" }));
            Assert.Equal(AdminActions.Word("backgroundMatch"), (string?)match["note"]);
            Assert.Equal("done", (string?)(await Get(host.CreateClient(), $"/api/lots/{odd}?v=2"))["background"]!["state"]);
            var again = await Json(await Post(safety, "/api/admin/background", new { lotId = odd, @do = "again" }));
            Assert.Equal(AdminActions.Word("backgroundAgain"), (string?)again["note"]);
            Assert.Equal("staff|waiting", $"{again["background"]!["checks"]![0]!["why"]}|{again["background"]!["checks"]![0]!["status"]}");
        }
        finally
        {
            await OffAsync();
        }
    }

    [Fact]
    public async Task AnOfferBeingAcceptedIsCheckedFirst()
    {
        await OffAsync();
        await CostsAsync();
        var checks = new FakeChecks();
        using var host = With(checks);
        try
        {
            await RunAsync(host);
            var seller = await MemberAsync("bg.sells");
            var buyer = await MemberAsync("bg.buys");
            using var mine = Client(host, seller);
            using var theirs = Client(host, buyer);
            async Task<long> OfferAsync(long lot, decimal amount)
            {
                var made = await Json(await Post(theirs, "/api/price-offer", new { lotId = lot, op = "make", amount, delivery = "pickup" }));
                Assert.Null(made["error"]);
                return (long)(await api.Database.RunAsync("select id from price_offers where lot_id = $1 order by n desc limit 1", lot))!;
            }

            // nothing new: it sells, with the one more check its price paid for, and the buyer has its whole VIN before paying
            var good = await ListedAsync(seller.Id, "2015 Mazda CX-5, sells", "BGO301");
            await RunAsync(host);
            var id = await OfferAsync(good, 14000);
            var sold = await Json(await Post(mine, "/api/seller/price-offer", new { offerId = id, op = "accept" }));
            Assert.Null(sold["error"]);
            var ask = checks.Asked.Last((a) => a.Vin == FakeChecks.Vin && a.Why == "sale");
            Assert.Equal((true, true), (ask.Records, ask.Owing));
            var purchase = await Get(theirs, $"/api/purchases/{sold["invoice_id"]}");
            Assert.Equal($"done|{FakeChecks.Vin}|false", $"{purchase["background"]!["state"]}|{purchase["background"]!["vin"]}|{purchase["background"]!["owing"]}");

            // money owing its listing hadn't shown: it doesn't, in words, and the buyer hears why
            var owed = await ListedAsync(seller.Id, "2015 Mazda CX-5, owing since", "BGO302");
            await RunAsync(host);
            id = await OfferAsync(owed, 14000);
            checks.Says["BGO302"] = (a) => new VehicleAnswer(a.Records ? FakeChecks.Clear(a) with { WrittenOff = "repairable" } : null, a.Owing ? new MoneyOwing(true, []) : null);
            var stopped = await Post(mine, "/api/seller/price-offer", new { offerId = id, op = "accept" });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, stopped.StatusCode);
            var said = await Json(stopped);
            Assert.Equal("background", (string?)said["code"]);
            Assert.Equal("We checked it again, and it's recorded as written off and money owing is recorded on it, so the sale hasn't gone ahead. Your buyer's been told, and buyers can see it on your listing now.", (string?)said["error"]);
            Assert.Equal("live|closed|check", await api.Database.RunAsync("select concat_ws('|', l.status, o.status, o.why) from lots l join price_offers o on o.lot_id = l.id where l.id = $1", owed));
            Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from notifications where user_id = $1 and title = 'Your offer on the 2015 Mazda CX-5, owing since has closed'", buyer.Id));

            // offered again knowing, a counter-offer accepted by the buyer: its price's one more check has been used, so nothing's
            // asked for again (or paid for by us), and it's theirs on what the listing shows
            var soFar = checks.Asked.Count;
            id = await OfferAsync(owed, 12000);
            Assert.Null((await Json(await Post(mine, "/api/seller/price-offer", new { offerId = id, op = "counter", amount = 12500 })))["error"]);
            sold = await Json(await Post(theirs, "/api/price-offer", new { lotId = owed, op = "accept" }));
            Assert.Null(sold["error"]);
            Assert.NotNull(sold["invoice_id"]);
            Assert.Equal(soFar, checks.Asked.Count);

            // recorded as stolen since: the buyer accepting the counter-offer is told, and owes nothing
            var taken = await ListedAsync(seller.Id, "2015 Mazda CX-5, taken since", "BGO303");
            await RunAsync(host);
            id = await OfferAsync(taken, 14000);
            await Post(mine, "/api/seller/price-offer", new { offerId = id, op = "counter", amount = 14500 });
            checks.Says["BGO303"] = (a) => new VehicleAnswer(FakeChecks.Clear(a) with { Stolen = true }, null);
            stopped = await Post(theirs, "/api/price-offer", new { lotId = taken, op = "accept" });
            Assert.Equal((HttpStatusCode.UnprocessableEntity, "We checked it again, and it's recorded as stolen, so the sale hasn't gone ahead and you don't owe anything."), (stopped.StatusCode, await ErrorOf(stopped)));
            Assert.Equal("live", await api.Database.RunAsync("select status from lots where id = $1", taken));

            // no answer within the time a sale waits: it goes ahead, and the clock asks again
            var slow = await ListedAsync(seller.Id, "2015 Mazda CX-5, slow records", "BGO304");
            await RunAsync(host);
            id = await OfferAsync(slow, 14000);
            checks.Never["BGO304"] = true;
            var clock = System.Diagnostics.Stopwatch.StartNew();
            sold = await Json(await Post(mine, "/api/seller/price-offer", new { offerId = id, op = "accept" }));
            Assert.Null(sold["error"]);
            Assert.InRange(clock.Elapsed.TotalSeconds, Background.Limits.SaleSeconds - 1, Background.Limits.SaleSeconds + 6);
            Assert.Equal("sale|waiting|It took too long to answer", await api.Database.RunAsync("select concat_ws('|', why, status, problem) from background_checks where lot_id = $1 order by id desc limit 1", slow));
        }
        finally
        {
            await OffAsync();
        }
    }

    [Fact]
    public async Task TheTestSupplierSaysWhatAPlateSays()
    {
        // for development only: never on the live site, which has none until one's chosen
        var test = new TestVehicleChecks();
        static VehicleAsk Plate(string plate, string why = "listed") => new(7, why, plate, "QLD", null, true, true, "Mazda", "CX-5", 2015);
        var a = await test.AskAsync(Plate("ABC12D"));
        Assert.Equal((true, "MAZDA", 2015, false, "none", "registered", "QLD", false), (a.Records!.Found, a.Records.Make, a.Records.Year, a.Records.Stolen, a.Records.WrittenOff, a.Records.Registered, a.Records.RegoState, a.Owing!.Any));
        Assert.Equal(17, a.Records.Vin!.Length);
        Assert.Null(Background.VinProblem(a.Records.Vin));
        Assert.Equal(a.Records.Vin, (await test.AskAsync(Plate("ABC12D"))).Records!.Vin);
        Assert.True((await test.AskAsync(Plate("STOLEN1"))).Records!.Stolen);
        Assert.Equal("repairable", (await test.AskAsync(Plate("WOFF22"))).Records!.WrittenOff);
        Assert.Equal("statutory", (await test.AskAsync(Plate("STAT22"))).Records!.WrittenOff);
        Assert.True((await test.AskAsync(Plate("OWING1"))).Owing!.Any);
        Assert.Equal("unregistered", (await test.AskAsync(Plate("NOREGO"))).Records!.Registered);
        Assert.Equal("a 2009 Holden Commodore", (await test.AskAsync(Plate("OTHER1"))).Records is { } o ? Background.RecordIs(o.Year, o.Make, o.Model) : null);
        Assert.False((await test.AskAsync(Plate("NOTFND"))).Records!.Found);
        Assert.False((await test.AskAsync(Plate("LATER1"))).Owing!.Any);
        Assert.True((await test.AskAsync(Plate("LATER1", "sale"))).Owing!.Any);
        await Assert.ThrowsAsync<HttpRequestException>(() => test.AskAsync(Plate("DOWN01")));
        Assert.IsType<NoVehicleChecks>(api.Services.GetRequiredService<IVehicleChecks>());
        await Assert.ThrowsAsync<InvalidOperationException>(() => new NoVehicleChecks().AskAsync(Plate("ABC12D")));
        // "test" on the live site is no supplier at all; in test mode it's the made-up one
        using var live = api.WithWebHostBuilder((b) => b.UseSetting("Checks:Supplier", "test"));
        Assert.IsType<NoVehicleChecks>(live.Services.GetRequiredService<IVehicleChecks>());
        using var dev = api.WithWebHostBuilder((b) => { b.UseSetting("Checks:Supplier", "test"); b.UseSetting("Site:TestMode", "true"); });
        Assert.IsType<TestVehicleChecks>(dev.Services.GetRequiredService<IVehicleChecks>());
    }
}
