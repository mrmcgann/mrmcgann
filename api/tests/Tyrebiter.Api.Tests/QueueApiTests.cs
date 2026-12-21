using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The queue (migration 97), through the API: our team's only, with two-step; a message through Contact us waits in it,
/// due by the time Contact us gives; one of the team takes it, another is told who's on it and takes it over only when
/// they say so; letting it go is the taker's; and each of those is in the admin log, by the item.
/// </summary>
[Collection("api")]
public sealed class QueueApiTests(ApiFactory api)
{
    private async Task<Guid> StaffAsync(string email, string first, bool admin = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set first_name = $2, last_name = 'Desk', role = case when $3 then 'admin' else role end where id = $1", id, first, admin);
        return id;
    }

    private HttpClient Desk(Guid id, string email, string aal = "aal2")
    {
        var desk = api.MemberClient(id, email);
        desk.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: aal));
        return desk;
    }

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    [Fact]
    public async Task TheTeamWorksThroughWhatMembersAreWaitingOn()
    {
        var ada = await StaffAsync("ada.queue@example.com", "Ada");
        var quinn = await StaffAsync("quinn.queue@example.com", "Quinn");
        var member = await StaffAsync("sam.queue@example.com", "Sam", admin: false);
        var message = (string?)await api.Database.RunAsync("""
            insert into contact_messages (name, email, topic, message, created_at)
            values ('Sam Visitor', 'sam.queue@example.com', 'Buying', 'Is the trailer still for sale?', '2026-11-06 15:00+10') returning id::text
            """);
        var key = $"message:{message}";

        // our team's only, and only with two-step
        Assert.Equal(HttpStatusCode.Forbidden, (await Desk(member, "sam.queue@example.com").GetAsync(At("/api/admin/queue"))).StatusCode);
        var noStep = await Desk(ada, "ada.queue@example.com", "aal1").GetAsync(At("/api/admin/queue"));
        Assert.NotEqual(HttpStatusCode.OK, noStep.StatusCode);

        // waiting, due the next business day (Contact us's 1), nobody on it
        var a = Desk(ada, "ada.queue@example.com");
        var page = JsonNode.Parse(await a.GetStringAsync(At("/api/admin/queue?kind=message")))!;
        var it = page["items"]!.AsArray().Single((x) => (string?)x!["id"] == message)!;
        Assert.Equal("message", (string?)it["kind"]);
        Assert.Equal(DateTimeOffset.Parse("2026-11-09T15:00:00+10:00"), DateTimeOffset.Parse((string)it["due"]!));
        Assert.Null(it["claim"]);
        Assert.All(page["items"]!.AsArray(), (x) => Assert.Equal("message", (string?)x!["kind"]));
        Assert.True((long)page["counts"]!["message"]!["open"]! >= 1);
        var all = JsonNode.Parse(await a.GetStringAsync(At("/api/admin/queue")))!;
        Assert.True((long)all["total"]! >= (long)page["counts"]!["message"]!["open"]!);

        // Ada's on it; Quinn sees who, and takes it over only when he says so
        var took = await Json(await a.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "take", queueItem = key }));
        Assert.True((bool)took["queue"]!["taken"]!, took.ToJsonString());
        var q = Desk(quinn, "quinn.queue@example.com");
        it = JsonNode.Parse(await q.GetStringAsync(At("/api/admin/queue?kind=message")))!["items"]!.AsArray().Single((x) => (string?)x!["id"] == message)!;
        Assert.Equal("Ada Desk", (string?)it["claim"]!["name"]);
        Assert.False((bool)it["claim"]!["me"]!);
        var refused = await q.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "take", queueItem = key });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.StartsWith("Ada Desk is on it already", (string?)(await Json(refused))["error"]);
        var over = await Json(await q.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "take", queueItem = key, force = true }));
        Assert.True((bool)over["queue"]!["taken"]!, over.ToJsonString());

        // letting it go is the taker's
        var notHers = await a.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "release", queueItem = key });
        Assert.Equal(HttpStatusCode.BadRequest, notHers.StatusCode);
        var let = await Json(await q.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "release", queueItem = key }));
        Assert.True((bool)let["queue"]!["released"]!, let.ToJsonString());

        // an item that isn't one, or no word what to do, is said
        var bad = await a.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "take", queueItem = "nothing" });
        Assert.Equal(AdminActions.Word("queueItem"), (string?)(await Json(bad))["error"]);
        var what = await a.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "keep", queueItem = key });
        Assert.Equal(AdminActions.Word("queueDo"), (string?)(await Json(what))["error"]);

        // dealt with on its own page, it's gone, and can't be taken
        await api.Database.RunAsync("update contact_messages set status = 'done' where id = $1::uuid", message!);
        Assert.DoesNotContain(JsonNode.Parse(await a.GetStringAsync(At("/api/admin/queue?kind=message")))!["items"]!.AsArray(), (x) => (string?)x!["id"] == message);
        var gone = await a.PostAsJsonAsync(At("/api/admin/queue"), new { @do = "take", queueItem = key });
        Assert.StartsWith("That's been dealt with", (string?)(await Json(gone))["error"]);

        // each in the admin log, by the item: what was done, and what was refused
        Assert.Equal(3L, (long)(await api.Database.RunAsync("select count(*) from admin_audit where action = 'queue' and target = $1 and outcome = 'ok'", $"queueItem:{key}"))!);
        Assert.True((long)(await api.Database.RunAsync("select count(*) from admin_audit where action = 'queue' and target = $1 and outcome <> 'ok'", $"queueItem:{key}"))! >= 3);
    }
}
