using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A business's pin on the map (build 16; migration 166): it starts from its own street, says where it is, and its page and
/// every one of its listings carry the map's pictures, drawn by us from our own map as they're asked for. A pin that moves
/// is new pictures; one that's taken off, by the business or our team, is none. Without a map to draw from the address and
/// directions still show.
/// </summary>
[Collection("api")]
public sealed class StoreMapApiTests(ApiFactory api) : IDisposable
{
    private readonly string file = SoftMap.Write();

    public void Dispose() => File.Delete(file);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>The API with that town's map to draw from.</summary>
    private WebApplicationFactory<Program> Mapped(string day = "2026-12-01") =>
        api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMapShelf>(new LocalMapShelf(file, day))));

    private static HttpClient Signed(HttpClient client, Guid user, string email, string aal = "aal1")
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first, bool business = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = $2, last_name = 'Mapper', id_status = 'verified', authenticated_at = now() where id = $1", id, first);
        if (business) await api.Database.RunAsync("update profiles set company_name = $2 || ' Motors Pty Ltd', abn = '51824753556' where id = $1", id, first);
        return id;
    }

    private async Task<long> StoreAsync(Guid owner, string slug, string name) => (long)(await api.Database.RunAsync("""
        insert into stores (owner_id, slug, name, street, suburb, state, postcode, approval, status, paid_until)
        values ($1, $2, $3, '21 Quarry Rd', 'Yatala', 'QLD', '4207', 'approved', 'active', now() + interval '30 days') returning id
        """, owner, slug, name))!;

    private async Task<long> LiveAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, asking_price, start_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, package)
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Yatala', '4207', 41990, 41990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', 'basic');
            set session_replication_role = origin;
            """);
        return id;
    }

    /// <summary>The form as the page sends it back, with its pin.</summary>
    private static object Form(string slug, string name, object? pin, string street = "21 Quarry Rd") =>
        new { slug, name, tagline = "", about = "", colour = "#2F5BFF", phone = "", website = "", street, suburb = "Yatala", state = "QLD", postcode = "4207", dealer_licence = "", dealer_licence_state = "", pin };

    [Fact]
    public async Task ABusinessPutsItsPinOnTheMapAndItsPageAndListingsShowIt()
    {
        using var app = Mapped();
        var anon = app.CreateClient();
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (slug, email) = ($"pin-{tag}", $"pin-{tag}@example.com");
        var ownerId = await MemberAsync(email, "Pia");
        var owner = Signed(app.CreateClient(), ownerId, email);
        await StoreAsync(ownerId, slug, "Pia Motors");
        var lot = await LiveAsync(ownerId, "2019 Toyota HiLux SR5");

        // nothing to show yet, on its page or its listing; its owner can be offered the map
        var page = (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!;
        Assert.Null(page["lat"]);
        Assert.Null(page["map"]);
        var bundle = (await Json(await anon.GetAsync(At($"/api/lots/{lot}"))))["seller"]!["store"]!;
        Assert.Null(bundle["pin"]);
        Assert.Null(bundle["map"]);
        Assert.True((bool)(await Json(await owner.GetAsync(At("/api/account/store"))))["maps"]!);

        // where to start: its own number, another way of writing its street, only the street, or only the suburb
        async Task<JsonObject> Find(string street, string suburb = "Yatala", string postcode = "4207") =>
            await Json(await owner.PostAsJsonAsync(At("/api/account/store/find"), new { street, suburb, state = "qld", postcode }));
        var found = await Find("21 Quarry Rd");
        Assert.True(found["how"] is not null, found.ToJsonString());
        Assert.Equal(("number", 18), ((string?)found["how"], (int)found["zoom"]!));
        Assert.True(Math.Abs((double)found["lat"]! - (SoftMap.Lat - 0.0043)) < 0.0001 && Math.Abs((double)found["lng"]! - SoftMap.Lng) < 0.0001, found.ToJsonString());
        Assert.Equal("number", (string?)(await Find("Unit 3/21 Quarry Road"))["how"]);
        // 9 Weighbridge Street's number is nearer Weighbridge Street, so it's never taken for 9 Quarry Road
        var nine = await Find("9 Quarry Road");
        Assert.True(Math.Abs((double)nine["lng"]! - (SoftMap.Lng - 0.006)) < 0.0001, nine.ToJsonString());
        found = await Find("500 Quarry Road");
        Assert.Equal(("street", 17), ((string?)found["how"], (int)found["zoom"]!));
        Assert.True(Math.Abs((double)found["lat"]! - (SoftMap.Lat - 0.0045)) < 0.0002, "the Quarry Road in the suburb, never the one 7 km away");
        found = await Find("1 Nowhere Street");
        Assert.Equal(("suburb", 14, SoftMap.Lat, SoftMap.Lng), ((string?)found["how"], (int)found["zoom"]!, (double)found["lat"]!, (double)found["lng"]!));
        Assert.Equal("We can't find that suburb and postcode. Check them, then try again.", (string?)(await Find("21 Quarry Rd", "Nowhere", "9999"))["error"]);

        // the map it moves the pin over: its own only, never kept, bigger than the space it shows in, and nothing off the edge
        var res = await owner.GetAsync(At($"/api/account/store/map?lat={SoftMap.Lat}&lng={SoftMap.Lng}&zoom=17"));
        Assert.Equal((HttpStatusCode.OK, "image/webp"), (res.StatusCode, res.Content.Headers.ContentType?.MediaType));
        Assert.True(res.Headers.CacheControl is { Private: true, NoStore: true });
        using (var over = SKBitmap.Decode(await res.Content.ReadAsByteArrayAsync())) Assert.Equal((2160, 1440), (over.Width, over.Height));
        res = await owner.GetAsync(At("/api/account/store/map?lat=-33.86&lng=151.2&zoom=17"));
        Assert.Equal((HttpStatusCode.NotFound, "There's no map there. Move it back towards your suburb."), (res.StatusCode, await Error(res)));
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.GetAsync(At("/api/account/store/map?lat=x&lng=151.2"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/account/store/map?lat=-27.75&lng=153.2"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/account/store/find"), new { suburb = "Yatala" })).StatusCode);
        var personalId = await MemberAsync($"pin-per-{tag}@example.com", "Perry", business: false);
        var personal = Signed(app.CreateClient(), personalId, $"pin-per-{tag}@example.com");
        res = await personal.PostAsJsonAsync(At("/api/account/store/find"), new { street = "21 Quarry Rd", suburb = "Yatala", state = "QLD", postcode = "4207" });
        Assert.Equal((HttpStatusCode.Forbidden, "Only a business can put its pin on the map."), (res.StatusCode, await Error(res)));

        // saved with the store; refused in words when it's nowhere near
        res = await owner.PostAsJsonAsync(At("/api/stores"), Form(slug, "Pia Motors", new { lat = -33.8, lng = 151.2 }));
        Assert.Equal((HttpStatusCode.BadRequest, "Your pin is a long way from Yatala, so move it to where your business is."), (res.StatusCode, await Error(res)));
        res = await owner.PostAsJsonAsync(At("/api/stores"), Form(slug, "Pia Motors", new { lat = -27.7551, lng = 153.2198 }));
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());

        // its page: where the pin is, and a picture for each step in both looks, the closest first
        page = (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!;
        var map = page["map"]!;
        Assert.Equal((-27.7551, 153.2198), ((double)map["lat"]!, (double)map["lng"]!));
        var steps = map["steps"]!.AsArray();
        Assert.Equal(StoreMapWords.Steps.Count, steps.Count);
        Assert.Matches($"^/api/stores/{slug}/map/[0-9a-f]{{12}}-0-light\\.webp$", (string)steps[0]!["light"]!);
        // its listing carries the same one, with the address it's for
        app.Services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        bundle = (await Json(await anon.GetAsync(At($"/api/lots/{lot}"))))["seller"]!["store"]!;
        Assert.Equal(map.ToJsonString(), bundle["map"]!.ToJsonString());
        Assert.Equal(("21 Quarry Rd", "Yatala", "QLD", "4207"), ((string?)bundle["pin"]!["street"], (string?)bundle["pin"]!["suburb"], (string?)bundle["pin"]!["state"], (string?)bundle["pin"]!["postcode"]));

        // the pictures: anyone's, kept a week, at three pixels a point, the pin's point in the exact middle, light and dark
        foreach (var step in steps)
        {
            var looks = new List<SKColor>();
            foreach (var look in (string[])["light", "dark"])
            {
                res = await anon.GetAsync(At((string)step![look]!));
                Assert.Equal((HttpStatusCode.OK, "image/webp"), (res.StatusCode, res.Content.Headers.ContentType?.MediaType));
                Assert.Equal(TimeSpan.FromDays(7), res.Headers.CacheControl!.MaxAge);
                Assert.Contains("max-age=604800", res.Headers.GetValues("Surrogate-Control").Single(), StringComparison.Ordinal);
                using var picture = SKBitmap.Decode(await res.Content.ReadAsByteArrayAsync());
                Assert.Equal((2160, 1200), (picture.Width, picture.Height));
                var berry = picture.GetPixel(1080 - 28, 600 - 80);
                Assert.True(berry.Red > 230 && berry.Green is > 50 and < 110 && berry.Blue is > 90 and < 150, $"the pin on {step[look]}: {berry}");
                looks.Add(picture.GetPixel(700, 60));
            }
            Assert.True(looks[0].Red > looks[1].Red + 60, $"{looks[0]} by day, {looks[1]} by night");
        }

        // an address that isn't one of its own is nothing: another pin's, another step, another look, another business's
        var first = (string)steps[0]!["light"]!;
        foreach (var wrong in (string[])[first.Replace("-0-light", "-9-light", StringComparison.Ordinal), first.Replace("light", "sepia", StringComparison.Ordinal),
            $"/api/stores/{slug}/map/000000000000-0-light.webp", $"/api/stores/{slug}/map/map.webp", first.Replace(slug, "pin-nobody", StringComparison.Ordinal),
            // nor is its own written another way, which the edge would have drawn again each time
            first + "?a=1", first.Replace(slug, slug.ToUpperInvariant(), StringComparison.Ordinal), first + "/"])
            Assert.Equal((wrong, HttpStatusCode.NotFound), (wrong, (await anon.GetAsync(At(wrong))).StatusCode));

        // moved: new pictures, and the old address is nothing; saved without a pin, it stays
        res = await owner.PostAsJsonAsync(At("/api/stores"), Form(slug, "Pia Motors", new { lat = -27.7553, lng = 153.2212 }));
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var moved = (string)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]!["steps"]![0]!["light"]!;
        Assert.NotEqual(first, moved);
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At(first))).StatusCode);
        res = await owner.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Pia Motors", suburb = "Yatala", state = "QLD", street = "21 Quarry Road", postcode = "4207" });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        Assert.Equal(moved, (string?)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]!["steps"]![0]!["light"]);

        // a newer map: a page made with it asks this server for its pictures, which looks again before it says no
        using (var newer = Mapped("2027-03-01"))
        {
            var after = (string)(await Json(await newer.CreateClient().GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]!["steps"]![0]!["light"]!;
            Assert.NotEqual(moved, after);
            Assert.Equal(HttpStatusCode.OK, (await newer.CreateClient().GetAsync(At(after))).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At(after))).StatusCode);
        }

        // off the show: its pictures go with it
        await api.Database.RunAsync("update stores set status = 'suspended' where slug = $1", slug);
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At(moved))).StatusCode);
        await api.Database.RunAsync("update stores set status = 'active' where slug = $1", slug);

        // taken off by its owner
        res = await owner.PostAsJsonAsync(At("/api/stores"), Form(slug, "Pia Motors", null));
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        Assert.Null((await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]);
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At(moved))).StatusCode);
    }

    [Fact]
    public async Task WithoutAMapTheAddressAndDirectionsStillShow()
    {
        var anon = api.CreateClient();
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (slug, email) = ($"nomap-{tag}", $"nomap-{tag}@example.com");
        var ownerId = await MemberAsync(email, "Nora");
        var owner = Signed(api.CreateClient(), ownerId, email);
        await StoreAsync(ownerId, slug, "Nora Motors");
        await api.Database.RunAsync("update stores set lat = -27.7551, lng = 153.2198 where slug = $1", slug);
        var map = (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]!;
        Assert.Equal((-27.7551, 0), ((double)map["lat"]!, map["steps"]!.AsArray().Count));
        Assert.False((bool)(await Json(await owner.GetAsync(At("/api/account/store"))))["maps"]!);
        const string Off = "We can't show the map right now. Your address still shows on your page. Try again later.";
        var res = await owner.PostAsJsonAsync(At("/api/account/store/find"), new { street = "21 Quarry Rd", suburb = "Yatala", state = "QLD", postcode = "4207" });
        Assert.Equal((HttpStatusCode.ServiceUnavailable, Off), (res.StatusCode, await Error(res)));
        res = await owner.GetAsync(At("/api/account/store/map?lat=-27.75&lng=153.2&zoom=17"));
        Assert.Equal((HttpStatusCode.ServiceUnavailable, Off), (res.StatusCode, await Error(res)));
        // nothing's said to Site health until there's somewhere to keep a map
        await api.Services.GetRequiredService<StoreMaps>().MarkAsync();
        Assert.Null(await api.Database.RunAsync("select value::text from health_marks where key = 'maps'"));
        // one that can't be opened is said there, and nothing else breaks
        var broken = Path.GetTempFileName();
        try
        {
            await File.WriteAllTextAsync(broken, new string('x', 400));
            using var app = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMapShelf>(new LocalMapShelf(broken))));
            Assert.Empty((await Json(await app.CreateClient().GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]!["steps"]!.AsArray());
            await app.Services.GetRequiredService<StoreMaps>().MarkAsync();
            var mark = JsonNode.Parse((string)(await api.Database.RunAsync("select value::text from health_marks where key = 'maps'"))!)!;
            Assert.Equal((false, "That isn't a version 3 PMTiles file"), ((bool)mark["ready"]!, (string?)mark["problem"]));
            using var fine = Mapped();
            await fine.Services.GetRequiredService<StoreMaps>().MarkAsync();
            mark = JsonNode.Parse((string)(await api.Database.RunAsync("select value::text from health_marks where key = 'maps'"))!)!;
            Assert.Equal((true, "2026-12-01", null), ((bool)mark["ready"]!, (string?)mark["day"], (string?)mark["problem"]));
        }
        finally
        {
            File.Delete(broken);
            await api.Database.RunAsync("delete from health_marks where key = 'maps'");
        }
    }

    [Fact]
    public async Task OurTeamTakesAPinOffSayingWhy()
    {
        using var app = Mapped();
        var anon = app.CreateClient();
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (slug, email) = ($"offpin-{tag}", $"offpin-{tag}@example.com");
        var ownerId = await MemberAsync(email, "Otto");
        var store = await StoreAsync(ownerId, slug, "Otto Motors");
        await api.Database.RunAsync("update stores set lat = -27.7551, lng = 153.2198 where slug = $1", slug);
        Assert.NotNull((await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]);

        var staffId = await MemberAsync($"mapstaff-{tag}@example.com", "Mapstaff" + Made.Letters(tag));
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        try
        {
            var staff = Signed(app.CreateClient(), staffId, $"mapstaff-{tag}@example.com", "aal2");
            var row = (await Json(await staff.GetAsync(At("/api/admin/stores"))))["rows"]!.AsArray().Single((x) => (long)x!["id"]! == store)!;
            Assert.Equal((-27.7551, 153.2198), ((double)row["lat"]!, (double)row["lng"]!));
            var res = await staff.PostAsJsonAsync(At("/api/admin/store-pin-off"), new { id = store, note = "no" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/store-pin-off"), new { id = store, note = "It points at the pub next door." });
            Assert.Equal(AdminActions.Word("pinOff"), (string?)(await Json(res))["note"]);
            Assert.Null((await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["map"]);
            Assert.Equal("We've taken your pin off the map", (string?)await api.Database.RunAsync("select title from notifications where user_id = $1 order by created_at desc limit 1", ownerId));
            Assert.Equal("That business has no pin on the map.", await Error(await staff.PostAsJsonAsync(At("/api/admin/store-pin-off"), new { id = store, note = "It points at the pub next door." })));
            Assert.Equal(HttpStatusCode.Forbidden, (await Signed(app.CreateClient(), ownerId, email).PostAsJsonAsync(At("/api/admin/store-pin-off"), new { id = store, note = "It's mine." })).StatusCode);
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("delete from outbox where kind = 'health' and title in ('New admin: ' || $1 || ' Mapper', 'Admin removed: ' || $1 || ' Mapper')", "Mapstaff" + Made.Letters(tag));
            await api.Database.RunAsync("delete from notifications where kind = 'health' and title in ('New admin: ' || $1 || ' Mapper', 'Admin removed: ' || $1 || ' Mapper')", "Mapstaff" + Made.Letters(tag));
        }
    }

    [Theory]
    [InlineData("12-14 O'Brien Rd", "12-14 obrien road")]
    [InlineData("Unit 4/12-14 O'Brien Road", "12-14 obrien road")]
    [InlineData("4/12a Mt. Lindesay Hwy", "12-12 mount lindesay highway")]
    [InlineData("Shop 3, 218 St Kilda Rd", "218-218 saint kilda road")]
    [InlineData("Lot 7 Pumicestone Rd West", "pumicestone road west")]
    [InlineData("Cnr Boundary St & Bishop Dr", "boundary street|bishop drive")]
    [InlineData("Corner of High Street and Victoria Pde", "high street|victoria parade")]
    [InlineData("1/2-4 Bay 6 Compton Road", "2-4 bay 6 compton road")]
    [InlineData("99", "")]
    [InlineData("", "")]
    [InlineData(null, "")]
    public void AnAddressIsReadTheWayPeopleWriteOne(string? address, string streets) =>
        Assert.Equal(streets, string.Join('|', Streets.Parse(address).Select((s) => s.From is null ? s.Name : $"{s.From}-{s.To} {s.Name}")));

    [Theory]
    [InlineData("""{"file": "australia-20261228.pmtiles"}""", "2026-12-28")]
    [InlineData("""{"file": "../secrets.json"}""", null)]
    [InlineData("""{"file": "australia-20261228.pmtiles.bak"}""", null)]
    [InlineData("""{"file": 7}""", null)]
    [InlineData("""["australia-20261228.pmtiles"]""", null)]
    public void TheBucketSaysWhichMapIsTheNewest(string pointer, string? day) => Assert.Equal(day, CloudMapShelf.Named(System.Text.Encoding.UTF8.GetBytes(pointer))?.Day);
}
