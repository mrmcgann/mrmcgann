using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Tests;

/// <summary>What anyone can read: the same answers the first website's API gave, from the same database rules.</summary>
[Collection("api")]
public sealed class PublicApiTests(ApiFactory api)
{
    private async Task<JsonObject> GetAsync(string path, HttpStatusCode expect = HttpStatusCode.OK)
    {
        var res = await api.CreateClient().GetAsync(new Uri(path, UriKind.Relative));
        Assert.Equal(expect, res.StatusCode);
        return JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
    }

    [Fact]
    public async Task Health()
    {
        var res = await api.CreateClient().GetAsync(new Uri("/healthz", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    private static readonly string[] ReadKeys = ["cat", "make", "model", "max", "fuel", "state", "q"];

    [Fact]
    public async Task WhatSomeoneTypesIsReadAsTheSearchBarReadsIt()
    {
        var r = await api.CreateClient().GetAsync(new Uri("/api/lots/search/read?text=hilux%20under%2030k%20in%20qld%20diesel%20red", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Contains("s-maxage=3600", r.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var read = JsonNode.Parse(await r.Content.ReadAsStringAsync())!;
        Assert.Equal("cars|Toyota|HiLux|30000|diesel|QLD|red", string.Join('|', ReadKeys.Select((k) => (string?)read["f"]![k])));
        Assert.Equal("Toyota HiLux · Under $30,000 · Diesel · QLD · \u201Cred\u201D", string.Join(" · ", read["parts"]!.AsArray().Select((x) => (string)x!)));
        Assert.Equal("red", (string?)read["rest"]);
        // nothing typed reads as nothing; a very long query is read as its first 200 characters
        var empty = JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri("/api/lots/search/read", UriKind.Relative)))!;
        Assert.Equal("{}|0|", $"{empty["f"]!.ToJsonString()}|{empty["parts"]!.AsArray().Count}|{empty["rest"]}");
        var long_ = JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri("/api/lots/search/read?text=" + new string('x', 500), UriKind.Relative)))!;
        Assert.Equal(200, ((string)long_["rest"]!).Length);
    }

    [Fact]
    public async Task TheSearchBarSuggestsWhatTheWebsiteDoesWithTheLiveCounts()
    {
        var client = api.CreateClient();
        var r = await client.GetAsync(new Uri("/api/lots/search/suggest?text=hilu", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Contains("s-maxage=30", r.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var lines = JsonNode.Parse(await r.Content.ReadAsStringAsync())!.AsArray();
        var facets = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/lots/facets", UriKind.Relative)))!;
        // a HiLux is a car, as the reference site lists it, with the number live beside it; then a keyword search for what was typed
        var hilux = lines[0]!;
        Assert.Equal("model|Toyota HiLux|Cars|/auctions?cat=cars&make=Toyota&model=HiLux",
            $"{hilux["kind"]}|{hilux["label"]}|{hilux["sub"]}|{hilux["href"]}");
        Assert.Equal((double?)facets["models"]?["Toyota|HiLux"] ?? 0, (double)hilux["count"]!);
        Assert.Equal("keyword|Search all listings for “hilu”|/auctions?q=hilu", $"{lines[^1]!["kind"]}|{lines[^1]!["label"]}|{lines[^1]!["href"]}");
        // a listing number goes straight to it; nothing typed suggests nothing
        var number = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/lots/search/suggest?text=%2310432", UriKind.Relative)))!.AsArray();
        Assert.Equal("lot|Go to listing #10432|/lot/10432", $"{number[0]!["kind"]}|{number[0]!["label"]}|{number[0]!["href"]}");
        Assert.Empty(JsonNode.Parse(await client.GetStringAsync(new Uri("/api/lots/search/suggest", UriKind.Relative)))!.AsArray());
        // a very long line is read as its first 200 characters, never half of one
        var car = char.ConvertFromUtf32(0x1F697);
        var cut = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/lots/search/suggest?text=" + Uri.EscapeDataString(new string('x', 199) + car + "x"), UriKind.Relative)))!.AsArray();
        Assert.Equal($"Search all listings for “{new string('x', 199)}”", (string?)cut[^1]!["label"]);
    }

    [Fact]
    public async Task HomeHasEveryRowAndTheCounts()
    {
        var home = await GetAsync("/api/home");
        foreach (var key in new[] { "ending", "featured", "fresh", "promoted", "cats", "cheap", "total", "live" }) Assert.True(home.ContainsKey(key), key);
        var ending = home["ending"]!.AsArray();
        Assert.NotEmpty(ending);
        Assert.All(ending, (l) => Assert.Equal("live", (string?)l!["status"]));
        var ends = ending.Select((l) => DateTimeOffset.Parse((string)l!["ends_at"]!, System.Globalization.CultureInfo.InvariantCulture)).ToList();
        Assert.Equal(ends.Order().ToList(), ends);
        Assert.True((int)home["total"]! >= ending.Count);
        Assert.True(ending.All((l) => l!.AsObject().ContainsKey("cover_url")));
    }

    [Fact]
    public async Task PublicReadsSayHowLongTheEdgeMayKeepThem()
    {
        var res = await api.CreateClient().GetAsync(new Uri("/api/home", UriKind.Relative));
        Assert.Contains("s-maxage=15", res.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        Assert.Contains("max-age=15", string.Join(",", res.Headers.GetValues("Surrogate-Control")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task SearchKeepsToTheCategoryAndCountsIt()
    {
        // the home page's counts are kept a few seconds, and the tests before this one change listings: count them now
        api.Services.GetRequiredService<PublicCache>().Forget("home");
        var cats = (await GetAsync("/api/home"))["cats"]!.AsObject();
        var cat = cats.First((kv) => (int)kv.Value! > 0).Key;
        // every page of it (the tests before this one may have listed more than a page's worth), each full but the last
        var seen = 0;
        for (var page = 1; ; page++)
        {
            var found = await GetAsync($"/api/lots/search?cat={cat}&page={page}");
            var lots = found["lots"]!.AsArray();
            Assert.NotEmpty(lots);
            Assert.All(lots, (l) => Assert.Equal(cat, (string?)l!["category"]));
            Assert.Equal(cat, (string?)found["filters"]!["cat"]);
            seen += lots.Count;
            if (!(bool)found["hasMore"]!) break;
            Assert.Equal(PublicEndpoints.PageSize, lots.Count);
        }
        Assert.Equal((int)cats[cat]!, seen);
    }

    [Fact]
    public async Task TheAppsSettingsAreTheMarketplaces()
    {
        var res = await api.CreateClient().GetAsync(new Uri("/api/app/config", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("public, max-age=60, s-maxage=300, stale-while-revalidate=600", res.Headers.CacheControl!.ToString());
        var config = JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
        Assert.True((bool)config["marketplace"]!);
        Assert.Equal("own", (string?)config["auctionFormat"]);
        Assert.False((bool)config["liveOnly"]!);
        Assert.Equal(13, config["sell"]!["categories"]!.AsArray().Count);
        Assert.Equal(8, config["sell"]!["states"]!.AsArray().Count);
        Assert.Equal("direct", (string?)config["fees"]!["pay_mode"]);
        Assert.Equal(10, (int)config["balance"]!["minTopup"]!);
        Assert.Equal(49, (int)config["prices"]!["packages"]!["basic"]![2]!);
        // card payments and SMS checks aren't set up in the tests
        Assert.False((bool)config["stripe"]!);
        Assert.False((bool)config["sms"]!);
    }

    [Fact]
    public async Task SearchDropsFiltersThatMakeNoSense()
    {
        var found = await GetAsync("/api/lots/search?state=XX&min=abc&sort=featured&make=Toyota&drive=4wd&evil=1");
        var filters = found["filters"]!.AsObject();
        Assert.Equal(["drive", "make"], filters.Select((kv) => kv.Key).Order());
        Assert.Equal("4WD", (string?)filters["drive"]);
        // the heading and the chips come with the answer, in the website's words (the apps show them as they are)
        Assert.Equal("Toyota for sale", (string?)found["heading"]);
        Assert.Equal("""[["make","Toyota"],["drive","4WD"]]""", found["chips"]!.ToJsonString());
        Assert.Equal("""["Toyota","4WD"]""", found["parts"]!.ToJsonString());
        var cars = await GetAsync("/api/lots/search?cat=cars&q=bull+bar&max=30000&sort=ending");
        Assert.Equal("Results for “bull bar”", (string?)cars["heading"]);
        Assert.Equal("""[["max","Under $30,000"]]""", cars["chips"]!.ToJsonString());
        Assert.Equal("Closing soon", (string?)(await GetAsync("/api/lots/search?sort=ending"))["heading"]);
    }

    [Fact]
    public async Task AListingAndItsLivePrice()
    {
        var id = (long)(await GetAsync("/api/home"))["ending"]![0]!["id"]!;
        var bundle = await GetAsync($"/api/lots/{id}");
        foreach (var key in new[] { "lot", "photos", "questions", "corrections", "watchers", "similar", "seller", "history", "fees" }) Assert.True(bundle.ContainsKey(key), key);
        Assert.Equal(id, (long)bundle["lot"]!["id"]!);
        Assert.All(bundle["photos"]!.AsArray(), (p) => Assert.False(string.IsNullOrEmpty((string?)p!["url"])));
        var live = await GetAsync($"/api/lots/{id}/live");
        Assert.Equal(id, (long)live["id"]!);
        Assert.True(live.ContainsKey("server_time"));
        Assert.False(live.ContainsKey("reserve_price"));
    }

    [Fact]
    public async Task DraftsAndUnknownListingsAreNotFound()
    {
        var draft = await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method)
            values (nextval('lot_number_seq'), 'draft', 'A draft nobody should see', 'cars', 'car', 'Mazda', '3', 'QLD', 'Brisbane', '4000', 500, now() + interval '7 days', 'auction')
            returning id
            """);
        await GetAsync($"/api/lots/{draft}", HttpStatusCode.NotFound);
        await GetAsync("/api/lots/987654321", HttpStatusCode.NotFound);
        await GetAsync($"/api/lots/{draft}/live", HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task PhotosStoredByPathGetThePublicAddress()
    {
        var id = (long)(await GetAsync("/api/home"))["ending"]![0]!["id"]!;
        await api.Database.RunAsync("insert into lot_photos (lot_id, path, sort) values ($1, 'test/photo.jpg', 99)", id);
        var photos = (await GetAsync($"/api/lots/{id}?fresh=1"))["photos"]!.AsArray();
        Assert.Contains(photos, (p) => (string?)p!["url"] == "https://photos.example/storage/lot-photos/test/photo.jpg");
    }

    [Fact]
    public async Task APremiumListingsSearchCardCarriesItsNextTwoPhotos()
    {
        // the reference site gives Premium a larger search card with three photos: the cover and the next two
        var lot = (await GetAsync("/api/home"))["ending"]![0]!;
        var id = (long)lot["id"]!;
        await api.Database.RunAsync("""
            insert into lot_photos (lot_id, path, sort) values ($1, 'test/premium-1.jpg', -3), ($1, 'test/premium-2.jpg', -2), ($1, 'test/premium-3.jpg', -1)
            """, id);
        var package = (string?)await api.Database.RunAsync("select package from lots where id = $1", id);
        await api.Database.RunAsync("update lots set package = 'premium' where id = $1", id);
        try
        {
            var found = await GetAsync($"/api/lots/search?cat={lot["category"]}&sort=year_asc");
            var card = found["lots"]!.AsArray().First((l) => (long)l!["id"]! == id)!;
            var more = card["more"]!.AsArray().Select((p) => (string?)p).ToArray();
            Assert.Equal(2, more.Length);
            Assert.All(more, (u) => Assert.StartsWith("https://photos.example/storage/lot-photos/test/premium-", u, StringComparison.Ordinal));
            Assert.DoesNotContain((string?)card["cover_url"], more);
            // a Basic or Standard listing's card carries none
            Assert.All(found["lots"]!.AsArray().Where((l) => (string?)l!["package"] != "premium"), (l) => Assert.Null(l!["more"]));
        }
        finally
        {
            await api.Database.RunAsync("update lots set package = $2 where id = $1", id, package ?? "basic");
            await api.Database.RunAsync("delete from lot_photos where lot_id = $1 and path like 'test/premium-%'", id);
        }
    }

    [Fact]
    public void FiltersMatchTheSharedLists() => Assert.Contains("ending", Search.SearchFilters.Keys);

    [Fact]
    public async Task JsonIsTheDatabasesOwn()
    {
        var res = await api.CreateClient().GetAsync(new Uri("/api/home", UriKind.Relative));
        Assert.Equal("application/json", res.Content.Headers.ContentType!.MediaType);
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        Assert.Equal(JsonValueKind.Array, doc.RootElement.GetProperty("ending").ValueKind);
    }
}
