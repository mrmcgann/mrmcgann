using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Whether a server's city is the one in charge (Cities/InCharge.cs), with a clock of the test's own and the bucket both cities share stood in
/// for: what its database says, what's said outside both (which wins), and what it takes to be sure it's been cut off, or that it hasn't.
/// (tests/cities does the rest with two real cities and people on them.)
/// </summary>
public sealed class InChargeTests : IDisposable
{
    private sealed class HandClock : TimeProvider
    {
        public long Ms { get; set; } = 1_000_000;
        public override long GetTimestamp() => Ms;
        public override long TimestampFrequency => 1_000;
    }

    /// <summary>The bucket: what it says, or that it can't be reached.</summary>
    private sealed class Bucket : HttpMessageHandler
    {
        public string? Says { get; set; }
        public bool Away { get; set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("Bearer a-pass", request.Headers.Authorization?.ToString());
            Assert.EndsWith("/storage/v1/b/cities/o/in-charge.json?alt=media", request.RequestUri!.ToString(), StringComparison.Ordinal);
            if (Away) throw new HttpRequestException("no route to host");
            return Task.FromResult(Says is null ? new HttpResponseMessage(HttpStatusCode.NotFound) : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Says, Encoding.UTF8, "application/json") });
        }
    }

    private readonly HandClock clock = new();
    private readonly Bucket bucket = new();

    public void Dispose() => bucket.Dispose();

    private InCharge Server(string here = "sydney", string kept = "cities")
    {
        var o = new CityOptions { Here = here, Bucket = kept, Token = "a-pass" };
#pragma warning disable CA2000 // (the test's own, for as long as it runs)
        var http = new HttpClient(bucket, disposeHandler: false);
#pragma warning restore CA2000
        return new InCharge(Options.Create(o), new CityStore(http, o, new CloudToken(o.Token)), NullLogger<InCharge>.Instance, clock);
    }

    private static string Word(string city, int turn) => $$"""{"city":"{{city}}","turn":{{turn}},"clusters":{"sydney":"tyrebiter","melbourne":"tyrebiter"},"by":"rory","at":"2027-01-01T00:00:00Z"}""";

    [Fact]
    public void WithOnlyTheOneCityEverythingIsAsItAlwaysWas()
    {
        using var it = Server(here: "", kept: "");
        Assert.True(it is { Only: true, Known: true, Yes: true, MayChange: true, Holding: false, Why: null });
    }

    [Fact]
    public async Task ItGoesByWhatItsOwnDatabaseSays()
    {
        using var it = Server();
        await it.ReadAsync(default);
        Assert.True(it is { Yes: false, Known: false, Why: "it hasn't heard from its database yet" });
        it.Heard("here 2");
        Assert.True(it is { Yes: true, Known: true, Turn: 2, Why: null });
        it.Heard("hold 2");
        Assert.True(it is { Yes: false, Holding: true, MayChange: true, Why: "everyone's being moved" });
        it.Heard("copy");
        Assert.True(it is { Yes: false, MayChange: false, Why: "its database is a copy of the other city's" });
        it.Heard("other 3");
        Assert.True(it is { Yes: false, MayChange: false, Turn: 3 });
        // (it couldn't be asked just now: nothing's changed)
        it.Heard("here 4");
        it.Heard(null);
        Assert.True(it is { Yes: true, Turn: 4 });
    }

    [Theory]
    // the other city's in charge, said outside both: this one was cut off, and its database still says what it always has
    [InlineData("melbourne", 3, "here 2", false)]
    [InlineData("melbourne", 2, "here 2", false)]
    // it was said before this one was: that's how it comes to be in charge
    [InlineData("melbourne", 1, "here 2", true)]
    [InlineData("sydney", 2, "here 2", true)]
    // it's this city, but a turn this database has never heard of: it's one that was left behind, or a backup that's only been put back
    [InlineData("sydney", 4, "here 2", false)]
    [InlineData("sydney", 2, "here 0", false)]
    // and the very first there's been: it's only being set up
    [InlineData("sydney", 1, "here 0", true)]
    public async Task ButWhatsSaidOutsideBothCitiesWins(string city, int turn, string database, bool yes)
    {
        using var it = Server();
        bucket.Says = Word(city, turn);
        await it.ReadAsync(default);
        it.Heard(database);
        Assert.Equal(yes, it.Yes);
        Assert.Equal(yes, it.MayChange);
        Assert.Equal(yes, it.Why is null);
    }

    [Fact]
    public async Task OneThatCantReadItAndHasNobodySentToItTakesItThatItsBeenCutOff()
    {
        using var it = Server();
        bucket.Says = Word("sydney", 1);
        it.Heard("here 1");
        await it.ReadAsync(default);
        bucket.Away = true;
        clock.Ms += 29_000;
        await it.ReadAsync(default);
        Assert.True(it.Yes);
        clock.Ms += 2_000;
        await it.ReadAsync(default);
        Assert.True(it is { Yes: false, MayChange: false });
        Assert.Contains("cut off", it.Why, StringComparison.Ordinal);

        // one person isn't enough to say it hasn't been: some corner of the edge that hasn't heard could still be sending the odd one
        it.Visitor();
        Assert.False(it.Yes);
        for (var s = 0; s < 55; s += 5)
        {
            clock.Ms += 5_000;
            it.Visitor();
            Assert.False(it.Yes);
        }
        // a minute of them on end is
        clock.Ms += 5_000;
        it.Visitor();
        Assert.True(it.Yes);
        // nobody for half a minute, and it stops again; reading the word is enough by itself
        clock.Ms += 31_000;
        Assert.False(it.Yes);
        bucket.Away = false;
        await it.ReadAsync(default);
        Assert.True(it.Yes);
    }

    [Fact]
    public async Task TheBucketBeingAwayNeverStopsACityPeopleAreUsing()
    {
        using var it = Server();
        bucket.Says = Word("sydney", 1);
        it.Heard("here 1");
        await it.ReadAsync(default);
        bucket.Away = true;
        for (var s = 0; s < 3600; s += 10)
        {
            clock.Ms += 10_000;
            it.Visitor();
            await it.ReadAsync(default);
            Assert.True(it.Yes);
        }
        Assert.True(it.Visited);
        clock.Ms += 11_000;
        Assert.False(it.Visited);
    }
}

/// <summary>The other city's servers and jobs, kept on what everyone's on and asleep (Cities/CityWorld.cs, CityParts.cs), against a stand-in for Google in each city.</summary>
public sealed class CityWorldTests
{
    /// <summary>Each city's own Google Cloud, by the region in the address; and the bucket.</summary>
    private sealed class Google(FakeCloud sydney, FakeCloud melbourne) : HttpMessageHandler
    {
        public string Says { get; set; } = """{"city":"sydney","turn":1,"clusters":{}}""";
        private readonly HttpMessageInvoker s1 = new(sydney), m2 = new(melbourne);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var at = request.RequestUri!.ToString();
            if (at.Contains("/b/cities/o/", StringComparison.Ordinal)) return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Says) };
            var there = at.Contains("/locations/m2/", StringComparison.Ordinal) || (at.Contains("/operations/", StringComparison.Ordinal) && Last == m2);
            request.RequestUri = new Uri(at.Replace("/locations/m2/", "/locations/l/", StringComparison.Ordinal).Replace("/locations/s1/", "/locations/l/", StringComparison.Ordinal));
            Last = there ? m2 : s1;
            return await Last.SendAsync(request, cancellationToken);
        }

        private HttpMessageInvoker? Last { get; set; }
        protected override void Dispose(bool disposing) { s1.Dispose(); m2.Dispose(); base.Dispose(disposing); }
    }

    private static CityOptions Options() => new()
    {
        Here = "sydney", Bucket = "cities", Project = "p", Places = "sydney=s1,melbourne=m2", RunUrl = FakeCloud.Run, Token = "a-pass", Standby = true, Copies = true, Servers = "api=2,web=2", Pace = new() { PollMs = 1, Wake = 10 },
    };

    [Fact]
    public async Task TheOtherCityIsPutOnWhateverEveryonesOnAndLeftAsleep()
    {
        using var sydney = new FakeCloud("new");
        using var melbourne = new FakeCloud("old");
        melbourne.Jobs["backup"] = melbourne.Jobs["city"] = "reg/api@old";
        // (one that went up while it had servers of its own)
        melbourne.Services["api"]["template"]!["scaling"] = new JsonObject { ["minInstanceCount"] = 2, ["maxInstanceCount"] = 40 };
        using var google = new Google(sydney, melbourne);
        using var http = new HttpClient(google);
        List<string> said = [];
        var world = new CityWorld(http, http, Options(), new Dictionary<string, string>(), "", said.Add);

        await UpdateJob.OtherCityAsync(world, default);
        Assert.All((string[])["api", "live", "web"], (s) => Assert.EndsWith("@new", melbourne.Image(s), StringComparison.Ordinal));
        Assert.All((string[])["database", "update", "backup", "city"], (j) => Assert.Equal("reg/api@new", melbourne.Jobs[j]));
        Assert.Equal("{\"maxInstanceCount\":40}", melbourne.Services["api"]["template"]!["scaling"]!.ToJsonString());
        Assert.All((string[])["api", "live", "web"], (s) => Assert.EndsWith(" 100", melbourne.On(s), StringComparison.Ordinal));
        // (and each says which it was on, for whoever has to put it back there with nothing but Google to go by)
        Assert.All((string[])["api", "live", "web"], (s) => Assert.Equal($"{s}-1", melbourne.Services[s]["annotations"]![Updater.Was]!.ToString()));
        Assert.Equal("Melbourne's servers are on the same version now (api, live, web).", said[^1]);
        Assert.Empty(sydney.Did);

        // and again changes nothing
        var did = melbourne.Did.Count;
        Assert.Empty(await world.SameAsync("sydney", "melbourne", null, default));
        Assert.Equal(did, melbourne.Did.Count);

        // a version that's gone up in a city that isn't in charge any more leaves the other alone
        using var other = new FakeCloud("newer");
        using var since = new Google(other, melbourne) { Says = """{"city":"melbourne","turn":2,"clusters":{}}""" };
        using var asked = new HttpClient(since);
        await UpdateJob.OtherCityAsync(new CityWorld(asked, asked, Options(), new Dictionary<string, string>(), "", said.Add), default);
        Assert.EndsWith("@new", melbourne.Image("api"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ACitysServersAreWokenAndLetSleep()
    {
        using var sydney = new FakeCloud();
        using var melbourne = new FakeCloud();
        using var google = new Google(sydney, melbourne);
        using var http = new HttpClient(google);
        var world = new CityWorld(http, http, Options(), new Dictionary<string, string>(), "", (_) => { });
        await world.KeepAsync("melbourne", going: true, null, default);
        Assert.Equal((2, 0, 2), (CloudRun.Kept(melbourne.Services["api"]), CloudRun.Kept(melbourne.Services["live"]), CloudRun.Kept(melbourne.Services["web"])));
        // waking them doesn't touch which version's up
        Assert.DoesNotContain(melbourne.Did, (d) => d.Contains(" up ", StringComparison.Ordinal));
        melbourne.Services["web"]["template"]!["scaling"] = new JsonObject { ["minInstanceCount"] = 2 };
        await world.KeepAsync("melbourne", going: false, null, default);
        Assert.All((string[])["api", "live", "web"], (s) => Assert.Equal((0, 0), (CloudRun.Kept(melbourne.Services[s]), CloudRun.KeptOwn(melbourne.Services[s]))));
        Assert.Equal("reg/web@old", melbourne.Image("web"));
    }

    [Theory]
    // the other city looks at itself, and does the moving; a backup's put back where it's kept; the rest is done where the database is
    [InlineData("city", "check", null, "melbourne")]
    [InlineData("city", "over", "melbourne", "melbourne")]
    [InlineData("city", "over", "sydney", "sydney")]
    [InlineData("backup", "copied", null, "sydney")]
    [InlineData("backup", "sealed", null, "sydney")]
    [InlineData("backup", "restored", null, "melbourne")]
    [InlineData("backup", "opened", null, "sydney")]
    public void EachJobIsRunInTheCityItsAbout(string job, string command, string? to, string where)
    {
        Assert.Equal(where, CloudCityStart.In(Options(), job, command, to));
        // with only the one, everything's there
        Assert.Equal("sydney", CloudCityStart.In(new CityOptions { Places = "sydney=s1", Restores = true }, job, command, null));
    }

    [Fact]
    public void AnImageIsTheSameOneInEitherCitysRegistryAndADatabaseIsTheSameByEitherOfItsNames()
    {
        using var http = new HttpClient();
        var world = new CityWorld(http, http, Options(), new Dictionary<string, string>(), "", (_) => { });
        Assert.Equal("m2-docker.pkg.dev/p/tyrebiter/api@sha256:12", world.ImageIn("s1-docker.pkg.dev/p/tyrebiter/api@sha256:12", "sydney", "melbourne"));
        Assert.True(AlloyDb.Same("projects/p/locations/s1/clusters/tyrebiter", "projects/123456/locations/s1/clusters/tyrebiter"));
        Assert.False(AlloyDb.Same("projects/p/locations/s1/clusters/tyrebiter", "projects/p/locations/m2/clusters/tyrebiter"));
        Assert.Equal("12:30:05 am on 1 January (Brisbane time)", CityWorld.Brisbane(new DateTimeOffset(2026, 12, 31, 14, 30, 5, TimeSpan.Zero)));
    }

    [Fact]
    public async Task NothingHereDeletesADatabaseButOneItMadeItself()
    {
        using var http = new HttpClient();
        var alloy = new AlloyDb(new CloudApi(http, new CloudToken("a-pass"), 1, (_) => { }), Options());
        await Assert.ThrowsAsync<InvalidOperationException>(() => alloy.DoneWithAsync("s1", "tyrebiter", 1, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => alloy.PutBackAsync("a-backup", "s1", "tyrebiter", 2, 1, null, default));
    }
}

/// <summary>
/// What a server does in a city that isn't in charge, and our team's page (migration 179): it shows everything and takes nothing, whoever asks
/// and however; an owner asks for everyone to be moved, and the job that does it is sent for straight away.
/// </summary>
[Collection("api")]
public sealed class CityApiTests(ApiFactory api) : IAsyncLifetime
{
    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync() => await api.Database.RunAsync("with a as (delete from city_moves), b as (delete from backup_runs), c as (delete from settings where key in ('city', 'updates')), d as (delete from updates) delete from health_marks where key like 'city%' or key like 'backup%'");

    private sealed class FakeStart : ICityStart
    {
        public List<string> Sent { get; } = [];
        public bool Away { get; set; }
        public bool Ready => true;
        public Task StartAsync(JsonObject due, CancellationToken ct = default)
        {
            if (Away) throw new CloudException("Google didn't answer");
            lock (Sent) Sent.Add($"{due["job"]} {due["command"]} {due["to"]}".TrimEnd());
            return Task.CompletedTask;
        }
    }

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<(HttpStatusCode Status, JsonObject Answer)> PostAsync(HttpClient c, string path, object body)
    {
        using var res = await c.PostAsJsonAsync(At(path), body);
        return (res.StatusCode, JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? []);
    }

    private static async Task<JsonObject> GetAsync(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(At(path)))!.AsObject();

    /// <summary>What the outside watcher reads, whichever way it says everything is (here its clock has never run).</summary>
    private static async Task<JsonObject> HealthAsync(HttpClient c)
    {
        TelemetryEndpoints.ForgetHealth();
        using var res = await c.GetAsync(At("/api/health"));
        return JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
    }

    /// <summary>What its database says of a server's city, as it's asked every second (the tests don't look at anything by themselves).</summary>
    private async Task HearAsync(WebApplicationFactory<Program> host, string city) => host.Services.GetRequiredService<InCharge>().Heard((await api.Database.RunAsync("select city_now($1)", city))!.ToString());

    private async Task<HttpClient> StaffAsync(WebApplicationFactory<Program> host, string tag, params string[] roles)
    {
        var (id, email) = (Guid.NewGuid(), $"{tag}.{Guid.NewGuid():N}@example.com");
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set first_name = $2, last_name = 'Cities', role = 'admin' where id = $1", id, tag);
        await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        var client = host.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return client;
    }

    private static async Task<bool> SoonAsync(Func<bool> so)
    {
        for (var i = 0; i < 100 && !so(); i++) await Task.Delay(50);
        return so();
    }

    [Fact]
    public async Task ACityThatIsntInChargeShowsEverythingAndTakesNothing()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("City:Here", "melbourne").UseSetting("Cron:Secret", "a-secret-for-the-clock"));
        using var client = host.CreateClient();
        await api.Database.RunAsync("select city_start('sydney')");
        await HearAsync(host, "melbourne");

        // it can be looked around, and says which city it is and why it's taking nothing
        using (var home = await client.GetAsync(At("/api/home"))) Assert.Equal(HttpStatusCode.OK, home.StatusCode);
        var said = await GetAsync(client, "/healthz/city");
        Assert.Equal(("melbourne", false, "its database hasn't been told it's in charge", 1), (said["city"]!.ToString(), said["in_charge"]!.GetValue<bool>(), said["why"]!.ToString(), (int)said["turn"]!));
        Assert.Equal("melbourne", (await HealthAsync(client))["city"]!.ToString());

        // a press is refused before anything's begun, as something to send again in a moment
        var press = await PostAsync(client, "/api/auth/signin", new { email = "a@example.com", password = "x" });
        Assert.Equal((HttpStatusCode.ServiceUnavailable, "busy"), (press.Status, press.Answer["code"]!.ToString()));
        Assert.Contains("switching to its backup system", press.Answer["error"]!.ToString(), StringComparison.Ordinal);
        // and whatever a server would do by itself is refused by the database, as nobody's fault
        var db = host.Services.GetRequiredService<Db>();
        var refused = await Assert.ThrowsAsync<DbBusyException>(() => db.ScalarAsync(Caller.Service, "insert into health_marks (key, at, value) values ('city_test', now(), '{}') returning key", []));
        Assert.Equal(Trouble.Moving, refused.Trouble);
        // its clock has nothing to do
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "a-secret-for-the-clock");
        foreach (var path in (string[])["/api/cron/process", "/api/cron/send"]) Assert.Equal("its database hasn't been told it's in charge", (await GetAsync(client, path))["standing_by"]!.ToString());
        client.DefaultRequestHeaders.Authorization = null;

        // everyone's moved here: from then on it's this one that does it all
        await api.Database.RunAsync("select city_begin('melbourne', 2)");
        await HearAsync(host, "melbourne");
        Assert.True((await GetAsync(client, "/healthz/city"))["in_charge"]!.GetValue<bool>());
        Assert.NotEqual(HttpStatusCode.ServiceUnavailable, (await PostAsync(client, "/api/watch", new { lotId = 1 })).Status);
        Assert.Equal("city_test", await db.ScalarAsync(Caller.Service, "insert into health_marks (key, at, value) values ('city_test', now(), '{}') returning key", []));

        // and while they're being moved again, what's going on is finished and nothing more's begun
        await api.Database.RunAsync("select city_hold(30)");
        await HearAsync(host, "melbourne");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await PostAsync(client, "/api/watch", new { lotId = 1 })).Status);
        Assert.Equal("city_test", await db.ScalarAsync(Caller.Service, "update health_marks set at = now() where key = 'city_test' returning key", []));
    }

    [Fact]
    public async Task WithOnlyTheOneCityNothingSaysOtherwise()
    {
        using var client = api.CreateClient();
        Assert.Null((await HealthAsync(client))["city"]);
        var said = await GetAsync(client, "/healthz/city");
        Assert.Equal(("", true), (said["city"]!.ToString(), said["in_charge"]!.GetValue<bool>()));
        using var owner = await StaffAsync(api, "Olive", "owner");
        var page = await GetAsync(owner, "/api/admin/backup-city");
        Assert.Equal((false, false, "one"), (page["set"]!["two"]!.GetValue<bool>(), page["set"]!["ready"]!.GetValue<bool>(), page["not_now"]!["why"]!.ToString()));
        var no = await PostAsync(owner, "/api/admin/city-move", new { to = "melbourne", why = "To see that it works" });
        Assert.Equal(HttpStatusCode.BadRequest, no.Status);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from city_moves"));
    }

    [Fact]
    public async Task AnOwnerAsksForEveryoneToBeMovedAndTheJobIsSentForStraightAway()
    {
        var start = new FakeStart();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("City:Here", "sydney").UseSetting("City:Project", "p").UseSetting("City:Standby", "true").UseSetting("City:Copies", "true").UseSetting("City:Restores", "true")
            .ConfigureTestServices((s) => s.AddSingleton<ICityStart>(start)));
        await api.Database.RunAsync("select city_start('sydney')");
        await HearAsync(host, "sydney");
        // (nothing's about to close, whatever the tests before left)
        await api.Database.RunAsync("update lots set ends_at = ends_at + interval '3 hours' where status = 'live' and method = 'auction' and bid_count > 0 and ends_at < now() + interval '1 hour'");
        using var owner = await StaffAsync(host, "Olive", "owner");
        using var tech = await StaffAsync(host, "Tess", "tech");
        using var sales = await StaffAsync(host, "Sam", "sales");

        var page = await GetAsync(tech, "/api/admin/backup-city");
        Assert.Equal(("sydney", true, true, false, true), (page["city"]!["city"]!.ToString(), page["set"]!["two"]!.GetValue<bool>(), page["set"]!["standby"]!.GetValue<bool>(), page["set"]!["sealed"]!.GetValue<bool>(), page["set"]!["restores"]!.GetValue<bool>()));
        Assert.Null(page["not_now"]);
        using (var none = await sales.GetAsync(At("/api/admin/backup-city"))) Assert.Equal(HttpStatusCode.Forbidden, none.StatusCode);

        // only an owner, and only with why
        var ask = new { to = "melbourne", why = "To see that it works" };
        Assert.Equal(HttpStatusCode.Forbidden, (await PostAsync(tech, "/api/admin/city-move", ask)).Status);
        var no = await PostAsync(owner, "/api/admin/city-move", new { to = "melbourne", why = "no" });
        Assert.Equal((HttpStatusCode.BadRequest, true), (no.Status, no.Answer["error"]!.ToString().StartsWith("Say why", StringComparison.Ordinal)));
        Assert.Empty(start.Sent);

        var yes = await PostAsync(owner, "/api/admin/city-move", ask);
        Assert.Equal(HttpStatusCode.OK, yes.Status);
        Assert.Equal(("asked", "Olive Cities", "To see that it works"), (yes.Answer["page"]!["going"]!["status"]!.ToString(), yes.Answer["page"]!["going"]!["by"]!.ToString(), yes.Answer["page"]!["going"]!["why"]!.ToString()));
        Assert.True(await SoonAsync(() => { lock (start.Sent) return start.Sent.Contains("city over melbourne"); }));
        Assert.Equal("city-move ok", (await api.Database.RunAsync("select action || ' ' || outcome from admin_audit where action = 'city-move' order by id desc limit 1"))?.ToString());

        // and it's let go of until it's begun
        var back = await PostAsync(owner, "/api/admin/city-cancel", new { });
        Assert.Equal((HttpStatusCode.OK, true, "stopped"), (back.Status, back.Answer["page"]!["going"] is null, back.Answer["page"]!["moves"]![0]!["status"]!.ToString()));
        var late = await PostAsync(owner, "/api/admin/city-cancel", new { });
        Assert.Equal((HttpStatusCode.BadRequest, true), (late.Status, late.Answer["error"]!.ToString().StartsWith("It's begun", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task OneThatCouldntBeSentForIsSentForAgain()
    {
        var start = new FakeStart { Away = true };
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("City:Here", "sydney").UseSetting("City:Project", "p").ConfigureTestServices((s) => s.AddSingleton<ICityStart>(start)));
        await api.Database.RunAsync("select city_start('sydney')");
        await HearAsync(host, "sydney");
        await api.Database.RunAsync("insert into city_moves (kind, from_city, to_city, why) values ('over', 'sydney', 'melbourne', 'A rehearsal')");
        var starter = host.Services.GetRequiredService<CityStarter>();
        Assert.True(starter is { Ready: true, Two: true });
        await Assert.ThrowsAsync<CloudException>(() => starter.CheckAsync());
        start.Away = false;
        Assert.Equal("city over", await starter.CheckAsync());
        // (and not again while it could be doing it)
        Assert.Null(await starter.CheckAsync());
        Assert.Equal(["city over melbourne"], start.Sent);
    }
}
