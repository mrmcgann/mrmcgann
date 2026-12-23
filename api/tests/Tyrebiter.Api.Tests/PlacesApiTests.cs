using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Searching near a place (migration 123; register section 71), the way Australian sites search: the suburbs and postcodes
/// to pick from as someone types (GET /api/places), a search within a distance of one (near, within), nearest first
/// (sort=near), how far each listing is on its card (distance), and a saved search that keeps its place.
/// </summary>
[Collection("api")]
public sealed class PlacesApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(At(path)))!;

    [Fact]
    public async Task SuburbsAndPostcodesToPickAndListingsNearOneNearestFirstWithHowFarEachIs()
    {
        using var anon = api.CreateClient();

        // the places to pick as someone types: a suburb as a search near it writes it; a postcode in full first, as itself
        using (var res = await anon.GetAsync(At("/api/places?q=toow")))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Contains("s-maxage=86400", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
            var places = JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsArray();
            Assert.Contains(places, (p) => (string?)p!["label"] == "Toowoomba, QLD 4350" && (string?)p["name"] == "Toowoomba" && (string?)p["postcode"] == "4350");
        }
        var postcode = (await Get(anon, "/api/places?q=4350&n=3")).AsArray();
        Assert.Equal(3, postcode.Count);
        Assert.Null(postcode[0]!["name"]);
        Assert.Equal("4350", (string?)postcode[0]!["label"]);
        Assert.Empty((await Get(anon, "/api/places?q=a")).AsArray());
        Assert.Empty((await Get(anon, "/api/places?q=" + new string('z', 500))).AsArray());
        Assert.Equal(20, (await Get(anon, "/api/places?q=valley&n=99")).AsArray().Count);

        // listings within 250 km of Toowoomba, nearest first, each with how far it is
        var near = (await Get(anon, "/api/lots/search?near=Toowoomba%2C+qld+4350&within=250&sort=near")).AsObject();
        var lots = near["lots"]!.AsArray();
        Assert.NotEmpty(lots);
        Assert.Equal("Toowoomba", (string?)lots[0]!["suburb"]);
        Assert.Equal(0, (int)lots[0]!["distance"]!);
        var km = lots.Select((l) => (int)l!["distance"]!).ToArray();
        Assert.Equal([.. km.Order()], km);
        Assert.All(km, (k) => Assert.InRange(k, 0, 250));
        Assert.Equal("Toowoomba, QLD 4350", (string?)near["filters"]!["near"]);
        Assert.Contains(near["chips"]!.AsArray(), (c) => (string?)c![0] == "near" && (string?)c[1] == "Within 250 km of Toowoomba, QLD 4350");
        Assert.DoesNotContain(near["chips"]!.AsArray(), (c) => (string?)c![0] == "within");
        Assert.Contains("Within 250 km of Toowoomba, QLD 4350", near["parts"]!.AsArray().Select((x) => (string?)x));
        // the counts: what's near, and each state's without the distance (choosing a state leaves the place)
        var facets = near["facets"]!.AsObject();
        Assert.True((int)facets["total"]! >= lots.Count, facets.ToJsonString());
        Assert.True((int)(facets["states"]!["VIC"] ?? 0) > 0, facets.ToJsonString());

        // only listings with a point that's within the distance: none further, none in Victoria
        var all = (await Get(anon, "/api/lots/search?facets=0")).AsObject();
        Assert.All(all["lots"]!.AsArray(), (l) => Assert.Null(l!["distance"]));
        Assert.DoesNotContain(lots, (l) => (string?)l!["state"] == "VIC");
        var tight = (await Get(anon, "/api/lots/search?near=Toowoomba%2C+QLD+4350&within=10&facets=0"))["lots"]!.AsArray();
        Assert.All(tight, (l) => Assert.InRange((int)l!["distance"]!, 0, 10));
        // a postcode alone is its suburbs' middle; a place there isn't finds nothing; one written another way is left out
        Assert.NotEmpty((await Get(anon, "/api/lots/search?near=4350&within=10&facets=0"))["lots"]!.AsArray());
        Assert.Empty((await Get(anon, "/api/lots/search?near=9999&facets=0"))["lots"]!.AsArray());
        var loose = (await Get(anon, "/api/lots/search?near=Toowoomba&within=10&facets=0")).AsObject();
        Assert.Null(loose["filters"]!["near"]);
        Assert.Null(loose["filters"]!["within"]);
        Assert.Equal(all["lots"]!.AsArray().Count, loose["lots"]!.AsArray().Count);

        // a saved search keeps its place and is named by it; its alerts keep to the distance (the database's test)
        var id = Guid.NewGuid();
        var email = $"near-{id:N}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        using var member = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        member.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        using (var saved = await member.PostAsJsonAsync(At("/api/saved-searches"), new { query = new { cat = "cars", near = "Toowoomba, QLD 4350", within = "25", sort = "near" } }))
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.Equal("""{"label": "Cars · Within 25 km of Toowoomba, QLD 4350", "query": {"cat": "cars", "near": "Toowoomba, QLD 4350", "within": "25"}}""",
            (string?)await api.Database.RunAsync("select jsonb_build_object('label', label, 'query', query)::text from saved_searches where user_id = $1", id));
    }
}
