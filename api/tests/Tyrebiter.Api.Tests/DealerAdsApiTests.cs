using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Dealer Ads (migration 149; register section 98), the way the reference site sells it to its dealers: our team books a business
/// its own ads, by the thousand views on the home page or in search results, from $1,230 and at least $410 a month before
/// GST, aimed at the postcodes it chooses and at the members who looked at its listings or listings like them. The site's
/// list (/api/ads) says which campaign each banner is and that it has an audience; only a member's own browser or app is
/// told which Dealer Ads they're in (/api/ads/mine), never while they have ads based on what they look at off, and the
/// business sees its own on its Offers page and its report, never who saw it.
/// </summary>
[Collection("api")]
public sealed class DealerAdsApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] Search = ["search"];
    private static readonly string[] Toowoomba = ["4350"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static string Picture() => $"banners/{Guid.NewGuid()}.png";

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email, HttpClient Client)> PersonAsync(string who, string? postcode = null)
    {
        var email = $"boost-{who}-{Guid.NewGuid():N}"[..24] + "@example.com";
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = $2, last_name = 'Boost', state = 'QLD', postcode = $3 where id = $1", id, who, postcode);
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (id, email, client);
    }

    /// <summary>A live auction of the seller's in Broome (far from where other tests search), never published in the future.</summary>
    private async Task<long> LiveAsync(Guid seller, string make, string model) =>
        (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, start_price, method, seller_id, starts_at, ends_at, published_at)
            values ('live', concat_ws(' ', '2019', $1, $2, 'for test'), 'cars', 'ute', $1, $2, 2019, 'WA', 'Broome', '6725', 30000, 'auction', $3,
                    now() - interval '1 day', now() + interval '20 days', now() - interval '1 day')
            returning id
            """, make, model, seller))!;

    private static long[] Ids(JsonNode? list) => [.. (list?.AsArray() ?? []).Select((x) => (long)x!)];

    [Fact]
    public async Task StaffBookDealerAdsAndOnlyTheirAudienceIsToldTheyreTheirs()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var staffId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", staffId, $"boost-staff-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Ada', last_name = 'Ads' where id = $1", staffId);
        using var staff = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, $"boost-staff-{tag}@example.com", aal: "aal2"));
        try
        {
            var today = (await Row("select ((now() at time zone 'Australia/Brisbane')::date)::text"))!;
            string Day(int n) => DateOnly.ParseExact(today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

            // a business with its store on show, its live Hilux; another seller's Hilux (one like it) and Mazda (not)
            var owner = await PersonAsync("biz");
            var name = $"Boost Motors {tag}";
            var slug = "boost-" + Guid.NewGuid().ToString("N")[..10];
            var store = (long)(await api.Database.RunAsync("""
                insert into stores (owner_id, slug, name, suburb, state, status, approval, paid_until)
                values ($1, $2, $3, 'Toowoomba', 'QLD', 'active', 'approved', now() + interval '20 days') returning id
                """, owner.Id, slug, name))!;
            var make = "Boo" + tag;
            var mine = await LiveAsync(owner.Id, make, "Hilux");
            var seller = await PersonAsync("sel");
            var like = await LiveAsync(seller.Id, make.ToUpperInvariant() + " ", "HILUX");
            var other = await LiveAsync(seller.Id, "Mazda", "BT-50");

            // staff choose the business from the stores on show
            var page = await Json(await staff.GetAsync(At("/api/admin/ads")));
            Assert.Contains(page["stores"]!.AsArray(), (s) => (long)s!["id"]! == store && (string?)s["name"] == name && (string?)s["slug"] == slug);

            // booking it: in the database's own words
            var booking = new { name = "Boost summer", advertiser = "", contact = "", spot = "search", buy = "views", starts = today, ends = Day(29), views = "100,000", rate = "$13",
                categories = Array.Empty<string>(), states = Array.Empty<string>(), note = "Booked by phone", store, postcodes = "4350, 4352", remarket = true };
            var res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), booking with { views = "90,000" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Dealer Ads cost at least $1,230 before GST, and at least $410 a month before GST.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Not Dealer Ads", advertiser = "Bayside", spot = "search", buy = "views", starts = today, ends = Day(29),
                views = "100,000", rate = 13, postcodes = Toowoomba });
            Assert.Equal("Only Dealer Ads can be aimed at where people live or what they looked at.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), booking);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var id = (long)(await Json(res))["id"]!;
            Assert.Equal($"{name}|{owner.Email}|{store}|4350,4352|true", await Row("""
                select concat_ws('|', advertiser, contact, store_id, array_to_string(postcodes, ','), remarket::text) from ad_campaigns where id = $1
                """, id));
            var one = await Json(await staff.GetAsync(At($"/api/admin/ads/campaigns/{id}")));
            Assert.Equal($"{name}|{slug}|true", $"{one["store"]!["name"]}|{one["store"]!["slug"]}|{one["store"]!["live"]}");

            // its banner, to its store page
            var images = new Dictionary<string, string> { ["300x250"] = Picture(), ["728x90"] = Picture() };
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), new { kind = "paid", name = "Boost 1", advertiser = name, link = $"/stores/{slug}", alt = "Utes in Toowoomba",
                spots = Search, images, checks = Checks, campaignId = id });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var banner = (long)(await Json(res))["id"]!;

            // the site's list: which campaign, and that it has an audience (its postcodes), never the business or the price
            using var visitor = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            var ads = await Json(await visitor.GetAsync(At("/api/ads")));
            var shown = ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == banner)!;
            Assert.Equal($"{id}|true|4350,4352", $"{shown["campaign"]}|{shown["aim"]!["who"]}|{string.Join(',', shown["aim"]!["pcs"]!.AsArray().Select((x) => (string?)x))}");
            Assert.DoesNotContain(name, ads.ToJsonString(), StringComparison.Ordinal);
            Assert.DoesNotContain("remarket", ads.ToJsonString(), StringComparison.Ordinal);

            // who's in it: only their own browser or app asks, and only theirs is answered
            Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.GetAsync(At("/api/ads/mine"))).StatusCode);
            var near = await PersonAsync("near", "4350");
            var looker = await PersonAsync("look");
            var liker = await PersonAsync("like");
            var else_ = await PersonAsync("else", "6725");
            await api.Database.RunAsync("insert into recently_viewed (member, lot_id, viewed_at) values ($1, $2, now() - interval '1 day'), ($3, $4, now() - interval '2 days'), ($5, $6, now())",
                looker.Id, mine, liker.Id, like, else_.Id, other);
            var a = await Json(await near.Client.GetAsync(At("/api/ads/mine")));
            Assert.True((bool)a["on"]!);
            Assert.Contains(id, Ids(a["place"]));
            Assert.DoesNotContain(id, Ids(a["looked"]));
            a = await Json(await looker.Client.GetAsync(At("/api/ads/mine")));
            Assert.Contains(id, Ids(a["looked"]));
            a = await Json(await liker.Client.GetAsync(At("/api/ads/mine")));
            Assert.Contains(id, Ids(a["looked"]));
            a = await Json(await else_.Client.GetAsync(At("/api/ads/mine")));
            Assert.DoesNotContain(id, Ids(a["place"]).Concat(Ids(a["looked"])));
            var asked = await near.Client.GetAsync(At("/api/ads/mine"));
            Assert.Contains("no-store", asked.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);

            // "Show me ads based on what I look at": off on Recently viewed, and none are theirs; on again
            var rv = await Json(await near.Client.GetAsync(At("/api/recently-viewed")));
            Assert.True((bool)rv["ads"]!);
            rv = await Json(await near.Client.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "ads", on = false }));
            Assert.False((bool)rv["ads"]!);
            a = await Json(await near.Client.GetAsync(At("/api/ads/mine")));
            Assert.False((bool)a["on"]!);
            Assert.Empty(a["place"]!.AsArray());
            rv = await Json(await near.Client.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "ads", on = true }));
            Assert.True((bool)rv["ads"]!);
            Assert.Equal(HttpStatusCode.BadRequest, (await near.Client.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "ads" })).StatusCode);

            // the business sees its own on its Offers page, and how it's aimed in its report: never who
            var offers = await Json(await owner.Client.GetAsync(At("/api/dealer/offers")));
            var mineB = offers["promotions"]!["dealer_ads_campaigns"]!.AsArray().Single((b) => (long)b!["id"]! == id)!;
            Assert.Equal($"AD-{id:00000}|2|true|0", $"{mineB["ref"]}|{mineB["postcodes"]}|{mineB["remarket"]}|{mineB["shown"]}");
            Assert.Equal(1230, (int)offers["promotions"]!["dealer_ads"]!["least"]!);
            var report = await Json(await owner.Client.GetAsync(At($"/api/account/advertising/{id}")));
            Assert.Equal("4350,4352|true", $"{string.Join(',', report["dealer_ads"]!["postcodes"]!.AsArray().Select((x) => (string?)x))}|{report["dealer_ads"]!["remarket"]}");
            Assert.DoesNotContain(near.Email, report.ToJsonString(), StringComparison.Ordinal);

            // its store off show: its ads stop
            await api.Database.RunAsync("update stores set status = 'suspended' where id = $1", store);
            api.Services.GetRequiredService<PublicCache>().Forget("ads"); // the site's list is kept a minute
            ads = await Json(await visitor.GetAsync(At("/api/ads")));
            Assert.DoesNotContain(ads["banners"]!.AsArray(), (b) => (long)b!["id"]! == banner);
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("update ad_banners set active = false where campaign_id is not null");
        }
    }
}
