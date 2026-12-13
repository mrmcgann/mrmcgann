using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Texts kept, not sent (Real decides whether the sender may send them).</summary>
internal sealed class FakeSms(bool real = true) : ISms
{
    public List<(string To, string Body)> Sent { get; } = [];

    public bool Real => real;

    public Task<SendResult> SendAsync(string to, string body)
    {
        lock (Sent) Sent.Add((to, body));
        return Task.FromResult(new SendResult(true, 201));
    }
}

/// <summary>Pushes kept, not sent.</summary>
internal sealed class FakePush : IPush
{
    public List<OutboxRow> Sent { get; } = [];

    public Task<(List<long> Ok, List<(long Id, string Err)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows)
    {
        lock (Sent) Sent.AddRange(rows);
        return Task.FromResult((rows.Select((r) => r.Id).ToList(), new List<(long, string)>()));
    }
}

/// <summary>The outbox sender: what each message says when it goes, and what's recorded.</summary>
[Collection("api")]
public sealed class SenderTests(ApiFactory api)
{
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

        var (sent, failed) = await sender.DrainAsync(max: 5000, deadline: TimeSpan.FromSeconds(40));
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
        await sender.DrainAsync(deadline: TimeSpan.FromSeconds(40));
        Assert.Empty(sms.Sent);
        Assert.Equal("queued|texts aren't set up on this server", await Row("select status || '|' || coalesce(last_error, '-') from outbox where id = $1", text));
        Assert.Equal("queued|422 invalid to", await Row("select status || '|' || coalesce(last_error, '-') from outbox where id = $1", refused));
        Assert.Equal("true", await Row("select (run_after > now())::text from outbox where id = $1", refused));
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
        var push = new ExpoPush(new HttpClient(expo), api.Services.GetRequiredService<Db>(), new MessageOptions());
        var rows = new List<OutboxRow>
        {
            new(1, member.ToString(), "push", member.ToString(), "outbid", "You've been outbid on the " + new string('x', 120), "Bid again", "/lot/12", null),
            new(2, quiet.ToString(), "push", quiet.ToString(), "searches", "New match", "A Hilux", null, null),
            new(3, other.ToString(), "push", other.ToString(), "searches", "New match", "", null, null),
        };
        var (ok, bad) = await push.SendAsync(rows);
        Assert.Equal([1L, 2L], ok.Order());
        Assert.Equal((3L, "MessageRateExceeded Rate exceeded"), Assert.Single(bad));

        var first = JsonNode.Parse(expo.Requests.Single().Body)!.AsArray();
        Assert.Equal(3, first.Count);
        var m = first.First((x) => (string)x!["to"]! == live)!;
        Assert.Equal(90, ((string)m["title"]!).Length);
        Assert.EndsWith("…", (string)m["title"]!, StringComparison.Ordinal);
        Assert.Equal("high|bids|/lot/12|outbid", $"{m["priority"]}|{m["channelId"]}|{m["data"]!["link"]}|{m["data"]!["kind"]}");
        Assert.Equal("default|updates|", $"{first.First((x) => (string)x!["to"]! == flaky)!["priority"]}|{first.First((x) => (string)x!["to"]! == flaky)!["channelId"]}|{first.First((x) => (string)x!["to"]! == flaky)!["data"]!["link"]}");
        Assert.Equal("true|false", await Row("select (select (disabled_at is not null)::text from push_devices where token = $1) || '|' || (select (disabled_at is not null)::text from push_devices where token = $2)", gone, live));
    }
}
