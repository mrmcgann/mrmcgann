using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The outside watcher (migration 102; register section 57), through the API. GitHub checks in at POST /api/watcher with the
/// watch secret (nothing without it: not found; a wrong one: refused), and gets the copy of the rota it texts from when the
/// site can't be reached: who's on call and the backup for the next 14 days, and everyone on the team who can get texts,
/// with their mobiles as Twilio takes them, and the API's Twilio sender (never a key). What it said is Site health's mark
/// 'watcher' (staff by name for the ids it sends; GitHub's addresses made here), which Admin → On call shows. /api/health
/// is never kept by Fastly, so an outside check can't be told all's well while the API is down.
/// </summary>
[Collection("api")]
public sealed class WatchApiTests(ApiFactory api)
{
    private const string Secret = "watch-secret-for-tests-0123456789abcdef";
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string first, string last, bool admin = true, bool mobile = true)
    {
        var id = Guid.NewGuid();
        var email = $"watch.{first.ToLowerInvariant()}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = $3, mobile = $4::text, mobile_verified = $4::text is not null,
              role = case when $5 then 'admin' else role end, terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, first, last, mobile ? $"0491 570 {Interlocked.Increment(ref mobiles) % 9 + 171:D3}" : null, admin);
        return (id, email);
    }

    private WebApplicationFactory<Program> Watched() => api.WithWebHostBuilder((b) => b.UseSetting("Watch:Secret", Secret)
        .UseSetting("Twilio:AccountSid", "AC00000000000000000000000000000000").UseSetting("Twilio:MessagingServiceSid", "MG00000000000000000000000000000000"));

    private static StringContent Report(string json) => new(json, Encoding.UTF8, "application/json");

    private static async Task<(HttpStatusCode Status, JsonObject Body, HttpResponseMessage Res)> CheckIn(HttpClient c, string json, string? bearer)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/watcher", UriKind.Relative)) { Content = Report(json) };
        if (bearer is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        var res = await c.SendAsync(req);
        var text = await res.Content.ReadAsStringAsync();
        return (res.StatusCode, text.StartsWith('{') ? JsonNode.Parse(text) as JsonObject ?? [] : new JsonObject { ["text"] = text }, res);
    }

    [Fact]
    public async Task GitHubChecksInWithTheSecretAndGetsTheRotaToTextFrom()
    {
        var (pia, _) = await MemberAsync("Pia", "Watch");
        var (ben, _) = await MemberAsync("Ben", "Backup");
        var (cy, _) = await MemberAsync("Cy", "Nomobile", mobile: false);
        var (mo, _) = await MemberAsync("Mo", "Member", admin: false);
        // the team's "New admin" alerts about this test's staff aren't its to send (left queued, they'd slow the sender
        // for the tests after it)
        await api.Database.RunAsync("delete from outbox where kind = 'health' and title like 'New admin: watch.%'");
        await api.Database.RunAsync("delete from oncall_shifts");
        await api.Database.RunAsync("delete from health_marks where key = 'watcher'");
        var now = DateTimeOffset.UtcNow;
        await api.Database.RunAsync("""
            insert into oncall_shifts (staff_id, role, starts_at, ends_at) values ($1, 'primary', $3::timestamptz - interval '1 hour', $3::timestamptz + interval '6 days'),
              ($2, 'backup', $3::timestamptz - interval '1 hour', $3::timestamptz + interval '6 days'), ($2, 'primary', $3::timestamptz + interval '20 days', $3::timestamptz + interval '21 days')
            """, pia, ben, now);
        const string report = """
            {"v":1,"saw":{"api":"ok","web":"down"},"round":null,"key":true,"repo":"mrmcgann/mrmcgann","run":"424242",
             "last":{"since":"2026-12-22T17:00:00Z","to":"2026-12-22T17:35:00Z","what":"unreachable","level":2,"texted":["PIA","BEN","not-a-person"],"ack":"rory-m","issue":12}}
            """;
        var withIds = report.Replace("PIA", pia.ToString(), StringComparison.Ordinal).Replace("BEN", ben.ToString(), StringComparison.Ordinal);

        // without a secret here, there's no watcher to check in
        using (var plain = api.CreateClient())
        {
            var (none, said, _) = await CheckIn(plain, withIds, Secret);
            Assert.True(none == HttpStatusCode.NotFound, $"{none}: {said.ToJsonString()}");
        }

        using var host = Watched();
        using var client = host.CreateClient();
        // a wrong secret, or none: refused, and nothing kept
        var (status, _, res) = await CheckIn(client, withIds, "watch-secret-for-tests-0123456789abcdeX");
        Assert.Equal(HttpStatusCode.Unauthorized, status);
        Assert.Equal("Bearer", res.Headers.WwwAuthenticate.ToString());
        Assert.Equal(HttpStatusCode.Unauthorized, (await CheckIn(client, withIds, null)).Status);
        Assert.Null(await api.Database.RunAsync("select 1 from health_marks where key = 'watcher'"));

        // the secret: the copy comes back, never kept anywhere on the way
        (status, var copy, res) = await CheckIn(client, withIds, Secret);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True(res.Headers.CacheControl is { Private: true, NoStore: true });
        Assert.True((bool)copy["alerts"]! && (bool)copy["texts"]!);
        var staff = copy["staff"]!.AsArray().OfType<JsonObject>().ToList();
        var piaRow = staff.Single((p) => (string?)p["id"] == pia.ToString());
        Assert.Equal("Pia Watch", (string?)piaRow["name"]);
        Assert.Matches(@"^\+6149157017\d$", (string?)piaRow["mobile"]);
        Assert.Contains(staff, (p) => (string?)p["id"] == ben.ToString());
        // only the team, and only who can get texts
        Assert.DoesNotContain(staff, (p) => (string?)p["id"] == cy.ToString() || (string?)p["id"] == mo.ToString());
        Assert.All(staff, (p) => Assert.StartsWith("+61", (string?)p["mobile"], StringComparison.Ordinal));
        // "everyone" is On call's: the first 20 on the team, of whom those who can get texts
        var expected = Convert.ToInt32(await api.Database.RunAsync("""
            select count(*)::int from (select id from profiles where role = 'admin' and deleted_at is null and suspended_at is null order by id limit 20) f
            join profiles p using (id) where p.mobile is not null and p.mobile_verified
            """), CultureInfo.InvariantCulture);
        Assert.Equal(expected, staff.Count((p) => (bool)p["everyone"]!));
        // the rota for the next 14 days (the shift in 20 days isn't in it)
        var shifts = copy["shifts"]!.AsArray().OfType<JsonObject>().ToList();
        Assert.Equal(2, shifts.Count);
        Assert.Contains(shifts, (s) => (string?)s["role"] == "primary" && (string?)s["staff"] == pia.ToString());
        Assert.Contains(shifts, (s) => (string?)s["role"] == "backup" && (string?)s["staff"] == ben.ToString());
        // the API's sender: its account and Messaging Service, never a token
        Assert.Equal("AC00000000000000000000000000000000", (string?)copy["sms"]!["account"]);
        Assert.Equal("MG00000000000000000000000000000000", (string?)copy["sms"]!["service"]);
        Assert.Null(copy["sms"]!["from"]);
        Assert.DoesNotContain("token", copy.ToJsonString(), StringComparison.OrdinalIgnoreCase);

        // what it said, as Site health keeps it: the website failing from outside (On call pages about that), who it texted
        // by name, its issue and its run on GitHub
        var mark = JsonNode.Parse((string)(await api.Database.RunAsync("select value::text from health_marks where key = 'watcher'"))!) as JsonObject ?? [];
        Assert.Equal("""["web"]""", mark["failing"]!.ToJsonString());
        Assert.True((bool)mark["key"]!);
        Assert.Equal(staff.Count, (int)mark["people"]!);
        Assert.Equal("""["Pia Watch","Ben Backup"]""", mark["last"]!["texted"]!.ToJsonString());
        Assert.Equal("rory-m", (string?)mark["last"]!["ack"]);
        Assert.Equal("https://github.com/mrmcgann/mrmcgann/issues/12", (string?)mark["last"]!["issue_url"]);
        Assert.Equal("https://github.com/mrmcgann/mrmcgann/actions/runs/424242", (string?)mark["run_url"]);

        // what isn't its own words is left out: odd values, an address made of anything, a name that isn't GitHub's
        (status, _, _) = await CheckIn(client, """{"saw":{"api":"<b>","web":7},"key":"yes","repo":"https://evil.example/x","run":"1;drop","last":{"since":"soon","issue":"x"},"round":{"since":"2026-12-22T17:00:00Z","ack":"-bad name-","texted":"PIA"}}""", Secret);
        Assert.Equal(HttpStatusCode.OK, status);
        mark = JsonNode.Parse((string)(await api.Database.RunAsync("select value::text from health_marks where key = 'watcher'"))!) as JsonObject ?? [];
        Assert.Null(mark["saw"]!["api"]);
        Assert.False((bool)mark["key"]!);
        Assert.Null(mark["run_url"]);
        Assert.Null(mark["last"]);
        Assert.Null(mark["round"]!["ack"]);
        Assert.Equal("[]", mark["round"]!["texted"]!.ToJsonString());
        Assert.Null(mark["round"]!["issue_url"]);
        // not JSON, or not an object: still a check-in
        Assert.Equal(HttpStatusCode.OK, (await CheckIn(client, "[1,2]", Secret)).Status);
        Assert.Equal(HttpStatusCode.OK, (await CheckIn(client, "nope", Secret)).Status);
        // too big: refused before it's read
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await CheckIn(client, $$"""{"pad":"{{new string('x', 17_000)}}"}""", Secret)).Status);

        // Site health knows the watcher's secret is here (so the live site warns until it has checked in)
        Assert.True(host.Services.GetRequiredService<Health>().SetupNow().Watch);
        Assert.False(api.Services.GetRequiredService<Health>().SetupNow().Watch);

        // Admin → On call: the watcher as the site last heard from it
        using var staffClient = host.CreateClient();
        staffClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(pia, "watch.pia@example.com", aal: "aal2"));
        var page = JsonNode.Parse(await (await staffClient.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).Content.ReadAsStringAsync()) as JsonObject ?? [];
        Assert.True((bool)page["watcher"]!["set"]!);
        Assert.NotNull(page["watcher"]!["at"]);
        Assert.Equal("[]", page["watcher"]!["value"]!["failing"]!.ToJsonString());
        Assert.NotNull(page["shifts"]);
        await api.Database.RunAsync("delete from health_marks where key = 'watcher'");
        using var plainStaff = api.CreateClient();
        plainStaff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(pia, "watch.pia@example.com", aal: "aal2"));
        page = JsonNode.Parse(await (await plainStaff.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).Content.ReadAsStringAsync()) as JsonObject ?? [];
        Assert.False((bool)page["watcher"]!["set"]!);
        Assert.Null(page["watcher"]!["at"]);
        // and members can't see it
        using var member = api.CreateClient();
        member.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(mo, "watch.mo@example.com", aal: "aal2"));
        Assert.NotEqual(HttpStatusCode.OK, (await member.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).StatusCode);
        await api.Database.RunAsync("delete from oncall_shifts");
        // this test's staff leave no checked mobiles behind: every alert the tests after it raise would text them too,
        // and the sender sends 8 texts a second (the enquiry forms' test drains the outbox to find its email)
        await api.Database.RunAsync("update profiles set mobile_verified = false where id = any($1)", new[] { pia, ben });
    }
}
