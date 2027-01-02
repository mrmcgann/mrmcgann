using System.Net;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The updater (Updates/Updater.cs; migration 178), against a stand-in for Google Cloud and our own real record: a good version goes to a
/// few people first, then everyone, the servers before the website; one that's worse than the one before is put back by itself, and so is
/// one our team asks for; one that won't start, or whose database change can't be made, never has anyone on it; one whose updater stopped
/// half way is carried on by another; and all of it when Google or our own record can't be reached. (tests/updates does the same with the
/// real servers and a crowd.)
/// </summary>
[Collection("api")]
public sealed class UpdaterTests(ApiFactory api) : IAsyncLifetime
{
    private const string New = "abcdef0";
    private static readonly string Release = New + new string('1', 33);
    private static readonly Pace Quick = new()
    {
        Settle = 0, Look = 0, Least = 0, Asked = 0, Most = 1, AfterDatabase = 0, Watch = 0, Poll = 1, Lost = 1, Database = 20, Start = 20,
    };

    private readonly List<string> said = [];

    public async Task InitializeAsync()
    {
        await CleanAsync();
        await api.Database.RunAsync("update incidents set status = 'resolved', resolved_at = now() where status <> 'resolved'");
    }

    public Task DisposeAsync() => CleanAsync();

    private async Task CleanAsync()
    {
        await api.Database.RunAsync("delete from updates");
        await api.Database.RunAsync("delete from version_slots");
        await api.Database.RunAsync("delete from version_servers");
        await api.Database.RunAsync("delete from settings where key = 'updates'");
    }

    private static UpdateOptions Options(Pace? pace = null) => new()
    {
        Project = "p", Region = "l", RunUrl = FakeCloud.Run, MonitoringUrl = FakeCloud.Monitoring, Token = "a-pass", SiteUrl = FakeCloud.Site, Pace = pace ?? Quick,
    };

    private static async Task AskAsync(UpdateRecord record, string? release = null, object? more = null)
    {
        var r = release ?? Release;
        var p = new JsonObject
        {
            ["release"] = r, ["by"] = "the pipeline", ["urgent"] = true, ["changes"] = new JsonArray("Something new"),
            ["images"] = new JsonObject { ["api"] = $"reg/api@{r[..7]}", ["web"] = $"reg/web@{r[..7]}" },
        };
        foreach (var (k, v) in JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(more ?? new { }))!.AsObject()) p[k] = v?.DeepClone();
        await record.AskAsync(p, default);
    }

    /// <summary>What a version has answered, in the next minute (so it's counted whenever the updater began looking), or before it all began.</summary>
    private Task<object?> CountAsync(string service, string version, int asked, int failed, bool before = false, int slot = 1)
    {
        var times = new int[10];
        times[slot] = asked - failed;
        return api.Database.RunAsync(
            "insert into version_slots (at, service, version, asked, failed, times) values (date_trunc('second', now()) + $1::interval, $2, $3, $4, $5, $6) on conflict (at, service, version) do update set asked = excluded.asked, failed = excluded.failed, times = excluded.times",
            before ? "-20 minutes" : "1 minute", service, version, asked, failed, times);
    }

    private Task<int> RunAsync(FakeCloud cloud, IUpdateRecord record, UpdateOptions? options = null)
    {
        var o = options ?? Options();
#pragma warning disable CA2000 // (the test's own, for as long as it runs)
        var http = new HttpClient(cloud, disposeHandler: false);
#pragma warning restore CA2000
        return new Updater(new CloudRun(http, o, said.Add), record, new Tries(http, o, ""), o, said.Add).RunAsync(default);
    }

    private static UpdateRecord Record() => new(TestDatabase.ApiConnectionString);

    private async Task<(string Status, string? Why, string? TookOver, int Share)> LastAsync()
    {
        var o = JsonNode.Parse((await api.Database.RunAsync("select jsonb_build_object('status', status, 'why', why, 'took', took_over, 'share', coalesce(share, -1))::text from updates order by id desc limit 1"))!.ToString()!)!;
        return (o["status"]!.ToString(), o["why"]?.ToString(), o["took"]?.ToString(), (int)o["share"]!);
    }

    private async Task<string> HappenedAsync() => (await api.Database.RunAsync("select string_agg(words, E'\\n' order by id) from update_events where update_id = (select max(id) from updates)"))!.ToString()!;

    [Fact]
    public async Task AGoodVersionGoesToAFewPeopleFirstThenEveryoneTheServersBeforeTheWebsite()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        foreach (var s in (string[])["api", "live", "web"])
        {
            await CountAsync(s, $"{s}-1", 5000, 2);
            await CountAsync(s, $"{s}-1", 5000, 2, before: true);
        }
        cloud.Sent = async (service, share) => { if (share > 0) await CountAsync(service, CloudRun.Last(cloud.Services[service]["latestReadyRevision"])!, 300, 0); };
        // (how many are kept going is said for the whole service, so a version nobody's on yet is given as many of its own)
        cloud.Services["api"]["scaling"] = new JsonObject { ["minInstanceCount"] = 3 };
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.Equal((3, 0), (CloudRun.KeptOwn(cloud.Services["api"]), CloudRun.KeptOwn(cloud.Services["web"])));

        Assert.Equal("""
            job database reg/api@abcdef0
            api up reg/api@abcdef0
            api new 0
            api new 0
            live up reg/api@abcdef0
            live new 0
            live new 0
            api new 5
            live new 5
            api new 25
            live new 25
            api new 50
            live new 50
            api new 100
            live new 100
            web up reg/web@abcdef0
            web new 0
            web new 0
            web new 5
            web new 25
            web new 50
            web new 100
            api new 100
            live new 100
            web new 100
            """.ReplaceLineEndings("\n"), string.Join('\n', cloud.Did));
        // the version before has stopped, but its name's kept; and this version looks after the next
        Assert.All(cloud.Services, (s) => Assert.EndsWith(" 100", cloud.On(s.Key), StringComparison.Ordinal));
        Assert.All(cloud.Services, (s) => Assert.Equal($"{s.Key}-1", s.Value["annotations"]![Updater.Was]!.ToString()));
        Assert.Equal("reg/api@abcdef0", cloud.Jobs["update"]);
        var last = await LastAsync();
        Assert.Equal(("done", "old", 100), (last.Status, last.TookOver, last.Share));
        var words = await HappenedAsync();
        Assert.Contains("Everyone's on version old", words, StringComparison.Ordinal);
        Assert.Contains("5 in a hundred people are on the new version of the API and live prices.", words, StringComparison.Ordinal);
        Assert.Contains("the API answered all 300 things it was asked, and half took up to 38 milliseconds (the version before: all but 2 of 5,000, and up to 38 milliseconds)", words, StringComparison.Ordinal);
        Assert.Contains("Done: everyone's on it.", words, StringComparison.Ordinal);
        // and there's nothing left to do
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.Equal("There's nothing to do.", said[^1]);
    }

    [Fact]
    public async Task OneThatFailsMoreThanTheOneBeforeIsPutBackByItselfAndOurTeamsTold()
    {
        var (tess, email) = (Guid.NewGuid(), $"tess.{Guid.NewGuid():N}@example.com");
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", tess, email);
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Tess' where id = $1", tess);
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        await CountAsync("api", "api-1", 5000, 3);
        cloud.Sent = async (service, share) => { if (service == "api" && share == 25) await CountAsync("api", "api-2", 900, 9); };
        Assert.Equal(1, await RunAsync(cloud, record));

        // (the website's new version never went up)
        Assert.Equal(("api-1 100", "live-1 100", "web-1 100"), (cloud.On("api"), cloud.On("live"), cloud.On("web")));
        Assert.DoesNotContain(cloud.Did, (d) => d.StartsWith("web", StringComparison.Ordinal));
        var last = await LastAsync();
        Assert.Equal(("undone", 0), (last.Status, last.Share));
        Assert.Equal("The API: 9 of its 900 answers failed (1%), and 3 of 5,000 of the version before's (0.06%).", last.Why);
        Assert.Equal("[\"old\"]", (await api.Database.RunAsync("select to_jsonb(releases_fine())::text"))!.ToString());
        Assert.Equal("An update was put back: version abcdef0", (await api.Database.RunAsync("select title from outbox where user_id = $1 and channel = 'email' and link = '/admin/updates'", tess))?.ToString());
        await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", tess);
        // and it isn't taken again
        await Assert.ThrowsAsync<PostgresException>(() => AskAsync(record));
    }

    [Theory]
    [InlineData("slower")]
    [InlineData("faults")]
    [InlineData("google")]
    [InlineData("silent")]
    [InlineData("stopping")]
    public async Task ItsPutBackForAnythingElseThatsWorse(string how)
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        await CountAsync("api", "api-1", 5000, 0, slot: 1);
        await CountAsync("api", "api-1", 5000, 0, before: true, slot: 1);
        cloud.Counted[("api", "api-1")] = (5000, 1);
        var fingerprint = $"update-{Guid.NewGuid():N}";
        cloud.Sent = async (service, share) =>
        {
            if (service != "api" || share != 5) return;
            await CountAsync("api", "api-2", 400, 0, slot: how == "slower" ? 5 : 1);
            if (how == "faults")
                await api.Database.RunAsync("insert into app_errors (fingerprint, source, name, message, route, count, first_release, release, first_seen, last_seen) values ($1, 'server', 'NullReferenceException', 'Nothing there', '/api/home', 4, 'abcdef0', 'abcdef0', now() + interval '1 minute', now())", fingerprint);
            if (how == "google") cloud.Counted[("api", "api-2")] = (400, 12);
            if (how == "silent") cloud.Says = (image, path) => path == "/api/home" && image.EndsWith(New, StringComparison.Ordinal) ? (HttpStatusCode.BadGateway, "") : null;
        };
        // (long enough at each to look a few times)
        var heard = new Lost(record, () => false, (version) => how == "stopping" && version == "api-2" ? 2 : 0);
        Assert.Equal(1, await RunAsync(cloud, heard, Options(new Pace { Settle = 0, Look = 0, Least = 0, Asked = 1_000_000, Most = 3, AfterDatabase = 0, Watch = 0, Poll = 1, Lost = 5, Database = 20, Start = 20, Counted = 0 })));
        await api.Database.RunAsync("delete from app_errors where fingerprint = $1", fingerprint);
        var last = await LastAsync();
        Assert.Equal("undone", last.Status);
        Assert.Equal(how switch
        {
            "slower" => "The API is slower: half of its answers take up to 600 milliseconds, and the version before's 38 milliseconds.",
            "faults" => "Something new went wrong 4 times on our servers: NullReferenceException: Nothing there (/api/home).",
            "stopping" => "The API: it keeps stopping by itself: 2 of its servers have gone without being told to, and none of the version before's.",
            // (a server that stops takes what it was doing with it: only Google knows of those)
            "google" => "The API, as Google counts it: 12 of its 400 answers failed (3%), and 1 of 5,000 of the version before's (0.02%). Its own servers had counted none of those, which is how it looks when they stop half way.",
            _ => "The API stopped answering at its own address (/api/home: 502).",
        }, last.Why);
        Assert.Equal("api-1 100", cloud.On("api"));
    }

    [Fact]
    public async Task SomethingThatsOnlyJustBegunIsntLostInAllThatWentWellBefore()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        await CountAsync("api", "api-1", 5000, 0, before: true);
        await api.Database.RunAsync("insert into version_slots (at, service, version, asked, failed, times) values (now() - interval '5 minutes', 'api', 'api-2', 100000, 0, '{0,100000,0,0,0,0,0,0,0,0}')");
        // everyone's been on it for ten minutes, and it's answered a hundred thousand things; then 8 of the next 400 fail
        var asked = 0;
        var heard = new Lost(record, () => false, clock: async (now) =>
        {
            if (!said.Any((s) => s.Contains("is kept running", StringComparison.Ordinal)) || ++asked == 1) return now.AddMinutes(-10);
            if (asked == 2) await CountAsync("api", "api-2", 400, 8);
            return now;
        });
        Assert.Equal(1, await RunAsync(cloud, heard, Options(new Pace { Settle = 0, Look = 0, Least = 0, Asked = 0, Most = 1, AfterDatabase = 0, Watch = 5, Poll = 1, Lost = 5, Database = 20, Start = 20 })));
        Assert.Equal(("undone", "The API: 8 of its 400 answers failed (2%), and 0 of 5,000 of the version before's (none)."), ((await LastAsync()).Status, (await LastAsync()).Why));
        Assert.Equal(("api-1 100", "web-1 100"), (cloud.On("api"), cloud.On("web")));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AFewThatFailAtEachShareAddUpAndWhoeverCarriesOnKnowsOfThem(bool stops)
    {
        await using var first = Record();
        await using var second = Record();
        using var cloud = new FakeCloud();
        await AskAsync(first);
        var (on, going) = (0, true);
        cloud.Sent = (service, share) =>
        {
            if (service == "api") on = share;
            return stops && going && service == "live" && share == 25 ? throw new Stopped() : Task.CompletedTask;
        };
        // two of fourteen fail while 5 in a hundred are on it, and three of about forty after that: neither's enough to go by alone
        var hour = DateTimeOffset.UtcNow.AddMinutes(-30);
        Answers? Said(string version, DateTimeOffset from, DateTimeOffset? to) => from < hour ? null : (to is null ? on : 5, version) switch
        {
            (5, "api-2") => Of(14, 2), (5, "api-1") => Of(314, 0), (>= 25, "api-2") => Of(40, 3), (>= 25, "api-1") => Of(60, 0), _ => null,
        };
        if (stops)
        {
            await Assert.ThrowsAsync<Stopped>(() => RunAsync(cloud, new Lost(first, () => false, answers: Said)));
            going = false;
            await api.Database.RunAsync("update updates set seen_at = now() - interval '2 minutes'");
        }
        Assert.Equal(1, await RunAsync(cloud, new Lost(second, () => false, answers: Said)));
        Assert.Equal(("undone", "The API: 5 of its 54 answers have failed since anybody was sent to it (9.3%), and 0 of 374 of the version before's (none)."), ((await LastAsync()).Status, (await LastAsync()).Why));
        // (it goes on to the next share it was going to have, and no further)
        Assert.Equal(stops ? "api new 50" : "api new 25", cloud.Did.Last((d) => d.StartsWith("api new", StringComparison.Ordinal) && !d.EndsWith(" 0", StringComparison.Ordinal)));
        Assert.Equal(("api-1 100", "live-1 100"), (cloud.On("api"), cloud.On("live")));
    }

    /// <summary>The same as Google counts it; and its own servers are only said to have counted none when they've counted none at any share.</summary>
    [Theory]
    [InlineData(0, " Its own servers had counted none of those, which is how it looks when they stop half way.")]
    [InlineData(1, "")]
    public async Task AFewThatGoogleCountsAtEachShareAddUpToo(int own, string more)
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        (cloud.Counted[("api", "api-1")], cloud.Counted[("api", "api-2")]) = ((300, 0), (20, 2));
        var on = 0;
        cloud.Sent = (service, share) => { if (service == "api") on = share; return Task.CompletedTask; };
        var hour = DateTimeOffset.UtcNow.AddMinutes(-30);
        Answers? Said(string version, DateTimeOffset from, DateTimeOffset? to) => from < hour || version != "api-2" ? null : on == 5 || to is not null ? Of(14, own) : Of(40, 0);
        Assert.Equal(1, await RunAsync(cloud, new Lost(record, () => false, answers: Said), Options(new Pace { Settle = 0, Look = 0, Least = 0, Asked = 0, Most = 1, AfterDatabase = 0, Watch = 0, Poll = 1, Lost = 5, Database = 20, Start = 20, Counted = 0 })));
        Assert.Equal(("undone", $"The API, as Google counts it: 4 of its 40 answers have failed since anybody was sent to it (10%), and 0 of 600 of the version before's (none).{more}"), ((await LastAsync()).Status, (await LastAsync()).Why));
        Assert.DoesNotContain("api new 50", cloud.Did);
    }

    [Fact]
    public async Task OneServerThatStopsByItselfOrBothVersionsDoingItIsNobodysFault()
    {
        Assert.Null(Verdict.Stopping(1, 0));
        Assert.Null(Verdict.Stopping(2, 0, each: 2));
        Assert.Null(Verdict.Stopping(3, 2));
        Assert.Equal("it keeps stopping by itself: 5 of its servers have gone without being told to, and 2 of the version before's", Verdict.Stopping(5, 2));
        Assert.Equal("", Verdict.Uncounted(1));
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        Assert.Equal(0, await RunAsync(cloud, new Lost(record, () => false, (version) => version is "api-1" or "api-2" ? 2 : 0)));
        Assert.Equal("done", (await LastAsync()).Status);
    }

    [Fact]
    public async Task OneThatWontStartNeverHasAnyoneOnIt()
    {
        await using var record = Record();
        using var cloud = new FakeCloud { WontStart = { "reg/api@abcdef0" } };
        await AskAsync(record);
        Assert.Equal(2, await RunAsync(cloud, record));
        Assert.Equal("api-1 100", cloud.On("api"));
        var last = await LastAsync();
        Assert.Equal("stopped", last.Status);
        Assert.Equal("The new version of the API wouldn't start, so nobody was sent to it: The container didn't start and listen on its port in time.", last.Why);
        Assert.DoesNotContain(cloud.Did, (d) => d.EndsWith(" 5", StringComparison.Ordinal));
    }

    [Fact]
    public async Task WhenTheDatabaseCantBeBroughtUpToDateNothingElseIsTouched()
    {
        await using var record = Record();
        using var cloud = new FakeCloud { DatabaseFails = true };
        await AskAsync(record);
        await api.Database.RunAsync("insert into health_marks (key, at, value) values ('migrate', now() + interval '1 minute', '{\"said\": \"A migration needs something that is in use.\"}') on conflict (key) do update set at = excluded.at, value = excluded.value");
        Assert.Equal(2, await RunAsync(cloud, record));
        await api.Database.RunAsync("delete from health_marks where key = 'migrate'");
        Assert.Equal(["job database reg/api@abcdef0"], cloud.Did);
        var last = await LastAsync();
        Assert.Equal(("stopped", "The database couldn't be brought up to date, so nothing else was touched and everyone's still on the version before. A migration needs something that is in use."), (last.Status, last.Why));
    }

    [Theory]
    [InlineData("gone", "/api/lots/search: it doesn't say lots[].price, lots[].store any more, which pages and apps in people's hands still go by")]
    [InlineData("fails", "/api/stores: 500, where the version before says 200")]
    public async Task TriedAtItsOwnAddressFirstItHasToSayEverythingTheOneBeforeDoes(string how, string why)
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        cloud.Says = (image, path) => !image.EndsWith(New, StringComparison.Ordinal) ? null
            : how == "gone" && path == "/api/lots/search" ? (HttpStatusCode.OK, """{"total":2,"lots":[{"id":7,"title":"A ute"},{"id":8,"title":"A boat","extra":1}]}""")
            : how == "fails" && path == "/api/stores" ? (HttpStatusCode.InternalServerError, "") : null;
        await AskAsync(record);
        Assert.Equal(2, await RunAsync(cloud, record));
        var last = await LastAsync();
        Assert.Equal("stopped", last.Status);
        Assert.Contains(why, last.Why, StringComparison.Ordinal);
        Assert.Equal(("api-1 100", "web-1 100"), (cloud.On("api"), cloud.On("web")));
    }

    [Fact]
    public async Task AWebsiteWhosePagesArentRightTakesTheServersBackWithIt()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        cloud.Says = (image, path) => image == "reg/web@abcdef0" && path == "/sell" ? (HttpStatusCode.OK, "<html data-release=\"abcdef0\"><main></main><script src=\"main-missing1.js\"></script></html>") : null;
        await AskAsync(record);
        Assert.Equal(1, await RunAsync(cloud, record));
        var last = await LastAsync();
        Assert.Equal("undone", last.Status);
        Assert.Contains("the website wasn't right: /main-missing1.js: 404 at the site's own address, where browsers will look for it.", last.Why, StringComparison.Ordinal);
        Assert.Equal(("api-1 100", "live-1 100", "web-1 100"), (cloud.On("api"), cloud.On("live"), cloud.On("web")));
    }

    [Fact]
    public async Task OneOurTeamAsksForIsPutBackWhileItsGoingAndOnceItsDone()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        cloud.Sent = async (service, share) =>
        {
            if (service == "live" && share == 25) await record.UndoAsync("The photos are missing", "rory", default);
        };
        Assert.Equal(1, await RunAsync(cloud, record));
        Assert.Equal("api-1 100", cloud.On("api"));
        Assert.Equal("Our team asked for it to be put back: The photos are missing (asked for from outside, by rory)", (await LastAsync()).Why);

        // the next one's fine, and is put back an hour later: the version before is started again first
        cloud.Sent = null;
        await AskAsync(record, new string('9', 40));
        Assert.Equal(0, await RunAsync(cloud, record));
        cloud.Did.Clear();
        await record.UndoAsync("Bids are failing", "", default);
        Assert.Equal(1, await RunAsync(cloud, record));
        Assert.Equal(["web new 100", "web new 0", "api new 100", "api new 0", "live new 100", "live new 0", "web new 0", "api new 0", "live new 0"], cloud.Did);
        Assert.Equal(("api-1 100", "live-1 100", "web-1 100"), (cloud.On("api"), cloud.On("live"), cloud.On("web")));
        Assert.Equal(("undone", "Our team asked for it to be put back: Bids are failing"), ((await LastAsync()).Status, (await LastAsync()).Why));
    }

    /// <summary>
    /// Everyone's been moved to the other city since it went up (migration 179), where the same versions have other names (and one of those
    /// may be the same as another's here): the one before is put up there first, from that city's own copy of it, and they're sent back to that.
    /// </summary>
    [Fact]
    public async Task OnePutBackOnceEveryonesInTheOtherCityIsPutBackThere()
    {
        const string There = "australia-southeast2-docker.pkg.dev/p/t", First = "australia-southeast1-docker.pkg.dev/p/t";
        var (one, two) = (Options(), Options());
        (one.Region, two.Region) = ("australia-southeast1", "australia-southeast2");
        await using var record = Record();
        using var sydney = new FakeCloud("old", First);
        using var melbourne = new FakeCloud(New, There);
        await AskAsync(record, more: new { images = new { api = $"{First}/api@{New}", web = $"{First}/web@{New}" } });
        Assert.Equal(0, await RunAsync(sydney, record, one));
        sydney.Did.Clear();

        await record.UndoAsync("Bids are failing", "", default);
        Assert.Equal(1, await RunAsync(melbourne, record, two));
        Assert.Equal((There + "/api@old", There + "/api@old", There + "/web@old"), (melbourne.Image("api"), melbourne.Image("live"), melbourne.Image("web")));
        Assert.Equal(("api-2 100", "live-2 100", "web-2 100"), (melbourne.On("api"), melbourne.On("live"), melbourne.On("web")));
        // (nobody's sent to one before it's up beside the one they're on)
        Assert.Equal([$"web up {There}/web@old", "web new 0", "web new 100"], melbourne.Did.Where((d) => d.StartsWith("web", StringComparison.Ordinal)).Take(3));
        Assert.Contains("the one before it is up here too now (the website)", await HappenedAsync(), StringComparison.Ordinal);
        Assert.Equal("undone", (await LastAsync()).Status);
        Assert.Empty(sydney.Did);

        // and one that was handed over in the city everyone's left goes up from this one's own copy of it
        await AskAsync(record, new string('9', 40), new { images = new { api = $"{First}/api@9999999", web = $"{First}/web@9999999" } });
        Assert.Equal(0, await RunAsync(melbourne, record, two));
        Assert.Equal((There + "/api@9999999", There + "/web@9999999", There + "/api@9999999"), (melbourne.Image("api"), melbourne.Image("web"), melbourne.Jobs["update"]));
    }

    private sealed class Stopped : Exception;

    [Fact]
    public async Task OneWhoseUpdaterStoppedHalfWayIsCarriedOnByAnother()
    {
        await using (var first = Record())
        {
            using var cloud = new FakeCloud();
            await AskAsync(first);
            cloud.Sent = (service, share) => service == "live" && share == 50 ? throw new Stopped() : Task.CompletedTask;
            await Assert.ThrowsAsync<Stopped>(() => RunAsync(cloud, first));
            cloud.Sent = null;

            await using var second = Record();
            // somebody has it until it's been quiet for a while
            Assert.Equal(0, await RunAsync(cloud, second));
            Assert.Equal("Another updater has it.", said[^1]);
            await api.Database.RunAsync("update updates set seen_at = now() - interval '2 minutes'");
            cloud.Did.Clear();
            Assert.Equal(0, await RunAsync(cloud, second));
            // (the database isn't done again, nor anyone sent back to fewer)
            Assert.Equal(["api new 100", "live new 100", "web up reg/web@abcdef0"], cloud.Did.Take(3));
            Assert.Equal("done", (await LastAsync()).Status);
        }
    }

    [Fact]
    public async Task OneThatWasBeingPutBackStillIs()
    {
        await using var first = Record();
        using var cloud = new FakeCloud();
        await AskAsync(first);
        await CountAsync("api", "api-1", 5000, 3);
        var stop = true;
        cloud.Sent = async (service, share) =>
        {
            if (service == "api" && share == 25) await CountAsync("api", "api-2", 900, 90);
            if (share == 0 && cloud.Did.Contains("api new 25") && stop) throw new Stopped();
        };
        await Assert.ThrowsAsync<Stopped>(() => RunAsync(cloud, first));
        stop = false;
        await api.Database.RunAsync("update updates set seen_at = now() - interval '2 minutes'");
        await using var second = Record();
        Assert.Equal(1, await RunAsync(cloud, second));
        Assert.Equal(("api-1 100", "live-1 100"), (cloud.On("api"), cloud.On("live")));
        Assert.StartsWith("The API: 90 of its 900", (await LastAsync()).Why, StringComparison.Ordinal);
    }

    /// <summary>Our own record, out of reach from the moment <paramref name="lost"/> says so; how many of a version's servers have stopped by themselves; and what time it says it is.</summary>
    private sealed class Lost(UpdateRecord real, Func<bool> lost, Func<string, int>? gone = null, Func<DateTimeOffset, Task<DateTimeOffset>>? clock = null, Func<string, DateTimeOffset, DateTimeOffset?, Answers?>? answers = null) : IUpdateRecord
    {
        private T Reach<T>(Func<T> ask) => lost() ? throw new NpgsqlException("connection refused") : ask();
        public Task<JsonObject> AskAsync(JsonObject what, CancellationToken ct) => Reach(() => real.AskAsync(what, ct));
        public Task<JsonObject> TakeAsync(CancellationToken ct) => Reach(() => real.TakeAsync(ct));
        public Task<(bool Undo, string? Why)> SawAsync(long id, string? step, int? share, JsonObject? state, string? tookOver, IReadOnlyList<Happened> happened, CancellationToken ct) => Reach(() => real.SawAsync(id, step, share, state, tookOver, happened, ct));
        public Task EndAsync(long id, string status, string? why, CancellationToken ct) => Reach(() => real.EndAsync(id, status, why, ct));
        public Task<Answers> AnswersAsync(string service, string version, DateTimeOffset from, DateTimeOffset? to, CancellationToken ct) => Reach(() => answers?.Invoke(version, from, to) is { } said ? Task.FromResult(said) : real.AnswersAsync(service, version, from, to, ct));
        public Task<int> GoneAsync(string service, string version, DateTimeOffset from, CancellationToken ct) => Reach(() => gone is null ? real.GoneAsync(service, version, from, ct) : Task.FromResult(gone(version)));
        public Task<JsonArray> FaultsAsync(string release, DateTimeOffset from, CancellationToken ct) => Reach(() => real.FaultsAsync(release, from, ct));
        public Task<string?> DatabaseSaidAsync(DateTimeOffset from, CancellationToken ct) => Reach(() => real.DatabaseSaidAsync(from, ct));
        public Task<DateTimeOffset> NowAsync(CancellationToken ct) => Reach(async () => clock is null ? await real.NowAsync(ct) : await clock(await real.NowAsync(ct)));
        public Task PutBackAsync(string why, CancellationToken ct) => Reach(() => real.PutBackAsync(why, ct));
    }

    [Fact]
    public async Task WhenOurOwnRecordCantBeReachedEveryonesSentBack()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        var gone = false;
        var back = 0;
        cloud.Sent = (service, share) =>
        {
            if (service == "live" && share == 25) gone = true;
            // (it can be reached again a little after everyone's back)
            if (gone && share == 0 && ++back == 4) gone = false;
            return Task.CompletedTask;
        };
        // (looking again and again until there's enough to tell, which there never is)
        Assert.Equal(1, await RunAsync(cloud, new Lost(record, () => gone), Options(new Pace { Settle = 0, Look = 0, Least = 0, Asked = 1_000_000, Most = 30, AfterDatabase = 0, Watch = 0, Poll = 1, Lost = 1, Database = 20, Start = 20, Shares = "25,100" })));
        Assert.Equal(("api-1 100", "live-1 100"), (cloud.On("api"), cloud.On("live")));
        Assert.Equal(("undone", "Our own record couldn't be reached for a minute, so nobody could tell how it was doing"), ((await LastAsync()).Status, (await LastAsync()).Why));
    }

    [Fact]
    public async Task ItCanBePutBackWithNothingButGoogleToGoBy()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        Assert.Equal(0, await RunAsync(cloud, record));
        var o = Options();
        using var http = new HttpClient(cloud, disposeHandler: false);
        Assert.Equal(1, await new Updater(new CloudRun(http, o, said.Add), record, new Tries(http, o, ""), o, said.Add).BlindAsync("Nothing would load", default));
        Assert.Equal(("api-1 100", "live-1 100", "web-1 100"), (cloud.On("api"), cloud.On("live"), cloud.On("web")));
        Assert.Equal(("undone", "Nothing would load"), ((await LastAsync()).Status, (await LastAsync()).Why));
    }

    [Fact]
    public async Task TheFirstOneGoesStraightToEveryoneAsThereIsNobodyToBeCarefulOf()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        foreach (var s in cloud.Services.Values) s["template"]!["containers"]![0]!["image"] = "us-docker.pkg.dev/cloudrun/container/hello";
        cloud.Says = (image, path) => null;
        await AskAsync(record);
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.DoesNotContain(cloud.Did, (d) => d.EndsWith(" 5", StringComparison.Ordinal));
        Assert.Equal(3, cloud.Did.Count((d) => d.Contains(" up ", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task WhenTheVersionBeforeDoesntGetOnWithTheDatabaseTheNewOneGoesUpWithoutWaiting()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        await CountAsync("api", "api-1", 5000, 3, before: true);
        await CountAsync("api", "api-1", 400, 60);
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.Equal(["api new 100", "live new 100"], cloud.Did.Where((d) => d.EndsWith(" 100", StringComparison.Ordinal)).Take(2));
        Assert.DoesNotContain(cloud.Did, (d) => d.EndsWith(" 5", StringComparison.Ordinal) || d.EndsWith(" 50", StringComparison.Ordinal));
        Assert.Contains("doesn't get on with what's changed in the database (the API: 60 of its 400 answers failed", await HappenedAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task NewSettingsGoUpTheSameWayWithoutTouchingTheDatabase()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        Assert.Equal(0, await RunAsync(cloud, record));
        cloud.Did.Clear();
        // Terraform's given the API something to know, which nobody's on until it's sent up
        cloud.Services["api"]["template"]!["containers"]![0]!["env"] = new JsonArray(new JsonObject { ["name"] = "Site__Phone", ["value"] = "07 3000 0000" });
        cloud.Services["api"]["template"]!["containers"]![0]!["image"] = "reg/api@something-else";
        await AskAsync(record, more: new { what = "settings" });
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.Equal("api up reg/api@abcdef0", cloud.Did[0]);
        Assert.DoesNotContain(cloud.Did, (d) => d.StartsWith("job", StringComparison.Ordinal) || d.StartsWith("web up", StringComparison.Ordinal) || d.StartsWith("live up", StringComparison.Ordinal));
        Assert.Contains(cloud.Did, (d) => d == "api new 5");
    }

    [Fact]
    public async Task GoogleNotAnsweringForAMomentChangesNothing()
    {
        await using var record = Record();
        using var cloud = new FakeCloud();
        await AskAsync(record);
        cloud.Sent = (service, share) =>
        {
            if (service == "api" && share is 5 or 50) cloud.Silent = 2;
            return Task.CompletedTask;
        };
        Assert.Equal(0, await RunAsync(cloud, record));
        Assert.Contains(said, (s) => s.StartsWith("Google didn't answer", StringComparison.Ordinal));
    }

    private static Answers Of(long asked, long failed, int slot = 1) => new(asked, failed, [.. Enumerable.Range(0, 10).Select((i) => i == slot ? asked - failed : 0L)]);

    [Fact]
    public void AVersionIsBlamedOnlyForWhatItsMoreLikelyToHaveDoneThanNot()
    {
        // a few of a few hundred, where the one before has had none in thousands
        Assert.NotNull(Verdict.Failing(Of(300, 4), Of(5700, 0)));
        // three might be anything; so might nine when the one before's having a bad moment too
        Assert.Null(Verdict.Failing(Of(300, 3), Of(5700, 0)));
        Assert.Null(Verdict.Failing(Of(300, 9), Of(5700, 170)));
        // a slow drip in a big crowd
        Assert.Null(Verdict.Failing(Of(50_000, 60), Of(950_000, 1000)));
        Assert.NotNull(Verdict.Failing(Of(50_000, 130), Of(950_000, 1000)));
        // four and none, when each has had half the asking, is no more than four tosses of a coin; twelve and none isn't
        Assert.Null(Verdict.Failing(Of(900, 4), Of(900, 0)));
        Assert.NotNull(Verdict.Failing(Of(900, 12), Of(900, 0)));
        // both having the same bad moment, with little to go by: nothing to do with the version
        Assert.Null(Verdict.Failing(Of(21, 4), Of(23, 3)));
        // nothing to hold it to at all, or next to nothing: one in a hundred
        Assert.Null(Verdict.Failing(Of(500, 9), Answers.None));
        Assert.NotNull(Verdict.Failing(Of(1000, 100), Answers.None));
        Assert.NotNull(Verdict.Failing(Of(20, 5), Of(20, 0)));
        // more than the one before, and still next to nothing
        Assert.Null(Verdict.Failing(Of(1_000_000, 400), Of(1_000_000, 20)));
        // held to an hour ago, it's allowed twice as many
        Assert.Null(Verdict.Failing(Of(5000, 12), Of(5000, 5), together: false));
        Assert.NotNull(Verdict.Failing(Of(5000, 60), Of(5000, 5), together: false));
        // nobody's asked it anything
        Assert.Null(Verdict.Failing(Answers.None, Of(5000, 5)));

        // two with a few people on it and three with more: neither would do alone, and together they're five of nobody else's
        Assert.Null(Verdict.Failing(Of(14, 2), Of(314, 0)));
        Assert.Null(Verdict.Failing(Of(32, 3), Of(128, 0)));
        Assert.NotNull(Verdict.Failing([(Of(32, 3), Of(128, 0)), (Of(14, 2), Of(314, 0))]));
        // three altogether is still nobody's fault
        Assert.Null(Verdict.Failing([(Of(32, 1), Of(128, 0)), (Of(14, 2), Of(314, 0))]));
        // a bad moment for both once half of everyone was on it: not its doing, though all of it in one heap would say so
        Assert.NotNull(Verdict.Failing(Of(600, 40), Of(2400, 38)));
        Assert.Null(Verdict.Failing([(Of(500, 40), Of(500, 38)), (Of(100, 0), Of(1900, 0))]));
        // (nor with thousands of them, which are worked out another way)
        Assert.Null(Verdict.Failing([(Of(50_000, 2_010), Of(50_000, 1_990)), (Of(1_000, 0), Of(19_000, 0))]));
        Assert.NotNull(Verdict.Failing([(Of(50_000, 2_310), Of(50_000, 1_990)), (Of(1_000, 0), Of(19_000, 0))]));
        // next to nothing to hold it to
        Assert.Null(Verdict.Failing([(Of(30, 5), Of(30, 0)), (Of(5, 1), Of(60, 0))]));
        Assert.Equal(Verdict.AtLeastOf(3, 7, 0.5), Verdict.AtLeastOf(3, [(4, 0.5), (3, 0.5)]), 9);
        Assert.Equal(0.25 * 0.1, Verdict.AtLeastOf(3, [(2, 0.5), (1, 0.1)]), 9);
        Assert.InRange(Verdict.AtLeastOf(1_300, [(2_000, 0.5), (1_000, 0.3)]), 0.49, 0.52);

        Assert.Null(Verdict.Slower(Of(300, 0, 1), Of(5000, 0, 1)));
        Assert.Null(Verdict.Slower(Of(39, 0, 6), Of(5000, 0, 1)));
        Assert.NotNull(Verdict.Slower(Of(40, 0, 6), Of(5000, 0, 1)));
        Assert.Null(Verdict.Slower(Of(40, 0, 6), Of(99, 0, 1)));
        Assert.NotNull(Verdict.Slower(Of(300, 0, 4), Of(5000, 0, 1)));
        // a few of them slow, where some of the version before's are too; and one in five that never were
        Assert.Null(Verdict.Slower(new Answers(100, 0, [0, 90, 0, 0, 0, 10, 0, 0, 0, 0]), new Answers(1000, 0, [0, 920, 0, 0, 0, 80, 0, 0, 0, 0])));
        Assert.StartsWith("nine in ten", Verdict.Slower(new Answers(100, 0, [0, 80, 0, 0, 0, 20, 0, 0, 0, 0]), Of(5000, 0, 1)), StringComparison.Ordinal);
        // (a cold start's a little slower)
        Assert.Null(Verdict.Slower(Of(300, 0, 2), Of(5000, 0, 1)));

        Assert.Equal(0.0625, Verdict.AtLeastOf(4, 4, 0.5), 6);
        Assert.Equal(0.7734, Verdict.AtLeastOf(3, 7, 0.5), 4);
        Assert.Equal(1, Verdict.AtLeastOf(0, 9, 0.2));
        Assert.InRange(Verdict.AtLeastOf(3000, 6000, 0.5), 0.49, 0.52);
        Assert.Equal(1, Verdict.AtLeast(0, 5));
        Assert.Equal(0.5595, Verdict.AtLeast(5, 5), 3);
        Assert.Equal(0.0183, Verdict.AtLeast(10, 5) * 0.575, 2);
        Assert.InRange(Verdict.AtLeast(1000, 1000), 0.48, 0.52);
        Assert.Equal((37.5, 1200, 12800.0), (Of(10, 0, 1).Took(0.5), Of(10, 0, 6).Took(0.5), Math.Round(Of(10, 0, 9).Took(1)!.Value)));
        Assert.Equal([0, 0, 1, 9], new[] { 0.0, 25, 25.1, 9000 }.Select(Answers.SlotOf));
    }

    [Theory]
    [InlineData("""{"a":1,"b":{"c":"x"}}""", """{"b":{"c":"y","d":2},"a":5,"e":null}""", "")]
    [InlineData("""{"a":1,"b":{"c":"x"}}""", """{"a":1,"b":{}}""", "b.c")]
    [InlineData("""{"a":1}""", """{"a":"1"}""", "a as a number")]
    [InlineData("""{"on":true}""", """{"on":false}""", "")]
    [InlineData("""{"lots":[{"id":1},{"id":2,"price":5}]}""", """{"lots":[{"id":3,"price":1}]}""", "")]
    [InlineData("""{"lots":[{"id":1,"price":4},{"id":2}]}""", """{"lots":[{"id":1},{"id":3}]}""", "lots[].price")]
    [InlineData("""{"lots":[{"id":1,"price":4,"by":{"name":"x"}},{"id":2,"price":4}]}""", """{"lots":[{"id":2},{"id":1,"by":{}}]}""", "lots[].price, lots[].by.name")]
    // different listings: one has a store, or a subtitle, and the next hasn't; but what every one of a few said, something says
    [InlineData("""{"lots":[{"id":1,"price":4,"store":{"name":"x"}}]}""", """{"lots":[{"id":3}]}""", "")]
    [InlineData("""{"lots":[{"id":1,"price":4,"store":{"name":"x"}},{"id":2,"price":5},{"id":3,"price":1},{"id":4,"price":1},{"id":5,"price":9}]}""", """{"lots":[{"id":6},{"id":7}]}""", "lots[].price")]
    [InlineData("""{"faq":[{"q":"a","a":"b"},{"q":"c"}]}""", """{"faq":[{"q":"a"}]}""", "faq[].a")]
    [InlineData("""{"lots":[{"id":1}]}""", """{"lots":[]}""", "")]
    [InlineData("""{"store":{"name":"x"}}""", """{"store":null}""", "")]
    [InlineData("""{"counts":{"cars":3,"boats":1}}""", """{"counts":{"cars":4}}""", "")]
    [InlineData("""{"rows":[1]}""", """{"rows":{"n":1}}""", "rows as a list")]
    [InlineData("""{"by":{"10432":{"n":1}}}""", """{"by":{}}""", "")]
    public void WhatsGoneFromAnAnswerIsWhatPagesInPeoplesHandsWouldMiss(string was, string now, string gone) =>
        Assert.Equal(gone, string.Join(", ", Tries.Gone(JsonNode.Parse(was), JsonNode.Parse(now))));
}
