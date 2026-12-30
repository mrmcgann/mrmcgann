using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Saved searches that say how many listings are new (migration 153; register section 102), as the reference site's app counts them
/// since a member's last visit: GET /api/saved-searches and the watchlist's say how many went live since they last opened
/// each, and POST /api/saved-searches/{id}/seen is them opening one. The same with a search engine that isn't answering.
/// </summary>
[Collection("api")]
public sealed class SavedSearchCountsApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<(HttpClient Client, Guid Id)> MemberAsync(ApiFactory api, WebApplicationFactory<Program> on, string tag)
    {
        var id = Guid.NewGuid();
        var email = $"saved-{tag}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        var client = on.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (client, id);
    }

    /// <summary>A live listing of someone else's, on for so many minutes.</summary>
    private async Task ListAsync(string make, string title, string category, int minutesAgo, string status = "live")
    {
        await api.Database.RunAsync("alter table lots disable trigger user; alter table lots enable always trigger zz_lots_live");
        try
        {
            await api.Database.RunAsync($"""
                insert into lots (id, status, title, category, kind, make, model, vehicle_type, state, suburb, postcode, start_price, method, collect_from, published_at, ends_at)
                values (nextval('lot_number_seq'), '{status}', $1, $2, 'ute', $3, 'Ute', 'ute', 'QLD', 'Toowoomba', '4350', 9000, 'auction', 'seller', now() - {minutesAgo} * interval '1 minute', now() + interval '5 days')
                """, title, category, make);
        }
        finally
        {
            await api.Database.RunAsync("alter table lots enable trigger user; alter table lots enable always trigger zz_lots_live");
        }
    }

    private static async Task SaveAsync(HttpClient who, object query)
    {
        var res = await who.PostAsJsonAsync(At("/api/saved-searches"), new { query });
        Assert.True(res.StatusCode == HttpStatusCode.OK, await res.Content.ReadAsStringAsync());
    }

    private static async Task<Dictionary<string, int?>> CountsAsync(HttpClient who, string path = "/api/saved-searches")
    {
        var res = await who.GetAsync(At(path));
        Assert.True(res.StatusCode == HttpStatusCode.OK, await res.Content.ReadAsStringAsync());
        Assert.Contains("no-store", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        var o = await Json(res);
        return (o["items"] is JsonArray items && path == "/api/saved-searches" ? items : o["searches"]!.AsArray()).ToDictionary((x) => (string)x!["label"]!, (x) => (int?)x!["new_count"]);
    }

    private async Task LookedAsync(Guid member, int minutesAgo) =>
        await api.Database.RunAsync($"update saved_searches set seen_at = now() - {minutesAgo} * interval '1 minute', seen_before = null where user_id = $1", member);

    [Theory]
    [InlineData(false)]
    // an engine that isn't answering: nothing listens on port 9, and the database counts them
    [InlineData(true)]
    public async Task EachSavedSearchSaysHowManyListingsAreNewSinceTheyLastOpenedIt(bool deadEngine)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var make = "Zed" + tag;
        using var broken = deadEngine ? api.WithWebHostBuilder((b) => { b.UseSetting("Search:Url", "http://127.0.0.1:9"); b.UseSetting("Search:Index", "tyrebiter-nowhere"); }) : null;
        WebApplicationFactory<Program> on = broken ?? (WebApplicationFactory<Program>)api;
        var (amy, amyId) = await MemberAsync(api, on, tag);
        using var _amy = amy;
        var (bob, _) = await MemberAsync(api, on, tag + "b");
        using var _bob = bob;
        using var anon = on.CreateClient();
        try
        {
            await ListAsync(make, $"{make} Ute red", "cars", 10);
            await ListAsync(make, $"{make} Ute blue", "cars", 300);
            await ListAsync(make, $"{make} Tinny", "boats", 20);
            await ListAsync(make, $"{make} Ute sold", "cars", 5, "sold");

            // nobody's but a member's
            var res = await anon.GetAsync(At("/api/saved-searches"));
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
            Assert.Equal("Log in to see your saved searches.", (string?)(await Json(res))["error"]);
            Assert.Empty(await CountsAsync(amy));

            // saved: they count from then, the newest saved first
            await SaveAsync(amy, new { make });
            await SaveAsync(amy, new { cat = "cars", make });
            await SaveAsync(amy, new { cat = "boats", make });
            var all = await Json(await amy.GetAsync(At("/api/saved-searches")));
            var (cars, boats) = ($"{make} · Cars", $"{make} · Boats & marine");
            Assert.Equal([boats, cars, make], [.. all["items"]!.AsArray().Select((x) => (string)x!["label"]!)]);
            Assert.All(all["items"]!.AsArray(), (x) => Assert.Equal(0, (int)x!["new_count"]!));
            var first = all["items"]![0]!.AsObject();
            Assert.Equal(["created_at", "id", "label", "new_count", "query"], [.. first.Select((kv) => kv.Key).Order(StringComparer.Ordinal)]);

            // looked an hour ago: what's gone live since, by each one's own filters; the watchlist's say the same
            await LookedAsync(amyId, 60);
            var counts = await CountsAsync(amy);
            Assert.Equal((2, 1, 1), (counts[make], counts[cars], counts[boats]));
            Assert.Equal(counts, await CountsAsync(amy, "/api/watchlist"));
            await LookedAsync(amyId, 600);
            Assert.Equal(3, (await CountsAsync(amy))[make]);

            // opening one: when they looked before and how many that is; then nothing's new on it, and the rest are as they were
            var id = (string)(await Json(await amy.GetAsync(At("/api/saved-searches"))))["items"]!.AsArray().First((x) => (string)x!["label"]! == make)!["id"]!;
            res = await amy.PostAsync(At($"/api/saved-searches/{id}/seen"), null);
            Assert.True(res.StatusCode == HttpStatusCode.OK, await res.Content.ReadAsStringAsync());
            var seen = await Json(res);
            Assert.Equal((make, id, 3), ((string?)seen["label"], (string?)seen["id"], (int)seen["new_count"]!));
            var since = DateTimeOffset.Parse((string)seen["since"]!, CultureInfo.InvariantCulture);
            Assert.InRange((DateTimeOffset.UtcNow - since).TotalMinutes, 599, 602);
            counts = await CountsAsync(amy);
            Assert.Equal((0, 2), (counts[make], counts[cars]));
            // opened again straight away: the same visit, counted from the same look
            seen = await Json(await amy.PostAsync(At($"/api/saved-searches/{id}/seen"), null));
            Assert.Equal((since, 3), (DateTimeOffset.Parse((string)seen["since"]!, CultureInfo.InvariantCulture), (int)seen["new_count"]!));

            // never anyone else's, one that's gone, or someone's who isn't logged in
            res = await bob.PostAsync(At($"/api/saved-searches/{id}/seen"), null);
            Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
            Assert.Equal("We couldn't find that saved search.", (string?)(await Json(res))["error"]);
            Assert.Equal(HttpStatusCode.NotFound, (await amy.PostAsync(At($"/api/saved-searches/{Guid.NewGuid()}/seen"), null)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsync(At($"/api/saved-searches/{id}/seen"), null)).StatusCode);
            Assert.Empty(await CountsAsync(bob));

            // deleted, it's gone from the list
            Assert.Equal(HttpStatusCode.OK, (await amy.SendAsync(new HttpRequestMessage(HttpMethod.Delete, At("/api/saved-searches")) { Content = JsonContent.Create(new { id }) })).StatusCode);
            Assert.Equal(2, (await CountsAsync(amy)).Count);
        }
        finally
        {
            await api.Database.RunAsync("delete from saved_searches where user_id = $1", amyId);
            await api.Database.RunAsync("alter table lots disable trigger user; alter table lots enable always trigger zz_lots_live");
            await api.Database.RunAsync("delete from lots where make = $1", make);
            await api.Database.RunAsync("alter table lots enable trigger user; alter table lots enable always trigger zz_lots_live");
        }
    }

    [Fact]
    public async Task ACountStopsOnePastTheMostAPageShowsAndAnOddSearchIsStillCounted()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (cat, catId) = await MemberAsync(api, api, tag + "c");
        using var _cat = cat;
        await api.Database.RunAsync("alter table lots disable trigger user; alter table lots enable always trigger zz_lots_live");
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, make, model, vehicle_type, state, suburb, postcode, start_price, method, collect_from, published_at, ends_at)
            select nextval('lot_number_seq'), 'live', 'Many ' || g, 'cars', 'ute', $1, 'Ute', 'ute', 'QLD', 'Toowoomba', '4350', 9000, 'auction', 'seller', now() - interval '1 minute', now() + interval '5 days' from generate_series(1, 130) g
            """, "Many" + tag);
        await api.Database.RunAsync("alter table lots enable trigger user; alter table lots enable always trigger zz_lots_live");
        try
        {
            // one written by hand, with an order and a view (never counted), and one that isn't a set of filters at all
            await api.Database.RunAsync("insert into saved_searches (user_id, label, query, seen_at) values ($1, 'Many', jsonb_build_object('make', $2::text, 'sort', 'price', 'view', 'closed'), now() - interval '1 hour'), ($1, 'Odd', '[1, 2]'::jsonb, now() - interval '1 hour')", catId, "Many" + tag);
            var counts = await CountsAsync(cat);
            Assert.Equal(100, counts["Many"]);
            Assert.Equal(100, counts["Odd"]);
        }
        finally
        {
            await api.Database.RunAsync("delete from saved_searches where user_id = $1", catId);
            await api.Database.RunAsync("alter table lots disable trigger user; alter table lots enable always trigger zz_lots_live");
            await api.Database.RunAsync("delete from lots where make = $1", "Many" + tag);
            await api.Database.RunAsync("alter table lots enable trigger user; alter table lots enable always trigger zz_lots_live");
        }
    }
}
