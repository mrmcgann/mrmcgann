using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Endpoints;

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

    private static readonly string?[] PickedParts = ["Within 250 km of Toowoomba, QLD 4350", "Pick-up available"];

    private static async Task<(HttpStatusCode Status, JsonNode? Body, string Cache)> Nearest(HttpClient client, object body)
    {
        using var res = await client.PostAsJsonAsync(At("/api/places/nearest"), body);
        return (res.StatusCode, JsonNode.Parse(await res.Content.ReadAsStringAsync()), res.Headers.CacheControl?.ToString() ?? "");
    }

    /// <summary>
    /// Pick-up near me (migration 125; register section 73), the reference site's in its apps: the suburb nearest the phone, its point
    /// rounded to about a kilometre and never kept, then a search near it with only listings that can be picked up.
    /// </summary>
    [Fact]
    public async Task PickUpNearMeFindsTheSuburbNearestThePhoneAndOnlyWhatCanBePickedUp()
    {
        using var anon = api.CreateClient();

        // the suburb nearest a phone in Fortitude Valley, as a search near it writes it; never cached
        var (status, body, cache) = await Nearest(anon, new { lat = -27.4576, lng = 153.0379 });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Fortitude Valley, QLD 4006", (string?)body!["label"]);
        Assert.Equal("Fortitude Valley", (string?)body["name"]);
        Assert.Equal("4006", (string?)body["postcode"]);
        Assert.Equal("QLD", (string?)body["state"]);
        Assert.Contains("no-store", cache, StringComparison.Ordinal);
        Assert.Contains("private", cache, StringComparison.Ordinal);
        // the point's rounded first (about a kilometre): a phone a few metres away finds the same suburb
        Assert.Equal("Fortitude Valley, QLD 4006", (string?)(await Nearest(anon, new { lat = -27.45601, lng = 153.04049 })).Body!["label"]);
        // numbers as text are read as JavaScript reads them
        Assert.Equal("Fortitude Valley, QLD 4006", (string?)(await Nearest(anon, new { lat = "-27.4576", lng = "153.0379" })).Body!["label"]);

        // a phone overseas: nowhere, in words
        var (far, farBody, _) = await Nearest(anon, new { lat = 14.5995, lng = 120.9842 });
        Assert.Equal(HttpStatusCode.NotFound, far);
        Assert.Equal("We couldn't find a suburb near you. Pick-up near me works in Australia, so type a suburb or postcode instead.", (string?)farBody!["error"]);
        // no point, or one there isn't
        foreach (var bad in new object[] { new { }, new { lat = "here", lng = 153 }, new { lat = -91, lng = 153 }, new { lat = -27.4, lng = 181 } })
        {
            var (s, b, _) = await Nearest(anon, bad);
            Assert.Equal(HttpStatusCode.BadRequest, s);
            Assert.Equal("We couldn't tell where you are. Try again, or type a suburb or postcode.", (string?)b!["error"]);
        }
        Assert.Equal(-27.46, PlacesEndpoints.Round(-27.4576));
        Assert.Equal(153.04, PlacesEndpoints.Round(153.0379));
        Assert.Equal(131.04, PlacesEndpoints.Round(131.0369));

        // then a search near it, only what can be picked up (one of Toowoomba's only sent, here): its chip, its words
        var sent = (string?)await api.Database.RunAsync(
            "update lots set pickup = 'none' where id = (select id from lots where status = 'live' and suburb = 'Toowoomba' and pickup <> 'none' order by id limit 1) returning id::text");
        Assert.NotNull(sent);
        // every page of it (other tests list near Brisbane too, so there can be more than one page)
        async Task<long[]> Every(string search)
        {
            var ids = new List<long>();
            for (var page = 1; page <= 20; page++)
            {
                var lots = (await Get(anon, $"{search}&page={page}"))["lots"]!.AsArray();
                ids.AddRange(lots.Select((l) => (long)l!["id"]!));
                if (lots.Count < PublicEndpoints.PageSize) break;
            }
            return [.. ids.Order()];
        }
        var all = await Every("/api/lots/search?near=Toowoomba%2C+QLD+4350&within=250&facets=0");
        var onlySent = ((string?)await api.Database.RunAsync("select coalesce(string_agg(id::text, ','), '') from lots where pickup = 'none'") ?? "")
            .Split(',', StringSplitOptions.RemoveEmptyEntries).Select((x) => long.Parse(x, CultureInfo.InvariantCulture)).ToHashSet();
        Assert.Contains(long.Parse(sent, CultureInfo.InvariantCulture), all);
        var picked = (await Get(anon, "/api/lots/search?near=Toowoomba%2C+QLD+4350&within=250&pickup=1")).AsObject();
        Assert.Equal(all.Where((id) => !onlySent.Contains(id)).ToArray(), await Every("/api/lots/search?near=Toowoomba%2C+QLD+4350&within=250&pickup=1&facets=0"));
        Assert.Equal("1", (string?)picked["filters"]!["pickup"]);
        Assert.Contains(picked["chips"]!.AsArray(), (c) => (string?)c![0] == "pickup" && (string?)c[1] == "Pick-up available");
        Assert.Equal(PickedParts, picked["parts"]!.AsArray().Select((x) => (string?)x).ToArray());
        Assert.Null((await Get(anon, "/api/lots/search?pickup=yes&facets=0"))["filters"]!["pickup"]);
        await api.Database.RunAsync("update lots set pickup = 'allowed' where id = $1::bigint", sent);
    }

    /// <summary>
    /// Districts (migration 127; register section 74), the reference site's districts inside a region: here a state's council areas,
    /// each listing's from its suburb. A search by district keeps inside its state, the counts beside Refine's districts are
    /// the state's, and a district without its state is nothing.
    /// </summary>
    [Fact]
    public async Task ADistrictIsASearchInsideItsStateWithEachDistrictsCount()
    {
        using var anon = api.CreateClient();
        var expected = (string)(await api.Database.RunAsync(
            "select coalesce(array_to_json(array(select id from lots where status = 'live' and state = 'QLD' and district = 'Toowoomba' order by id)), '[]')::text"))!;
        var counts = JsonNode.Parse((string)(await api.Database.RunAsync(
            "select coalesce(jsonb_object_agg(district, n), '{}'::jsonb)::text from (select district, count(*) n from lots where status = 'live' and state = 'QLD' and district is not null group by 1) x"))!)!.AsObject();
        Assert.True((int)(counts["Toowoomba"] ?? 0) > 0, counts.ToJsonString());

        var found = (await Get(anon, "/api/lots/search?state=qld&district=++Toowoomba+")).AsObject();
        var ids = found["lots"]!.AsArray().Select((l) => (long)l!["id"]!).Order().ToArray();
        Assert.Equal(expected, System.Text.Json.JsonSerializer.Serialize(ids));
        Assert.Equal("QLD", (string?)found["filters"]!["state"]);
        Assert.Equal("Toowoomba", (string?)found["filters"]!["district"]);
        Assert.Contains(found["chips"]!.AsArray(), (c) => (string?)c![0] == "district" && (string?)c[1] == "Toowoomba");
        Assert.Contains("Toowoomba", found["parts"]!.AsArray().Select((x) => (string?)x));
        // the counts: every Queensland district's, whichever is chosen; every state's without it
        var facets = found["facets"]!.AsObject();
        Assert.Equal(ids.Length, (int)facets["total"]!);
        Assert.Equal(counts.ToJsonString(), facets["districts"]!.ToJsonString());
        Assert.True((int)(facets["states"]!["VIC"] ?? 0) > 0, facets.ToJsonString());
        // no counts without a state, and a district without its state (or one a council's name never is) is nothing
        Assert.Equal("{}", (await Get(anon, "/api/lots/search?cat=cars"))["facets"]!["districts"]!.ToJsonString());
        var loose = (await Get(anon, "/api/lots/search?district=Toowoomba&facets=0")).AsObject();
        Assert.Null(loose["filters"]!["district"]);
        Assert.Equal((await Get(anon, "/api/lots/search?facets=0"))["lots"]!.AsArray().Count, loose["lots"]!.AsArray().Count);
        Assert.Null((await Get(anon, "/api/lots/search?state=QLD&district=%3Cb%3E&facets=0"))["filters"]!["district"]);
        // one there isn't finds nothing
        Assert.Empty((await Get(anon, "/api/lots/search?state=QLD&district=Nowhere+At+All&facets=0"))["lots"]!.AsArray());
    }
}
