using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The last of the staff tools, through the API: how long members wait for our team (migration 171), and a person checking some
/// of what Claude passed (migration 170). Each is only for the roles whose work it is, and everything done is in the admin log.
/// </summary>
[Collection("api")]
public sealed class StaffToolsApiTests(ApiFactory api)
{
    private async Task<(HttpClient Client, Guid Id)> StaffAsync(string tag, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{tag}.tools@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set first_name = $2, last_name = 'Tools', role = case when $3 then 'admin' else role end where id = $1", id, tag, roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        var client = api.MemberClient(id, email);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return (client, id);
    }

    private static readonly string[] NoRule = ["nope"], PhotoRule = ["photos"];

    private static Uri At(string path) => new(path, UriKind.Relative);
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();
    private static async Task<(HttpStatusCode Status, JsonObject Answer)> Post(HttpClient c, string action, object body)
    {
        using var res = await c.PostAsJsonAsync(At($"/api/admin/{action}"), body);
        return (res.StatusCode, await Json(res));
    }

    [Fact]
    public async Task HowLongMembersWaitIsForTheRolesThatDealWithThem()
    {
        var (sue, _) = await StaffAsync("sue", "support");
        var (mark, _) = await StaffAsync("mark", "marketing");
        var (member, _) = await StaffAsync("wes");
        Assert.Equal(HttpStatusCode.Forbidden, (await member.GetAsync(At("/api/admin/waits"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mark.GetAsync(At("/api/admin/waits"))).StatusCode);

        // one message came in two days ago and was dealt with a day later; one's still waiting, overdue
        await api.Database.RunAsync("""
            insert into queue_waits (kind, item, came, due, left_at, dealt) values
              ('message', 'tools-1', now() - interval '50 hours', now() - interval '20 hours', now() - interval '26 hours', true),
              ('message', 'tools-2', now() - interval '90 hours', now() - interval '60 hours', null, null)
            """);
        var page = JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=28")))!;
        Assert.Equal(28, (int)page["days"]!);
        var kinds = page["kinds"]!.AsArray().ToDictionary((k) => (string)k!["kind"]!, (k) => k!);
        Assert.Equal(["courier", "dispute", "message", "sale"], kinds.Keys.Order(StringComparer.Ordinal));
        Assert.True((int)kinds["message"]["done"]! >= 1 && (int)kinds["message"]["overdue"]! >= 1, kinds["message"].ToJsonString());
        Assert.Equal(28, page["over"]!.AsArray().Count);
        // a length of time that isn't one of the three is four weeks
        Assert.Equal(28, (int)JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=abc")))!["days"]!);
        Assert.Equal(91, (int)JsonNode.Parse(await sue.GetStringAsync(At("/api/admin/waits?days=91")))!["days"]!);

        // the spreadsheet: only their kinds, never whose they were; and it's in the admin log
        using var sheet = await sue.GetAsync(At("/api/admin-export/waits"));
        Assert.Equal("text/csv", sheet.Content.Headers.ContentType!.MediaType);
        var csv = await sheet.Content.ReadAsStringAsync();
        Assert.StartsWith("Month,What,Dealt with,On time", csv.TrimStart('\uFEFF'), StringComparison.Ordinal);
        Assert.Contains(",Message,", csv, StringComparison.Ordinal);
        Assert.DoesNotContain("Cash-out", csv, StringComparison.Ordinal);
        Assert.Equal(1L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'export waits'"));
        await api.Database.RunAsync("delete from queue_waits where item in ('tools-1', 'tools-2')");
    }

    [Fact]
    public async Task APersonChecksSomeOfWhatClaudePassed()
    {
        var (sam, samId) = await StaffAsync("sam", "safety");
        var (sue, _) = await StaffAsync("suzy", "support");
        var (olive, _) = await StaffAsync("olive", "owner");
        Assert.Equal(HttpStatusCode.Forbidden, (await sue.GetAsync(At("/api/admin/checks"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(sue, "screen-sample", new { sampleId = 1, right = true })).Status);

        // two live listings Claude passed, picked for someone to look at
        var picked = JsonNode.Parse((string)(await api.Database.RunAsync("""
            with l as (select id from lots where status = 'live' order by id limit 2),
                 c as (update screen_checks x set current = false from l where x.kind = 'listing' and x.item = l.id::text and x.current returning x.id),
                 n as (insert into screen_checks (kind, item, lot_id, fingerprint, current, status, checked_at, model, verdict)
                       select 'listing', l.id::text, l.id, 'tools', true, 'done', now() - interval '1 hour', 'claude-check', 'ok' from l where (select count(*) from c) >= 0 returning id, lot_id, item, checked_at),
                 s as (insert into screen_samples (check_id, kind, item, lot_id, model, checked_at) select id, 'listing', item, lot_id, 'claude-check', checked_at from n returning id, lot_id)
            select jsonb_agg(jsonb_build_object('id', id, 'lot', lot_id) order by id)::text from s
            """))!)!.AsArray();
        var (first, second) = ((long)picked[0]!["id"]!, (long)picked[1]!["id"]!);

        var page = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/checks")))!;
        var one = page["waiting"]!.AsArray().Single((x) => (long)x!["id"]! == first)!;
        Assert.Contains("Title: ", (string)one["text"]!, StringComparison.Ordinal);
        Assert.Contains("Description:", (string)one["text"]!, StringComparison.Ordinal);
        // and it's in trust and safety's queue
        var queue = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/queue?kind=sample")))!;
        Assert.Contains(queue["items"]!.AsArray(), (x) => (string?)x!["id"] == first.ToString(System.Globalization.CultureInfo.InvariantCulture));

        // refusals in words
        Assert.Equal((HttpStatusCode.BadRequest, "Say whether Claude was right."), Said(await Post(sam, "screen-sample", new { sampleId = first })));
        Assert.Equal((HttpStatusCode.NotFound, "That one isn't there any more."), Said(await Post(sam, "screen-sample", new { sampleId = "x", right = true })));
        Assert.Equal((HttpStatusCode.BadRequest, "Say which rule it broke."), Said(await Post(sam, "screen-sample", new { sampleId = second, right = false, reasons = NoRule, note = "Something" })));

        Assert.Equal(HttpStatusCode.OK, (await Post(sam, "screen-sample", new { sampleId = first, right = true })).Status);
        var missed = await Post(sam, "screen-sample", new { sampleId = second, right = false, reasons = PhotoRule, note = "Photo 2 is someone else's ad." });
        Assert.Equal(HttpStatusCode.OK, missed.Status);
        Assert.Equal((long)picked[1]!["lot"]!, (long)missed.Answer["sample"]!["lot"]!);
        page = JsonNode.Parse(await sam.GetStringAsync(At("/api/admin/checks")))!;
        Assert.Contains(page["missed"]!.AsArray(), (x) => (long)x!["id"]! == second && (string?)x["by"] == "sam Tools" && (string?)x["note"] == "Photo 2 is someone else's ad.");
        Assert.Equal(2L, await api.Database.RunAsync("select count(*) from admin_audit where actor = $1 and action = 'screen-sample' and outcome = 'ok'", samId));

        // a flag that was right, saying what was done
        var flag = await api.Database.RunAsync("""
            update screen_checks set status = 'done', verdict = 'flag', reasons = '{contact}', checked_at = now(), cleared_at = null where id = (select check_id from screen_samples where id = $1) returning id
            """, first);
        Assert.Equal((HttpStatusCode.BadRequest, "Say why, in a few words."), Said(await Post(sam, "screen", new { @do = "right", checkId = flag, note = "ok" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(sam, "screen", new { @do = "right", checkId = flag, note = "Took the number out." })).Status);
        Assert.Equal(true, await api.Database.RunAsync("select cleared_right from screen_checks where id = $1", flag));

        // how many a week is trust and safety's; the checks themselves are an owner's
        Assert.Equal(12, (int)(await Post(sam, "screen-settings", new { sample = 12 })).Answer["settings"]!["sample"]!);
        Assert.Equal((HttpStatusCode.BadRequest, "Only an owner can turn the checks on or off, or change how many photos they see."), Said(await Post(sam, "screen-settings", new { on = false })));
        Assert.False((bool)(await Post(olive, "screen-settings", new { on = false })).Answer["settings"]!["on"]!);
        Assert.True((bool)(await Post(olive, "screen-settings", new { on = true, sample = 10 })).Answer["settings"]!["on"]!);
        await api.Database.RunAsync("delete from screen_samples");
    }

    private static (HttpStatusCode, string?) Said((HttpStatusCode Status, JsonObject Answer) a) => (a.Status, (string?)a.Answer["error"]);
}
