using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Texts kept, not sent (Real decides whether the sender may send them).</summary>
internal sealed class FakeSms(bool real = true, bool replies = false) : ISms
{
    public List<(string To, string Body)> Sent { get; } = [];

    /// <summary>Which texts were on-call ones (sent from the on-call number).</summary>
    public List<bool> OnCall { get; } = [];

    public bool Real => real;

    public bool Replies => replies;

    public Task<SendResult> SendAsync(string to, string body, bool onCall = false)
    {
        lock (Sent)
        {
            Sent.Add((to, body));
            OnCall.Add(onCall);
        }
        return Task.FromResult(new SendResult(true, 201));
    }
}

/// <summary>Pushes kept, not sent.</summary>
internal sealed class FakePush : IPush
{
    public List<OutboxRow> Sent { get; } = [];

    public Task<(List<long> Ok, List<(long Id, string Err, bool Later)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows)
    {
        lock (Sent) Sent.AddRange(rows);
        return Task.FromResult((rows.Select((r) => r.Id).ToList(), new List<(long, string, bool)>()));
    }
}

/// <summary>The outbox sender: what each message says when it goes, and what's recorded.</summary>
[Collection("api")]
public sealed class SenderTests(ApiFactory api)
{
    /// <summary>Time for everything the other tests have queued, however much there is and however busy the machine: a drain
    /// stops as soon as nothing's left.</summary>
    internal static readonly TimeSpan HoweverLong = TimeSpan.FromMinutes(5);

    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<Guid> MemberAsync()
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"{Letters("sent")}@example.com");
        return id;
    }

    private async Task<long> QueueAsync(Guid? user, string channel, string to, string kind, string title, string body, string? link, string meta = "{}") =>
        (long)(await api.Database.RunAsync("""
            insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, meta) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) returning id
            """, user, channel, to, kind, title, body, link, Letters("test:"), meta))!;

    [Fact]
    public async Task QueuedMessagesGoAsTheWebsiteSendsThem()
    {
        var email = new FakeEmail();
        var sms = new FakeSms();
        var push = new FakePush();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(sms).AddSingleton<IPush>(push)));
        var sender = host.Services.GetRequiredService<Sender>();
        var links = host.Services.GetRequiredService<SignedLinks>();
        var member = await MemberAsync();
        var tag = Letters("tag");

        var ending = await QueueAsync(member, "email", "bea@example.com", "ending", $"Closing soon {tag}", "Your watched Hilux closes in an hour.", "/lot/12");
        var account = await QueueAsync(null, "email", "staff@example.com", "account", $"Note {tag}", "Line one\n\nhttps://tyrebiter.com.au/lot/3 here", null);
        var invoice = await QueueAsync(member, "email", "bea@example.com", "won", $"Won {tag}", "Attached.", "/account/invoices/1", """{"invoice_id": "x"}""");
        var text = await QueueAsync(null, "sms", "0412 345 678", "health", $"Site down {tag}", "", "/admin/health");
        var pushed = await QueueAsync(member, "push", member.ToString(), "outbid", $"Outbid {tag}", "Bid again", "/lot/12");

        var (sent, failed) = await sender.DrainAsync(max: 50_000, deadline: HoweverLong);
        Assert.True(sent >= 4 && failed >= 1, $"{sent} sent, {failed} failed");

        OutboxRow Of(long id, Guid? user, string channel, string to, string kind, string title, string body, string? link) => new(id, user?.ToString(), channel, to, kind, title, body, link, null);
        var mails = email.Batches.SelectMany((b) => b).Where((m) => m.Subject.EndsWith(tag, StringComparison.Ordinal)).ToList();
        Assert.Equal(2, mails.Count);
        var expectEnding = OutboxWords.MailFor(sender.Business, Of(ending, member, "email", "bea@example.com", "ending", $"Closing soon {tag}", "Your watched Hilux closes in an hour.", "/lot/12"), links.Sign);
        var gotEnding = mails.Single((m) => m.Subject.StartsWith("Closing", StringComparison.Ordinal));
        Assert.Equal((expectEnding.To, expectEnding.Subject, expectEnding.Text, expectEnding.Html), (gotEnding.To, gotEnding.Subject, gotEnding.Text, gotEnding.Html));
        Assert.Equal(expectEnding.Headers, gotEnding.Headers);
        Assert.Contains($"/u/{links.Sign($"u:{member}")}", gotEnding.Text, StringComparison.Ordinal);
        Assert.Null(mails.Single((m) => m.Subject.StartsWith("Note", StringComparison.Ordinal)).Headers);
        Assert.Contains("<a href=\"https://tyrebiter.com.au/lot/3\" style=\"color:#2F5BFF\">https://tyrebiter.com.au/lot/3</a>",
            mails.Single((m) => m.Subject.StartsWith("Note", StringComparison.Ordinal)).Html, StringComparison.Ordinal);

        var sms1 = Assert.Single(sms.Sent, (x) => x.Body.Contains(tag, StringComparison.Ordinal));
        Assert.Equal(("0412 345 678", OutboxWords.SmsText(sender.Business, Of(text, null, "sms", "0412 345 678", "health", $"Site down {tag}", "", "/admin/health"), links.Sign)), sms1);
        Assert.Single(push.Sent, (r) => r.Id == pushed && r.Kind == "outbid" && r.To == member.ToString());

        const string Status = "select status || '|' || coalesce(last_error, '-') from outbox where id = $1";
        foreach (var id in new[] { ending, account, text, pushed }) Assert.Equal("sent|-", await Row(Status, id));
        // a won sale's invoice PDF is the agent model's: back to the queue, for the website's sender
        Assert.Equal("queued|the invoice PDF is sent by the website", await Row(Status, invoice));
    }

    [Fact]
    public async Task ChannelsThatArentSetUpHereGoBackToTheQueue()
    {
        var email = new FakeEmail { Answer = new SendResult(false, 422, "invalid to") };
        var sms = new FakeSms(real: false);
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(sms).AddSingleton<IPush>(new FakePush())));
        var sender = host.Services.GetRequiredService<Sender>();
        var tag = Letters("tag");
        var text = await QueueAsync(null, "sms", "0412 345 678", "health", $"Down {tag}", "", null);
        var refused = await QueueAsync(null, "email", "nobody@example.com", "account", $"Refused {tag}", "x", null);
        await sender.DrainAsync(max: 50_000, deadline: HoweverLong);
        Assert.Empty(sms.Sent);
        Assert.Equal("queued|texts aren't set up on this server", await Row("select status || '|' || coalesce(last_error, '-') from outbox where id = $1", text));
        Assert.Equal("queued|422 invalid to", await Row("select status || '|' || coalesce(last_error, '-') from outbox where id = $1", refused));
        Assert.Equal("true", await Row("select (run_after > now())::text from outbox where id = $1", refused));
    }

    [Fact]
    public async Task ACompanyThatsTooBusyIsAskedAgainAndNothingItCouldntTakeIsLost()
    {
        const string State = "select status || '|' || attempts || '|' || coalesce(last_error, '-') from outbox where id = $1";
        // too many at once, twice: the same emails are asked for again a moment later, and go
        var email = new FakeEmail { Says = (n) => n <= 2 ? new SendResult(false, 429, "Too many requests", 0.3) : new SendResult(true, 200) };
        var push = new FakePush();
        using (var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(new FakeSms()).AddSingleton<IPush>(push))))
        {
            await host.Services.GetRequiredService<Sender>().DrainAsync(max: 50_000, deadline: HoweverLong);
            var tag = Letters("tag");
            var one = await QueueAsync(null, "email", "bea@example.com", "account", $"Busy {tag}", "x", null);
            email.Batches.Clear();
            await host.Services.GetRequiredService<Sender>().DrainAsync(max: 50_000, deadline: HoweverLong);
            Assert.Equal("sent|1|-", await Row(State, one));
            Assert.Equal(3, email.Batches.Count((b) => b.Any((m) => m.Subject.EndsWith(tag, StringComparison.Ordinal))));
        }
        // away altogether: it's asked a few times, then left alone, and its emails wait in the queue as good as new; the pushes beside them go
        email = new FakeEmail { Says = (_) => new SendResult(false, 503, "Service unavailable", 0.3) };
        using (var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(new FakeSms()).AddSingleton<IPush>(push))))
        {
            var sender = host.Services.GetRequiredService<Sender>();
            var member = await MemberAsync();
            var tag = Letters("tag");
            var mine = new List<long>();
            for (var i = 0; i < 7; i++) mine.Add(await QueueAsync(null, "email", "bea@example.com", "account", $"Away {i} {tag}", "x", null));
            var old = await QueueAsync(null, "email", "bea@example.com", "account", $"Old {tag}", "x", null);
            await api.Database.RunAsync("update outbox set created_at = now() - interval '25 hours', attempts = 1 where id = $1", old);
            var pushed = await QueueAsync(member, "push", member.ToString(), "outbid", $"Outbid {tag}", "Bid again", "/lot/12");
            await sender.DrainAsync(max: 50_000, deadline: HoweverLong);
            foreach (var id in mine) Assert.Equal("queued|0|503 Service unavailable", await Row(State, id));
            Assert.Equal("true", await Row("select bool_and(run_after between now() + interval '15 seconds' and now() + interval '61 seconds')::text from outbox where id = any($1)", mine.ToArray()));
            Assert.Equal("sent|1|-", await Row(State, pushed));
            // a day is as long as anyone's news is worth
            Assert.StartsWith("failed|", await Row(State, old), StringComparison.Ordinal);
            var asked = email.Batches.Count;
            Assert.Equal(4, asked);
            // left alone for a little while, not asked again for each one that's due: they wait where they are in the queue, and
            // whatever goes another way, behind them, goes
            await api.Database.RunAsync("update outbox set run_after = now() where id = any($1)", mine.ToArray());
            var behind = await QueueAsync(member, "push", member.ToString(), "updates", $"Behind {tag}", "x", "/lot/12");
            await sender.DrainAsync(max: 1, deadline: HoweverLong);
            Assert.Equal(asked, email.Batches.Count);
            Assert.Equal("sent|1|-", await Row(State, behind));
            foreach (var id in mine) Assert.Equal("queued|0|503 Service unavailable", await Row(State, id));
        }
        await api.Database.RunAsync("update outbox set status = 'skipped' where status = 'queued'");
    }

    [Fact]
    public async Task WhatsQueuedWhileOthersAreGoingGoesStraightAfter()
    {
        var email = new FakeEmail();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(new FakeSms()).AddSingleton<IPush>(new FakePush())));
        var sender = host.Services.GetRequiredService<Sender>();
        var tag = Letters("tag");
        // one after another, faster than they're sent: none waits for the clock's next minute
        for (var i = 0; i < 12; i++)
        {
            await QueueAsync(null, "email", "bea@example.com", "outbid", $"Outbid {i} {tag}", "x", null);
            sender.Kick();
            await Task.Delay(60);
        }
        for (var i = 0; i < 100 && await Row("select count(*)::text from outbox where title like '%' || $1 and status = 'sent'", tag) != "12"; i++) await Task.Delay(100);
        Assert.Equal("12", await Row("select count(*)::text from outbox where title like '%' || $1 and status = 'sent'", tag));
        // each once, and several together rather than one at a time
        Assert.Equal(12, email.Batches.SelectMany((b) => b).Count((m) => m.Subject.EndsWith(tag, StringComparison.Ordinal)));
        Assert.True(email.Batches.Count < 12, $"{email.Batches.Count} batches");
    }

    [Fact]
    public async Task PushesGoToEachDeviceAndGoneDevicesAreSwitchedOff()
    {
        var member = await MemberAsync();
        var quiet = await MemberAsync();
        var (live, gone, flaky) = (Letters("ExponentPushToken[live"), Letters("ExponentPushToken[gone"), Letters("ExponentPushToken[flaky"));
        foreach (var t in new[] { live, gone })
            await api.Database.RunAsync("insert into push_devices (user_id, token, platform) values ($1, $2, 'ios')", member, t);
        var other = await MemberAsync();
        await api.Database.RunAsync("insert into push_devices (user_id, token, platform) values ($1, $2, 'android')", other, flaky);
        var expo = new Responder((req) =>
        {
            var sent = JsonNode.Parse(req.Content!.ReadAsStringAsync().Result)!.AsArray();
            var tickets = new JsonArray(sent.Select((m) => (JsonNode?)((string)m!["to"]! switch
            {
                var t when t == gone => new JsonObject { ["status"] = "error", ["message"] = "not registered", ["details"] = new JsonObject { ["error"] = "DeviceNotRegistered" } },
                var t when t == flaky => new JsonObject { ["status"] = "error", ["message"] = "Rate exceeded", ["details"] = new JsonObject { ["error"] = "MessageRateExceeded" } },
                _ => new JsonObject { ["status"] = "ok", ["id"] = "ticket" },
            })).ToArray());
            return (HttpStatusCode.OK, new JsonObject { ["data"] = tickets }.ToJsonString());
        });
        var push = new Pushes(api.Services.GetRequiredService<Db>(), new MessageOptions(), [new ExpoPush(new HttpClient(expo), new MessageOptions())]);
        var rows = new List<OutboxRow>
        {
            new(1, member.ToString(), "push", member.ToString(), "outbid", "You've been outbid on the " + new string('x', 120), "Bid again", "/lot/12", null),
            new(2, quiet.ToString(), "push", quiet.ToString(), "searches", "New match", "A Hilux", null, null),
            new(3, other.ToString(), "push", other.ToString(), "searches", "New match", "", null, null),
        };
        var (ok, bad) = await push.SendAsync(rows);
        Assert.Equal([1L, 2L], ok.Order());
        // too many at once: sent again, never counted against it
        Assert.Equal((3L, "MessageRateExceeded Rate exceeded", true), Assert.Single(bad));

        var first = JsonNode.Parse(expo.Requests.Single().Body)!.AsArray();
        Assert.Equal(3, first.Count);
        var m = first.First((x) => (string)x!["to"]! == live)!;
        Assert.Equal(90, ((string)m["title"]!).Length);
        Assert.EndsWith("…", (string)m["title"]!, StringComparison.Ordinal);
        Assert.Equal("high|bids|/lot/12|outbid", $"{m["priority"]}|{m["channelId"]}|{m["data"]!["link"]}|{m["data"]!["kind"]}");
        Assert.Equal("default|updates|", $"{first.First((x) => (string)x!["to"]! == flaky)!["priority"]}|{first.First((x) => (string)x!["to"]! == flaky)!["channelId"]}|{first.First((x) => (string)x!["to"]! == flaky)!["data"]!["link"]}");
        Assert.Equal("true|false", await Row("select (select (disabled_at is not null)::text from push_devices where token = $1) || '|' || (select (disabled_at is not null)::text from push_devices where token = $2)", gone, live));
    }

    /// <summary>A request as a push service got it: where, which HTTP, its headers and body.</summary>
    private sealed class Service(Func<HttpRequestMessage, string, (HttpStatusCode Status, string Body)> answer) : HttpMessageHandler
    {
        public List<(Uri Uri, Version Version, Dictionary<string, string> Headers, string Body)> Got { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            var headers = request.Headers.ToDictionary((h) => h.Key.ToLowerInvariant(), (h) => string.Join(",", h.Value));
            lock (Got) Got.Add((request.RequestUri!, request.Version, headers, body));
            var (status, text) = answer(request, body);
            return new HttpResponseMessage(status) { Content = new System.Net.Http.StringContent(text, System.Text.Encoding.UTF8, "application/json") };
        }
    }

    /// <summary>A clock the test moves on by hand.</summary>
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; }

        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public async Task TheNativeAppsPushThroughApplesAndGooglesOwnServices()
    {
        var db = api.Services.GetRequiredService<Db>();
        var (phone, gone, droid, flaky) = (await MemberAsync(), await MemberAsync(), await MemberAsync(), await MemberAsync());
        var tag = Letters("");
        // each device's token is its own (unique across members)
        static string AppleToken() => string.Concat(Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        var (apple, appleDev, appleGone) = (AppleToken(), AppleToken(), AppleToken());
        var (google, googleGone, googleFlaky) = ($"fcm{tag}:APA91b{new string('x', 120)}", $"fcm{tag}:gone{new string('y', 120)}", $"fcm{tag}:flaky{new string('z', 120)}");
        var expoToken = Letters("ExponentPushToken[native");
        foreach (var (user, token, platform, service) in new[]
        {
            (phone, apple, "ios", "apns"), (phone, appleDev, "ios", "apns_sandbox"), (phone, google, "android", "fcm"), (phone, expoToken, "ios", "expo"),
            (gone, appleGone, "ios", "apns"), (droid, googleGone, "android", "fcm"), (flaky, googleFlaky, "android", "fcm"),
        })
            await api.Database.RunAsync("select register_push_device($1, $2, $3, '2.0.0', $4)", user, token, platform, service);
        // two unread notifications: the number on the app's icon
        await api.Database.RunAsync("insert into notifications (user_id, kind, title) values ($1, 'account', 'One'), ($1, 'account', 'Two')", phone);

        using var key = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var options = new MessageOptions { ApnsKeyId = "ABC123DEFG", ApnsTeamId = "TEAM456789", ApnsPrivateKey = key.ExportPkcs8PrivateKeyPem(), FcmProjectId = "tyrebiter-prod" };
        var appleService = new Service((req, _) => req.RequestUri!.AbsolutePath.EndsWith(appleGone, StringComparison.Ordinal)
            ? (HttpStatusCode.Gone, """{"reason":"Unregistered","timestamp":1766037600000}""") : (HttpStatusCode.OK, ""));
        var googleService = new Service((_, body) => (string)JsonNode.Parse(body)!["message"]!["token"]! switch
        {
            var t when t == googleGone => (HttpStatusCode.NotFound, """{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"UNREGISTERED"}]}}"""),
            var t when t == googleFlaky => (HttpStatusCode.ServiceUnavailable, """{"error":{"code":503,"message":"The service is currently unavailable.","status":"UNAVAILABLE"}}"""),
            _ => (HttpStatusCode.OK, """{"name":"projects/tyrebiter-prod/messages/0:1"}"""),
        });
        var expoService = new Responder((req) => (HttpStatusCode.OK, new JsonObject { ["data"] = new JsonArray(new JsonObject { ["status"] = "ok", ["id"] = "ticket" }) }.ToJsonString()));
        var push = new Pushes(db, options, [
            new ExpoPush(new HttpClient(expoService), options), new ApplePush(new HttpClient(appleService), options),
            new GooglePush(new HttpClient(googleService), options, (_) => Task.FromResult("ya29.test-token")),
        ]);
        var rows = new List<OutboxRow>
        {
            new(11, phone.ToString(), "push", phone.ToString(), "outbid", "You've been outbid", "Bid again before it closes", "/lot/12", null),
            new(12, gone.ToString(), "push", gone.ToString(), "searches", "New match", "A HiLux", "/lot/13", null),
            new(13, droid.ToString(), "push", droid.ToString(), "won", "You won", "Pay the seller", "/account/invoices/9", null),
            new(14, flaky.ToString(), "push", flaky.ToString(), "searches", "New match", "", null, null),
        };
        var (ok, bad) = await push.SendAsync(rows);
        // a gone device has nothing to try again; one Google couldn't take now goes back to the queue
        Assert.Equal([11L, 12L, 13L], ok.Order());
        Assert.Equal((14L, "503 UNAVAILABLE The service is currently unavailable.", true), Assert.Single(bad));
        Assert.Equal("true|true|false", await Row("""
            select (select (disabled_at is not null)::text from push_devices where token = $1) || '|' || (select (disabled_at is not null)::text from push_devices where token = $2)
              || '|' || (select (disabled_at is not null)::text from push_devices where token = $3)
            """, appleGone, googleGone, apple));

        // Apple: HTTP/2 to the live service (the development build's to the sandbox), signed with our key, for our app
        var live = appleService.Got.Single((g) => g.Uri.AbsolutePath == $"/3/device/{apple}");
        Assert.Equal("https://api.push.apple.com/3/device/" + apple, live.Uri.ToString());
        Assert.Equal(System.Net.HttpVersion.Version20, live.Version);
        Assert.Equal("au.com.tyrebiter.app|alert|10", $"{live.Headers["apns-topic"]}|{live.Headers["apns-push-type"]}|{live.Headers["apns-priority"]}");
        Assert.Equal("https://api.sandbox.push.apple.com/3/device/" + appleDev, appleService.Got.Single((g) => g.Uri.AbsolutePath.EndsWith(appleDev, StringComparison.Ordinal)).Uri.ToString());
        Assert.Equal("5", appleService.Got.Single((g) => g.Uri.AbsolutePath.EndsWith(appleGone, StringComparison.Ordinal)).Headers["apns-priority"]);
        var payload = JsonNode.Parse(live.Body)!;
        Assert.Equal("You've been outbid|Bid again before it closes|default|2|outbid|/lot/12|outbid",
            $"{payload["aps"]!["alert"]!["title"]}|{payload["aps"]!["alert"]!["body"]}|{payload["aps"]!["sound"]}|{payload["aps"]!["badge"]}|{payload["aps"]!["thread-id"]}|{payload["link"]}|{payload["kind"]}");
        var jwt = live.Headers["authorization"];
        Assert.StartsWith("bearer ", jwt, StringComparison.Ordinal);
        var parts = jwt["bearer ".Length..].Split('.');
        static byte[] Unb64(string s) => Convert.FromBase64String(s.Replace('-', '+').Replace('_', '/').PadRight(s.Length + ((4 - (s.Length % 4)) % 4), '='));
        var head = JsonNode.Parse(Unb64(parts[0]))!;
        var claims = JsonNode.Parse(Unb64(parts[1]))!;
        Assert.Equal("ES256|ABC123DEFG|TEAM456789", $"{head["alg"]}|{head["kid"]}|{claims["iss"]}");
        Assert.InRange((long)claims["iat"]!, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 60, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 5);
        Assert.True(key.VerifyData(System.Text.Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"), Unb64(parts[2]), System.Security.Cryptography.HashAlgorithmName.SHA256));
        // one token for every message, kept until it's 50 minutes old
        Assert.Single(appleService.Got.Select((g) => g.Headers["authorization"]).Distinct());

        // Google: Firebase's HTTP v1 API, signed in, in the app's channel with the unread count
        var android = googleService.Got.Single((g) => JsonNode.Parse(g.Body)!["message"]!["token"]!.ToString() == google);
        Assert.Equal("https://fcm.googleapis.com/v1/projects/tyrebiter-prod/messages:send", android.Uri.ToString());
        Assert.Equal("Bearer ya29.test-token", android.Headers["authorization"]);
        var m = JsonNode.Parse(android.Body)!["message"]!;
        Assert.Equal("You've been outbid|Bid again before it closes|/lot/12|outbid|HIGH|bids|default|2",
            $"{m["notification"]!["title"]}|{m["notification"]!["body"]}|{m["data"]!["link"]}|{m["data"]!["kind"]}|{m["android"]!["priority"]}|{m["android"]!["notification"]!["channel_id"]}|{m["android"]!["notification"]!["sound"]}|{m["android"]!["notification"]!["notification_count"]}");
        var won = JsonNode.Parse(googleService.Got.Single((g) => JsonNode.Parse(g.Body)!["message"]!["token"]!.ToString() == googleGone).Body)!["message"]!;
        Assert.Equal("HIGH|updates|", $"{won["android"]!["priority"]}|{won["android"]!["notification"]!["channel_id"]}|{JsonNode.Parse(googleService.Got.Single((g) => JsonNode.Parse(g.Body)!["message"]!["token"]!.ToString() == googleFlaky).Body)!["message"]!["data"]!["link"]}");
        // the first app's device still goes through Expo's
        Assert.Equal(expoToken, (string)JsonNode.Parse(expoService.Requests.Single().Body)!.AsArray().Single()!["to"]!);

        // a service that isn't set up here says so, and its pushes go back to the queue
        var notSetUp = new Pushes(db, new MessageOptions(), [new ApplePush(new HttpClient(appleService), new MessageOptions()), new GooglePush(new HttpClient(googleService), new MessageOptions())]);
        (ok, bad) = await notSetUp.SendAsync([rows[3]]);
        Assert.Empty(ok);
        Assert.Equal((14L, "Google's push service isn't set up here (Fcm__ProjectId, with the API's service account allowed to send)", false), Assert.Single(bad));
        var lonely = await MemberAsync();
        await api.Database.RunAsync("select register_push_device($1, $2, 'ios', '2.0.0', 'apns')", lonely, AppleToken());
        (ok, bad) = await new Pushes(db, new MessageOptions(), []).SendAsync([new(15, lonely.ToString(), "push", lonely.ToString(), "won", "You won", "", null, null)]);
        Assert.Equal((15L, "nothing sends apns pushes", false), Assert.Single(bad));
        (ok, bad) = await new Pushes(db, new MessageOptions { PushDisabled = true }, []).SendAsync(rows);
        Assert.Equal(4, ok.Count);
        Assert.Equal("Apple's push service isn't set up here (Apns__KeyId, Apns__TeamId and Apns__PrivateKey)", new ApplePush(new HttpClient(appleService), new MessageOptions()).NotSetUp);
    }

    [Fact]
    public void ApplesKeyIsReadAsTheFileOrItsBase64()
    {
        using var key = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var pem = key.ExportPkcs8PrivateKeyPem();
        foreach (var given in new[] { pem, Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(pem)), Convert.ToBase64String(key.ExportPkcs8PrivateKey()) })
        {
            using var ec = System.Security.Cryptography.ECDsa.Create();
            ApplePush.ImportKey(ec, given);
            Assert.Equal(key.ExportParameters(false).Q.X, ec.ExportParameters(false).Q.X);
        }
        // a token is made again after 50 minutes, and a refused one at most every 20
        var clock = new Clock { Now = DateTimeOffset.Parse("2026-12-18T06:00:00Z", System.Globalization.CultureInfo.InvariantCulture) };
        var apple = new ApplePush(new HttpClient(), new MessageOptions { ApnsKeyId = "K", ApnsTeamId = "T", ApnsPrivateKey = pem }, clock);
        var first = apple.ProviderToken();
        clock.Now += TimeSpan.FromMinutes(10);
        Assert.Equal(first, apple.ProviderToken(fresh: true));
        clock.Now += TimeSpan.FromMinutes(39);
        Assert.Equal(first, apple.ProviderToken());
        clock.Now += TimeSpan.FromMinutes(2);
        Assert.NotEqual(first, apple.ProviderToken());
    }
}
