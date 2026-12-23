using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Staff notes on a member (migration 129), through the API: whoever opens a member's page (customer support, trust &amp;
/// safety, finance, owners) writes a note and pins it; the member's page shows them pinned first; the members list
/// counts them; the queue carries the pinned ones beside anything about the member, for whoever deals with it; a card
/// number can't go in one; only whoever wrote a note, or an owner, removes it, saying why, and its words go; a role that
/// doesn't open members' pages can't write one; and the admin log keeps what was done, never the words.
/// </summary>
[Collection("api")]
public sealed class MemberNotesApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A member; with roles, on the team (made an admin in the database, so an owner, then given those roles).</summary>
    private async Task<(Guid Id, string Email)> PersonAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        // staff without a checked mobile: other tests' "New admin" alerts don't text them
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Notes', mobile = $2, mobile_verified = $4,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 300000:D6}", char.ToUpperInvariant(who[0]) + who[1..], roles.Length == 0);
        if (roles.Length > 0)
        {
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
            await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
            // every owner's urgent "New admin" alert (an email and a text each) is this test's setup, not what it's about:
            // left queued, the shared outbox grows past what other tests' sends get through (texts go 8 a second)
            await api.Database.RunAsync("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{id}:%");
        }
        return (id, email);
    }

    private HttpClient Desk(Guid id, string email)
    {
        var c = api.MemberClient(id, email);
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Note(HttpClient c, object body)
    {
        var r = await c.PostAsJsonAsync("/api/admin/member-note", body);
        return (r.StatusCode, await Json(r));
    }

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    [Fact]
    public async Task OurTeamWritesPinsAndRemovesNotesOnAMember()
    {
        var (owner, ownerEmail) = await PersonAsync("olga", "owner");
        var (support, supportEmail) = await PersonAsync("sid", "support");
        var (safety, safetyEmail) = await PersonAsync("tess", "safety");
        var (sales, salesEmail) = await PersonAsync("saul", "sales");
        var (member, _) = await PersonAsync("mandy");
        using var o = Desk(owner, ownerEmail);
        using var s = Desk(support, supportEmail);
        using var t = Desk(safety, safetyEmail);
        using var x = Desk(sales, salesEmail);

        // support writes one (tidied), and pins another
        var first = await Note(s, new { @do = "add", userId = member, noteText = "  Called about a late refund.  \r\n\r\n\r\nSaid we'd check on Friday.  " });
        Assert.Equal((HttpStatusCode.OK, ActionWords("noteAdded")), (first.Status, (string?)first.Body["note"]));
        Assert.Equal("Called about a late refund.\n\nSaid we'd check on Friday.", (string?)first.Body["memberNote"]!["text"]);
        var pinned = await Note(s, new { @do = "add", userId = member, noteText = "Talk to an owner before cancelling anything of theirs.", pin = true });
        Assert.Equal(ActionWords("noteAddedPinned"), (string?)pinned.Body["note"]);
        var pinnedId = (long)pinned.Body["memberNote"]!["id"]!;
        var firstId = (long)first.Body["memberNote"]!["id"]!;

        // a card number can't go in one, and an empty note isn't one
        Assert.Equal(Words("member_note:a note can't hold a card number: write only its last four digits"),
            (string?)(await Note(s, new { @do = "add", userId = member, noteText = "Paid with 4111 1111 1111 1111" })).Body["error"]);
        Assert.Equal(Words("member_note:write the note first"), (string?)(await Note(s, new { @do = "add", userId = member, noteText = " " })).Body["error"]);

        // their page: pinned first, with who wrote each; the members list counts them
        var page = await Json(await t.GetAsync($"/api/admin/members/{member}"));
        var notes = page["notes"]!.AsArray();
        Assert.Equal([pinnedId, firstId], notes.Select((n) => (long)n!["id"]!));
        Assert.Equal("Sid Notes", (string?)notes[0]!["by"]);
        Assert.True((bool)notes[0]!["pinned"]!);
        Assert.False((bool)notes[0]!["mine"]!);
        var list = await Json(await s.GetAsync("/api/admin/members?q=" + Uri.EscapeDataString("Notes")));
        var row = list["rows"]!.AsArray().Single((r) => (string?)r!["id"] == member.ToString())!;
        Assert.Equal((2, 1), ((int)row["notes"]!, (int)row["pinned"]!));

        // the queue: the pinned note beside anything about them, for whoever deals with it
        await api.Database.RunAsync("""
            insert into member_patterns (kind, user_id, facts, evidence_at) values ('linked_closed', $1, '{"kinds": ["mobile"]}', now())
            """, member);
        var queue = await Json(await t.GetAsync("/api/admin/queue?kind=pattern"));
        var item = queue["items"]!.AsArray().Single((i) => (string?)i!["who"]?["id"] == member.ToString())!;
        Assert.Equal("Talk to an owner before cancelling anything of theirs.", (string?)item["pinned"]![0]!["text"]);
        Assert.Equal("Sid Notes", (string?)item["pinned"]![0]!["by"]);

        // a role that doesn't open members' pages can't write one (and it's in the admin log as refused)
        var refused = await Note(x, new { @do = "add", userId = member, noteText = "A note from sales" });
        Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("notYourRole")), (refused.Status, (string?)refused.Body["error"]));
        Assert.Equal("refused: member-note|role", await Row("select action || '|' || outcome from admin_audit where actor = $1 order by id desc limit 1", sales));

        // only whoever wrote it, or an owner, removes it, saying why; its words go, and who removed it and why stay
        Assert.Equal(Words("member_note:only whoever wrote a note, or an owner, can remove it"),
            (string?)(await Note(t, new { @do = "remove", userId = member, noteId = firstId, why = "Not needed any more" })).Body["error"]);
        Assert.Equal(Words("reason_needed"), (string?)(await Note(s, new { @do = "remove", userId = member, noteId = firstId, why = "no" })).Body["error"]);
        var removed = await Note(s, new { @do = "remove", userId = member, noteId = firstId, why = "Wrote it on the wrong member" });
        Assert.Equal((HttpStatusCode.OK, ActionWords("noteRemoved")), (removed.Status, (string?)removed.Body["note"]));
        Assert.Equal("|Wrote it on the wrong member|Sid Notes", await Row("""
            select n.body || '|' || n.removed_why || '|' || concat_ws(' ', p.first_name, p.last_name) from member_notes n join profiles p on p.id = n.removed_by where n.id = $1
            """, firstId));
        Assert.Equal(HttpStatusCode.OK, (await Note(o, new { @do = "unpin", userId = member, noteId = pinnedId })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Note(o, new { @do = "remove", userId = member, noteId = pinnedId, why = "Sorted out with them" })).Status);
        Assert.Equal(Words("member_note:that note isn't there any more"),
            (string?)(await Note(o, new { @do = "pin", userId = member, noteId = pinnedId })).Body["error"]);

        // the admin log keeps what was done to whose notes and why, never the words
        Assert.Equal($"userId:{member}", await Row("select target from admin_audit where actor = $1 and action = 'member-note' order by id limit 1", support));
        Assert.Equal("•••", await Row("select detail->>'noteText' from admin_audit where actor = $1 and action = 'member-note' order by id limit 1", support));
        Assert.Null(await Row("select 1 from admin_audit where detail::text like '%late refund%' limit 1"));
    }

    [Fact]
    public async Task AMemberHasThreePinnedNotesAtMostAndADeletedAccountTakesNoNewOnes()
    {
        var (owner, ownerEmail) = await PersonAsync("otto", "owner");
        var (member, _) = await PersonAsync("milo");
        using var o = Desk(owner, ownerEmail);
        for (var i = 1; i <= 3; i++)
            Assert.Equal(HttpStatusCode.OK, (await Note(o, new { @do = "add", userId = member, noteText = $"Pinned note {i}", pin = true })).Status);
        Assert.Equal(Words("member_note:a member has 3 pinned notes at most: unpin one first"),
            (string?)(await Note(o, new { @do = "add", userId = member, noteText = "One too many", pin = true })).Body["error"]);
        Assert.Equal(HttpStatusCode.OK, (await Note(o, new { @do = "add", userId = member, noteText = "Not pinned is fine" })).Status);
        Assert.Equal((HttpStatusCode.NotFound, ActionWords("noteMember")), await Status(o, new { @do = "add", userId = "nobody", noteText = "Who?" }));
        Assert.Equal((HttpStatusCode.BadRequest, ActionWords("noteDo")), await Status(o, new { @do = "edit", userId = member, noteId = 1 }));

        // deleted (not closed by us): the notes go with the account, and no new ones
        await api.Database.RunAsync("update profiles set deleted_at = now(), suspended = true where id = $1", member);
        Assert.Equal("0", await Row("select count(*) from member_notes where user_id = $1", member));
        Assert.Equal(Words("member_note:their account has been deleted, so a note can't be added"),
            (string?)(await Note(o, new { @do = "add", userId = member, noteText = "Too late" })).Body["error"]);
    }

    private static async Task<(HttpStatusCode, string?)> Status(HttpClient c, object body)
    {
        var (status, answer) = await Note(c, body);
        return (status, (string?)answer["error"]);
    }

    private static string ActionWords(string key) => AdminActions.Word(key);
}
