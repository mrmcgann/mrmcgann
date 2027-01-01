using System.Net;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Our own team, locked (migration 182; Security/OurTeam.cs; build 29): the staff pages open with a passkey an owner has said yes to and nothing
/// else, the riskier things want it again, the riskiest take two people, who looked at whom is kept, and what's private is hidden.
/// </summary>
public sealed partial class OwnSignInTests
{
    /// <summary>Somebody on the team, with these roles and a passkey of their own.</summary>
    private sealed record Mate(HttpClient C, Member M, string Ip, SoftPasskey Key);

    private async Task<Mate> MateAsync(HttpClient c, FakeEmail mail, string name, params string[] roles)
    {
        var ip = NewIp();
        var m = await JoinAsync(c, mail, ip);
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = $2, last_name = 'Testing', details_done = true where id = $1", m.Id, name);
        await api.Database.RunAsync("insert into staff_members (user_id, roles, seen_at) values ($1, $2, now()) on conflict (user_id) do update set roles = excluded.roles", m.Id, roles);
        await ManageAsync(c, mail, m, ip);
        var key = new SoftPasskey();
        var start = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, ip, m.Device, m.Access));
        Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/security", new JsonObject
        {
            ["op"] = "passkey-finish", ["ticket"] = start["ticket"]!.ToString(), ["credential"] = key.Create(start["options"]!.AsObject(), Origin), ["name"] = $"{name}'s laptop",
        }, ip, m.Device, m.Access)).StatusCode);
        return new Mate(c, m, ip, key);
    }

    /// <summary>More than three days on: whoever's on the team, and the passkeys said yes to, have been there a while.</summary>
    private async Task SettledAsync()
    {
        await api.Database.RunAsync("update staff_members set added_at = now() - interval '9 days', roles_at = null where user_id in (select user_id from staff_keys)");
        await api.Database.RunAsync("update staff_keys set ok_at = ok_at - interval '9 days' where ok_at is not null");
    }

    private static async Task<JsonObject> DoorAsync(Mate s) => await Json(await s.C.SendAsync(Req(HttpMethod.Get, "/api/admin/access", null, s.Ip, s.M.Device, s.M.Access)));

    /// <summary>Their passkey used, as the staff pages ask for it.</summary>
    private static async Task TouchAsync(Mate s, SoftPasskey? with = null)
    {
        var check = (await Json(await Post(s.C, "/api/auth/fresh", new JsonObject { ["staff"] = true }, s.Ip, s.M.Device, s.M.Access)))["check"]!.AsObject();
        Assert.Equal(["passkey"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
        var sent = await Json(await Post(s.C, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "passkey" }, s.Ip, s.M.Device, s.M.Access));
        var res = await Post(s.C, "/api/auth/check", new JsonObject
        {
            ["ticket"] = check["ticket"]!.ToString(), ["method"] = "passkey", ["credential"] = (with ?? s.Key).Get(sent["options"]!.AsObject(), Origin),
        }, s.Ip, s.M.Device, s.M.Access);
        Assert.Equal("""{"ok":true,"fresh":true}""", await res.Content.ReadAsStringAsync());
    }

    private static async Task<(HttpStatusCode Status, JsonObject Said)> Act(Mate s, string action, JsonObject body)
    {
        var r = await Post(s.C, $"/api/admin/{action}", body, s.Ip, s.M.Device, s.M.Access);
        return (r.StatusCode, await Json(r));
    }

    private static async Task<(HttpStatusCode Status, string Said)> See(Mate s, string path)
    {
        var r = await s.C.SendAsync(Req(HttpMethod.Get, path, null, s.Ip, s.M.Device, s.M.Access));
        return (r.StatusCode, await r.Content.ReadAsStringAsync());
    }

    /// <summary>Everything they've been told, the newest first.</summary>
    private async Task<string?> Bell(Member m) =>
        (await api.Database.RunAsync("select string_agg(title || ' | ' || body, chr(10) order by created_at desc) from notifications where user_id = $1", m.Id))?.ToString();

    [Fact]
    public async Task AStaffMembersBrowserCopiedOpensNothingOnAnotherNetwork()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            var olive = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(olive);
            Assert.Equal("ok", (await DoorAsync(olive))["access"]!.ToString());

            // everything she's logged in with, in somebody else's hands somewhere else: the door's shut, and it isn't said to be anything but her passkey that's wanted
            var away = olive with { Ip = "203.0.113.50" };
            var door = await DoorAsync(away);
            Assert.Equal(("key", "touch", true), (door["access"]!.ToString(), door["key"]!["state"]!.ToString(), (bool)door["key"]!["moved"]!));
            var (status, said) = await See(away, "/api/admin/staff");
            Assert.Equal((HttpStatusCode.Forbidden, "fresh"), (status, JsonNode.Parse(said)!["code"]!.ToString()));
            Assert.Equal(HttpStatusCode.Forbidden, (await Act(away, "staff-confirm", new JsonObject { ["userId"] = olive.M.Id.ToString() })).Status);
            // she's none the worse for it where she is, nor on another address of the same network
            Assert.Equal(HttpStatusCode.OK, (await See(olive, "/api/admin/staff")).Status);
            Assert.Equal(HttpStatusCode.OK, (await See(olive with { Ip = "198.51.100.251" }, "/api/admin/staff")).Status);

            // and when it's really her who's moved, she's asked once, and both are hers for the day
            await TouchAsync(away);
            Assert.Equal(HttpStatusCode.OK, (await See(away, "/api/admin/staff")).Status);
            Assert.Equal(HttpStatusCode.OK, (await See(olive, "/api/admin/staff")).Status);
        }
    }

    [Fact]
    public async Task TheStaffPagesOpenOnlyWithAPasskeyAnOwnerHasSaidYesTo()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            var owner = await MateAsync(c, mail, "Olive", "owner");
            // logged in, with a passkey on the account, and that's not enough: it has to be used here
            var door = await DoorAsync(owner);
            Assert.Equal(("key", "touch"), (door["access"]!.ToString(), door["key"]!["state"]!.ToString()));
            var (status, said) = await See(owner, "/api/admin/staff");
            Assert.Equal(HttpStatusCode.Forbidden, status);
            Assert.Equal(("fresh", "true"), (JsonNode.Parse(said)!["code"]!.ToString(), JsonNode.Parse(said)!["staff"]!.ToString()));
            // (the very first owner's is taken as it is: there's nobody to ask)
            await TouchAsync(owner);
            Assert.Equal("ok", (await DoorAsync(owner))["access"]!.ToString());
            Assert.Equal(HttpStatusCode.OK, (await See(owner, "/api/admin/staff")).Status);

            // somebody new on the team: theirs waits for the owner, who's told who and on what, and to ask them face to face
            var sam = await MateAsync(c, mail, "Sam", "support");
            await TouchAsync(sam);
            door = await DoorAsync(sam);
            Assert.Equal(("key", "waiting"), (door["access"]!.ToString(), door["key"]!["state"]!.ToString()));
            Assert.Null(door["key"]!["opens"]);
            Assert.Equal("staff_key", JsonNode.Parse((await See(sam, "/api/admin/messages")).Said)!["code"]!.ToString());
            Assert.Contains("Sam Testing has a new passkey for the staff pages", await Bell(owner.M), StringComparison.Ordinal);
            Assert.Contains("face to face or on a number you know", await Bell(owner.M), StringComparison.Ordinal);
            Assert.Contains("If that wasn't you", await Bell(sam.M), StringComparison.Ordinal);
            var page = JsonNode.Parse((await See(owner, "/api/admin/staff")).Said)!;
            Assert.True((bool)page["own"]!);
            Assert.True((bool)JsonNode.Parse((await See(owner, "/api/admin/security")).Said)!["own"]!);
            var keys = page["keys"]!.AsArray();
            var hers = keys.Single((k) => k!["user"]!.ToString() == sam.M.Id.ToString())!;
            var yes = new JsonObject { ["id"] = hers["id"]!.GetValue<long>(), ["do"] = "yes" };
            Assert.Equal(HttpStatusCode.OK, (await Act(owner, "staff-key", yes)).Status);
            // said yes to, and it's still her passkey that opens it: used again
            Assert.Equal("touch", (await DoorAsync(sam))["key"]!["state"]!.ToString());
            await TouchAsync(sam);
            Assert.Equal("ok", (await DoorAsync(sam))["access"]!.ToString());
            Assert.Equal(HttpStatusCode.OK, (await See(sam, "/api/admin/messages")).Status);

            // it's good for the day, or an hour of nothing
            await api.Database.RunAsync("update signin.sessions set staff_at = now() - interval '13 hours' where user_id = $1", sam.M.Id);
            Assert.Equal("touch", (await DoorAsync(sam))["key"]!["state"]!.ToString());
            await api.Database.RunAsync("update signin.sessions set staff_at = now() - interval '2 hours', staff_seen_at = now() - interval '61 minutes' where user_id = $1", sam.M.Id);
            Assert.Equal("touch", (await DoorAsync(sam))["key"]!["state"]!.ToString());
            await api.Database.RunAsync("update signin.sessions set staff_seen_at = now() - interval '20 minutes' where user_id = $1", sam.M.Id);
            Assert.Equal("ok", (await DoorAsync(sam))["access"]!.ToString());

            // another of hers, from a thief who's in her account: no use until somebody says yes, and somebody says no
            using var thief = new SoftPasskey();
            await ManageAsync(c, mail, sam.M, sam.Ip);
            await api.Database.RunAsync("insert into signin.factors (user_id, kind, name, credential_id, passkey, verified_at) select user_id, 'passkey', 'Another', $2, passkey, now() from signin.factors where user_id = $1 limit 1", sam.M.Id, RandomId());
            var factor = Guid.Parse((await api.Database.RunAsync("select id::text from signin.factors where user_id = $1 and name = 'Another'", sam.M.Id))!.ToString()!);
            await api.Database.RunAsync("select staff_touch($1, (select id from signin.sessions where user_id = $1 and ended_at is null limit 1), (select credential_id from signin.factors where id = $2), 'Firefox on Linux', 'overseas')", sam.M.Id, factor);
            Assert.Equal("waiting", (await DoorAsync(sam))["key"]!["state"]!.ToString());
            var other = (long)(await api.Database.RunAsync("select id from staff_keys where factor = $1", factor))!;
            Assert.Equal(HttpStatusCode.BadRequest, (await Act(owner, "staff-key", new JsonObject { ["id"] = other, ["do"] = "no" })).Status);
            Assert.Equal(HttpStatusCode.OK, (await Act(owner, "staff-key", new JsonObject { ["id"] = other, ["do"] = "no", ["why"] = "She says it isn't hers." })).Status);
            Assert.Equal("no", (await DoorAsync(sam))["key"]!["state"]!.ToString());
            Assert.Contains("said no to your passkey", await Bell(sam.M), StringComparison.Ordinal);

            // off the team: nothing of hers opens anything
            Assert.Equal(HttpStatusCode.OK, (await Act(owner, "staff-remove", new JsonObject { ["userId"] = sam.M.Id.ToString(), ["why"] = "She has moved on." })).Status);
            Assert.Equal("no", (await DoorAsync(sam))["access"]!.ToString());
            Assert.Equal("0", await api.Database.RunAsync("select count(*)::text from staff_keys where user_id = $1 and ended_at is null", sam.M.Id));
            owner.Key.Dispose();
            sam.Key.Dispose();
        }
    }

    private static byte[] RandomId() => System.Security.Cryptography.RandomNumberGenerator.GetBytes(16);

    [Fact]
    public async Task AnOnlyOwnersNewPasskeyWaitsThreeDaysAndEverybodyWhoKeepsTheSiteUpIsTold()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            var first = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(first);
            var tess = await MateAsync(c, mail, "Tess", "tech");
            await TouchAsync(tess);
            await Act(first, "staff-key", new JsonObject { ["id"] = (long)(await api.Database.RunAsync("select id from staff_keys where user_id = $1", tess.M.Id))!, ["do"] = "yes" });
            await TouchAsync(tess);
            // she's lost her laptop: the old passkey's off her account, and there's no other owner to say yes to a new one
            await api.Database.RunAsync("delete from signin.factors where user_id = $1", first.M.Id);
            await api.Database.RunAsync("update signin.sessions set staff_at = null, staff_key = null where user_id = $1", first.M.Id);
            using var next = new SoftPasskey();
            await ManageAsync(c, mail, first.M, first.Ip);
            await api.Database.RunAsync("update signin.sessions set manage_until = now() + interval '5 minutes' where user_id = $1", first.M.Id);
            var start = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, first.Ip, first.M.Device, first.M.Access));
            await Post(c, "/api/auth/security", new JsonObject { ["op"] = "passkey-finish", ["ticket"] = start["ticket"]!.ToString(), ["credential"] = next.Create(start["options"]!.AsObject(), Origin), ["name"] = "New laptop" }, first.Ip, first.M.Device, first.M.Access);
            await TouchAsync(first, next);
            var door = await DoorAsync(first);
            Assert.Equal(("key", "waiting"), (door["access"]!.ToString(), door["key"]!["state"]!.ToString()));
            Assert.Equal(72, (int)Math.Round((door["key"]!["opens"]!.GetValue<DateTimeOffset>() - DateTimeOffset.UtcNow).TotalHours));
            Assert.Contains("If nobody says no, it opens the staff pages on", await Bell(tess.M), StringComparison.Ordinal);
            await api.Database.RunAsync("update staff_keys set opens_at = now() - interval '1 second' where user_id = $1 and ok_at is null", first.M.Id);
            await TouchAsync(first, next);
            Assert.Equal("ok", (await DoorAsync(first))["access"]!.ToString());
            first.Key.Dispose();
            tess.Key.Dispose();
        }
    }

    [Fact]
    public async Task WhatMovesMoneyWantsThePasskeyAgainAndTheRiskiestTakesTwoPeople()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            await api.Database.RunAsync("delete from staff_asks");
            var owner = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(owner);
            var fay = await MateAsync(c, mail, "Fay", "finance");
            await TouchAsync(fay);
            await Act(owner, "staff-key", new JsonObject { ["id"] = (long)(await api.Database.RunAsync("select id from staff_keys where user_id = $1", fay.M.Id))!, ["do"] = "yes" });
            await TouchAsync(fay);
            await SettledAsync();
            var member = await JoinAsync(c, mail, NewIp());
            JsonObject Adjust(int amount) => new() { ["member"] = member.Email, ["amount"] = amount, ["reason"] = "A top-up that never came through." };
            async Task<string?> BalanceAsync() => (await api.Database.RunAsync("select coalesce(sum(amount), 0)::text from balance_entries where user_id = $1", member.Id))?.ToString();

            // a small one: her passkey's just been used, so it's done; six minutes on, it's asked for again first
            Assert.Equal(HttpStatusCode.OK, (await Act(fay, "balance-adjust", Adjust(50))).Status);
            await api.Database.RunAsync("update signin.sessions set staff_at = now() - interval '6 minutes' where user_id = $1", fay.M.Id);
            var (status, said) = await Act(fay, "balance-adjust", Adjust(50));
            Assert.Equal((HttpStatusCode.Forbidden, "fresh", "true"), (status, said["code"]!.ToString(), said["staff"]!.ToString()));
            Assert.Equal("50.00", await BalanceAsync());
            await TouchAsync(fay);

            // a big one takes two: nothing's done, and the owner's asked in words
            (status, said) = await Act(fay, "balance-adjust", Adjust(250));
            Assert.Equal((HttpStatusCode.Conflict, "second"), (status, said["code"]!.ToString()));
            Assert.Contains("Olive Testing", said["error"]!.ToString(), StringComparison.Ordinal);
            Assert.Equal("50.00", await BalanceAsync());
            Assert.Contains($"Put $250.00 on the balance of {member.Email}", await Bell(owner.M), StringComparison.Ordinal);
            // she can't say yes to her own; the owner can; and it goes through once
            var ask = (long)(await api.Database.RunAsync("select id from staff_asks where asked_by = $1", fay.M.Id))!;
            Assert.Equal(HttpStatusCode.BadRequest, (await Act(fay, "staff-ask", new JsonObject { ["id"] = ask, ["ok"] = true })).Status);
            var page = JsonNode.Parse((await See(owner, "/api/admin/two-people")).Said)!;
            Assert.Equal(ask, page["waiting"]![0]!["id"]!.GetValue<long>());
            Assert.Equal(HttpStatusCode.OK, (await Act(owner, "staff-ask", new JsonObject { ["id"] = ask, ["ok"] = true })).Status);
            Assert.Contains("said yes", await Bell(fay.M), StringComparison.Ordinal);
            // (a different amount isn't what was said yes to)
            Assert.Equal(HttpStatusCode.Conflict, (await Act(fay, "balance-adjust", Adjust(2500))).Status);
            Assert.Equal(HttpStatusCode.OK, (await Act(fay, "balance-adjust", Adjust(250))).Status);
            Assert.Equal("300.00", await BalanceAsync());
            Assert.Equal("Olive Testing", await api.Database.RunAsync("select detail->>'second_person' from admin_audit where actor = $1 and action = 'balance-adjust' order by id desc limit 1", fay.M.Id));
            Assert.Equal(HttpStatusCode.Conflict, (await Act(fay, "balance-adjust", Adjust(250))).Status);
            Assert.Equal("300.00", await BalanceAsync());
            // no, and why
            ask = (long)(await api.Database.RunAsync("select id from staff_asks where asked_by = $1 and ok is null order by id desc limit 1", fay.M.Id))!;
            await Act(owner, "staff-ask", new JsonObject { ["id"] = ask, ["ok"] = false, ["note"] = "They've had it already." });
            Assert.Contains("They've had it already.", (await Act(fay, "balance-adjust", Adjust(250))).Said["error"]!.ToString(), StringComparison.Ordinal);

            // in pieces it's the same: once it comes to twice as much for one member in a week, or for one person in a day
            var other = await JoinAsync(c, mail, NewIp());
            JsonObject Piece(string to) => new() { ["member"] = to, ["amount"] = 150, ["reason"] = "Another little one." };
            Assert.Equal(HttpStatusCode.OK, (await Act(fay, "balance-adjust", Piece(other.Email))).Status);
            Assert.Equal(HttpStatusCode.OK, (await Act(fay, "balance-adjust", Piece(other.Email))).Status);
            (status, said) = await Act(fay, "balance-adjust", Piece(other.Email));
            Assert.Equal((HttpStatusCode.Conflict, "second"), (status, said["code"]!.ToString()));
            Assert.Contains("That comes to $450.00 for them in a week.", await Bell(owner.M), StringComparison.Ordinal);
            await api.Database.RunAsync("insert into staff_money (staff, action, amount) values ($1, 'balance-adjust', 1500)", fay.M.Id);
            Assert.Equal(HttpStatusCode.Conflict, (await Act(fay, "balance-adjust", Piece(fay.M.Email))).Status);
            Assert.Contains("today.", await Bell(owner.M), StringComparison.Ordinal);
            // a bank statement with a line somebody's made up is a top-up like any other
            await api.Database.RunAsync("update profiles set details_done = true, mobile_verified = true where id = $1", other.Id);
            var topup = (await api.Database.RunAsync("insert into balance_topups (user_id, amount, fee, total, method, status, reference) values ($1, 900, 22.5, 922.5, 'bank', 'pending', 'TU' || lpad((random() * 9000000)::int::text, 7, '9')) returning reference", other.Id))!.ToString()!;
            JsonObject Statement(string amount) => new() { ["name"] = "CSVData.csv", ["statementText"] = $"01/12/2026,\"+{amount}\",\"Direct Credit {topup} A MEMBER\",\"+5000.00\"\n" };
            (status, said) = await Act(fay, "bank-statement", Statement("922.50"));
            Assert.Equal((HttpStatusCode.Conflict, "second"), (status, said["code"]!.ToString()));
            Assert.Contains("Look at it in internet banking before you say yes.", await Bell(owner.M), StringComparison.Ordinal);
            Assert.Equal("pending", await api.Database.RunAsync("select status from balance_topups where reference = $1", topup));
            Assert.Equal(HttpStatusCode.OK, (await Act(fay, "bank-statement", Statement("42.50"))).Status);

            // nobody else could say yes (it's never whoever it's about): it's done, and everybody on the team's told
            (status, _) = await Act(owner, "staff-roles", new JsonObject { ["userId"] = fay.M.Id.ToString(), ["roles"] = new JsonArray("finance", "owner") });
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Contains("Done by one person", await Bell(fay.M), StringComparison.Ordinal);
            Assert.Equal(HttpStatusCode.OK, (await Act(owner, "staff-out", new JsonObject { ["userId"] = fay.M.Id.ToString() })).Status);
            Assert.Equal(HttpStatusCode.Unauthorized, (await See(fay, "/api/admin/access")).Status);
            owner.Key.Dispose();
            fay.Key.Dispose();
        }
    }

    /// <summary>Somebody who's got an owner's place here, passkey and all, still can't get round the second person: by bringing one, or by taking them away.</summary>
    [Fact]
    public async Task NobodyCanBringTheirOwnSecondPersonOrTakeAwayTheOneThereIs()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            await api.Database.RunAsync("delete from staff_asks");
            await api.Database.RunAsync("delete from staff_had");
            var taken = await MateAsync(c, mail, "Tam", "owner");
            await TouchAsync(taken);
            var olive = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(olive);
            async Task YesAsync(Mate by, Mate to)
            {
                Assert.Equal(HttpStatusCode.OK, (await Act(by, "staff-key", new JsonObject { ["id"] = (long)(await api.Database.RunAsync("select id from staff_keys where user_id = $1 and ended_at is null order by id desc limit 1", to.M.Id))!, ["do"] = "yes" })).Status);
                await TouchAsync(to);
            }
            await YesAsync(taken, olive);
            await SettledAsync();
            var thief = await JoinAsync(c, mail, NewIp());
            JsonObject Big() => new() { ["member"] = thief.Email, ["amount"] = 9000, ["reason"] = "Because." };

            // a helper of their own, put on the team that afternoon: they can't say yes, and Olive's who's asked
            var helper = await MateAsync(c, mail, "Hal", "finance");
            await TouchAsync(helper);
            await YesAsync(taken, helper);
            var (status, said) = await Act(taken, "balance-adjust", Big());
            Assert.Equal(HttpStatusCode.Conflict, status);
            Assert.Contains("Olive Testing", said["error"]!.ToString(), StringComparison.Ordinal);
            Assert.DoesNotContain("Hal Testing", said["error"]!.ToString(), StringComparison.Ordinal);
            var ask = (long)(await api.Database.RunAsync("select id from staff_asks where asked_by = $1 order by id desc limit 1", taken.M.Id))!;
            (status, said) = await Act(helper, "staff-ask", new JsonObject { ["id"] = ask, ["ok"] = true });
            Assert.Equal(HttpStatusCode.BadRequest, status);
            Assert.Contains("three days", said["error"]!.ToString(), StringComparison.Ordinal);

            // taking the other owner off the team: nobody else to ask, so it's done, she's told, and the big things wait three days
            await TouchAsync(taken);
            Assert.Equal(HttpStatusCode.OK, (await Act(taken, "staff-remove", new JsonObject { ["userId"] = olive.M.Id.ToString(), ["why"] = "She has moved on." })).Status);
            await api.Database.RunAsync("delete from staff_asks where asked_by = $1", taken.M.Id);
            (status, said) = await Act(taken, "balance-adjust", Big());
            Assert.Equal((HttpStatusCode.Conflict, "second"), (status, said["code"]!.ToString()));
            Assert.Contains("just left the team", said["error"]!.ToString(), StringComparison.Ordinal);
            Assert.Equal("0", await api.Database.RunAsync("select count(*)::text from balance_entries where user_id = $1", thief.Id));
            // the same by her passkey, by what she's allowed, or by closing her account
            foreach (var (how, back) in new[]
            {
                ("update staff_keys set ended_at = now(), ended_why = 'x' where user_id = $1", "update staff_keys set ended_at = null, ended_why = null where user_id = $1"),
                ("update staff_members set roles = '{marketing}' where user_id = $1", "update staff_members set roles = '{owner}' where user_id = $1"),
                ("update profiles set suspended = true where id = $1", "update profiles set suspended = false where id = $1"),
                ("delete from signin.factors where user_id = $1", ""),
            })
            {
                await api.Database.RunAsync("delete from staff_had");
                await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", olive.M.Id);
                await api.Database.RunAsync("insert into staff_members (user_id, roles, added_at) values ($1, '{owner}', now() - interval '9 days') on conflict (user_id) do update set added_at = excluded.added_at, roles_at = null", olive.M.Id);
                await api.Database.RunAsync("update staff_keys set ended_at = null, ended_why = null, ok_at = now() - interval '9 days' where user_id = $1", olive.M.Id);
                Assert.Contains("asked", (await api.Database.RunAsync("select staff_ask($1, 'x', sha256('a'), 'Something big.', '{finance}', null, null)::text", taken.M.Id))!.ToString(), StringComparison.Ordinal);
                await api.Database.RunAsync("delete from staff_asks where asked_by = $1", taken.M.Id);
                await api.Database.RunAsync(how, olive.M.Id);
                Assert.Contains("wait", (await api.Database.RunAsync("select staff_ask($1, 'x', sha256('a'), 'Something big.', '{finance}', null, null)::text", taken.M.Id))!.ToString(), StringComparison.Ordinal);
                if (back.Length > 0) await api.Database.RunAsync(back, olive.M.Id);
            }
            // three days on, with nobody having said a word, there's only them: it goes ahead, and the whole team's told
            await api.Database.RunAsync("update staff_had set at = at - interval '73 hours'");
            Assert.Contains("alone", (await api.Database.RunAsync("select staff_ask($1, 'x', sha256('b'), 'Something big.', '{tech}', null, null)::text", taken.M.Id))!.ToString(), StringComparison.Ordinal);
            taken.Key.Dispose();
            olive.Key.Dispose();
            helper.Key.Dispose();
        }
    }

    [Fact]
    public async Task WhoLookedAtWhomIsKeptAndWhatsPrivateIsHiddenUntilItsAskedFor()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            await api.Database.RunAsync("delete from staff_asks");
            var owner = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(owner);
            var sam = await MateAsync(c, mail, "Sam", "support");
            await TouchAsync(sam);
            await Act(owner, "staff-key", new JsonObject { ["id"] = (long)(await api.Database.RunAsync("select id from staff_keys where user_id = $1", sam.M.Id))!, ["do"] = "yes" });
            await TouchAsync(sam);
            await SettledAsync();
            var member = await JoinAsync(c, mail, NewIp());
            await api.Database.RunAsync("update profiles set mobile = '0412 345 678', street = '9 Rosella Court', suburb = 'Toowoomba', state = 'QLD', postcode = '4350' where id = $1", member.Id);

            var (status, said) = await See(sam, $"/api/admin/members?q={member.Email}");
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.DoesNotContain(member.Email, JsonNode.Parse(said)!["rows"]!.ToJsonString(), StringComparison.Ordinal);
            (_, said) = await See(sam, $"/api/admin/members/{member.Id}");
            Assert.DoesNotContain(member.Email, said, StringComparison.Ordinal);
            Assert.DoesNotContain("0412 345 678", said, StringComparison.Ordinal);
            Assert.DoesNotContain("Rosella", said, StringComparison.Ordinal);
            // asked for, one at a time, and kept
            JsonObject Show(string what) => new() { ["about"] = member.Id.ToString(), ["what"] = what, ["page"] = "users" };
            Assert.Equal(member.Email, (await Act(sam, "show", Show("email"))).Said["value"]!.ToString());
            Assert.Equal("9 Rosella Court, Toowoomba QLD 4350", (await Act(sam, "show", Show("address"))).Said["value"]!.ToString());
            Assert.Equal("detail:email detail:address people:", await api.Database.RunAsync(
                "select string_agg(kind || ':' || coalesce(what, ''), ' ' order by kind, id) from staff_looks where staff = $1 and about = $2", sam.M.Id, member.Id));
            var looks = JsonNode.Parse((await See(owner, $"/api/admin/members/{member.Id}")).Said)!["looks"]!.AsArray();
            Assert.Contains(looks, (x) => x!["who"]!.ToString() == "Sam Testing");
            // (support doesn't see who else has looked)
            Assert.Empty(JsonNode.Parse((await See(sam, $"/api/admin/members/{member.Id}")).Said)!["looks"]!.AsArray());

            // more than anybody's job needs: nothing's shown, and the owners are told once
            await api.Database.RunAsync("insert into staff_looks (staff, kind, about, page) select $1, 'people', gen_random_uuid(), 'users' from generate_series(1, 100)", sam.M.Id);
            Assert.Equal(HttpStatusCode.TooManyRequests, (await See(sam, $"/api/admin/members/{owner.M.Id}")).Status);
            Assert.Equal(HttpStatusCode.TooManyRequests, (await See(sam, $"/api/admin/members/{owner.M.Id}")).Status);
            Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from notifications where user_id = $1 and title = 'Sam Testing has looked at a lot of members'", owner.M.Id));
            await Assert.ThrowsAnyAsync<Exception>(() => api.Database.RunAsync("delete from staff_looks where staff = $1", sam.M.Id));

            // a member who's lost their email address: two people, both addresses told, and it can be stopped
            var to = $"lost-{Guid.NewGuid():N}@example.com";
            var move = new JsonObject { ["userId"] = member.Id.ToString(), ["email"] = to, ["how"] = "Rang back on the checked mobile, and they knew their last three top-ups." };
            (status, said) = ((await Act(sam, "account-email", move)) is var r ? (r.Status, r.Said.ToJsonString()) : default);
            Assert.Equal(HttpStatusCode.Conflict, status);
            await Act(owner, "staff-ask", new JsonObject { ["id"] = (long)(await api.Database.RunAsync("select id from staff_asks where asked_by = $1 order by id desc limit 1", sam.M.Id))!, ["ok"] = true });
            var (done, answer) = await Act(sam, "account-email", move);
            Assert.Equal(HttpStatusCode.OK, done);
            Assert.StartsWith("Started. Their account moves at ", answer["note"]!.ToString(), StringComparison.Ordinal);
            Assert.Contains("lost this email address", LastNotice(mail, member.Email), StringComparison.Ordinal);
            Assert.Equal(HttpStatusCode.OK, (await Act(sam, "account-email-stop", new JsonObject { ["userId"] = member.Id.ToString() })).Status);
            Assert.Equal("staff", await api.Database.RunAsync("select stopped_why from signin.lifts where user_id = $1", member.Id));
            owner.Key.Dispose();
            sam.Key.Dispose();
        }
    }
}
