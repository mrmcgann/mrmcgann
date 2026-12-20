using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The dealer dashboard (migration 76): a business's own numbers for 7, 14, 30 or 90 days (the dashboard, the stock with
/// each listing's cover photo, the market) and its stock as a spreadsheet, only for a member with a store, never kept.
/// </summary>
[Collection("api")]
public sealed class DealerDashboardApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Dan', last_name = 'Dash', mobile = $2, mobile_verified = true,
              company_name = 'Dash Floats Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 800000:D6}");
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A live asking-price listing of the seller's, up for a few days (put in as it is once live).</summary>
    private async Task<long> LiveAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, show_phone, take, registration, collect_from, cover_path)
            values ({{id}}, 'live', '2018 Bloomfield Statesman', 'horse-floats', 'two-horse', 2018, 'Bloomfield', 'Statesman', 'QLD', 'Rocklea', '4106', 15000, 15000,
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', true,
              'Two horse float, tidy, new tyres.', 'unregistered', 'seller', 'floats/one.jpg');
            set session_replication_role = origin;
            """);
        return id;
    }

    [Fact]
    public async Task ABusinessReadsItsOwnNumbersStockAndMarket()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/dashboard"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/stock.csv"))).StatusCode);

        // a member without a store has no dashboard: they're told to set one up
        var nobody = Signed(api.CreateClient(), await MemberAsync("no-store-dash@example.com"), "no-store-dash@example.com");
        var res = await nobody.GetAsync(At("/api/dealer/dashboard"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store (any plan, approved or not), one live listing, seen once
        var owner = await MemberAsync("dash-floats@example.com");
        var client = Signed(api.CreateClient(), owner, "dash-floats@example.com");
        var slug = "dash-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Dash Floats" })).StatusCode);
        var lot = await LiveAsync(owner);
        Assert.Equal(HttpStatusCode.NoContent, (await anon.PostAsync(At($"/api/lots/{lot}/view"), null)).StatusCode);

        res = await client.GetAsync(At("/api/dealer/dashboard?days=7"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var dash = await Json(res);
        Assert.Equal(7, (int)dash["period"]!["days"]!);
        Assert.Equal(7, dash["daily"]!.AsArray().Count);
        Assert.Equal(1, (int)dash["totals"]!["views"]!);
        Assert.Equal(1, (int)dash["daily"]![6]!["views"]!);
        Assert.Equal("Dash Floats", (string?)dash["store"]!["name"]);
        Assert.Equal("store", (string?)dash["store"]!["plan"]);
        Assert.Equal(1, (int)dash["stock"]!["live"]!);
        // 30 days when it isn't said; only 7, 14, 30 or 90
        Assert.Equal(30, (int)(await Json(await client.GetAsync(At("/api/dealer/dashboard"))))["period"]!["days"]!);
        res = await client.GetAsync(At("/api/dealer/dashboard?days=8"));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("dealer_days").Text, (string?)(await Json(res))["error"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync(At("/api/dealer/stock?days=often"))).StatusCode);

        // the stock: each listing with its numbers and its cover photo's address, as a card has
        var stock = (await Json(await client.GetAsync(At("/api/dealer/stock?days=7"))))["stock"]!.AsArray();
        var row = Assert.Single(stock)!.AsObject();
        Assert.Equal(lot, (long)row["id"]!);
        Assert.Equal(1, (int)row["views"]!);
        Assert.Equal(5, (int)row["age"]!);
        Assert.Equal("https://photos.example/storage/lot-photos/floats/one.jpg", (string?)row["cover_url"]);
        Assert.Null((string?)row["rating"]!["is"]);
        Assert.Equal("few", (string?)row["rating"]!["why"]);

        // the market around it
        var market = await Json(await client.GetAsync(At("/api/dealer/market?days=30")));
        Assert.Equal("horse-floats", (string?)Assert.Single(market["categories"]!.AsArray()));
        Assert.Equal(0, (int)market["sell"]!["sold"]!);
        Assert.NotNull(market["searches"]);
        Assert.NotNull(market["makes"]);
        Assert.NotNull(market["bands"]);

        // the stock as a spreadsheet: the database's own cells
        res = await client.GetAsync(At("/api/dealer/stock.csv?days=7"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("text/csv", res.Content.Headers.ContentType!.MediaType);
        Assert.StartsWith("attachment; filename=\"tyrebiter-stock-", res.Content.Headers.ContentDisposition!.ToString(), StringComparison.Ordinal);
        var csv = await res.Content.ReadAsStringAsync();
        Assert.StartsWith("Listing,Stock number,Title,Status,How it's sold,Price,Days listed,Views (last 7 days)", csv, StringComparison.Ordinal);
        Assert.Contains($"{lot},,2018 Bloomfield Statesman,Live,Asking price,15000,5,1,", csv, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await nobody.GetAsync(At("/api/dealer/stock.csv"))).StatusCode);

        // the member's own answer says they have a store (the dashboard's menu item)
        var me = await Json(await client.GetAsync(At("/api/me")));
        Assert.True((bool)me["profile"]!["has_store"]!);
    }
}
