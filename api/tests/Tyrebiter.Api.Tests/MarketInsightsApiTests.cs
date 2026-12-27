using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Market insights (migration 141; the reference site's market insights): the market for an Ultimate dealer's store on show and everyone
/// on its team, by what's asked in the address (each filter cleaned by the database), its groups as a spreadsheet, and
/// MyListings' market on each listing of the stock; never kept, and nothing for anyone else.
/// </summary>
[Collection("api")]
public sealed class MarketInsightsApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, bool business = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync(business ? """
            update profiles set details_done = true, first_name = 'Mia', last_name = 'Insight', mobile = $2, mobile_verified = true,
              company_name = 'Mia Motors Pty Ltd', abn = '51824753556', membership = 'business', id_status = 'verified', authenticated_at = now()
            where id = $1
            """ : "update profiles set details_done = true, first_name = 'Tia', last_name = 'Team', mobile = $2, mobile_verified = true where id = $1",
            id, $"0477{Interlocked.Increment(ref mobiles) + 900000:D6}");
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>One of a make's listings, put in as it is once live (or sold), without the publishing triggers so its dates can be set.</summary>
    private async Task<long> PutAsync(Guid seller, string make, string model, string status, int price, int liveDaysAgo, int endedDaysAgo = -30, string state = "QLD")
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        var sold = status == "sold";
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, fuel, state, suburb, postcode, start_price, asking_price, current_bid, sold_price,
              method, seller_id, seller_type, fees, published_at, starts_at, ends_at, show_phone, take, registration, collect_from)
            values ({{id}}, '{{status}}', '{{model}} for the market', 'cars', 'ute', extract(year from now())::int - 3, '{{make}}', '{{model}}', 'Diesel', '{{state}}',
              'Rocklea', '4106', {{(sold ? 30000 : price)}}, {{(sold ? "null" : price.ToString(System.Globalization.CultureInfo.InvariantCulture))}},
              {{(sold ? price : 0)}}, {{(sold ? price.ToString(System.Globalization.CultureInfo.InvariantCulture) : "null")}}, '{{(sold ? "auction" : "classified")}}',
              '{{seller}}', 'private', '{"pay_mode": "direct"}'::jsonb, now() - interval '{{liveDaysAgo}} days', now() - interval '{{liveDaysAgo}} days',
              now() - interval '{{endedDaysAgo}} days', true, 'Tidy, one owner, serviced on time.', 'unregistered', 'seller');
            set session_replication_role = origin;
            """);
        return id;
    }

    [Fact]
    public async Task AnUltimateDealerSeesTheMarketAndEachListingAgainstIt()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/insights"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/insights.csv"))).StatusCode);

        // a member without a business has none: they're told to set up a store
        var nobody = Signed(api.CreateClient(), await MemberAsync("no-store-insights@example.com"), "no-store-insights@example.com");
        var res = await nobody.GetAsync(At("/api/dealer/insights"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store that isn't on show yet, on its own plan: what it would need
        var owner = await MemberAsync("mia-insights@example.com");
        var client = Signed(api.CreateClient(), owner, "mia-insights@example.com");
        var slug = "mia-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Mia Motors" })).StatusCode);
        res = await client.GetAsync(At("/api/dealer/insights"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var page = await Json(res);
        Assert.False((bool)page["can"]!);
        Assert.Equal("store", (string?)page["plan"]);
        Assert.False((bool)page["live"]!);
        Assert.Equal("ultimate", (string?)Assert.Single(page["levels"]!.AsArray()));
        Assert.Null(page["now"]);
        res = await client.GetAsync(At("/api/dealer/insights.csv"));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("market_insights:market insights come with the Ultimate dealer package, while your store's on show").Text,
            (string?)(await Json(res))["error"]);

        // with an Ultimate package and the store on show: the market, by what's asked
        await api.Database.RunAsync("update stores set approval = 'approved', status = 'active', paid_until = now() + interval '20 days', state = 'QLD' where slug = $1", slug);
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) select id, 'ultimate', 20 from stores where slug = $1
              on conflict (store_id) do update set plan = 'ultimate', listing_limit = 20
            """, slug);
        var make = "Insight" + Guid.NewGuid().ToString("N")[..6];
        var seller = await MemberAsync($"oz-{make.ToLowerInvariant()}@example.com", business: false);
        for (var i = 1; i <= 6; i++) await PutAsync(seller, make, "Ranger", "live", 40000 + i * 100, i);
        for (var i = 1; i <= 5; i++) await PutAsync(seller, make, "Ranger", "sold", 41000, 30, 10);
        var mine = await PutAsync(owner, make, "Ranger", "live", 45000, 50);
        Assert.NotNull(await api.Database.RunAsync("select market_months_fill((now() at time zone 'Australia/Brisbane')::date)::text"));

        res = await client.GetAsync(At($"/api/dealer/insights?make={make}&state=all&months=24&age=9&seller=dealer"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        page = await Json(res);
        Assert.True((bool)page["can"]!);
        Assert.Equal("ultimate", (string?)page["plan"]);
        Assert.Equal("cars", (string?)page["filters"]!["cat"]);
        Assert.Equal(make.ToLowerInvariant(), (string?)page["filters"]!["make"]);
        Assert.Equal("", (string?)page["filters"]!["state"]);
        Assert.Equal(24, (int)page["filters"]!["months"]!);
        Assert.Null(page["filters"]!["age"]);
        Assert.Equal("", (string?)page["filters"]!["seller"]);
        Assert.Equal("QLD", (string?)page["store_state"]);
        Assert.Equal("model", (string?)page["by"]);
        Assert.Equal(7, (int)page["now"]!["for_sale"]!);
        Assert.Equal(5, (int)page["now"]!["sold"]!);
        Assert.Equal(20m, (decimal)page["now"]!["days"]!);
        Assert.Equal(84m, (decimal)page["now"]!["supply"]!);
        var ranger = Assert.Single(page["selling"]!.AsArray())!.AsObject();
        Assert.Equal($"{make.ToLowerInvariant()}|ranger", (string?)ranger["key"]);
        Assert.Equal(1, (int)ranger["yours"]!);
        Assert.Equal(1, (int)page["you"]!["for_sale"]!);
        // a state not asked for is the store's own; the business's own listing is in Queensland, as the others are
        page = await Json(await client.GetAsync(At($"/api/dealer/insights?make={make}")));
        Assert.Equal("QLD", (string?)page["filters"]!["state"]);
        Assert.Equal(12, (int)page["filters"]!["months"]!);

        // the groups as a spreadsheet: the database's own cells
        res = await client.GetAsync(At($"/api/dealer/insights.csv?make={make}&state=all"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("text/csv", res.Content.Headers.ContentType!.MediaType);
        Assert.StartsWith("attachment; filename=\"tyrebiter-market-cars-", res.Content.Headers.ContentDisposition!.ToString(), StringComparison.Ordinal);
        var csv = await res.Content.ReadAsStringAsync();
        Assert.StartsWith("Make,Model,For sale,Sold (last 60 days),Average days to sell,Days supply,Average price sold,Average asking price,Average days online", csv, StringComparison.Ordinal);
        Assert.Contains($"{make},Ranger,7,5,20,84,41000,", csv, StringComparison.Ordinal);

        // MyListings: the business's listing against the similar ones for sale (itself left out) and how quickly they sold
        var stock = (await Json(await client.GetAsync(At("/api/dealer/stock?days=30"))))["stock"]!.AsArray();
        var market = stock.Single(r => (long)r!["id"]! == mine)!["market"]!.AsObject();
        Assert.True((bool)market["now"]!);
        Assert.Equal(6, (int)market["similar"]!);
        Assert.Equal(40350m, (decimal)market["asking"]!);
        Assert.Equal(5, (int)market["sold"]!);
        Assert.Equal(20m, (decimal)market["days"]!);
        Assert.Equal(84m, (decimal)market["supply"]!);
        res = await client.GetAsync(At("/api/dealer/stock.csv?days=30"));
        Assert.Contains($"{mine},,Ranger for the market,Live,Asking price,45000,50,", await res.Content.ReadAsStringAsync(), StringComparison.Ordinal);

        // everyone on the business's team sees it (every role has the reports), and nobody else
        var tiaEmail = $"tia-{make.ToLowerInvariant()}@example.com";
        var tia = await MemberAsync(tiaEmail, business: false);
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at) select id, $2, $3, 'stock', 'active', now() from stores where slug = $1
            """, slug, tiaEmail, tia);
        var team = Signed(api.CreateClient(), tia, tiaEmail);
        page = await Json(await team.GetAsync(At($"/api/dealer/insights?make={make}&state=all")));
        Assert.True((bool)page["can"]!);
        Assert.Equal(7, (int)page["now"]!["for_sale"]!);
        Assert.Equal(HttpStatusCode.OK, (await team.GetAsync(At($"/api/dealer/insights.csv?make={make}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await nobody.GetAsync(At("/api/dealer/insights.csv"))).StatusCode);
    }
}
