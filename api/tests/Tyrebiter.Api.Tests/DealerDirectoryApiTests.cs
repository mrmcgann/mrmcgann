using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The dealer directory (migration 110), the reference site's Dealer Directory: every store on show, A to Z, by state, suburb
/// and kind of dealer, with its address, phone, logo and how many listings it has live. A business gives its street
/// address and postcode on Your store, checked in the database's words (a form that doesn't send them keeps them). Not
/// found for a state, suburb or kind there isn't, or a page past the last; the whole of it in one for its categories
/// page; a search is never kept here.
/// </summary>
[Collection("api")]
public sealed class DealerDirectoryApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Dealer', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A store on show in the suburb, and its id.</summary>
    private async Task<long> StoreAsync(Guid owner, string slug, string name, string suburb, bool onShow = true) =>
        (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, approval, status, paid_until)
            values ($1, $2, $3, $4, 'TAS', 'approved', 'active', now() + ($5 || ' days')::interval) returning id
            """, owner, slug, name, suburb, onShow ? "30" : "-1"))!;

    /// <summary>A live asking-price listing of the seller's in the category.</summary>
    private async Task LiveAsync(Guid seller, string category, string kind)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, state, suburb, start_price, asking_price, method, seller_id, fees, published_at, starts_at, ends_at, collect_from)
            values ({{id}}, 'live', 'A listing', '{{category}}', '{{kind}}', 'TAS', 'Launceston', 9000, 9000, 'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb,
              now() - interval '2 days', now() - interval '2 days', now() + interval '30 days', 'seller');
            set session_replication_role = origin;
            """);
    }

    /// <summary>The suburb's dealers, A to Z.</summary>
    private static readonly string[] TownDealers = ["Abe Utes", "Bea Boats", "Dirk Motors"];

    [Fact]
    public async Task EveryStoreOnShowIsInTheDirectoryByStateSuburbAndKind()
    {
        var anon = api.CreateClient();
        // a suburb of the test's own, in letters, so its page is its stores alone
        var tag = string.Concat(Guid.NewGuid().ToString("N")[..8].Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));
        var town = $"Zed{tag}";
        var slug = town.ToLowerInvariant();

        // a business gives its address on Your store: checked in the database's words, then saved tidied
        var ownerId = await MemberAsync($"dir-{tag}@example.com", "Dirk");
        var owner = Signed(api.CreateClient(), ownerId, $"dir-{tag}@example.com");
        var store = new { slug = $"dirk-{tag}", name = "Dirk Motors", suburb = town, state = "TAS", phone = "(03) 6123 4567" };
        foreach (var (body, words) in new (object, string)[]
        {
            (new { store.slug, store.name, street = "12 Example Street" }, "Add the suburb and state with the street address."),
            (new { store.slug, store.name, store.suburb, store.state, postcode = "2000" }, "That postcode isn't in Tasmania."),
            (new { store.slug, store.name, suburb = "Unit 5 Launceston", store.state }, "Check the suburb: letters, spaces, apostrophes and dashes only."),
            (new { store.slug, store.name, store.suburb, store.state, street = "Call 0412 345 678" }, "Put your phone number and website in their own boxes, not the street address."),
        })
        {
            var refused = await owner.PostAsJsonAsync(At("/api/stores"), body);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Equal(words, (string?)(await Json(refused))["error"]);
        }
        var saved = await owner.PostAsJsonAsync(At("/api/stores"), new { store.slug, store.name, store.suburb, store.state, store.phone, street = " 12  Example Street ", postcode = " 7250 " });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        await api.Database.RunAsync("update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days', logo_path = owner_id || '/logo.png' where owner_id = $1", ownerId);
        // two more businesses there (one with a boat for sale), and one that isn't on show
        var boatsId = await MemberAsync($"dir-boats-{tag}@example.com", "Bea");
        await StoreAsync(boatsId, $"bea-boats-{tag}", "Bea Boats", town);
        await LiveAsync(boatsId, "boats", "motorboat");
        var utesId = await MemberAsync($"dir-utes-{tag}@example.com", "Abe");
        await StoreAsync(utesId, $"abe-utes-{tag}", "Abe Utes", town.ToUpperInvariant());
        var quietId = await MemberAsync($"dir-quiet-{tag}@example.com", "Quinn");
        await StoreAsync(quietId, $"quiet-{tag}", "Quiet Cars", town, onShow: false);
        await LiveAsync(ownerId, "cars", "ute");
        await LiveAsync(ownerId, "cars", "ute");

        // the suburb's page: its dealers A to Z, each with its address, phone, logo and listings live
        var res = await anon.GetAsync(At($"/api/dealers?state=tas&town={town.ToUpperInvariant()}"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("public", res.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var page = await Json(res);
        Assert.Equal(3, (int)page["total"]!);
        Assert.Equal(TownDealers, page["dealers"]!.AsArray().Select((d) => (string)d!["name"]!));
        Assert.Equal(town, (string)page["town"]!["name"]!);
        var dirk = page["dealers"]!.AsArray().Single((d) => (string?)d!["slug"] == store.slug)!;
        Assert.Equal("12 Example Street", (string?)dirk["street"]);
        Assert.Equal("7250", (string?)dirk["postcode"]);
        Assert.Equal(town, (string?)dirk["suburb"]);
        Assert.Equal("(03) 6123 4567", (string?)dirk["phone"]);
        Assert.Equal(2, (int)dirk["listings"]!);
        Assert.Equal($"https://photos.example/storage/store-images/{ownerId}/logo.png", (string?)dirk["logo_url"]);
        Assert.Null(dirk["abn"]);
        Assert.Null(dirk["owner_id"]);
        Assert.Contains(page["towns"]!.AsArray(), (t) => (string?)t!["slug"] == slug && (int)t["dealers"]! == 3);

        // a kind in a state, and a search by where it is (never kept here)
        var boats = await Json(await anon.GetAsync(At("/api/dealers?state=TAS&type=boats")));
        Assert.Contains(boats["dealers"]!.AsArray(), (d) => (string?)d!["slug"] == $"bea-boats-{tag}");
        Assert.DoesNotContain(boats["dealers"]!.AsArray(), (d) => (string?)d!["slug"] == store.slug);
        var found = await Json(await anon.GetAsync(At($"/api/dealers?q={Uri.EscapeDataString($"  {town}  ")}")));
        Assert.Equal(3, (int)found["total"]!);
        found = await Json(await anon.GetAsync(At($"/api/dealers?q={Uri.EscapeDataString("12 example street")}&state=TAS")));
        Assert.Contains(found["dealers"]!.AsArray(), (d) => (string?)d!["slug"] == store.slug);

        // a state, suburb or kind there isn't, a suburb without its state, or a page past the last
        foreach (var path in new[] { "/api/dealers?state=XX", "/api/dealers?state=Queensland", $"/api/dealers?town={slug}", "/api/dealers?type=planes",
            $"/api/dealers?state=TAS&town=nowhere-{tag}", $"/api/dealers?state=NT&town={slug}", "/api/dealers?state=TAS&page=999", "/api/dealers?page=0", "/api/dealers?page=two" })
        {
            var missing = await anon.GetAsync(At(path));
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        }

        // the whole of it in one, for its categories page: the suburb, with how many
        api.Services.GetRequiredService<PublicCache>().Forget("dealers-index");
        var index = await Json(await anon.GetAsync(At("/api/dealers/index")));
        Assert.Contains(index["towns"]!.AsArray(), (t) => (string?)t!["slug"] == slug && (string?)t["state"] == "TAS" && (int)t["dealers"]! == 3);
        Assert.Contains(index["state_types"]!.AsArray(), (t) => (string?)t!["state"] == "TAS" && (string?)t["type"] == "boats");

        // its store's page has the address; a form that doesn't send it (the first website's) keeps it
        api.Services.GetRequiredService<PublicCache>().Forget($"store:{store.slug}");
        var shown = (await Json(await anon.GetAsync(At($"/api/stores/{store.slug}"))))["store"]!;
        Assert.Equal("12 Example Street", (string?)shown["street"]);
        Assert.Equal("7250", (string?)shown["postcode"]);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsJsonAsync(At("/api/stores"), new { store.slug, store.name, store.suburb, store.state, store.phone, tagline = "Utes" })).StatusCode);
        Assert.Equal("12 Example Street", await api.Database.RunAsync("select street from stores where owner_id = $1", ownerId));
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsJsonAsync(At("/api/stores"), new { store.slug, store.name, store.suburb, store.state, store.phone, street = (string?)null, postcode = "" })).StatusCode);
        Assert.Equal(DBNull.Value, await api.Database.RunAsync("select coalesce(street, postcode) from stores where owner_id = $1", ownerId));
    }
}
