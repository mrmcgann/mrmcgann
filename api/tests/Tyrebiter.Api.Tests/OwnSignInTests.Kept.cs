using System.Net;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What we keep is no use to a thief (migration 183; Security/Vault.cs), the sign-in's part: a password's hash is sealed to whose it is, so a
/// copy of the database has nothing in it to try guesses against and one account's can't be put on another's; and the number a cash-out goes
/// to is shown to whoever pays it, one at a time, and that's kept.
/// </summary>
public sealed partial class OwnSignInTests
{
    private async Task<string> HashOf(Member m) => (string)(await api.Database.RunAsync("select password_hash from signin.accounts where user_id = $1", m.Id))!;

    [Fact]
    public async Task APasswordIsNoUseToWhoeverHasACopyOfTheDatabase()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // nothing bcrypt could be tried against (sealed to the email it was joined with, or to the account if another test's clock has been round already)
            var kept = await HashOf(m);
            Assert.Matches("^[eu]:[0-9a-f]{8}[.][A-Za-z0-9_-]+$", kept);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);

            // the clock seals it to the account, so it's still good when their email changes, and nobody's logged out for it
            var desk = host.Services.GetRequiredService<KeptDesk>();
            while (await desk.SealAsync(() => 1_000_000) > 0)
            {
                // (whatever else the other tests left)
            }
            kept = await HashOf(m);
            Assert.Matches("^u:[0-9a-f]{8}[.][A-Za-z0-9_-]+$", kept);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
            Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(Req(HttpMethod.Get, "/api/me", null, ip, m.Device, m.Access))).StatusCode);

            // somebody who can write to the database puts a password they know on somebody else's account: it's no password there
            var thief = await JoinAsync(c, mail, NewIp());
            await api.Database.RunAsync("update signin.accounts set password_hash = $2 where user_id = $1", m.Id, kept.Replace(kept, await HashOf(thief), StringComparison.Ordinal));
            Assert.Null((await SignInAsync(c, m.Email, ip, m.Device))["session"]);

            // one that isn't sealed yet (the version before's, or brought over from before) is as good as it was, and is sealed by the clock
            await api.Database.RunAsync("update signin.accounts set password_hash = $2 where user_id = $1", m.Id, await PasswordHashes.HashAsync(Password));
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
            while (await desk.SealAsync(() => 1_000_000) > 0)
            {
                // (the thief's own too)
            }
            Assert.StartsWith("u:", await HashOf(m), StringComparison.Ordinal);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
        }
    }

    [Fact]
    public async Task WhereACashOutGoesIsShownToWhoeverPaysItOneAtATime()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var owner = await MateAsync(c, mail, "Olive", "owner");
            await TouchAsync(owner);
            var finance = await MateAsync(c, mail, "Fay", "finance");
            var support = await MateAsync(c, mail, "Sue", "support");
            foreach (var s in new[] { finance, support }) await api.Database.RunAsync("update staff_keys set ok_at = now(), ok_by = $2 where user_id = $1", s.M.Id, owner.M.Id);
            foreach (var s in new[] { finance, support })
            {
                await TouchAsync(s);
                await api.Database.RunAsync("update staff_keys set ok_at = now(), ok_by = $2 where user_id = $1 and ok_at is null", s.M.Id, owner.M.Id);
                await TouchAsync(s);
            }
            await SettledAsync();

            var m = await JoinAsync(c, mail, NewIp());
            await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', 50, 'test')", m.Id);
            await ManageAsync(c, mail, m, NewIp());
            var asked = await Post(c, "/api/balance", new JsonObject { ["op"] = "withdraw", ["amount"] = 20, ["name"] = "Mo Member", ["bsb"] = "062-000", ["account"] = "12345678" }, NewIp(), m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, asked.StatusCode);

            // the page of them has three digits of each
            var (status, page) = await See(finance, "/api/admin/balances");
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Contains("•••678", JsonNode.Parse(page)!.ToJsonString(new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }), StringComparison.Ordinal);
            Assert.DoesNotContain("12345678", page, StringComparison.Ordinal);

            // whoever pays it asks for it, and that's kept; nobody else can
            var ask = new JsonObject { ["about"] = m.Id.ToString(), ["what"] = "bank", ["page"] = "balances" };
            var (ok, said) = await Act(finance, "show", ask.DeepClone().AsObject());
            Assert.Equal((HttpStatusCode.OK, "12345678"), (ok, (string?)said["value"]));
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from staff_looks where staff = $1 and about = $2 and what = 'bank'", finance.M.Id, m.Id));
            (ok, said) = await Act(support, "show", ask.DeepClone().AsObject());
            Assert.Equal((HttpStatusCode.Forbidden, StaffRoles.Word("details")), (ok, (string?)said["error"]));
        }
    }
}
