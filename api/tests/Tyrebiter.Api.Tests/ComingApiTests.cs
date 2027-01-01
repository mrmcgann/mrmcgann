using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The morning's look at what's going to run out (Early/Coming.cs), with every company stood in for: each is said in time to do something
/// about it, one that can't be asked this morning keeps what it said yesterday, and what couldn't be known isn't made up.
/// </summary>
[Collection("api")]
public sealed class ComingApiTests(ApiFactory api) : IAsyncLifetime
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2027-01-06T23:15:00Z", CultureInfo.InvariantCulture);

    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync() => await api.Database.RunAsync("delete from health_marks where key in ('coming', 'early')");

    private sealed class Companies : HttpMessageHandler
    {
        public Dictionary<string, (HttpStatusCode Status, string Body)> Says { get; } = new(StringComparer.Ordinal)
        {
            ["https://api.twilio.com/2010-04-01/Accounts/AC1/Balance.json"] = (HttpStatusCode.OK, """{ "balance": "180.50", "currency": "AUD" }"""),
            ["https://api.resend.com/domains"] = (HttpStatusCode.OK, """{ "data": [{ "name": "other.example", "status": "failed" }, { "name": "tyrebiter.com.au", "status": "verified" }] }"""),
            ["https://api.github.example/rate_limit"] = (HttpStatusCode.OK, "{}"),
            ["https://claude.example/v1/models/claude-opus-5-6"] = (HttpStatusCode.OK, "{}"),
            ["https://claude.example/v1/models/claude-haiku-5-5"] = (HttpStatusCode.OK, "{}"),
        };
        public string? GitHubEnds { get; set; }
        public List<string> Asked { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var at = request.RequestUri!.ToString();
            Asked.Add(at);
            if (!Says.TryGetValue(at, out var said)) throw new HttpRequestException("Nobody's there");
            var r = new HttpResponseMessage(said.Status) { Content = new StringContent(said.Body, Encoding.UTF8, "application/json") };
            if (GitHubEnds is not null && at.Contains("github", StringComparison.Ordinal)) r.Headers.TryAddWithoutValidation("github-authentication-token-expiration", GitHubEnds);
            return Task.FromResult(r);
        }
    }

    private sealed class Shown(Func<string, Certificate?> of) : ICertificates
    {
        public Task<Certificate?> ShownAsync(string host, CancellationToken ct = default) => Task.FromResult(of(host));
    }

    private Coming Of(Companies companies, Func<string, Certificate?> shown, IPayments? payments = null) => new(new HttpClient(companies), api.Services.GetRequiredService<Db>(), new Shown(shown), payments ?? new NoPayments(),
        new ComingSetup("tyrebiter.com.au", "status.tyrebiter.com.au", new MessageOptions { TwilioAccountSid = "AC1", TwilioAuthToken = "x", ResendApiKey = "x" }, "Tyrebiter <hello@mail.tyrebiter.com.au>", "x", "https://api.github.example", "x", "https://claude.example", ["claude-opus-5-6", "claude-haiku-5-5", "claude-opus-5-6"]),
        NullLogger<Coming>.Instance) { Pause = TimeSpan.Zero };

    private static Certificate Lasts(double days) => new(Now.AddDays(days), true);

    /// <summary>What Site health says of it all now: "key status: title".</summary>
    private async Task<Dictionary<string, string>> SaidAsync(DateTimeOffset? at = null)
    {
        var mark = JsonNode.Parse((string)(await api.Database.RunAsync("select early_look($1)::text", at ?? Now))!)!["coming"] as JsonObject;
        return EarlyChecks.OfComing(mark, true, at ?? Now).ToDictionary((c) => c.Key["coming.".Length..], (c) => $"{c.Status}: {c.Title}{(c.Status == "ok" ? $" ({c.Detail})" : "")}");
    }

    [Fact]
    public async Task OnAGoodMorningThereIsNothingToSay()
    {
        var companies = new Companies { GitHubEnds = "2027-06-01 08:00:00 UTC" };
        Assert.Equal(0, await Of(companies, (_) => Lasts(60)).LookAsync(Now));
        var said = await SaidAsync();
        Assert.Equal("ok: The site's certificate (It runs out in 60 days, and is made again by itself before then.)", said["certificate"]);
        Assert.Equal("ok: The status page's certificate (It runs out in 60 days, and is made again by itself before then.)", said["status_certificate"]);
        Assert.Equal("ok: Credit for texts (AUD 180.50 left with Twilio.)", said["texts"]);
        Assert.Equal("ok: Sending email as ourselves (Resend's happy with mail.tyrebiter.com.au.)", said["emails"]);
        Assert.Equal("ok: Our pass for GitHub (It runs out in 145 days.)", said["github"]);
        Assert.Equal("ok: The Claude models we ask (Every one's still there.)", said["claude"]);
        Assert.False(said.ContainsKey("stripe"));
        // each model's asked about once
        Assert.Equal(2, companies.Asked.Count((a) => a.Contains("/v1/models/", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData(20, true, "warn: The site's certificate runs out in 20 days")]
    [InlineData(3, true, "fail: The site's certificate runs out in 3 days")]
    [InlineData(-2, false, "fail: The site's certificate has run out")]
    [InlineData(50, false, "fail: The site's certificate isn't one that browsers take")]
    public async Task ACertificateIsSaidWeeksAhead(double days, bool good, string said)
    {
        await Of(new Companies(), (h) => h == "tyrebiter.com.au" ? new(Now.AddDays(days), good) : Lasts(60)).LookAsync(Now);
        Assert.Equal(said, (await SaidAsync())["certificate"]);
    }

    [Fact]
    public async Task TheTextsRunOutByHowFastTheyreBeingSpent()
    {
        var companies = new Companies();
        var coming = Of(companies, (_) => Lasts(60));
        const string At = "https://api.twilio.com/2010-04-01/Accounts/AC1/Balance.json";
        async Task<string> On(int day, string left)
        {
            companies.Says[At] = (HttpStatusCode.OK, $$"""{ "balance": "{{left}}", "currency": "AUD" }""");
            await coming.LookAsync(Now.AddDays(day));
            return (await SaidAsync(Now.AddDays(day)))["texts"];
        }
        Assert.Equal("ok: Credit for texts (AUD 100.00 left with Twilio.)", await On(0, "100"));
        Assert.Equal("ok: Credit for texts (AUD 97.00 left with Twilio, about 32 days at what's being spent.)", await On(1, "97"));
        // a busy day: ten a day from here, so what's left is a few days'
        Assert.Equal("ok: Credit for texts (AUD 80.00 left with Twilio, about 12 days at what's being spent.)", await On(3, "80"));
        Assert.Equal("warn: The texts will run out soon: AUD 40.00 left with Twilio", await On(5, "40"));
        Assert.Equal("fail: The texts are about to run out: AUD 4.00 left with Twilio", await On(6, "4"));
        // topped up: that isn't money that was spent
        Assert.StartsWith("ok: Credit for texts (AUD 204.00 left with Twilio, about ", await On(7, "204"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task WhatACompanyIsAboutToStopIsSaid()
    {
        var companies = new Companies { GitHubEnds = "2027-01-16 08:00:00 UTC" };
        companies.Says["https://api.resend.com/domains"] = (HttpStatusCode.OK, """{ "data": [{ "name": "tyrebiter.com.au", "status": "failed" }] }""");
        companies.Says["https://claude.example/v1/models/claude-haiku-5-5"] = (HttpStatusCode.NotFound, "{}");
        Assert.Equal(4, await Of(companies, (_) => Lasts(60), new FakeStripe { Standing = new(true, true, 2, 0, Now.AddDays(12), null) }).LookAsync(Now));
        var said = await SaidAsync();
        Assert.Equal("fail: Our emails aren't allowed to be sent as us any more", said["emails"]);
        Assert.Equal("warn: Our pass for GitHub runs out in 9 days", said["github"]);
        Assert.Equal("warn: claude-haiku-5-5 has been turned off", said["claude"]);
        Assert.Equal("warn: Stripe's waiting for 2 things from us, by 19 January 2027", said["stripe"]);

        await Of(companies, (_) => Lasts(60), new FakeStripe { Standing = new(false, true, 0, 1, null, "requirements.past_due") }).LookAsync(Now);
        Assert.Equal("fail: Stripe has stopped taking payments for us", (await SaidAsync())["stripe"]);
        await Of(companies, (_) => Lasts(60), new FakeStripe { Standing = new(true, true, 1, 1, Now.AddDays(1), null) }).LookAsync(Now);
        Assert.Equal("fail: Stripe's about to stop: it's been waiting for something from us", (await SaidAsync())["stripe"]);
    }

    [Fact]
    public async Task OneThatCantBeAskedKeepsWhatItSaidYesterdayAndAKeyThatOnlySendsSaysNothing()
    {
        var companies = new Companies();
        companies.Says["https://api.twilio.com/2010-04-01/Accounts/AC1/Balance.json"] = (HttpStatusCode.OK, """{ "balance": "12", "currency": "AUD" }""");
        await Of(companies, (_) => Lasts(60)).LookAsync(Now);
        Assert.StartsWith("warn: The texts will run out soon", (await SaidAsync())["texts"], StringComparison.Ordinal);
        companies.Says.Clear();
        companies.Says["https://api.resend.com/domains"] = (HttpStatusCode.Unauthorized, """{ "message": "This API key is restricted to only send emails" }""");
        await Of(companies, (_) => null).LookAsync(Now.AddDays(1));
        var said = await SaidAsync(Now.AddDays(1));
        Assert.StartsWith("warn: The texts will run out soon", said["texts"], StringComparison.Ordinal);
        Assert.False(said.ContainsKey("emails"));
        Assert.Equal("warn: The site's certificate couldn't be looked at", said["certificate"]);
    }

    [Fact]
    public async Task OneThatNobodyHasBeenAbleToAskForDaysIsSaidInsteadOfAllsWell()
    {
        var companies = new Companies();
        // one look that doesn't come off is nothing: it's tried again there and then
        var looks = 0;
        await Of(companies, (_) => looks++ == 0 ? null : Lasts(60)).LookAsync(Now);
        var said = await SaidAsync();
        Assert.StartsWith("ok: The site's certificate (", said["certificate"], StringComparison.Ordinal);
        Assert.StartsWith("ok: Credit for texts (", said["texts"], StringComparison.Ordinal);

        companies.Says.Clear();
        await Of(companies, (_) => Lasts(60)).LookAsync(Now.AddDays(1));
        Assert.StartsWith("ok: Credit for texts (AUD 180.50 left with Twilio", (await SaidAsync(Now.AddDays(1)))["texts"], StringComparison.Ordinal);
        await Of(companies, (_) => Lasts(60)).LookAsync(Now.AddDays(3));
        said = await SaidAsync(Now.AddDays(3));
        Assert.Equal("warn: We haven't been able to check what's left for texts since 7 January 2027", said["texts"]);
        Assert.Equal("warn: We haven't been able to check the Claude models we ask since 7 January 2027", said["claude"]);
        // and it still says so the day after, until it's asked
        await Of(companies, (_) => Lasts(60)).LookAsync(Now.AddDays(4));
        Assert.Equal("warn: We haven't been able to check what's left for texts since 7 January 2027", (await SaidAsync(Now.AddDays(4)))["texts"]);
        await Of(new Companies(), (_) => Lasts(60)).LookAsync(Now.AddDays(5));
        Assert.StartsWith("ok: Credit for texts (", (await SaidAsync(Now.AddDays(5)))["texts"], StringComparison.Ordinal);

        // one that never could be asked at all isn't left out
        await ClearAsync();
        await Of(companies, (_) => Lasts(60)).LookAsync(Now);
        Assert.Equal("ok: The Claude models we ask (It couldn't be checked this morning.)", (await SaidAsync())["claude"]);
    }
}
