using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Primitives;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Replying to say you're on it (migration 103; register section 58), through the API. On-call texts come from a number
/// of their own (Twilio:OnCallFrom), and a page asks for its problem's code back; Twilio hands each reply to POST
/// /api/oncall/reply, signed with the account's auth token over the site's own address for the route and every parameter
/// it sent. Signed and from someone on the team with the code: they're on it, as if they'd pressed the button, and the
/// answer goes back as TwiML. Anything else is refused (a signature that doesn't match is marked for Site health), and
/// nothing's there at all without an on-call number to reply to.
/// </summary>
[Collection("api")]
public sealed class OnCallReplyApiTests(ApiFactory api)
{
    private const string Account = "AC11111111111111111111111111111111";
    private const string AuthToken = "twilio-auth-token-for-tests-0123";
    private const string OnCallNumber = "+61491570180";
    private const string Url = "https://tyrebiter.com.au/api/oncall/reply";
    private static int mobiles;
    private static int sids;

    private async Task<(Guid Id, string Email)> MemberAsync(string first, string last)
    {
        var id = Guid.NewGuid();
        var email = $"reply.{first.ToLowerInvariant()}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = $3, mobile = $4, mobile_verified = true, role = 'admin',
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, first, last, $"0491 570 {Interlocked.Increment(ref mobiles) % 4 + 181:D3}");
        return (id, email);
    }

    private WebApplicationFactory<Program> Replying() => api.WithWebHostBuilder((b) => b.UseSetting("Twilio:AccountSid", Account)
        .UseSetting("Twilio:AuthToken", AuthToken).UseSetting("Twilio:MessagingServiceSid", "MG11111111111111111111111111111111").UseSetting("Twilio:OnCallFrom", OnCallNumber));

    private static Dictionary<string, string> Fields(string from, string body, string? account = null) => new(StringComparer.Ordinal)
    {
        ["ToCountry"] = "AU", ["SmsMessageSid"] = "x", ["NumMedia"] = "0", ["Body"] = body, ["From"] = from, ["To"] = OnCallNumber,
        ["MessageSid"] = $"SM{Interlocked.Increment(ref sids):D32}", ["AccountSid"] = account ?? Account, ["NumSegments"] = "1", ["ApiVersion"] = "2010-04-01",
    };

    private static string Sign(Dictionary<string, string> fields, string token = AuthToken, string url = Url) =>
        TwilioSignature.Compute(url, fields.Select((f) => new KeyValuePair<string, StringValues>(f.Key, f.Value)), token);

    private static async Task<(HttpStatusCode Status, string Body, HttpResponseMessage Res)> Post(HttpClient c, Dictionary<string, string> fields, string? signature)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/oncall/reply", UriKind.Relative)) { Content = new FormUrlEncodedContent(fields) };
        if (signature is not null) req.Headers.Add("X-Twilio-Signature", signature);
        var res = await c.SendAsync(req);
        return (res.StatusCode, await res.Content.ReadAsStringAsync(), res);
    }

    // Site health's mark for replies: when one last got through, or was turned away ("none": never)
    private async Task<string?> Mark(string what) =>
        (string?)await api.Database.RunAsync("select coalesce((select value->>$1 from health_marks where key = 'oncall_reply'), 'none')", what);

    private static string Says(string reply) => $"<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response><Message>{System.Security.SecurityElement.Escape(reply)}</Message></Response>";

    [Fact]
    public void TheSignatureIsTwiliosOwn()
    {
        // Twilio's own worked example (twilio.com/docs/usage/security)
        var form = new Dictionary<string, StringValues>(StringComparer.Ordinal)
        {
            ["Digits"] = "1234", ["To"] = "+18005551212", ["From"] = "+14158675310", ["Caller"] = "+14158675310", ["CallSid"] = "CA1234567890ABCDE",
        };
        const string url = "https://example.com/myapp.php?foo=1&bar=2";
        Assert.Equal("L/OH5YylLD5NRKLltdqwSvS0BnU=", TwilioSignature.Compute(url, form, "12345"));
        Assert.True(TwilioSignature.Valid(url, form, "12345", "L/OH5YylLD5NRKLltdqwSvS0BnU="));
        // the standard port written out (or not), as Twilio's own libraries allow
        Assert.True(TwilioSignature.Valid(url, form, "12345", TwilioSignature.Compute("https://example.com:443/myapp.php?foo=1&bar=2", form, "12345")));
        // anything else isn't Twilio's
        Assert.False(TwilioSignature.Valid(url, form, "12346", "L/OH5YylLD5NRKLltdqwSvS0BnU="));
        Assert.False(TwilioSignature.Valid(url.Replace("bar=2", "bar=3", StringComparison.Ordinal), form, "12345", "L/OH5YylLD5NRKLltdqwSvS0BnU="));
        Assert.False(TwilioSignature.Valid(url, new Dictionary<string, StringValues>(form) { ["Digits"] = "1235" }, "12345", "L/OH5YylLD5NRKLltdqwSvS0BnU="));
        Assert.False(TwilioSignature.Valid(url, form, "12345", ""));
        Assert.False(TwilioSignature.Valid(url, form, "", "L/OH5YylLD5NRKLltdqwSvS0BnU="));
        // sorted by name the way Unix sorts (capitals first: "B" before "a"), whatever order they came in
        var unordered = new Dictionary<string, StringValues>(StringComparer.Ordinal) { ["a"] = "y", ["B"] = "x" };
#pragma warning disable CA5350 // Twilio's own scheme, worked out by hand
        var expected = Convert.ToBase64String(System.Security.Cryptography.HMACSHA1.HashData("k"u8.ToArray(), "uBxay"u8.ToArray()));
#pragma warning restore CA5350
        Assert.Equal(expected, TwilioSignature.Compute("u", unordered, "k"));
        Assert.Equal(expected, TwilioSignature.Compute("u", unordered.Reverse(), "k"));
    }

    [Fact]
    public async Task OnCallTextsComeFromTheirOwnNumberAndAskForTheCode()
    {
        // the number: the on-call one, else the usual one when texts come from a number; a sender name can't be replied to
        Assert.Equal(OnCallNumber, new MessageOptions { TwilioOnCallFrom = OnCallNumber, TwilioMessagingServiceSid = "MG1" }.OnCallNumber);
        Assert.Equal("+61491570190", new MessageOptions { TwilioFrom = "+61491570190" }.OnCallNumber);
        Assert.Equal("", new MessageOptions { TwilioFrom = "+61491570190", TwilioMessagingServiceSid = "MG1" }.OnCallNumber);
        Assert.Equal("", new MessageOptions { TwilioFrom = "Tyrebiter" }.OnCallNumber);
        Assert.Equal("", new MessageOptions { TwilioOnCallFrom = "0491570180" }.OnCallNumber);
        Assert.False(new MessageOptions { TwilioOnCallFrom = OnCallNumber, TwilioAccountSid = Account }.RepliesReady);
        Assert.True(new MessageOptions { TwilioOnCallFrom = OnCallNumber, TwilioAccountSid = Account, TwilioAuthToken = AuthToken }.RepliesReady);

        // Twilio's request: an on-call text from the number, anything else from the Messaging Service
        var sent = new List<string>();
        using var http = new HttpClient(new Capture(sent));
        var options = new MessageOptions { TwilioAccountSid = Account, TwilioAuthToken = AuthToken, TwilioMessagingServiceSid = "MG11111111111111111111111111111111", TwilioOnCallFrom = OnCallNumber };
        var sms = new TwilioSms(http, options);
        Assert.True(sms.Replies);
        Assert.True((await sms.SendAsync("0491 570 181", "On call", onCall: true)).Ok);
        Assert.True((await sms.SendAsync("0491 570 181", "Not on call")).Ok);
        Assert.Contains("From=%2B61491570180", sent[0], StringComparison.Ordinal);
        Assert.DoesNotContain("MessagingServiceSid", sent[0], StringComparison.Ordinal);
        Assert.Contains("MessagingServiceSid=MG11111111111111111111111111111111", sent[1], StringComparison.Ordinal);
        Assert.DoesNotContain("From=", sent[1], StringComparison.Ordinal);

        // the outbox sender: a page's text asks for its code back when replies can come back, from the on-call number
        var replying = new FakeSms(replies: true);
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<ISms>(replying)));
        var sender = host.Services.GetRequiredService<Sender>();
        var tag = Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, meta) values
              (null, 'sms', '0491570181', 'health', $1, '', '/admin/on-call', $2, '{"reply_code": "4821"}'),
              (null, 'sms', '0491570181', 'health', $3, '', '/admin/on-call', $4, '{}')
            """, $"Site problem {tag}", $"test:{tag}:1", $"Fixed {tag}", $"test:{tag}:2");
        await sender.DrainAsync(max: 50_000, deadline: SenderTests.HoweverLong);
        int Index(string start) => replying.Sent.FindIndex((x) => x.Body.StartsWith(start, StringComparison.Ordinal));
        var page = Index($"Tyrebiter: Site problem {tag}");
        var told = Index($"Tyrebiter: Fixed {tag}");
        Assert.True(page >= 0 && told >= 0, string.Join(" | ", replying.Sent.Select((x) => x.Body)));
        Assert.Equal($"Tyrebiter: Site problem {tag}. Reply 4821 if you're on it. https://tyrebiter.com.au/admin/on-call", replying.Sent[page].Body);
        Assert.Equal($"Tyrebiter: Fixed {tag}. https://tyrebiter.com.au/admin/on-call", replying.Sent[told].Body);
        // every on-call text (kind health) comes from the on-call number, so they're one conversation on the phone
        Assert.True(replying.OnCall[page] && replying.OnCall[told]);
        // where replies can't come back, a page doesn't ask for its code
        Assert.Equal("Tyrebiter: Site problem. https://tyrebiter.com.au/admin/on-call",
            OutboxWords.SmsText(sender.Business, new(1, null, "sms", "0491570181", "health", "Site problem", "", "/admin/on-call", new JsonObject { ["reply_code"] = "4821" }), (x) => x));
    }

    [Fact]
    public async Task TwilioHandsOverAReplyAndTheCodeSaysYoureOnIt()
    {
        var (pia, piaEmail) = await MemberAsync("Pia", "Reply");
        var (ben, _) = await MemberAsync("Ben", "Reply");
        var piaMobile = TwilioVerify.E164((string)(await api.Database.RunAsync("select mobile from profiles where id = $1", pia))!);
        var benMobile = TwilioVerify.E164((string)(await api.Database.RunAsync("select mobile from profiles where id = $1", ben))!);
        // a clean slate: Pia on call, Ben the backup, nothing failing
        await api.Database.RunAsync("delete from outbox where kind = 'health' and title like 'New admin: reply.%'");
        await api.Database.RunAsync("delete from oncall_shifts");
        await api.Database.RunAsync("delete from incidents");
        await api.Database.RunAsync("delete from health_checks");
        await api.Database.RunAsync("delete from health_marks where key in ('oncall_reply', 'watcher')");
        await api.Database.RunAsync("""
            insert into oncall_shifts (staff_id, role, starts_at, ends_at) values ($1, 'primary', now() - interval '1 hour', now() + interval '2 days'),
              ($2, 'backup', now() - interval '1 hour', now() + interval '2 days')
            """, pia, ben);

        // nothing's here without a number to reply to (and the account and its token to check with)
        using (var plain = api.CreateClient())
        {
            var f = Fields(piaMobile, "TEST");
            Assert.Equal(HttpStatusCode.NotFound, (await Post(plain, f, Sign(f))).Status);
        }

        using var host = Replying();
        using var client = host.CreateClient();
        // Site health knows replies can come back here
        Assert.True(host.Services.GetRequiredService<Health>().SetupNow().Replies);
        Assert.False(api.Services.GetRequiredService<Health>().SetupNow().Replies);

        // TEST: replies work
        var fields = Fields(piaMobile, "Test");
        var (status, body, res) = await Post(client, fields, Sign(fields));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(Says("Replies work. When you're texted about a problem, reply with its code to say you're on it."), body);
        Assert.Equal("text/xml; charset=utf-8", res.Content.Headers.ContentType?.ToString());
        Assert.True(res.Headers.CacheControl is { Private: true, NoStore: true });
        Assert.NotEqual("none", await Mark("last"));

        // anyone who isn't on the team: no answer
        fields = Fields("+61491570185", "TEST");
        (status, body, _) = await Post(client, fields, Sign(fields));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response/>", body);

        // not Twilio's: no signature, a signature made with another token, another account's, or another address
        fields = Fields(piaMobile, "TEST");
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(client, fields, null)).Status);
        Assert.Equal("none", await Mark("refused"));
        fields = Fields(piaMobile, "TEST", account: "AC99999999999999999999999999999999");
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(client, fields, Sign(fields))).Status);
        Assert.Equal("none", await Mark("refused"));
        fields = Fields(piaMobile, "TEST");
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(client, fields, Sign(fields, url: "https://evil.example/api/oncall/reply"))).Status);
        // ours, but it doesn't add up (the token or the address is wrong): marked for Site health
        fields = Fields(piaMobile, "TEST");
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(client, fields, Sign(fields, token: "an-old-token"))).Status);
        Assert.NotEqual("none", await Mark("refused"));
        // a reply changed on the way
        fields = Fields(piaMobile, "TEST");
        var signature = Sign(fields);
        fields["Body"] = "1234";
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(client, fields, signature)).Status);
        // not a form, or too big
        using (var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/oncall/reply", UriKind.Relative)) { Content = JsonContent.Create(new { Body = "TEST" }) })
            Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await client.SendAsync(req)).StatusCode);
        fields = Fields(piaMobile, new string('x', 17_000));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Post(client, fields, Sign(fields))).Status);

        // a problem: Pia's paged, then Ben; each page's text carries the code
        await api.Database.RunAsync("insert into health_checks (key, area, status, title, detail, fix) values ('clock.running', 'Auction clock', 'fail', 'The auction clock has stopped', null, 'Press Run the clock now.')");
        await api.Database.RunAsync("select oncall_tick(now())");
        await api.Database.RunAsync("select oncall_tick(now() + interval '11 minutes')");
        var code = (string)(await api.Database.RunAsync("select reply_code from incidents where status = 'open'"))!;
        Assert.Matches("^[0-9]{4}$", code);
        Assert.Equal(code, (string?)await api.Database.RunAsync("select meta->>'reply_code' from outbox where kind = 'health' and channel = 'sms' and user_id = $1 order by id desc limit 1", ben));

        // without the code: says what it is
        fields = Fields(benMobile, "on it");
        (_, body, _) = await Post(client, fields, Sign(fields));
        Assert.Equal(Says($"To say you're on it, reply {code}."), body);
        // the code: Ben's on it, as if he'd pressed the button, and Pia's told
        fields = Fields(benMobile, $"{code} on it");
        (status, body, _) = await Post(client, fields, Sign(fields));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(Says("Thanks, Ben. You're on it: The auction clock has stopped. The texts have stopped, and the others have been told."), body);
        Assert.Equal("acknowledged", (string?)await api.Database.RunAsync("select status from incidents where reply_code = $1", code));
        Assert.Equal(ben, (Guid?)await api.Database.RunAsync("select ack_by from incidents where reply_code = $1", code));
        Assert.Matches("^Ben Reply replied to the text at .+ to say they're on it\\. You don't need to do anything\\.$",
            (string?)await api.Database.RunAsync("select body from outbox where kind = 'health' and channel = 'email' and user_id = $1 and title like 'Ben Reply''s on it:%'", pia));
        // Twilio sends the same message again: the same answer, once
        (_, var again, _) = await Post(client, fields, Sign(fields));
        Assert.Equal(body, again);
        Assert.Equal(1L, (long?)await api.Database.RunAsync("select count(*) from incident_events e join incidents i on i.id = e.incident_id where i.reply_code = $1 and e.kind = 'ack'", code));
        // Pia, after: Ben's on it
        fields = Fields(piaMobile, code);
        (_, body, _) = await Post(client, fields, Sign(fields));
        Assert.StartsWith("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response><Message>Ben Reply is already on it (since ", body, StringComparison.Ordinal);

        // Admin → On call: he replied to the text; replies can come back, and when one last did
        using var staff = host.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(pia, piaEmail, aal: "aal2"));
        var page = JsonNode.Parse(await (await staff.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).Content.ReadAsStringAsync()) as JsonObject ?? [];
        Assert.Equal("text", (string?)page["open"]!["ack"]!["how"]);
        Assert.True((bool)page["replies"]!["set"]!);
        Assert.NotNull(page["replies"]!["last"]);
        Assert.NotNull(page["replies"]!["refused"]);

        // the watcher's copy: its texts come from the on-call number too (it reads their replies from Twilio itself), and
        // its code is never shown
        await api.Database.RunAsync("""
            insert into health_marks (key, at, value) values ('watcher', now(), '{"code": "8642", "round": {"since": "2026-12-22T17:00:00Z"}}')
            on conflict (key) do update set at = now(), value = excluded.value
            """);
        page = JsonNode.Parse(await (await staff.GetAsync(new Uri("/api/admin/on-call", UriKind.Relative))).Content.ReadAsStringAsync()) as JsonObject ?? [];
        Assert.Null(page["watcher"]!["value"]!["code"]);
        Assert.NotNull(page["watcher"]!["value"]!["round"]);
        using var watched = host.WithWebHostBuilder((b) => b.UseSetting("Watch:Secret", "watch-secret-for-tests-0123456789abcdef"));
        using var watcher = watched.CreateClient();
        using (var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/watcher", UriKind.Relative)) { Content = JsonContent.Create(new { saw = new { api = "ok", web = "ok" } }) })
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "watch-secret-for-tests-0123456789abcdef");
            var copy = JsonNode.Parse(await (await watcher.SendAsync(req)).Content.ReadAsStringAsync()) as JsonObject ?? [];
            Assert.Equal(OnCallNumber, (string?)copy["sms"]!["from"]);
            Assert.Null(copy["sms"]!["service"]);
            Assert.True((bool)copy["sms"]!["replies"]!);
        }

        // tidy: nothing left open, and no staff behind (every alert the tests after it raise would text them too, and staff
        // alerts reach only the first 20 of the team, so the tests after it would miss their own)
        await api.Database.RunAsync("delete from oncall_shifts");
        await api.Database.RunAsync("delete from incidents");
        await api.Database.RunAsync("delete from health_checks");
        await api.Database.RunAsync("delete from health_marks where key in ('oncall_reply', 'watcher', 'oncall')");
        await api.Database.RunAsync("delete from outbox where kind = 'health' and user_id = any($1)", new[] { pia, ben });
        await api.Database.RunAsync("update profiles set mobile_verified = false, role = 'buyer' where id = any($1)", new[] { pia, ben });
        await api.Database.RunAsync("delete from outbox where kind = 'health' and title like 'Admin removed: reply.%'");
        await api.Database.RunAsync("delete from notifications where kind = 'health' and title like 'Admin removed: reply.%'");
    }

    /// <summary>Twilio's API, as far as sending goes: what was sent, and "created".</summary>
    private sealed class Capture(List<string> sent) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            sent.Add(request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken));
            return new HttpResponseMessage(HttpStatusCode.Created) { Content = new StringContent("{}") };
        }
    }
}
