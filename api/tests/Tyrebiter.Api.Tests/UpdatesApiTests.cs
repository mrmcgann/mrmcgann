using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What everyone else has to do with a new version going up (migration 178; <see cref="UpdaterTests"/> is the updater itself): each server
/// says which version it is and counts what it answers, open pages hear which versions are fine to stay on, and our team watches, holds,
/// sends now and puts back, with the updater sent for straight away.
/// </summary>
[Collection("api")]
public sealed class UpdatesApiTests(ApiFactory api) : IAsyncLifetime
{
    private static readonly string One = new('1', 40), Two = new('2', 40);

    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync() => await api.Database.RunAsync("with a as (delete from updates), b as (delete from version_slots), d as (delete from version_servers), c as (delete from settings where key = 'updates') delete from health_marks where key = 'updates'");

    private sealed class FakeStart : IUpdateStart
    {
        public bool Ready => true;
        public int Sent;
        public bool Away;
        public Task StartAsync(CancellationToken ct = default)
        {
            Interlocked.Increment(ref Sent);
            return Away ? throw new CloudException("Google didn't answer") : Task.CompletedTask;
        }
    }

    private async Task<HttpClient> StaffAsync(WebApplicationFactory<Program> host, string tag, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{tag}.updates@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set first_name = $2, last_name = 'Updates', role = 'admin' where id = $1", id, tag);
        await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        var client = host.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return client;
    }

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<(HttpStatusCode Status, JsonObject Answer)> PostAsync(HttpClient c, string path, object body)
    {
        using var res = await c.PostAsJsonAsync(At(path), body);
        return (res.StatusCode, JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? []);
    }

    private async Task<long> AskAsync(string release, bool urgent = true) =>
        long.Parse((await api.Database.RunAsync("select update_ask(jsonb_build_object('release', $1::text, 'urgent', $2::boolean, 'by', 'a test', 'changes', jsonb_build_array('A quicker search')))->>'id'", release, urgent))!.ToString()!, System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>Until it's so, for what's done just after an answer.</summary>
    private static async Task<bool> SoonAsync(Func<bool> so)
    {
        for (var i = 0; i < 100 && !so(); i++) await Task.Delay(50);
        return so();
    }

    [Fact]
    public async Task EachServerSaysWhichVersionItIsAndOpenPagesHearWhichAreFineToStayOn()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Release", One));
        using var client = host.CreateClient();
        Assert.Equal("1111111", await client.GetStringAsync(At("/healthz/version")));

        using var none = await client.GetAsync(At("/api/version"));
        Assert.Equal("{\"fine\": []}", await none.Content.ReadAsStringAsync());
        Assert.Contains("max-age=30", none.Headers.GetValues("Surrogate-Control").Single(), StringComparison.Ordinal);
        // everyone's on the second, and the first is the one before: a page open on either is fine
        await api.Database.RunAsync("insert into updates (release, asked_by, status, share, took_over, started_at, ended_at) values ($1, 'a test', 'done', 100, '1111111', now(), now())", Two);
        using var after = api.WithWebHostBuilder((_) => { }).CreateClient();
        var fine = JsonNode.Parse(await after.GetStringAsync(At("/api/version")))!["fine"]!.AsArray().Select((x) => x!.ToString()).Order(StringComparer.Ordinal);
        Assert.Equal(["1111111", "2222222"], fine);
    }

    [Fact]
    public async Task EachVersionCountsWhatItAnswersAndTheWebsitesServersSendTheirs()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Release", One));
        using var client = host.CreateClient();
        var numbers = host.Services.GetRequiredService<VersionNumbers>();
        Assert.Equal("1111111", numbers.Version);
        for (var i = 0; i < 3; i++) (await client.GetAsync(At("/api/home"))).Dispose();
        (await client.GetAsync(At("/api/lots/999999999"))).Dispose(); // (a listing there isn't is an answer)
        // our own looking isn't people
        (await client.GetAsync(At("/healthz"))).Dispose();
        using (var tried = new HttpRequestMessage(HttpMethod.Get, "/api/home") { Headers = { { "User-Agent", "Tyrebiter-Update" } } }) (await client.SendAsync(tried)).Dispose();

        // the website's: from one of our own servers, and never through the edge
        var at = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var (one, two) = (Guid.NewGuid(), Guid.NewGuid());
        object Theirs(Guid id, string version, bool told) => new
        {
            id, version, told, slots = new object[]
            {
                new { at, asked = 7, failed = 1, times = new[] { 0, 6, 0, 0, 0, 0, 0, 0, 0, 0 } },
                new { at = at - 7200, asked = 7, failed = 1, times = new int[10] },
                new { at, asked = 7, failed = 1, times = new int[3] },
            },
        };
        var theirs = Theirs(one, "web-00002-abc", false);
        var (status, answer) = await PostAsync(client, "/api/numbers", theirs);
        Assert.Equal((HttpStatusCode.OK, 1), (status, (int)answer["taken"]!));
        (status, answer) = await PostAsync(client, "/api/numbers", Theirs(one, "Not a name", false));
        Assert.Equal((HttpStatusCode.OK, 0), (status, (int)answer["taken"]!));
        // (one that's been told to stop, and has nothing left to say but that)
        (status, _) = await PostAsync(client, "/api/numbers", new { id = two, version = "web-00002-abc", told = true, slots = Array.Empty<object>() });
        Assert.Equal(HttpStatusCode.OK, status);
        using (var outside = new HttpRequestMessage(HttpMethod.Post, "/api/numbers") { Content = JsonContent.Create(theirs), Headers = { { "X-Received", "1" } } })
            Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(outside)).StatusCode);
        using (var junk = new HttpRequestMessage(HttpMethod.Post, "/api/numbers") { Content = new StringContent("{", System.Text.Encoding.UTF8, "application/json") })
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(junk)).StatusCode);

        await numbers.SaveAsync();
        var mine = JsonNode.Parse((await api.Database.RunAsync("select version_numbers('api', '1111111', now() - interval '5 minutes', now() + interval '1 minute')::text"))!.ToString()!)!;
        Assert.Equal((4, 0), ((int)mine["asked"]!, (int)mine["failed"]!));
        Assert.Equal(4, mine["times"]!.AsArray().Sum((x) => (int)x!));
        var web = JsonNode.Parse((await api.Database.RunAsync("select version_numbers('web', 'web-00002-abc', now() - interval '5 minutes', now() + interval '1 minute')::text"))!.ToString()!)!;
        Assert.Equal((7, 1, 6), ((int)web["asked"]!, (int)web["failed"]!, (int)web["times"]![1]!));
        Assert.Equal($"{one} false,{two} true", (await api.Database.RunAsync("select string_agg(id || ' ' || (told_at is not null), ',' order by id = $1 desc) from version_servers where service = 'web'", one))?.ToString());
        Assert.Equal("1", (await api.Database.RunAsync("select count(*)::text from version_servers where service = 'api' and version = '1111111' and told_at is null"))?.ToString());
        // written once: there's nothing left to write
        await numbers.SaveAsync();
        Assert.Equal(4, (int)JsonNode.Parse((await api.Database.RunAsync("select version_numbers('api', '1111111', now() - interval '5 minutes', now() + interval '1 minute')::text"))!.ToString()!)!["asked"]!);
    }

    [Fact]
    public async Task OurTeamWatchesHoldsSendsNowAndPutsBackAndTheUpdatersSentForStraightAway()
    {
        var start = new FakeStart();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Release", One).ConfigureTestServices((s) => s.AddSingleton<IUpdateStart>(start)));
        using var tech = await StaffAsync(host, "tia", "tech");
        using var support = await StaffAsync(host, "sam", "support");
        Assert.Equal(HttpStatusCode.Forbidden, (await support.GetAsync(At("/api/admin/updates"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostAsync(support, "/api/admin/update-hold", new { on = true, why = "Because I can" })).Status);

        // held, with why; nothing's sent for while it is
        var (status, answer) = await PostAsync(tech, "/api/admin/update-hold", new { on = true, why = "no" });
        Assert.Equal(HttpStatusCode.BadRequest, status);
        (status, answer) = await PostAsync(tech, "/api/admin/update-hold", new { on = true, why = "The Easter sale is on" });
        Assert.Equal((HttpStatusCode.OK, "The Easter sale is on"), (status, answer["page"]!["hold"]!["why"]!.ToString()));
        Assert.StartsWith("Updates are on hold", answer["note"]!.ToString(), StringComparison.Ordinal);
        var id = await AskAsync(Two, urgent: false);
        var page = JsonNode.Parse(await tech.GetStringAsync(At("/api/admin/updates")))!;
        Assert.Equal((true, "1111111", "hold"), ((bool)page["ready"]!, page["version"]!.ToString(), page["waiting"]!["when"]!["why"]!.ToString()));
        await Task.Delay(200);
        Assert.Equal(0, start.Sent);

        // let go, and sent now: the updater's sent for (straight away when they're let go too, at the hours they go up in)
        (status, answer) = await PostAsync(tech, "/api/admin/update-hold", new { on = false });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Null(answer["page"]!["hold"]);
        await Task.Delay(300);
        var sent = start.Sent;
        (status, answer) = await PostAsync(tech, "/api/admin/update-now", new { updateId = id, why = "It's the fix for the photos" });
        Assert.Equal((HttpStatusCode.OK, true), (status, (bool)answer["page"]!["waiting"]!["urgent"]!));
        Assert.True(await SoonAsync(() => start.Sent == sent + 1));

        // it's going up, and somebody doesn't like the look of it
        await api.Database.RunAsync("select update_take(gen_random_uuid())");
        var one = JsonNode.Parse(await tech.GetStringAsync(At($"/api/admin/updates/{id}")))!;
        Assert.Equal(("going", "A quicker search"), (one["update"]?["status"]?.ToString() ?? one["status"]!.ToString(), (one["update"]?["changes"] ?? one["changes"])![0]!.ToString()));
        Assert.Equal(HttpStatusCode.NotFound, (await tech.GetAsync(At("/api/admin/updates/999999"))).StatusCode);
        (status, answer) = await PostAsync(tech, "/api/admin/update-undo", new { updateId = id, why = "The photos are missing" });
        Assert.Equal((HttpStatusCode.OK, "The photos are missing"), (status, answer["page"]!["going"]!["undo"]!["why"]!.ToString()));
        Assert.Equal(HttpStatusCode.NotFound, (await PostAsync(tech, "/api/admin/update-undo", new { updateId = "x", why = "The photos are missing" })).Status);
        var log = (await api.Database.RunAsync("select string_agg(action, ',' order by id) from admin_audit where target like $1", $"%{id}%"))?.ToString();
        Assert.Contains("update-now", log, StringComparison.Ordinal);
        Assert.Contains("update-undo", log, StringComparison.Ordinal);
    }

    [Fact]
    public async Task TheClockSendsForTheUpdaterAndAgainTheNextMinuteWhenGoogleWasntAnswering()
    {
        var start = new FakeStart { Away = true };
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IUpdateStart>(start)));
        using var scope = host.Services.CreateScope();
        var starter = scope.ServiceProvider.GetRequiredService<UpdateStarter>();
        Assert.False(await starter.CheckAsync());
        await AskAsync(Two);
        await Assert.ThrowsAsync<CloudException>(() => starter.CheckAsync());
        start.Away = false;
        Assert.True(await starter.CheckAsync());
        // (and one that's been sent for has a moment to get there)
        Assert.False(await starter.CheckAsync());
        Assert.Equal(2, start.Sent);
        // Site health hears what's going on
        Assert.Equal("2222222", (await api.Database.RunAsync("select value->'waiting'->>'release' from health_marks where key = 'updates'"))?.ToString());
    }
}
