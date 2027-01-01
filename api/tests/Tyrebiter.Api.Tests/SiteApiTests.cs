using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The site's own counters and forms: visits for Insights, error reports for Site health, the yes-or-no health answer,
/// banner views, the contact form, reporting a listing and what similar ones sold for.
/// </summary>
[Collection("api")]
public sealed class SiteApiTests(ApiFactory api)
{
    private const string Own = "https://tyrebiter.com.au";
    private const string Desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36";
    private const string IosApp = "Tyrebiter/12 CFNetwork/1568 Darwin/24.0";
    private const string AndroidApp = "okhttp/4.12.0 (Android)";
    private const string Robot = "Googlebot/2.1 (+http://www.google.com/bot.html)";
    private static int networks;

    /// <summary>A network of its own each time, so one test's counts and limits never reach another's.</summary>
    private static string Network()
    {
        var n = Interlocked.Increment(ref networks);
        return $"198.51.{n / 250}.{n % 250 + 1}";
    }

    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private static string BrisbaneDay() =>
        TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>The visitor code, as src/app/api/t makes it (the development secret: the tests set none).</summary>
    private static string Visitor(string day, string ip, string ua, string app = "") =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"supertrucker-dev-visitor|{day}|{ip}|{ua}|{app}"))).ToLowerInvariant()[..20];

    /// <summary>A request the way a page's beacon sends it: text, from our own page (Origin), from one network.</summary>
    private static HttpRequestMessage Beacon(string path, string body, string? origin = Own, string ua = Desktop, string? ip = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative)) { Content = new StringContent(body, Encoding.UTF8, "text/plain") };
        if (origin is not null) req.Headers.TryAddWithoutValidation("Origin", origin);
        req.Headers.TryAddWithoutValidation("User-Agent", ua);
        req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip ?? Network());
        return req;
    }

    private static async Task<HttpStatusCode> SendAsync(HttpClient client, HttpRequestMessage req)
    {
        using var res = await client.SendAsync(req);
        return res.StatusCode;
    }

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A count made after the answer has gone: waits for it (up to 5 seconds).</summary>
    private async Task<string?> EventuallyAsync(string expect, string sql, params object?[] args)
    {
        string? got = null;
        for (var i = 0; i < 50; i++)
        {
            got = await Row(sql, args);
            if (got == expect) break;
            await Task.Delay(100);
        }
        return got;
    }

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static string Header(HttpResponseMessage res, string name) =>
        res.Headers.NonValidated.TryGetValues(name, out var v) ? v.ToString() : "";

    private const string EventRow = """
        select concat_ws('|', kind, path, page, coalesce(lot_id::text, '-'), source, coalesce(medium, '-'), coalesce(campaign, '-'), coalesce(referrer, '-'),
          device, coalesce(region, '-'), coalesce(query, '-'), coalesce(results::text, '-'), member)
        from web_events where path = $1
        """;

    [Fact]
    public async Task VisitsAreCountedFromOurOwnPagesOnly()
    {
        var client = api.CreateClient();
        var lot = Random.Shared.Next(800_000, 900_000);
        var ip = Network();
        var day = BrisbaneDay();
        var view = Beacon("/api/t", $$"""{"k":"view","p":"/lot/{{lot}}?utm_source=x#top","r":"https://www.google.com.au/search?q=hilux","n":5}""", ip: ip);
        view.Headers.TryAddWithoutValidation("X-Geo-Country", "AU");
        view.Headers.TryAddWithoutValidation("X-Geo-Region", "QLD");
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, view));
        Assert.Equal($"view|/lot/{lot}|lot|{lot}|google|organic|-|google.com.au|desktop|QLD|-|-|f", await Row(EventRow, $"/lot/{lot}"));
        // Fastly's "can't place it" is not known; another country is overseas
        foreach (var (country, region, expect) in new[] { ("**", "***", "-"), ("AU", "NO REGION", "-"), ("NZ", "AUK", "overseas"), ("AU", "NSW", "NSW") })
        {
            var where = $"/lot/{lot}/{Letters("geo")}";
            var placed = Beacon("/api/t", $$"""{"k":"view","p":"{{where}}"}""");
            placed.Headers.TryAddWithoutValidation("X-Geo-Country", country);
            placed.Headers.TryAddWithoutValidation("X-Geo-Region", region);
            Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, placed));
            Assert.Equal(expect, await Row("select coalesce(region, '-') from web_events where path = $1", where));
        }

        // an anonymous code for the day: the same browser on the same network keeps it, another browser doesn't
        var visitor = await Row("select visitor from web_events where path = $1", $"/lot/{lot}");
        Assert.Contains(visitor, new[] { Visitor(day, ip, Desktop), Visitor(BrisbaneDay(), ip, Desktop) });
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", $$"""{"k":"click","p":"/lot/{{lot}}"}""", ip: ip)));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", $$"""{"k":"view","p":"/lot/{{lot}}"}""", ua: Desktop + " Edg/131.0", ip: ip)));
        Assert.Equal("2", await Row("select count(distinct visitor)::text from web_events where path = $1", $"/lot/{lot}"));

        // a search: tagged links win, the query is tidied and the count rounded; a subdomain of ours is ours
        var search = $"/makes/isuzu/{Letters("dmax")}";
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t",
            $$"""{"k":"search","p":"{{search}}","q":"  Hilux   under 30k ","n":12.6,"m":1,"u":{"s":"Newsletter","m":"email","c":"Week 41"},"r":"https://www.google.com/"}""",
            origin: "https://www.tyrebiter.com.au")));
        var tidy = Traffic.CleanQuery(JsonValue.Create("  Hilux   under 30k "));
        Assert.EndsWith($"|newsletter|email|week 41|google.com|desktop|-|{tidy}|13|t", await Row(EventRow, search));

        // the app says it's the app (no Origin from a phone); a browser saying so still needs our pages
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", $$"""{"app":"ios","k":"view","p":"/lot/{{lot + 1}}"}""", origin: null, ua: IosApp)));
        Assert.Equal($"view|/lot/{lot + 1}|lot|{lot + 1}|app|app|-|-|ios-app|-|-|-|f", await Row(EventRow, $"/lot/{lot + 1}"));
        Assert.Equal(HttpStatusCode.Forbidden, await SendAsync(client, Beacon("/api/t", """{"app":"ios","k":"view","p":"/"}""", origin: null)));

        // anywhere else: refused; robots: not counted; odd bodies: refused
        foreach (var origin in new string?[] { null, "", "null", "https://evil.example", "https://tyrebiter.com.au.evil.example" })
            Assert.Equal(HttpStatusCode.Forbidden, await SendAsync(client, Beacon("/api/t", """{"k":"view","p":"/"}""", origin)));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", $$"""{"k":"view","p":"/lot/{{lot + 2}}"}""", ua: Robot)));
        Assert.Equal("0", await Row("select count(*)::text from web_events where path = $1", $"/lot/{lot + 2}"));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/t", """{"k":"poke"}""")));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/t", "not json")));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/t", "")));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await SendAsync(client, Beacon("/api/t", $$"""{"k":"view","p":"/{{new string('a', 4000)}}"}""")));
        // a byte order mark is dropped, as a browser reads text
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", $$"""{{(char)0xFEFF}}{"k":"view","p":"/lot/{{lot + 3}}"}""")));
        Assert.Equal("1", await Row("select count(*)::text from web_events where path = $1", $"/lot/{lot + 3}"));
    }

    [Fact]
    public async Task OneNetworkCountsAtMost1200ThingsAMinute()
    {
        // (a mobile company's whole network can look like one address)
        var client = api.CreateClient();
        var ip = Network();
        for (var i = 0; i < 1200; i++) Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", """{"k":"identify"}""", ip: ip)));
        Assert.Equal(HttpStatusCode.TooManyRequests, await SendAsync(client, Beacon("/api/t", """{"k":"identify"}""", ip: ip)));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", """{"k":"identify"}""")));
    }

    [Fact]
    public async Task ANewMembersFirstSourceIsKeptOnce()
    {
        var email = $"{Letters("first")}@example.com";
        var member = await MemberAsync(email);
        var client = api.MemberClient(member, email);
        const string Attribution = """
            select concat_ws('|', source, coalesce(medium, '-'), coalesce(campaign, '-'), coalesce(referrer, '-'), coalesce(landing, '-'))
            from member_attribution where user_id = $1
            """;
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", """{"k":"identify","r":"https://l.facebook.com/x","l":"/sell?x=1#top"}""")));
        Assert.Equal("facebook|social|-|l.facebook.com|/sell", await Row(Attribution, member));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/t", """{"k":"identify","r":"https://www.google.com/","l":"/"}""")));
        Assert.Equal("facebook|social|-|l.facebook.com|/sell", await Row(Attribution, member));

        // an account older than two weeks isn't new; signed out, there's no one to record
        var olderEmail = $"{Letters("older")}@example.com";
        var older = await MemberAsync(olderEmail);
        await api.Database.RunAsync("update profiles set created_at = now() - interval '15 days' where id = $1", older);
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(api.MemberClient(older, olderEmail), Beacon("/api/t", """{"k":"identify","r":"https://www.google.com/"}""")));
        Assert.Null(await Row(Attribution, older));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(api.CreateClient(), Beacon("/api/t", """{"k":"identify"}""")));
    }

    [Fact]
    public async Task ErrorReportsAreCleanedAndGrouped()
    {
        var client = api.CreateClient();
        var tag = Letters("reading");
        var report = new JsonObject
        {
            ["m"] = $"Cannot read properties of undefined ({tag}) for rory@example.com at lot 12345",
            ["n"] = "TypeError",
            ["s"] = "TypeError: boom\n    at f (https://tyrebiter.com.au/_next/static/chunks/a.js?v=1:1:2)",
            ["p"] = "/lot/12?token=abc",
            ["k"] = "render",
            ["r"] = "abc1234",
        };
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/errors", report.ToJsonString())));
        Assert.Equal($"web|TypeError|Cannot read properties of undefined ({tag}) for [email] at lot 12345|/lot/12|/lot/:id|abc1234|1|render|desktop|{Traffic.BrowserOf(Desktop)}",
            await Row("""
                select concat_ws('|', source, name, message, path, route, release, count, context->>'kind', context->>'device', context->>'browser')
                from app_errors where message like $1
                """, $"%{tag}%"));
        var stack = await Row("select stack from app_errors where message like $1", $"%{tag}%");
        Assert.DoesNotContain("?v=1", stack, StringComparison.Ordinal);
        Assert.DoesNotContain("https://tyrebiter.com.au", stack, StringComparison.Ordinal);

        // from the app: its own release, and the phone it's on
        var appTag = Letters("boom");
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/errors",
            new JsonObject { ["app"] = "android", ["m"] = $"Boom {appTag}", ["v"] = "1.4.2", ["p"] = "/lot/5" }.ToJsonString(), origin: null, ua: AndroidApp)));
        Assert.Equal("app|Error|app 1.4.2|android-app|/lot/:id", await Row("""
            select concat_ws('|', source, name, release, context->>'device', route) from app_errors where message like $1
            """, $"%{appTag}%"));

        // dropped connections are noise; robots aren't counted; anywhere else is refused; a message is needed
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/errors", """{"n":"TypeError","m":"Failed to fetch"}""")));
        Assert.Equal("0", await Row("select count(*)::text from app_errors where message = 'Failed to fetch'"));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/errors", """{"m":"From a robot"}""", ua: Robot)));
        Assert.Equal("0", await Row("select count(*)::text from app_errors where message = 'From a robot'"));
        Assert.Equal(HttpStatusCode.Forbidden, await SendAsync(client, Beacon("/api/errors", """{"m":"x"}""", origin: null)));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/errors", """{"n":"TypeError"}""")));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/errors", """{"m":5}""")));
        Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/errors", "{")));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await SendAsync(client, Beacon("/api/errors", $$"""{"m":"{{new string('a', 8000)}}"}""")));

        // at most 20 a minute from one network
        var ip = Network();
        for (var i = 0; i < 20; i++) Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/errors", "{}", ip: ip)));
        Assert.Equal(HttpStatusCode.TooManyRequests, await SendAsync(client, Beacon("/api/errors", "{}", ip: ip)));
    }

    [Fact]
    public async Task HealthSaysYesOrNoAndNothingMore()
    {
        var client = api.CreateClient();
        async Task<(int Status, string Body)> Health()
        {
            using var res = await client.GetAsync(new Uri("/api/health", UriKind.Relative));
            Assert.Equal("private, no-store", Header(res, "Cache-Control"));
            Assert.Equal("noindex", Header(res, "X-Robots-Tag"));
            return ((int)res.StatusCode, await res.Content.ReadAsStringAsync());
        }
        await api.Database.RunAsync("delete from health_checks");
        try
        {
            // checks that haven't run mean the clock has stopped
            TelemetryEndpoints.ForgetHealth();
            Assert.Equal((503, """{"ok":false,"reason":"clock"}"""), await Health());
            await api.Database.RunAsync("insert into health_checks (key, area, status, title) values ('test.ok', 'test', 'ok', 'All good')");
            TelemetryEndpoints.ForgetHealth();
            Assert.Equal((200, """{"ok":true}"""), await Health());
            // a failing check: kept for 10 seconds on each server, then said
            await api.Database.RunAsync("insert into health_checks (key, area, status, title) values ('test.fail', 'test', 'fail', 'Broken')");
            Assert.Equal((200, """{"ok":true}"""), await Health());
            TelemetryEndpoints.ForgetHealth();
            Assert.Equal((503, """{"ok":false,"reason":"check"}"""), await Health());
            await api.Database.RunAsync("delete from health_checks where key = 'test.fail'");
            await api.Database.RunAsync("update health_checks set checked_at = now() - interval '11 minutes'");
            TelemetryEndpoints.ForgetHealth();
            Assert.Equal((503, """{"ok":false,"reason":"clock"}"""), await Health());
        }
        finally
        {
            await api.Database.RunAsync("delete from health_checks where area = 'test'");
            TelemetryEndpoints.ForgetHealth();
        }
    }

    /// <summary>A path that fails on purpose, behind the API's own routes, for the crash test.</summary>
    private sealed class Failing : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => (app) =>
        {
            next(app);
            app.Use(async (ctx, then) =>
            {
                if (ctx.Request.Path.StartsWithSegments("/test/fail", StringComparison.Ordinal))
                    throw new InvalidOperationException($"Failed on purpose {ctx.Request.Query["tag"]} for rory@example.com");
                if (ctx.Request.Path.StartsWithSegments("/test/too-big", StringComparison.Ordinal))
                    throw new BadHttpRequestException($"Too big on purpose {ctx.Request.Query["tag"]}", StatusCodes.Status413PayloadTooLarge);
                await then(ctx);
            });
        };
    }

    [Fact]
    public async Task TheApisOwnFailuresReachSiteHealth()
    {
        using var failing = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IStartupFilter, Failing>()));
        var tag = Letters("purpose");
        using (var res = await failing.CreateClient().GetAsync(new Uri($"/test/fail/7?tag={tag}", UriKind.Relative)))
        {
            Assert.Equal(HttpStatusCode.InternalServerError, res.StatusCode);
            Assert.Equal("Something went wrong. Please try again.", await ErrorOf(res));
            Assert.Contains("no-store", Header(res, "Cache-Control"), StringComparison.Ordinal);
        }
        const string Recorded = "select concat_ws('|', source, name, message, path, route, context->>'method', context->>'type') from app_errors where message like $1";
        var expect = $"server|InvalidOperationException|Failed on purpose {tag} for [email]|/test/fail/7|/test/fail/:id|GET|route";
        Assert.Equal(expect, await EventuallyAsync(expect, Recorded, $"%{tag}%"));

        // an unexpected database error outside a request: recorded against the route "server"
        var dbTag = Letters("relation");
        ErrorReports.Later(new ErrorReport("server", "Unexpected database error", $"relation {dbTag} does not exist", null, null));
        Assert.Equal("server|Unexpected database error|server", await EventuallyAsync("server|Unexpected database error|server",
            "select concat_ws('|', source, name, route) from app_errors where message like $1", $"%{dbTag}%"));

        // what the database only warns of (it stopped nothing, so nobody was told), whoever was asking
        var quiet = Letters("quiet");
        var db = api.Services.GetRequiredService<Db>();
        await db.ScalarAsync(Caller.Service, $"do $$ begin raise notice 'nothing {quiet}'; raise warning 'risk_mark %: {quiet} is not there', gen_random_uuid(); end $$");
        Assert.Equal($"server|Database warning|risk_mark [id]: {quiet} is not there|database", await EventuallyAsync($"server|Database warning|risk_mark [id]: {quiet} is not there|database",
            "select string_agg(concat_ws('|', source, name, message, route), ', ') from app_errors where message like $1", $"%{quiet}%"));

        // a body too big (Kestrel's refusal past a route's limit) is the sender's: answered as too big, and not recorded
        var bigTag = Letters("big");
        using (var res = await failing.CreateClient().GetAsync(new Uri($"/test/too-big?tag={bigTag}", UriKind.Relative)))
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, res.StatusCode);
        await Task.Delay(300);
        Assert.Equal("0", await Row("select count(*)::text from app_errors where message like $1", $"%{bigTag}%"));
    }

    [Fact]
    public async Task BannerViewsAreCountedAndCappedPerNetwork()
    {
        var client = api.CreateClient();
        var id = (long)(await api.Database.RunAsync("insert into ad_banners (kind, alt, spots) values ('ours', 'List it here', array['home', 'search']) returning id"))!;
        const string Views = "select coalesce(sum(views), 0)::text from ad_stats where banner_id = $1 and spot = $2";
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"home"}""")));
        Assert.Equal("1", await EventuallyAsync("1", Views, id, "home"));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":"{{id}}","s":"search"}""")));
        Assert.Equal("1", await EventuallyAsync("1", Views, id, "search"));
        // by the size it was shown at and the page's category and state (migration 119), each kept only when it's one there is
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"search","z":"728x90","c":"boats","st":"nsw"}""")));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"search","z":"970x250","c":"spaceships","st":7}""")));
        const string Parts = "select string_agg(concat_ws('|', size, cat, state, views), ',' order by size) from ad_stats where banner_id = $1 and spot = 'search'";
        Assert.Equal("|||2,728x90|boats|NSW|1", await EventuallyAsync("|||2,728x90|boats|NSW|1", Parts, id));

        // 30 an hour from one network for one banner
        var ip = Network();
        for (var i = 0; i < 31; i++) Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"home"}""", ip: ip)));
        Assert.Equal("31", await EventuallyAsync("31", Views, id, "home"));

        // not a banner and spot: refused; anywhere else: refused; robots: not counted
        foreach (var bad in new[] { $$"""{"id":{{id}},"s":"toString"}""", $$"""{"id":{{id}},"s":"nowhere"}""", $$"""{"id":{{id}}}""", """{"id":0,"s":"home"}""",
            """{"id":1.5,"s":"home"}""", """{"id":"abc","s":"home"}""", """{"id":9007199254740993,"s":"home"}""", "nope" })
            Assert.Equal(HttpStatusCode.BadRequest, await SendAsync(client, Beacon("/api/ads/seen", bad)));
        Assert.Equal(HttpStatusCode.Forbidden, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"home"}""", origin: null)));
        Assert.Equal(HttpStatusCode.Forbidden, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"home"}""", origin: "https://evil.example")));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await SendAsync(client, Beacon("/api/ads/seen", new string(' ', 201))));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", $$"""{"id":{{id}},"s":"home"}""", ua: Robot)));
        Assert.Equal(HttpStatusCode.NoContent, await SendAsync(client, Beacon("/api/ads/seen", """{"id":987654321,"s":"home"}""")));
        await Task.Delay(300);
        Assert.Equal("31", await Row(Views, id, "home"));
        Assert.Equal("0", await Row("select count(*)::text from ad_stats where banner_id = 987654321"));
    }

    [Fact]
    public async Task TheContactFormIsKeptAndEmailed()
    {
        var email = new FakeEmail();
        using var withEmail = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email)));
        var ip = Network();
        async Task<HttpResponseMessage> Contact(object body, HttpClient? client = null)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/contact", UriKind.Relative)) { Content = JsonContent.Create(body) };
            req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
            return await (client ?? withEmail.CreateClient()).SendAsync(req);
        }
        const string Refused = "Please add your name, a valid email and a message.";
        Assert.Equal(Refused, await ErrorOf(await Contact(new { name = "Sal", email = "sal@example", message = "A long enough message" })));
        Assert.Equal(Refused, await ErrorOf(await Contact(new { name = "   ", email = "sal@example.com", message = "A long enough message" })));
        Assert.Equal(Refused, await ErrorOf(await Contact(new { name = "Sal", email = "sal@example.com", message = "   too short      " })));
        Assert.Equal(Refused, await ErrorOf(await Contact(new { })));

        var tag = Letters("trailer");
        var ok = await Contact(new { name = "  Sal  ", email = " sal@example.com ", topic = "Selling", message = $"  Can I list a {tag}?  " });
        Assert.True((bool)(await Json(ok))["ok"]!);
        Assert.Equal($"-|Sal|sal@example.com|Selling|Can I list a {tag}?", await Row("""
            select concat_ws('|', coalesce(user_id::text, '-'), name, email, topic, message) from contact_messages where message like $1
            """, $"%{tag}%"));
        var sent = Assert.Single(email.Sent, (m) => m.Text.Contains(tag, StringComparison.Ordinal));
        Assert.Equal(("help@tyrebiter.com.au", "[Selling] Sal", $"Can I list a {tag}?\n\nReply to: sal@example.com"), sent);
        Assert.Equal("sal@example.com", email.ReplyTo[email.Sent.IndexOf(sent)]);

        // signed in: kept with the member; a topic left out is General
        var memberEmail = $"{Letters("asker")}@example.com";
        var member = await MemberAsync(memberEmail);
        var signed = withEmail.CreateClient();
        signed.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(member, memberEmail));
        var memberTag = Letters("float");
        Assert.Equal(HttpStatusCode.OK, (await Contact(new { name = "Tia", email = memberEmail, message = $"About a {memberTag} please" }, signed)).StatusCode);
        Assert.Equal($"{member}|General", await Row("select concat_ws('|', user_id, topic) from contact_messages where message like $1", $"%{memberTag}%"));
        Assert.Contains(email.Sent, (m) => m.Subject == "[General] Tia" && m.Text.Contains(memberTag, StringComparison.Ordinal));

        // five a network an hour (the refused ones don't count)
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.OK, (await Contact(new { name = "Sal", email = "sal@example.com", message = $"Message number {i} here" })).StatusCode);
        var limited = await Contact(new { name = "Sal", email = "sal@example.com", message = "One more message here" });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal("Too many messages. Please call us instead.", await ErrorOf(limited));
    }

    [Fact]
    public async Task MembersReportListings()
    {
        Assert.Equal("Log in first.", await ErrorOf(await api.CreateClient().PostAsJsonAsync(new Uri("/api/reports", UriKind.Relative), new { lotId = 1, type = "Scam" })));
        var email = $"{Letters("reporter")}@example.com";
        var member = await MemberAsync(email);
        var client = api.MemberClient(member, email);
        Task<HttpResponseMessage> Report(object body) => client.PostAsJsonAsync(new Uri("/api/reports", UriKind.Relative), body);
        using (var notJson = await client.PostAsync(new Uri("/api/reports", UriKind.Relative), new StringContent("not json", Encoding.UTF8, "application/json")))
            Assert.Equal("That didn't work. Try again.", await ErrorOf(notJson));

        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method)
            values (nextval('lot_number_seq'), 'draft', 'A reported one', 'cars', 'car', 'Mazda', '3', 'QLD', 'Brisbane', '4000', 500, now() + interval '7 days', 'auction')
            returning id
            """))!;
        Assert.True((bool)(await Json(await Report(new { lotId = lot, type = "Looks like a scam " + new string('x', 100), details = "Price too good" })))["ok"]!);
        // as the website writes them: String(type) and String(details || ""); a listing that doesn't exist isn't kept
        Assert.True((bool)(await Json(await Report(new { })))["ok"]!);
        Assert.True((bool)(await Json(await Report(new { type = (string?)null, details = 0 })))["ok"]!);
        Assert.True((bool)(await Json(await Report(new { lotId = 987654321, type = "Gone" })))["ok"]!);
        Assert.True((bool)(await Json(await Report(new { lotId = "abc", type = "Odd" })))["ok"]!);
        Assert.Equal($"{lot}|Looks like a scam {new string('x', 62)}|Price too good;-|undefined|;-|null|", await Row("""
            select string_agg(concat_ws('|', coalesce(lot_id::text, '-'), type, coalesce(details, '-')), ';' order by created_at) from reports where user_id = $1
            """, member));

        // 20 an hour
        for (var i = 0; i < 15; i++) Assert.Equal(HttpStatusCode.OK, (await Report(new { type = "Again" })).StatusCode);
        var limited = await Report(new { type = "Again" });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal("Too many reports. Please call us.", await ErrorOf(limited));
    }

    [Fact]
    public async Task EstimatesNeedThreeSalesAndAreKeptForAnHour()
    {
        var client = api.CreateClient();
        var make = Letters("Zeta");
        Task Sold(int year, int price) => api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, year, state, suburb, postcode, start_price, ends_at, method, sold_price)
            values (nextval('lot_number_seq'), 'sold', 'A sold one', 'cars', 'car', $1, 'Pro', $2, 'QLD', 'Brisbane', '4000', 500, now() - interval '3 days', 'auction', $3)
            """, make, year, price);
        async Task<(string Body, string Cache)> Estimate(string query)
        {
            using var res = await client.GetAsync(new Uri($"/api/estimate?{query}", UriKind.Relative));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            return (await res.Content.ReadAsStringAsync(), Header(res, "Cache-Control"));
        }

        var none = await Estimate("make=&model=Pro");
        Assert.Equal("""{"count":0}""", none.Body);
        Assert.DoesNotContain("s-maxage", none.Cache, StringComparison.Ordinal);

        await Sold(2019, 30000);
        await Sold(2020, 31000);
        var two = await Estimate($"make={make}&model=pro&year=2020");
        Assert.Equal(2, (int)JsonNode.Parse(two.Body)!["count"]!);
        Assert.Equal("public, max-age=0, s-maxage=3600", two.Cache);

        // a third sale isn't seen for an hour by the same question (the make and model in any case)
        await Sold(2021, 32000);
        Assert.Equal(2, (int)JsonNode.Parse((await Estimate($"make=%20{make.ToUpperInvariant()}%20&model=PRO&year=2020")).Body)!["count"]!);
        // another year is another question: within two years of 2021, all three
        var three = JsonNode.Parse((await Estimate($"make={make}&model=Pro&year=2021")).Body)!;
        Assert.Equal("3|30500|31000|31500", $"{three["count"]}|{three["low"]}|{three["mid"]}|{three["high"]}");
        // a year that isn't one asks about every year
        Assert.Equal(3, (int)JsonNode.Parse((await Estimate($"make={make}&model=Pro&year=abc")).Body)!["count"]!);
        Assert.Equal(3, (int)JsonNode.Parse((await Estimate($"make={make}&model=Pro&year=1850")).Body)!["count"]!);
    }

    [Fact]
    public async Task TheLegalDocumentsAsTheWebsiteFillsThem()
    {
        var client = api.CreateClient();
        var res = await client.GetAsync(new Uri("/api/legal/terms", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("s-maxage=300", res.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var terms = JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
        Assert.Equal("terms|Version 31 December 2026|true|16", $"{terms["doc"]}|{terms["version"]}|{terms["html"]}|{terms["sections"]!.AsArray().Count}");
        Assert.Equal("m-about", (string?)terms["sections"]![0]![0]);
        var text = terms.ToJsonString();
        Assert.DoesNotContain("{{", text, StringComparison.Ordinal);
        Assert.Contains("[Company name Pty Ltd]", text, StringComparison.Ordinal);
        Assert.Contains("at least $10 (section 3)", JsonNode.Parse(text)!["sections"]![1]![2]![0]!.GetValue<string>(), StringComparison.Ordinal);

        // the website terms are the marketplace's, and Help and the privacy policy are plain text
        var site = (await client.GetFromJsonAsync<JsonObject>(new Uri("/api/legal/website-terms", UriKind.Relative)))!;
        Assert.Equal("Version 31 December 2026", (string?)site["version"]);
        Assert.StartsWith("These terms cover using tyrebiter.com.au and the Tyrebiter app.", (string?)site["sections"]![0]![2]![0], StringComparison.Ordinal);
        // the API terms (migration 140): what a business agrees to for each application it registers
        var apiTerms = (await client.GetFromJsonAsync<JsonObject>(new Uri("/api/legal/api-terms", UriKind.Relative)))!;
        Assert.Equal("api-terms|Version 25 December 2026|9", $"{apiTerms["doc"]}|{apiTerms["version"]}|{apiTerms["sections"]!.AsArray().Count}");
        Assert.DoesNotContain("{{", apiTerms.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain("We check the facts in each listing", site.ToJsonString(), StringComparison.Ordinal);
        var help = (await client.GetFromJsonAsync<JsonObject>(new Uri("/api/legal/help", UriKind.Relative)))!;
        Assert.False((bool)help["html"]!);
        Assert.Null(help["version"]);
        var selling = help["sections"]!.AsArray().Single((x) => (string?)x![0] == "h-selling")!;
        var cost = selling[2]!.AsArray().Single((x) => (string?)x![0] == "What does it cost to sell?")!;
        Assert.StartsWith("Vehicles, boats and aircraft from $9 including GST", (string?)cost[1], StringComparison.Ordinal);
        Assert.Contains("With an asking price: Basic $9, $29 or $39;", (string?)cost[1], StringComparison.Ordinal);
        var privacy = (await client.GetFromJsonAsync<JsonObject>(new Uri("/api/legal/privacy", UriKind.Relative)))!;
        Assert.Equal("Who we are", (string?)privacy["sections"]![0]![0]);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(new Uri("/api/legal/seller-terms", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(new Uri("/api/legal/agreement", UriKind.Relative))).StatusCode);
    }
}
