using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The rest of the locks (build 29): a live server doesn't start with one of its own left open, or with the wrong key to what's kept; nothing of
/// ours is used by another site's pages, or as anything but what it is; and what a browser wouldn't run is counted, with why.
/// </summary>
[Collection("api")]
public sealed class LockedDownTests(ApiFactory api)
{
    private static IConfiguration Of(params (string Key, string? Value)[] with)
    {
        var all = new Dictionary<string, string?>
        {
            ["Site:SiteUrl"] = "https://tyrebiter.com.au", ["Edge:Secret"] = new string('e', 40), ["Links:Secret"] = new string('l', 40), ["Vault:Key"] = "a key",
        };
        foreach (var (key, value) in with) all[key] = value;
        return new ConfigurationBuilder().AddInMemoryCollection(all).Build();
    }

    [Fact]
    public void ALiveServerNeverStartsWithALockLeftOpen()
    {
        Safe.Check(Of(), production: true);
        foreach (var (key, value, says) in new (string, string?, string)[]
        {
            ("Edge:Secret", null, "go round Fastly"), ("Edge:Secret", "none", "go round Fastly"), ("Edge:Secret", "short", "go round Fastly"), ("Site:TestMode", "True", "123456"),
            ("Links:Secret", "none", "links we put in emails"), ("Vault:Key", "none", "nobody could log in"), ("Vault:Key", " ", "nobody could log in"),
        })
        {
            Assert.Contains(says, Assert.Single(Safe.LeftOpen(Of((key, value)), production: true, onlyLive: false)), StringComparison.Ordinal);
            Assert.Contains(says, Assert.Throws<InvalidOperationException>(() => Safe.Check(Of((key, value)), production: true)).Message, StringComparison.Ordinal);
            // (somewhere it's being built or tried, it's up to whoever's trying it)
            Safe.Check(Of((key, value)), production: false);
            Safe.Check(Of((key, value), ("Site:SiteUrl", "http://localhost:4200")), production: true);
        }
        // live prices' own servers are given two things, and need the one of them
        Assert.Empty(Safe.LeftOpen(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Edge:Secret"] = new string('e', 40) }).Build(), production: true, onlyLive: true));
        Assert.Single(Safe.LeftOpen(new ConfigurationBuilder().Build(), production: true, onlyLive: true));
    }

    private sealed class Env : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Production";
        public string ApplicationName { get; set; } = "Tyrebiter.Api";
        public string ContentRootPath { get; set; } = "/";
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = null!;
    }

    [Fact]
    public async Task AServerWithTheWrongKeyToWhatsKeptTakesNobody()
    {
        await api.Database.RunAsync("delete from settings where key = 'vault'");
        var db = api.Services.GetRequiredService<Db>();
        KeptDesk Desk(string key, string old = "") => ActivatorUtilities.CreateInstance<KeptDesk>(api.Services, db, new Vault(Options.Create(new VaultOptions { Key = key, Old = old }), new Env(), Options.Create(new SiteOptions())));
        var (first, second) = (Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)), Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        // whoever's first says which key it is
        Assert.True(await Desk(first).KeyFitsAsync());
        Assert.True(await Desk(first).KeyFitsAsync());
        Assert.False(await Desk(second).KeyFitsAsync());
        // one that's being changed for another opens with either of them
        Assert.True(await Desk(second, first).KeyFitsAsync());
        await api.Database.RunAsync("delete from settings where key = 'vault'");
    }

    [Theory]
    [InlineData("https://tyrebiter.com.au", false)]
    [InlineData("https://TYREBITER.com.au:443", false)]
    [InlineData("http://tyrebiter.com.au", true)] // our name, without https: written by whoever's on the wire
    [InlineData("https://tyrebiter.com.au.thief.example", true)]
    [InlineData("https://www.thief.example", true)]
    [InlineData("null", true)]
    [InlineData("file:///etc/passwd", true)]
    public void OnlyAPageOfOursPressesForSomebody(string from, bool other)
    {
        var r = new Microsoft.AspNetCore.Http.DefaultHttpContext().Request;
        r.Scheme = "https";
        r.Host = new Microsoft.AspNetCore.Http.HostString("tyrebiter.com.au");
        r.Headers.Origin = from;
        Assert.Equal(other, AuthEndpoints.CrossSite(r, "https://tyrebiter.com.au"));
        // (on a machine where it's being built there's no https, and that's ours too)
        r.Host = new Microsoft.AspNetCore.Http.HostString("localhost:4200");
        r.Headers.Origin = "http://localhost:4200";
        Assert.False(AuthEndpoints.CrossSite(r, "http://localhost:4200"));
    }

    [Theory]
    [InlineData("/api/lots/search", "", false)]
    [InlineData("/api/lots/search", "?cat=cars&view=live", false)]
    [InlineData("/api/lots/search", "?view=closed", true)]
    [InlineData("/api/lots/facets", "?view=all", true)]
    [InlineData("/api/lots/1000001", "?view=closed", false)]
    [InlineData("/api/members/SomebodyNew", "", true)]
    [InlineData("/api/member", "", false)]
    [InlineData("/api/value", "?make=Toyota", true)]
    public void WhatGoesPastOurMemoryIsHeldToLess(string path, string query, bool far)
    {
        var r = new Microsoft.AspNetCore.Http.DefaultHttpContext().Request;
        r.Path = path;
        r.QueryString = new Microsoft.AspNetCore.Http.QueryString(query);
        Assert.Equal(far, Floods.IsFar(r));
    }

    [Fact]
    public async Task OneMachineAskingForEverythingIsHeldToAPaceAndNobodyElseIs()
    {
        var c = api.CreateClient();
        async Task<HttpResponseMessage> Ask(string? from, int n)
        {
            var req = new HttpRequestMessage(HttpMethod.Get, $"/api/lots/search?view=closed&min={n}");
            if (from is not null) req.Headers.Add("Fastly-Client-IP", from);
            return await c.SendAsync(req);
        }
        // (a minute may turn while it's asking: twice what's let through is the most there could be)
        var given = 0;
        HttpResponseMessage? no = null;
        for (var n = 0; n <= 2 * Floods.Far && no is null; n++)
        {
            var r = await Ask("203.0.113.200", n);
            if (r.StatusCode == HttpStatusCode.OK) given++;
            else no = r;
        }
        Assert.InRange(given, Floods.Far, 2 * Floods.Far);
        Assert.Equal(HttpStatusCode.TooManyRequests, no!.StatusCode);
        Assert.Equal("too_fast", JsonNode.Parse(await no.Content.ReadAsStringAsync())!["code"]!.ToString());
        Assert.Equal("30", no.Headers.GetValues("Retry-After").Single());
        Assert.Contains("no-store", no.Headers.GetValues("Cache-Control").Single(), StringComparison.Ordinal);
        // somebody else, and the website's own server drawing a page, never notice
        Assert.Equal(HttpStatusCode.OK, (await Ask("203.0.113.201", 1)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Ask(null, 1)).StatusCode);
        // and what we've got in memory is still there for it to read
        var home = new HttpRequestMessage(HttpMethod.Get, "/api/home");
        home.Headers.Add("Fastly-Client-IP", "203.0.113.200");
        Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(home)).StatusCode);
    }

    [Theory]
    [InlineData(8160, 6120, false)] // the biggest a phone's camera makes as it comes
    [InlineData(10_000, 6_500, false)]
    [InlineData(10_001, 10, true)]
    [InlineData(9_000, 9_000, true)]
    [InlineData(60_000, 60_000, true)]
    public void APictureThatsEnormousOnceItsOpenedIsNeverTaken(int width, int height, bool big)
    {
        // a PNG says how big it is in its first few bytes, and needn't have anything like that in it
        static byte[] Be(int n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];
        byte[] png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, (byte)'I', (byte)'H', (byte)'D', (byte)'R', .. Be(width), .. Be(height), 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, (byte)'I', (byte)'E', (byte)'N', (byte)'D', 0, 0, 0, 0];
        Assert.Equal(big, ImageMetadata.TooBig(png));
        Assert.Equal(big, ImageMetadata.Strip(png) is null);
    }

    [Theory]
    [InlineData("script", "same-origin", "no-cors", 403)]
    [InlineData("script", "cross-site", "no-cors", 403)]
    [InlineData("worker", "same-origin", "same-origin", 403)]
    [InlineData("object", "same-origin", "navigate", 403)]
    [InlineData("image", "cross-site", "no-cors", 403)]
    [InlineData("empty", "cross-site", "cors", 403)]
    [InlineData("empty", "same-origin", "cors", 200)]
    [InlineData("document", "cross-site", "navigate", 200)]
    [InlineData("document", "none", "navigate", 200)]
    [InlineData(null, null, null, 200)]
    public async Task NothingOfOursIsUsedByAnotherSitesPagesOrAsAScript(string? dest, string? site, string? mode, int status)
    {
        using var ask = new HttpRequestMessage(HttpMethod.Get, "/api/home");
        foreach (var (name, value) in new[] { ("Sec-Fetch-Dest", dest), ("Sec-Fetch-Site", site), ("Sec-Fetch-Mode", mode) })
            if (value is not null) ask.Headers.Add(name, value);
        using var r = await api.CreateClient().SendAsync(ask);
        Assert.Equal(status, (int)r.StatusCode);
        if (status == 403) Assert.True(r.Headers.CacheControl is { NoStore: true, Private: true });
    }

    [Theory]
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"https://evil.example/x.js","documentURL":"https://tyrebiter.com.au/lot/1"}""", "script-src-elem from evil.example")]
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"inline","documentURL":"https://www.tyrebiter.com.au/"}""", "script-src-elem written into the page")]
    [InlineData("""{"effectiveDirective":"script-src","blockedURL":"eval","documentURL":"https://tyrebiter.com.au/"}""", "script-src made as it went")]
    [InlineData("""{"effectiveDirective":"require-trusted-types-for","blockedURL":"trusted-types-sink","documentURL":"https://tyrebiter.com.au/"}""", "require-trusted-types-for")]
    [InlineData("""{"violated-directive":"img-src https:","blocked-uri":"data:image/png;base64,xx","document-uri":"https://tyrebiter.com.au/"}""", "img-src from a data: address")]
    // something the person has added to their own browser, or that isn't a page of ours, or only a trial: nothing to do with us
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"chrome-extension://abc/x.js","documentURL":"https://tyrebiter.com.au/"}""", null)]
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"inline","sourceFile":"moz-extension://abc/x.js","documentURL":"https://tyrebiter.com.au/"}""", null)]
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"inline","documentURL":"https://elsewhere.example/"}""", null)]
    [InlineData("""{"effectiveDirective":"script-src-elem","blockedURL":"inline","documentURL":"https://tyrebiter.com.au/","disposition":"report"}""", null)]
    [InlineData("""{"effectiveDirective":"<script>","blockedURL":"inline","documentURL":"https://tyrebiter.com.au/"}""", null)]
    [InlineData("{}", null)]
    public void WhatABrowserWouldntRunIsSaidWithoutWhoOrWhere(string report, string? what) =>
        Assert.Equal(what, TelemetryEndpoints.BlockedWhat(JsonNode.Parse(report) as JsonObject, "https://tyrebiter.com.au"));

    [Fact]
    public async Task BothWaysABrowserSaysItAreCounted()
    {
        await api.SettleAsync();
        await api.Database.RunAsync("delete from journey_reasons where journey = 'blocked'");
        var c = api.CreateClient();
        async Task<HttpStatusCode> Say(string body, string type)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/blocked") { Content = new StringContent(body, Encoding.UTF8, type) };
            req.Headers.TryAddWithoutValidation("Fastly-Client-IP", "203.0.113.77");
            return (await c.SendAsync(req)).StatusCode;
        }
        var own = new Uri(api.Services.GetRequiredService<IOptions<SiteOptions>>().Value.SiteUrl);
        Assert.Equal(HttpStatusCode.NoContent, await Say($$$"""{"csp-report":{"violated-directive":"script-src-elem","blocked-uri":"https://evil.example/a.js","document-uri":"{{{own}}}"}}""", "application/csp-report"));
        Assert.Equal(HttpStatusCode.NoContent, await Say($$$"""[{"type":"csp-violation","body":{"effectiveDirective":"script-src-elem","blockedURL":"inline","documentURL":"{{{own}}}"}},{"type":"deprecation","body":{}}]""", "application/reports+json"));
        Assert.Equal(HttpStatusCode.BadRequest, await Say("not anything", "application/csp-report"));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await Say(new string('x', 40_000), "application/csp-report"));
        await api.SettleAsync();
        Assert.Equal("script-src-elem from evil.example, script-src-elem written into the page", await api.Database.RunAsync("select string_agg(reason, ', ' order by reason) from (select distinct reason from journey_reasons where journey = 'blocked') x"));
    }

    [Fact]
    public void WhatCouldBeLockedBetterIsSaidUntilItIs()
    {
        static HealthCheck Of(string look, bool ours = true, bool cloud = true, string? stripe = "rk_live_x") => SecurityWatch.Setup(JsonNode.Parse(look) as JsonObject, ours, cloud, stripe);
        Assert.Equal(("ok", "Locked as well as we know how"), (Of("""{"owners": 2, "waiting": 0}""").Status, Of("""{"owners": 2, "waiting": 0}""").Title));
        // (until we log members in ourselves, there's no passkey to ask for)
        Assert.Equal("ok", Of("""{"owners": 0}""", ours: false).Status);
        Assert.Equal(("warn", "One thing could be locked better", "Our key for Stripe can do everything there is to do there, which is more than we ever ask of it."),
            (Of("""{"owners": 2}""", stripe: "sk_live_x").Status, Of("""{"owners": 2}""", stripe: "sk_live_x").Title, Of("""{"owners": 2}""", stripe: "sk_live_x").Detail));
        var all = Of("""{"owners": 1, "waiting": 2}""", cloud: false);
        Assert.Equal("3 things could be locked better", all.Title);
        Assert.Contains("only one owner could open the staff pages", all.Detail, StringComparison.Ordinal);
        Assert.Contains("2 passkeys have been waiting more than a day", all.Detail, StringComparison.Ordinal);
        Assert.StartsWith("No owner has a passkey", Of("""{"owners": 0}""").Detail, StringComparison.Ordinal);
    }
}
