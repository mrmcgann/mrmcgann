using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Our outbound links: a click on a banner (/go/ad/{id}) and on a partner (/go/{slug}).</summary>
[Collection("api")]
public sealed class GoApiTests(ApiFactory api)
{
    private const string Browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36";
    private static int networks;

    private static string Network()
    {
        var n = Interlocked.Increment(ref networks);
        return $"203.0.{n / 250}.{n % 250 + 1}";
    }

    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private HttpClient Client() => api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

    /// <summary>Follows nothing: the status, where it goes, and the two headers every outbound answer carries.</summary>
    private async Task<(HttpStatusCode Status, string? Location, string Cache, string Robots)> GoAsync(string path, string ua = Browser, string? ip = null,
        (string Name, string Value)? extra = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(path, UriKind.Relative));
        req.Headers.TryAddWithoutValidation("User-Agent", ua);
        req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip ?? Network());
        if (extra is { } e) req.Headers.TryAddWithoutValidation(e.Name, e.Value);
        using var res = await Client().SendAsync(req);
        string Header(string name) => res.Headers.NonValidated.TryGetValues(name, out var v) ? v.ToString() : "";
        return (res.StatusCode, res.Headers.Location?.OriginalString, Header("Cache-Control"), Header("X-Robots-Tag"));
    }

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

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

    private async Task<long> BannerAsync(string link, bool active = true, string starts = "now() - interval '1 hour'", string ends = "null")
    {
        var id = (long)(await api.Database.RunAsync($"""
            insert into ad_banners (kind, alt, spots, active, starts_at, ends_at) values ('paid', 'A banner', array['home', 'lot'], $1, {starts}, {ends}) returning id
            """, active))!;
        await api.Database.RunAsync("insert into ad_banner_private (banner_id, name, link) values ($1, 'Test banner', $2)", id, link);
        return id;
    }

    [Fact]
    public async Task BannerClicksGoOnTaggedAndCountPeople()
    {
        var id = await BannerAsync("https://advertiser.example/offer?x=1&y=two+words");
        const string Clicks = "select coalesce(sum(clicks), 0)::text from ad_stats where banner_id = $1 and spot = $2";
        var go = await GoAsync($"/go/ad/{id}?s=home");
        Assert.Equal(HttpStatusCode.Redirect, go.Status);
        Assert.Equal("https://advertiser.example/offer?x=1&y=two+words&utm_source=tyrebiter&utm_medium=display&utm_campaign=home", go.Location);
        Assert.Equal("no-store", go.Cache);
        Assert.Equal("noindex, nofollow", go.Robots);
        Assert.Equal("1", await EventuallyAsync("1", Clicks, id, "home"));

        // five an hour from one network; robots, link previews, prefetches and clicks from no spot go on but don't count
        var ip = Network();
        for (var i = 0; i < 6; i++) Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/ad/{id}?s=lot", ip: ip)).Status);
        Assert.Equal("5", await EventuallyAsync("5", Clicks, id, "lot"));
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/ad/{id}?s=home", ua: "facebookexternalhit/1.1")).Status);
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/ad/{id}?s=home", ua: "")).Status);
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/ad/{id}?s=home", extra: ("Sec-Purpose", "prefetch;prerender"))).Status);
        var untagged = await GoAsync($"/go/ad/{id}");
        Assert.Equal("https://advertiser.example/offer?x=1&y=two+words", untagged.Location);
        await Task.Delay(300);
        Assert.Equal("1", await Row(Clicks, id, "home"));
        Assert.Equal("0", await Row("select count(*)::text from ad_stats where banner_id = $1 and spot not in ('home', 'lot')", id));

        // our own page: on our address, untagged
        var own = await BannerAsync("/sell?from=banner");
        Assert.Equal("https://tyrebiter.com.au/sell?from=banner", (await GoAsync($"/go/ad/{own}?s=home")).Location);

        // stopped, finished, not started, or not a banner: our home page
        var stopped = await BannerAsync("https://advertiser.example/", active: false);
        var finished = await BannerAsync("https://advertiser.example/", starts: "now() - interval '2 days'", ends: "now() - interval '1 day'");
        var later = await BannerAsync("https://advertiser.example/", starts: "now() + interval '1 day'");
        foreach (var path in new[] { $"/go/ad/{stopped}?s=home", $"/go/ad/{finished}?s=home", $"/go/ad/{later}?s=home", "/go/ad/987654321?s=home", "/go/ad/abc", "/go/ad/0", "/go/ad/1.5" })
        {
            var home = await GoAsync(path);
            Assert.Equal(HttpStatusCode.Redirect, home.Status);
            Assert.Equal("https://tyrebiter.com.au/", home.Location);
            Assert.Equal("no-store", home.Cache);
        }
    }

    [Fact]
    public async Task PartnerLinksAreFilledInAndCountedOnceADay()
    {
        var slug = Letters("lender-");
        var insurer = Letters("insurer-");
        var sample = Letters("sample-");
        var lender = (await api.Database.RunAsync("""
            insert into partners (kind, slug, name, active, referral_url) values ('finance', $1, 'A Lender', true,
              'https://lender.example/apply?amount={amount}&term={term}&make={make}&model={model}&year={year}&postcode={postcode}&lot={lot}&ref={ref}')
            returning id::text
            """, slug))!.ToString()!;
        await api.Database.RunAsync("insert into partners (kind, slug, name, active, referral_url) values ('insurance', $1, 'An Insurer', true, 'not a url {ref}')", insurer);
        await api.Database.RunAsync("insert into partners (kind, slug, name, active, sample, referral_url) values ('finance', $1, 'A Sample', true, true, 'https://sample.example/')", sample);
        api.Services.GetRequiredService<Partners>().Forget();

        const string Query = "amount=25000.4&term=60&make=Toyota%20Hilux!&model=SR5+(Dual)&year=2019&postcode=4000ab12&lot=12&src=lot";
        var pairs = WebUrl.FormParse(Query);
        var expect = WebUrl.Parse(Links.ReferralTarget(
            "https://lender.example/apply?amount={amount}&term={term}&make={make}&model={model}&year={year}&postcode={postcode}&lot={lot}&ref={ref}",
            (k) => pairs.Where((p) => p.Name == k).Select((p) => p.Value).FirstOrDefault((string?)null)).Target)!.Href;
        Assert.Equal("https://lender.example/apply?amount=25000&term=60&make=Toyota%20Hilux&model=SR5%20Dual&year=2019&postcode=4000&lot=12&ref=tyrebiter", expect);

        var ip = Network();
        var go = await GoAsync($"/go/{slug}?{Query}", ip: ip);
        Assert.Equal(HttpStatusCode.Redirect, go.Status);
        Assert.Equal(expect, go.Location);
        Assert.Equal("no-store", go.Cache);
        Assert.Equal("noindex, nofollow", go.Robots);
        const string Counted = "select string_agg(concat_ws('|', coalesce(lot_id::text, '-'), coalesce(source, '-')), ';') from partner_clicks where partner_id = $1::uuid";
        Assert.Equal("12|lot", await EventuallyAsync("12|lot", Counted, lender));
        // once a day from one network; another network counts; a page we don't know isn't recorded
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/{slug}?{Query}", ip: ip)).Status);
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/{slug}?src=nowhere")).Status);
        Assert.Equal("12|lot;-|-", await EventuallyAsync("12|lot;-|-", Counted, lender));
        Assert.Equal(HttpStatusCode.Redirect, (await GoAsync($"/go/{slug}", ua: "curl/8.5.0")).Status);
        await Task.Delay(300);
        Assert.Equal("12|lot;-|-", await Row(Counted, lender));

        // no such partner, a sample one outside test mode, or a link that isn't one: our own pages
        Assert.Equal("https://tyrebiter.com.au/finance", (await GoAsync("/go/nobody-here")).Location);
        Assert.Equal("https://tyrebiter.com.au/finance", (await GoAsync($"/go/{sample}")).Location);
        Assert.Equal("https://tyrebiter.com.au/insurance", (await GoAsync($"/go/{insurer}")).Location);
    }
}
