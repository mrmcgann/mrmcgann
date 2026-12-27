using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Ads in the apps (migration 121; register section 69). The iPhone and Android apps show the website's ad spots, as
/// the reference site's apps run its ads: /api/ads gives each banner's pictures by their addresses, the apps' own HTTP clients count
/// a view as the website's pages do (POST /api/ads/seen, saying they're the app), and a tap is counted as /go/ad counts a
/// click, answering where it goes (POST /api/ads/click): our own page on the site's address, or the advertiser's page
/// tagged with the spot. Anyone can report an ad, logged in or not (Apple's App Review Guideline 2.5.18: POST
/// /api/ads/report), and our team sees the reports in the queue and says it looks fine or takes it down.
/// </summary>
[Collection("api")]
public sealed class AdsInAppsApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] HomeAndSearch = ["home", "search"];
    private static readonly string[] Listings = ["lot"];
    private const string IPhone = "Tyrebiter/2 CFNetwork/1568.100.1 Darwin/24.0.0";
    private const string Android = "okhttp/5.1.0";
    private const string Browser = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private static string Image(string tag, int n) => $"banners/{tag}-1111-4222-8333-44445555{n:0000}.png";

    /// <summary>A POST as one of the apps' HTTP clients would send it (no Origin), or as the user agent given.</summary>
    private static HttpRequestMessage Post(string path, string body, string agent, string ip)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, At(path)) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.TryAddWithoutValidation("User-Agent", agent);
        req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
        return req;
    }

    private async Task<(HttpClient Staff, Guid Id)> StaffAsync(string tag)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"apps-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Ada', last_name = 'Apps' where id = $1", id);
        var staff = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, $"apps-{tag}@example.com", aal: "aal2"));
        return (staff, id);
    }

    private static async Task<long> BannerAsync(HttpClient staff, object banner)
    {
        var res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), banner);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (long)(await Json(res))["id"]!;
    }

    [Fact]
    public async Task TheAppsShowAdsCountTheirViewsAndTapsAndOpenWhereTheyGo()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (staff, _) = await StaffAsync(tag);
        using var _staff = staff;
        long ours = 0, paid = 0;
        try
        {
            // one of ours to our own page, and a business's to its own
            ours = await BannerAsync(staff, new
            {
                kind = "ours", name = $"Sell banner {tag}", link = "/sell", alt = "List your car with us", spots = HomeAndSearch, checks = Checks,
                images = new Dictionary<string, string> { ["300x250"] = Image(tag, 1), ["728x90"] = Image(tag, 2), ["970x250"] = Image(tag, 3) },
            });
            paid = await BannerAsync(staff, new
            {
                kind = "paid", name = $"Utes {tag}", advertiser = "Coast Utes", link = "https://coastutes.example/utes", alt = "Utes in stock now", spots = Listings, checks = Checks,
                images = new Dictionary<string, string> { ["300x250"] = Image(tag, 4), ["728x90"] = Image(tag, 5) },
            });

            // the list the apps pick from: each picture by its address too, and still never the link
            using var app = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            app.DefaultRequestHeaders.UserAgent.ParseAdd(IPhone);
            var ads = await Json(await app.GetAsync(At("/api/ads")));
            var shown = ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == ours)!;
            Assert.Equal(Image(tag, 1), (string?)shown["images"]!["300x250"]);
            Assert.Equal($"https://photos.example/storage/ad-banners/{Image(tag, 1)}", (string?)shown["urls"]!["300x250"]);
            Assert.Equal(3, shown["urls"]!.AsObject().Count);
            Assert.DoesNotContain("coastutes.example", ads.ToJsonString(), StringComparison.Ordinal);

            // a view from an app's own client, saying it's the app: counted by its size and what the page is about
            var ip = $"198.51.{Random.Shared.Next(100, 250)}.{Random.Shared.Next(1, 250)}";
            var seen = $$"""{"id":{{ours}},"s":"search","z":"300x250","c":"cars","st":"QLD","app":"ios"}""";
            Assert.Equal(HttpStatusCode.NoContent, (await app.SendAsync(Post("/api/ads/seen", seen, IPhone, ip))).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await app.SendAsync(Post("/api/ads/seen", seen.Replace("ios", "android", StringComparison.Ordinal), Android, ip))).StatusCode);
            // not the app: from another site, or a browser saying it's the app
            Assert.Equal(HttpStatusCode.Forbidden, (await app.SendAsync(Post("/api/ads/seen", seen.Replace(",\"app\":\"ios\"", "", StringComparison.Ordinal), IPhone, ip))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await app.SendAsync(Post("/api/ads/seen", seen, Browser, ip))).StatusCode);

            // a tap: counted, and where it goes (our own page on the site's address; a business's page tagged)
            var tap = $$"""{"id":{{ours}},"s":"search","z":"300x250","c":"cars","st":"QLD","app":"ios"}""";
            var res = await app.SendAsync(Post("/api/ads/click", tap, IPhone, ip));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("https://tyrebiter.com.au/sell", (string?)(await Json(res))["go"]);
            res = await app.SendAsync(Post("/api/ads/click", $$"""{"id":{{paid}},"s":"lot","z":"300x250","c":"cars","app":"android"}""", Android, ip));
            Assert.Equal("https://coastutes.example/utes?utm_source=tyrebiter&utm_medium=display&utm_campaign=lot", (string?)(await Json(res))["go"]);
            Assert.Equal(HttpStatusCode.Forbidden, (await app.SendAsync(Post("/api/ads/click", tap.Replace(",\"app\":\"ios\"", "", StringComparison.Ordinal), IPhone, ip))).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await app.SendAsync(Post("/api/ads/click", """{"id":"x","s":"search","app":"ios"}""", IPhone, ip))).StatusCode);

            string? counted = null;
            for (var i = 0; i < 50 && counted != "300x250|cars|QLD|2|1"; i++)
            {
                counted = await Row("select concat_ws('|', size, cat, state, views, clicks) from ad_stats where banner_id = $1 and spot = 'search'", ours);
                if (counted != "300x250|cars|QLD|2|1") await Task.Delay(100);
            }
            Assert.Equal("300x250|cars|QLD|2|1", counted);

            // an ad that's stopped: nowhere to go
            Assert.Equal(HttpStatusCode.OK, (await staff.PostAsJsonAsync(At("/api/admin/ad-stop"), new { bannerId = paid })).StatusCode);
            res = await app.SendAsync(Post("/api/ads/click", $$"""{"id":{{paid}},"s":"lot","app":"android"}""", Android, ip));
            Assert.True((await Json(res))["go"] is null);
        }
        finally
        {
            await api.Database.RunAsync("update ad_banners set active = false where id = any($1)", new[] { ours, paid });
        }
    }

    [Fact]
    public async Task AnyoneReportsAnAdAndOurTeamDealsWithItFromTheQueue()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (staff, staffId) = await StaffAsync(tag);
        using var _staff = staff;
        long ad = 0;
        try
        {
            ad = await BannerAsync(staff, new
            {
                kind = "ours", name = $"Report me {tag}", link = "/sell", alt = "List your car with us", spots = HomeAndSearch, checks = Checks,
                images = new Dictionary<string, string> { ["300x250"] = Image(tag, 1), ["728x90"] = Image(tag, 2), ["970x250"] = Image(tag, 3) },
            });
            using var app = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            var ip = $"203.0.{Random.Shared.Next(100, 250)}.{Random.Shared.Next(1, 250)}";

            // what's wrong with it: one of the reasons, a note of 500 at most
            var res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","app":"ios"}""", IPhone, ip));
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Choose what's wrong with it.", (string?)(await Json(res))["error"]);
            res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","reason":"scam","app":"ios"}""", IPhone, ip));
            Assert.Equal("Choose what's wrong with it.", (string?)(await Json(res))["error"]);
            res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","reason":"age","note":"{{new string('x', 501)}}","app":"ios"}""", IPhone, ip));
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Keep it to 500 characters.", (string?)(await Json(res))["error"]);
            res = await app.SendAsync(Post("/api/ads/report", """{"id":999999999,"s":"search","reason":"age","app":"ios"}""", IPhone, ip));
            Assert.Equal("That ad isn't on Tyrebiter any more.", (string?)(await Json(res))["error"]);

            // from anyone in the Android app, and from a member logged in to the iPhone app
            res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"home","reason":"misleading","note":"Says it's free","app":"android"}""", Android, ip));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.True((bool)(await Json(res))["ok"]!);
            var member = Guid.NewGuid();
            await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", member, $"reporter-{tag}@example.com");
            await api.Database.RunAsync("update profiles set first_name = 'Rae', last_name = 'Porter' where id = $1", member);
            using (var req = Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","reason":"age","app":"ios"}""", IPhone, ip))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(member, $"reporter-{tag}@example.com"));
                Assert.Equal(HttpStatusCode.OK, (await app.SendAsync(req)).StatusCode);
            }
            Assert.Equal($"home|misleading|Says it's free||android;search|age||{member}|ios", await Row("""
                select string_agg(concat_ws('|', spot, reason, coalesce(note, ''), coalesce(member::text, ''), via), ';' order by id) from ad_complaints where banner_id = $1
                """, ad));

            // ten an hour from one network
            for (var i = 0; i < 10; i++) await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","reason":"other","app":"ios"}""", IPhone, ip));
            res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"search","reason":"other","app":"ios"}""", IPhone, ip));
            Assert.Equal((HttpStatusCode)429, res.StatusCode);
            Assert.Equal("You've sent a few reports already. Try again in an hour.", (string?)(await Json(res))["error"]);

            // our team: the queue, the reports and what they decided
            var queue = await Json(await staff.GetAsync(At("/api/admin/queue?kind=adcomplaint")));
            Assert.Contains(queue["items"]!.AsArray(), (x) => (string?)x!["kind"] == "adcomplaint" && (string?)x["id"] == ad.ToString(System.Globalization.CultureInfo.InvariantCulture));
            var look = await Json(await staff.GetAsync(At($"/api/admin/ads/complaints/{ad}")));
            Assert.Equal($"Report me {tag}", (string?)look["banner"]!["name"]);
            Assert.True(look["open"]!.AsArray().Count >= 2);
            Assert.Equal("Rae Porter", (string?)look["open"]![1]!["member"]!["name"]);
            Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(At("/api/admin/ads/complaints/999999999"))).StatusCode);

            res = await staff.PostAsJsonAsync(At("/api/admin/ad-complaint"), new { bannerId = ad, @do = "maybe", note = "Checked it" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Say whether it looks fine or comes down.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-complaint"), new { bannerId = ad, @do = "fine", note = "ok" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-complaint"), new { bannerId = ad, @do = "fine", note = "Checked it: it really is free to list" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("Done: the reports are closed, and the ad keeps running.", (string?)(await Json(res))["note"]);
            Assert.Equal("0|t", await Row("select concat_ws('|', (select count(*) from ad_complaints where banner_id = $1 and status = 'open'), (select active from ad_banners where id = $1))", ad));
            Assert.Equal("ad-complaint|ok", await Row($"select concat_ws('|', action, outcome) from admin_audit where actor = $1 and target = 'bannerId:{ad}' order by id desc limit 1", staffId));

            // reported again, and taken down: off the site's list at once
            res = await app.SendAsync(Post("/api/ads/report", $$"""{"id":{{ad}},"s":"home","reason":"offensive","app":"android"}""", Android, $"192.0.2.{Random.Shared.Next(1, 250)}"));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-complaint"), new { bannerId = ad, @do = "stop", note = "The picture isn't suitable" });
            Assert.Equal("Done: the ad is down, and the reports are closed.", (string?)(await Json(res))["note"]);
            Assert.Equal("False", await Row("select active from ad_banners where id = $1", ad));
            var ads = await Json(await app.GetAsync(At("/api/ads")));
            Assert.DoesNotContain(ads["banners"]!.AsArray(), (b) => (long)b!["id"]! == ad);
        }
        finally
        {
            await api.Database.RunAsync("update ad_banners set active = false where id = $1", ad);
        }
    }
}
