using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Top picks (migration 108), the "Top picks" on a Trade Me Motors dealer's Micro-Site: a business chooses up to 10 of its
/// own live listings, in its own order, on its dealer dashboard; its store's page shows them first as cards, and every
/// listing still under Selling now. Refused in the database's words; chosen by its owner, a manager or its stock person,
/// never its sales people or anyone else.
/// </summary>
[Collection("api")]
public sealed class TopPicksApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Picks', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's (the test's own words: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title, string make, string model, int price)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, package, stock_ref)
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2019, '{{make}}', '{{model}}', 'QLD', 'Wacol', '4076', {{price}}, {{price}}, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', 'standard', 'TP{{id}}');
            set session_replication_role = origin;
            """);
        return id;
    }

    private async Task<JsonObject> PageAsync(HttpClient anon, string slug)
    {
        api.Services.GetRequiredService<PublicCache>().Forget($"store:{slug}");
        return await Json(await anon.GetAsync(At($"/api/stores/{slug}")));
    }

    private static string Ids(JsonNode? list) => string.Join(",", list!.AsArray().Select((n) => n is JsonObject o ? (long)o["id"]! : (long)n!));

    [Fact]
    public async Task ABusinessChoosesTheListingsItsStorePageShowsFirst()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/top-picks"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/dealer/top-picks"), new { picks = Array.Empty<long>() })).StatusCode);

        // a member without a store has nothing to choose
        var buyerId = await MemberAsync("picks-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "picks-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/top-picks"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store on show (any package: every store has them), three listings live, and someone else's
        var ownerId = await MemberAsync("picks-stella@example.com", "Stella");
        var owner = Signed(api.CreateClient(), ownerId, "picks-stella@example.com");
        var slug = "picks-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until) values ($1, $2, 'Stella Motors', 'approved', 'active', now() + interval '30 days')
            """, ownerId, slug);
        await api.Database.RunAsync("insert into store_private (store_id) select id from stores where owner_id = $1 on conflict (store_id) do nothing", ownerId);
        var l1 = await LiveAsync(ownerId, "2019 Toyota HiLux SR5", "Toyota", "HiLux", 41990);
        var l2 = await LiveAsync(ownerId, "2020 Ford Ranger XLT", "Ford", "Ranger", 45990);
        var l3 = await LiveAsync(ownerId, "2021 Isuzu D-Max SX", "Isuzu", "D-Max", 38990);
        var elseId = await MemberAsync("picks-else@example.com", "Elsie");
        var theirs = await LiveAsync(elseId, "2018 Mazda BT-50 XT", "Mazda", "BT-50", 29990);

        res = await owner.GetAsync(At("/api/dealer/top-picks"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var s = await Json(res);
        Assert.Equal((10, 0, true), ((int)s["max"]!, s["picks"]!.AsArray().Count, (bool)s["store"]!["live"]!));
        Assert.Equal(new[] { l1, l2, l3 }, s["listings"]!.AsArray().Select((x) => (long)x!["id"]!).Order().ToArray());
        var first = s["listings"]!.AsArray().First((x) => (long)x!["id"]! == l2)!;
        Assert.Equal(("2020 Ford Ranger XLT", $"TP{l2}", 45990m), ((string?)first["title"], (string?)first["stock_ref"], (decimal)first["price"]!));
        Assert.True(first.AsObject().ContainsKey("cover_url"));

        // refused in the database's words
        foreach (var (body, words) in new (object Body, string Words)[]
        {
            (new { picks = "12" }, "Your top picks didn't come through, so try again."),
            (new { other = 1 }, "Your top picks didn't come through, so try again."),
            (new { picks = new object[] { l1.ToString(System.Globalization.CultureInfo.InvariantCulture) } }, "Your top picks didn't come through, so try again."),
            (new { picks = new object[] { 1.5 } }, "Your top picks didn't come through, so try again."),
            (new { picks = new[] { l1, l2, l1 } }, "Each listing is picked once."),
            (new { picks = Enumerable.Range(1, 11).Select((n) => 900000L + n).ToArray() }, "Choose up to 10 listings."),
            (new { picks = new[] { l1, theirs } }, "Choose from your live listings."),
        })
        {
            res = await owner.PostAsJsonAsync(At("/api/dealer/top-picks"), body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(words, (string?)(await Json(res))["error"]);
        }

        // saved in the order given; its store's page shows them first, as cards, and every listing still under Selling now
        res = await owner.PostAsJsonAsync(At("/api/dealer/top-picks"), new { picks = new[] { l3, l1 } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        s = await Json(res);
        Assert.Equal($"{l3},{l1}", Ids(s["picks"]));
        Assert.Equal(3, s["listings"]!.AsArray().Count);
        var page = await PageAsync(anon, slug);
        Assert.Equal($"{l3},{l1}", Ids(page["picks"]));
        Assert.Equal($"{l3},{l1}", Ids(page["top_picks"]));
        Assert.Equal(3, page["lots"]!.AsArray().Count);
        Assert.False(page["store"]!.AsObject().ContainsKey("top_picks"));
        var card = page["picks"]![0]!;
        Assert.Equal(("2021 Isuzu D-Max SX", "Stella Motors"), ((string?)card["title"], (string?)card["store"]!["name"]));
        Assert.True(card.AsObject().ContainsKey("cover_url"));

        // its stock person changes them; a manager reads them; its sales people can't
        var managerId = await MemberAsync("picks-max@example.com", "Max");
        var manager = Signed(api.CreateClient(), managerId, "picks-max@example.com");
        var stockId = await MemberAsync("picks-sid@example.com", "Sid");
        var stock = Signed(api.CreateClient(), stockId, "picks-sid@example.com");
        var salesId = await MemberAsync("picks-sal@example.com", "Sal");
        var sales = Signed(api.CreateClient(), salesId, "picks-sal@example.com");
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at)
            select id, 'picks-max@example.com', $2, 'manager', 'active', now() from stores where owner_id = $1
            union all select id, 'picks-sid@example.com', $3, 'stock', 'active', now() from stores where owner_id = $1
            union all select id, 'picks-sal@example.com', $4, 'sales', 'active', now() from stores where owner_id = $1
            """, ownerId, managerId, stockId, salesId);
        res = await stock.PostAsJsonAsync(At("/api/dealer/top-picks"), new { picks = new[] { l2 } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal($"{l2}", Ids((await Json(res))["picks"]));
        Assert.Equal($"{l2}", Ids((await PageAsync(anon, slug))["picks"]));
        Assert.Equal($"{l2}", Ids((await Json(await manager.GetAsync(At("/api/dealer/top-picks"))))["picks"]));
        res = await sales.GetAsync(At("/api/dealer/top-picks"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.StartsWith("Your role on this business's team doesn't include", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.PostAsJsonAsync(At("/api/dealer/top-picks"), new { picks = new[] { l1 } })).StatusCode);
        var said = await api.Database.RunAsync("select count(*)::int from store_activity a join stores s on s.id = a.store_id where s.owner_id = $1 and a.action = 'top_picks'", ownerId);
        Assert.Equal(2, (int)said!);

        // none takes them all away
        res = await owner.PostAsJsonAsync(At("/api/dealer/top-picks"), new { picks = Array.Empty<long>() });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty((await Json(res))["picks"]!.AsArray());
        Assert.Empty((await PageAsync(anon, slug))["picks"]!.AsArray());
    }
}
