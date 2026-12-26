using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Google's keys, made up here: the tests sign Cloud Scheduler's tokens themselves.</summary>
internal sealed class FakeGoogleKeys(SecurityKey key) : IGoogleKeys
{
    public Task<ICollection<SecurityKey>> GetAsync(CancellationToken cancel) => Task.FromResult<ICollection<SecurityKey>>([key]);
}

/// <summary>The clock: who may run it, and a minute of it.</summary>
[Collection("api")]
public sealed class ClockTests(ApiFactory api) : IDisposable
{
    private const string Audience = "tyrebiter-clock";
    private const string Invoker = "tyrebiter-clock@tyrebiter-prod.iam.gserviceaccount.com";
    private static readonly string Secret = new('c', 32);
    private static int mobiles;
    private readonly RSA rsa = RSA.Create(2048);

    public void Dispose() => rsa.Dispose();

    private WebApplicationFactory<Program> Clocked(string? edge = null, IEmail? email = null) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Cron:Secret", Secret);
        b.UseSetting("Cron:Audience", Audience);
        b.UseSetting("Cron:Invoker", Invoker);
        if (edge is not null) b.UseSetting("Edge:Secret", edge);
        b.ConfigureTestServices((s) =>
        {
            s.AddSingleton<IGoogleKeys>(new FakeGoogleKeys(new RsaSecurityKey(rsa) { KeyId = "google-1" }));
            if (email is not null) s.AddSingleton(email);
        });
    });

    /// <summary>A token as Cloud Scheduler's would be (Google's issuer, the clock's service account).</summary>
    private string Token(string audience = Audience, string email = Invoker, bool verified = true, DateTime? expires = null, RSA? signer = null) =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = "https://accounts.google.com",
            Audience = audience,
            Subject = new ClaimsIdentity([new Claim("email", email), new Claim("email_verified", verified ? "true" : "false", ClaimValueTypes.Boolean)]),
            NotBefore = (expires ?? DateTime.UtcNow.AddMinutes(30)).AddHours(-1),
            Expires = expires ?? DateTime.UtcNow.AddMinutes(30),
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(signer ?? rsa) { KeyId = "google-1" }, SecurityAlgorithms.RsaSha256),
        });

    private static async Task<(HttpStatusCode Status, string Body)> RunAsync(HttpClient client, string path, string? bearer, HttpMethod? method = null)
    {
        using var req = new HttpRequestMessage(method ?? HttpMethod.Post, new Uri(path, UriKind.Relative));
        if (bearer is not null) req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", bearer);
        using var res = await client.SendAsync(req);
        return (res.StatusCode, await res.Content.ReadAsStringAsync());
    }

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Cal', last_name = 'Clock', mobile = $2, mobile_verified = true, authenticated_at = now(),
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 600000:D6}");
        return id;
    }

    [Fact]
    public async Task OnlyTheClockMayRunIt()
    {
        using var host = Clocked();
        var client = host.CreateClient();
        foreach (var bearer in new string?[] { null, "nope", new string('c', 31), Token(audience: "someone-else"), Token(email: "intruder@example.com"), Token(verified: false),
            Token(expires: DateTime.UtcNow.AddMinutes(-10)), Token(signer: RSA.Create(2048)) })
            Assert.Equal((HttpStatusCode.Unauthorized, "Unauthorised"), await RunAsync(client, "/api/cron/send?kick=1", bearer));
        Assert.Equal(HttpStatusCode.OK, (await RunAsync(client, "/api/cron/send?kick=1", Secret)).Status);
        Assert.Equal(HttpStatusCode.OK, (await RunAsync(client, "/api/cron/send?kick=1", Token())).Status);
        Assert.Equal(HttpStatusCode.OK, (await RunAsync(client, $"/api/cron/send?kick=1&secret={Secret}", null, HttpMethod.Get)).Status);

        // it comes straight from Cloud Scheduler, not through Fastly: the edge check lets it by, its own check stands
        using var edged = Clocked(edge: "edge-secret-for-the-tests");
        var direct = edged.CreateClient();
        Assert.Equal(HttpStatusCode.Forbidden, (await RunAsync(direct, "/api/me", null, HttpMethod.Get)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RunAsync(direct, "/api/cron/process", null)).Status);
        Assert.Equal(HttpStatusCode.OK, (await RunAsync(direct, "/api/cron/send?kick=1", Token())).Status);

        // without a real email sender this server leaves sending to the website's
        var said = JsonNode.Parse((await RunAsync(client, "/api/cron/send", Secret)).Body)!;
        Assert.Equal("False|0", $"{said["ok"]}|{said["sent"]}".Replace("false", "False", StringComparison.Ordinal));
        using var sending = Clocked(email: new FakeEmail());
        var kicked = JsonNode.Parse((await RunAsync(sending.CreateClient(), "/api/cron/send?kick=1", Secret)).Body)!;
        Assert.Equal("true|true", $"{kicked["ok"]}|{kicked["kick"]}".ToLowerInvariant());
        var minute = JsonNode.Parse((await RunAsync(sending.CreateClient(), "/api/cron/send", Secret)).Body)!;
        Assert.Equal("true|false", $"{minute["ok"]}|{minute["watched"]}".ToLowerInvariant());
        Assert.Equal("true", await Row("select (ok and stats ? 'sent')::text from clock_runs where job = 'send' order by id desc limit 1"));
    }

    [Fact]
    public async Task AMinuteRunsOutTheOffersNobodyAnswered()
    {
        using var host = Clocked();
        var client = host.CreateClient();
        var seller = await MemberAsync($"seller.{Guid.NewGuid():N}@example.com");
        var buyer = await MemberAsync($"buyer.{Guid.NewGuid():N}@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, starts_at, ends_at, seller_id, takes_offers)
            values ('live', 'Clock Test Dinghy', 'boats', 'QLD', 100, now() - interval '1 hour', now() + interval '3 days', $1, true) returning id
            """, seller))!;
        var made = await api.MemberClient(buyer).PostAsJsonAsync(new Uri("/api/price-offer", UriKind.Relative), new { lotId = lot, op = "make", amount = 250, delivery = "pickup" });
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        await RunAsync(client, "/api/cron/process", Secret);
        Assert.Equal("open", await Row("select status from price_offers where lot_id = $1", lot));

        // its 24 hours are up: it ends, and its buyer hears (migration 150)
        await api.Database.RunAsync("update price_offers set ends_at = now() - interval '1 second' where lot_id = $1", lot);
        var minute = JsonNode.Parse((await RunAsync(client, "/api/cron/process", Secret)).Body)!;
        Assert.True((long)minute["priceOffers"]! >= 1, minute.ToJsonString());
        Assert.Equal("ended", await Row("select status from price_offers where lot_id = $1", lot));
        Assert.Equal("Your offer on the Clock Test Dinghy has run out", await Row("select title from notifications where user_id = $1 and link = '/lot/' || $2 order by created_at desc limit 1", buyer, lot));
    }

    [Fact]
    public async Task AMinuteClosesSalesAndTellsTheBuyerToPayTheSeller()
    {
        using var host = Clocked();
        var client = host.CreateClient();
        var seller = await MemberAsync($"seller.{Guid.NewGuid():N}@example.com");
        var buyer = await MemberAsync($"buyer.{Guid.NewGuid():N}@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, starts_at, ends_at, seller_id)
            values ('live', 'Clock Test Tinnie', 'boats', 'QLD', 100, now() - interval '1 hour', now() + interval '1 day', $1) returning id
            """, seller))!;
        var bid = await api.MemberClient(buyer).PostAsJsonAsync(new Uri("/api/bid", UriKind.Relative), new { lotId = lot, max = 250 });
        Assert.Equal(HttpStatusCode.OK, bid.StatusCode);
        await api.Database.RunAsync("update lots set ends_at = now() - interval '1 second' where id = $1", lot);

        var (status, body) = await RunAsync(client, "/api/cron/process", Secret);
        Assert.Equal(HttpStatusCode.OK, status);
        var minute = JsonNode.Parse(body)!;
        Assert.True((long)minute["closed"]! >= 1 && (long)minute["charged"]! >= 1, body);
        Assert.Equal("sold", await Row("select status::text from lots where id = $1", lot));
        var invoice = await Row("select id::text from invoices where lot_id = $1", lot);
        Assert.Equal("deposit_paid|direct", await Row("select status::text || '|' || pay_method from invoices where id = $1::uuid", invoice));
        Assert.Equal("You won the Clock Test Tinnie", await Row("select title from notifications where user_id = $1 and kind = 'won'", buyer));
        // the marketplace's won email: no tax invoice of ours attached; the seller's details to sort out the payment and the
        // pick-up, and a reply goes straight to them (migration 64)
        Assert.Equal("false|true|true", await Row("""
            select (meta ? 'invoice_id')::text || '|' || (meta->>'email_extra' like 'The seller, to sort out the payment and the pick-up or delivery:%')::text
              || '|' || (meta->>'reply_to' = (select email from auth.users where id = $2))::text
            from outbox where user_id = $1 and kind = 'won' and channel = 'email'
            """, buyer, seller));
        Assert.Equal("process|true", await Row("select job || '|' || ok::text from clock_runs where id = (select max(id) from clock_runs where job = 'process')"));

        // payment reminders are for payments to us, never a marketplace sale
        await api.Database.RunAsync("update invoices set due_at = now() + interval '1 hour' where id = $1::uuid", invoice);
        await RunAsync(client, "/api/cron/process", Secret);
        Assert.Equal("0", await Row("select count(*)::text from notifications where user_id = $1 and title like 'Balance due%'", buyer));
        await api.Database.RunAsync("update invoices set pay_method = 'bank' where id = $1::uuid", invoice);
        await RunAsync(client, "/api/cron/process", Secret);
        // one bidder: the price is the opening bid, whatever their highest
        Assert.StartsWith("Please pay the $100.00 balance by PayID or bank transfer by ",
            await Row("select body from notifications where user_id = $1 and title = 'Balance due for the Clock Test Tinnie'", buyer), StringComparison.Ordinal);

        // a card invoice (the agent model's) is handed back to the website's clock untouched
        await api.Database.RunAsync("update invoices set status = 'pending_charge', pay_method = 'card' where id = $1::uuid", invoice);
        var attempts = await Row("select charge_attempts::text from invoices where id = $1::uuid", invoice);
        await RunAsync(client, "/api/cron/process", Secret);
        Assert.Equal($"pending_charge|{attempts}", await Row("select status::text || '|' || charge_attempts from invoices where id = $1::uuid", invoice));
    }

    [Fact]
    public async Task TheWeeklyNewsletterGoesOnceAWeekToMembersWhoAskedForIt()
    {
        var fan = await MemberAsync($"news.fan.{Guid.NewGuid():N}@example.com");
        var quiet = await MemberAsync($"news.quiet.{Guid.NewGuid():N}@example.com");
        var seller = await MemberAsync($"news.seller.{Guid.NewGuid():N}@example.com");
        await api.Database.RunAsync("update profiles set notify = coalesce(notify, '{}'::jsonb) || '{\"marketing\":{\"email\":true}}'::jsonb where id = $1", fan);
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, start_price, buy_now_price, starts_at, ends_at, published_at, seller_id)
            values ('live', 'Newsletter Test Tinnie', 'boats', 'WA', 'Fremantle', 1000, 3000, now() - interval '1 hour', now() + interval '3 days', now(), $1) returning id
            """, seller))!;
        Assert.Equal("direct", await Row("select fees->>'pay_mode' from lots where id = $1", lot));
        var at = DateTimeOffset.UtcNow;
        var b = TimeZoneInfo.ConvertTime(at, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane"));
        async Task Set(bool enabled, int hour) => await api.Database.RunAsync("""
            insert into settings (key, value) values ('newsletter', jsonb_build_object('enabled', $1, 'weekday', $2, 'hour', $3))
            on conflict (key) do update set value = excluded.value
            """, enabled, (int)b.DayOfWeek, hour);
        var newsletter = api.Services.GetRequiredService<Newsletter>();
        try
        {
            await Set(false, b.Hour);
            Assert.Equal("The weekly newsletter is switched off.", (await newsletter.SendAsync(at)).Reason);
            await Set(true, (b.Hour + 1) % 24);
            Assert.Equal("Not due yet.", (await newsletter.SendAsync(at)).Reason);

            await Set(true, b.Hour);
            var (queued, reason) = await newsletter.SendAsync(at);
            Assert.True(queued >= 1, reason);
            // only to members who asked for it
            Assert.Equal("0", await Row("select count(*)::text from outbox where user_id = $1 and kind = 'marketing'", quiet));
            var body = await Row("select body from outbox where user_id = $1 and kind = 'marketing' and channel = 'email'", fan);
            Assert.Contains("Newsletter Test Tinnie · Fremantle, WA · starting price $1,000 · Buy Now $3,000 · closes ", body, StringComparison.Ordinal);
            Assert.Contains($"Perth time\nhttps://tyrebiter.com.au/lot/{lot}", body, StringComparison.Ordinal);
            Assert.EndsWith("No buyer fees: the price is what you pay. You pay the seller directly, and Tyrebiter never asks you to pay us for someone's item.", body, StringComparison.Ordinal);
            Assert.StartsWith("This week at Tyrebiter: ", await Row("select title from outbox where user_id = $1 and kind = 'marketing'", fan), StringComparison.Ordinal);
            Assert.Equal(NewsletterWords.WeekTag(at), await Row("select value->>'last_tag' from settings where key = 'newsletter'"));

            // once a week; a send from Admin goes again, under its own tag
            Assert.Equal((0, "Already sent this week."), await newsletter.SendAsync(at));
            Assert.True((await newsletter.SendAsync(at, force: true)).Queued >= 1);
            Assert.Equal("2", await Row("select count(*)::text from outbox where user_id = $1 and kind = 'marketing'", fan));
        }
        finally
        {
            await Set(false, 17);
        }
    }

    [Fact]
    public async Task DailyJobsRunOnceAtOrAfterTheirHour()
    {
        using var host = Clocked();
        var clock = host.Services.GetRequiredService<Clock>();
        await api.Database.RunAsync("delete from settings where key = 'jobs'");
        // 01:30 in Brisbane on a day of its own: the overnight numbers and the health tidy-up are due
        var at = new DateTimeOffset(2031, 3, 14, 1, 30, 0, TimeSpan.FromHours(10));
        var first = await clock.ProcessAsync(at);
        Assert.True(first["metricsYesterday"] is not null && first["healthPrune"] is not null, first.ToJsonString());
        // every minute: a store's sale that has run its time goes back to its price (migration 67); the stores' monthly
        // numbers wait for 9 am
        Assert.True(first["salesEnded"] is not null && first["storeStats"] is null, first.ToJsonString());
        Assert.Equal("2031-03-14|2031-03-14", await Row("select (value->>'metrics_backfill') || '|' || (value->>'health_prune') from settings where key = 'jobs'"));
        var again = await clock.ProcessAsync(at.AddMinutes(1));
        Assert.Null(again["metricsYesterday"]);
        Assert.Null(again["healthPrune"]);
        // marks written beside the website's own: merged, never replaced
        await api.Database.RunAsync("update settings set value = value || '{\"seo_audit\": \"2031-03-14\"}' where key = 'jobs'");
        await clock.ProcessAsync(at.AddDays(1));
        Assert.Equal("2031-03-15|2031-03-14", await Row("select (value->>'metrics_backfill') || '|' || (value->>'seo_audit') from settings where key = 'jobs'"));
    }
}
