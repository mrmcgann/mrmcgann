using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The status page's own server, in memory: what's stored, each upload, and whether it refuses.</summary>
internal sealed class FakeStatusStore : IStatusStore
{
    public ConcurrentDictionary<string, (byte[] Bytes, string Type, string Cache, string Sha)> Stored { get; } = new();
    public ConcurrentQueue<string> Puts { get; } = new();
    public bool Refuse { get; set; }
    public bool Ready => true;

    public string Text(string name) => Stored.TryGetValue(name, out var f) ? Encoding.UTF8.GetString(f.Bytes) : "";

    public Task<string?> ShaAsync(string name, CancellationToken ct)
    {
        if (Refuse) throw new HttpRequestException("The status bucket can't be reached");
        return Task.FromResult(Stored.TryGetValue(name, out var f) ? f.Sha : null);
    }

    public Task PutAsync(string name, byte[] bytes, string contentType, string cacheControl, string sha, bool onlyIfNone, CancellationToken ct)
    {
        if (Refuse) throw new HttpRequestException("403 Forbidden: may not write to the status bucket");
        if (onlyIfNone && Stored.ContainsKey(name)) return Task.CompletedTask;
        Stored[name] = (bytes, contentType, cacheControl, sha);
        Puts.Enqueue(name);
        return Task.CompletedTask;
    }

    public Task<byte[]?> GetAsync(string name, long maxBytes, CancellationToken ct)
    {
        if (Refuse) throw new HttpRequestException("The status bucket can't be reached");
        return Task.FromResult(Stored.TryGetValue(name, out var f) && f.Bytes.LongLength <= maxBytes ? f.Bytes : null);
    }
}

/// <summary>
/// The status page kept apart from the site (status.&lt;domain&gt;; docs/legal-basis.md section 56), through the API: the
/// page's own files go up once (each only when it's changed, with the site's address in the page), "there's no notice"
/// where there's none (never over one staff put up), and status.json (what /status says, with how to reach us) whenever
/// it changes, at least every few minutes, and straight after staff post or move closes. Staff see where it is, when it
/// was last written and a notice put up from GitHub, which they can take down; /status says where it is. A store that
/// refuses is kept for Site health, never thrown; without one there's nothing to write.
/// </summary>
[Collection("api")]
public sealed class StatusSiteApiTests(ApiFactory api)
{
    private const string Url = "https://status.tyrebiter.example";
    private static readonly string[] Website = ["website"];
    // what goes up, in order, each named without what's in it (index.html last: it names the others)
    private static readonly string[] FilesInOrder = ["status-words.js", "status-site.js", "status.css", "favicon.ico", "index.html"];

    private WebApplicationFactory<Program> Host(FakeStatusStore store) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Status:Url", Url);
        b.UseSetting("Site:SiteUrl", "https://tyrebiter.example");
        b.UseSetting("Site:SupportEmail", "help@tyrebiter.example");
        b.UseSetting("Site:Phone", "1300 000 000");
        b.ConfigureTestServices((s) => s.AddSingleton<IStatusStore>(store));
    });

    private async Task<(Guid Id, string Email)> AdminAsync()
    {
        var id = Guid.NewGuid();
        var email = $"status.site.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Sam', last_name = 'Status', role = 'admin',
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id);
        return (id, email);
    }

    private static HttpClient Staff(WebApplicationFactory<Program> host, (Guid Id, string Email) who)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: "aal2"));
        return c;
    }

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? []);
    }

    private async Task<JsonObject?> MarkAsync(string key) =>
        JsonNode.Parse((string?)await api.Database.RunAsync("select value::text from health_marks where key = $1", key) ?? "null") as JsonObject;

    [Fact]
    public async Task ThePageGoesUpWithWhatsPostedAndFollowsEachChange()
    {
        await api.Database.RunAsync("delete from status_posts");
        await api.Database.RunAsync("delete from health_marks where key like 'status_site%'");
        var store = new FakeStatusStore();
        // a notice staff put up from GitHub before the API first wrote anything stays as it is
        store.Stored[StatusSite.NoticeFile] = ("""{"title":"Tyrebiter is down","body":"We're working on it.","at":"2026-12-22T03:00:00Z"}"""u8.ToArray(), StatusSite.JsonType, StatusSite.JsonCache, "");
        using var host = Host(store);
        var site = host.Services.GetRequiredService<StatusSite>();

        // the first time: the page's files, then status.json
        Assert.True(await site.PublishAsync());
        foreach (var f in StatusSite.Template)
        {
            Assert.True(store.Stored.TryGetValue(f.Name, out var up), f.Name);
            Assert.Equal(f.Type, up.Type);
            Assert.Equal(f.Cache, up.Cache);
            Assert.Equal(StatusSite.Sha(up.Bytes), up.Sha);
        }
        var page = store.Text("index.html");
        Assert.Contains("href=\"https://tyrebiter.example\"", page, StringComparison.Ordinal);
        Assert.DoesNotContain("__SITE__", page, StringComparison.Ordinal);
        Assert.Equal(FilesInOrder, store.Puts.Where((n) => n is not (StatusSite.StatusFileName or StatusSite.NoticeFile))
            .Select((n) => System.Text.RegularExpressions.Regex.Replace(n, @"\.[0-9a-f]{10}\.", ".")));
        Assert.StartsWith("""{"title":"Tyrebiter is down""", store.Text(StatusSite.NoticeFile), StringComparison.Ordinal);
        var status = JsonNode.Parse(store.Text(StatusSite.StatusFileName))!;
        Assert.Equal("ok", (string?)status["state"]);
        Assert.Equal(8, status["parts"]!.AsArray().Count);
        Assert.Equal("https://tyrebiter.example", (string?)status["contact"]!["site"]);
        Assert.Equal("help@tyrebiter.example", (string?)status["contact"]!["email"]);
        Assert.Equal("1300 000 000", (string?)status["contact"]!["phone"]);
        Assert.Equal(StatusSite.JsonCache, store.Stored[StatusSite.StatusFileName].Cache);
        Assert.Equal("public, max-age=31536000, immutable", StatusSite.Template[0].Cache);
        Assert.True(StatusSiteTimes.HeartbeatSeconds * 3 <= StatusSiteTimes.StaleMinutes * 60);

        // Site health hears it went well, where it is and that a notice is up
        var mark = await MarkAsync("status_site");
        Assert.True((bool)mark!["ready"]!);
        Assert.Equal(Url, (string?)mark["url"]);
        Assert.Equal("Tyrebiter is down", (string?)mark["notice"]);

        // nothing changed: nothing written again (the files once each time the API starts, status.json at the heartbeat)
        var puts = store.Puts.Count;
        Assert.False(await site.PublishAsync());
        Assert.Equal(puts, store.Puts.Count);

        // staff post a problem: the page kept apart follows straight away
        var admin = await AdminAsync();
        using var staff = Staff(host, admin);
        var (code, said) = await Act(staff, "status-post", new { @do = "post", kind = "incident", title = "Bidding isn't working", parts = Website, impact = "major",
            status = "investigating", body = "Bids aren't going through. We're looking into it." });
        Assert.Equal(HttpStatusCode.OK, code);
        var post = (long)said["post"]!["id"]!;
        for (var i = 0; i < 50 && !store.Text(StatusSite.StatusFileName).Contains("Bidding isn't working", StringComparison.Ordinal); i++) await Task.Delay(100);
        status = JsonNode.Parse(store.Text(StatusSite.StatusFileName))!;
        Assert.Equal("major", (string?)status["state"]);
        Assert.Equal(post, (long)status["current"]![0]!["id"]!);

        // /status says where it's kept apart
        using var anyone = host.CreateClient();
        var open = JsonNode.Parse(await anyone.GetStringAsync(new Uri("/api/status", UriKind.Relative)))!;
        Assert.Equal(Url, (string?)open["elsewhere"]);
        Assert.Equal("major", (string?)open["state"]);
        // and the apps keep where it is, to send members there when they can't reach us (docs/legal-basis.md section 59)
        Assert.Equal(Url, (string?)JsonNode.Parse(await anyone.GetStringAsync(new Uri("/api/app/config", UriKind.Relative)))!["status"]);

        // staff see where it is, when it was last written, and the notice from GitHub
        var admins = JsonNode.Parse(await staff.GetStringAsync(new Uri("/api/admin/site-status", UriKind.Relative)))!;
        var apart = admins["apart"]!;
        Assert.True((bool)apart["ready"]!);
        Assert.Equal(Url, (string?)apart["url"]);
        Assert.Equal((string?)status["at"], (string?)apart["updated"]);
        Assert.Equal("Tyrebiter is down", (string?)apart["notice"]!["title"]);
        Assert.Equal("We're working on it.", (string?)apart["notice"]!["body"]);
        Assert.Equal("2026-12-22T03:00:00Z", (string?)apart["notice"]!["at"]);
        Assert.NotNull(admins["open"]);

        // and take it down once all's well ("null": none), in the admin log
        (code, said) = await Act(staff, "status-notice", new { @do = "remove" });
        Assert.Equal(HttpStatusCode.OK, code);
        Assert.Equal(AdminActions.Word("noticeRemoved"), (string?)said["note"]);
        Assert.Equal("null", store.Text(StatusSite.NoticeFile).Trim());
        apart = JsonNode.Parse(await staff.GetStringAsync(new Uri("/api/admin/site-status", UriKind.Relative)))!["apart"]!;
        Assert.Null(apart["notice"]);
        (code, said) = await Act(staff, "status-notice", new { @do = "post" });
        Assert.Equal(HttpStatusCode.BadRequest, code);
        Assert.Equal(AdminActions.Word("noticeDo"), (string?)said["error"]);
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from admin_audit where action = 'status-notice' and actor = $1 and outcome = 'ok'", admin.Id))!);

        // members can't: our team's only
        using var member = host.CreateClient();
        member.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(Guid.NewGuid(), "someone@example.com"));
        Assert.NotEqual(HttpStatusCode.OK, (await member.GetAsync(new Uri("/api/admin/site-status", UriKind.Relative))).StatusCode);

        // moving closes later says so on the page kept apart too (once the move's done, never the check)
        store.Stored.TryRemove(StatusSite.StatusFileName, out _);
        var now = DateTimeOffset.UtcNow;
        (code, _) = await Act(staff, "extend-closing", new { from = now.AddDays(20).ToString("O"), to = now.AddDays(20).AddHours(1).ToString("O"), hours = 2, reason = "maintenance", why = "Planned upgrade", dry = true });
        Assert.Equal(HttpStatusCode.OK, code);
        await Task.Delay(600);
        Assert.False(store.Stored.ContainsKey(StatusSite.StatusFileName));
    }

    [Fact]
    public async Task AStoreThatRefusesIsKeptForSiteHealthAndWithoutOneThereIsNothingToWrite()
    {
        await api.Database.RunAsync("delete from health_marks where key like 'status_site%'");
        var store = new FakeStatusStore { Refuse = true };
        using (var host = Host(store))
        {
            var site = host.Services.GetRequiredService<StatusSite>();
            Assert.False(await site.PublishAsync());
            var error = await MarkAsync("status_site_error");
            Assert.Contains("403 Forbidden", (string?)error!["error"], StringComparison.Ordinal);
            Assert.Null(await MarkAsync("status_site"));
            // staff are told it couldn't be read, and can't take a notice down
            var admin = await AdminAsync();
            using var staff = Staff(host, admin);
            var apart = JsonNode.Parse(await staff.GetStringAsync(new Uri("/api/admin/site-status", UriKind.Relative)))!["apart"]!;
            Assert.True((bool)apart["unread"]!);
            var (code, said) = await Act(staff, "status-notice", new { @do = "remove" });
            Assert.Equal(HttpStatusCode.BadGateway, code);
            Assert.Equal(AdminActions.Word("noticeFailed"), (string?)said["error"]);
            // once it can, it's all put up
            store.Refuse = false;
            Assert.True(await site.PublishAsync());
            Assert.True(store.Stored.ContainsKey("index.html"));
        }

        // without a bucket (development, tests, before it's set up): nothing to write, and nobody's told it's there
        await api.Database.RunAsync("delete from health_marks where key like 'status_site%'");
        using var plain = api.WithWebHostBuilder((b) => b.UseSetting("Status:Url", Url));
        var none = plain.Services.GetRequiredService<StatusSite>();
        Assert.False(none.Ready);
        Assert.False(await none.PublishAsync());
        Assert.False((bool)(await MarkAsync("status_site"))!["ready"]!);
        using var anyone = plain.CreateClient();
        Assert.Null(JsonNode.Parse(await anyone.GetStringAsync(new Uri("/api/status", UriKind.Relative)))!["elsewhere"]);
        Assert.Null(JsonNode.Parse(await anyone.GetStringAsync(new Uri("/api/app/config", UriKind.Relative)))!["status"]);
        var who = await AdminAsync();
        using var admin2 = Staff(plain, who);
        var apart2 = JsonNode.Parse(await admin2.GetStringAsync(new Uri("/api/admin/site-status", UriKind.Relative)))!["apart"]!;
        Assert.False((bool)apart2["ready"]!);
        Assert.Null(apart2["notice"]);
        var (status, answer) = await Act(admin2, "status-notice", new { @do = "remove" });
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal(AdminActions.Word("noticeOff"), (string?)answer["error"]);
    }
}
