using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Security;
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
            [Dns("tyrebiter.com.au", "TXT")] = Records(16, "\"v=spf1 include:_spf.google.com \" \"-all\"", "\"google-site-verification=abc\""),
            [Dns("_dmarc.tyrebiter.com.au", "TXT")] = Records(16, "v=DMARC1; p=reject; sp=reject; rua=mailto:dmarc@tyrebiter.com.au"),
            [Dns("tyrebiter.com.au", "CAA")] = Records(257, "0 issue \"certainly.com\"", "0 issue \"pki.goog\""),
            [Dns("tyrebiter.com.au", "NS")] = Records(2, "ns2.registrar.example.", "ns1.registrar.example."),
        };
        /// <summary>What Google's public DNS is asked, and what it answers with.</summary>
        public static string Dns(string name, string what) => $"https://dns.google/resolve?name={name}&type={what}";
        public static (HttpStatusCode, string) Records(int type, params string[] data) => (HttpStatusCode.OK, new JsonObject
        {
            ["Status"] = data.Length == 0 ? 3 : 0, ["Answer"] = data.Length == 0 ? null : new JsonArray([.. data.Select((d) => (JsonNode)new JsonObject { ["type"] = type, ["data"] = d })]),
        }.ToJsonString());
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

    private Coming Of(Companies companies, Func<string, Certificate?> shown, IPayments? payments = null, IReadOnlyList<Part>? parts = null) => new(new HttpClient(companies), api.Services.GetRequiredService<Db>(), new Shown(shown), payments ?? new NoPayments(),
        new ComingSetup("tyrebiter.com.au", "status.tyrebiter.com.au", new MessageOptions { TwilioAccountSid = "AC1", TwilioAuthToken = "x", ResendApiKey = "x" }, "Tyrebiter <hello@mail.tyrebiter.com.au>", "x", "https://api.github.example", "x", "https://claude.example", ["claude-opus-5-6", "claude-haiku-5-5", "claude-opus-5-6"], parts),
        NullLogger<Coming>.Instance, api.Services.GetRequiredService<Security.Alarms>()) { Pause = TimeSpan.Zero };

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
        Assert.Equal("ok: Nobody can pass for us by email (Who may send as tyrebiter.com.au, and who may make a certificate for it, is as it should be.)", said["name"]);
        Assert.Equal("ok: Our pass for GitHub (It runs out in 145 days.)", said["github"]);
        Assert.Equal("ok: The Claude models we ask (Every one's still there.)", said["claude"]);
        Assert.False(said.ContainsKey("stripe"));
        // each model's asked about once
        Assert.Equal(2, companies.Asked.Count((a) => a.Contains("/v1/models/", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task SomebodyWhoCouldPassForUsIsSaidAndADomainThatsMovedWakesSomebodyUp()
    {
        await api.Database.RunAsync("delete from security_alarms");
        var companies = new Companies();
        async Task<(string Said, string? Detail)> On(int day)
        {
            await Of(companies, (_) => Lasts(60)).LookAsync(Now.AddDays(day));
            var item = (JsonNode.Parse((string)(await api.Database.RunAsync("select early_look($1)::text", Now.AddDays(day)))!)!["coming"]!["items"] as JsonArray)!.OfType<JsonObject>().Single((x) => $"{x["key"]}" == "name");
            return ($"{item["status"]}: {item["title"]}", item["detail"]?.ToString());
        }
        // nothing there at all, as a new domain is; then each of them nearly right, which is no better
        companies.Says[Companies.Dns("tyrebiter.com.au", "TXT")] = Companies.Records(16);
        companies.Says[Companies.Dns("_dmarc.tyrebiter.com.au", "TXT")] = Companies.Records(16);
        companies.Says[Companies.Dns("tyrebiter.com.au", "CAA")] = Companies.Records(257);
        Assert.Equal(("warn: Somebody could pass for us", "Nothing says which computers may send email as us, and email from somebody pretending to be us is still let through, and any company could make a certificate for our address."), await On(0));
        companies.Says[Companies.Dns("tyrebiter.com.au", "TXT")] = Companies.Records(16, "\"v=spf1 include:_spf.google.com ~all\"");
        companies.Says[Companies.Dns("_dmarc.tyrebiter.com.au", "TXT")] = Companies.Records(16, "\"v=DMARC1; p=quarantine\"");
        companies.Says[Companies.Dns("tyrebiter.com.au", "CAA")] = Companies.Records(257, "0 issue \"certainly.com\"");
        Assert.Equal("The record that says who may send email as us lets everybody else too, and email from somebody pretending to be us is still let through.", (await On(0)).Detail);
        companies.Says[Companies.Dns("tyrebiter.com.au", "TXT")] = Companies.Records(16, "\"v=spf1 -all\"", "\"v=spf1 include:x -all\"");
        companies.Says[Companies.Dns("_dmarc.tyrebiter.com.au", "TXT")] = Companies.Records(16, "\"v=DMARC1;p=reject;sp=none\"");
        Assert.Equal("Two records say which computers may send email as us, so neither counts, and email from somebody pretending to be us is still let through.", (await On(0)).Detail);
        Assert.Null(await api.Database.RunAsync("select id from security_alarms where key = 'domain.moved'"));

        // somebody else looks after it than yesterday: an alarm, whatever they've put there
        companies.Says[Companies.Dns("tyrebiter.com.au", "NS")] = Companies.Records(2, "ns1.elsewhere.example.");
        Assert.Equal("fail: Our domain's being looked after by somebody else than yesterday", (await On(1)).Said);
        Assert.Contains("It was ns1.registrar.example, ns2.registrar.example, and now it's ns1.elsewhere.example.", (await api.Database.RunAsync("select detail from security_alarms where key = 'domain.moved'"))?.ToString(), StringComparison.Ordinal);
        // (it's the alarm that stays until somebody says it was us, not this)
        Assert.StartsWith("warn:", (await On(2)).Said, StringComparison.Ordinal);
        // and a morning it can't be asked says what it did
        companies.Says[Companies.Dns("tyrebiter.com.au", "NS")] = (HttpStatusCode.OK, """{ "Status": 2 }""");
        Assert.StartsWith("warn: Somebody could pass for us", (await On(3)).Said, StringComparison.Ordinal);
        await api.Database.RunAsync("delete from security_alarms");
    }

    [Theory]
    [InlineData("tyrebiter.com.au", "tyrebiter.com.au")]
    [InlineData("www.tyrebiter.com.au", "tyrebiter.com.au")]
    [InlineData("localhost", null)]
    [InlineData("10.0.0.7", null)]
    [InlineData("", null)]
    public void TheNameLookedAtIsTheSitesOwn(string host, string? name) => Assert.Equal(name, OurName.Domain(host));

    private static readonly IReadOnlyList<Part> Parts =
    [
        new("npm", "@angular/core", "22.1.0", "website", true), new("NuGet", "Npgsql", "10.0.1", "API", true), new("npm", "esbuild", "0.28.2", "website", false), new("image", "node", "24-slim", "website", false),
    ];

    /// <summary>What the morning says of what we're built from, when each of these is known against one of them (in the order they're asked about).</summary>
    private async Task<(string Said, string? Detail, List<string> Asked)> KnownAsync(params string[][] of)
    {
        var companies = new Companies();
        companies.Says["https://api.osv.dev/v1/querybatch"] = (HttpStatusCode.OK, $$"""{ "results": [{{string.Join(", ", of.Select((ids) => $$"""{ "vulns": [{{string.Join(", ", ids.Select((id) => $$"""{ "id": "{{id}}" }"""))}}] }"""))}}] }""");
        companies.Says["https://api.osv.dev/v1/vulns/GHSA-bad"] = (HttpStatusCode.OK, """{ "id": "GHSA-bad", "summary": "Anybody can read the database.", "database_specific": { "severity": "CRITICAL" }, "affected": [{ "package": { "name": "Npgsql" }, "ranges": [{ "events": [{ "introduced": "0" }, { "fixed": "10.0.2" }] }] }] }""");
        companies.Says["https://api.osv.dev/v1/vulns/GHSA-small"] = (HttpStatusCode.OK, """{ "id": "GHSA-small", "summary": "It can be slow", "database_specific": { "severity": "MODERATE" } }""");
        companies.Says["https://api.osv.dev/v1/vulns/MAL-2027-1"] = (HttpStatusCode.OK, """{ "id": "MAL-2027-1", "summary": "Malicious code in esbuild" }""");
        await Of(companies, (_) => Lasts(60), null, Parts).LookAsync(Now);
        var item = (JsonNode.Parse((string)(await api.Database.RunAsync("select early_look($1)::text", Now))!)!["coming"]!["items"] as JsonArray)!.OfType<JsonObject>().Single((x) => $"{x["key"]}" == "parts");
        return ($"{item["status"]}: {item["title"]}", item["detail"]?.ToString(), companies.Asked);
    }

    [Fact]
    public async Task AHoleFoundSinceInWhatWereBuiltFromIsSaidAndATrapWakesSomebodyUp()
    {
        var (said, detail, asked) = await KnownAsync([], [], []);
        Assert.Equal(("ok: What we're built from", "Nothing's known against any of its 4 parts."), (said, detail));
        Assert.Single(asked, (a) => a.Contains("osv", StringComparison.Ordinal));

        // (a small one, and a bad one in what only builds it, aren't worth somebody's morning)
        Assert.Equal("ok: What we're built from", (await KnownAsync(["GHSA-small"], [], ["GHSA-bad"])).Said);

        (said, detail, _) = await KnownAsync([], ["GHSA-bad", "GHSA-small"], []);
        Assert.Equal("warn: A hole has been found in something we're built from: Npgsql 10.0.1", said);
        Assert.Equal("Npgsql 10.0.1 (API): Anybody can read the database. Fixed in 10.0.2 (GHSA-bad).", detail);

        // one that's been taken over to do harm could have read whatever it was near, wherever it's used
        (said, detail, _) = await KnownAsync([], ["GHSA-bad"], ["MAL-2027-1"]);
        Assert.Equal("fail: Something we're built from is a trap: esbuild 0.28.2", said);
        Assert.Contains("Malicious code in esbuild", detail, StringComparison.Ordinal);
    }

    [Fact]
    public void AVersionsOwnRecordIsReadAsItsWritten()
    {
        using var written = new MemoryStream(Encoding.UTF8.GetBytes("""{ "made": "2027-01-02", "parts": [{ "kind": "npm", "name": "a", "version": "1.0.0", "in": "website", "ships": true }, { "kind": "Maven", "name": "b:c", "version": "2", "in": "Android app", "ships": false }] }"""));
        Assert.Equal([new("npm", "a", "1.0.0", "website", true), new("Maven", "b:c", "2", "Android app", false)], BuiltFrom.Read(written));
        Assert.Empty(BuiltFrom.Read(null));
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
