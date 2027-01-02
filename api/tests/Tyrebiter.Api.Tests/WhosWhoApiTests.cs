using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Who's who (build 29; migration 185): members' names, their businesses' and their stores' go in what we send to other people, so nobody's says
/// it's us, or is a warning with a number to ring. A store our team has looked at keeps the name they looked at until they change it.
/// </summary>
[Collection("api")]
public sealed class WhosWhoApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private HttpClient Signed(Guid user, string email, string aal = "aal1")
    {
        var client = api.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string? first = null)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        if (first is not null)
            await api.Database.RunAsync("update profiles set details_done = true, first_name = $2, last_name = 'Who', id_status = 'verified', authenticated_at = now(), company_name = $2 || ' Motors Pty Ltd', abn = '51824753556' where id = $1", id, first);
        return id;
    }

    [Fact]
    public async Task AMembersNameIsANameAndNeverOurs()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var id = await MemberAsync($"who-{tag}@example.com");
        var client = Signed(id, $"who-{tag}@example.com");
        var form = new Dictionary<string, object>
        {
            ["first_name"] = "Tyrebiter Security", ["last_name"] = "Ring 0412 345 678", ["dob"] = "1990-05-12", ["mobile"] = "0412 345 678", ["street"] = new string('x', 121),
            ["suburb"] = "Penrith", ["state"] = "NSW", ["postcode"] = "2750", ["intent"] = "buy", ["membership"] = "business", ["company"] = "www.verify-me.example", ["abn"] = "51824753556",
        };
        var errors = (await Json(await client.PostAsJsonAsync(At("/api/profile"), form)))["errors"]!.AsObject();
        Assert.Equal("That name is kept for Tyrebiter's own team.", (string?)errors["first_name"]);
        Assert.Equal("Use your own name: letters, spaces, hyphens and apostrophes.", (string?)errors["last_name"]);
        Assert.Equal("Keep it to 120 characters.", (string?)errors["street"]);
        Assert.Equal("A business's name can't have a web address, an email address or a phone number in it.", (string?)errors["company"]);
        Assert.Equal(4, errors.Count);

        (form["first_name"], form["last_name"], form["street"], form["company"]) = ("  Nora \n Jane ", "O'Brien-Smith", "12 Mulgoa\nRoad", "Nora's Utes (QLD) Pty Ltd");
        Assert.True((bool)(await Json(await client.PostAsJsonAsync(At("/api/profile"), form)))["ok"]!);
        Assert.Equal("Nora Jane|O'Brien-Smith|12 Mulgoa Road|Nora's Utes (QLD) Pty Ltd", (string?)await api.Database.RunAsync(
            "select concat_ws('|', first_name, last_name, street, company_name) from profiles where id = $1", id));
        // and the business's own details, and the name she goes by
        Assert.Equal("That name is kept for Tyrebiter.", await Error(await client.PostAsJsonAsync(At("/api/account/business"), new { company = "Tyre-Biter Support", abn = "51824753556", gst = false })));
        Assert.Equal("That name is kept for Tyrebiter's own team.", await Error(await client.PostAsJsonAsync(At("/api/member-name"), new { name = "Tyreb1ter.hq" })));
    }

    [Fact]
    public async Task AStoreKeepsTheNameOurTeamLookedAt()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var (slug, email) = ($"named-{tag}", $"named-{tag}@example.com");
        var owner = await MemberAsync(email, "Wes");
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, street, suburb, state, postcode, approval, status, paid_until)
            values ($1, $2, 'Westside Utes', '21 Quarry Rd', 'Yatala', 'QLD', '4207', 'approved', 'active', now() + interval '30 days') returning id
            """, owner, slug))!;
        var (wes, anon) = (Signed(owner, email), api.CreateClient());
        object Saved(string name) => new { name, slug, tagline = "Utes and trucks", about = "", colour = "#1D1D1F", suburb = "Yatala", state = "QLD" };
        Assert.Equal("Westside Utes", (string?)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["name"]);
        Assert.Equal("Our team looked at your store's name when it was approved, so write to us from Contact us with the new one and we'll change it.",
            await Error(await wes.PostAsJsonAsync(At("/api/stores"), Saved("Northshore Toyota"))));
        Assert.Equal("That name is kept for Tyrebiter.", await Error(await wes.PostAsJsonAsync(At("/api/stores"), Saved("Tyrebiter Support"))));
        Assert.Equal(HttpStatusCode.OK, (await wes.PostAsJsonAsync(At("/api/stores"), Saved("WESTSIDE Utes"))).StatusCode);

        var named = "Namer" + Made.Letters(tag);
        var staffId = await MemberAsync($"namer-{tag}@example.com", named);
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        try
        {
            var staff = Signed(staffId, $"namer-{tag}@example.com", "aal2");
            Assert.Equal("That's its name already.", await Error(await staff.PostAsJsonAsync(At("/api/admin/store-name"), new { id = store, name = "WESTSIDE Utes" })));
            Assert.Equal("The store's name is 2 to 60 characters.", await Error(await staff.PostAsJsonAsync(At("/api/admin/store-name"), new { id = store })));
            var res = await staff.PostAsJsonAsync(At("/api/admin/store-name"), new { id = store, name = "Westside Commercials" });
            Assert.Equal(AdminActions.Word("storeNamed"), (string?)(await Json(res))["note"]);
            // its page says so at once, and its owner's told
            Assert.Equal("Westside Commercials", (string?)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["name"]);
            Assert.Equal("Your store's name has changed", (string?)await api.Database.RunAsync("select title from notifications where user_id = $1 order by created_at desc limit 1", owner));
            Assert.Equal(HttpStatusCode.Forbidden, (await wes.PostAsJsonAsync(At("/api/admin/store-name"), new { id = store, name = "Mine" })).StatusCode);
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("delete from outbox where kind = 'health' and title in ('New admin: ' || $1 || ' Who', 'Admin removed: ' || $1 || ' Who')", named);
            await api.Database.RunAsync("delete from notifications where kind = 'health' and title in ('New admin: ' || $1 || ' Who', 'Admin removed: ' || $1 || ' Who')", named);
        }
    }
}
