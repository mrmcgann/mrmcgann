using System.Net;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Branded listing pages (migration 85), the reference site's branded listing page: a business's listings name its store and show
/// more of its listings (any store on show); with an Enhanced, Premium or Ultimate dealer package they also carry its
/// branding (its banner, logo, words cut to 450 characters, website and its own banners in place of the site's ad
/// spot), each picture with its full address. A private seller's listing shows neither.
/// </summary>
[Collection("api")]
public sealed class BrandedListingApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Branded', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's (put in as it is once live), placed by its package (the test's own titles: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title, string package = "basic")
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, package)
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', 41990, 41990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', '{{package}}');
            set session_replication_role = origin;
            """);
        return id;
    }

    private async Task<JsonObject> BundleAsync(HttpClient anon, long lot)
    {
        api.Services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        var res = await anon.GetAsync(At($"/api/lots/{lot}"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return await Json(res);
    }

    [Fact]
    public async Task ABusinesssListingsShowItsStoreAndWithTheTopPackagesItsBranding()
    {
        var anon = api.CreateClient();
        var ownerId = await MemberAsync("branded-stella@example.com", "Stella");
        var slug = "branded-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until, colour)
            values ($1, $2, 'Stella Motors', 'approved', 'active', now() + interval '30 days', '#2F5BFF')
            """, ownerId, slug);
        await api.Database.RunAsync("insert into store_private (store_id) select id from stores where owner_id = $1 on conflict (store_id) do nothing", ownerId);
        var lot = await LiveAsync(ownerId, "2019 Toyota HiLux SR5");
        var basic = await LiveAsync(ownerId, "2018 Toyota HiLux Workmate");
        var premium = await LiveAsync(ownerId, "2021 Toyota HiLux Rogue", "premium");

        // the store on its own: its listings name it and show more of its listings (its Premium one first), unbranded
        var bundle = await BundleAsync(anon, lot);
        var store = bundle["seller"]!["store"]!;
        Assert.Equal((slug, "Stella Motors", false), ((string?)store["slug"], (string?)store["name"], (bool)store["branded"]!));
        Assert.Null(store["logo_url"]);
        Assert.Null(store["banner_url"]);
        Assert.Null(store["tagline"]);
        Assert.Null(store["promos"]);
        var more = bundle["more"]!.AsArray().Select((c) => (long)c!["id"]!).ToArray();
        Assert.Equal([premium, basic], more);

        // a Premium dealer package: its branding, from its store page's own words and pictures
        var about = string.Concat(Enumerable.Repeat("We're a family business in Eagle Farm with forty years in the trade. ", 10)).Trim();
        await api.Database.RunAsync("""
            update stores set tagline = 'Utes you can trust', about = $2, logo_path = $1 || '/logo.png', banner_path = $1 || '/banner.jpg',
              website = 'https://stella.example.com.au', suburb = 'Eagle Farm', state = 'QLD',
              hours = '{"mon": ["08:30", "17:30"], "sat": ["09:00", "12:00"]}'::jsonb,
              promos = jsonb_build_array(jsonb_build_object('path', $1 || '/promo.jpg', 'alt', 'Summer ute sale', 'cat', 'cars'))
            where owner_id = $1
            """, ownerId, about);
        await api.Database.RunAsync("update store_private set plan = 'premium', listing_limit = 10 where store_id = (select id from stores where owner_id = $1)", ownerId);
        bundle = await BundleAsync(anon, lot);
        store = bundle["seller"]!["store"]!;
        Assert.True((bool)store["branded"]!);
        Assert.Equal(("Utes you can trust", "https://stella.example.com.au", "Eagle Farm", "QLD", 3),
            ((string?)store["tagline"], (string?)store["website"], (string?)store["suburb"], (string?)store["state"], (int)store["listings"]!));
        Assert.Equal($"https://photos.example/storage/store-images/{ownerId}/logo.png", (string?)store["logo_url"]);
        Assert.Equal($"https://photos.example/storage/store-images/{ownerId}/banner.jpg", (string?)store["banner_url"]);
        var promo = store["promos"]!.AsArray().Single()!;
        Assert.Equal(("Summer ute sale", "cars", $"https://photos.example/storage/store-images/{ownerId}/promo.jpg"),
            ((string?)promo["alt"], (string?)promo["cat"], (string?)promo["url"]));
        var shortAbout = (string)store["about"]!;
        Assert.True(shortAbout.Length <= 450 && shortAbout.EndsWith('…') && about.StartsWith(shortAbout[..^1], StringComparison.Ordinal), shortAbout);
        Assert.Equal(("08:30", "17:30"), ((string?)store["hours"]!["mon"]![0], (string?)store["hours"]!["mon"]![1]));
        Assert.Equal(2, bundle["more"]!.AsArray().Count);

        // a Lite package: its store, not its branding
        await api.Database.RunAsync("update store_private set plan = 'lite' where store_id = (select id from stores where owner_id = $1)", ownerId);
        store = (await BundleAsync(anon, lot))["seller"]!["store"]!;
        Assert.False((bool)store["branded"]!);
        Assert.Null(store["banner_url"]);
        Assert.Null(store["about"]);
        Assert.Equal($"https://photos.example/storage/store-images/{ownerId}/logo.png", (string?)store["logo_url"]);

        // a store that isn't on show: neither its name nor more of its listings
        await api.Database.RunAsync("update stores set paid_until = now() - interval '1 day' where owner_id = $1", ownerId);
        bundle = await BundleAsync(anon, lot);
        Assert.Null(bundle["seller"]!["store"]);
        Assert.Empty(bundle["more"]!.AsArray());

        // a private seller: no store, nothing more
        var privateId = await MemberAsync("branded-pat@example.com", "Pat");
        var own = await LiveAsync(privateId, "2016 Toyota HiLux SR");
        await LiveAsync(privateId, "2015 Toyota HiLux SR");
        bundle = await BundleAsync(anon, own);
        Assert.Null(bundle["seller"]!["store"]);
        Assert.Empty(bundle["more"]!.AsArray());
    }
}
