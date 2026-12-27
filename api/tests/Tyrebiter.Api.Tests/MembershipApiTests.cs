using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Personal and business memberships (migration 87), the reference site's two kinds: chosen as someone joins (the details step
/// takes a business's name, ABN and GST), switched to from personal on the account page (for good, with the member's
/// word), kept up to date by a business; and our team's change, with the member told why.
/// </summary>
[Collection("api")]
public sealed class MembershipApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false, bool details = true)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = $4, first_name = 'Mel', last_name = 'Member', mobile = $2, mobile_verified = true,
              authenticated_at = now(), role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 600000:D6}", admin, details);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static Dictionary<string, object?> Details(object? extra = null)
    {
        var d = new Dictionary<string, object?>
        {
            ["first_name"] = "Mel", ["last_name"] = "Member", ["dob"] = "1985-04-02", ["mobile"] = "0491570110", ["street"] = "4 Ipswich Road",
            ["suburb"] = "Wacol", ["state"] = "QLD", ["postcode"] = "4076", ["intent"] = "sell",
        };
        if (extra is not null) foreach (var p in extra.GetType().GetProperties()) d[p.Name] = p.GetValue(extra);
        return d;
    }

    private async Task<string?> MembershipAsync(Guid id) =>
        (string?)await api.Database.RunAsync("select concat_ws('|', membership, coalesce(company_name, '-'), coalesce(abn, '-'), gst_registered, business_since is not null) from profiles where id = $1", id);

    [Fact]
    public async Task JoiningAsABusinessGivesItsDetailsAndItIsABusinessForGood()
    {
        var (id, email) = await MemberAsync("ms.join", details: false);
        using var client = Client(api, id, email);

        // each business field's problem comes back against it, in the database's own words, and nothing is saved
        var bad = await Post(client, "/api/profile", Details(new { membership = "business", company = " M ", abn = "12 345 678 901" }));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var errors = (await Json(bad))["errors"]!;
        Assert.Equal((AccountEndpoints.MembershipWord("name"), AccountEndpoints.MembershipWord("abn")), ((string?)errors["company"], (string?)errors["abn"]));
        Assert.Equal("That ABN doesn't look right. Check the 11 digits against the ABN Lookup site.", (string?)errors["abn"]);
        errors = (await Json(await Post(client, "/api/profile", Details(new { membership = "business", company = "Mel's Wrecking", gst = true }))))["errors"]!;
        Assert.Equal("Add your ABN: a business registered for GST has one.", (string?)errors["abn"]);
        Assert.Equal("personal|-|-|f|f", await MembershipAsync(id));
        Assert.False((bool)(await api.Database.RunAsync("select details_done from profiles where id = $1", id))!);

        // joined as a business: its details tidied, for good
        var ok = await Post(client, "/api/profile", Details(new { membership = "business", company = "  Mel's   Wrecking Pty Ltd ", abn = "51 824 753 556", gst = true }));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("business|Mel's Wrecking Pty Ltd|51824753556|t|t", await MembershipAsync(id));
        var me = await Json(await client.GetAsync(new Uri("/api/me", UriKind.Relative)));
        Assert.Equal(("business", "Mel's Wrecking Pty Ltd"), ((string?)me["profile"]!["membership"], (string?)me["profile"]!["company_name"]));

        // updating its details later from the same form keeps it a business (asking for personal changes nothing)
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/profile", Details(new { membership = "personal", company = "Mel's Wrecking", abn = "" }))).StatusCode);
        Assert.Equal("business|Mel's Wrecking|-|f|t", await MembershipAsync(id));
        // and a member who joins as a person stays personal
        var (plain, plainEmail) = await MemberAsync("ms.plain", details: false);
        using var plainClient = Client(api, plain, plainEmail);
        Assert.Equal(HttpStatusCode.OK, (await Post(plainClient, "/api/profile", Details())).StatusCode);
        Assert.Equal("personal|-|-|f|f", await MembershipAsync(plain));
    }

    [Fact]
    public async Task APersonalMemberSwitchesToBusinessOnlyWithTheirWord()
    {
        var (id, email) = await MemberAsync("ms.switch");
        using var client = Client(api, id, email);

        // nothing sent changes nothing; a business name without their word is refused (the old business details form)
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/account/business", new { company = "", abn = "" })).StatusCode);
        var refused = await Post(client, "/api/account/business", new { company = "Mel Motors", abn = "51824753556" });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("Tick the box to switch: a business membership can't be changed back to personal.", (string?)(await Json(refused))["error"]);
        Assert.Equal("personal|-|-|f|f", await MembershipAsync(id));

        var switched = await Json(await Post(client, "/api/account/business", new { company = "Mel Motors", abn = "51 824 753 556", gst = false, @switch = true }));
        Assert.Equal(("business", "Mel Motors"), ((string?)switched["business"]!["membership"], (string?)switched["business"]!["company_name"]));
        Assert.Equal("business|Mel Motors|51824753556|f|t", await MembershipAsync(id));

        // a business keeps its details up to date, never without a name
        var noName = await Post(client, "/api/account/business", new { company = " ", abn = "" });
        Assert.Equal("Enter your business's name.", (string?)(await Json(noName))["error"]);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/account/business", new { company = "Mel Motors Pty Ltd", abn = "51824753556", gst = true })).StatusCode);
        Assert.Equal("business|Mel Motors Pty Ltd|51824753556|t|t", await MembershipAsync(id));
    }

    [Fact]
    public async Task StaffChangeAMembershipAndTheMemberIsToldWhy()
    {
        var (admin, adminEmail) = await MemberAsync("ms.admin", admin: true);
        var (id, email) = await MemberAsync("ms.trader");
        using var staff = Client(api, admin, adminEmail, staff: true);
        using var mine = Client(api, id, email);

        Assert.Equal(HttpStatusCode.Forbidden, (await Post(mine, "/api/admin/membership", new { userId = id, to = "business", why = "Selling many utes" })).StatusCode);
        Assert.Equal("Say why, in a few words.", (string?)(await Json(await Post(staff, "/api/admin/membership", new { userId = id, to = "business", why = "no" })))["error"]);
        Assert.Equal(HttpStatusCode.OK, (await Post(staff, "/api/admin/membership", new { userId = id, to = "business", why = "Selling utes bought to resell" })).StatusCode);
        Assert.Equal("business|-|-|f|t", await MembershipAsync(id));
        Assert.Equal(1L, await api.Database.RunAsync("""
            select count(*) from notifications where user_id = $1 and title = 'Your membership is now a business membership' and body like '%Selling utes bought to resell%'
            """, id));
        Assert.Equal("It's a business membership already.", (string?)(await Json(await Post(staff, "/api/admin/membership", new { userId = id, to = "business", why = "Again, please" })))["error"]);

        // the members page shows it
        var rows = (await Json(await staff.GetAsync(new Uri($"/api/admin/members?q={Uri.EscapeDataString(email)}", UriKind.Relative))))["rows"]!.AsArray();
        Assert.Equal("business", (string?)rows.Single()!["membership"]);

        // back to personal: it was a mistake and nothing was sold as a business
        Assert.Equal(HttpStatusCode.OK, (await Post(staff, "/api/admin/membership", new { userId = id, to = "personal", why = "Chose business by mistake" })).StatusCode);
        Assert.Equal("personal|-|-|f|f", await MembershipAsync(id));
        // in the admin log: each change, and each refusal
        Assert.Equal("ok,ok", (string?)await api.Database.RunAsync(
            "select string_agg(outcome, ',' order by id) from admin_audit where action = 'membership' and target = $1 and actor = $2 and outcome = 'ok'", $"userId:{id}", admin));
        Assert.True((long)(await api.Database.RunAsync(
            "select count(*) from admin_audit where action = 'membership' and target = $1 and actor = $2 and outcome <> 'ok'", $"userId:{id}", admin))! >= 2);
    }
}
