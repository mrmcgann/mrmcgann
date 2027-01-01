using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Early;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Our own rounds (Early/Rounds.cs): the robot goes through the site as anybody would, by its front door, and logs in as itself; what
/// doesn't work is written down with why, and it can never do anything. The website's pages are stood in for; the rest is the API itself.
/// </summary>
[Collection("api")]
public sealed class RoundsApiTests(ApiFactory api) : IAsyncLifetime
{
    private static readonly string SigningPem = NewKey();
    private static readonly string FactorKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    private static string NewKey()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        return key.ExportPkcs8PrivateKeyPem();
    }

    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync() => await api.Database.RunAsync("with a as (delete from rounds), b as (delete from health_marks where key in ('rounds', 'early')) select 1");

    /// <summary>The front door: the website's pages, a photo, and everything else to the API.</summary>
    private sealed class FrontDoor(Func<HttpMessageHandler> behind) : HttpMessageHandler
    {
        public string Home { get; set; } = "<html><script src=\"main-ABCD1234.js\" type=\"module\"></script></html>";
        public Dictionary<string, HttpStatusCode> Broken { get; } = new(StringComparer.Ordinal);
        public List<string> Asked { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var path = request.RequestUri!.AbsolutePath;
            Assert.Equal(Rounds.Agent, request.Headers.UserAgent.ToString());
            lock (Asked) Asked.Add($"{request.Method} {path}");
            if (Broken.FirstOrDefault((b) => path.StartsWith(b.Key, StringComparison.Ordinal)) is { Key: not null } wrong) return new HttpResponseMessage(wrong.Value) { Content = new StringContent("{\"error\":\"no\"}") };
            if (path == "/") return Page(Home);
            if (path == "/main-ABCD1234.js") return Page(new string('x', 4_000));
            if (path.StartsWith("/lot/", StringComparison.Ordinal)) return Page($"<link rel=\"canonical\" href=\"https://tyrebiter.com.au{path}\">");
            if (path.StartsWith("/media/", StringComparison.Ordinal) || path.StartsWith("/storage/", StringComparison.Ordinal))
            {
                var photo = new ByteArrayContent(new byte[900]);
                photo.Headers.ContentType = new MediaTypeHeaderValue("image/webp");
                return new HttpResponseMessage { Content = photo };
            }
            // (as Fastly does: each network its own, so nobody else's limits are the robot's)
            request.Headers.TryAddWithoutValidation("Fastly-Client-IP", "192.0.2.77");
            var on = new HttpMessageInvoker(behind());
            return await on.SendAsync(request, cancellationToken);
        }

        private static HttpResponseMessage Page(string html) => new() { Content = new StringContent(html, Encoding.UTF8, "text/html") };
    }

    private (WebApplicationFactory<Program> Host, FrontDoor Door) Site(bool own)
    {
        WebApplicationFactory<Program>? host = null;
        var door = new FrontDoor(() => host!.Server.CreateHandler());
        host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:PhotoBase", "https://tyrebiter.com.au/media");
            b.UseSetting("Prices:HoldMs", "300");
            if (own)
            {
                b.UseSetting("Auth:Provider", "own");
                b.UseSetting("Auth:SigningKey", SigningPem);
                b.UseSetting("Auth:FactorKey", FactorKey);
                b.UseSetting("Auth:BreachCheck", "off");
            }
            b.ConfigureTestServices((s) => s.AddHttpClient("rounds").ConfigurePrimaryHttpMessageHandler(() => door));
        });
        return (host, door);
    }

    private async Task<JsonArray> StepsAsync() => JsonNode.Parse((string?)await api.Database.RunAsync("select steps::text from rounds order by at desc limit 1") ?? "[]")!.AsArray();

    private static string Said(JsonArray steps) => string.Join(", ", steps.Select((s) => (bool)s!["ok"]! ? s["key"]!.ToString() : $"{s["key"]}: {s["why"]}"));

    [Fact]
    public async Task ItGoesRoundAsAMemberWouldAndCanNeverDoAnything()
    {
        var (host, door) = Site(own: true);
        using var __ = host;
        var rounds = host.Services.GetRequiredService<Rounds>();
        for (var i = 0; i < 2; i++)
        {
            var (ok, n) = await rounds.GoAsync();
            var steps = await StepsAsync();
            Assert.True(ok, Said(steps));
            Assert.Equal(n, steps.Count);
            Assert.Equal(["home", "script", "search", "listing", "live", "login", "me", "bid", "logout"], steps.Select((s) => s!["key"]!.ToString()).Where((k) => k != "photo"));
        }
        // one account, made the first time, that's suspended; nothing of its own; and nobody's left logged in as it
        const string Mine = "(select user_id from signin.accounts where email = 'rounds@tyrebiter.com.au')";
        Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from signin.accounts where email like 'rounds@%'"));
        Assert.Equal("true", await api.Database.RunAsync($"select (suspended and role <> 'admin')::text from profiles where id = {Mine}"));
        Assert.Equal("0", await api.Database.RunAsync($"select ((select count(*) from max_bids where bidder_id = {Mine}) + (select count(*) from watchlist where user_id = {Mine}))::text"));
        Assert.Equal("0", await api.Database.RunAsync($"select count(*)::text from signin.sessions where user_id = {Mine} and ended_at is null"));
        // and none of it is counted with what people do
        await host.Services.GetRequiredService<Journeys>().SaveAsync();
        Assert.Contains("POST /api/bid", door.Asked);
    }

    [Fact]
    public async Task WhatDoesntWorkIsWrittenDownWithWhy()
    {
        var (host, door) = Site(own: false);
        using var __ = host;
        var rounds = host.Services.GetRequiredService<Rounds>();
        door.Broken["/api/lots/search"] = HttpStatusCode.InternalServerError;
        var (ok, _) = await rounds.GoAsync();
        Assert.False(ok);
        Assert.Equal("home, script, search: it was answered 500", Said(await StepsAsync()));
        // tried again before it's said
        Assert.Equal(2, door.Asked.Count((a) => a.EndsWith("/api/lots/search", StringComparison.Ordinal)));

        door.Broken.Clear();
        door.Home = "<html>We're having a moment</html>";
        Assert.False((await rounds.GoAsync()).Ok);
        Assert.StartsWith("home: the page came without its scripts, search, listing", Said(await StepsAsync()), StringComparison.Ordinal);
        Assert.Equal("2", await api.Database.RunAsync("select count(*)::text from rounds where not ok"));
        // and Site health says so, with what it couldn't do
        var checks = await host.Services.GetRequiredService<EarlyWarning>().ChecksAsync(DateTimeOffset.UtcNow);
        var site = checks.Single((c) => c.Key == "rounds.site");
        Assert.Equal(("fail", "Our own robot can't get round the site"), (site.Status, site.Title));
    }

    [Fact]
    public async Task OnlyTheLiveSiteHasThemUnlessTheyreAskedFor()
    {
        Assert.False(api.Services.GetRequiredService<Rounds>().On);
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Early:On", "true"));
        Assert.True(host.Services.GetRequiredService<EarlyWarning>().On);
        await Task.CompletedTask;
    }
}
