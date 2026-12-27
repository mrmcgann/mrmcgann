using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Advertisers' reports (migration 119), the way the reference site reports to its advertisers: each view and click is counted by
/// the banner's size and the page's category and state; the advertiser sees their own campaigns, and each one's report,
/// when they log in with the email address it was booked with (never anyone else's, never our name for it or our note),
/// and downloads it as a spreadsheet; staff see whose account it is and note they've talked to them about a campaign
/// that's behind.
/// </summary>
[Collection("api")]
public sealed class AdvertiserApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] Search = ["search"];
    private const string Own = "https://tyrebiter.com.au";
    private const string Browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36";
    private static int networks;

    private static string Network() => $"192.0.2.{Interlocked.Increment(ref networks) % 250 + 1}";

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static string Picture() => $"banners/{Guid.NewGuid()}.png";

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

    [Fact]
    public async Task AnAdvertiserSeesTheirOwnCampaignsReportBySizeAndPage()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var staffId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", staffId, $"ads-staff-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Ada', last_name = 'Ads' where id = $1", staffId);
        using var staff = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, $"ads-staff-{tag}@example.com", aal: "aal2"));
        var advertiserId = Guid.NewGuid();
        var email = $"utes-{tag}@coastutes.example";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", advertiserId, email);
        await api.Database.RunAsync("update profiles set first_name = 'Uma', last_name = 'Utes' where id = $1", advertiserId);
        using var advertiser = api.CreateClient();
        advertiser.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(advertiserId, email));
        var otherId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", otherId, $"other-{tag}@example.com");
        using var other = api.CreateClient();
        other.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(otherId, $"other-{tag}@example.com"));
        try
        {
            var today = (await Row("select ((now() at time zone 'Australia/Brisbane')::date)::text"))!;
            string Day(int n) => DateOnly.ParseExact(today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            string Ref(long id) => $"AD-{id:00000}";

            // nothing booked with their email yet: an empty list
            Assert.Equal("[]", (await (await advertiser.GetAsync(At("/api/account/advertising"))).Content.ReadAsStringAsync()).Trim());

            // staff book one with the email they log in with (in capitals: it's found any case), and its banner
            var res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Utes, our name", advertiser = $"Coast Utes {tag}", contact = email.ToUpperInvariant(),
                spot = "search", buy = "views", starts = today, ends = Day(9), views = "10,000", rate = 20, note = "Our note" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var campaign = (long)(await Json(res))["id"]!;
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), new { kind = "paid", name = "Utes 728", advertiser = $"Coast Utes {tag}", link = "https://coastutes.example/utes",
                alt = "Utes in stock", spots = Search, images = new Dictionary<string, string> { ["300x250"] = Picture(), ["728x90"] = Picture() }, checks = Checks, campaignId = campaign });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var banner = (long)(await Json(res))["id"]!;

            // a view and a click, by the size it was shown at and what the page was about
            using var visitor = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            using (var seen = new HttpRequestMessage(HttpMethod.Post, At("/api/ads/seen"))
            {
                Content = new StringContent($$"""{"id":{{banner}},"s":"search","z":"728x90","c":"cars","st":"qld"}""", Encoding.UTF8, "text/plain"),
            })
            {
                seen.Headers.TryAddWithoutValidation("Origin", Own);
                seen.Headers.TryAddWithoutValidation("User-Agent", Browser);
                seen.Headers.TryAddWithoutValidation("Fastly-Client-IP", Network());
                Assert.Equal(HttpStatusCode.NoContent, (await visitor.SendAsync(seen)).StatusCode);
            }
            using (var click = new HttpRequestMessage(HttpMethod.Get, At($"/go/ad/{banner}?s=search&z=728x90&c=cars&st=QLD")))
            {
                click.Headers.TryAddWithoutValidation("User-Agent", Browser);
                click.Headers.TryAddWithoutValidation("Fastly-Client-IP", Network());
                using var went = await visitor.SendAsync(click);
                Assert.Equal("https://coastutes.example/utes?utm_source=tyrebiter&utm_medium=display&utm_campaign=search", went.Headers.Location?.OriginalString);
            }
            const string Counted = "select coalesce(string_agg(concat_ws('|', size, cat, state, views, clicks), ',' order by size), '') from ad_stats where banner_id = $1";
            Assert.Equal("728x90|cars|QLD|1|1", await EventuallyAsync("728x90|cars|QLD|1|1", Counted, banner));

            // theirs: the list, and one with its report, by size and page
            var list = JsonNode.Parse(await (await advertiser.GetAsync(At("/api/account/advertising"))).Content.ReadAsStringAsync())!.AsArray();
            var mine = list.Single((c) => (long)c!["id"]! == campaign)!.AsObject();
            Assert.Equal($"{Ref(campaign)}|Coast Utes {tag}|1|1|200", $"{mine["ref"]}|{mine["advertiser"]}|{mine["shown"]}|{mine["clicks"]}|{(decimal)mine["price"]!:0}");
            Assert.False(mine.ContainsKey("name") || mine.ContainsKey("note") || mine.ContainsKey("contact") || mine.ContainsKey("created_by"));
            res = await advertiser.GetAsync(At($"/api/account/advertising/{campaign}"));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Contains("no-store", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
            var report = await Json(res);
            Assert.Equal("728x90|cars|QLD", $"{report["by_size"]![0]!["key"]}|{report["by_category"]![0]!["key"]}|{report["by_state"]![0]!["key"]}");
            Assert.Equal("Utes in stock|https://coastutes.example/utes|1", $"{report["creatives"]![0]!["alt"]}|{report["creatives"]![0]!["link"]}|{report["creatives"]![0]!["views"]}");
            Assert.DoesNotContain("Utes, our name", report.ToJsonString(), StringComparison.Ordinal);
            Assert.DoesNotContain("Our note", report.ToJsonString(), StringComparison.Ordinal);
            Assert.False(report.ContainsKey("taken"));
            var sheet = await advertiser.GetAsync(At($"/api/account/advertising/{campaign}/report"));
            Assert.Equal(HttpStatusCode.OK, sheet.StatusCode);
            var csv = await sheet.Content.ReadAsStringAsync();
            Assert.Contains("Day,Booking,Banner,What it says,Size,Page's category,Page's state,Views,Clicks,Click-through rate", csv, StringComparison.Ordinal);
            Assert.Contains($"{today},{Ref(campaign)},Banner {banner},Utes in stock,Leaderboard 728 × 90,Cars,QLD,1,1,100%", csv, StringComparison.Ordinal);
            Assert.Contains($"tyrebiter-ad-{campaign:00000}-", sheet.Content.Headers.ContentDisposition?.ToString() ?? "", StringComparison.Ordinal);
            Assert.True((bool)(await Json(await advertiser.GetAsync(At("/api/me"))))["profile"]!["advertiser"]!);
            Assert.False((bool)(await Json(await other.GetAsync(At("/api/me"))))["profile"]!["advertiser"]!);

            // nobody else's, and a visitor is asked to log in
            res = await other.GetAsync(At($"/api/account/advertising/{campaign}"));
            Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
            Assert.Equal(AdminActions.Word("campaignItem"), (string?)(await Json(res))["error"]);
            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(At($"/api/account/advertising/{campaign}/report"))).StatusCode);
            Assert.Equal("[]", (await (await other.GetAsync(At("/api/account/advertising"))).Content.ReadAsStringAsync()).Trim());
            Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.GetAsync(At("/api/account/advertising"))).StatusCode);

            // staff: whose account it is; behind, then noted
            var one = await Json(await staff.GetAsync(At($"/api/admin/ads/campaigns/{campaign}")));
            Assert.Equal(advertiserId.ToString(), (string?)one["account"]!["id"]);
            Assert.Equal("Uma Utes", (string?)one["account"]!["name"]);
            Assert.Equal("728x90", (string?)one["by_size"]![0]!["key"]);
            await api.Database.RunAsync("select ad_campaign_sweep(now() + interval '4 days')");
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = campaign, @do = "noted", why = "no" });
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = campaign, @do = "noted", why = "Extended it a week, by phone" });
            Assert.Equal("behind", (string?)(await Json(res))["noted"]);
            Assert.Equal("Extended it a week, by phone", await Row("select behind_note from ad_campaigns where id = $1", campaign));
            // both in the admin log, the one refused too
            Assert.Equal("2", await Row("select count(*) from admin_audit where actor = $1 and action = 'ad-campaign' and target = $2", staffId, $"campaignId:{campaign}"));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("update ad_banners set active = false where campaign_id is not null");
        }
    }
}
