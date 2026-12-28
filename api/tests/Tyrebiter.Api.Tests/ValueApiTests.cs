using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A valuer that answers as the made-up one does, and keeps what it was asked.</summary>
internal sealed class FakeValuer : IVehicleValuer
{
    private readonly TestVehicleValuer made = new();
    public ConcurrentQueue<ValueAsk> Asked { get; } = new();
    public bool Ready { get; set; } = true;
    public string Name => "Fake values";

    public Task<ValueAnswer> ValueAsync(ValueAsk ask, CancellationToken cancel = default)
    {
        Asked.Enqueue(ask);
        return made.ValueAsync(ask, cancel);
    }
}

/// <summary>
/// Value my car (migration 161; register section 115): what ones like it have sold for, for anyone, kept at the edge; and by number
/// plate, for a member who's authenticated, never asked twice about the same one, within what our team said to spend.
/// </summary>
[Collection("api")]
public sealed class ValueApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool authenticated = true, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = 'Val', authenticated_at = case when $2 then now() end, role = case when $3 then 'admin' else role end where id = $1", id, authenticated, roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private WebApplicationFactory<Program> With(FakeValuer valuer) => api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IVehicleValuer>(valuer)));

    /// <summary>As it is before anything's set up.</summary>
    private async Task OffAsync()
    {
        await api.Database.RunAsync("delete from plate_values");
        await api.Database.RunAsync("delete from health_marks where key in ('car_value', 'car_valuer')");
        await api.Database.RunAsync("update settings set value = '{}'::jsonb where key = 'vehicle_costs'");
        await api.Database.RunAsync("update settings set value = '{\"on\": true, \"plates\": true, \"show\": false}'::jsonb where key = 'car_value'");
    }

    /// <summary>One sold at auction ten days ago, put in as it is once sold, without the publishing triggers so its dates can be set.</summary>
    private async Task SoldAsync(Guid seller, string make, int year, int km, int price) => await api.Database.RunAsync($$"""
        set session_replication_role = replica;
        insert into lots (id, status, title, category, kind, year, odometer, make, model, state, suburb, postcode, start_price, current_bid, sold_price, method, seller_id, seller_type, fees,
            published_at, starts_at, ends_at, registration, collect_from)
        values (nextval('lot_number_seq'), 'sold', 'One sold for a value', 'cars', 'ute', {{year}}, {{km}}, '{{make}}', 'Roamer', 'QLD', 'Rocklea', '4106', 1, {{price}}, {{price}}, 'auction', '{{seller}}', 'private',
            '{"pay_mode": "direct"}'::jsonb, now() - interval '30 days', now() - interval '30 days', now() - interval '10 days', 'unregistered', 'seller');
        set session_replication_role = origin;
        """);

    [Fact]
    public async Task WhatOnesLikeItHaveSoldForForAnyone()
    {
        await OffAsync();
        var make = $"Valmark{Guid.NewGuid().ToString("N")[..6]}";
        var seller = await MemberAsync("val.seller");
        foreach (var (year, km, price) in new[] { (2017, 95_000, 18_000), (2018, 90_000, 20_000), (2018, 110_000, 19_000), (2019, 100_000, 22_000), (2020, 80_000, 24_000) }) await SoldAsync(seller.Id, make, year, km, price);
        using var anon = api.CreateClient();

        // the lower, middle and higher prices, with the searches for ones like it, kept an hour; any case, kilometres however they're written
        var res = await anon.GetAsync(At($"/api/value?make={make.ToLowerInvariant()}&model=ROAMER&year=2018&km=100,400%20km"));
        var v = await Json(res);
        Assert.True(res.StatusCode == HttpStatusCode.OK, v.ToJsonString());
        Assert.Equal("near|5|19000|20000|22000", $"{v["how"]}|{v["found"]}|{v["sold"]!["low"]}|{v["sold"]!["mid"]}|{v["sold"]!["high"]}");
        Assert.Equal($"/auctions?cat=cars&make={make.ToLowerInvariant()}&model=ROAMER&ymin=2016&ymax=2020", (string?)v["search"]);
        Assert.EndsWith("&view=closed", (string?)v["closed"], StringComparison.Ordinal);
        Assert.False(v.ContainsKey("words"));
        Assert.Contains("max-age=3600", res.Headers.CacheControl?.ToString() + string.Join(" ", res.Headers.TryGetValues("Surrogate-Control", out var s) ? s : []), StringComparison.Ordinal);

        // too few for a price says how many; nothing without its make, model and year, or for a kind it doesn't price
        v = await Json(await anon.GetAsync(At($"/api/value?cat=cars&make={make}&model=Roamer&year=2009")));
        Assert.Equal("model|0", $"{v["how"]}|{v["found"]}");
        Assert.Null(v["sold"]);
        Assert.Equal($"/auctions?cat=cars&make={make}&model=Roamer&ymin=2005&ymax=2013", (string?)v["search"]);
        Assert.Equal("details", (string?)(await Json(await anon.GetAsync(At($"/api/value?make={make}&year=2018"))))["why"]);
        Assert.Equal("category", (string?)(await Json(await anon.GetAsync(At($"/api/value?cat=car-parts&make={make}&model=Roamer&year=2018"))))["why"]);

        // in the menus once it can price enough, or our team says so; off, there's no page
        async Task<string> OnAsync()
        {
            using var host = api.WithWebHostBuilder((_) => { });
            var on = (await Json(await host.CreateClient().GetAsync(At("/api/app/config"))))["value"]!;
            return $"{on["on"]}|{on["shown"]}|{on["plates"]}".ToLowerInvariant();
        }
        Assert.Equal("true|false|false", await OnAsync());
        await api.Database.RunAsync("insert into health_marks (key, at, value) values ('car_value', now(), '{\"models\": 20}') on conflict (key) do update set value = excluded.value");
        Assert.Equal("true|true|false", await OnAsync());
        await api.Database.RunAsync("update settings set value = value || '{\"on\": false}' where key = 'car_value'");
        Assert.Equal("false|false|false", await OnAsync());
        res = await anon.GetAsync(At($"/api/value?make={make}&model=Roamer&year=2012"));
        Assert.Equal((HttpStatusCode.NotFound, CarValue.Said("off")), (res.StatusCode, (string?)(await Json(res))["error"]));
        await OffAsync();
    }

    [Theory]
    [InlineData("84,400 km", "84000")]
    [InlineData("84500", "85000")]
    [InlineData("300", "1000")]
    [InlineData("0", "1000")]
    [InlineData("1234567", "")]
    [InlineData("about", "")]
    [InlineData(null, "")]
    public void KilometresToTheNearestThousand(string? typed, string asked) => Assert.Equal(asked, Endpoints.ValueEndpoints.RoundKm(typed));

    [Fact]
    public async Task ANumberPlateIsValuedForAMemberWithinTheMonthsMoney()
    {
        await OffAsync();
        var valuer = new FakeValuer();
        using var host = With(valuer);
        var member = await MemberAsync("val.member");
        var other = await MemberAsync("val.other");
        var newer = await MemberAsync("val.new", authenticated: false);
        var finance = await MemberAsync("val.finance", true, "finance");
        using var mine = Client(host, member);
        using var theirs = Client(host, other);
        using var staff = Client(host, finance, staff: true);
        async Task<(HttpStatusCode Status, JsonObject Said)> Ask(HttpClient c, string plate, string state = "QLD", object? km = null)
        {
            var res = await c.PostAsJsonAsync(At("/api/value/plate"), new { plate, state, km });
            Assert.True(res.Headers.CacheControl is { Private: true, NoStore: true });
            return (res.StatusCode, await Json(res));
        }
        async Task<JsonObject> StaffAsync(string action, object body)
        {
            var res = await staff.PostAsJsonAsync(At($"/api/admin/{action}"), body);
            var said = await Json(res);
            Assert.True(res.StatusCode == HttpStatusCode.OK, said.ToJsonString());
            return said;
        }

        // off until a valuer's connected (the clock says so), one's cost is typed and the most to spend in a month; nobody's asked meanwhile
        var (status, said) = await Ask(mine, "ABC123");
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.StartsWith("Valuing by number plate isn't available right now", (string?)said["error"], StringComparison.Ordinal);
        using (var scope = host.Services.CreateScope()) await scope.ServiceProvider.GetRequiredService<PlateValues>().MarkAsync();
        Assert.Equal("costs", await Row("select plate_values_why_off()"));
        var check = (await StaffAsync("vehicle-costs", new { value = "1.5", dry = true }))["check"]!;
        Assert.Equal("1.5", $"{check["costs"]!["value"]}");
        Assert.Equal("costs", await Row("select plate_values_why_off()"));
        await StaffAsync("vehicle-costs", new { value = "1.5", value_month = "6" });
        Assert.Equal("", await Row("select plate_values_why_off()"));
        Assert.Empty(valuer.Asked);
        var on = (await Json(await host.CreateClient().GetAsync(At("/api/app/config"))))["value"]!;
        Assert.Equal("true|true|true", $"{on["on"]}|{on["shown"]}|{on["plates"]}", ignoreCase: true);

        // someone logged in who's authenticated
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.CreateClient().PostAsJsonAsync(At("/api/value/plate"), new { plate = "ABC123", state = "QLD" })).StatusCode);
        using (var c = Client(host, newer))
        {
            (status, said) = await Ask(c, "ABC123");
            Assert.Equal(HttpStatusCode.Forbidden, status);
            Assert.StartsWith("You need to be authenticated first", (string?)said["error"], StringComparison.Ordinal);
        }
        Assert.Equal("Choose the state it's registered in.", (string?)(await Ask(mine, "ABC123", "")).Said["error"]);
        Assert.Empty(valuer.Asked);

        // what it is and what it's worth, with how our own lists name it; the valuer's told the plate, its state and kilometres, and nothing else
        (status, said) = await Ask(mine, "abc 123", "qld", "100,000");
        Assert.Equal(HttpStatusCode.OK, status);
        var v = said["value"]!;
        Assert.Equal("Toyota|HiLux|SR5|2018|38000|42000|46000|100000", $"{v["make"]}|{v["model"]}|{v["variant"]}|{v["year"]}|{v["low"]}|{v["mid"]}|{v["high"]}|{v["km"]}");
        Assert.Equal("""{"cat":"cars","make":"Toyota","model":"HiLux"}""", v["list"]!.ToJsonString());
        Assert.Equal(new ValueAsk("ABC123", "QLD", 100_000), Assert.Single(valuer.Asked));

        // the same one again, by anyone, is said again without asking; one it doesn't know, and one it didn't answer about
        (status, said) = await Ask(theirs, "ABC123", km: 101_000);
        Assert.Equal((HttpStatusCode.OK, true), (status, (bool)said["value"]!["again"]!));
        Assert.Single(valuer.Asked);
        (status, said) = await Ask(mine, "NOTFND");
        Assert.Equal((HttpStatusCode.UnprocessableEntity, CarValue.Said("unknown")), (status, (string?)said["error"]));
        (status, said) = await Ask(mine, "DOWN");
        Assert.Equal((HttpStatusCode.ServiceUnavailable, CarValue.Said("failed")), (status, (string?)said["error"]));
        Assert.Equal("3.0000", await Row("select plate_values_spent()::numeric(8,4)::text"));
        Assert.Equal("The test valuer is down", await Row("select problem from plate_values where status = 'failed'"));

        // three each in 30 days, and never more than the month's money
        Assert.Equal(HttpStatusCode.OK, (await Ask(mine, "CX5CAR")).Status);
        (status, said) = await Ask(mine, "FOURTH");
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.StartsWith("You can value 3 number plates in 30 days", (string?)said["error"], StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.OK, (await Ask(theirs, "FIFTH")).Status);
        var before = valuer.Asked.Count;
        Assert.StartsWith("Valuing by number plate is back at the start of next month", (string?)(await Ask(theirs, "SIXTH")).Said["error"], StringComparison.Ordinal);
        Assert.Equal(before, valuer.Asked.Count);

        // our team's page, and turning it off
        var page = await Json(await staff.GetAsync(At("/api/admin/vehicle-checks")));
        Assert.Equal("spent|6|Fake values", $"{page["value"]!["plates_off"]}|{(double)page["value"]!["spent"]!}|{page["value"]!["mark"]!["supplier"]}");
        said = await StaffAsync("vehicle-switch", new { what = "plates", on = false });
        Assert.Equal("team", (string?)said["page"]!["value"]!["plates_off"]);
        await OffAsync();
    }
}
