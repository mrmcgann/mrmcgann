using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Listings you might like (migration 134; register section 83), the way the reference site's home page has "Recommended for You"
/// and compares a car with similar cars by make, model, age, body type and price: a listing's page carries the live
/// listings most like it (the same make and model first, never its seller's own), and a logged-in member gets listings
/// like the ones they looked at, watched and bid on, and their saved searches asked for (GET /api/suggestions), never one
/// they've looked at, watch or are selling, with a switch on Recently viewed that turns them off.
/// </summary>
[Collection("api")]
public sealed class SuggestionsApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static long[] Ids(JsonNode? list) => [.. list!.AsArray().Select((x) => (long)x!["id"]!)];

    private async Task<Guid> PersonAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        return id;
    }

    private HttpClient Signed(Guid id, string email)
    {
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return client;
    }

    /// <summary>A live listing of a seller's, with what likeness is worked out on.</summary>
    private async Task<long> LiveAsync(Guid seller, string category, string kind, string make, string model, int year, int price, string state) =>
        (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, start_price, method, seller_id, starts_at, ends_at)
            values ('live', concat_ws(' ', $5::int::text, $3, $4, 'for test'), $1, $2, $3, $4, $5, $7, 'Rocklea', '4106', $6, 'auction', $8,
                    now() - interval '1 hour', now() + interval '6 days')
            returning id
            """, category, kind, make, model, year, price, state, seller))!;

    [Fact]
    public async Task AListingsSimilarListingsAreItsMakeAndModelFirstAndAMembersAreLikeWhatTheyLookedAt()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var make = "Zed" + tag;
        var (s1, s2, s3) = (await PersonAsync($"s1-{tag}@example.com"), await PersonAsync($"s2-{tag}@example.com"), await PersonAsync($"s3-{tag}@example.com"));
        var target = await LiveAsync(s1, "cars", "ute", make, "Prowl", 2020, 30000, "QLD");
        var sameModel = await LiveAsync(s2, "cars", "ute", make, "Prowl", 2021, 32000, "QLD");
        var farModel = await LiveAsync(s3, "cars", "ute", make, "Prowl", 2015, 9000, "WA");
        var sameMake = await LiveAsync(s2, "cars", "ute", make, "Sprint", 2020, 30000, "QLD");
        var ownOther = await LiveAsync(s1, "cars", "ute", make, "Prowl", 2020, 30000, "QLD");
        var sameKind = await LiveAsync(s3, "cars", "ute", "Other" + tag, "Thing", 2020, 30000, "QLD");

        // the listing's page: the most alike first (the same make and model near its price, the same make, then the same
        // make and model further off, then the same kind), never the seller's own or itself
        using var anon = api.CreateClient();
        var lot = await Json(await anon.GetAsync(At($"/api/lots/{target}")));
        var similar = Ids(lot["similar"]);
        Assert.Equal([sameModel, sameMake, farModel, sameKind], similar.Take(4));
        Assert.DoesNotContain(ownOther, similar);
        Assert.DoesNotContain(target, similar);
        Assert.True(similar.Length <= 8);
        Assert.True(lot["similar"]![0]!.AsObject().ContainsKey("cover_url"));

        // a member's suggestions: only theirs, never cached
        var email = $"m-{tag}@example.com";
        var member = await PersonAsync(email);
        using var amy = Signed(member, email);
        var res = await anon.GetAsync(At("/api/suggestions"));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Equal("Log in to see listings you might like.", (string?)(await Json(res))["error"]);
        res = await amy.GetAsync(At("/api/suggestions"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("no-store", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        var mine = await Json(res);
        Assert.True((bool)mine["on"]!);

        // they look at the listing: the listings like it (another seller's own included: only theirs are left out), never
        // the one they looked at
        Assert.Equal(HttpStatusCode.NoContent, (await amy.PostAsync(At($"/api/lots/{target}/view"), null)).StatusCode);
        var items = Ids((await Json(await amy.GetAsync(At("/api/suggestions?limit=24"))))["items"]);
        Assert.Equal([ownOther, sameModel, sameMake, farModel], items.Take(4));
        Assert.DoesNotContain(target, items);
        Assert.True(Ids((await Json(await amy.GetAsync(At("/api/suggestions?limit=2"))))["items"]).Length <= 2);

        // one they watch, or are selling, isn't suggested; a saved search's category is
        Assert.Equal(HttpStatusCode.OK, (await amy.PostAsJsonAsync(At("/api/watch"), new { lotId = sameModel, on = true })).StatusCode);
        var mineOwn = await LiveAsync(member, "cars", "ute", make, "Prowl", 2020, 30500, "QLD");
        await api.Database.RunAsync("insert into saved_searches (user_id, label, query) values ($1, 'Caravans', '{\"cat\":\"caravans\"}')", member);
        items = Ids((await Json(await amy.GetAsync(At("/api/suggestions?limit=24"))))["items"]);
        Assert.DoesNotContain(sameModel, items);
        Assert.DoesNotContain(mineOwn, items);
        var caravans = (await api.Database.RunAsync("select count(*) from lots where status = 'live' and category = 'caravans' and seller_id is distinct from $1", member))!;
        if (Convert.ToInt64(caravans, CultureInfo.InvariantCulture) > 0)
            Assert.Contains("caravans", (await Json(await amy.GetAsync(At("/api/suggestions?limit=24"))))["items"]!.AsArray().Select((x) => (string?)x!["category"]));

        // the switch, on Recently viewed: off, none are worked out; on again, they're back
        var recent = await Json(await amy.GetAsync(At("/api/recently-viewed")));
        Assert.True((bool)recent["suggest"]!);
        res = await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest", on = false });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        recent = await Json(res);
        Assert.False((bool)recent["suggest"]!);
        Assert.True((bool)recent["remember"]!);
        Assert.Equal([target], Ids(recent["items"]));
        mine = await Json(await amy.GetAsync(At("/api/suggestions")));
        Assert.False((bool)mine["on"]!);
        Assert.Empty(mine["items"]!.AsArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest" })).StatusCode);
        Assert.True((bool)(await Json(await amy.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest", on = true })))["suggest"]!);
        Assert.NotEmpty((await Json(await amy.GetAsync(At("/api/suggestions"))))["items"]!.AsArray());
    }
}
