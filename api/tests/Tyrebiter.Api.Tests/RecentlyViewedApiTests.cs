using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Recently viewed (migration 122; register section 70), the way the reference site keeps them in its account pages: a logged-in member's
/// look at a listing, counted as every look is (POST /api/lots/{id}/view), is kept for them, newest first, the same on the
/// website and in both apps (GET /api/recently-viewed, as listings' cards; ?open=1 only those still for sale, for the home
/// page's Look again). The reference site's switch turns it off and forgets them all, and they can clear them (POST). Someone not
/// logged in has nothing kept.
/// </summary>
[Collection("api")]
public sealed class RecentlyViewedApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static long[] Ids(JsonObject o) => [.. o["items"]!.AsArray().Select((x) => (long)x!["id"]!)];

    private async Task<(HttpClient Client, Guid Id)> MemberAsync(string tag)
    {
        var id = Guid.NewGuid();
        var email = $"recent-{tag}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (client, id);
    }

    [Fact]
    public async Task AMembersLooksAreKeptForThemNewestFirstWithASwitch()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (amy, amyId) = await MemberAsync(tag);
        using var _amy = amy;
        using var anon = api.CreateClient();
        // three listings live now that someone else is selling
        var live = (await api.Database.RunAsync("select string_agg(id::text, ',' order by id) from (select id from lots where status = 'live' and seller_id is distinct from $1 order by id limit 3) x", amyId))!
            .ToString()!.Split(',').Select((x) => long.Parse(x, CultureInfo.InvariantCulture)).ToArray();
        Assert.Equal(3, live.Length);
        var (a, b, c) = (live[0], live[1], live[2]);

        // nobody's but a member's
        var res = await anon.GetAsync(At("/api/recently-viewed"));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Equal("Log in to see the listings you've looked at.", (string?)(await Json(res))["error"]);

        // a look, counted as every look is, kept for the member logged in; someone not logged in has nothing kept
        Assert.Equal(HttpStatusCode.NoContent, (await amy.PostAsync(At($"/api/lots/{a}/view"), null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await amy.PostAsync(At($"/api/lots/{b}/view"), null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await anon.PostAsync(At($"/api/lots/{c}/view"), null)).StatusCode);
        res = await amy.GetAsync(At("/api/recently-viewed"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("no-store", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        var mine = await Json(res);
        Assert.True((bool)mine["remember"]!);
        Assert.Equal(50, (int)mine["max"]!);
        Assert.Equal(90, (int)mine["days"]!);
        Assert.Equal([b, a], Ids(mine));
        var card = mine["items"]![0]!.AsObject();
        Assert.False(string.IsNullOrEmpty((string?)card["title"]));
        Assert.True(card.ContainsKey("cover_url"));
        Assert.True(DateTimeOffset.TryParse((string?)card["viewed_at"], CultureInfo.InvariantCulture, out _));
        Assert.Equal("0", (await api.Database.RunAsync("select count(*) from recently_viewed where lot_id = $1", c))!.ToString());

        // looked at again (counted once a day, kept every time): it comes first; only those still for sale, at most as asked
        Assert.Equal(HttpStatusCode.NoContent, (await amy.PostAsync(At($"/api/lots/{a}/view"), null)).StatusCode);
        Assert.Equal([a, b], Ids(await Json(await amy.GetAsync(At("/api/recently-viewed")))));
        Assert.Equal([a], Ids(await Json(await amy.GetAsync(At("/api/recently-viewed?open=1&limit=1")))));

        // the reference site's switch: off forgets them all and keeps nothing more
        res = await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "remember", on = false });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        mine = await Json(res);
        Assert.False((bool)mine["remember"]!);
        Assert.Empty(Ids(mine));
        await amy.PostAsync(At($"/api/lots/{c}/view"), null);
        Assert.Empty(Ids(await Json(await amy.GetAsync(At("/api/recently-viewed")))));

        // on again, and cleared
        mine = await Json(await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "remember", on = true }));
        Assert.True((bool)mine["remember"]!);
        await amy.PostAsync(At($"/api/lots/{c}/view"), null);
        Assert.Equal([c], Ids(await Json(await amy.GetAsync(At("/api/recently-viewed")))));
        res = await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "clear" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty(Ids(await Json(res)));
        Assert.Equal(HttpStatusCode.BadRequest, (await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "forget" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "remember" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "clear" })).StatusCode);
    }
}
