using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Alarms, and the doors our team can shut with one press (migration 184; Security/Alarms.cs, Security/EndedSessions.cs; build 29): each door
/// stops what it says and nothing else, everywhere at once, and only an owner opens one; everybody can be logged out; a member who rings is
/// helped without anybody here getting into their account; and whoever tries something that's only there to be found sets an alarm off and
/// sees nothing different.
/// </summary>
public sealed partial class OwnSignInTests
{
    private async Task NoneShutAsync(WebApplicationFactory<Program>? host = null)
    {
        await api.Database.RunAsync("delete from settings where key = 'doors'");
        if (host is not null) await host.Services.GetRequiredService<EndedSessions>().LookAsync();
    }

    private static JsonObject Door(string door, bool open, string why = "We're looking into something.") => new() { ["door"] = door, ["open"] = open, ["why"] = why };

    private static async Task<(int Status, string? Code, string? Error)> Told(HttpResponseMessage r) =>
        JsonNode.Parse(await r.Content.ReadAsStringAsync() is { Length: > 0 } s && s[0] == '{' ? s : "{}") is JsonObject o ? ((int)r.StatusCode, o["code"]?.ToString(), o["error"]?.ToString()) : ((int)r.StatusCode, null, null);

    /// <summary>An alarm that's rung without anybody waiting for it: here within a moment.</summary>
    private async Task<JsonObject?> RungAsync(string key)
    {
        for (var i = 0; i < 40; i++)
        {
            if (await api.Database.RunAsync("select to_jsonb(a)::text from security_alarms a where key = $1 and closed_at is null", key) is string found) return JsonNode.Parse(found)!.AsObject();
            await Task.Delay(50);
        }
        return null;
    }

    [Fact]
    public async Task EachDoorShutsWithOnePressAndOnlyAnOwnerOpensIt()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            await NoneShutAsync(host);
            var olive = await MateAsync(c, mail, "Olive", "owner");
            var sam = await MateAsync(c, mail, "Sam", "safety");
            var fay = await MateAsync(c, mail, "Fay", "finance");
            foreach (var s in new[] { olive, sam, fay }) await TouchAsync(s);
            await api.Database.RunAsync("update staff_keys set ok_at = now(), ok_by = $1 where ok_at is null", olive.M.Id);
            await SettledAsync();
            foreach (var s in new[] { sam, fay }) await TouchAsync(s);
            var ip = NewIp();
            var mia = await JoinAsync(c, mail, ip);
            async Task<(int Status, string? Code, string? Error)> Mia(HttpMethod how, string path, JsonObject? body = null) => await Told(await c.SendAsync(Req(how, path, body, ip, mia.Device, mia.Access)));

            try
            {
                // finance can stop cash-outs, from its own page, and sees nothing of the alarms
                var (status, said) = await Act(fay, "door", Door("cashouts", open: false, "Somebody rang about one."));
                Assert.Equal((HttpStatusCode.OK, AdminActions.Word("doorShut"), null), (status, said["note"]!.ToString(), said["page"]));
                Assert.Equal(HttpStatusCode.Forbidden, (await See(fay, "/api/admin/alarms")).Status);
                Assert.Equal("true", JsonNode.Parse((await See(fay, "/api/admin/balances")).Said)!["cashouts_shut"]!.ToString());
                // each only by whose it is, and only an owner opens one
                Assert.Equal(HttpStatusCode.BadRequest, (await Act(fay, "door", Door("changes", open: false))).Status);
                Assert.Equal("Only an owner can open it again.", Error((await Act(fay, "door", Door("cashouts", open: true))).Said));
                Assert.Equal("Only an owner can open it again.", Error((await Act(sam, "door", Door("cashouts", open: true))).Said));
                Assert.Equal(AdminActions.Word("doorWhich"), Error((await Act(sam, "door", new JsonObject { ["door"] = "software", ["why"] = "Just because." })).Said));
                Assert.Equal(HttpStatusCode.OK, (await Act(olive, "door", Door("cashouts", open: true, "It was nothing."))).Status);

                // other companies' software: shut out, and our own website and apps carry on
                Assert.Equal(200, (await Mia(HttpMethod.Get, "/api/partner/v1/metadata")).Status);
                (status, said) = await Act(sam, "door", Door("software", open: false));
                Assert.Equal(HttpStatusCode.OK, status);
                Assert.Equal("Sam Testing", said["page"]!["doors"]!.AsArray().Single((d) => d!["key"]!.ToString() == "software")!["shut"]!["by"]!.ToString());
                foreach (var path in new[] { "/api/partner/v1/metadata", "/api/v1/catalogue", "/api/shops/shopify/callback" }) Assert.Equal((423, "held", AppConfig.Held("software")), await Mia(HttpMethod.Get, path));
                Assert.Equal(200, (await Mia(HttpMethod.Get, "/api/home")).Status);

                // the whole site: everything's there to look at, they can log in and out, and nothing new's taken
                await api.Database.RunAsync("update staff_members set roles = '{safety,tech}', roles_at = null where user_id = $1", sam.M.Id);
                Assert.Equal(HttpStatusCode.OK, (await Act(sam, "door", Door("changes", open: false))).Status);
                Assert.Equal((423, "held", AppConfig.Held("changes")), await Mia(HttpMethod.Post, "/api/watch", new JsonObject { ["lotId"] = 1 }));
                Assert.Equal((423, "held", AppConfig.Held("changes")), await Mia(HttpMethod.Post, "/api/bid", new JsonObject { ["lotId"] = 1, ["max"] = 10 }));
                Assert.Equal(200, (await Mia(HttpMethod.Get, "/api/me")).Status);
                Assert.NotEqual(423, (await Mia(HttpMethod.Post, "/api/lots/1/view")).Status);
                Assert.NotEqual(423, (await Told(await Post(c, "/api/stripe/webhook", [], ip))).Status);
                Assert.NotNull((await SignInAsync(c, mia.Email, ip, mia.Device))["session"]);
                // (no answer but a person's: a page that's told we're busy would send it again by itself)
                var held = await c.SendAsync(Req(HttpMethod.Post, "/api/watch", new JsonObject { ["lotId"] = 1 }, ip, mia.Device, mia.Access));
                Assert.Equal("600", held.Headers.RetryAfter!.ToString());

                // our own pages: owners only
                Assert.Equal(HttpStatusCode.OK, (await Act(sam, "door", Door("team", open: false))).Status);
                Assert.Equal("shut", (await DoorAsync(sam))["paused"]!.ToString());
                Assert.Equal(HttpStatusCode.Forbidden, (await See(sam, "/api/admin/alarms")).Status);
                Assert.Equal("ok", (await DoorAsync(olive))["access"]!.ToString());
                var page = JsonNode.Parse((await See(olive, "/api/admin/alarms")).Said)!;
                Assert.Equal(["changes", "software", "team"], page["doors"]!.AsArray().Where((d) => d!["shut"] is not null).Select((d) => d!["key"]!.ToString()).Order(StringComparer.Ordinal));
                foreach (var door in new[] { "software", "changes", "team" }) Assert.Equal(HttpStatusCode.OK, (await Act(olive, "door", Door(door, open: true, "All over."))).Status);
                Assert.Equal(200, (await Mia(HttpMethod.Get, "/api/partner/v1/metadata")).Status);
                Assert.NotEqual(423, (await Mia(HttpMethod.Post, "/api/watch", new JsonObject { ["lotId"] = 1 })).Status);
                Assert.Contains("Sam Testing stopped the site taking anything new", await Bell(olive.M), StringComparison.Ordinal);
                // and it's all in the admin log
                Assert.Equal(4L, await api.Database.RunAsync("select count(*) from admin_audit where action = 'door' and actor = $1 and outcome = 'ok'", olive.M.Id));
            }
            finally
            {
                await NoneShutAsync(host);
                foreach (var s in new[] { olive, sam, fay }) s.Key.Dispose();
            }
        }
    }

    [Fact]
    public async Task EverybodysLoggedOutAtOnceButWhoeverPressedIt()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            await NoneShutAsync(host);
            var olive = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(olive);
            var ip = NewIp();
            var mia = await JoinAsync(c, mail, ip);
            try
            {
                Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, mia.Device, mia.Access))).StatusCode);
                // (a token says which second it was made in)
                await Task.Delay(1100);
                var (status, said) = await Act(olive, "door", Door("everyone", open: false, "Log-ins may have been copied."));
                Assert.Equal((HttpStatusCode.OK, AdminActions.Word("doorEveryone")), (status, said["note"]!.ToString()));
                Assert.Equal(HttpStatusCode.Unauthorized, (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, mia.Device, mia.Access))).StatusCode);
                var back = await Json(await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = mia.Refresh }, ip, mia.Device));
                Assert.Equal((AuthWords.Word("everyoneOut"), "signed_out"), (Error(back), back["code"]!.ToString()));
                Assert.Equal(HttpStatusCode.OK, (await See(olive, "/api/admin/alarms")).Status);
                // it's written down behind it: each of their sessions, and why
                for (var i = 0; i < 40 && (long)(await api.Database.RunAsync("select count(*) from signin.sessions where ended_at is null and user_id = $1", mia.Id))! > 0; i++) await Task.Delay(50);
                Assert.Equal("everyone", await api.Database.RunAsync("select ended_why from signin.sessions where user_id = $1", mia.Id));
                Assert.Equal(1L, await api.Database.RunAsync("select count(*) from signin.sessions where ended_at is null and user_id = $1", olive.M.Id));
                // and whoever logs in again is in
                await Task.Delay(1100);
                var again = SessionOf(await SignInAsync(c, mia.Email, ip, mia.Device), mia.Email, mia.Device);
                Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, again.Device, again.Access))).StatusCode);
                Assert.NotNull((await Json(await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = again.Refresh }, ip, again.Device)))["session"]);
            }
            finally
            {
                await NoneShutAsync(host);
                olive.Key.Dispose();
            }
        }
    }

    [Fact]
    public async Task AMemberWhoRingsHasTheirAccountLockedAndOnlyTheyCanOpenIt()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from staff_keys");
            var sam = await MateAsync(c, mail, "Sam", "owner");
            await TouchAsync(sam);
            var ip = NewIp();
            var mia = await JoinAsync(c, mail, ip);
            Assert.Equal(HttpStatusCode.BadRequest, (await Act(sam, "account-lock", new JsonObject { ["userId"] = mia.Id.ToString(), ["why"] = "" })).Status);
            Assert.Equal(HttpStatusCode.NotFound, (await Act(sam, "account-lock", new JsonObject { ["userId"] = "nobody", ["why"] = "She rang us." })).Status);
            var (status, said) = await Act(sam, "account-lock", new JsonObject { ["userId"] = mia.Id.ToString(), ["why"] = "She rang, on the number we have for her." });
            Assert.Equal((HttpStatusCode.OK, AdminActions.Word("lockDone")), (status, said["note"]!.ToString()));
            Assert.Equal(("true", "team", "Sam Testing"), (said["locks"]!["locked"]!.ToString(), said["locks"]!["items"]![0]!["why"]!.ToString(), said["locks"]!["items"]![0]!["seen_by"]!.ToString()));
            // whoever was in it is out, at once, and nobody's let in: with the right password they're told it's locked, and how to open it
            Assert.Equal(HttpStatusCode.Unauthorized, (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, ip, mia.Device, mia.Access))).StatusCode);
            var tried = await SignInAsync(c, mia.Email, ip, mia.Device);
            Assert.Null(tried["session"]);
            Assert.StartsWith("locked_by", tried["code"]!.ToString(), StringComparison.Ordinal);
            Assert.Contains("We've locked your account", await Bell(mia), StringComparison.Ordinal);
            // nothing that was said or done here has the code in it, and a code to her own email opens it
            Assert.DoesNotContain(mail.Sent.Last((s) => s.To == mia.Email).Subject.Split(' ')[0], said.ToJsonString(), StringComparison.Ordinal);
            await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = mia.Email }, ip, mia.Device);
            var back = SessionOf(await Json(await Post(c, "/api/auth/forgot/verify", new JsonObject { ["email"] = mia.Email, ["code"] = CodeFor(mail, mia.Email, "reset your Tyrebiter password") }, ip, mia.Device)), mia.Email, mia.Device);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/password", new JsonObject { ["password"] = "another-long-passphrase" }, ip, mia.Device, back.Access)).StatusCode);
            var page = JsonNode.Parse((await See(sam, $"/api/admin/members/{mia.Id}")).Said)!["locks"]!;
            Assert.Equal("false", page["locked"]!.ToString());
            Assert.NotNull(page["items"]![0]!["opened_at"]);

            // and one who told us themselves it wasn't them is looked into, once, and written down
            await api.Database.RunAsync("insert into account_locks (user_id, why) values ($1, 'password')", mia.Id);
            var id = (long)(await api.Database.RunAsync("select max(id) from account_locks where user_id = $1", mia.Id))!;
            var queue = JsonNode.Parse((await See(sam, "/api/admin/queue?kind=locked")).Said)!["items"]!.AsArray();
            Assert.Contains(queue, (x) => x!["id"]!.ToString() == id.ToString(System.Globalization.CultureInfo.InvariantCulture));
            (status, said) = await Act(sam, "account-lock-seen", new JsonObject { ["lockId"] = id, ["note"] = "Her old laptop. Nothing was bought." });
            Assert.Equal((HttpStatusCode.OK, AdminActions.Word("lockSeen"), "Her old laptop. Nothing was bought."), (status, said["note"]!.ToString(), said["locks"]!["items"]!.AsArray().Single((x) => (long)x!["id"]! == id)!["seen_note"]!.ToString()));
            Assert.Equal(HttpStatusCode.BadRequest, (await Act(sam, "account-lock-seen", new JsonObject { ["lockId"] = id, ["note"] = "Once more, please." })).Status);
            sam.Key.Dispose();
        }
    }

    [Fact]
    public async Task TheKeyOurLogInsAreSignedWithOpensNothingByItself()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var (mia, theo) = (await JoinAsync(c, mail, NewIp()), await JoinAsync(c, mail, NewIp()));
            var keys = host.Services.GetRequiredService<SignInKeys>();
            string Made(Guid user, Guid session, int minutesAgo = 0) => keys.AccessToken(user, session, "aal2", [], DateTime.UtcNow.AddMinutes(-minutesAgo), TimeSpan.FromMinutes(15));
            async Task<HttpStatusCode> With(string token) => (await c.SendAsync(Req(HttpMethod.Get, "/api/balance", null, NewIp(), null, token))).StatusCode;
            var his = Guid.Parse((string)(await api.Database.RunAsync("select id::text from signin.sessions where user_id = $1 and ended_at is null", theo.Id))!);
            await api.Database.RunAsync("delete from security_alarms where key = 'keys.passes'");

            // her own session, and ours to sign: it's what every real one is
            Assert.Equal(HttpStatusCode.OK, await With(Made(theo.Id, his)));
            Assert.Null(await api.Database.RunAsync("select id from security_alarms where key = 'keys.passes'"));
            // one that never was, and his with her name on it (even once a server's seen it as his)
            Assert.Equal(HttpStatusCode.Unauthorized, await With(Made(mia.Id, Guid.NewGuid())));
            Assert.Equal(HttpStatusCode.Unauthorized, await With(Made(mia.Id, his)));
            Assert.Contains("break-in.md", (await RungAsync("keys.passes"))!["detail"]!.ToString(), StringComparison.Ordinal);
            await api.Database.RunAsync("delete from security_alarms where key = 'keys.passes'");

            // what may have been real is only refused: an account that's been deleted since, a session that's over, the last moments of a city that went
            async Task<string?> Said(Guid session, Guid user, string made = "now()") => (string?)await api.Database.RunAsync($"select signin.session_real($1, $2, {made})", session, user);
            Assert.Equal("ok", await Said(his, theo.Id));
            Assert.Equal("forged", await Said(Guid.NewGuid(), Guid.NewGuid()));
            await api.Database.RunAsync("update signin.sessions set ended_at = now(), ended_why = 'signout' where id = $1", his);
            Assert.Equal("over", await Said(his, theo.Id));
            await api.Database.RunAsync("select signin.delete_user($1)", theo.Id);
            Assert.Equal("gone", await Said(his, theo.Id));
        }
    }

    [Fact]
    public async Task WhoeverTriesWhatsOnlyThereToBeFoundSetsAnAlarmOffAndSeesNothingDifferent()
    {
        var (plain, mail) = Own();
        var secret = $"tbo_{SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(32))}";
        using (plain)
        using (var host = plain.WithWebHostBuilder((b) => b.UseSetting("Alarms:Decoy", Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(secret))))))
        {
            var c = host.CreateClient();
            await api.Database.RunAsync("delete from security_alarms");
            var alarms = host.Services.GetRequiredService<Alarms>();
            var ip = NewIp();
            async Task<(int Status, string Said)> With(string header, string value, string path = "/api/balance")
            {
                var req = Req(HttpMethod.Get, path, null, ip);
                req.Headers.TryAddWithoutValidation(header, value);
                var r = await c.SendAsync(req);
                return ((int)r.StatusCode, await r.Content.ReadAsStringAsync());
            }

            // a key that's like them and isn't is somebody guessing: what they're told is what everybody is
            var wrong = await With("Authorization", $"Bearer tbo_{SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(32))}");
            Assert.Equal(401, wrong.Status);
            Assert.Equal(wrong, await With("Authorization", $"Bearer {secret}"));
            Assert.Equal("now", (await RungAsync("decoy.secret"))!["level"]!.ToString());
            Assert.Contains("break-in.md", (await RungAsync("decoy.secret"))!["detail"]!.ToString(), StringComparison.Ordinal);
            Assert.Null(await api.Database.RunAsync("select id from security_alarms where key = 'decoy.database'"));

            // the one that's in the database, however it's tried
            Assert.Equal(0, await alarms.LeaveAsync());
            Assert.Equal(3, await alarms.LeaveAsync(anyway: true));
            Assert.Equal(0, await alarms.LeaveAsync(anyway: true));
            var inDatabase = (string)(await api.Database.RunAsync("select value ->> 'key' from settings where key = 'owner_key'"))!;
            Assert.Equal(alarms.InTheDatabase, inDatabase);
            Assert.Equal(200, (await With("X-Api-Key", inDatabase, "/api/home")).Status);
            Assert.NotNull(await RungAsync("decoy.database"));
            await With("Authorization", $"Basic {Convert.ToBase64String(Encoding.UTF8.GetBytes($"owner:{inDatabase}"))}");
            for (var i = 0; i < 40 && (int)(await RungAsync("decoy.database"))!["times"]! < 2; i++) await Task.Delay(50);
            Assert.Equal(2, (int)(await RungAsync("decoy.database"))!["times"]!);

            // a member who isn't: like any other to look at, and to whoever tries to get in
            var (kara, unknown) = (alarms.Members[0].Email, $"nobody-{Guid.NewGuid():N}@example.com");
            Assert.EndsWith("@tyrebiter.com.au", kara, StringComparison.Ordinal);
            Assert.Equal("t", await api.Database.RunAsync("select case when password_hash ~ '^[eu]:' and email_confirmed_at is not null then 't' end from signin.accounts where email = $1", kara));
            var told = await SignInAsync(c, kara, ip, SignInCodes.Token(), "one-from-a-list-of-them");
            Assert.Equal((await SignInAsync(c, unknown, ip, SignInCodes.Token(), "one-from-a-list-of-them")).ToJsonString(), told.ToJsonString());
            Assert.Contains("member who isn't real", (await RungAsync("decoy.member"))!["detail"]!.ToString(), StringComparison.Ordinal);
            // nothing's ever sent to them but what anybody would be sent
            await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = kara }, ip, SignInCodes.Token());
            for (var i = 0; i < 40 && (int)(await RungAsync("decoy.member"))!["times"]! < 2; i++) await Task.Delay(50);
            Assert.Equal(2, (int)(await RungAsync("decoy.member"))!["times"]!);
            await api.Database.RunAsync("delete from security_alarms");
        }
    }

    [Fact]
    public async Task GoogleCloudTellsUsAndNobodyElseCan()
    {
        const string word = "a-word-only-google-and-we-know-0123456789";
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Alarms:Secret", word));
        var c = host.CreateClient();
        await api.Database.RunAsync("delete from security_alarms");
        static JsonObject Incident(string state, string? alarm = "secrets-read") => new()
        {
            ["version"] = "1.2",
            ["incident"] = new JsonObject
            {
                ["state"] = state, ["policy_name"] = "Somebody read a secret", ["policy_user_labels"] = alarm is null ? null : new JsonObject { ["alarm"] = alarm },
                ["documentation"] = new JsonObject { ["content"] = "Only our own services\n\nread them." },
            },
        };
        async Task<int> Say(JsonObject body, string? name, string? pass)
        {
            var req = Req(HttpMethod.Post, "/api/alarms/cloud", body, "203.0.113.9");
            if (name is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{name}:{pass}")));
            return (int)(await c.SendAsync(req)).StatusCode;
        }

        Assert.Equal(401, await Say(Incident("open"), null, null));
        Assert.Equal(401, await Say(Incident("open"), "google-cloud", "a-guess"));
        Assert.Equal(401, await Say(Incident("open"), "somebody", word));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from security_alarms"));
        Assert.Equal(200, await Say(Incident("open"), "google-cloud", word));
        // (it says when it's over too, which isn't another)
        Assert.Equal(200, await Say(Incident("closed"), "google-cloud", word));
        Assert.Equal("""["cloud.secrets-read", "now", "Somebody read a secret", "Only our own services read them.", 1]""",
            await api.Database.RunAsync("select jsonb_build_array(key, level, title, detail, times)::text from security_alarms"));
        Assert.Equal(200, await Say(Incident("open", "drop table lots; --"), "google-cloud", word));
        Assert.Equal(200, await Say(Incident("open", null), "google-cloud", word));
        Assert.Equal(2, await api.Database.RunAsync("select times from security_alarms where key = 'cloud.other'"));
        Assert.Equal(200, await Say(new JsonObject { ["incident"] = "nothing like one" }, "google-cloud", word));
        Assert.Equal(2L, await api.Database.RunAsync("select count(*) from security_alarms"));
        await api.Database.RunAsync("delete from security_alarms");

        // not set up: there's nothing there
        Assert.Equal(404, (int)(await api.CreateClient().PostAsync(new Uri("/api/alarms/cloud", UriKind.Relative), new StringContent("{}", Encoding.UTF8, "application/json"))).StatusCode);
    }
}
