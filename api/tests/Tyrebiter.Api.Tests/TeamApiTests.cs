using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Team log-ins (migration 80): a business's owner invites its staff by email with a role, they accept with log-ins of
/// their own, and each request checks what their role allows (403 in words when it doesn't): the dashboard is
/// everyone's, the inbox and its questions sales' and managers', stock uploads stock's and managers', the settings and
/// the team the owner's and managers'. Roles change, people are removed or leave, and the activity list says who did what.
/// </summary>
[Collection("api")]
public sealed class TeamApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Team', mobile = $2, mobile_verified = true,
              company_name = $3 || ' Trading Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 900000:D6}", first);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    /// <summary>A member, signed in.</summary>
    private async Task<(Guid Id, string Email, HttpClient Client)> PersonAsync(string who, string first)
    {
        var email = $"team-{who}-{Guid.NewGuid():N}"[..24] + "@example.com";
        var id = await MemberAsync(email, first);
        return (id, email, Signed(api.CreateClient(), id, email));
    }

    [Fact]
    public async Task ABusinessesStaffWorkOnItsDashboardByTheirRoles()
    {
        var anon = api.CreateClient();
        foreach (var path in new[] { "/api/dealer/access", "/api/dealer/team", "/api/account/teams" })
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At(path))).StatusCode);

        // a business with a store on show and a live asking-price listing; Tom, Sue and Kim are members on no team yet
        var owner = await PersonAsync("owner", "Stella");
        var slug = "team-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Stella Team Motors" })).StatusCode);
        await api.Database.RunAsync("update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days' where owner_id = $1", owner.Id);
        var lot = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from)
            values ({{lot}}, 'live', '2019 Toyota HiLux SR5', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', 41990, 41990,
              'classified', '{{owner.Id}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history.', 'unregistered', 'seller');
            set session_replication_role = origin;
            """);
        var tom = await PersonAsync("tom", "Tom");
        var sue = await PersonAsync("sue", "Sue");
        var kim = await PersonAsync("kim", "Kim");
        var res = await tom.Client.GetAsync(At("/api/dealer/access"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, await Error(res));
        var access = await Json(await owner.Client.GetAsync(At("/api/dealer/access")));
        Assert.Equal(("owner", "Stella Team Motors", slug), ((string?)access["role"], (string?)access["name"], (string?)access["slug"]));

        // the owner invites Tom as a manager: he's told by email, sees it in his account and accepts
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "invite", email = tom.Email.ToUpperInvariant(), role = "manager" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var team = await Json(res);
        Assert.Equal((true, tom.Email, "manager"), ((bool)team["manage"]!, (string?)team["invites"]![0]!["email"], (string?)team["invites"]![0]!["role"]));
        Assert.Equal("Join the Stella Team Motors team on Tyrebiter",
            (string?)await api.Database.RunAsync("select title from outbox where user_id = $1 and kind = 'account' and channel = 'email' order by id desc limit 1", tom.Id));
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "invite", email = "not an email", role = "sales" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Enter the email address they log in with, or will sign up with.", await Error(res));
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "promote" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Unknown request.", await Error(res));
        var mine = await Json(await tom.Client.GetAsync(At("/api/account/teams")));
        var invite = mine["invites"]![0]!;
        Assert.Equal(("Stella Team Motors", "manager", "Stella Team"), ((string?)invite["store"]!["name"], (string?)invite["role"], (string?)invite["by"]));
        res = await tom.Client.PostAsJsonAsync(At("/api/account/teams"), new { id = (long)invite["id"]! });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Accept or decline it.", await Error(res));
        mine = await Json(await tom.Client.PostAsJsonAsync(At("/api/account/teams"), new { id = (long)invite["id"]!, accept = true }));
        Assert.Equal(("manager", 0), ((string?)mine["team"]!["role"], mine["invites"]!.AsArray().Count));
        access = await Json(await tom.Client.GetAsync(At("/api/dealer/access")));
        Assert.Equal(("manager", owner.Id.ToString()), ((string?)access["role"], (string?)access["owner"]));

        // the manager invites Sue (sales) and Kim (stock), and they accept
        foreach (var (p, role) in new[] { (sue, "sales"), (kim, "stock") })
        {
            Assert.Equal(HttpStatusCode.OK, (await tom.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "invite", email = p.Email, role })).StatusCode);
            var id = (long)(await Json(await p.Client.GetAsync(At("/api/account/teams"))))["invites"]![0]!["id"]!;
            Assert.Equal(HttpStatusCode.OK, (await p.Client.PostAsJsonAsync(At("/api/account/teams"), new { id, accept = true })).StatusCode);
        }

        // the dashboard is everyone's
        foreach (var p in new[] { tom, sue, kim })
            Assert.Equal(HttpStatusCode.OK, (await p.Client.GetAsync(At("/api/dealer/dashboard"))).StatusCode);
        // the inbox is sales'; stock gets a 403 in words
        Assert.Equal(HttpStatusCode.OK, (await sue.Client.GetAsync(At("/api/dealer/inbox"))).StatusCode);
        res = await kim.Client.GetAsync(At("/api/dealer/inbox"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("Your role on this business's team doesn't include the inbox. Ask its owner or a manager.", await Error(res));
        Assert.Equal(HttpStatusCode.Forbidden, (await kim.Client.GetAsync(At("/api/dealer/inbox.csv"))).StatusCode);
        // stock uploads are stock's (as the business's), never sales'; the feed's key is the owner's and managers'
        res = await kim.Client.GetAsync(At("/api/dealer/stock-upload"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var upload = await Json(res);
        Assert.Equal(("stock", "gst"), ((string?)upload["access"]!["role"], (string?)upload["cant"]));
        res = await sue.Client.GetAsync(At("/api/dealer/stock-upload"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("Your role on this business's team doesn't include stock uploads. Ask its owner or a manager.", await Error(res));
        res = await kim.Client.PostAsJsonAsync(At("/api/dealer/stock-upload"), new { op = "key" });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("Only the business's owner or a manager can change its settings.", await Error(res));
        // the settings are the managers'; saved, the business's page shows them straight away
        Assert.Equal(HttpStatusCode.Forbidden, (await sue.Client.GetAsync(At("/api/dealer/forms"))).StatusCode);
        Assert.False((bool)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["trade_ins"]!);
        res = await tom.Client.PostAsJsonAsync(At("/api/dealer/forms"), new { trade_ins = true, reply = new { on = false } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["store"]!["trade_ins"]!);
        // the team is the owner's and managers' to change
        res = await sue.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "invite", email = "pat@example.com", role = "sales" });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        var seen = await Json(await sue.Client.GetAsync(At("/api/dealer/team")));
        Assert.Equal((false, 3), ((bool)seen["manage"]!, seen["members"]!.AsArray().Count));
        Assert.Null(seen["invites"]);
        Assert.Null(seen["activity"]);

        // a question on the business's listing: sales answers it for the business; stock can't
        await api.Database.RunAsync("insert into lot_questions (lot_id, user_id, question) values ($1, $2, 'Has it had its timing belt done?')", lot, kim.Id);
        var questions = (await Json(await sue.Client.GetAsync(At("/api/dealer/questions"))))["questions"]!.AsArray();
        var question = questions.Single((q) => (string?)q!["question"] == "Has it had its timing belt done?")!;
        Assert.Equal(HttpStatusCode.Forbidden, (await kim.Client.GetAsync(At("/api/dealer/questions"))).StatusCode);
        res = await kim.Client.PostAsJsonAsync(At("/api/dealer/questions"), new { id = (string?)question["id"], answer = "Yes, at 100,000 km." });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        // the business's answer never says its buyers have no refunds or warranty, or that it's sold as is (migration 113)
        res = await sue.Client.PostAsJsonAsync(At("/api/dealer/questions"), new { id = (string?)question["id"], answer = "No warranty, sorry. It's sold as is." });
        Assert.Equal((HttpStatusCode.BadRequest, ListItem.ListingWord("rights", "answer")), (res.StatusCode, (string?)(await Json(res))["error"]));
        res = await sue.Client.PostAsJsonAsync(At("/api/dealer/questions"), new { id = (string?)question["id"], answer = "Yes, at 100,000 km." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("answered", (string?)await api.Database.RunAsync("select status from lot_questions where id = $1::uuid", (string)question["id"]!));

        // the activity list: who did what, newest first, for the owner and managers
        team = await Json(await owner.Client.GetAsync(At("/api/dealer/team")));
        var acts = team["activity"]!.AsArray().Select((a) => $"{a!["who"]}:{a["action"]}").ToList();
        Assert.Equal("Sue Team:answer", acts[0]);
        Assert.Contains("Tom Team:forms", acts);
        Assert.Contains("Kim Team:join", acts);
        Assert.Contains("Stella Team:invite", acts);

        // a role changed, someone removed, someone leaving: their access goes straight away
        var sueTeam = (long)team["members"]!.AsArray().Single((m) => (string?)m!["email"] == sue.Email)!["team"]!;
        var kimTeam = (long)team["members"]!.AsArray().Single((m) => (string?)m!["email"] == kim.Email)!["team"]!;
        Assert.Equal(HttpStatusCode.OK, (await tom.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "role", id = sueTeam, role = "stock" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await sue.Client.GetAsync(At("/api/dealer/inbox"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "remove", id = kimTeam })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.GetAsync(At("/api/dealer/access"))).StatusCode);
        mine = await Json(await sue.Client.PostAsJsonAsync(At("/api/account/teams"), new { op = "leave" }));
        Assert.Null(mine["team"]);
        Assert.Equal(HttpStatusCode.NotFound, (await sue.Client.GetAsync(At("/api/dealer/dashboard"))).StatusCode);
        res = await sue.Client.PostAsJsonAsync(At("/api/account/teams"), new { op = "leave" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("You're not on a business's team.", await Error(res));
        team = await Json(await owner.Client.GetAsync(At("/api/dealer/team")));
        Assert.Equal("Tom Team", (string?)Assert.Single(team["members"]!.AsArray())!["name"]);
    }
}
