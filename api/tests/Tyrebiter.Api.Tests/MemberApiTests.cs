using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>A member's own reads and writes, run as that member so the database keeps each to their own.</summary>
[Collection("api")]
public sealed class MemberApiTests(ApiFactory api)
{
    private async Task<Guid> NewMemberAsync(string email, string? name = null)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        if (name is not null) await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", id, name);
        return id;
    }

    private async Task<long> LiveLotAsync() => (long)(await api.Database.RunAsync("select id from lots where status = 'live' order by ends_at limit 1"))!;

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    [Fact]
    public async Task SignedOutMeIsNobody()
    {
        var me = await Json(await api.CreateClient().GetAsync(new Uri("/api/me", UriKind.Relative)));
        Assert.Null(me["user"]);
        Assert.Equal(5, me["missing"]!.AsArray().Count);
        // what joining needs before anyone signs in: the marketplace's pay mode, and our bank account for a top-up
        var config = me["config"]!;
        Assert.Equal("direct", (string?)config["payMode"]);
        Assert.False((bool)config["payId"]!);
        // no card payments set up here: no key for the apps' card sheet either
        Assert.False((bool)config["stripe"]!);
        Assert.True(config.AsObject().ContainsKey("stripeKey"));
        Assert.Null(config["stripeKey"]);
        Assert.Contains(config["testMode"]!.GetValueKind(), new[] { JsonValueKind.True, JsonValueKind.False });
        Assert.NotNull(config["hold"]);
        var bank = config["bank"]!;
        Assert.Equal("", (string?)bank["bsb"]);
        Assert.Null(bank["payId"]);
        Assert.False(string.IsNullOrEmpty((string?)bank["name"]));
    }

    [Fact]
    public async Task MeIsTheMemberWithTheirStepsToDo()
    {
        var id = await NewMemberAsync("tia@example.com");
        var res = await api.MemberClient(id, "tia@example.com").GetAsync(new Uri("/api/me", UriKind.Relative));
        Assert.True(res.Headers.CacheControl!.Private && res.Headers.CacheControl.NoStore);
        var me = await Json(res);
        Assert.Equal(id.ToString(), (string?)me["user"]!["id"]);
        Assert.Equal(id.ToString(), (string?)me["profile"]!["id"]);
        var missing = me["missing"]!.AsArray().Select((n) => (int)n!).ToArray();
        Assert.Contains(2, missing);
        Assert.Contains(3, missing);
        Assert.Contains(4, missing);
        Assert.Equal("direct", (string?)me["config"]!["payMode"]);
        Assert.Null(me["memberName"]);
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, 'tia_trades_me')", id);
        me = await Json(await api.MemberClient(id, "tia@example.com").GetAsync(new Uri("/api/me", UriKind.Relative)));
        Assert.Equal("tia_trades_me", (string?)me["memberName"]);
    }

    [Fact]
    public async Task TokensThatArentOursAreRefused()
    {
        var id = await NewMemberAsync("eve@example.com");
        foreach (var token in new[] { ApiFactory.Token(id, secret: "another-secret-that-is-at-least-32-characters"), ApiFactory.Token(id, expires: DateTime.UtcNow.AddMinutes(-5)) })
        {
            var client = api.CreateClient();
            client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(new Uri("/api/favourites", UriKind.Relative))).StatusCode);
        }
    }

    private static StringContent Raw(string json) => new(json, System.Text.Encoding.UTF8, "application/json");

    [Fact]
    public async Task WatchingWithTheMembersOwnReminder()
    {
        var id = await NewMemberAsync("tom@example.com");
        var lot = await LiveLotAsync();
        var client = api.MemberClient(id);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/watch", new { lotId = lot, on = true })).StatusCode);
        Assert.Equal("true|1", await api.Database.RunAsync("select remind || '|' || remind_hours from watchlist where user_id = $1 and lot_id = $2", id, lot));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/watch", new { lotId = lot, remindHours = 24 })).StatusCode);
        Assert.Equal(24, (short)(await api.Database.RunAsync("select remind_hours from watchlist where user_id = $1 and lot_id = $2", id, lot))!);
        var bad = await client.PostAsJsonAsync("/api/watch", new { lotId = lot, remindHours = 6 });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal("Choose 1, 12 or 24 hours, or no reminder.", (string?)(await Json(bad))["error"]);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/watch", new { lotId = lot, remindHours = 12, always = true })).StatusCode);
        Assert.Equal(12, (short)(await api.Database.RunAsync("select remind_default from profiles where id = $1", id))!);
        // null is no reminder (a field that isn't there is no change), and a note comes and goes the same way
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}},"remindHours":null}"""))).StatusCode);
        Assert.Equal("false", await api.Database.RunAsync("select remind::text from watchlist where user_id = $1 and lot_id = $2", id, lot));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":"{{lot}}","note":"  Ask about the tow bar  "}"""))).StatusCode);
        Assert.Equal("Ask about the tow bar", await api.Database.RunAsync("select note from watchlist where user_id = $1 and lot_id = $2", id, lot));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}},"note":null}"""))).StatusCode);
        Assert.Equal("-", await api.Database.RunAsync("select coalesce(note, '-') from watchlist where user_id = $1 and lot_id = $2", id, lot));
        Assert.Equal("A note is words.", (string?)(await Json(await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}},"note":5}"""))))["error"]);
        Assert.Equal("Choose 1, 12 or 24 hours, or no reminder.", (string?)(await Json(await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}},"remindHours":"12"}"""))))["error"]);
        Assert.Equal("Nothing to change.", (string?)(await Json(await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}}}"""))))["error"]);
        Assert.Equal("Which listing?", (string?)(await Json(await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw("""{"lotId":1.5,"on":true}"""))))["error"]);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{lot}},"remindHours":null,"always":true}"""))).StatusCode);
        Assert.Equal("-", await api.Database.RunAsync("select coalesce(remind_default::text, '-') from profiles where id = $1", id));
        // watching with no reminder at all
        var other2 = (long)(await api.Database.RunAsync("select id from lots where status = 'live' order by ends_at offset 1 limit 1"))!;
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/api/watch", UriKind.Relative), Raw($$"""{"lotId":{{other2}},"on":true,"remindHours":null}"""))).StatusCode);
        Assert.Equal("false", await api.Database.RunAsync("select remind::text from watchlist where user_id = $1 and lot_id = $2", id, other2));
        await client.PostAsJsonAsync("/api/watch", new { lotId = other2, on = false });
        var watched = (await Json(await client.GetAsync(new Uri("/api/me?watched=1", UriKind.Relative))))["watched"]!.AsArray();
        Assert.Contains(watched, (n) => (long)n! == lot);
        // nobody else sees it
        var other = api.MemberClient(await NewMemberAsync("tess@example.com"));
        Assert.Empty((await Json(await other.GetAsync(new Uri("/api/me?watched=1", UriKind.Relative))))["watched"]!.AsArray());
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/watch", new { lotId = lot, on = false })).StatusCode);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from watchlist where user_id = $1", id));
    }

    [Fact]
    public async Task WatchingNeedsASignIn() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().PostAsJsonAsync("/api/watch", new { lotId = 1, on = true })).StatusCode);

    [Fact]
    public async Task FavouriteSellers()
    {
        var seller = await NewMemberAsync("rua@example.com", "rua_sells");
        var buyer = api.MemberClient(await NewMemberAsync("ben@example.com"));
        var saved = await Json(await buyer.PostAsJsonAsync("/api/favourites", new { name = "RUA_sells", on = true }));
        Assert.Equal("rua_sells", (string?)saved["name"]);
        Assert.True((bool)saved["on"]!);
        var state = await Json(await buyer.GetAsync(new Uri("/api/favourites?name=rua_sells", UriKind.Relative)));
        Assert.True((bool)state["state"]!["on"]!);
        Assert.False((bool)state["state"]!["self"]!);
        var list = await Json(await buyer.GetAsync(new Uri("/api/favourites", UriKind.Relative)));
        Assert.Contains(list["sellers"]!.AsArray(), (s) => (string?)s!["name"] == "rua_sells");
        var own = await api.MemberClient(seller).PostAsJsonAsync("/api/favourites", new { name = "rua_sells", on = true });
        Assert.Equal(HttpStatusCode.BadRequest, own.StatusCode);
        Assert.Equal("That's you: you can't save yourself.", (string?)(await Json(own))["error"]);
        var nobody = await buyer.PostAsJsonAsync("/api/favourites", new { name = "nobody_here", on = true });
        Assert.Equal("We couldn't find that member.", (string?)(await Json(nobody))["error"]);
    }
}
