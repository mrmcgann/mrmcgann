using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Boosts for dealers (migration 165; register section 119): with a Premium or Ultimate package its listings go back to the
/// top of their level every two weeks by themselves, and its owner can buy 7 days with everything it has up but its cars,
/// parts and gear before every listing that isn't boosted. The dealer dashboard's page, buying one from the balance or by
/// card at the price for what the page said it lifts, where its listings land in search, the clock ending one, and our
/// team's switch.
/// </summary>
[Collection("api")]
public sealed class BoostsApiTests(ApiFactory api)
{
    private static int mobiles;

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, string? Error)> Refused(HttpResponseMessage r) => (r.StatusCode, (string?)(await Json(r))["error"]);

    private static Task<HttpResponseMessage> Buy(HttpClient c, object body) => c.PostAsJsonAsync(At("/api/services"), body);

    private async Task<(Guid Id, string Email)> MemberAsync(string who, string? company = null, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"boost.{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bea', last_name = 'Boost', mobile = $2, mobile_verified = true, authenticated_at = now(), state = 'QLD',
              company_name = $3, abn = case when $3::text is not null then '51824753556' end, role = case when $4 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0479{Interlocked.Increment(ref mobiles) + 650000:D6}", company, roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private async Task<long> StoreAsync(Guid owner, string name, string plan)
    {
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, status, approval, paid_until)
            values ($1, $2, $3, 'Yatala', 'QLD', 'active', 'approved', now() + interval '20 days') returning id
            """, owner, "boost-" + Guid.NewGuid().ToString("N")[..10], name))!;
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) values ($1, $2, 30)
            on conflict (store_id) do update set plan = excluded.plan, listing_limit = excluded.listing_limit
            """, store, plan);
        return store;
    }

    /// <summary>A live asking-price listing of a make nobody else's tests use, put in as it is once live.</summary>
    private async Task<long> LiveAsync(Guid seller, string make, string title, string category, string kind, string? tier = null, string package = "basic") => (long)(await api.Database.RunAsync("""
        insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, method, start_price, asking_price, starts_at, ends_at, published_at, seller_id,
          package, dealer_tier, pickup, shipping, registration, fees)
        values ('live', $2, $3, $4, $5, 'Test', 2020, 'QLD', 'Yatala', '4207', 'classified', 40000, 40000, now(), now() + interval '30 days', now(), $1,
          $6, $7, 'allowed', '[]', 'unregistered', '{"pay_mode": "direct"}') returning id
        """, seller, title, category, kind, make, package, tier))!;

    private static int asked;

    /// <summary>A search nobody's just had the answer to (each is kept 15 seconds): from $1, then $2, and so on.</summary>
    private static async Task<JsonArray> Cards(HttpClient c, string make, string more = "") =>
        JsonNode.Parse(await c.GetStringAsync(At($"/api/lots/search?make={make}&min={Interlocked.Increment(ref asked)}{more}")))!["lots"]!.AsArray();

    private static async Task<long[]> Order(HttpClient c, string make, string more = "") => [.. (await Cards(c, make, more)).Select((l) => (long)l!["id"]!)];

    [Fact]
    public async Task ADealersListingsComeFirstForSevenDaysOnceItsOwnerHasPaid()
    {
        const string make = "Brigalow";
        var stripe = new FakeStripe();
        await using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var owner = await MemberAsync("owner", "Brigalow Trucks Pty Ltd");
        var manager = await MemberAsync("manager");
        // another business, with the dearest package there is
        var rival = await MemberAsync("rival", "Ironbark Trucks Pty Ltd");
        await StoreAsync(rival.Id, "Ironbark Trucks", "ultimate");
        HttpClient mine = Client(host, owner), theirs = Client(host, manager), anyone = host.CreateClient();

        // logged out, and a member without a business
        Assert.Equal(HttpStatusCode.Unauthorized, (await anyone.GetAsync(At("/api/dealer/boosts"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await mine.GetAsync(At("/api/dealer/boosts"))).StatusCode);

        var store = await StoreAsync(owner.Id, "Brigalow Trucks", "premium");
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, invited_by, expires_at) values ($1, $2, $3, 'manager', 'active', $4, now() + interval '9 days')", store, manager.Email, manager.Id, owner.Id);
        long truck = await LiveAsync(owner.Id, make, "Brigalow tipper", "trucks", "tipper", "premium", "premium"), boat = await LiveAsync(owner.Id, make, "Brigalow tinny", "boats", "tinny"),
            car = await LiveAsync(owner.Id, make, "Brigalow ute", "cars", "ute", "premium", "premium"), other = await LiveAsync(rival.Id, make, "Ironbark's Brigalow", "trucks", "tipper", "ultimate", "premium");
        await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', 200, 'For the test')", owner.Id);

        // the page: never kept, what comes with the package, and what 7 days lift and cost now
        var res = await mine.GetAsync(At("/api/dealer/boosts"));
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var page = await Json(res);
        Assert.Equal("premium|True|True|2", $"{page["plan"]}|{(bool)page["owner"]!}|{(bool)page["again"]!["on"]!}|{page["again"]!["listings"]}");
        Assert.Equal("2|33|1|", $"{page["offer"]!["listings"]}|{(double)page["offer"]!["price"]!}|{page["offer"]!["cars_up"]}|{page["offer"]!["why"]}");
        // its manager sees it too, and can't buy
        page = await Json(await theirs.GetAsync(At("/api/dealer/boosts")));
        Assert.False((bool)page["owner"]!);
        Assert.Equal(HttpStatusCode.BadRequest, (await Buy(theirs, new { kind = "boost", listings = 2, method = "balance" })).StatusCode);

        // before: the Ultimate dealer's first, then the levels; the boat, that nobody's paid for, last
        Assert.Equal([other, car, truck, boat], await Order(anyone, make));
        // it says how many it lifts, and the price has to be the one they saw
        Assert.Equal((HttpStatusCode.BadRequest, ServiceWords.Said("which")), await Refused(await Buy(mine, new { kind = "boost", method = "balance" })));
        Assert.Equal((HttpStatusCode.BadRequest, ServiceWords.Said("which")), await Refused(await Buy(mine, new { kind = "boost", listings = 1.5, method = "balance" })));
        Assert.Equal((HttpStatusCode.BadRequest, "It lifts 2 listings now, so the price has changed to $33. Check it, then pay."), await Refused(await Buy(mine, new { kind = "boost", listings = 3, method = "balance" })));

        // paid from the balance: running at once
        var bought = await Json(await Buy(mine, new { kind = "boost", listings = 2, method = "balance" }));
        Assert.True((bool)bought["paid"]!);
        Assert.Equal("boost|7-day boost|2 listings|33|3|balance", $"{bought["sale"]!["kind"]}|{bought["sale"]!["name"]}|{bought["sale"]!["what"]}|{(double)bought["sale"]!["amount"]!}|{(double)bought["sale"]!["gst"]!}|{bought["sale"]!["how"]}");
        Assert.Equal("running", (string?)bought["boosts"]!["running"]!["status"]);
        Assert.Equal("167.00", (string?)await api.Database.RunAsync("select balance_of($1)::numeric(10,2)::text", owner.Id));
        var order = await Order(anyone, make);
        Assert.Equal([truck, boat, other, car], order);
        // each card says so, for its Featured label
        Assert.Equal([true, true, false, false], (await Cards(anyone, make)).Select((l) => (bool)l!["boosted"]!));
        // and nobody pays to be higher in any other order: the newest first, whoever they're from
        Assert.Equal([other, car, boat, truck], await Order(anyone, make, "&sort=newest"));

        // its tax invoice, theirs alone, saying what it is and isn't
        var id = (long)bought["sale"]!["id"]!;
        var pdf = await mine.GetAsync(At($"/api/services/{id}/invoice"));
        Assert.Equal("application/pdf", pdf.Content.Headers.ContentType?.MediaType);
        Assert.StartsWith("%PDF", Encoding.Latin1.GetString(await pdf.Content.ReadAsByteArrayAsync()), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await theirs.GetAsync(At($"/api/services/{id}/invoice"))).StatusCode);

        // the next one, by a new card on Stripe's page: back to the dealer dashboard, and lined up once Stripe says it's paid
        var go = await Json(await Buy(mine, new { kind = "boost", listings = 2, method = "card" }));
        Assert.StartsWith("https://checkout.stripe.example/", (string?)go["url"], StringComparison.Ordinal);
        var sent = stripe.PaymentPages[^1];
        Assert.Equal("7-day boost|2 listings. Includes GST.|3300", $"{sent.Name}|{sent.Description}|{sent.AmountCents}");
        Assert.Contains("/dealer/boosts?service=", sent.SuccessUrl, StringComparison.Ordinal);
        Assert.EndsWith("/dealer/boosts", sent.CancelUrl, StringComparison.Ordinal);
        stripe.Known["cs_boost_1"] = new(true, sent.Metadata, "pi_boost_1", 3300);
        var back = await Json(await mine.PostAsJsonAsync(At("/api/services/confirm"), new { sessionId = "cs_boost_1" }));
        Assert.Equal("waiting", (string?)back["boosts"]!["waiting"]!["status"]);
        Assert.Equal((string?)back["boosts"]!["running"]!["ends_at"], (string?)back["boosts"]!["waiting"]!["starts_at"]);
        Assert.Equal((HttpStatusCode.BadRequest, "You've lined up your next boost already. You can buy another once it starts."), await Refused(await Buy(mine, new { kind = "boost", listings = 2, method = "balance" })));

        // the clock: over, so the next one starts; over too, and they're back where their level puts them
        await api.Database.RunAsync("update boosts set ends_at = now() - interval '1 minute' where store_id = $1 and status = 'running'", store);
        await api.Database.RunAsync("update boosts set starts_at = now() - interval '1 minute' where store_id = $1 and status = 'waiting'", store);
        await SweepAsync(host);
        page = await Json(await mine.GetAsync(At("/api/dealer/boosts")));
        Assert.Equal($"{(long)back["boosts"]!["waiting"]!["id"]!}|ended", $"{page["running"]!["id"]}|{page["past"]![0]!["status"]}");
        await api.Database.RunAsync("update boosts set ends_at = now() - interval '1 minute' where store_id = $1 and status = 'running'", store);
        await SweepAsync(host);
        Assert.Equal(other, (await Order(anyone, make))[0]);
        Assert.Equal(boat, (await Order(anyone, make))[^1]);
        await api.Database.RunAsync("update lots set status = 'cancelled' where make = $1", make);
    }

    /// <summary>The clock's every-minute run: its boosts' step says what it did.</summary>
    private static async Task SweepAsync(WebApplicationFactory<Program> host)
    {
        var steps = await host.Services.GetRequiredService<Clock>().ProcessAsync();
        Assert.True((steps["stats"] as JsonObject ?? steps).ContainsKey("boosts"), steps.ToJsonString());
    }

    [Fact]
    public async Task OurTeamTurnsBoostsOffAndOnForCarsToo()
    {
        var owner = await MemberAsync("switch", "Yellow Box Trucks Pty Ltd");
        await StoreAsync(owner.Id, "Yellow Box Trucks", "ultimate");
        await LiveAsync(owner.Id, "Yellowbox", "Yellow Box tipper", "trucks", "tipper", "ultimate", "premium");
        await LiveAsync(owner.Id, "Yellowbox", "Yellow Box ute", "cars", "ute", "ultimate", "premium");
        var mine = Client(api, owner);
        HttpClient sales = Client(api, await MemberAsync("sales", null, "sales"), staff: true), support = Client(api, await MemberAsync("support", null, "support"), staff: true);
        try
        {
            var stores = await Json(await sales.GetAsync(At("/api/admin/stores")));
            Assert.Equal("True|False|16.5", $"{(bool)stores["boosts"]!["on"]!}|{(bool)stores["boosts"]!["cars"]!}|{(double)stores["boosts"]!["each"]!}");
            // sales' job: nobody else's
            Assert.Equal(HttpStatusCode.Forbidden, (await support.PostAsJsonAsync(At("/api/admin/boost-settings"), new { on = false })).StatusCode);

            var off = await Json(await sales.PostAsJsonAsync(At("/api/admin/boost-settings"), new { on = false }));
            Assert.Equal((false, AdminActions.Word("boostSettings")), ((bool)off["boosts"]!["on"]!, (string?)off["note"]));
            Assert.Equal("off", (string?)(await Json(await mine.GetAsync(At("/api/dealer/boosts"))))["offer"]!["why"]);
            Assert.Equal((HttpStatusCode.BadRequest, "Boosts aren't for sale right now. Try again later."), await Refused(await Buy(mine, new { kind = "boost", listings = 1, method = "balance" })));

            var cars = await Json(await sales.PostAsJsonAsync(At("/api/admin/boost-settings"), new { on = true, cars = true }));
            Assert.Equal((true, true), ((bool)cars["boosts"]!["on"]!, (bool)cars["boosts"]!["cars"]!));
            Assert.Equal(2, (int)(await Json(await mine.GetAsync(At("/api/dealer/boosts"))))["offer"]!["listings"]!);
            // a value that isn't yes or no changes nothing
            Assert.True((bool)(await Json(await sales.PostAsJsonAsync(At("/api/admin/boost-settings"), new { on = "no", cars = 0 })))["boosts"]!["cars"]!);
        }
        finally
        {
            await api.Database.RunAsync("""update settings set value = '{"on": true, "cars": false}' where key = 'boosts'""");
            await api.Database.RunAsync("update lots set status = 'cancelled' where make = 'Yellowbox'");
        }
    }
}
