using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What keeps an account its owner's (migration 181; build 29): passwords tried by scripts, another check before what matters, where
/// they're logged in, "This wasn't me", and sessions that are no use away from the device they began on.
/// </summary>
public sealed partial class OwnSignInTests
{
    private const string Chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

    /// <summary>Everybody's wrong passwords of the last few minutes, gone: each test starts with nobody trying.</summary>
    private async Task QuietAsync()
    {
        await api.Database.RunAsync("delete from signin.guess_minutes");
        await api.Database.RunAsync("delete from signin.guesses");
    }

    [Fact]
    public async Task NobodyIsLockedOutOfTheirOwnAccountByWhatOthersTry()
    {
        var (host, mail) = Own();
        using (host)
        {
            await QuietAsync();
            var c = host.CreateClient();
            var m = await JoinAsync(c, mail, NewIp());
            var nobody = $"nobody-{Guid.NewGuid():N}@example.com";

            // ten wrong passwords, each from a device and a network of its own: that's the lot, for them
            async Task<(HttpStatusCode, string?, string?)> TryAsync(string email, string password, string? device = null)
            {
                var res = await Post(c, "/api/auth/signin", new JsonObject { ["email"] = email, ["password"] = password }, NewIp(), device ?? SignInCodes.Token());
                var o = await Json(res);
                return (res.StatusCode, Error(o), o["code"]?.ToString());
            }
            foreach (var email in new[] { m.Email, nobody })
            {
                for (var i = 0; i < 10; i++) Assert.Equal((HttpStatusCode.BadRequest, AuthWords.Word("badLogin"), null), await TryAsync(email, $"leaked-password-{i}"));
                // the right one or not, and whether or not there's an account: the same words, so nothing's learnt
                Assert.Equal((HttpStatusCode.TooManyRequests, AuthWords.Word("shut"), "shut"), await TryAsync(email, Password));
                Assert.Equal((HttpStatusCode.TooManyRequests, AuthWords.Word("shut"), "shut"), await TryAsync(email.ToUpperInvariant(), "leaked-password-11"));
            }

            // the member, on their own device, never notices
            Assert.NotNull((await SignInAsync(c, m.Email, NewIp(), m.Device))["session"]);
            // and from a new one there's a code by email, or a passkey: never only the password
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, NewIp(), m.Device)).StatusCode);
            Assert.Equal(1, Mails(mail, m.Email, "reset your Tyrebiter password"));

            // a quarter of an hour later it's open again; then another ten, and it's shut for twice as long
            await api.Database.RunAsync("update signin.guesses set shut_until = now() - interval '1 second'");
            for (var i = 0; i < 10; i++) Assert.Equal(AuthWords.Word("badLogin"), (await TryAsync(m.Email, $"another-{i}")).Item2);
            Assert.Equal("shut", (await TryAsync(m.Email, "another-11")).Item3);
            Assert.Equal(30.0, Convert.ToDouble(await api.Database.RunAsync("select round(extract(epoch from max(shut_until) - now()) / 60) from signin.guesses"), System.Globalization.CultureInfo.InvariantCulture));

            // what's kept of it says nothing about whose it was
            Assert.Equal(2L, await api.Database.RunAsync("select count(*) from signin.guesses"));

            // ten wrong ones on the member's own device, and it's one we don't know again: somebody sitting at it gets no more than anyone else
            for (var i = 0; i < 10; i++) Assert.Equal(AuthWords.Word("badLogin"), (await TryAsync(m.Email, $"guess-{i}", m.Device)).Item2);
            Assert.Equal("shut", (await TryAsync(m.Email, Password, m.Device)).Item3);
        }
    }

    [Fact]
    public async Task APasswordListTriedOnManyAccountsHasToWorkForEachOne()
    {
        var (host, mail) = Own();
        using (host)
        {
            await QuietAsync();
            var c = host.CreateClient();
            var m = await JoinAsync(c, mail, NewIp());
            var guesses = host.Services.GetRequiredService<Guesses>();
            await guesses.SayAsync();
            Assert.Equal(0, guesses.LogInBits);

            // a few hundred people having a busy morning, a quarter of them with the wrong password first: nothing's asked of anyone
            for (var i = 0; i < 300; i++) guesses.Saw(RandomNumberGenerator.GetBytes(32), wrong: i % 4 == 0);
            await guesses.SayAsync();
            Assert.Equal(0, guesses.LogInBits);

            // a list that leaked somewhere else, one password on each of a thousand addresses: from here a device we don't know has a sum to do
            for (var i = 0; i < 1000; i++) guesses.Saw(RandomNumberGenerator.GetBytes(32), wrong: true);
            await guesses.SayAsync();
            Assert.Equal(18, guesses.LogInBits);

            var ip = NewIp();
            var device = SignInCodes.Token();
            var res = await Post(c, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, ip, device);
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            var said = await Json(res);
            Assert.Equal("puzzle", said["code"]!.ToString());
            var puzzle = said["puzzle"]!.AsObject();
            Assert.Equal(18, (int)puzzle["bits"]!);

            // the member on their own device isn't asked for anything
            Assert.NotNull((await SignInAsync(c, m.Email, NewIp(), m.Device))["session"]);

            JsonObject Solved(JsonObject p)
            {
                var o = p.DeepClone().AsObject();
                long n = 0;
                while (!Puzzles.Right(o["id"]!.ToString(), (int)o["bits"]!, n)) n++;
                o["n"] = n;
                return o;
            }
            async Task<JsonObject> WithAsync(JsonNode p) => await Json(await Post(c, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password, ["puzzle"] = p }, ip, device));

            // one that isn't solved, made easier, kept for later, or made up, gets nowhere
            var wrong = Solved(puzzle);
            wrong["n"] = (long)wrong["n"]! + 1;
            if (Puzzles.Right(wrong["id"]!.ToString(), 18, (long)wrong["n"]!)) wrong["n"] = (long)wrong["n"]! + 1;
            Assert.Equal("puzzle", (await WithAsync(wrong))["code"]!.ToString());
            var easier = puzzle.DeepClone().AsObject();
            easier["bits"] = 1;
            Assert.Equal("puzzle", (await WithAsync(Solved(easier)))["code"]!.ToString());
            var later = puzzle.DeepClone().AsObject();
            later["until"] = (long)later["until"]! + 86_400;
            Assert.Equal("puzzle", (await WithAsync(Solved(later)))["code"]!.ToString());
            var made = new JsonObject { ["id"] = "aaaaaaaaaaaaaaaaaaaaaa", ["bits"] = 18, ["until"] = DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds(), ["sig"] = puzzle["sig"]!.ToString() };
            Assert.Equal("puzzle", (await WithAsync(Solved(made)))["code"]!.ToString());

            // solved, and it goes on as it always does (a new device: a code by email); the same answer never works twice
            var solved = Solved(puzzle);
            Assert.NotNull((await WithAsync(solved))["check"]);
            Assert.Equal("puzzle", (await WithAsync(solved.DeepClone()))["code"]!.ToString());

            // a forgotten password the same, but not on a device they've used
            Assert.Equal("puzzle", (await Json(await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, ip, device)))["code"]!.ToString());
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, NewIp(), m.Device)).StatusCode);

            // whoever's turned away for it and never comes back is counted, so it's asked for until they've stopped; the one who did it isn't
            await guesses.SayAsync();
            async Task<long> TurnedAsync() => Convert.ToInt64(await api.Database.RunAsync("select coalesce(sum(turned), 0) from signin.guess_minutes"), System.Globalization.CultureInfo.InvariantCulture);
            var before = await TurnedAsync();
            Assert.InRange(before, 1, 20);
            await Post(c, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = "not-hers-at-all" }, NewIp(), SignInCodes.Token());
            await guesses.SayAsync();
            Assert.Equal(before + 1, await TurnedAsync());

            // and when it stops, so does the sum
            await api.Database.RunAsync("update signin.guess_minutes set at = at - interval '10 minutes'");
            await QuietAsync();
            await host.Services.GetRequiredService<Data.Db>().ScalarAsync(Data.Caller.Service, "select 1");
        }
    }

    [Fact]
    public async Task WhatMattersNeedsThemToShowItsThemAgain()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await StaleAsync(m);

            // everything that changes how the account's logged in to, who can act for it, or closes it
            (string Path, JsonObject Body)[] presses =
            [
                ("/api/auth/password", new() { ["password"] = "a-thiefs-own-passphrase" }), ("/api/auth/email", new() { ["email"] = $"thief-{Guid.NewGuid():N}@example.com" }),
                ("/api/auth/security", new() { ["op"] = "passkey-start" }), ("/api/auth/security", new() { ["op"] = "totp-start" }), ("/api/auth/security", new() { ["op"] = "recovery-new" }),
                ("/api/account/close", []), ("/api/account/delete", new() { ["confirm"] = "DELETE" }), ("/api/account/api", new() { ["op"] = "register" }),
            ];
            foreach (var (path, body) in presses)
            {
                var res = await Post(c, path, body.DeepClone().AsObject(), ip, m.Device, m.Access);
                Assert.Equal((path, HttpStatusCode.Forbidden, "fresh"), (path, res.StatusCode, (await Json(res))["code"]?.ToString()));
            }
            Assert.Equal(0, Mails(mail, m.Email, "A change to your Tyrebiter log-in"));
            Assert.Equal(true, await api.Database.RunAsync("select deleted_at is null from profiles where id = $1", m.Id));

            // a code to their own email, which whoever's at the keyboard hasn't got
            var said = await Json(await Post(c, "/api/auth/fresh", [], ip, m.Device, m.Access));
            var check = said["check"]!.AsObject();
            Assert.Equal("email", check["methods"]![0]!.ToString());
            var ticket = check["ticket"]!.ToString();
            var code = CodeFor(mail, m.Email, "is your Tyrebiter security code");
            lock (mail.Sent) Assert.Contains("Never give it to anyone", mail.Sent.Last((s) => s.To == m.Email).Text, StringComparison.Ordinal);

            // it's only for the session that asked: not somebody else's, and not nobody's
            var other = await JoinAsync(c, mail, ip);
            Assert.Equal(AuthWords.Word("freshExpired"), Error(await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = ticket, ["method"] = "email", ["code"] = code }, ip, other.Device, other.Access))));
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = ticket, ["method"] = "email", ["code"] = code }, ip, m.Device)).StatusCode);

            var ok = await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = ticket, ["method"] = "email", ["code"] = code }, ip, m.Device, m.Access));
            Assert.True((bool)ok["fresh"]!);
            Assert.Null(ok["session"]);
            Assert.True((bool)(await Json(await Post(c, "/api/auth/fresh", [], ip, m.Device, m.Access)))["fresh"]!);

            // and now the same press goes through, under the same name it had the first time
            var press = Req(HttpMethod.Post, "/api/auth/password", new JsonObject { ["password"] = "a-new-test-passphrase" }, ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(press)).StatusCode);

            // somebody with a second step is asked for that, never for an emailed code (whoever's in their email as well gets no further)
            var strong = await JoinAsync(c, mail, ip);
            var (key, step, _) = await AddAppAsync(c, mail, strong, ip);
            await StaleAsync(strong);
            check = (await Json(await Post(c, "/api/auth/fresh", [], ip, strong.Device, strong.Access)))["check"]!.AsObject();
            Assert.Equal(["totp", "recovery"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            Assert.Equal(0, Mails(mail, strong.Email, "is your Tyrebiter security code"));
            ok = await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "totp", ["code"] = Totp.Code(key, step + 1) }, ip, strong.Device, strong.Access));
            Assert.True((bool)ok["fresh"]!);
        }
    }

    [Fact]
    public async Task APressThatNeededACheckFirstIsDoneTheSecondTimeItsSent()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await StaleAsync(m);
            var name = $"press-{Guid.NewGuid():N}";
            async Task<(HttpStatusCode, JsonObject)> PressAsync()
            {
                var req = Req(HttpMethod.Post, "/api/account/close", [], ip, m.Device, m.Access);
                req.Headers.Add("Idempotency-Key", name);
                var res = await c.SendAsync(req);
                return (res.StatusCode, await Json(res));
            }
            var (status, said) = await PressAsync();
            Assert.Equal((HttpStatusCode.Forbidden, "fresh"), (status, said["code"]!.ToString()));
            await ManageAsync(c, mail, m, ip);
            (status, _) = await PressAsync();
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from contact_messages where user_id = $1", m.Id));
            (status, _) = await PressAsync();
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from contact_messages where user_id = $1", m.Id));
        }
    }

    [Fact]
    public async Task TheySeeWhereTheyreLoggedInAndALoggedOutTokenStopsWorkingAtOnce()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // a second device, in another state
            var laptop = SignInCodes.Token();
            var check = (await SignInAsync(c, m.Email, ip, laptop))["check"]!.AsObject();
            var req = Req(HttpMethod.Post, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, ip, laptop);
            req.Headers.Add("X-Geo-Country", "AU");
            req.Headers.Add("X-Geo-Region", "VIC");
            var there = SessionOf(await Json(await c.SendAsync(req)), m.Email, laptop);

            var page = await SecurityOf(c, m, ip);
            var where = page["sessions"]!.AsArray().Select((x) => x!.AsObject()).ToList();
            Assert.Equal(2, where.Count);
            Assert.True((bool)where[0]["here"]!);
            Assert.Equal("the Tyrebiter app on iPhone", where[1]["device"]!.ToString());
            Assert.Equal("VIC", where[1]["place"]!.ToString());
            Assert.DoesNotContain("198.51.100", page.ToJsonString(), StringComparison.Ordinal);

            async Task<bool> InAsync(string token) => (await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/me", null, ip, token: token))))["profile"] is JsonObject;
            Assert.True(await InAsync(there.Access));
            // logged out there, from here: its token's no good from that moment, though it has a quarter of an hour left to run
            Assert.Equal(AuthWords.Word("sessionEnded"), (await Op(c, m, ip, new JsonObject { ["op"] = "end", ["id"] = where[1]["id"]!.ToString() }))["message"]!.ToString());
            Assert.False(await InAsync(there.Access));
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = there.Refresh }, ip, laptop)).StatusCode);
            Assert.True(await InAsync(m.Access));
            // and that device isn't one we know any more
            Assert.NotNull((await SignInAsync(c, m.Email, ip, laptop))["check"]);

            // somebody else's session isn't theirs to end
            var other = await JoinAsync(c, mail, ip);
            var theirs = (await SecurityOf(c, other, ip))["sessions"]![0]!["id"]!.ToString();
            await Op(c, m, ip, new JsonObject { ["op"] = "end", ["id"] = theirs });
            Assert.True(await InAsync(other.Access));

            // another server hears of it within a second or so (by looking, as each does)
            using var second = host.WithWebHostBuilder((_) => { });
            var elsewhere = second.CreateClient();
            Assert.Equal(HttpStatusCode.OK, (await elsewhere.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, token: other.Access))).StatusCode);
            await Op(c, other, ip, new JsonObject { ["op"] = "end-rest" });
            Assert.True(await InAsync(other.Access));
            await Post(c, "/api/auth/signout", new JsonObject { ["refresh_token"] = other.Refresh }, ip, other.Device, other.Access);
            Assert.False(await InAsync(other.Access));
            await second.Services.GetRequiredService<EndedSessions>().LookAsync();
            Assert.Equal(HttpStatusCode.Unauthorized, (await elsewhere.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, token: other.Access))).StatusCode);

            // closed by our team: out everywhere, from that moment
            await api.Database.RunAsync("update profiles set suspended = true where id = $1", m.Id);
            await host.Services.GetRequiredService<EndedSessions>().LookAsync();
            Assert.False(await InAsync(m.Access));
        }
    }

    [Fact]
    public async Task ThisWasntMeLocksTheAccountAndUndoesWhatWasChanged()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await api.Database.RunAsync("update signin.sessions set created_at = created_at - interval '40 days' where user_id = $1", m.Id);
            // somebody gets in (and into the member's email for long enough to have the code), and does what they do: their own email, a passkey-like
            // step of their own, a new password
            var thiefs = $"thief-{Guid.NewGuid():N}@example.com";
            await Post(c, "/api/auth/email", new JsonObject { ["email"] = thiefs }, ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/email/verify", new JsonObject { ["code"] = CodeFor(mail, thiefs, "change your Tyrebiter email") }, ip, m.Device, m.Access)).StatusCode);
            var thief = m with { Email = thiefs };
            await AddAppAsync(c, mail, thief, ip);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-thiefs-own-passphrase" }, ip, m.Device, m.Access)).StatusCode);
            await api.Database.RunAsync("insert into api_apps (owner_id, name, purpose, website, contact, callbacks, scopes, client_id, secret_hash, secret_hint, terms, status) values ($1, 'Lister', repeat('It lists things. ', 4), 'https://example.com', 'a@example.com', '{https://example.com/back}', '{read,write}', $2, repeat('a', 64), 'aaaa', '2026-12-25', 'approved')",
                m.Id, $"tba_{Guid.NewGuid():N}");
            await api.Database.RunAsync("insert into api_grants (app_id, user_id, scopes, terms, acks) select id, owner_id, '{read,write}', '2026-12-25', '{owner}' from api_apps where owner_id = $1", m.Id);

            // the member reads the email sent to the address it was before
            string link;
            lock (mail.Sent) link = mail.Sent.Last((s) => s.To == m.Email && s.Text.Contains($"was changed to {thiefs}", StringComparison.Ordinal)).Text.Split("/not-me#")[1].Trim();
            var look = await Json(await Post(c, "/api/auth/not-me", new JsonObject { ["token"] = link }, ip));
            Assert.Equal("email", look["kind"]!.ToString());
            Assert.False((bool)look["used"]!);
            // (looking changes nothing: programs that check emails open every link)
            Assert.Equal(true, await api.Database.RunAsync("select locked_at is null from signin.accounts where user_id = $1", m.Id));

            var done = await Json(await Post(c, "/api/auth/not-me", new JsonObject { ["token"] = link, ["lock"] = true }, ip));
            Assert.Contains("o•••@example.com", done["message"]!.ToString(), StringComparison.Ordinal);
            Assert.False((bool)done["sales"]!);
            // and whoever has the address it was changed to hears it's been changed back, in case it was the member after all
            lock (mail.Sent)
            {
                var said = Assert.Single(mail.Sent, (s) => s.To == thiefs && s.Subject == AuthWords.Mail("putBackMailSubject"));
                Assert.EndsWith("/contact", said.Text, StringComparison.Ordinal);
                Assert.DoesNotContain(m.Email, said.Text, StringComparison.Ordinal);
            }

            // out, at once; the email's theirs again; the step and the application are gone; nothing's trusted; nobody gets in with any password
            Assert.Equal(HttpStatusCode.Unauthorized, (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, token: m.Access))).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device)).StatusCode);
            Assert.Equal(m.Email, await api.Database.RunAsync("select email from profiles where id = $1", m.Id));
            Assert.Equal(0L, await api.Database.RunAsync("select count(*) from signin.factors where user_id = $1", m.Id));
            Assert.Equal(0L, await api.Database.RunAsync("select count(*) from api_grants where user_id = $1", m.Id));
            Assert.Equal("locked_by_you", (await SignInAsync(c, m.Email, ip, m.Device, "a-thiefs-own-passphrase"))["code"]!.ToString());
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, m.Email, ip, m.Device)));
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from account_locks where user_id = $1 and opened_at is null", m.Id));

            // a code to their own email and a new password, and it's theirs
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, ip, m.Device)).StatusCode);
            var res = await Json(await Post(c, "/api/auth/forgot/verify", new JsonObject { ["email"] = m.Email, ["code"] = CodeFor(mail, m.Email, "reset your Tyrebiter password") }, ip, m.Device));
            var back = SessionOf(res, m.Email, m.Device);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-member-again-passphrase" }, ip, m.Device, back.Access)).StatusCode);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device, "a-member-again-passphrase"))["session"]);
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from account_locks where user_id = $1 and opened_at is not null", m.Id));
            Assert.Equal(["opened", "locked"], (await SecurityOf(c, back, ip))["changes"]!.AsArray().Select((x) => x!["kind"]!.ToString()).Where((k) => k is "opened" or "locked"));

            // the link again only says so; one that's made up, or a month old, says it's run out
            Assert.Equal(AuthWords.Word("notMeAgain"), (await Json(await Post(c, "/api/auth/not-me", new JsonObject { ["token"] = link, ["lock"] = true }, ip)))["message"]!.ToString());
            Assert.Equal(true, await api.Database.RunAsync("select locked_at is null from signin.accounts where user_id = $1", m.Id));
            Assert.Equal("not_me_gone", (await Json(await Post(c, "/api/auth/not-me", new JsonObject { ["token"] = SignInCodes.Token(), ["lock"] = true }, ip)))["code"]!.ToString());
        }
    }

    [Fact]
    public async Task CashOutsWaitAfterAChangeAThiefWouldMakeAndToANewAccountTheyreTold()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await api.Database.RunAsync("update profiles set first_name = 'Sam', last_name = 'Hill', authenticated_at = now() where id = $1", m.Id);
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', 500, 'A test')", m.Id);
            JsonObject Ask(string account) => new() { ["op"] = "withdraw", ["amount"] = 50, ["name"] = "Sam Hill", ["bsb"] = "642-818", ["account"] = account };

            // being logged in isn't enough to send money somewhere new
            await StaleAsync(m);
            var res = await Post(c, "/api/balance", Ask("11223344"), ip, m.Device, m.Access);
            Assert.Equal("fresh", (await Json(res))["code"]!.ToString());
            await ManageAsync(c, mail, m, ip);
            res = await Post(c, "/api/balance", Ask("11223344"), ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            lock (mail.Sent) Assert.Contains(mail.Sent, (s) => s.To == m.Email && s.Subject == AuthWords.Mail("noticeMoneyMailSubject") && s.Text.StartsWith("A cash-out of $50.00 was asked for, to a bank account ending 344", StringComparison.Ordinal));
            Assert.Equal(true, await api.Database.RunAsync("select wait_until is null from balance_withdrawals where user_id = $1", m.Id));
            await api.Database.RunAsync("update balance_withdrawals set status = 'paid', paid_at = now(), paid_ref = 'TEST-1' where user_id = $1", m.Id);

            // to the same account again: nothing to ask, and nobody to tell
            await StaleAsync(m);
            var told = mail.Sent.Count;
            res = await Post(c, "/api/balance", Ask("11223344"), ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(told, mail.Sent.Count);
            await api.Database.RunAsync("update balance_withdrawals set status = 'paid', paid_at = now(), paid_ref = 'TEST-2' where user_id = $1 and status = 'requested'", m.Id);

            // after a forgotten password, three days go by before any of it's paid: long enough for the member to read their email
            await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, ip, m.Device);
            var back = SessionOf(await Json(await Post(c, "/api/auth/forgot/verify", new JsonObject { ["email"] = m.Email, ["code"] = CodeFor(mail, m.Email, "reset your Tyrebiter password") }, ip, m.Device)), m.Email, m.Device);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-reset-test-passphrase" }, ip, m.Device, back.Access)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/balance", Ask("55667788"), ip, m.Device, back.Access)).StatusCode);
            Assert.Equal(72.0, Convert.ToDouble(await api.Database.RunAsync("select round(extract(epoch from wait_until - now()) / 3600) from balance_withdrawals where user_id = $1 and status = 'requested'", m.Id), System.Globalization.CultureInfo.InvariantCulture));
            var paid = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => api.Database.RunAsync("update balance_withdrawals set status = 'paid', paid_at = now(), paid_ref = 'TEST-3' where user_id = $1 and status = 'requested'", m.Id));
            Assert.StartsWith("withdrawal_waiting:", paid.MessageText, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task JoiningSaysNothingAboutWhoHasAnAccountAndACodeIsItsOwnDevices()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var m = await JoinAsync(c, mail, NewIp());
            async Task<(HttpStatusCode, string)> AskAsync(string email, string device) =>
                await Post(c, "/api/auth/join", new JsonObject { ["email"] = email, ["password"] = "somebody-elses-passphrase", ["terms"] = true }, NewIp(), device) is var r ? (r.StatusCode, await r.Content.ReadAsStringAsync()) : default;

            // an address with an account, and one without: the same answer, and the account's owner hears about it
            var fresh = $"new-{Guid.NewGuid():N}@example.com";
            var thiefs = SignInCodes.Token();
            Assert.Equal(await AskAsync(fresh, thiefs), await AskAsync(m.Email, thiefs));
            Assert.Equal(1, Mails(mail, m.Email, AuthWords.Mail("joinTakenMailSubject")));
            await AskAsync(m.Email, thiefs);
            Assert.Equal(1, Mails(mail, m.Email, AuthWords.Mail("joinTakenMailSubject")));
            Assert.NotNull((await SignInAsync(c, m.Email, NewIp(), m.Device))["session"]);

            // somebody typed a stranger's email into the form, with a password of their own; then the stranger joins for themselves
            var mine = SignInCodes.Token();
            await Post(c, "/api/auth/join", new JsonObject { ["email"] = fresh, ["password"] = Password, ["terms"] = true }, NewIp(), mine);
            await AskAsync(fresh, thiefs);
            string[] codes;
            lock (mail.Sent) codes = [.. mail.Sent.Where((s) => s.To == fresh && s.Subject.Contains("is your Tyrebiter code", StringComparison.Ordinal)).Select((s) => s.Subject[..6])];
            Assert.Equal(3, codes.Length);
            // nothing's made until a code's typed, and neither's any use on the other's device
            Assert.Equal(0L, await api.Database.RunAsync("select count(*) from auth.users where email = $1", fresh));
            async Task<JsonObject> VerifyAsync(string code, string device) => await Json(await Post(c, "/api/auth/join/verify", new JsonObject { ["email"] = fresh, ["code"] = code }, NewIp(), device));
            if (codes[2] != codes[1]) Assert.Equal(AuthWords.Word("badCode"), Error(await VerifyAsync(codes[2], mine)));
            // wrong ones typed on the thief's never use up the member's five tries
            for (var i = 0; i < 6; i++) await VerifyAsync("000000", thiefs);
            var joined = await VerifyAsync(codes[1], mine);
            Assert.NotNull(joined["session"]);
            // and the password's the one that went with that code
            Assert.NotNull((await SignInAsync(c, fresh, NewIp(), mine))["session"]);
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, fresh, NewIp(), mine, "somebody-elses-passphrase")));
            Assert.Equal(AuthWords.Word("badCode"), Error(await VerifyAsync(codes[2], thiefs)));
        }
    }

    /// <summary>What an app keeps in its phone's own chip: a key that never leaves it, and can sign.</summary>
    private sealed class PhoneKey : IDisposable
    {
        private readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        public string Public => Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());

        public string Proof(string refresh) => Convert.ToBase64String(key.SignData(Encoding.UTF8.GetBytes(DeviceProof.Says(refresh)), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));

        public void Dispose() => key.Dispose();
    }

    [Fact]
    public async Task AnAppsSessionIsNoUseWithoutThePhoneItBeganOn()
    {
        var (host, mail) = Own();
        using (host)
        using (var phone = new PhoneKey())
        using (var thiefs = new PhoneKey())
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            async Task<HttpResponseMessage> With(string path, JsonObject body, PhoneKey? key, string? proofOf)
            {
                var req = Req(HttpMethod.Post, path, body, ip, m.Device);
                if (key is not null) req.Headers.Add("X-Device-Key", key.Public);
                if (key is not null && proofOf is not null) req.Headers.Add("X-Device-Proof", key.Proof(proofOf));
                return await c.SendAsync(req);
            }
            async Task<Member> InAsync() => SessionOf(await Json(await With("/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, phone, null)), m.Email, m.Device);

            var on = await InAsync();
            Assert.Equal("app", await api.Database.RunAsync("select key_how from signin.sessions where user_id = $1 order by created_at desc limit 1", m.Id));
            // carried on by the phone's own key, and the app's told it's tied to it (so it never asks without its proof)
            var res = await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = on.Refresh }, phone, on.Refresh);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var carried = (await Json(res))["session"]!;
            Assert.True((bool)carried["tied"]!);
            var next = carried["refresh_token"]!.ToString();

            // everything else copied off the phone, and tried from somewhere else: with no proof, with another key's, or with one for another token
            res = await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = next }, null, null);
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
            Assert.Equal("unproved", await api.Database.RunAsync("select ended_why from signin.sessions where user_id = $1 order by created_at desc limit 1", m.Id));
            on = await InAsync();
            Assert.Equal(HttpStatusCode.Unauthorized, (await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = on.Refresh }, thiefs, on.Refresh)).StatusCode);
            on = await InAsync();
            Assert.Equal(HttpStatusCode.Unauthorized, (await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = on.Refresh }, phone, "another-token")).StatusCode);

            // one that began before the app had a key is tied to it the next time it's carried on
            res = await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, null, null);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            carried = (await Json(res))["session"]!;
            Assert.False((bool)carried["tied"]!);
            next = carried["refresh_token"]!.ToString();
            res = await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = next }, phone, next);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            carried = (await Json(res))["session"]!;
            Assert.True((bool)carried["tied"]!);
            next = carried["refresh_token"]!.ToString();
            Assert.Equal(HttpStatusCode.Unauthorized, (await With("/api/auth/refresh", new JsonObject { ["refresh_token"] = next }, null, null)).StatusCode);
        }
    }

    /// <summary>A browser that looks after a key of its own, as Chrome does it: what it signs, and what it sends.</summary>
    private sealed class BrowserKey : IDisposable
    {
        private readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        public string Sign(string challenge, bool first, string typ = "dbsc+jwt")
        {
            var q = key.ExportParameters(false).Q;
            var head = new JsonObject { ["alg"] = "ES256", ["typ"] = typ };
            if (first) head["jwk"] = new JsonObject { ["kty"] = "EC", ["crv"] = "P-256", ["x"] = SignInCodes.Base64Url(q.X!), ["y"] = SignInCodes.Base64Url(q.Y!) };
            var said = $"{SignInCodes.Base64Url(Encoding.UTF8.GetBytes(head.ToJsonString()))}.{SignInCodes.Base64Url(Encoding.UTF8.GetBytes(new JsonObject { ["jti"] = challenge }.ToJsonString()))}";
            return $"{said}.{SignInCodes.Base64Url(key.SignData(Encoding.ASCII.GetBytes(said), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation))}";
        }

        public void Dispose() => key.Dispose();
    }

    [Fact]
    public async Task CookiesCopiedOffAComputerAreNoUseOnAnother()
    {
        var (host, mail) = Own();
        using (host)
        using (var chrome = new BrowserKey())
        using (var thiefs = new BrowserKey())
        {
            // (each request carries only the cookies it's given)
            var c = host.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false });
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var jar = new Dictionary<string, string>();
            async Task<HttpResponseMessage> Browse(string path, JsonObject? body, Action<HttpRequestMessage>? more = null, string agent = Chrome, HttpMethod? method = null)
            {
                var req = Req(method ?? HttpMethod.Post, path, body, ip, origin: Origin, cookies: jar.Count > 0 ? string.Join("; ", jar.Select((x) => $"{x.Key}={x.Value}")) : null);
                req.Headers.Remove("User-Agent");
                req.Headers.TryAddWithoutValidation("User-Agent", agent);
                more?.Invoke(req);
                var res = await c.SendAsync(req);
                foreach (var h in res.Headers.TryGetValues("Set-Cookie", out var set) ? set : [])
                {
                    var (name, value) = (h.Split('=')[0], h.Split(';')[0][(h.IndexOf('=', StringComparison.Ordinal) + 1)..]);
                    if (value.Length == 0) jar.Remove(name);
                    else jar[name] = value;
                }
                return res;
            }
            string? Header(HttpResponseMessage res, string name) => res.Headers.TryGetValues(name, out var v) ? v.Single() : null;

            var check = (await Json(await Browse("/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password })))["check"]!.AsObject();
            var res = await Browse("/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            // it's asked to make a key; Safari, which can't, isn't
            var ask = Header(res, "Secure-Session-Registration")!;
            Assert.StartsWith("(ES256);path=\"/api/auth/device\";challenge=\"", ask, StringComparison.Ordinal);
            var challenge = ask.Split("challenge=\"")[1].TrimEnd('"');

            // a key shown with something else signed isn't taken
            Assert.Equal(HttpStatusCode.BadRequest, (await Browse("/api/auth/device", null, (r) => r.Headers.Add("Secure-Session-Response", chrome.Sign("something-else", first: true)))).StatusCode);
            res = await Browse("/api/auth/device", null, (r) => r.Headers.Add("Secure-Session-Response", chrome.Sign(challenge, first: true)));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var tied = await Json(res);
            var id = tied["session_identifier"]!.ToString();
            Assert.Equal("/api/auth/device", tied["refresh_url"]!.ToString());
            Assert.Equal("tb_access", tied["credentials"]![0]!["name"]!.ToString());
            Assert.Equal("https://tyrebiter.com.au", tied["scope"]!["origin"]!.ToString());
            Assert.True((bool)(await Json(await Browse("/api/auth/security", null, method: HttpMethod.Get)))["sessions"]!.AsArray().Single((x) => (bool)x!["here"]!)!["tied"]!);

            // a thief with every cookie: for the few minutes the short one has left, and no more
            var stolen = new Dictionary<string, string>(jar);
            stolen.Remove("tb_access");
            (var mine, jar) = (jar, stolen);
            res = await Browse("/api/auth/refresh", []);
            Assert.Equal("bound", (await Json(res))["code"]?.ToString() ?? await res.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
            // they're asked to sign, and can't
            res = await Browse("/api/auth/device", null, (r) => r.Headers.Add("Sec-Secure-Session-Id", id));
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            var wanted = Header(res, "Secure-Session-Challenge")!.Split('"')[1];
            res = await Browse("/api/auth/device", null, (r) => { r.Headers.Add("Sec-Secure-Session-Id", id); r.Headers.Add("Secure-Session-Response", thiefs.Sign(wanted, first: false)); });
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            Assert.False(jar.ContainsKey("tb_access"));

            // the member's own browser renews it without them knowing
            jar = mine;
            jar.Remove("tb_access");
            var proof = chrome.Sign(wanted, first: false);
            res = await Browse("/api/auth/device", null, (r) => { r.Headers.Add("Sec-Secure-Session-Id", id); r.Headers.Add("Secure-Session-Response", proof); });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.True(jar.ContainsKey("tb_access"));
            Assert.Equal(HttpStatusCode.OK, (await Browse("/api/balance", null, method: HttpMethod.Get)).StatusCode);
            // (the page asking for itself, just after: nothing more to do)
            Assert.Equal(HttpStatusCode.OK, (await Browse("/api/auth/refresh", [])).StatusCode);
            // the same proof again, listened in on: refused, with the next thing to sign
            res = await Browse("/api/auth/device", null, (r) => { r.Headers.Add("Sec-Secure-Session-Id", id); r.Headers.Add("Secure-Session-Response", proof); });
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

            // logged out, even once the short one's run out (a tied one isn't carried on for anybody): the browser's told to forget it
            jar.Remove("tb_access");
            await Browse("/api/auth/signout", []);
            Assert.Equal("signout", await api.Database.RunAsync("select ended_why from signin.sessions where key_id = $1::uuid", id));
            res = await Browse("/api/auth/device", null, (r) => r.Headers.Add("Sec-Secure-Session-Id", id));
            Assert.Equal("""{"continue":false}""", await res.Content.ReadAsStringAsync());
        }
    }

    [Fact]
    public async Task ACopiedLogInThatTurnsUpInAnotherBrowserGetsNowhere()
    {
        var (host, mail) = Own();
        using (host)
        {
            // (each request carries only the cookies it's given)
            var c = host.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false });
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // Safari, which can't tie a log-in to the computer
            var first = await c.SendAsync(Req(HttpMethod.Post, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, ip, origin: Origin));
            var dev = first.Headers.GetValues("Set-Cookie").Single((h) => h.StartsWith("tb_dev=", StringComparison.Ordinal)).Split(';')[0];
            var check = (await Json(first))["check"]!.AsObject();
            var res = await c.SendAsync(Req(HttpMethod.Post, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, ip, origin: Origin, cookies: dev));
            Assert.False(res.Headers.Contains("Secure-Session-Registration"));
            var refresh = res.Headers.GetValues("Set-Cookie").Single((h) => h.StartsWith("tb_refresh=", StringComparison.Ordinal)).Split(';')[0];

            var elsewhere = Req(HttpMethod.Post, "/api/auth/refresh", [], ip, origin: Origin, cookies: $"{dev}; {refresh}");
            elsewhere.Headers.Remove("User-Agent");
            elsewhere.Headers.TryAddWithoutValidation("User-Agent", Chrome);
            Assert.Equal(HttpStatusCode.Unauthorized, (await c.SendAsync(elsewhere)).StatusCode);
            // and the member's own carries on, none the wiser
            Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(Req(HttpMethod.Post, "/api/auth/refresh", [], ip, origin: Origin, cookies: $"{dev}; {refresh}"))).StatusCode);
        }
    }

    [Fact]
    public async Task WhatTheyveJustShownItsThemForIsDoneOnThatPageAndNowhereElse()
    {
        var (host, mail) = Own();
        using (host)
        {
            // (each request carries only the cookies it's given)
            var c = host.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false });
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            async Task<HttpResponseMessage> Ask(string path, JsonObject body, string? cookies, string? here = null, string? country = null)
            {
                var req = Req(HttpMethod.Post, path, body, ip, origin: Origin, cookies: cookies);
                if (here is not null) req.Headers.Add(Whereabouts.Header, here);
                if (country is not null) req.Headers.Add("X-Geo-Country", country);
                return await c.SendAsync(req);
            }
            static string Jar(HttpResponseMessage res) => string.Join("; ", res.Headers.GetValues("Set-Cookie").Select((h) => h.Split(';')[0]));

            // logged in with the code we email, which is showing who they are: what matters can be changed for a quarter of an hour
            var first = await Ask("/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, null);
            var dev = Jar(first);
            var check = (await Json(first))["check"]!.AsObject();
            var res = await Ask("/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, dev);
            var here = (await Json(res))["here"]!.ToString();
            Assert.Equal(43, here.Length);
            var jar = $"{dev}; {Jar(res)}";
            Assert.DoesNotContain(here, jar, StringComparison.Ordinal);
            // (never the word itself: a copy of the database hasn't got it either)
            Assert.Equal(Convert.ToHexStringLower(SignInCodes.Hash(here)), await api.Database.RunAsync("select encode(fresh_page, 'hex') from signin.sessions where user_id = $1 order by created_at desc limit 1", m.Id));

            // whoever's copied every cookie that minute, and the same person in another window, are asked first
            foreach (var shown in new[] { null, "a-guess-that-is-long-enough-to-be-one", here[..^1] + (here[^1] == 'A' ? 'B' : 'A') })
            {
                res = await Ask("/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, jar, shown);
                Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
                Assert.Equal("fresh", (await Json(res))["code"]!.ToString());
            }
            Assert.Equal(HttpStatusCode.OK, (await Ask("/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, jar, here)).StatusCode);

            // shown again in that other window: it's the one that can now, and the first is asked again
            var fresh = (await Json(await Ask("/api/auth/fresh", [], jar)))["check"]!.AsObject();
            res = await Ask("/api/auth/check", new JsonObject { ["ticket"] = fresh["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "security code") }, jar);
            var other = (await Json(res))["here"]!.ToString();
            Assert.NotEqual(here, other);
            Assert.Equal(HttpStatusCode.OK, (await Ask("/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, jar, other)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Ask("/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, jar, here)).StatusCode);
            // (carrying on is nobody showing who they are, so it's given no word)
            Assert.Null((await Json(await Ask("/api/auth/refresh", [], jar)))["here"]);

            // an app's session is tied to its device's own key: there's no page, and no word
            var app = await SignInAsync(c, m.Email, ip, m.Device);
            Assert.Null(app["here"]);
        }
    }

    [Fact]
    public async Task ALogInCopiedToTheOtherSideOfTheWorldOpensNothingThere()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false });
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            async Task<HttpResponseMessage> From(string? country, HttpMethod method, string path, JsonObject? body, string? cookies)
            {
                var req = Req(method, path, body, ip, origin: Origin, cookies: cookies);
                if (country is not null) req.Headers.Add("X-Geo-Country", country);
                if (country == "AU") req.Headers.Add("X-Geo-Region", "QLD");
                return await c.SendAsync(req);
            }
            static string Jar(HttpResponseMessage res) => string.Join("; ", res.Headers.GetValues("Set-Cookie").Select((h) => h.Split(';')[0]));
            async Task<string> InAsync(string country, string? dev = null)
            {
                var r = await From(country, HttpMethod.Post, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, dev);
                if ((await Json(r))["check"] is not JsonObject check) return $"{dev}; {Jar(r)}";
                dev ??= Jar(r);
                r = await From(country, HttpMethod.Post, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, dev);
                return $"{dev}; {Jar(r)}";
            }

            // at home, and where we can't tell
            var jar = await InAsync("AU");
            foreach (var near in new[] { "AU", null, "" }) Assert.Equal(HttpStatusCode.OK, (await From(near, HttpMethod.Get, "/api/balance", null, jar)).StatusCode);
            // the pass opens nothing from overseas, and nor is it carried on from there: it's over, and its owner's told
            Assert.Equal(HttpStatusCode.Unauthorized, (await From("RU", HttpMethod.Get, "/api/balance", null, jar)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await From("RU", HttpMethod.Post, "/api/auth/refresh", [], jar)).StatusCode);
            Assert.Equal("abroad", await api.Database.RunAsync("select ended_why from signin.sessions where user_id = $1 order by created_at desc limit 1", m.Id));
            Assert.Contains("was used from another country", (string)(await api.Database.RunAsync("select body from notifications where user_id = $1 and title = 'We''ve ended a log-in of yours'", m.Id))!, StringComparison.Ordinal);

            // somebody who's gone there logs in there, once, and carries on both ways: on that device, we stop asking where it is
            var dev = jar.Split("; ").Single((x) => x.StartsWith("tb_dev=", StringComparison.Ordinal));
            jar = await InAsync("ID", dev);
            foreach (var side in new[] { "ID", "AU", "ID" }) Assert.Equal(HttpStatusCode.OK, (await From(side, HttpMethod.Get, "/api/balance", null, jar)).StatusCode);
            var back = await From("AU", HttpMethod.Post, "/api/auth/refresh", [], jar);
            Assert.Equal(HttpStatusCode.OK, back.StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await From("AU", HttpMethod.Get, "/api/balance", null, $"{dev}; {Jar(back)}")).StatusCode);
        }
    }

    [Theory]
    [InlineData("Chrome on Windows", "Chrome on Windows", true)]
    [InlineData("Chrome on Windows", "Edge on Windows", false)]
    [InlineData("Chrome on Windows", "Chrome on Mac", false)]
    [InlineData("Safari on iPad", "Safari on Mac", true)]
    [InlineData("Chrome on Android", "Chrome on Linux", true)]
    [InlineData("the Tyrebiter app on iPhone", "Safari on iPhone", false)]
    [InlineData("a browser on Windows", "Chrome on Windows", true)]
    [InlineData("a new device", "Chrome on Mac", true)]
    [InlineData(null, "Chrome on Mac", true)]
    public void ASessionNeverMovesToAnotherKindOfBrowser(string? began, string now, bool could) => Assert.Equal(could, DeviceNames.SameKind(began, now));

    [Fact]
    public async Task ATokenSignedAnyOtherWayIsNobodys()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var parts = m.Access.Split('.');
            async Task<HttpStatusCode> WithAsync(string token) => (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, token: token))).StatusCode;
            Assert.Equal(HttpStatusCode.OK, await WithAsync(m.Access));
            static string B(string s) => SignInCodes.Base64Url(Encoding.UTF8.GetBytes(s));
            // unsigned; signed with our public key as if it were a password; somebody else's key; our own, changed
            Assert.Equal(HttpStatusCode.Unauthorized, await WithAsync($"{B("""{"alg":"none","typ":"JWT"}""")}.{parts[1]}."));
            var head = B("""{"alg":"HS256","typ":"JWT"}""");
            var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(Signing.ExportSubjectPublicKeyInfoPem()), Encoding.ASCII.GetBytes($"{head}.{parts[1]}"));
            Assert.Equal(HttpStatusCode.Unauthorized, await WithAsync($"{head}.{parts[1]}.{SignInCodes.Base64Url(mac)}"));
            using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            Assert.Equal(HttpStatusCode.Unauthorized, await WithAsync($"{parts[0]}.{parts[1]}.{SignInCodes.Base64Url(other.SignData(Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"), HashAlgorithmName.SHA256))}"));
            var admin = B(Encoding.UTF8.GetString(Microsoft.IdentityModel.Tokens.Base64UrlEncoder.DecodeBytes(parts[1])).Replace("\"aal1\"", "\"aal2\"", StringComparison.Ordinal));
            Assert.Equal(HttpStatusCode.Unauthorized, await WithAsync($"{parts[0]}.{admin}.{parts[2]}"));
            // it's good for a quarter of an hour
            Assert.Equal(15, (new JsonWebToken(m.Access).ValidTo - new JsonWebToken(m.Access).ValidFrom).TotalMinutes, 1);
        }
    }

    [Fact]
    public async Task SecondStepsThatAreLostComeOffAFewDaysLaterUnlessOneIsUsed()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var (key, step, _) = await AddAppAsync(c, mail, m, ip);
            async Task<JsonObject> LostAsync()
            {
                var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
                var asked = (await Json(await Post(c, "/api/auth/check/lost", new JsonObject { ["ticket"] = check["ticket"]!.ToString() }, ip, m.Device)))["check"]!.AsObject();
                Assert.Equal(["email"], asked["methods"]!.AsArray().Select((x) => x!.ToString()));
                Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(await Post(c, "/api/auth/check/lost", new JsonObject { ["ticket"] = asked["ticket"]!.ToString(), ["code"] = "000000" }, ip, m.Device))));
                // (the code's only for this: it doesn't log anybody in)
                var code = Regex.Match(mail.Sent.Last((x) => x.To == m.Email && x.Subject.EndsWith("is your Tyrebiter code", StringComparison.Ordinal)).Subject, @"^\d{6}").Value;
                Assert.Equal(AuthWords.Word("checkExpired"), Error(await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = asked["ticket"]!.ToString(), ["method"] = "email", ["code"] = code }, ip, m.Device))));
                return await Json(await Post(c, "/api/auth/check/lost", new JsonObject { ["ticket"] = asked["ticket"]!.ToString(), ["code"] = code }, ip, m.Device));
            }
            var said = await LostAsync();
            Assert.StartsWith("Done. Your second steps come off at ", said["message"]!.ToString(), StringComparison.Ordinal);
            Assert.EndsWith("nothing will change.", said["message"]!.ToString(), StringComparison.Ordinal);
            Assert.Contains("because they've lost them", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Contains("/not-me#", LastNotice(mail, m.Email), StringComparison.Ordinal);
            // and on their phones
            Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from notifications where user_id = $1 and body like '%because they''ve lost them%'", m.Id));
            Assert.Equal("72", await api.Database.RunAsync("select round(extract(epoch from lifts_at - now()) / 3600)::text from signin.lifts where user_id = $1", m.Id));

            // one of them's used: they weren't lost
            var again = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = again["ticket"]!.ToString(), ["method"] = "totp", ["code"] = Totp.Code(key, step + 1) }, ip, m.Device)).StatusCode);
            Assert.Equal("used", await api.Database.RunAsync("select stopped_why from signin.lifts where user_id = $1", m.Id));

            // asked again, and nobody stops it: they come off on the day, and the clock says so
            await LostAsync();
            var own = (OwnSignIn)host.Services.GetRequiredService<ISignIn>();
            await own.LiftsAsync();
            Assert.Equal("1", await api.Database.RunAsync("select count(*)::text from signin.factors where user_id = $1", m.Id));
            await api.Database.RunAsync("update signin.lifts set lifts_at = now() - interval '1 minute' where user_id = $1 and stopped_at is null", m.Id);
            Assert.True(await own.LiftsAsync() >= 1);
            Assert.Equal("0", await api.Database.RunAsync("select count(*)::text from signin.factors where user_id = $1", m.Id));
            Assert.Contains(mail.Sent, (x) => x.To == m.Email && x.Text.Contains("have been taken off your Tyrebiter account", StringComparison.Ordinal));
            // (a cash-out waits after that, and their password still gets them in on a device they've used)
            Assert.Equal("step", await api.Database.RunAsync("select risky_why from signin.accounts where user_id = $1", m.Id));
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
        }
    }

    [Fact]
    public async Task AnAccountWhoseEmailIsLostMovesAFewDaysLaterUnlessItsBeenUsed()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var own = (OwnSignIn)host.Services.GetRequiredService<ISignIn>();
            var (m, n) = (await JoinAsync(c, mail, ip), await JoinAsync(c, mail, ip));
            var (to, other) = ($"new-{Guid.NewGuid():N}@example.com", $"new-{Guid.NewGuid():N}@example.com");
            var when = await own.EmailLostAsync(m.Id, to, n.Id, "Rang from their checked mobile.");
            await own.EmailLostAsync(n.Id, other, m.Id, "Rang from their checked mobile.");
            Assert.EndsWith("Brisbane time", when, StringComparison.Ordinal);
            Assert.Contains("they've lost this email address", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Contains("/not-me#", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.DoesNotContain(to, LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Contains(mail.Sent, (x) => x.To == to && x.Text.Contains("asked to move a Tyrebiter account to this email address", StringComparison.Ordinal));
            await Assert.ThrowsAsync<SignInRefusedException>(() => own.EmailLostAsync(m.Id, to, n.Id, "Rang again."));
            await api.Database.RunAsync("update signin.lifts set lifts_at = now() - interval '1 minute', asked_at = now() - interval '3 days' where user_id = any($1)", new[] { m.Id, n.Id });
            await api.Database.RunAsync("update signin.sessions set refreshed_at = now() - interval '4 days' where user_id = $1", m.Id);
            await own.LiftsAsync();
            // theirs: everywhere it was logged in is over, and it opens with a code to the new address
            Assert.Equal(to, await api.Database.RunAsync("select email from profiles where id = $1", m.Id));
            Assert.Equal(AuthWords.Word("lockedByYou"), Error(await SignInAsync(c, to, ip, m.Device)));
            Assert.Contains(mail.Sent, (x) => x.To == to && x.Text.Contains("is now under this email address", StringComparison.Ordinal));
            // the other's been used since, so it wasn't lost: nothing's changed, and they're told
            Assert.Equal(n.Email, await api.Database.RunAsync("select email from profiles where id = $1", n.Id));
            Assert.Equal("used", await api.Database.RunAsync("select stopped_why from signin.lifts where user_id = $1", n.Id));
            Assert.Contains(mail.Sent, (x) => x.To == n.Email && x.Text.Contains("so we haven't changed anything", StringComparison.Ordinal));
        }
    }
}
