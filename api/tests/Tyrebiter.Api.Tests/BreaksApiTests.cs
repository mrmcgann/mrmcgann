using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A clock a test moves on itself.</summary>
internal sealed class Wound : TimeProvider
{
    private long at = TimeSpan.TicksPerDay;

    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    public override long GetTimestamp() => Interlocked.Read(ref at);

    public void Pass(double seconds) => Interlocked.Add(ref at, TimeSpan.FromSeconds(seconds).Ticks);
}

/// <summary>A company on the other end: what it says to each request, and each one it was asked.</summary>
internal sealed class FakeCompany(Func<int, HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> says) : HttpMessageHandler
{
    public ConcurrentQueue<(string Method, string Path, string? Key, string Body)> Asked { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Asked.Enqueue((request.Method.Method, request.RequestUri!.PathAndQuery, request.Headers.TryGetValues("Idempotency-Key", out var k) ? k.First() : null,
            request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken)));
        return await says(Asked.Count, request, cancellationToken);
    }

    public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) => new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    public static HttpRequestException Refused => new(HttpRequestError.ConnectionError, "Connection refused");

    public static async Task<HttpResponseMessage> NeverAsync(CancellationToken ct)
    {
        await Task.Delay(Timeout.Infinite, ct);
        throw new InvalidOperationException();
    }
}

/// <summary>
/// When something breaks (migration 176; build 24): a company we ask things of that's slow, stuck or gone costs only what it
/// does for us; a card payment whose answer never came is found out about, and nobody pays twice; a press sent again is done
/// once; a database that's stuck is known at once; and auctions due while nobody could bid get more time.
/// (tests/breaks breaks each part for real, against the API and the website running.)
/// </summary>
[Collection("api")]
public sealed class BreaksApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private async Task<(Guid Id, string Email)> PersonAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bea', last_name = 'Broken', mobile = $2, mobile_verified = true, authenticated_at = now(),
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"04915709{Interlocked.Increment(ref mobiles) % 100:D2}");
        if (admin) await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", id);
        await api.Database.RunAsync("update outbox set status = 'skipped' where status = 'queued'");
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, string aal = "aal1")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return c;
    }

    private static async Task<HttpResponseMessage> PressAsync(HttpClient c, string path, object body, string? key)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, At(path)) { Content = JsonContent.Create(body) };
        if (key is not null) req.Headers.Add(Once.Header, key);
        return await c.SendAsync(req);
    }

    // ===== the companies we ask things of =====

    private static (Outside Watch, FakeCompany There, HttpMessageInvoker Ask, Wound Clock) Watched(Func<int, HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> says, int ms = 300, int atOnce = 50)
    {
        var clock = new Wound();
        var there = new FakeCompany(says);
        var watch = new Outside([new OutsideCompany("stripe", ["company.example"], ms, atOnce, new Uri("https://company.example/"))], clock: clock);
        return (watch, there, new HttpMessageInvoker(new OutsideHandler(watch) { InnerHandler = there }), clock);
    }

    private static async Task<object> TryAsync(HttpMessageInvoker ask)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, "https://company.example/v1/thing");
        try
        {
            using var res = await ask.SendAsync(req, CancellationToken.None);
            return (int)res.StatusCode;
        }
        catch (OutsideNoAnswerException e)
        {
            return e;
        }
    }

    [Fact]
    public async Task ACompanyThatStopsAnsweringIsLeftAloneAndAskedAgainNowAndThen()
    {
        var says = HttpStatusCode.OK;
        var (watch, there, ask, clock) = Watched((_, _, _) => Task.FromResult(new HttpResponseMessage(says)));
        using var _ = watch;
        var line = watch.Of("stripe")!;
        // a refusal is an answer, however many there are
        says = HttpStatusCode.TooManyRequests;
        for (var i = 0; i < 12; i++) Assert.Equal(429, await TryAsync(ask));
        Assert.False(line.Shut);
        // its own trouble, five in a row: it isn't asked for ten seconds, and whoever needs it knows at once
        says = HttpStatusCode.ServiceUnavailable;
        for (var i = 0; i < 5; i++) Assert.Equal(503, await TryAsync(ask));
        Assert.True(line.Shut);
        Assert.True(watch.Down("stripe"));
        Assert.Equal(OutsideWords.Line("stripe"), watch.Said("stripe"));
        var asked = there.Asked.Count;
        var not = Assert.IsType<OutsideNoAnswerException>(await TryAsync(ask));
        Assert.False(not.Asked);
        Assert.False(not.Sent);
        clock.Pass(9);
        Assert.IsType<OutsideNoAnswerException>(await TryAsync(ask));
        Assert.Equal(asked, there.Asked.Count);
        // then one goes to see; still nothing, so it's left twice as long
        clock.Pass(2);
        Assert.Equal(503, await TryAsync(ask));
        Assert.Equal(asked + 1, there.Asked.Count);
        clock.Pass(11);
        Assert.IsType<OutsideNoAnswerException>(await TryAsync(ask));
        clock.Pass(10);
        says = HttpStatusCode.OK;
        Assert.Equal(200, await TryAsync(ask));
        Assert.False(watch.Down("stripe"));
        Assert.Null(watch.Said("stripe"));
        // and half of a good few in half a minute counts too, when they aren't in a row
        for (var i = 0; i < 12; i++)
        {
            says = i % 3 == 2 ? HttpStatusCode.OK : HttpStatusCode.BadGateway;
            await TryAsync(ask);
        }
        Assert.True(line.Shut);
    }

    [Fact]
    public async Task WhetherWhatWeAskedCouldHaveReachedThemIsKnown()
    {
        // never connected: nothing was sent
        var (w1, _, refused, _) = Watched((_, _, _) => throw FakeCompany.Refused);
        using var _1 = w1;
        var e = Assert.IsType<OutsideNoAnswerException>(await TryAsync(refused));
        Assert.True(e.Asked);
        Assert.False(e.Sent);
        // it took it, and never answered
        var (w2, _, never, _) = Watched((_, _, ct) => FakeCompany.NeverAsync(ct), ms: 150);
        using var _2 = w2;
        var from = Environment.TickCount64;
        e = Assert.IsType<OutsideNoAnswerException>(await TryAsync(never));
        Assert.InRange(Environment.TickCount64 - from, 100, 1_500);
        Assert.True(e.Sent);
        Assert.Contains("no answer in", e.Why, StringComparison.Ordinal);
        // a few at a time: a slow one never takes every place there is
        var (w3, slow, few, _) = Watched((_, _, ct) => FakeCompany.NeverAsync(ct), ms: 4_000, atOnce: 2);
        using var _3 = w3;
        var going = Enumerable.Range(0, 2).Select((_) => TryAsync(few)).ToList();
        await Task.Delay(100);
        e = Assert.IsType<OutsideNoAnswerException>(await TryAsync(few));
        Assert.False(e.Sent);
        Assert.Contains("too many", e.Why, StringComparison.Ordinal);
        Assert.Equal(2, slow.Asked.Count);
        await Task.WhenAll(going);
        // whoever was asking going away says nothing about the company
        var (w4, _, gone, _) = Watched((_, _, ct) => FakeCompany.NeverAsync(ct), ms: 5_000);
        using var _4 = w4;
        for (var i = 0; i < 8; i++)
        {
            using var left = new CancellationTokenSource(10);
            using var req = new HttpRequestMessage(HttpMethod.Get, "https://company.example/");
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => gone.SendAsync(req, left.Token));
        }
        Assert.False(w4.Of("stripe")!.Shut);
    }

    private const string Paid = """{"id":"pi_1","object":"payment_intent","status":"succeeded","metadata":{}}""";

    private static StripePayments StripeWith(FakeCompany there) => new(new Stripe.StripeClient("sk_test_breaks", httpClient: new SteadyStripe(new HttpClient(there))));

    private static SavedCardCharge Charge => new(5125, "cus_1", "pm_1", new Dictionary<string, string> { ["kind"] = "topup" }, "Top-up", "https://tyrebiter.example/back", false, "topup-card-1", null);

    [Fact]
    public async Task StripeIsAskedTwiceAtMostUnderOneNameAndWhatItDidIsNeverGuessedAt()
    {
        // the first answer's lost on the way back: asked once more under the same name, so Stripe does it once
        var there = new FakeCompany((n, _, _) => n == 1 ? throw new IOException("The connection was closed") : Task.FromResult(FakeCompany.Json(Paid)));
        var r = await StripeWith(there).PayWithSavedCardAsync(Charge);
        Assert.Equal("paid", r.Status);
        Assert.Equal(["topup-card-1", "topup-card-1"], there.Asked.Select((a) => a.Key));
        Assert.Contains("metadata[tyrebiter_key]=topup-card-1", WebUtility.UrlDecode(there.Asked.First().Body), StringComparison.Ordinal);

        // it's in trouble of its own, twice: it may have been charged, and nobody says it wasn't
        there = new FakeCompany((_, _, _) => Task.FromResult(FakeCompany.Json("""{"error":{"message":"Sorry","type":"api_error"}}""", HttpStatusCode.InternalServerError)));
        Assert.Equal("unknown", (await StripeWith(there).PayWithSavedCardAsync(Charge)).Status);
        Assert.Equal(2, there.Asked.Count);
        // the same when no answer comes either time
        there = new FakeCompany((_, _, _) => throw new IOException("The connection was closed"));
        Assert.Equal("unknown", (await StripeWith(there).PayWithSavedCardAsync(Charge)).Status);
        // it couldn't be reached at all: the card wasn't charged, and that can be said
        there = new FakeCompany((_, _, _) => throw FakeCompany.Refused);
        Assert.Equal("down", (await StripeWith(there).PayWithSavedCardAsync(Charge)).Status);
        // declined is an answer: asked once
        there = new FakeCompany((_, _, _) => Task.FromResult(FakeCompany.Json("""{"error":{"message":"Your card was declined.","type":"card_error","code":"card_declined"}}""", HttpStatusCode.PaymentRequired)));
        r = await StripeWith(there).PayWithSavedCardAsync(Charge);
        Assert.Equal("failed|Your card was declined.", $"{r.Status}|{r.Failure}");
        Assert.Single(there.Asked);

        // somebody back from paying isn't told it wasn't: Stripe couldn't say
        there = new FakeCompany((_, _, _) => throw FakeCompany.Refused);
        Assert.True((await Assert.ThrowsAsync<StripeNoAnswerException>(() => StripeWith(there).IntentAsync("pi_1"))).Looking);

        // and the payment one of our tries made is found by our own name for it
        there = new FakeCompany((_, req, _) => Task.FromResult(FakeCompany.Json(req.RequestUri!.AbsolutePath.EndsWith("/payment_intents", StringComparison.Ordinal)
            ? """{"object":"list","has_more":false,"url":"/v1/payment_intents","data":[{"id":"pi_9","object":"payment_intent","status":"succeeded","metadata":{}},{"id":"pi_8","object":"payment_intent","status":"succeeded","metadata":{"tyrebiter_key":"topup-card-1"}}]}"""
            : """{"id":"pi_8","object":"payment_intent","status":"succeeded","amount_received":5125,"metadata":{"tyrebiter_key":"topup-card-1"}}""")));
        var found = await StripeWith(there).FindPaymentAsync("cus_1", "topup-card-1", DateTimeOffset.UtcNow);
        Assert.Equal("pi_8|succeeded|5125", $"{found!.IntentId}|{found.Status}|{found.Json["amount_received"]}");
        Assert.Null(await StripeWith(there).FindPaymentAsync("cus_1", "topup-card-2", DateTimeOffset.UtcNow));
    }

    // ===== card payments nobody knows the end of =====

    private async Task<long> CardAsync(Guid user, string method, string code)
    {
        await api.Database.RunAsync("select saved_card_customer($1, $2)", user, $"cus_member_{user:N}");
        return (long)(await api.Database.RunAsync("""
            insert into saved_cards (user_id, method, fingerprint, brand, last4, exp_month, exp_year, funding, country) values ($1, $2, $3, 'visa', '4242', 12, extract(year from now())::int + 3, 'credit', 'AU') returning id
            """, user, method, code))!;
    }

    private async Task<string> WaitAsync(long topup) => await Row("select key from payment_waits where kind = 'topup' and item = $1", topup) ?? "";

    [Fact]
    public async Task ACardPaymentWhoseAnswerNeverCameIsFoundOutAbout()
    {
        var stripe = new FakeStripe();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:PublishableKey", "pk_test_breaks").ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var finder = host.Services.GetRequiredService<PaymentFinder>();
        var (bea, email) = await PersonAsync("breaks.bea");
        using var me = Client(host, bea, email);
        var card = await CardAsync(bea, $"pm_{bea:N}", $"fp{bea:N}");
        async Task<(HttpResponseMessage Res, JsonObject Said)> TopUpAsync()
        {
            var r = await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 50, method = "card", card });
            return (r, await Json(r));
        }

        // Stripe took it and never answered: they're told we're finding out, and not to pay again
        stripe.NextCardPayment = new("unknown", null, null, null, null);
        var (res, said) = await TopUpAsync();
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(OutsideWords.Said("checking"), (string?)said["said"]);
        var topup = (long)said["topup"]!["id"]!;
        Assert.Equal("pending", await Row("select status from balance_topups where id = $1", topup));
        // pressed again: nothing's charged while we find out
        var charged = stripe.CardCharges.Count;
        (res, said) = await TopUpAsync();
        Assert.Equal(OutsideWords.Said("stillChecking"), (string?)said["said"] ?? (string?)said["error"]);
        Assert.Equal(charged, stripe.CardCharges.Count);

        // Stripe has it: it's on their balance, once, and they're told as they always are
        var key = await WaitAsync(topup);
        Assert.Equal($"topup-card-{topup}", key);
        JsonObject Intent(string id, long cents) => new()
        {
            ["id"] = id, ["object"] = "payment_intent", ["status"] = "succeeded", ["amount_received"] = cents,
            ["metadata"] = new JsonObject([.. stripe.CardCharges[^1].Metadata.Select((m) => KeyValuePair.Create(m.Key, (JsonNode?)m.Value))]),
        };
        stripe.Found[key] = new($"pi_found_{topup}", "succeeded", Intent($"pi_found_{topup}", 5125));
        await api.Database.RunAsync("update payment_waits set next_at = now() where key = $1", key);
        Assert.Equal(1, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal("50.00", await Row("select balance_of($1)::numeric(12,2)::text", bea));
        Assert.Equal("paid", await Row("select status from payment_waits where key = $1", key));
        Assert.Equal(0, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal("50.00", await Row("select balance_of($1)::numeric(12,2)::text", bea));

        // Stripe never had it: not while it could still be on its way, then they're told their card wasn't charged
        (_, said) = await TopUpAsync();
        var second = (long)said["topup"]!["id"]!;
        key = await WaitAsync(second);
        await api.Database.RunAsync("update payment_waits set next_at = now() where key = $1", key);
        Assert.Equal(0, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal("waiting", await Row("select status from payment_waits where key = $1", key));
        Assert.Equal("1", await Row("select value ->> 'open' from health_marks where key = 'payment_waits'"));
        await api.Database.RunAsync("update payment_waits set next_at = now(), started_at = now() - interval '4 minutes' where key = $1", key);
        Assert.Equal(1, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal("not_taken", await Row("select status from payment_waits where key = $1", key));
        Assert.Contains("wasn't charged", await Row("select body from notifications where user_id = $1 order by created_at desc limit 1", bea), StringComparison.Ordinal);

        // it's waiting for the bank to check it's them, with nobody there: given up on, so it never goes through later
        (_, said) = await TopUpAsync();
        key = await WaitAsync((long)said["topup"]!["id"]!);
        stripe.Found[key] = new("pi_check", "requires_action", new JsonObject { ["id"] = "pi_check" });
        await api.Database.RunAsync("update payment_waits set next_at = now() where key = $1", key);
        Assert.Equal(1, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal(["pi_check"], stripe.GivenUp);
        // and while Stripe still isn't answering, each is left for later
        (_, said) = await TopUpAsync();
        key = await WaitAsync((long)said["topup"]!["id"]!);
        await api.Database.RunAsync("update payment_waits set next_at = now(), started_at = now() - interval '1 hour' where key = $1", key);
        stripe.Gone = true;
        Assert.Equal(0, await finder.RunAsync(DateTimeOffset.UtcNow));
        Assert.Equal("waiting", await Row("select status from payment_waits where key = $1", key));
        await api.Database.RunAsync("delete from payment_waits where user_id = $1", bea);
    }

    [Fact]
    public async Task WhileStripeIsntAnsweringNobodyIsToldTheyDidSomethingWrong()
    {
        var stripe = new FakeStripe { Gone = true };
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:PublishableKey", "pk_test_breaks").ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var (bea, email) = await PersonAsync("breaks.cards");
        using var me = Client(host, bea, email);
        var card = await CardAsync(bea, $"pm_{bea:N}", $"fp{bea:N}");
        // a saved card, and Stripe's own page: said plainly, their card wasn't charged, and PayID still works
        foreach (var body in new object[] { new { op = "topup", amount = 50, method = "card", card }, new { op = "topup", amount = 50, method = "card" }, new { op = "topup", amount = 50, method = "card", sheet = true } })
        {
            var r = await me.PostAsJsonAsync("/api/balance", body);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            var said = await Json(r);
            Assert.Equal("cards_down", (string?)said["code"]);
            Assert.Equal(OutsideWords.Said("notCharged"), (string?)said["error"]);
        }
        // (a card we know wasn't charged leaves no top-up waiting)
        Assert.Equal("cancelled", await Row("select status from balance_topups where user_id = $1 order by id limit 1", bea));
        Assert.Equal(HttpStatusCode.OK, (await me.PostAsJsonAsync("/api/balance", new { op = "topup", amount = 50, method = "bank" })).StatusCode);
        // back from Stripe's page while it isn't answering us: it's safe, and asked again
        var back = await me.PostAsJsonAsync("/api/balance", new { op = "confirm-intent", intentId = "pi_back" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, back.StatusCode);
        Assert.Equal("3", back.Headers.GetValues("Retry-After").Single());
        var waiting = await Json(back);
        Assert.Equal($"stripe_waiting|{OutsideWords.Said("waiting")}", $"{waiting["code"]}|{waiting["error"]}");
        // and what isn't working is on hand for the pages before anyone tries it
        host.Services.GetRequiredService<Outside>().Shared = [new JsonObject { ["company"] = "stripe" }, new JsonObject { ["company"] = "github" }];
        var trouble = (await Json(await me.GetAsync(At("/api/me"))))["config"]!["trouble"]!.AsArray();
        Assert.Equal($"stripe|{OutsideWords.Line("stripe")}", string.Join(",", trouble.Select((t) => $"{t!["key"]}|{t["line"]}")));
    }

    // ===== a press, done once =====

    [Fact]
    public async Task APressSentAgainIsDoneOnce()
    {
        var (bea, email) = await PersonAsync("breaks.press");
        using var me = Client(api, bea, email);
        async Task<string?> Topups() => await Row("select count(*)::text from balance_topups where user_id = $1", bea);
        var body = new { op = "topup", amount = 50, method = "bank" };

        // its answer never came, so it's sent again: the same answer, and one top-up
        var key = $"press-{Guid.NewGuid():N}";
        var first = await PressAsync(me, "/api/balance", body, key);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.False(first.Headers.Contains(Once.Replayed));
        var again = await PressAsync(me, "/api/balance", body, key);
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.Equal("true", again.Headers.GetValues(Once.Replayed).Single());
        Assert.Equal(await first.Content.ReadAsStringAsync(), await again.Content.ReadAsStringAsync());
        Assert.Equal("1", await Topups());
        // pressed twice on purpose, each has its own name: two
        await PressAsync(me, "/api/balance", body, $"press-{Guid.NewGuid():N}");
        await PressAsync(me, "/api/balance", body, null);
        Assert.Equal("3", await Topups());
        // a refusal's an answer too
        key = $"press-{Guid.NewGuid():N}";
        var no = await PressAsync(me, "/api/balance", new { op = "topup", amount = 1, method = "bank" }, key);
        Assert.Equal(HttpStatusCode.BadRequest, no.StatusCode);
        var still = await PressAsync(me, "/api/balance", new { op = "topup", amount = 1, method = "bank" }, key);
        Assert.Equal("true", still.Headers.GetValues(Once.Replayed).Single());
        // one name is one request
        var other = await PressAsync(me, "/api/balance", new { op = "topup", amount = 20, method = "bank" }, key);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, other.StatusCode);
        Assert.Equal("other_request", (string?)(await Json(other))["code"]);
        Assert.Equal("bad_key", (string?)(await Json(await PressAsync(me, "/api/balance", body, "short")))["code"]);
        // someone else's press by the same name is their own
        var (cam, camEmail) = await PersonAsync("breaks.cam");
        using var them = Client(api, cam, camEmail);
        Assert.False((await PressAsync(them, "/api/balance", new { op = "topup", amount = 1, method = "bank" }, key)).Headers.Contains(Once.Replayed));

        // the same one twice at the same moment: one waits for the other's answer
        key = $"press-{Guid.NewGuid():N}";
        var both = await Task.WhenAll(Enumerable.Range(0, 4).Select((_) => PressAsync(me, "/api/balance", body, key)));
        Assert.All(both, (r) => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        Assert.Single((await Task.WhenAll(both.Select((r) => r.Content.ReadAsStringAsync()))).Distinct());
        Assert.Equal("4", await Topups());

        // this server stopped after doing it and before keeping its answer: a minute on it's asked again, and still made once
        await api.Database.RunAsync("update balance_topups set status = 'cancelled' where user_id = $1", bea);
        key = $"press-{Guid.NewGuid():N}";
        await PressAsync(me, "/api/balance", body, key);
        await api.Database.RunAsync("update once_answers set status = null, body = null, started_at = now() - interval '2 minutes' where key = $1", key);
        var late = await PressAsync(me, "/api/balance", body, key);
        Assert.Equal("5", await Topups());
        Assert.Equal(AppConfig.Once("done"), (string?)(await Json(late))["error"]);
    }

    [Fact]
    public async Task ASecretShownOnceIsNeverKeptWithTheAnswer()
    {
        var (bea, email) = await PersonAsync("breaks.secret");
        await api.Database.RunAsync("update profiles set membership = 'business', business_since = now(), company_name = 'Breaks Parts' where id = $1", bea);
        using var me = Client(api, bea, email);
        var app = new { name = "Bea Lister", purpose = "Lists our own car parts on Tyrebiter from our stock system, and keeps them in step.",
            website = "https://beasoft.example", contact = "api@beasoft.example", access = "write", callbacks = new[] { "https://beasoft.example/back" } };
        var body = new { op = "register", app, agree = true, version = PublicApi.TermsVersion };
        var key = $"press-{Guid.NewGuid():N}";
        var first = await PressAsync(me, "/api/account/api", body, key);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var secret = (string)(await Json(first))["made"]!["secret"]!;
        Assert.StartsWith("tbs_", secret, StringComparison.Ordinal);
        // sent again: told it's been done, one application, and the secret's nowhere in our records
        var again = await PressAsync(me, "/api/account/api", body, key);
        Assert.Equal("409|done", $"{(int)again.StatusCode}|{(await Json(again))["code"]}");
        Assert.Equal("1", await Row("select count(*)::text from api_apps where owner_id = $1", bea));
        Assert.Equal("200|", await Row("select concat(status, '|', body) from once_answers where key = $1", key));
    }

    /// <summary>Privacy says these aren't kept: where somebody's device is, a title as it's typed, and a description being written for them.</summary>
    [Fact]
    public async Task WhatWeSayWeDontKeepIsntKeptWithAPressEither()
    {
        var (bea, email) = await PersonAsync("breaks.kept");
        using var me = Client(api, bea, email);
        foreach (var (path, body) in new (string, object)[]
        {
            ("/api/places/nearest", new { lat = -27.56, lng = 151.95 }),
            ("/api/listings/category", new { title = "2017 Ford Ranger XLT" }),
            ("/api/listings/describe", new { form = new { category = "cars" }, tags = Array.Empty<string>(), notes = "One owner." }),
        })
        {
            var key = $"press-{Guid.NewGuid():N}";
            using var first = await PressAsync(me, path, body, key);
            using var again = await PressAsync(me, path, body, key);
            Assert.False(again.Headers.Contains(Once.Replayed), path);
            Assert.Equal("0", await Row("select count(*)::text from once_answers where key = $1", key));
        }
    }

    /// <summary>
    /// Something pressed that the database had been sent, and never said it had done: never "try again" where that could do it
    /// twice, and that it's safe where it can't. One that never got as far is told we're busy.
    /// </summary>
    [Fact]
    public async Task APressThatMayHaveBeenDoneSaysSo()
    {
        static async Task<(int Status, JsonObject Said)> Told(string method, string? key, bool maybe)
        {
            var ctx = new DefaultHttpContext { RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider() };
            ctx.Request.Method = method;
            if (key is not null) ctx.Request.Headers[Once.Header] = key;
            using var body = new MemoryStream();
            ctx.Response.Body = body;
            await Busy.AnswerAsync(ctx, new DbBusyException(Trouble.Slow, new TimeoutException()) { MayBeDone = maybe });
            return (ctx.Response.StatusCode, JsonNode.Parse(System.Text.Encoding.UTF8.GetString(body.ToArray()))!.AsObject());
        }
        var named = await Told("POST", "press-0123456789abcdef", true);
        Assert.Equal((503, AppConfig.Once("unsure"), true), (named.Status, (string)named.Said["error"]!, (bool)named.Said["unsure"]!));
        var nameless = await Told("POST", null, true);
        Assert.Equal((503, AppConfig.Once("unknown"), true), (nameless.Status, (string)nameless.Said["error"]!, (bool)nameless.Said["unsure"]!));
        foreach (var (method, maybe) in new[] { ("POST", false), ("GET", true) })
        {
            var busy = await Told(method, "press-0123456789abcdef", maybe);
            Assert.Equal((503, AppConfig.Busy, "busy"), (busy.Status, (string)busy.Said["error"]!, (string)busy.Said["code"]!));
            Assert.Null(busy.Said["unsure"]);
        }
    }

    [Fact]
    public async Task ALivePriceIsNeverServedOld()
    {
        var (sal, _) = await PersonAsync("breaks.live");
        var lot = await AuctionAsync(sal, "now() + interval '1 day'");
        try
        {
            using var anyone = api.CreateClient();
            // what's for sale can be a day old while we can't be reached (the page says from when); what it's going for now can't
            Assert.Contains("stale-if-error=86400", string.Join(',', (await anyone.GetAsync(At($"/api/lots/{lot}"))).Headers.GetValues("Surrogate-Control")), StringComparison.Ordinal);
            var live = await anyone.GetAsync(At($"/api/lots/{lot}/live"));
            Assert.Equal(HttpStatusCode.OK, live.StatusCode);
            Assert.DoesNotContain("stale-if-error", string.Join(',', live.Headers.GetValues("Surrogate-Control")), StringComparison.Ordinal);
        }
        finally
        {
            await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", lot);
        }
    }

    [Fact]
    public async Task ABidSentAgainIsOneBid()
    {
        var (bea, email) = await PersonAsync("breaks.bid");
        var (sal, _) = await PersonAsync("breaks.sal");
        var lot = await AuctionAsync(sal, "now() + interval '3 days'");
        using var me = Client(api, bea, email);
        var bid = new { lotId = lot, max = 5000, auto = false, terms = true };
        var key = $"bid-{Guid.NewGuid():N}";
        var first = await PressAsync(me, "/api/bid", bid, key);
        Assert.True(first.IsSuccessStatusCode, await first.Content.ReadAsStringAsync());
        var again = await PressAsync(me, "/api/bid", bid, key);
        Assert.True(again.IsSuccessStatusCode, await again.Content.ReadAsStringAsync());
        Assert.Equal((string?)(await Json(first))["result"], (string?)(await Json(again))["result"]);
        Assert.Equal("1", await Row("select count(*)::text from bids where lot_id = $1", lot));
        await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", lot);
    }

    // ===== a database that's stuck =====

    [Fact]
    public async Task ADatabaseThatsStuckIsKnownAtOnceAndWhatWeHaveIsStillShown()
    {
        await using var cable = new Cable();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("ConnectionStrings:Database", cable.ConnectionString).UseSetting("Pulse:EveryMs", "100").UseSetting("Pulse:LookMs", "250")
            .UseSetting("Live:EveryMs", "100"));
        using var anyone = host.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await anyone.GetAsync(At("/api/home"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anyone.GetAsync(At("/api/stores"))).StatusCode);
        var (who, email) = await PersonAsync("stuck");
        using var me = Client(host, who, email);
        cable.Stick();
        // somebody waiting on it when it stops is told within a second or two, not twenty
        var from = Environment.TickCount64;
        var waited = await anyone.GetAsync(At("/api/lots/search?q=corolla&view=closed"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, waited.StatusCode);
        Assert.InRange(Environment.TickCount64 - from, 0, 3_000);
        // then everyone's told straight away, and what we have a copy of is still shown
        from = Environment.TickCount64;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await anyone.GetAsync(At("/api/lots/search?q=hilux&view=closed"))).StatusCode);
        Assert.InRange(Environment.TickCount64 - from, 0, 700);
        // a press isn't sent at all once we know, so there's no doubt about it: it wasn't done
        var press = await PressAsync(me, "/api/bid", new { lotId = 1, max = 100 }, Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.ServiceUnavailable, press.StatusCode);
        var said = await Json(press);
        Assert.Equal(AppConfig.Busy, (string?)said["error"]);
        Assert.Null(said["unsure"]);
        host.Services.GetRequiredService<PublicCache>().Forget("nothing-by-this-name");
        Assert.Equal(HttpStatusCode.OK, (await anyone.GetAsync(At("/api/stores"))).StatusCode);
        // and it's back within a look of being mended
        cable.Mend();
        HttpStatusCode now = default;
        for (var i = 0; i < 60 && now != HttpStatusCode.OK; i++)
        {
            await Task.Delay(100);
            now = (await anyone.GetAsync(At("/api/lots/search?q=corolla&view=closed"))).StatusCode;
        }
        Assert.Equal(HttpStatusCode.OK, now);
    }

    [Fact]
    public async Task AnOldCopyIsShownWhenANewOneIsSlow()
    {
        var cache = new PublicCache(new MemoryCache(new MemoryCacheOptions { SizeLimit = 1_000 }));
        Assert.Equal("one", await cache.GetAsync("k", TimeSpan.FromMilliseconds(20), () => Task.FromResult<string?>("one")));
        await Task.Delay(60);
        // out of date, and the new one's taking its time: nobody waits long, and it's kept for whoever's next
        var slow = new TaskCompletionSource<string?>();
        var from = Environment.TickCount64;
        Assert.Equal("one", await cache.GetAsync("k", TimeSpan.FromMinutes(1), () => slow.Task));
        Assert.InRange(Environment.TickCount64 - from, 500, 2_500);
        // whoever asks after that doesn't wait at all
        from = Environment.TickCount64;
        Assert.Equal("one", await cache.GetAsync("k", TimeSpan.FromMinutes(1), () => slow.Task));
        Assert.InRange(Environment.TickCount64 - from, 0, 300);
        slow.SetResult("two");
        await Task.Delay(50);
        Assert.Equal("two", await cache.GetAsync("k", TimeSpan.FromMinutes(1), () => Task.FromResult<string?>("three")));
        // and one that fails after all leaves the old one there
        await cache.GetAsync("f", TimeSpan.FromMilliseconds(20), () => Task.FromResult<string?>("old"));
        await Task.Delay(60);
        var fails = new TaskCompletionSource<string?>();
        Assert.Equal("old", await cache.GetAsync("f", TimeSpan.FromMinutes(1), () => fails.Task));
        fails.SetException(new InvalidOperationException("no"));
        await Task.Delay(50);
        Assert.Equal("new", await cache.GetAsync("f", TimeSpan.FromMinutes(1), () => Task.FromResult<string?>("new")));
    }

    // ===== who isn't answering, known everywhere =====

    [Fact]
    public async Task OneThatIsntAnsweringIsKnownToEveryServerAndOnTheStatusPageUntilItsBack()
    {
        var says = HttpStatusCode.ServiceUnavailable;
        WebApplicationFactory<Program> Server() => api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) =>
            s.AddHttpClient("probe").ConfigurePrimaryHttpMessageHandler(() => new FakeCompany((_, _, _) => Task.FromResult(new HttpResponseMessage(says))))));
        using var one = Server();
        using var two = Server();
        var (first, second) = (one.Services.GetRequiredService<Outside>(), two.Services.GetRequiredService<Outside>());
        const string Post = "select status from status_posts where id = (select post_id from outside_spells where company = 'stripe')";
        await api.Database.RunAsync("delete from outside_spells");
        try
        {
            // one server finds out, and tells the rest
            using (var ask = new HttpMessageInvoker(new OutsideHandler(first) { InnerHandler = new FakeCompany((_, _, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadGateway))) }))
            {
                for (var i = 0; i < 5; i++)
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, "https://api.stripe.com/v1/balance");
                    (await ask.SendAsync(req, CancellationToken.None)).Dispose();
                }
            }
            Assert.True(first.Down("stripe"));
            await one.Services.GetRequiredService<OutsideWatch>().ShareAsync();
            Assert.False(second.Down("stripe"));
            await two.Services.GetRequiredService<OutsideWatch>().ShareAsync(hear: true);
            Assert.True(second.Down("stripe"));
            Assert.Equal("stripe", (string?)second.Trouble().Single()!["key"]);

            // it's asked each minute; five minutes of nothing, and the status page says so by itself, once
            var clock = two.Services.GetRequiredService<Clock>();
            await clock.ProcessAsync();
            Assert.Null(await Row(Post));
            await api.Database.RunAsync("update outside_spells set from_at = now() - interval '6 minutes' where company = 'stripe'");
            Assert.Equal(1, (long?)(await clock.ProcessAsync())["companiesTold"]);
            Assert.Equal("identified", await Row(Post));
            Assert.Equal(0, (long?)(await clock.ProcessAsync())["companiesTold"]);

            // its front door answers while what's asked of it still fails, as a company in trouble often does: that isn't back
            says = HttpStatusCode.NotFound;
            Assert.Equal("0", (await clock.ProcessAsync())["companiesBack"]!.ToString());
            Assert.True(second.Down("stripe"));

            // back, once nobody's been let down by it for a while: every server asks it again, and once it's stayed back the
            // status page says that too
            await api.Database.RunAsync("update outside_spells set seen_at = now() - interval '2 minutes' where company = 'stripe'");
            var ran = await clock.ProcessAsync();
            Assert.Equal("1", ran["companiesBack"]!.ToString());
            Assert.False(second.Down("stripe"));
            Assert.True(first.Down("stripe"));
            await one.Services.GetRequiredService<OutsideWatch>().ShareAsync(hear: true);
            Assert.False(first.Down("stripe"));
            Assert.Equal("identified", await Row(Post));
            await api.Database.RunAsync("update outside_spells set to_at = now() - interval '6 minutes' where company = 'stripe'");
            await clock.ProcessAsync();
            Assert.Equal("resolved", await Row(Post));
        }
        finally
        {
            await api.Database.RunAsync("with p as (delete from outside_spells returning post_id) delete from status_posts where id in (select post_id from p)");
            await api.Database.RunAsync("delete from health_marks where key = 'outside'");
        }
    }

    // ===== more time to bid =====

    private async Task<long> AuctionAsync(Guid seller, string ends)
    {
        var lot = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("alter table lots disable trigger user");
        try
        {
            await api.Database.RunAsync($"""
                insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, starts_at, ends_at, published_at, registration, method, seller_id, fees, collect_from)
                values ($1, 'live', '2016 Mazda 3 Neo', 'cars', 'hatch', 2016, 'Mazda', '3', 'QLD', 'Rocklea', '4106', 5000, now() - interval '3 days', {ends}, now() - interval '3 days', 'unregistered', 'auction', $2, platform_fees(), 'seller')
                """, lot, seller);
        }
        finally
        {
            await api.Database.RunAsync("alter table lots enable trigger user");
            await api.Database.RunAsync("alter table lots enable always trigger zz_lots_live");
        }
        // (among what's for sale, as going live would have put it)
        await api.Database.RunAsync("update lots set title = title where id = $1", lot);
        return lot;
    }

    [Fact]
    public async Task AuctionsDueWhileNobodyCouldBidGetMoreTime()
    {
        var clock = api.Services.GetRequiredService<Clock>();
        Task<object?> Minutes(int from, int to, bool could) => api.Database.RunAsync("""
            insert into site_minutes (minute, looks, missed, asked) select date_trunc('minute', now()) + make_interval(mins => g), case when $3 then 60 else 0 end, case when $3 then 0 else 40 end, 5
            from generate_series($1, $2) g on conflict (minute) do update set looks = excluded.looks, missed = excluded.missed
            """, from, to, could);
        Task<string?> StatusOf(long lot) => Row("select status from lots where id = $1", lot);
        await api.Database.RunAsync("delete from site_minutes");
        await api.Database.RunAsync("delete from health_marks where key = 'site_minutes'");
        // (another test's post about a problem would be taken for our team's own about this one)
        await api.Database.RunAsync("with p as (select id from status_posts where kind = 'incident' and resolved_at is null) update closing_extensions set post_id = null where post_id in (select id from p)");
        await api.Database.RunAsync("delete from status_posts where kind = 'incident' and resolved_at is null");
        var (sal, _) = await PersonAsync("breaks.time");
        var (ada, adaEmail) = await PersonAsync("breaks.staff", admin: true);
        using var staff = Client(api, ada, adaEmail, "aal2");
        try
        {
            // the last minute nobody could bid: nothing closes on it, and once they can again it closes as it would have
            await Minutes(-40, -2, true);
            await Minutes(-1, 3, false);
            var lot = await AuctionAsync(sal, "now() - interval '20 seconds'");
            var ran = await clock.ProcessAsync();
            Assert.True((bool?)ran["held"]);
            Assert.Equal("live", await StatusOf(lot));
            await Minutes(-1, 3, true);
            ran = await clock.ProcessAsync();
            Assert.Null(ran["held"]);
            Assert.Equal("passed", await StatusOf(lot));

            // nine minutes of it: everything due then, or in the half an hour after, closes later by the same time
            await api.Database.RunAsync("delete from health_marks where key = 'site_minutes'");
            await Minutes(-14, -12, true);
            await Minutes(-11, -3, false);
            await Minutes(-2, 5, true);
            var due = await AuctionAsync(sal, "date_trunc('minute', now()) - interval '6 minutes'");
            var soon = await AuctionAsync(sal, "date_trunc('minute', now()) + interval '10 minutes'");
            var later = await AuctionAsync(sal, "date_trunc('minute', now()) + interval '3 hours'");
            ran = await clock.ProcessAsync();
            Assert.True((long?)ran["movedLater"] >= 2, ran.ToJsonString());
            Assert.Equal("live|live|live", $"{await StatusOf(due)}|{await StatusOf(soon)}|{await StatusOf(later)}");
            Assert.Equal("t|16", await Row("select concat_ws('|', a.ends_at > now() + interval '55 minutes', extract(epoch from b.ends_at - a.ends_at)::int / 60) from lots a, lots b where a.id = $1 and b.id = $2", due, soon));
            Assert.Equal("t", await Row("select (ends_at < now() + interval '3 hours 1 minute')::text::char(1) from lots where id = $1", later));
            Assert.Equal("Your auction closes later: 2016 Mazda 3 Neo", await Row("select title from outbox where user_id = $1 and channel = 'email' order by id desc limit 1", sal));
            Assert.StartsWith("We've moved the close of your auction later, because Tyrebiter wasn't working properly", await Row("select body from outbox where user_id = $1 and channel = 'email' order by id desc limit 1", sal), StringComparison.Ordinal);
            Assert.Equal("resolved", await Row("select p.status from outages o join status_posts p on p.id = o.post_id order by o.id desc limit 1"));

            // our team sees it, and can turn it off: then an auction closes whatever the record says
            var page = await Json(await staff.GetAsync(At("/api/admin/site-status")));
            Assert.True((bool)page["outages"]!["on"]!);
            Assert.Equal(9, (int)page["outages"]!["recent"]![0]!["minutes"]!);
            async Task<(HttpStatusCode Status, JsonObject Said)> Switch(object body)
            {
                var r = await staff.PostAsJsonAsync("/api/admin/outages", body);
                return (r.StatusCode, await Json(r));
            }
            Assert.Equal(AdminActions.Word("outagesHow"), (string?)(await Switch(new { on = "no" })).Said["error"]);
            Assert.Equal(AdminActions.Word("outagesOff"), (string?)(await Switch(new { on = false })).Said["note"]);
            Assert.False((bool)(await Json(await staff.GetAsync(At("/api/admin/site-status"))))["outages"]!["on"]!);
            await Minutes(-1, 3, false);
            lot = await AuctionAsync(sal, "now() - interval '20 seconds'");
            Assert.Null((await clock.ProcessAsync())["held"]);
            Assert.Equal("passed", await StatusOf(lot));
            Assert.Equal(AdminActions.Word("outagesOn"), (string?)(await Switch(new { on = true })).Said["note"]);
            await api.Database.RunAsync("update lots set status = 'cancelled' where id = any($1)", new[] { due, soon, later });
        }
        finally
        {
            await api.Database.RunAsync("update settings set value = '{\"on\": true}' where key = 'outages'");
            await api.Database.RunAsync("delete from site_minutes");
            await api.Database.RunAsync("delete from health_marks where key = 'site_minutes'");
            await api.Database.RunAsync("with o as (delete from outages returning post_id) update closing_extensions set post_id = null where post_id in (select post_id from o)");
            await api.Database.RunAsync("delete from status_posts where kind = 'incident' and title = 'Tyrebiter wasn''t working'");
        }
    }

    [Fact]
    public async Task EachServerWritesDownWhetherPeopleCouldBid()
    {
        await api.Database.RunAsync("delete from site_minutes");
        using var minutes = ActivatorUtilities.CreateInstance<SiteMinutes>(api.Services);
        minutes.Look(true);
        minutes.Look(true);
        minutes.Look(false);
        minutes.Request(200, bid: true);
        minutes.Request(400, bid: true);
        minutes.Request(503, bid: true);
        minutes.Request(200, bid: false);
        minutes.Request(500, bid: false);
        await minutes.SaveAsync();
        // (a refusal's an answer: what counts is whether anybody got one)
        const string Counted = "select concat_ws('|', sum(looks), sum(missed), sum(bids), sum(bids_failed), sum(asked)) from site_minutes";
        Assert.Equal("2|1|2|1|3", await Row(Counted));
        // nothing new, nothing written; another server's go with them
        await minutes.SaveAsync();
        minutes.Look(true);
        await minutes.SaveAsync();
        Assert.Equal("3|1|2|1|3", await Row(Counted));
        await api.Database.RunAsync("delete from site_minutes");
    }
}
