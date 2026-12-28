using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Dealer services (migration 107), the reference site's Dealer Services: a business ticks what else it offers (its workshop,
/// parts, trade-ins, finance, warranties, insurance), each with its own page on its website if it likes, on its dealer
/// dashboard; its store page and every one of its listings show them while its store is on show with an Enhanced,
/// Premium or Ultimate dealer package. Refused in the database's words; set by the owner or a manager, never anyone else.
/// </summary>
[Collection("api")]
public sealed class DealerServicesApiTests(ApiFactory api)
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
            update profiles set details_done = true, first_name = $2, last_name = 'Services', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's (the test's own words: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, package)
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Wacol', '4076', 41990, 41990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', 'standard');
            set session_replication_role = origin;
            """);
        return id;
    }

    private async Task<JsonObject> BundleAsync(HttpClient anon, long lot)
    {
        api.Services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        return await Json(await anon.GetAsync(At($"/api/lots/{lot}")));
    }

    private async Task<JsonObject> PageAsync(HttpClient anon, string slug)
    {
        api.Services.GetRequiredService<PublicCache>().Forget($"store:{slug}");
        return await Json(await anon.GetAsync(At($"/api/stores/{slug}")));
    }

    private static string Kinds(JsonNode? list) => string.Join(",", list!.AsArray().Select((s) => (string?)s!["kind"]));

    [Fact]
    public async Task ABusinessShowsItsServicesOnItsStorePageAndListings()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/services"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/dealer/services"), new { services = Array.Empty<object>() })).StatusCode);

        // a member without a store has nothing to set
        var buyerId = await MemberAsync("services-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "services-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/services"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store on show, on a package without them: none to start with
        var ownerId = await MemberAsync("services-stella@example.com", "Stella");
        var owner = Signed(api.CreateClient(), ownerId, "services-stella@example.com");
        var slug = "services-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until) values ($1, $2, 'Stella Motors', 'approved', 'active', now() + interval '30 days')
            """, ownerId, slug);
        await api.Database.RunAsync("insert into store_private (store_id) select id from stores where owner_id = $1 on conflict (store_id) do nothing", ownerId);
        await api.Database.RunAsync("update store_private set plan = 'lite', listing_limit = 10 where store_id = (select id from stores where owner_id = $1)", ownerId);
        var lot = await LiveAsync(ownerId, "2019 Toyota HiLux SR5");
        res = await owner.GetAsync(At("/api/dealer/services"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var s = await Json(res);
        Assert.Equal((0, false, "lite", true), (s["services"]!.AsArray().Count, (bool)s["branded"]!, (string?)s["plan"], (bool)s["store"]!["live"]!));
        Assert.Equal("enhanced,premium,ultimate", string.Join(",", s["levels"]!.AsArray().Select((l) => (string?)l)));

        // refused in the database's words
        foreach (var (body, words) in new (object Body, string Words)[]
        {
            (new { services = new { workshop = true } }, "Your services didn't come through, so try again."),
            (new { other = 1 }, "Your services didn't come through, so try again."),
            (new { services = new object[] { "finance" } }, "Your services didn't come through, so try again."),
            (new { services = new object[] { new { kind = "detailing" } } }, "Choose from the services listed."),
            (new { services = new object[] { new { kind = "finance" }, new { kind = "finance" } } }, "Each service is listed once."),
            (new { services = new object[] { new { kind = "parts", link = "http://stella.example.com.au/parts" } } }, "Start each link with https://, to its page on your own website."),
            (new { services = new object[] { new { kind = "parts", link = "https://stella.example.com.au/" + new string('x', 220) } } }, "Each link is up to 200 characters."),
        })
        {
            res = await owner.PostAsJsonAsync(At("/api/dealer/services"), body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(words, (string?)(await Json(res))["error"]);
        }

        // saved, in the reference site's order, each link its own page or none
        res = await owner.PostAsJsonAsync(At("/api/dealer/services"), new
        {
            services = new object[]
            {
                new { kind = "finance" }, new { kind = "parts", link = "https://stella.example.com.au/parts" },
                new { kind = "workshop", link = " https://stella.example.com.au/service " }, new { kind = "warranties", link = "" },
            },
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        s = await Json(res);
        Assert.Equal("workshop,parts,finance,warranties", Kinds(s["services"]));
        Assert.Equal(("https://stella.example.com.au/service", "https://stella.example.com.au/parts", null, null),
            ((string?)s["services"]![0]!["link"], (string?)s["services"]![1]!["link"], (string?)s["services"]![2]!["link"], (string?)s["services"]![3]!["link"]));

        // on a Lite package they don't show: not on its listing, not on its store page
        var bundle = await BundleAsync(anon, lot);
        Assert.False((bool)bundle["seller"]!["store"]!["branded"]!);
        Assert.Null(bundle["seller"]!["store"]!["services"]);
        Assert.Empty((await PageAsync(anon, slug))["store"]!["services"]!.AsArray());

        // with a Premium package: on every listing, in About the dealer, and on its store page
        await api.Database.RunAsync("update store_private set plan = 'premium' where store_id = (select id from stores where owner_id = $1)", ownerId);
        bundle = await BundleAsync(anon, lot);
        Assert.True((bool)bundle["seller"]!["store"]!["branded"]!);
        Assert.Equal("workshop,parts,finance,warranties", Kinds(bundle["seller"]!["store"]!["services"]));
        Assert.Equal("https://stella.example.com.au/service", (string?)bundle["seller"]!["store"]!["services"]![0]!["link"]);
        Assert.Equal("workshop,parts,finance,warranties", Kinds((await PageAsync(anon, slug))["store"]!["services"]));
        Assert.True((bool)(await Json(await owner.GetAsync(At("/api/dealer/services"))))["branded"]!);

        // a manager on its team changes them; someone on it for stock only can't
        var managerId = await MemberAsync("services-max@example.com", "Max");
        var manager = Signed(api.CreateClient(), managerId, "services-max@example.com");
        var stockId = await MemberAsync("services-sid@example.com", "Sid");
        var stock = Signed(api.CreateClient(), stockId, "services-sid@example.com");
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at)
            select id, 'services-max@example.com', $2, 'manager', 'active', now() from stores where owner_id = $1
            union all select id, 'services-sid@example.com', $3, 'stock', 'active', now() from stores where owner_id = $1
            """, ownerId, managerId, stockId);
        res = await manager.PostAsJsonAsync(At("/api/dealer/services"), new { services = new object[] { new { kind = "trade_ins" }, new { kind = "insurance" } } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("trade_ins,insurance", Kinds((await Json(res))["services"]));
        res = await stock.GetAsync(At("/api/dealer/services"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.StartsWith("Only the business's owner or a manager", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Forbidden, (await stock.PostAsJsonAsync(At("/api/dealer/services"), new { services = Array.Empty<object>() })).StatusCode);
        var said = await api.Database.RunAsync("select count(*)::int from store_activity a join stores s on s.id = a.store_id where s.owner_id = $1 and a.action = 'services'", ownerId);
        Assert.Equal(2, (int)said!);

        // a workshop's repairer licence number (migration 160): where one's needed it's asked for, and it shows with it
        await api.Database.RunAsync("update stores set state = 'NSW' where owner_id = $1", ownerId);
        res = await owner.PostAsJsonAsync(At("/api/dealer/services"), new { services = new object[] { new { kind = "workshop" } } });
        Assert.Equal("A workshop in New South Wales shows its motor vehicle repairer licence number, so add yours.", (string?)(await Json(res))["error"]);
        s = await Json(await owner.PostAsJsonAsync(At("/api/dealer/services"), new { services = new object[] { new { kind = "workshop", licence = " MVRL  54321 " } } }));
        Assert.Equal(("MVRL 54321", "NSW"), ((string?)s["services"]![0]!["licence"], (string?)s["store"]!["state"]));
        Assert.Equal("MVRL 54321", (string?)(await PageAsync(anon, slug))["store"]!["services"]![0]!["licence"]);

        // none takes them all away
        res = await owner.PostAsJsonAsync(At("/api/dealer/services"), new { services = Array.Empty<object>() });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty((await Json(res))["services"]!.AsArray());
        Assert.Empty((await BundleAsync(anon, lot))["seller"]!["store"]!["services"]!.AsArray());
    }
}
