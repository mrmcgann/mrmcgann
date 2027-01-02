using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Live prices and closing on the second (migration 177; build 25): a bid is on every screen that's looking as it's made, by whoever
/// it was and never which member; a telling that never came is found anyway; and an auction closes when it says.
/// </summary>
[Collection("api")]
public sealed class LivePricesApiTests(ApiFactory api)
{
    private static int people;

    private async Task<Guid> MemberAsync()
    {
        var id = Guid.NewGuid();
        var n = Interlocked.Increment(ref people);
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"live.{n}@example.com");
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Lee', last_name = 'Liveprice', mobile = $2, mobile_verified = true,
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0477{n + 830000:D6}");
        return id;
    }

    private async Task<long> ListingAsync(string title, string ends = "20 days", decimal? buyNow = null, decimal? reserve = null, Guid? seller = null)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, buy_now_price, has_reserve, starts_at, ends_at, seller_id, published_at)
            values ('live', $1, 'aircraft', 'QLD', 100, $2, $3, now() - interval '1 day', now() + $4::interval, $5, now() - interval '1 day') returning id
            """, title, buyNow, reserve is not null, ends, seller))!;
        if (reserve is not null) await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price) values ($1, $2)", lot, reserve);
        return lot;
    }

    private async Task<long> RevAsync(long lot) => (long)(await api.Database.RunAsync("select rev from lots where id = $1", lot))!;

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Task<HttpResponseMessage> Ask(HttpClient client, string follow, bool bids = false, bool extra = false) =>
        client.GetAsync(new Uri($"/api/live?l={follow}{(bids ? "&h=1" : "")}{(extra ? "&x=1" : "")}", UriKind.Relative));

    private static Task<HttpResponseMessage> Bid(HttpClient client, long lot, int max, long? received = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/bid", UriKind.Relative)) { Content = JsonContent.Create(new { lotId = lot, max }) };
        if (received is { } at) req.Headers.Add("X-Received", at.ToString(CultureInfo.InvariantCulture));
        return client.SendAsync(req);
    }

    [Fact]
    public async Task ABidIsOnEveryScreenThatsLookingAsItsMade()
    {
        long one = await ListingAsync("Test Live One"), two = await ListingAsync("Test Live Two");
        var anon = api.CreateClient();
        var amy = await MemberAsync();
        var amyClient = api.MemberClient(amy);

        // two people on its page, and one with both on a page of results: nothing's happened, so they wait
        Task<HttpResponseMessage>[] looking = [Ask(anon, $"{one}.0", bids: true), Ask(anon, $"{one}.0"), Ask(anon, $"{one}.0,{two}.0")];
        await Task.Delay(400);
        Assert.All(looking, (t) => Assert.False(t.IsCompleted));

        var timer = Stopwatch.StartNew();
        var res = await Bid(amyClient, one, 500);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var bid = await Json(res);
        var told = await Task.WhenAll(looking).WaitAsync(TimeSpan.FromSeconds(10));
        Assert.True(timer.ElapsedMilliseconds < 2_500, $"told after {timer.ElapsedMilliseconds} ms");
        foreach (var t in told)
        {
            Assert.Equal(HttpStatusCode.OK, t.StatusCode);
            Assert.True(t.Headers.CacheControl is { Public: true, MaxAge.TotalSeconds: 0, SharedMaxAge.TotalSeconds: 1 });
            Assert.Equal("max-age=1", Assert.Single(t.Headers.GetValues("Surrogate-Control")));
        }
        var doc = (await Json(told[0]))["lots"]!.AsArray().Single()!.AsObject();
        Assert.Equal((one, 1L, 100m, 1L, "live"), ((long)doc["id"]!, (long)doc["rev"]!, (decimal)doc["current_bid"]!, (long)doc["bid_count"]!, (string)doc["status"]!));
        // the last bids with it only for the listing's own page; everyone else just the price
        Assert.Equal(["amount", "bidder_mask", "created_at", "is_auto"], Assert.Single(doc["bids"]!.AsArray())!.AsObject().Select((x) => x.Key).Order(StringComparer.Ordinal));
        var lots = (await Json(told[2]))["lots"]!.AsArray();
        Assert.Equal(one, (long)Assert.Single(lots)!["id"]!);
        Assert.All([await Json(told[1]), await Json(told[2])], (x) => Assert.Null(x["lots"]![0]!["bids"]));

        // the bidder's own answer is the same listing, as everyone's told of it, and they know it's them in front by the name their bids have there
        Assert.True(JsonNode.DeepEquals(doc, bid["live"]), $"{doc} is what everyone was told, and {bid["live"]} the bidder");
        var mask = (string?)(await Json(await amyClient.GetAsync(new Uri($"/api/lots/{one}/me", UriKind.Relative))))["state"]!["mask"];
        Assert.Equal(mask, (string?)doc["leader"]);
        Assert.Equal(mask, (string?)doc["bids"]![0]!["bidder_mask"]);
        // (which their bid's answer says too, so the page knows without asking)
        Assert.Equal(mask, (string?)bid["mask"]);
        // another name on another listing, so nobody's followed from one to the next
        Assert.Equal(HttpStatusCode.OK, (await Bid(amyClient, two, 500)).StatusCode);
        // (somebody who already has the first is only told of the other)
        var other = Assert.Single((await Json(await Ask(anon, $"{one}.1,{two}.0").WaitAsync(TimeSpan.FromSeconds(10))))["lots"]!.AsArray())!;
        Assert.Equal(two, (long)other["id"]!);
        Assert.NotNull((string?)other["leader"]);
        Assert.NotEqual((string?)doc["leader"], (string?)other["leader"]);
        // and somebody who has neither is given both at once
        Assert.Equal([one, two], (await Json(await Ask(anon, $"{one}.0,{two}.0")))["lots"]!.AsArray().Select((x) => (long)x!["id"]!));

        // looks, and anything else nobody sees change, tell nobody (everyone with the same price asks the same thing)
        await api.Database.RunAsync("update lots set views = views + 5 where id = $1", one);
        Assert.Equal(1L, await RevAsync(one));
    }

    [Fact]
    public async Task NobodysAccountNumberGoesOutWithAListing()
    {
        var seller = await MemberAsync();
        var lot = await ListingAsync("Test Live Private", buyNow: 90_000, seller: seller);
        Guid amy = await MemberAsync(), ben = await MemberAsync();
        HttpClient anon = api.CreateClient(), amyClient = api.MemberClient(amy), benClient = api.MemberClient(ben);
        Assert.Equal(HttpStatusCode.OK, (await Bid(amyClient, lot, 500)).StatusCode);
        var outbid = await Bid(benClient, lot, 900);
        async Task Check(string sold)
        {
            foreach (var (who, path) in new[] { (anon, $"/api/lots/{lot}"), (anon, $"/api/lots/{lot}/live"), (anon, $"/api/live?l={lot}.0&h=1"), (anon, "/api/home"), (anon, "/api/lots/search?cat=aircraft"),
                (amyClient, "/api/watchlist"), (amyClient, "/api/glance"), (benClient, "/api/watchlist"), (api.MemberClient(seller), "/api/seller/listings") })
            {
                var res = await who.GetAsync(new Uri(path, UriKind.Relative));
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                var body = await res.Content.ReadAsStringAsync();
                Assert.DoesNotContain("leader_id", body, StringComparison.Ordinal);
                Assert.DoesNotContain("winner_id", body, StringComparison.Ordinal);
                Assert.False(body.Contains(amy.ToString(), StringComparison.Ordinal) && who != amyClient, $"{path} has a bidder's account number ({sold})");
                Assert.False(body.Contains(ben.ToString(), StringComparison.Ordinal) && who != benClient, $"{path} has a bidder's account number ({sold})");
            }
        }
        Assert.DoesNotContain(amy.ToString(), await outbid.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        await Check("live");
        // each knows from their own list whether it's them in front
        async Task<JsonNode> Mine(HttpClient who) => (await Json(await who.GetAsync(new Uri("/api/watchlist", UriKind.Relative))))["items"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal((string?)(await Mine(benClient))["mask"], (string?)(await Mine(benClient))["leader"]);
        Assert.NotEqual((string?)(await Mine(amyClient))["mask"], (string?)(await Mine(amyClient))["leader"]);
        Assert.Null((await Mine(amyClient))["winner"]);
        // the listing's page has the same names, its price and its bids
        var page = (await Json(await anon.GetAsync(new Uri($"/api/lots/{lot}", UriKind.Relative))))["lot"]!;
        Assert.Equal((string?)(await Mine(benClient))["leader"], (string?)page["leader"]);
        Assert.Null(page["bids"]);
        // and once it's sold, who won, the same way
        await api.Database.RunAsync("update lots set ends_at = now() - interval '5 seconds' where id = $1", lot);
        await api.Services.GetRequiredService<Closer>().PassAsync();
        await Check("sold");
        Assert.Equal((string?)(await Mine(benClient))["mask"], (string?)(await Mine(benClient))["winner"]);
        Assert.NotNull((await Mine(benClient))["invoice_id"]);
    }

    [Fact]
    public async Task NothingNewIsSaidAsMuchAndNeverKept()
    {
        var lot = await ListingAsync("Test Live Quiet");
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Prices:HoldMs", "1500").UseSetting("Prices:Most", "2"));
        var anon = host.CreateClient();
        var hub = host.Services.GetRequiredService<LiveHub>();
        var res = await Ask(anon, $"{lot}.0");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty((await Json(res))["lots"]!.AsArray());
        Assert.Equal("max-age=0", Assert.Single(res.Headers.GetValues("Surrogate-Control")));
        Assert.True(Math.Abs((long)(await Json(res))["now"]! - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) < 5_000);
        // one there isn't, or that isn't anybody's to see, is only ever nothing new
        Assert.Empty((await Json(await Ask(anon, "999999999.0")))["lots"]!.AsArray());
        // as many as this server takes: the rest look every few seconds, and try again in a while
        var waiting = new[] { Ask(anon, $"{lot}.0"), Ask(anon, $"{lot}.0") };
        await InAsync(hub, 2);
        res = await Ask(anon, $"{lot}.0");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Equal("30", Assert.Single(res.Headers.GetValues("Retry-After")));
        Assert.Equal("busy", (string?)(await Json(res))["code"]);
        await Task.WhenAll(waiting);
        // what a page can do without is the first to go
        waiting = [Ask(anon, $"{lot}.0")];
        await InAsync(hub, 1);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Ask(anon, $"{lot}.0", extra: true)).StatusCode);
        waiting = [.. waiting, Ask(anon, $"{lot}.0")];
        Assert.All(await Task.WhenAll(waiting), (r) => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        Assert.Equal((0, HttpStatusCode.OK), (hub.Now.People, (await Ask(anon, $"{lot}.0")).StatusCode));
        // and what isn't a list of listings is said to be nothing
        foreach (var l in new[] { "", "x", "5", "5.", ".5", "5.x", "-5.1", "5.1,5.2", "0.1", string.Join(',', Enumerable.Range(1, 61).Select((n) => $"{n}.0")) })
            Assert.Equal(HttpStatusCode.BadRequest, (await Ask(anon, l)).StatusCode);
    }

    /// <summary>However long a slow computer takes over it: this many are waiting to be told.</summary>
    private static async Task InAsync(LiveHub hub, int people)
    {
        for (var i = 0; i < 500 && hub.Now.People < people; i++) await Task.Delay(20);
        Assert.Equal(people, hub.Now.People);
    }

    /// <summary>One machine can't take every place there is: past its share it's told to look for itself, and everybody else is told as they were.</summary>
    [Fact]
    public async Task NobodyTakesEveryPlace()
    {
        var lot = await ListingAsync("Test Live Share");
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Prices:HoldMs", "2000").UseSetting("Prices:MostEach", "3"));
        HttpClient From(string place)
        {
            var c = host.CreateClient();
            c.DefaultRequestHeaders.Add("Fastly-Client-IP", place);
            return c;
        }
        var (one, other) = (From("203.0.113.9"), From("198.51.100.7"));
        var waiting = Enumerable.Range(0, 3).Select((n) => Ask(one, $"{lot}.0,{900_000 + n}.0")).ToArray();
        await InAsync(host.Services.GetRequiredService<LiveHub>(), 3);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Ask(one, $"{lot}.0")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Ask(other, $"{lot}.0")).StatusCode);
        Assert.All(await Task.WhenAll(waiting), (r) => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        // and once theirs have gone, they're let in again
        Assert.Equal(HttpStatusCode.OK, (await Ask(one, $"{lot}.0")).StatusCode);
    }

    /// <summary>What a screen asks every few seconds while it can't be told: the same question, answered at once and for everyone.</summary>
    [Fact]
    public async Task AScreenThatCantBeToldLooksForItself()
    {
        long one = await ListingAsync("Test Look One"), two = await ListingAsync("Test Look Two");
        var anon = api.CreateClient();
        Task<HttpResponseMessage> Look(string what) => anon.GetAsync(new Uri($"/api/lots/live?l={what}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, (await Bid(api.MemberClient(await MemberAsync()), one, 500)).StatusCode);
        var before = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var res = await Look($"{one}.0,{two}.0&h=1");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var doc = Assert.Single((await Json(res))["lots"]!.AsArray())!;
        Assert.Equal((one, 1L), ((long)doc["id"]!, (long)doc["rev"]!));
        Assert.Single(doc["bids"]!.AsArray());
        Assert.True(JsonNode.DeepEquals(doc, Assert.Single((await Json(await Ask(anon, $"{one}.0,{two}.0", bids: true)))["lots"]!.AsArray())));
        // kept a second for everyone, by the edge and never by a browser
        Assert.True(res.Headers.CacheControl is { Public: true, MaxAge.TotalSeconds: 0, SharedMaxAge.TotalSeconds: 1 });
        Assert.Null(res.Headers.Age);
        Assert.StartsWith("max-age=1", Assert.Single(res.Headers.GetValues("Surrogate-Control")), StringComparison.Ordinal);
        // when it was asked and when it was answered, by our clock, so the page's countdown goes by it too
        var said = Assert.Single(res.Headers.GetValues("X-Now")).Split(' ').Select((x) => long.Parse(x, CultureInfo.InvariantCulture)).ToArray();
        Assert.Equal(2, said.Length);
        Assert.InRange(said[0], before - 50, said[1]);
        Assert.InRange(said[1], said[0], DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 50);
        // nothing new, just the price for a list, and what isn't a list of listings
        Assert.Empty((await Json(await Look($"{one}.1,{two}.0&h=1")))["lots"]!.AsArray());
        Assert.Null(Assert.Single((await Json(await Look($"{one}.0")))["lots"]!.AsArray())!["bids"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await Look("5")).StatusCode);
    }

    /// <summary>
    /// "Nothing's changed" from a live server the database isn't answering would leave everyone it's telling on an old price: it says
    /// it can't say, and they look for themselves until it can.
    /// </summary>
    [Fact]
    public async Task AServerThatCantKnowSaysSo()
    {
        var lot = await ListingAsync("Test Live Cut Off");
        await using var cable = new Cable();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("ConnectionStrings:Database", cable.ConnectionString).UseSetting("Prices:CheckMs", "300").UseSetting("Prices:LostMs", "1500").UseSetting("Pulse:EveryMs", "0"));
        var anon = host.CreateClient();
        var hub = host.Services.GetRequiredService<LiveHub>();
        var waiting = Ask(anon, $"{lot}.0");
        for (var i = 0; i < 100 && !hub.Now.Hearing; i++) await Task.Delay(50);
        Assert.True(hub.Now.Hearing);
        cable.Cut();
        var timer = Stopwatch.StartNew();
        var res = await waiting.WaitAsync(TimeSpan.FromSeconds(15));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.InRange(timer.ElapsedMilliseconds, 1_000, 8_000);
        Assert.Equal("busy", (string?)(await Json(res))["code"]);
        timer.Restart();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Ask(anon, $"{lot}.0")).StatusCode);
        Assert.InRange(timer.ElapsedMilliseconds, 0, 900);
        // back: whoever asks is kept waiting for news again
        cable.Mend();
        for (var i = 0; i < 100 && !hub.Now.Hearing; i++) await Task.Delay(50);
        waiting = Ask(anon, $"{lot}.0");
        await Task.Delay(500);
        Assert.False(waiting.IsCompleted);
        Assert.Equal(HttpStatusCode.OK, (await Bid(api.MemberClient(await MemberAsync()), lot, 500)).StatusCode);
        Assert.Equal(1L, (long)Assert.Single((await Json(await waiting.WaitAsync(TimeSpan.FromSeconds(10))))["lots"]!.AsArray())!["rev"]!);
    }

    /// <summary>The live service on its own, as it runs in production: it does this and nothing else, and hears what the API's servers did.</summary>
    [Fact]
    public async Task OnItsOwnItHearsOfABidMadeOnAnotherServer()
    {
        var lot = await ListingAsync("Test Live Apart");
        const string secret = "the-edges-own";
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Server:Only"] = "live", ["ConnectionStrings:Database"] = TestDatabase.ApiConnectionString, ["Edge:Secret"] = secret, ["Pulse:EveryMs"] = "0", ["Logging:LogLevel:Default"] = "Warning",
        });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        Assert.True(LiveServer.Wanted(builder.Configuration));
        await using var alone = LiveServer.Build(builder);
        await alone.StartAsync();
        using var web = new HttpClient { BaseAddress = new Uri(alone.Urls.First()) };
        // only by way of the edge
        Assert.Equal(HttpStatusCode.Forbidden, (await Ask(web, $"{lot}.0")).StatusCode);
        Assert.Equal("ready", await web.GetStringAsync(new Uri("/healthz/ready", UriKind.Relative)));
        web.DefaultRequestHeaders.Add("X-Edge-Secret", secret);
        Assert.Equal(HttpStatusCode.NotFound, (await web.GetAsync(new Uri("/api/home", UriKind.Relative))).StatusCode);

        var waiting = Ask(web, $"{lot}.0");
        var hub = alone.Services.GetRequiredService<LiveHub>();
        for (var i = 0; i < 100 && !hub.Now.Hearing; i++) await Task.Delay(50);
        Assert.True(hub.Now.Hearing);
        var timer = Stopwatch.StartNew();
        Assert.Equal(HttpStatusCode.OK, (await Bid(api.MemberClient(await MemberAsync()), lot, 700)).StatusCode);
        var res = await waiting.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.True(timer.ElapsedMilliseconds < 2_500, $"heard after {timer.ElapsedMilliseconds} ms");
        Assert.Equal("api", Assert.Single(res.Headers.GetValues("X-Tyrebiter")));
        Assert.Equal(1L, (long)Assert.Single((await Json(res))["lots"]!.AsArray())!["rev"]!);
        // Site health hears that it's listening
        for (var i = 0; i < 100 && await api.Database.RunAsync("select value ->> 'ms' from health_marks where key = 'live'") is null; i++) await Task.Delay(50);
        Assert.InRange(int.Parse((string)(await api.Database.RunAsync("select value ->> 'ms' from health_marks where key = 'live'"))!, CultureInfo.InvariantCulture), 0, 2_000);
        // whoever's waiting as it stops is told there's nothing new, and asks another
        waiting = Ask(web, $"{lot}.1");
        await Task.Delay(300);
        await alone.StopAsync();
        Assert.Empty((await Json(await waiting.WaitAsync(TimeSpan.FromSeconds(5))))["lots"]!.AsArray());
    }

    /// <summary>What changed without anybody being told (by hand, or a telling that was lost) is found by looking, every few seconds.</summary>
    [Fact]
    public async Task ATellingThatNeverCameIsFoundAnyway()
    {
        var lot = await ListingAsync("Test Live Lost");
        await using var cable = new Cable();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("ConnectionStrings:Database", cable.ConnectionString).UseSetting("Prices:CheckMs", "400"));
        var anon = host.CreateClient();
        var hub = host.Services.GetRequiredService<LiveHub>();
        var waiting = Ask(anon, $"{lot}.0");
        for (var i = 0; i < 100 && !hub.Now.Hearing; i++) await Task.Delay(50);
        Assert.True(hub.Now.Hearing);
        await api.Database.RunAsync("update lots set current_bid = 200, bid_count = 1 where id = $1", lot);
        Assert.Equal(200m, (decimal)Assert.Single((await Json(await waiting.WaitAsync(TimeSpan.FromSeconds(10))))["lots"]!.AsArray())!["current_bid"]!);

        // the database goes away while they're waiting: they go on waiting, and have what happened as soon as it's back
        waiting = Ask(anon, $"{lot}.1");
        await Task.Delay(200);
        cable.Cut();
        await api.Database.RunAsync("update lots set current_bid = 300, bid_count = 2 where id = $1", lot);
        for (var i = 0; i < 100 && hub.Now.Hearing; i++) await Task.Delay(50);
        Assert.False(hub.Now.Hearing);
        Assert.False(waiting.IsCompleted);
        // somebody opening one we've never heard of is told we're busy, and looks for themselves
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Ask(anon, "999999998.0")).StatusCode);
        cable.Mend();
        Assert.Equal(300m, (decimal)Assert.Single((await Json(await waiting.WaitAsync(TimeSpan.FromSeconds(15))))["lots"]!.AsArray())!["current_bid"]!);
        for (var i = 0; i < 200 && !hub.Now.Hearing; i++) await Task.Delay(50);
        Assert.True(hub.Now.Hearing);
    }

    /// <summary>An auction closes the second it says, its winner told, and one that can't be closed never keeps the rest open.</summary>
    [Fact]
    public async Task AnAuctionClosesOnTheSecondAndOneThatCantIsTheOnlyOneLeft()
    {
        long good = await ListingAsync("Test Closes On Time"), bad = await ListingAsync("Test Cant Close");
        var amy = await MemberAsync();
        Assert.Equal(HttpStatusCode.OK, (await Bid(api.MemberClient(amy), good, 500)).StatusCode);
        await api.Database.RunAsync("""
            create or replace function test_cant_close() returns trigger language plpgsql as $$ begin if new.title = 'Test Cant Close' and new.status <> 'live' then raise exception 'test: it broke on %', new.id; end if; return new; end $$
            """);
        await api.Database.RunAsync("create trigger test_cant_close before update on lots for each row execute function test_cant_close()");
        try
        {
            await api.Database.RunAsync("update lots set ends_at = now() + interval '1500 milliseconds' where id in ($1, $2)", good, bad);
            var ends = (DateTime)(await api.Database.RunAsync("select ends_at from lots where id = $1", good))!;
            // somebody watching it on the page as it closes (and had it from before then: the server closing it can be a while starting)
            var rev = await RevAsync(good);
            using var host = api.WithWebHostBuilder((b) => b.UseSetting("Closer:On", "true"));
            var waiting = Ask(host.CreateClient(), $"{good}.{rev}");
            var doc = Assert.Single((await Json(await waiting.WaitAsync(TimeSpan.FromSeconds(15))))["lots"]!.AsArray())!;
            var late = DateTime.UtcNow - ends.ToUniversalTime();
            Assert.Equal("sold", (string?)doc["status"]);
            // (never early; and how late is how long the server took to start, on whatever this is run on)
            Assert.InRange(late.TotalSeconds, 0.9, 15);
            for (var i = 0; i < 100 && (long)(await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and kind = 'won'", amy))! == 0; i++) await Task.Delay(50);
            Assert.Equal("You won the Test Closes On Time", await api.Database.RunAsync("select title from notifications where user_id = $1 and kind = 'won'", amy));
            Assert.NotNull(await api.Database.RunAsync("select value ->> 'ms' from health_marks where key = 'closed'"));
            // the other's still open, tried again each time a little later, and Site health has it
            Assert.Equal("live", await api.Database.RunAsync("select status from lots where id = $1", bad));
            Assert.Equal($"P0001: test: it broke on {bad}", await api.Database.RunAsync("select error from lot_failures where what = 'close' and lot_id = $1", bad));
            Assert.Equal($"Listing {bad}: test: it broke on {bad}", await api.Database.RunAsync("select message from app_errors where name = 'A listing couldn''t be closed'"));
        }
        finally
        {
            await api.Database.RunAsync("drop trigger if exists test_cant_close on lots");
        }
        // mended: it closes the next time it's tried
        await api.Database.RunAsync("update lot_failures set again_at = now() where lot_id = $1", bad);
        await api.Services.GetRequiredService<Closer>().PassAsync();
        Assert.Equal("passed", await api.Database.RunAsync("select status from lots where id = $1", bad));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from lot_failures where lot_id = $1", bad));
        await api.Database.RunAsync("delete from app_errors where name = 'A listing couldn''t be closed'");
    }

    /// <summary>
    /// A bid counts if it reached us before the auction closed, however long it took to be worked out. The edge says when that was,
    /// and nobody else is believed.
    /// </summary>
    [Fact]
    public async Task ABidCountsFromWhenItReachedUs()
    {
        const string secret = "the-edges-own";
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Edge:Secret", secret));
        var amy = await MemberAsync();
        var client = host.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", ApiFactory.Token(amy));
        client.DefaultRequestHeaders.Add("X-Edge-Secret", secret);
        static long Ago(int ms) => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - ms;
        var lot = await ListingAsync("Test Just In Time");
        async Task Ended(int msAgo) => await api.Database.RunAsync("update lots set status = 'live', ends_at = now() - $2 * interval '1 millisecond' where id = $1", lot, msAgo);

        // it closed a third of a second ago and this has only just come
        await Ended(300);
        var res = await Bid(client, lot, 500);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("This auction isn't open for bids right now", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        // the edge had it a few seconds ago, before it closed: it's in, and like any bid at the end it gives everyone two more minutes
        await Ended(300);
        var ends = (DateTime)(await api.Database.RunAsync("select ends_at from lots where id = $1", lot))!;
        res = await Bid(client, lot, 500, Ago(4_000));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["extended"]!);
        Assert.Equal(ends.AddMinutes(2), (DateTime)(await api.Database.RunAsync("select ends_at from lots where id = $1", lot))!);
        // one that says it came a minute ago, or before it could have, isn't believed
        foreach (var at in new[] { Ago(60_000), Ago(-5_000), 5 })
        {
            await Ended(300);
            Assert.Equal(HttpStatusCode.BadRequest, (await Bid(client, lot, 900, at)).StatusCode);
        }
        // nor is anyone but the edge
        await Ended(300);
        Assert.Equal(HttpStatusCode.BadRequest, (await Bid(api.MemberClient(await MemberAsync()), lot, 900, Ago(4_000))).StatusCode);
        // and once it's closed it's closed
        await api.Database.RunAsync("update lots set ends_at = now() - interval '2 seconds' where id = $1", lot);
        await api.Services.GetRequiredService<Closer>().PassAsync();
        Task<object?> ReportsAsync() => api.Database.RunAsync("select count(*)::int from app_errors where message like $1", $"Listing {lot}: it reached us%");
        Assert.Equal(HttpStatusCode.BadRequest, (await Bid(client, lot, 900, Ago(1_000))).StatusCode);
        Assert.Equal(0, await ReportsAsync());
        // (even one that was in time, if we took too long to put it in: which our team hears about)
        Assert.Equal(HttpStatusCode.BadRequest, (await Bid(client, lot, 900, Ago(4_000))).StatusCode);
        for (var i = 0; i < 50 && await ReportsAsync() is 0; i++) await Task.Delay(100);
        Assert.Equal(1, await ReportsAsync());
    }
}
