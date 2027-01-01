using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What people do here, counted as it's answered (Early/Journeys.cs, migration 180): every address the API has is part of something people
/// came to do or is named as nobody's, each answer's counted once by how it went and where it was asked from, and our own looking never is.
/// </summary>
[Collection("api")]
public sealed class JourneysApiTests(ApiFactory api) : IAsyncLifetime
{
    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync()
    {
        await api.SettleAsync();
        await api.Database.RunAsync("with a as (delete from journey_minutes), b as (delete from journey_slots), c as (delete from journey_reasons), d as (delete from journey_usual) select 1");
    }

    /// <summary>A server of its own, so nothing another test asked for is among what it's counted.</summary>
    private WebApplicationFactory<Program> Own() => api.WithWebHostBuilder((b) => b.UseSetting("Release", new string('9', 40)));

    private async Task<string> CountedAsync(WebApplicationFactory<Program> host, string journey)
    {
        await host.Services.GetRequiredService<Journeys>().SaveAsync();
        return (string?)await api.Database.RunAsync("select coalesce(string_agg(part || ' ' || asked || ' ' || worked || ' ' || refused || ' ' || failed || ' ' || people, ', ' order by part), '') from (select part, sum(asked) asked, sum(worked) worked, sum(refused) refused, sum(failed) failed, sum(people) people from journey_minutes where journey = $1 group by part) x", journey) ?? "";
    }

    private static HttpRequestMessage Ask(HttpMethod how, string path, string agent, string ip, object? body = null)
    {
        var ask = new HttpRequestMessage(how, path);
        ask.Headers.TryAddWithoutValidation("User-Agent", agent);
        ask.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
        if (body is not null) ask.Content = JsonContent.Create(body);
        return ask;
    }

    [Fact]
    public void EveryAddressIsPartOfSomethingPeopleDoOrIsSaidToBeNobodys()
    {
        var unknown = new List<string>();
        var used = new HashSet<string>();
        foreach (var e in api.Services.GetServices<EndpointDataSource>().SelectMany((s) => s.Endpoints).OfType<RouteEndpoint>())
        {
            var pattern = e.RoutePattern.RawText ?? "";
            foreach (var method in e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"])
            {
                if (JourneyList.At(method, pattern) is { } journey)
                {
                    Assert.NotNull(JourneyList.Of(journey));
                    used.Add(journey);
                }
                else if (!JourneyList.NotPeople.Any((n) => pattern.StartsWith(n, StringComparison.Ordinal))) unknown.Add($"{method} {pattern}");
            }
        }
        Assert.True(unknown.Count == 0, $"Say what these are part of (JourneyList.Addresses), or that nobody came for them (NotPeople):\n{string.Join("\n", unknown.Distinct().Order())}");
        // (the website's own pages and scripts, codes and card payments are counted another way)
        Assert.Equal(["blocked", "code", "crash", "files", "pages", "paid"], JourneyList.All.Select((j) => j.Key).Except(used).Order());
    }

    [Theory]
    [InlineData("GET", "/api/lots/search", "search")]
    [InlineData("GET", "/api/lots/{id:long}", "listing")]
    [InlineData("HEAD", "/api/lots/{id:long}", "listing")]
    [InlineData("GET", "/api/lots/{id:long}/me", "mine")]
    [InlineData("POST", "/api/lots/{id:long}/enquiry", "ask")]
    [InlineData("POST", "/api/bid", "bid")]
    [InlineData("POST", "/api/auth/refresh", "stay")]
    [InlineData("POST", "/api/auth/security", "mine")]
    [InlineData("GET", "/api/stores/{slug}", "browse")]
    [InlineData("POST", "/api/stores", "business")]
    [InlineData("GET", "/api/ads/mine", "mine")]
    [InlineData("GET", "/api/cron/process", null)]
    [InlineData("GET", "/api/live", null)]
    [InlineData("GET", "/healthz", null)]
    public void EachIsWhatItLooksLike(string method, string pattern, string? journey) => Assert.Equal(journey, JourneyList.At(method, pattern));

    [Fact]
    public async Task EachAnswerIsCountedOnceByHowItWentAndWhereItWasAskedFrom()
    {
        using var host = Own();
        using var client = host.CreateClient();
        const string Web = "Mozilla/5.0 (Macintosh)", Phone = "Tyrebiter/1.0 CFNetwork/1568 Darwin/24.0", Android = "okhttp/5.1.0";
        foreach (var agent in new[] { Web, Web, Phone, Android })
            using (var r = await client.SendAsync(Ask(HttpMethod.Get, "/api/lots/search?q=ute", agent, "203.0.113.9"))) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        // one person told no three times is three tries, by one person
        for (var i = 0; i < 3; i++)
            using (var r = await client.SendAsync(Ask(HttpMethod.Post, "/api/bid", Web, "203.0.113.9", new { lotId = 1, max = 100 }))) Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        using (var r = await client.SendAsync(Ask(HttpMethod.Post, "/api/bid", Web, "203.0.113.10", new { lotId = 1, max = 100 }))) Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        // our own robot, and Site health looking at itself, aren't people; nor are search engines, or somebody's script (but dealers' software is, where it's meant to be)
        foreach (var nobody in new[] { Rounds.Agent, "TyrebiterHealthCheck/1.0", "Tyrebiter-Website", "python-requests/2.32.3", "curl/8.9.1", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0 Safari/537.36" })
            using (await client.SendAsync(Ask(HttpMethod.Get, "/api/lots/search?q=ute", nobody, "203.0.113.11")))
            {
            }
        // (and a page drawn for one by the website's server asks for it as that server)
        using (var page = Ask(HttpMethod.Get, "/api/lots/search?q=ute", "node", "203.0.113.11"))
        {
            page.Headers.Add("X-For", "bot");
            using (await client.SendAsync(page))
            {
            }
        }
        using (await client.SendAsync(Ask(HttpMethod.Post, "/api/auth/signin", "python-requests/2.32.3", "203.0.113.12", new { email = "someone@example.com", password = "x" })))
        using (await client.SendAsync(Ask(HttpMethod.Get, "/api/partner/v1/account", "LeadDesk/4.2", "203.0.113.13")))
        {
        }

        Assert.Equal("android 1 1 0 0 0, ios 1 1 0 0 0, web 2 2 0 0 0", await CountedAsync(host, "search"));
        Assert.Equal(("", "other 1 0 1 0 1"), (await CountedAsync(host, "login"), await CountedAsync(host, "business")));
        Assert.Equal("web 4 0 4 0 2", await CountedAsync(host, "bid"));
        Assert.Equal("4", await api.Database.RunAsync("select sum(n)::text from journey_reasons where journey = 'bid'"));
        // written down once: nothing's counted again the next time
        Assert.Equal("web 4 0 4 0 2", await CountedAsync(host, "bid"));
    }

    /// <summary>A fault of ours is told as politely as a refusal is ("Something went wrong", 400): it's ours all the same (found by tests/warnings).</summary>
    [Fact]
    public async Task WhatOurTeamHasShutIsntCountedAsSomebodyBeingTurnedAway()
    {
        await using var host = Own();
        var client = host.CreateClient();
        var team = host.Services.GetRequiredService<Security.EndedSessions>();
        async Task<HttpStatusCode> AskedAsync() => (await client.SendAsync(Ask(HttpMethod.Get, "/api/partner/v1/metadata", "DealerDesk/2.1", "203.0.113.77"))).StatusCode;
        Assert.Equal(HttpStatusCode.OK, await AskedAsync());
        Assert.Equal("other 1 1 0 0 0", await CountedAsync(host, "business"));
        try
        {
            await api.Database.RunAsync("insert into settings (key, value) values ('doors', '{\"software\": {}}') on conflict (key) do update set value = settings.value || excluded.value");
            await team.LookAsync();
            Assert.Equal(HttpStatusCode.Locked, await AskedAsync());
            Assert.Equal("other 1 1 0 0 0", await CountedAsync(host, "business"));
            // (with any others that have been touched in the last hour)
            Assert.Equal(true, await api.Database.RunAsync("select 'software' = any(doors_lately())"));
        }
        finally
        {
            await api.Database.RunAsync("update settings set value = value - 'software' where key = 'doors'");
            await team.LookAsync();
        }
        Assert.Equal(HttpStatusCode.OK, await AskedAsync());
        Assert.Equal("other 2 2 0 0 0", await CountedAsync(host, "business"));
    }

    [Fact]
    public async Task AFaultOfOursIsntSomebodyBeingTurnedAwayHoweverPolitelyItsSaid()
    {
        using var host = Own();
        using var client = host.CreateClient();
        const string email = "polite-fault@example.com";
        var id = Guid.Parse((await api.Database.RunAsync($"insert into auth.users (id, email) values (gen_random_uuid(), '{email}') returning id::text"))!.ToString()!);
        var lot = long.Parse((string)(await api.Database.RunAsync("select max(id)::text from lots where status = 'live'"))!);
        async Task<HttpStatusCode> WatchAsync()
        {
            using var ask = Ask(HttpMethod.Post, "/api/watch", "Mozilla/5.0 (Macintosh)", "203.0.113.71", new { lotId = lot, on = true });
            ask.Headers.Authorization = new("Bearer", ApiFactory.Token(id, email));
            using var r = await client.SendAsync(ask);
            return r.StatusCode;
        }
        async Task<string?> KeptAsync() => (string?)await api.Database.RunAsync("select coalesce(sum(count), 0)::text from app_errors where name = 'Unexpected database error' and message = 'division by zero' and route = '/api/watch'");
        await api.Database.RunAsync("delete from app_errors where message = 'division by zero'");
        await api.Database.RunAsync($"""
            create or replace function test_watch_breaks() returns trigger language plpgsql as $$ begin if new.user_id = '{id}' then perform 1 / (new.lot_id - new.lot_id); end if; return new; end $$;
            create trigger test_watch_breaks before insert or update on watchlist for each row execute function test_watch_breaks()
            """);
        try
        {
            Assert.Equal(HttpStatusCode.BadRequest, await WatchAsync());
            Assert.Equal("web 1 0 0 1 1", await CountedAsync(host, "mine"));
            // and it's written down, though the page that caught it only says "Couldn't change your watchlist. Try again."
            for (var i = 0; i < 50 && await KeptAsync() == "0"; i++) await Task.Delay(100);
            Assert.Equal("1", await KeptAsync());
        }
        finally
        {
            await api.Database.RunAsync("drop trigger test_watch_breaks on watchlist; drop function test_watch_breaks()");
        }
        Assert.Equal(HttpStatusCode.OK, await WatchAsync());
        Assert.Equal("web 2 1 0 1 1", await CountedAsync(host, "mine"));

        // and what's said when it was us that couldn't, or a company; what isn't there, or can't be read, is theirs
        int Counted(Func<IResult> said)
        {
            var ctx = new DefaultHttpContext();
            new HttpContextAccessor().HttpContext = ctx;
            said();
            ctx.Response.StatusCode = 400;
            return Journeys.StatusOf(ctx);
        }
        foreach (var ours in new[] { "We couldn't save that. Try again.", "We couldn't work out the price. Try again.", SavedCards.Said("notStarted"), AutoPayWords.Said("notStarted") }) Assert.Equal(500, Counted(() => Members.Fail(ours)));
        Assert.Equal(500, Counted(Members.CardsDown));
        foreach (var theirs in new[] { "We couldn't find that listing in your account.", "We couldn't read that image. Save it again and try again.", "You need to bid at least $1,100." }) Assert.Equal(400, Counted(() => Members.Fail(theirs)));
    }

    [Fact]
    public async Task WhatNobodyFinishesAndPagesTheWebsiteDrewAreCountedToo()
    {
        using var host = Own();
        var journeys = host.Services.GetRequiredService<Journeys>();
        journeys.Started("code", "text");
        journeys.Started("code", "text");
        journeys.Finished("code", "text");
        Assert.Equal("text 2 1 0 0 2", await CountedAsync(host, "code"));

        // sent by the website's servers with the rest of their numbers, by the minute
        var minute = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60 * 60;
        var pages = JsonNode.Parse($$"""
            [{ "at": {{minute}}, "part": "listing", "asked": 10, "missing": 1, "failed": 2, "slow": 0, "crawl": 0, "ms": 900 }, { "at": {{minute}}, "part": "files", "asked": 3, "missing": 3, "failed": 0, "slow": 0, "crawl": 0, "ms": 0 },
             { "at": {{minute - 7200}}, "part": "listing", "asked": 99 }, { "at": {{minute}}, "part": "secret", "asked": 99 }]
            """);
        using var client = host.CreateClient();
        using (var r = await client.PostAsJsonAsync("/api/numbers", new JsonObject { ["id"] = Guid.NewGuid().ToString(), ["version"] = "web-00009-abc", ["told"] = false, ["slots"] = new JsonArray(), ["pages"] = pages }))
            Assert.Equal(2, (int)(await r.Content.ReadFromJsonAsync<JsonObject>())!["pages"]!);
        Assert.Equal("listing 10 7 1 2 3", await CountedAsync(host, "pages"));
        Assert.Equal("web 3 0 3 0 3", await CountedAsync(host, "files"));
        Assert.Equal(0, journeys.AddPages(JsonNode.Parse("{}")));
    }

    [Fact]
    public async Task AnAppSaysThatItCrashedAndItsCountedByHowManyItHappenedTo()
    {
        using var host = Own();
        using var client = host.CreateClient();
        async Task Tell(string agent, string ip, JsonObject body)
        {
            using var r = await client.SendAsync(Ask(HttpMethod.Post, "/api/errors", agent, ip, body));
            Assert.Equal(System.Net.HttpStatusCode.NoContent, r.StatusCode);
        }
        // as each app writes it (data/Crash.kt, the kit's Crash.swift)
        JsonObject Crash(string app, string kind = "crash") => new() { ["app"] = app, ["k"] = kind, ["n"] = "IllegalStateException", ["m"] = "No listing 12", ["s"] = "at a.b.c(Lot.kt:12)", ["p"] = "/app/lot", ["v"] = "2.0.0 (2)" };
        await Tell("okhttp/5.1.0", "203.0.113.61", Crash("android"));
        await Tell("okhttp/5.1.0", "203.0.113.61", Crash("android", "frozen"));
        await Tell("Tyrebiter/2 CFNetwork/1568.200.51 Darwin/24.1.0", "203.0.113.62", Crash("ios"));
        // one from the app that isn't a crash, and one from somebody who only says it's the app, aren't
        await Tell("okhttp/5.1.0", "203.0.113.63", Crash("android", "render"));
        using (var r = await client.SendAsync(Ask(HttpMethod.Post, "/api/errors", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", "203.0.113.64", Crash("android")))) Assert.Equal(System.Net.HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("android 2 0 0 2 1, ios 1 0 0 1 1", await CountedAsync(host, "crash"));
        // and each is there to be read, with the version it was
        Assert.Equal("app 2.0.0 (2) /app/lot", (string?)await api.Database.RunAsync("select release || ' ' || route from app_errors where source = 'app' and name = 'IllegalStateException' order by id desc limit 1"));
        await api.Database.RunAsync("delete from app_errors where source = 'app' and name = 'IllegalStateException'");
    }
}
