using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What the last public pages read (phase 2, part 5): the partners the finance and insurance pages compare, a listing's
/// repayment estimate, what our ad spots show, a member's alerts from the link in an email, and a creator's link.
/// </summary>
[Collection("api")]
public sealed class PublicPagesApiTests(ApiFactory api)
{
    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private HttpClient Client() => api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

    private async Task<(HttpStatusCode Status, JsonNode? Body, string Cache)> GetAsync(string path, HttpClient? client = null)
    {
        using var res = await (client ?? Client()).GetAsync(new Uri(path, UriKind.Relative));
        var text = await res.Content.ReadAsStringAsync();
        return (res.StatusCode, text.Length > 0 ? JsonNode.Parse(text) : null, res.Headers.CacheControl?.ToString() ?? "");
    }

    private async Task<string> PartnerAsync(string kind, bool active = true, bool sample = false, string? rate = null, string? comparison = null, string? basis = null, bool leads = false)
    {
        var slug = Letters($"{kind}-");
        var id = (await api.Database.RunAsync("""
            insert into partners (kind, slug, name, active, sample, accepts_leads, rate_from, comparison_rate, comparison_basis, referral_url)
            values ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9, 'https://partner.example/') returning id::text
            """, kind, slug, $"Partner {slug}", active, sample, leads, rate, comparison, basis))!.ToString()!;
        api.Services.GetRequiredService<Partners>().Forget();
        return id;
    }

    private async Task<long> ListingAsync(string status, double start, double? buyNow = null, string category = "cars") => (long)(await api.Database.RunAsync("""
        insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, buy_now_price, ends_at, method, fees)
        values (nextval('lot_number_seq'), $1, 'Test listing', $2, 'car', 'Toyota', 'HiLux', 'QLD', 'Toowoomba', '4350', $3, $4, now() + interval '7 days', 'auction', platform_fees())
        returning id
        """, status, category, start, buyNow))!;

    [Fact]
    public async Task TheFinanceAndInsurancePagesComparePartnersAsThePublicSeesThem()
    {
        var lender = await PartnerAsync("finance", rate: "6.99", comparison: "7.99", basis: "a $30,000 secured loan over 5 years");
        var off = await PartnerAsync("finance", active: false);
        var sample = await PartnerAsync("insurance", sample: true);
        var (status, body, cache) = await GetAsync("/api/partners");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Contains("s-maxage=60", cache, StringComparison.Ordinal);
        var ids = body!["partners"]!.AsArray().Select((p) => (string)p!["id"]!).ToList();
        Assert.Contains(lender, ids);
        Assert.DoesNotContain(off, ids);
        Assert.DoesNotContain(sample, ids);   // sample partners only in test mode
        var row = body["partners"]!.AsArray().First((p) => (string)p!["id"]! == lender)!;
        Assert.Equal("finance|6.99|7.99|a $30,000 secured loan over 5 years", $"{row["kind"]}|{row["rate_from"]}|{row["comparison_rate"]}|{row["comparison_basis"]}");
        Assert.Null(row["lead_email"]);   // never the partner's private email
    }

    [Fact]
    public async Task AListingCarriesItsRepaymentEstimateAndPartners()
    {
        await PartnerAsync("finance", rate: "0.49", comparison: "0.99", basis: "a $30,000 secured loan over 5 years");
        await PartnerAsync("insurance");
        var lot = await ListingAsync("live", 18000, buyNow: 25000);
        api.Services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        var (status, body, _) = await GetAsync($"/api/lots/{lot}");
        Assert.Equal(HttpStatusCode.OK, status);
        var f = body!["finance"]!;
        // the Buy Now price (no buyer fees in the marketplace), over 5 years at the lowest advertised rate, with its comparison rate
        Assert.Equal($"{Js.Round(Finance.Repayment(25000, 0.49, 60))}|25000|60|0.49|0.99|a $30,000 secured loan over 5 years|true",
            $"{f["weekly"]}|{f["amount"]}|{f["months"]}|{f["rate"]}|{f["comparison_rate"]}|{f["basis"]}|{f["buyNow"]}");
        Assert.True((bool)body["insurers"]!);

        // closed, or under $3,000: no estimate
        var sold = await ListingAsync("sold", 18000);
        Assert.Null((await GetAsync($"/api/lots/{sold}")).Body!["finance"]);
        var cheap = await ListingAsync("live", 2500);
        Assert.Null((await GetAsync($"/api/lots/{cheap}")).Body!["finance"]);
    }

    [Fact]
    public async Task OurAdSpotsShowTheirSettingsAndTheBannersRunningNow()
    {
        await api.Database.RunAsync("""
            insert into settings (key, value) values ('ads', '{"contact": "ads@tyrebiter.com.au", "placeholder": {"home": true}}')
            on conflict (key) do update set value = settings.value || excluded.value
            """);
        var running = (long)(await api.Database.RunAsync("""
            insert into ad_banners (kind, alt, spots, active, starts_at, images) values ('paid', 'Running', array['home'], true, now() - interval '1 hour', '{"970x250": "a.png"}') returning id
            """))!;
        await api.Database.RunAsync("insert into ad_banner_private (banner_id, name, link) values ($1, 'Secret advertiser', 'https://advertiser.example/')", running);
        var ended = (long)(await api.Database.RunAsync("""
            insert into ad_banners (kind, alt, spots, active, starts_at, ends_at) values ('paid', 'Ended', array['home'], true, now() - interval '9 days', now() - interval '1 day') returning id
            """))!;
        var cache = api.Services.GetRequiredService<PublicCache>();
        cache.Forget("ads");
        cache.Forget("settings:public");
        var (status, body, cacheControl) = await GetAsync("/api/ads");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Contains("s-maxage=60", cacheControl, StringComparison.Ordinal);
        Assert.Equal("ads@tyrebiter.com.au", (string?)body!["settings"]!["contact"]);
        var banners = body["banners"]!.AsArray();
        var shown = banners.First((b) => (long)b!["id"]! == running)!;
        Assert.Equal("paid|Running|a.png", $"{shown["kind"]}|{shown["alt"]}|{shown["images"]!["970x250"]}");
        Assert.DoesNotContain(banners, (b) => (long)b!["id"]! == ended);
        Assert.DoesNotContain("advertiser.example", body.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain("Secret advertiser", body.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task TheAlertsLinkInAnEmailReadsThatMembersOwnSettings()
    {
        var member = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, 'alerts-link@example.com')", member);
        await api.Database.RunAsync("""
            update profiles set email = 'alerts-link@example.com', notify = '{"searches": {"email": true}}', remind_default = 12 where id = $1
            """, member);
        var token = api.Services.GetRequiredService<SignedLinks>().Sign($"u:{member}");
        var (status, body, cache) = await GetAsync($"/api/notify-settings?t={Uri.EscapeDataString(token)}");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Contains("no-store", cache, StringComparison.Ordinal);
        Assert.Equal("alerts-link@example.com|true|12", $"{body!["email"]}|{body["notify"]!["searches"]!["email"]}|{body["remind_default"]}");
        // a link that isn't ours; signed in, their own; signed out, a sign-in
        Assert.Equal(HttpStatusCode.NotFound, (await GetAsync("/api/notify-settings?t=u.forged")).Status);
        Assert.Equal("alerts-link@example.com", (string?)(await GetAsync("/api/notify-settings", api.MemberClient(member, "alerts-link@example.com"))).Body!["email"]);
        Assert.Equal(HttpStatusCode.Unauthorized, (await GetAsync("/api/notify-settings")).Status);
        // a deleted account's link no longer opens anything
        await api.Database.RunAsync("update profiles set deleted_at = now() where id = $1", member);
        Assert.Equal(HttpStatusCode.NotFound, (await GetAsync($"/api/notify-settings?t={Uri.EscapeDataString(token)}")).Status);
    }

    private async Task<(HttpStatusCode Status, string? Location, string? Cookie, string Cache)> CreatorAsync(string path, string? cookie = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(path, UriKind.Relative));
        if (cookie is not null) req.Headers.TryAddWithoutValidation("Cookie", cookie);
        using var res = await Client().SendAsync(req);
        var set = res.Headers.TryGetValues("Set-Cookie", out var v) ? v.FirstOrDefault((x) => x.StartsWith("st_ref=", StringComparison.Ordinal)) : null;
        return (res.StatusCode, res.Headers.Location?.OriginalString, set, res.Headers.NonValidated.TryGetValues("Cache-Control", out var cc) ? cc.ToString() : "");
    }

    [Fact]
    public async Task ACreatorsLinkNotesTheFirstActiveCreatorAndGoesToThePage()
    {
        var code = Letters("rig-");
        var other = Letters("rig-");
        var ended = Letters("rig-");
        foreach (var (c, status) in new[] { (code, "active"), (other, "active"), (ended, "ended") })
            await api.Database.RunAsync("insert into creators (code, name, status, ended_at) values ($1, 'A Creator', $2, case when $2 = 'ended' then now() end)", c, status);

        var go = await CreatorAsync($"/c/@{code.ToUpperInvariant()}?to=%2Flot%2F1234");
        Assert.Equal(HttpStatusCode.TemporaryRedirect, go.Status);
        Assert.Equal($"https://tyrebiter.com.au/lot/1234?utm_source=creator&utm_medium=creator&utm_campaign={code}", go.Location);
        Assert.Equal("private, no-store", go.Cache);
        Assert.NotNull(go.Cookie);
        Assert.Matches($"^st_ref={code}\\.\\d{{10}}\\.[A-Za-z0-9_-]{{32}}; max-age=2592000; path=/; samesite=lax; httponly$", go.Cookie!.ToLowerInvariant().Replace(code.ToLowerInvariant(), code, StringComparison.Ordinal));
        var signed = go.Cookie!.Split(';')[0]["st_ref=".Length..];
        Assert.Equal(code, api.Services.GetRequiredService<SignedLinks>().CreatorRef(signed)?.Code);

        // the first link counts: another creator's link goes to the page but changes nothing
        var second = await CreatorAsync($"/c/{other}", $"st_ref={signed}");
        Assert.Equal($"https://tyrebiter.com.au/?utm_source=creator&utm_medium=creator&utm_campaign={other}", second.Location);
        Assert.Null(second.Cookie);
        // an ended creator's link notes nothing; a page already tagged keeps its own tags; not a code: just the page
        Assert.Null((await CreatorAsync($"/c/{ended}")).Cookie);
        Assert.Equal("https://tyrebiter.com.au/auctions?utm_source=x", (await CreatorAsync($"/c/{code}?to=/auctions?utm_source=x")).Location);
        var bad = await CreatorAsync("/c/a?to=/sell");
        Assert.Equal("https://tyrebiter.com.au/sell", bad.Location);
        Assert.Null(bad.Cookie);
        // never another website
        Assert.Equal($"https://tyrebiter.com.au/?utm_source=creator&utm_medium=creator&utm_campaign={code}", (await CreatorAsync($"/c/{code}?to=//evil.example")).Location);
    }
}
