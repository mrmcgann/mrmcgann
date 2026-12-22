using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Other locations (migration 109), "Explore our ranges at other locations" on a Trade Me Motors dealer's Micro-Site: a
/// business's stores link up as a group by agreement, asked by the other store's page address and accepted by its owner
/// or a manager, and each store's page lists the group's others on show, by name, with their logo's address. Refused in
/// the database's words; each page in the group shows the change at once here (this server's copy forgets it); its sales
/// people can't; our team takes a store out, saying why.
/// </summary>
[Collection("api")]
public sealed class LocationsApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email, string aal = "aal1")
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Yards', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A business's store on show, with its logo, and its id.</summary>
    private async Task<long> StoreAsync(Guid owner, string slug, string name, string suburb) =>
        (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, logo_path, approval, status, paid_until)
            values ($1, $2, $3, $4, 'QLD', $1 || '/logo.png', 'approved', 'active', now() + interval '30 days') returning id
            """, owner, slug, name, suburb))!;

    private static Task<HttpResponseMessage> Post(HttpClient client, object body) => client.PostAsJsonAsync(At("/api/dealer/locations"), body);

    /// <summary>A store's page as the public reads it (this server's copy as it is: never forgotten here).</summary>
    private static async Task<JsonArray> ListedAsync(HttpClient anon, string slug) => (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["locations"]!.AsArray();

    [Fact]
    public async Task ABusinessLinksItsStoresAndEachPageListsTheOthers()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/locations"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(anon, new { op = "leave" })).StatusCode);

        // a member without a store has no locations
        var buyerId = await MemberAsync("yards-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "yards-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/locations"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, await Error(res));

        // two locations of one business, each a store of its own, and another business's store
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (wacolSlug, yatalaSlug, coastSlug) = ($"stella-{tag}", $"stella-yatala-{tag}", $"coast-{tag}");
        var wacolId = await MemberAsync($"yards-wacol-{tag}@example.com", "Stella");
        var wacol = Signed(api.CreateClient(), wacolId, $"yards-wacol-{tag}@example.com");
        var yatalaId = await MemberAsync($"yards-yatala-{tag}@example.com", "Yasmin");
        var yatala = Signed(api.CreateClient(), yatalaId, $"yards-yatala-{tag}@example.com");
        var coastId = await MemberAsync($"yards-coast-{tag}@example.com", "Cody");
        var coast = Signed(api.CreateClient(), coastId, $"yards-coast-{tag}@example.com");
        await StoreAsync(wacolId, wacolSlug, "Stella Motors", "Wacol");
        await StoreAsync(yatalaId, yatalaSlug, "Stella Motors Yatala", "Yatala");
        var coastStore = await StoreAsync(coastId, coastSlug, "Coast Utes", "Caloundra");

        res = await wacol.GetAsync(At("/api/dealer/locations"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var s = await Json(res);
        Assert.Equal((20, 0, 0, 0, true), ((int)s["max"]!, s["group"]!.AsArray().Count, s["asked"]!.AsArray().Count, s["waiting"]!.AsArray().Count, (bool)s["store"]!["live"]!));

        // refused in the database's words, or the API's when what's sent isn't an ask
        foreach (var (body, words) in new (object Body, string Words)[]
        {
            (new { op = "ask", store = "" }, "Enter the address of the other store's page."),
            (new { op = "ask", store = "https://tyrebiter.example/stores/" }, "Enter the address of the other store's page."),
            (new { op = "ask", store = $"no-such-store-{tag}" }, "There's no store on show at that address."),
            (new { op = "ask", store = wacolSlug }, "That's your own store."),
            (new { op = "cancel" }, "Choose the ask."),
            (new { op = "answer", id = 1 }, "Accept or decline it."),
            (new { op = "answer", id = 1, accept = "yes" }, "Accept or decline it."),
            (new { op = "leave" }, "Your store isn't linked with other locations."),
            (new { op = "other" }, "Unknown request."),
        })
        {
            res = await Post(wacol, body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(words, await Error(res));
        }

        // asked by its page's address as copied from the browser; the store asked sees it
        res = await Post(wacol, new { op = "ask", store = $"https://www.tyrebiter.com.au/stores/{yatalaSlug}?cat=trucks" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(yatalaSlug, (string?)(await Json(res))["asked"]![0]!["slug"]);
        var waiting = (await Json(await yatala.GetAsync(At("/api/dealer/locations"))))["waiting"]!.AsArray().Single()!;
        Assert.Equal(("Stella Motors", wacolSlug), ((string?)waiting["name"], (string?)waiting["slug"]));
        Assert.Equal("seller|/dealer/locations", (string?)await api.Database.RunAsync(
            "select kind || '|' || link from notifications where user_id = $1 and title = 'Stella Motors would like to link your stores'", yatalaId));

        // the pages as this server has them (none listed yet), then accepted: each lists the other, straight away
        Assert.Empty(await ListedAsync(anon, wacolSlug));
        Assert.Empty(await ListedAsync(anon, yatalaSlug));
        res = await Post(yatala, new { op = "answer", id = (long)waiting["id"]!, accept = true });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(2, (await Json(res))["group"]!.AsArray().Count);
        var listed = (await ListedAsync(anon, wacolSlug)).Single()!;
        Assert.Equal(("Stella Motors Yatala", yatalaSlug, "Yatala", "QLD", 0), ((string?)listed["name"], (string?)listed["slug"], (string?)listed["suburb"],
            (string?)listed["state"], (int)listed["listings"]!));
        Assert.Equal($"https://photos.example/storage/store-images/{yatalaId}/logo.png", (string?)listed["logo_url"]);
        Assert.Equal(wacolSlug, (string?)(await ListedAsync(anon, yatalaSlug)).Single()!["slug"]);

        // a manager reads them; its sales people can't
        var managerId = await MemberAsync($"yards-max-{tag}@example.com", "Max");
        var manager = Signed(api.CreateClient(), managerId, $"yards-max-{tag}@example.com");
        var salesId = await MemberAsync($"yards-sal-{tag}@example.com", "Sal");
        var sales = Signed(api.CreateClient(), salesId, $"yards-sal-{tag}@example.com");
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at)
            select id, $2, $3, 'manager', 'active', now() from stores where owner_id = $1
            union all select id, $4, $5, 'sales', 'active', now() from stores where owner_id = $1
            """, wacolId, $"yards-max-{tag}@example.com", managerId, $"yards-sal-{tag}@example.com", salesId);
        Assert.Equal(2, (await Json(await manager.GetAsync(At("/api/dealer/locations"))))["group"]!.AsArray().Count);
        res = await sales.GetAsync(At("/api/dealer/locations"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("dealer_right:only the business's owner or a manager can change its settings").Text, await Error(res));
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(sales, new { op = "leave" })).StatusCode);

        // groups never merge; leaving takes a store off every page in the group at once
        res = await Post(coast, new { op = "ask", store = wacolSlug });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var coastAsk = (long)(await Json(res))["asked"]![0]!["id"]!;
        res = await Post(yatala, new { op = "leave" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty((await Json(res))["group"]!.AsArray());
        Assert.Empty(await ListedAsync(anon, wacolSlug));
        Assert.Empty(await ListedAsync(anon, yatalaSlug));

        // staff: an admin past two-step sign-in, taken off the team again at the end (staff alerts reach the first 20 only)
        res = await Post(manager, new { op = "answer", id = coastAsk, accept = true });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(coastSlug, (string?)(await ListedAsync(anon, wacolSlug)).Single()!["slug"]);
        var staffId = await MemberAsync($"yards-staff-{tag}@example.com", "Sam");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        using var staff = Signed(api.CreateClient(), staffId, $"yards-staff-{tag}@example.com", "aal2");
        const string why = "Coast Utes isn't one of Stella Motors's yards";
        try
        {
            var row = (await Json(await staff.GetAsync(At("/api/admin/stores"))))["rows"]!.AsArray().Single((x) => (long)x!["id"]! == coastStore)!;
            Assert.Equal("Stella Motors", (string?)row["locations"]!.AsArray().Single()!["name"]);
            Assert.Equal(HttpStatusCode.Forbidden, (await wacol.PostAsJsonAsync(At("/api/admin/location-out"), new { id = coastStore, note = why })).StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/location-out"), new { id = coastStore, note = "no" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, await Error(res));
            res = await staff.PostAsJsonAsync(At("/api/admin/location-out"), new { id = coastStore, note = why });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(AdminActions.Word("locationOut"), (string?)(await Json(res))["note"]);
            Assert.Empty(await ListedAsync(anon, wacolSlug));
            Assert.Empty(await ListedAsync(anon, coastSlug));
            var removed = (await Json(await coast.GetAsync(At("/api/dealer/locations"))))["removed"]!;
            Assert.Equal(why, (string?)removed["why"]);
            Assert.Equal("That store isn't linked with other locations.", await Error(await staff.PostAsJsonAsync(At("/api/admin/location-out"), new { id = coastStore, note = why })));
            Assert.Equal($"location-out|id:{coastStore}|ok", (string?)await api.Database.RunAsync(
                "select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 and outcome = 'ok' order by id desc limit 1", staffId));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("""
                delete from outbox where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, $"yards-staff-{tag}@example.com", staffId.ToString());
            await api.Database.RunAsync("""
                delete from notifications where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, $"yards-staff-{tag}@example.com", staffId.ToString());
        }
    }
}
