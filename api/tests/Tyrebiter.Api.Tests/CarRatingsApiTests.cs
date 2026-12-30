using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>A guide that has what the test gives it, and stops part way when it's told to.</summary>
internal sealed class FakeFuelGuide : IFuelGuide
{
    public List<FuelFigure> Has { get; } = [];

    public bool Stops { get; set; }

    public bool Ready => true;

    public async IAsyncEnumerable<FuelFigure> ReadAsync([EnumeratorCancellation] CancellationToken cancel = default)
    {
        foreach (var f in Has) yield return f;
        await Task.Yield();
        if (Stops) throw new HttpRequestException("The guide stopped answering");
    }
}

/// <summary>
/// Safety and fuel ratings on cars' listings (migration 158), through the API: buyers see a car's stars and find cars by
/// them, our team takes them off a listing they're wrong for and sets what a year's fuel is worked out on, and fuel use
/// comes from the Green Vehicle Guide only once it's connected.
/// </summary>
[Collection("api")]
public sealed class CarRatingsApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Ray', last_name = 'Ratings', mobile = $2, mobile_verified = true, authenticated_at = now(), role = case when $3 then 'admin' else role end where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 158000:D6}", roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static async Task<JsonNode> Get(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    private async Task<long> ListedAsync(Guid seller, string title, string make, string model, int year, string kind = "sedan", string? variant = null, string? fuel = null)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, variant, fuel, registration, state, suburb, postcode, method, start_price, asking_price, starts_at, ends_at, published_at, seller_id, pickup, shipping, fees)
            values ('live', $1, 'cars', $2, $3, $4, $5, $6, $7, 'unregistered', 'QLD', 'Eagle Farm', '4009', 'classified', 15000, 15000, now() - interval '1 day', now() + interval '60 days', now(), $8, 'must', '[]', '{"pay_mode":"direct"}')
            returning id
            """, title, kind, make, model, year, variant, fuel, seller))!;
        return lot;
    }

    private static string Text(JsonNode? n) => n?.ToJsonString() ?? "null";

    [Fact]
    public async Task BuyersSeeACarsStarsAndFindCarsByThem()
    {
        var seller = await MemberAsync("ratings.seller");
        var falcon = await ListedAsync(seller.Id, "Quokkamobile Falcon", "Ford", "Falcon", 2010);
        var corolla = await ListedAsync(seller.Id, "Quokkamobile Corolla", "Toyota", "Corolla", 2010);
        var either = await ListedAsync(seller.Id, "Quokkamobile Commodore", "Holden", "Commodore", 2006);
        var tesla = await ListedAsync(seller.Id, "Quokkamobile Tesla", "Tesla", "Model 3", 2021);
        using var anyone = api.CreateClient();

        // the listing
        var safety = (await Get(anyone, $"/api/lots/{falcon}"))["ratings"]!["safety"]!;
        Assert.Equal(2021, (int)safety["edition"]!);
        var one = Assert.Single(safety["models"]!.AsArray())!;
        Assert.Equal(("Ford Falcon", "FG/FG-X", 2008, 2016, 5), ((string)one["name"]!, (string)one["series"]!, (int)one["from"]!, (int)one["to"]!, (int)one["driver"]!));
        Assert.Equal(2, (await Get(anyone, $"/api/lots/{either}"))["ratings"]!["safety"]!["models"]!.AsArray().Count);
        Assert.Empty((await Get(anyone, $"/api/lots/{tesla}"))["ratings"]!["safety"]!["models"]!.AsArray());

        // the search, its words, its chip and its counts
        async Task<JsonNode> Search(string more) => await Get(anyone, $"/api/lots/search?cat=cars&q=quokkamobile{more}");
        static long[] Ids(JsonNode page) => [.. page["lots"]!.AsArray().Select((l) => (long)l!["id"]!).Order()];
        Assert.Equal(new[] { falcon, corolla, either, tesla }.Order(), Ids(await Search("")));
        var four = await Search("&safety=4");
        Assert.Equal([falcon], Ids(four));
        Assert.Contains("Safety rating: 4 stars or more", four["parts"]!.AsArray().Select((p) => (string)p!));
        Assert.Contains(four["chips"]!.AsArray(), (c) => (string)c![0]! == "safety" && (string)c[1]! == "Safety rating: 4 stars or more");
        var whole = (await Get(anyone, $"/api/lots/cards?ids={falcon}"))["lots"]![0]!;
        Assert.Equal((5, 5), ((int)whole["safety"]!, (int)whole["safety_top"]!));
        // one that could be either of two goes by the lower: 2 stars, so it isn't in 3 stars or more
        Assert.Equal([falcon], Ids(await Search("&safety=3")));
        Assert.Equal(4, Ids(await Search("&safety=9")).Length);
        Assert.Equal(1, (long)(await Get(anyone, "/api/lots/facets?cat=cars&q=quokkamobile&safety=5"))["total"]!);
        var read = await Get(anyone, "/api/lots/search/read?text=ford%204%20star%20safety%20rating");
        Assert.Equal(("4", "cars", "Ford"), ((string)read["f"]!["safety"]!, (string)read["f"]!["cat"]!, (string)read["f"]!["make"]!));
    }

    [Fact]
    public async Task OurTeamTakesThemOffAListingAndSetsWhatAYearsFuelIsWorkedOutOn()
    {
        var seller = await MemberAsync("ratings.owner");
        var lot = await ListedAsync(seller.Id, "Wombatmobile Falcon", "Ford", "Falcon", 2010);
        using var support = Client(api, await MemberAsync("ratings.support", "support"), staff: true);
        using var marketing = Client(api, await MemberAsync("ratings.marketing", "marketing"), staff: true);
        using var member = Client(api, seller);
        using var anyone = api.CreateClient();
        Assert.NotNull((await Get(anyone, $"/api/lots/{lot}"))["ratings"]);

        // its page, by role
        Assert.Equal(HttpStatusCode.Forbidden, (await marketing.GetAsync(new Uri("/api/admin/car-ratings", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await member.GetAsync(new Uri("/api/admin/car-ratings", UriKind.Relative))).StatusCode);
        var page = await Get(support, "/api/admin/car-ratings");
        Assert.True((bool)page["safety"]! && (int)page["cars"]! >= (int)page["rated"]! && (int)page["rated"]! >= 1 && (int)page["models"]! > 330 && (int)page["fuel"]!["models"]! == 0);

        // taken off, saying why, and put back
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(marketing, "/api/admin/listing-ratings", new { lotId = lot, off = true, why = "It isn't a Falcon." })).StatusCode);
        foreach (var (body, says) in new (object, string)[]
                 {
                     (new { lotId = lot, off = true, why = "no" }, "Say why, in 5 to 300 characters: the seller is told."),
                     (new { lotId = lot, why = "It isn't a Falcon." }, "Say whether to take the ratings off or put them back."),
                     (new { lotId = 0, off = true, why = "It isn't a Falcon." }, "Enter the listing's number."),
                     (new { lotId = 999999999, off = true, why = "It isn't a Falcon." }, "We couldn't find that car's listing."),
                 })
        {
            var refused = await Post(support, "/api/admin/listing-ratings", body);
            Assert.Equal((HttpStatusCode.BadRequest, says), (refused.StatusCode, (string?)(await Json(refused))["error"]));
        }
        var off = await Post(support, "/api/admin/listing-ratings", new { lotId = lot, off = true, why = "It's a Falcon from Argentina." });
        var said = await Json(off);
        Assert.True(off.IsSuccessStatusCode && (bool)said["ratings"]!["off"]!, Text(said));
        Assert.Equal("The ratings are off the listing. The seller's been told why.", (string?)said["note"]);
        Assert.Null((await Get(anyone, $"/api/lots/{lot}"))["ratings"]);
        Assert.True((bool)(await Get(support, $"/api/admin/listings/{lot}"))["ratings"]!["off"]!);
        Assert.Contains("It's a Falcon from Argentina", (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 order by created_at desc limit 1", seller.Id), StringComparison.Ordinal);
        Assert.Equal($"lotId:{lot}", (string?)await api.Database.RunAsync("select target from admin_audit where action = 'listing-ratings' and outcome = 'ok' order by id desc limit 1"));
        var back = await Json(await Post(support, "/api/admin/listing-ratings", new { lotId = lot, off = false }));
        Assert.Equal(("The ratings are back on the listing.", 5), ((string)back["note"]!, (int)back["ratings"]!["safety"]!["models"]![0]!["driver"]!));
        Assert.NotNull((await Get(anyone, $"/api/lots/{lot}"))["ratings"]);

        // what a year's fuel is worked out on
        var wrong = await Post(support, "/api/admin/car-ratings", new { prices = new { diesel = "cheap" } });
        Assert.Equal((HttpStatusCode.BadRequest, "A price is in dollars a litre (or a kilowatt hour), from 1 cent to $9.99."), (wrong.StatusCode, (string?)(await Json(wrong))["error"]));
        wrong = await Post(support, "/api/admin/car-ratings", new { kmYear = 20 });
        Assert.Equal("Kilometres a year are a whole number from 1,000 to 60,000.", (string?)(await Json(wrong))["error"]);
        var saved = await Json(await Post(support, "/api/admin/car-ratings", new { kmYear = 12000, prices = new Dictionary<string, object> { ["91"] = 1.859, ["diesel"] = "1.95", ["98"] = "" } }));
        Assert.Equal((12000, 1.859, 1.95, 2), ((int)saved["ratings"]!["km_year"]!, (double)saved["ratings"]!["prices"]!["91"]!, (double)saved["ratings"]!["prices"]!["diesel"]!, saved["ratings"]!["prices"]!.AsObject().Count));
        await api.Database.RunAsync("update settings set value = value || '{\"km_year\": 15000, \"prices\": {}}' where key = 'ratings'");
    }

    [Fact]
    public async Task FuelUseComesFromTheGuideOnlyOnceItIsConnected()
    {
        // not until then, and never made-up figures on the live site
        Assert.IsType<NoFuelGuide>(api.Services.GetRequiredService<IFuelGuide>());
        Assert.Equal(0, await api.Services.GetRequiredService<FuelFigures>().RunAsync(DateTimeOffset.UtcNow));
        using (var live = api.WithWebHostBuilder((b) => { b.UseSetting("Fuel:Guide", "test"); b.UseSetting("Site:TestMode", "false"); }))
            Assert.IsType<NoFuelGuide>(live.Services.GetRequiredService<IFuelGuide>());

        var guide = new FakeFuelGuide();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IFuelGuide>(guide)));
        var figures = host.Services.GetRequiredService<FuelFigures>();
        try
        {
            guide.Has.AddRange(Enumerable.Range(1, 1201).Select((i) => new FuelFigure($"S-{i}", "Sample", $"Model {i}", null, 2015, 2020, null, "petrol", "91", Litres: 7m)));
            guide.Has.Add(new FuelFigure("R-1", "Ford", "Ranger", "XLT", 2015, 2022, "ute", "diesel", "diesel", "auto", "4WD", 3198, 8.9m, null, 234));
            var now = new DateTimeOffset(2026, 12, 27, 18, 5, 0, TimeSpan.Zero);
            Assert.Equal(1202, await figures.RunAsync(now));
            Assert.Equal(0, await figures.RunAsync(DateTimeOffset.UtcNow.AddDays(3))); // read within the week
            await api.Database.RunAsync("update settings set value = value || '{\"prices\": {\"diesel\": 1.95}}' where key = 'ratings'");
            var seller = await MemberAsync("ratings.fuel");
            var ranger = await ListedAsync(seller.Id, "Echidnamobile Ranger", "Ford", "Ranger", 2017, "ute", "XLT 3.2", "Diesel");
            using var anyone = api.CreateClient();
            var fuel = (await Get(anyone, $"/api/lots/{ranger}"))["ratings"]!["fuel"]!;
            Assert.Equal((8.9, 234, 1.95, 15000, 2600), ((double)fuel["litres"]![0]!, (int)fuel["co2"]![1]!, (double)fuel["price"]!, (int)fuel["km_year"]!, (int)fuel["cost"]![0]!)); // 8.9 / 100 × 15,000 × 1.95 = 2,603

            // a read that stops part way changes nothing, and is tried again
            guide.Stops = true;
            guide.Has.RemoveRange(0, 600);
            await Assert.ThrowsAsync<HttpRequestException>(() => figures.RunAsync(DateTimeOffset.UtcNow.AddDays(8)));
            Assert.Equal(1202L, await api.Database.RunAsync("select count(*) from fuel_figures"));
            guide.Stops = false;
            Assert.Equal(602, await figures.RunAsync(DateTimeOffset.UtcNow.AddDays(9)));
            Assert.Equal(602L, await api.Database.RunAsync("select count(*) from fuel_figures"));
            // nor one that comes back nearly empty
            guide.Has.RemoveRange(0, 500);
            await Assert.ThrowsAnyAsync<Exception>(() => figures.RunAsync(DateTimeOffset.UtcNow.AddDays(18)));
            Assert.Equal(602L, await api.Database.RunAsync("select count(*) from fuel_figures"));
        }
        finally
        {
            await api.Database.RunAsync("delete from fuel_figures");
            await api.Database.RunAsync("delete from health_marks where key = 'fuel_guide'");
            await api.Database.RunAsync("update settings set value = value || '{\"prices\": {}}' where key = 'ratings'");
        }
    }
}
