using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Ad campaigns (migration 118), the way the reference site sells its display ads: staff book a spot for an advertiser by the day,
/// the week or the thousand views (a spot is never two advertisers' on one day); a banner goes in its campaign, in its
/// spot and on its dates; the site's list (/api/ads) carries how each was bought, and a views campaign's weight and aim,
/// never the advertiser, the link or the price; a paused campaign leaves the site and its clicks go home; its report
/// downloads as a spreadsheet; every step is in the admin log with the campaign as its target.
/// </summary>
[Collection("api")]
public sealed class AdCampaignApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] Boats = ["boats"];
    private static readonly string[] Queensland = ["QLD"];
    private static readonly string[] Search = ["search"];
    private static readonly string[] Watch = ["watch"];

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static string Picture() => $"banners/{Guid.NewGuid()}.png";

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    [Fact]
    public async Task StaffBookACampaignItsBannersShowAimedAtThePageAndItsReportDownloads()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var staffId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", staffId, $"ads-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Ada', last_name = 'Ads' where id = $1", staffId);
        using var staff = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, $"ads-{tag}@example.com", aal: "aal2"));
        try
        {
            var today = (await Row("select ((now() at time zone 'Australia/Brisbane')::date)::text"))!;
            string Day(int n) => DateOnly.ParseExact(today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            string Ref(long id) => $"AD-{id:00000}";

            // a member can't book one
            var memberId = Guid.NewGuid();
            await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", memberId, $"ads-member-{tag}@example.com");
            using var member = api.CreateClient();
            member.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(memberId, $"ads-member-{tag}@example.com"));
            Assert.NotEqual(HttpStatusCode.OK, (await member.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Sneaky", advertiser = "Me" })).StatusCode);

            // each part checked by the database, in its own words
            var advertiser = $"Bayside Boats {tag}";
            var views = new { name = "Boats summer", advertiser, contact = "ads@bayside.example", spot = "search", buy = "views", starts = today, ends = Day(9), views = "10,000", rate = "$25",
                categories = Boats, states = Queensland, priceMin = 20000, priceMax = 90000, note = "Booked by email" };
            var res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), views with { name = "x" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Give the campaign a name (only staff see it).", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), views with { spot = "home" });
            Assert.Equal("The home page and watchlists show every kind of listing, so a campaign there can't be aimed.", (string?)(await Json(res))["error"]);

            // bought by the thousand views, aimed; the watchlist by the day; a week over it is refused
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), views);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var viewsId = (long)(await Json(res))["id"]!;
            Assert.Equal("search|views|10000|25.00|boats|QLD|20000|90000", await Row("""
                select concat_ws('|', spot, buy, views, rate, array_to_string(categories, ','), array_to_string(states, ','), price_min, price_max) from ad_campaigns where id = $1
                """, viewsId));
            var day = new { name = "Bank, Christmas", advertiser = $"Big Bank {tag}", spot = "watch", buy = "day", starts = today, ends = Day(1), rate = 300 };
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), day);
            var dayId = (long)(await Json(res))["id"]!;
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), day with { name = "Rival", buy = "week", starts = Day(1), ends = Day(7) });
            Assert.Equal($"That spot is already booked by the day or week on some of those days ({Ref(dayId)}).", (string?)(await Json(res))["error"]);

            // the staff page lists them, and one opens on its own
            var page = await Json(await staff.GetAsync(At("/api/admin/ads")));
            var listed = page["campaigns"]!.AsArray().Single((c) => (long)c!["id"]! == viewsId)!;
            Assert.Equal($"{Ref(viewsId)}|250.00|0", $"{listed["ref"]}|{(decimal)listed["price"]!:0.00}|{listed["banners"]}");
            var one = await Json(await staff.GetAsync(At($"/api/admin/ads/campaigns/{viewsId}")));
            Assert.Equal(advertiser, (string?)one["advertiser"]);
            Assert.Empty(one["creatives"]!.AsArray());
            res = await staff.GetAsync(At("/api/admin/ads/campaigns/987654321"));
            Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
            Assert.Equal(AdminActions.Word("campaignItem"), (string?)(await Json(res))["error"]);

            // its banners: in its spot, on its dates
            var images = new Dictionary<string, string> { ["300x250"] = Picture(), ["728x90"] = Picture() };
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), new { kind = "paid", name = "Boats 1", advertiser, link = "https://bayside.example/boats", alt = "Boats on sale",
                spots = Search, images, checks = Checks, campaignId = viewsId });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var banner = (long)(await Json(res))["id"]!;
            Assert.Equal("search|t", await Row("select concat_ws('|', array_to_string(b.spots, ','), b.starts_at = ad_campaign_from(c.starts_on)) from ad_banners b join ad_campaigns c on c.id = b.campaign_id where b.id = $1", banner));
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), new { kind = "paid", name = "Bank", advertiser = $"Big Bank {tag}", link = "https://bank.example/", alt = "Christmas rates",
                spots = Watch, images = new Dictionary<string, string> { ["300x250"] = Picture(), ["728x90"] = Picture() }, checks = Checks, campaignId = dayId });
            var dayBanner = (long)(await Json(res))["id"]!;

            // what the site gets: how each was bought, a views campaign's weight and aim, never who or what it costs
            using var visitor = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            var ads = await Json(await visitor.GetAsync(At("/api/ads")));
            var shown = ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == banner)!;
            Assert.Equal("views|boats|QLD|20000|90000", $"{shown["buy"]}|{shown["aim"]!["cats"]![0]}|{shown["aim"]!["states"]![0]}|{shown["aim"]!["min"]}|{shown["aim"]!["max"]}");
            Assert.True((double)shown["weight"]! > 0);
            Assert.Equal("day", (string?)ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == dayBanner)!["buy"]);
            Assert.DoesNotContain("bayside.example", ads.ToJsonString(), StringComparison.Ordinal);
            Assert.DoesNotContain(advertiser, ads.ToJsonString(), StringComparison.Ordinal);
            Assert.DoesNotContain("\"rate\"", ads.ToJsonString(), StringComparison.Ordinal);

            // paused: off the site, and a click on it goes home; going again, it's back
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = viewsId, @do = "pause" });
            Assert.Equal("paused", (string?)(await Json(res))["status"]);
            ads = await Json(await visitor.GetAsync(At("/api/ads")));
            Assert.DoesNotContain(ads["banners"]!.AsArray(), (b) => (long)b!["id"]! == banner);
            var go = await visitor.GetAsync(At($"/go/ad/{banner}?s=search"));
            Assert.Equal(HttpStatusCode.Redirect, go.StatusCode);
            Assert.Equal("https://tyrebiter.com.au/", go.Headers.Location?.OriginalString);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = viewsId, @do = "resume" });
            Assert.Equal("booked", (string?)(await Json(res))["status"]);
            go = await visitor.GetAsync(At($"/go/ad/{banner}?s=search"));
            Assert.Equal("https://bayside.example/boats?utm_source=tyrebiter&utm_medium=display&utm_campaign=search", go.Headers.Location?.OriginalString);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = viewsId, @do = "stop" });
            Assert.Equal(AdminActions.Word("campaignDo"), (string?)(await Json(res))["error"]);

            // its report: each day, banner, size and page (migration 119), for the advertiser
            await api.Database.RunAsync("insert into ad_stats (day, banner_id, spot, views, clicks) values ((now() at time zone 'Australia/Brisbane')::date, $1, 'search', 1234, 5)", banner);
            var sheet = await staff.GetAsync(At($"/api/admin-export/ad-campaign?id={viewsId}"));
            Assert.Equal(HttpStatusCode.OK, sheet.StatusCode);
            var csv = await sheet.Content.ReadAsStringAsync();
            Assert.Contains("Day,Booking,Banner,What it says,Size,Page's category,Page's state,Views,Clicks,Click-through rate", csv, StringComparison.Ordinal);
            Assert.Contains($"{today},{Ref(viewsId)},Banner {banner},Boats on sale,Not recorded,Not about one category,Not about one state,1234,5,0.41%", csv, StringComparison.Ordinal);
            Assert.Contains($"tyrebiter-ad-{viewsId:00000}-", sheet.Content.Headers.ContentDisposition?.ToString() ?? "", StringComparison.Ordinal);
            Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(At("/api/admin-export/ad-campaign?id=987654321"))).StatusCode);

            // cancelled, saying why: its banners come down
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = dayId, @do = "cancel", why = "no" });
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign"), new { campaignId = dayId, @do = "cancel", why = "The advertiser pulled out" });
            Assert.Equal("cancelled", (string?)(await Json(res))["status"]);
            Assert.Equal("false", await Row("select active::text from ad_banners where id = $1", dayBanner));

            // the admin log has each step, the campaign its target
            Assert.Equal("3", await Row("select count(*) from admin_audit where actor = $1 and action = 'ad-campaign' and target = $2", staffId, $"campaignId:{viewsId}"));
            Assert.Equal("1", await Row("select count(*) from admin_audit where actor = $1 and action = 'export ad campaign' and target = $2", staffId, $"campaignId:{viewsId}"));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("update ad_banners set active = false where campaign_id is not null");
        }
    }
}
