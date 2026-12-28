using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A supplier of history reports that answers what the test has said for a plate or VIN (a clean one, unless it's said), and
/// keeps what it was asked.</summary>
internal sealed class FakeReports : IVehicleReports
{
    public ConcurrentQueue<HistoryAsk> Asked { get; } = new();

    public ConcurrentDictionary<string, Func<HistoryAsk, HistoryAnswer>> Says { get; } = new(StringComparer.Ordinal);

    public bool Ready { get; set; } = true;

    public string Name => "Sample histories";

    public static readonly byte[] Certificate = "%PDF-1.4 a PPSR certificate"u8.ToArray();

    public static HistoryAnswer Clean(HistoryAsk a) => new(new VehicleHistory(
        new(2015, "Mazda", "CX-5 Akera", "Wagon", "Blue", null, a.Vin ?? "JM0KE1072A0123456", a.Plate, a.State, "2015-03"), new(false), [], new(false, [], "1234 5678 9012 3456"),
        new("registered", a.State ?? "QLD", new DateOnly(2027, 3, 14)), [new(45_200, new(2019, 4, 2), "Registration"), new(88_000, new(2026, 5, 9))]), Certificate, Reference: "H-1");

    public Task<HistoryAnswer> AskAsync(HistoryAsk ask, CancellationToken cancel = default)
    {
        Asked.Enqueue(ask);
        return Task.FromResult(Says.TryGetValue(ask.Plate ?? ask.Vin ?? "", out var says) ? says(ask) : Clean(ask));
    }
}

/// <summary>
/// Before you buy (migrations 159 and 160), through the API: a vehicle history report bought for a listing, or by number plate or
/// VIN, and read by its buyer alone, in words, as a PDF and with its PPSR certificate; paid from the balance, on a
/// business's account or by card, recorded once however it's heard of, a second payment given straight back; what can't be
/// read given back; companies to book an inspection or a mechanic with, opened with what the listing shows; workshops near
/// a place; and our team's page, which says what each costs us and turns them on and off.
/// </summary>
[Collection("api")]
public sealed class BeforeYouBuyApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_before_you_buy_test";
    private const string Costs = """{"records": 2, "owing": 1.5, "report": 12.5}""";
    private static readonly System.Text.Json.JsonSerializerOptions Kept = new() { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.SnakeCaseLower };
    private static readonly System.Text.Json.JsonSerializerOptions Plain = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bo', last_name = 'Buyer', mobile = $2, mobile_verified = true, authenticated_at = now(),
              role = case when $3 then 'admin' else role end, terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0479{Interlocked.Increment(ref mobiles) + 160000:D6}", roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private async Task TopUpAsync(Guid user, decimal amount) =>
        await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', $2, 'For the test')", user, amount);

    private Task<string?> BalanceAsync(Guid user) => Row("select balance_of($1)::numeric(10,2)::text", user);

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    /// <summary>The API with these connected; what's paid for and not waited for is left for the clock.</summary>
    private WebApplicationFactory<Program> With(FakeReports reports, FakeStripe? stripe = null) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Checks:Kick", "false").UseSetting("Stripe:WebhookSecret", WebhookSecret);
        b.ConfigureTestServices((s) =>
        {
            s.AddSingleton<IVehicleReports>(reports);
            s.AddSingleton<IVehicleChecks>(new FakeChecks());
            if (stripe is not null) s.AddSingleton<IPayments>(stripe);
        });
    });

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (string?)(await Json(r))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(At(path), body);

    private static async Task<JsonNode> Get(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(At(path)))!;

    private static async Task RunAsync(WebApplicationFactory<Program> host)
    {
        await host.Services.GetRequiredService<VehicleReports>().RunAsync(TimeSpan.FromSeconds(20));
        await host.Services.GetRequiredService<BackgroundChecks>().RunAsync(new DateTimeOffset(2026, 12, 28, 1, 1, 0, TimeSpan.Zero), TimeSpan.FromSeconds(20));
    }

    private async Task OnAsync(WebApplicationFactory<Program> host)
    {
        await api.Database.RunAsync("update settings set value = $1::jsonb where key = 'vehicle_costs'", Costs);
        await RunAsync(host);
    }

    private async Task OffAsync()
    {
        await api.Database.RunAsync("delete from health_marks where key in ('background', 'vehicle_reports')");
        await api.Database.RunAsync("update settings set value = '{}' where key = 'vehicle_costs'");
        await api.Database.RunAsync("delete from settings where key in ('background', 'vehicle_reports')");
        await api.Database.RunAsync("delete from background_checks where status = 'waiting'");
        await api.Database.RunAsync("delete from vehicle_reports where status = 'waiting'");
    }

    /// <summary>A live car at an asking price, by its number plate.</summary>
    private async Task<long> ListedAsync(Guid seller, string title, string? plate, string category = "cars", string state = "QLD") => (long)(await api.Database.RunAsync("""
        insert into lots (status, title, category, kind, make, model, year, registration, rego_plate, rego_state, state, suburb, postcode, method, start_price, asking_price,
          starts_at, ends_at, published_at, seller_id, pickup, shipping, odometer, fees)
        values ('live', $1, $4, case $4 when 'cars' then 'suv' end, 'Mazda', 'CX-5', 2015, case when $3::text is null then 'unregistered' else 'registered' end, $3, case when $3::text is not null then $5 end,
          $5, 'Toowoomba', '4350', 'classified', 15000, 15000, now() - interval '1 day', now() + interval '60 days', now() - interval '1 day', $2, 'must', '[]', 88000, '{"pay_mode":"direct"}')
        returning id
        """, title, seller, plate, category, state))!;

    private static string Signature(string body)
    {
        var t = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return $"t={t},v1={Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes($"{t}.{body}")))}";
    }

    private static JsonObject Paid(string intent, long cents, IReadOnlyDictionary<string, string> meta) => new()
    {
        ["id"] = intent, ["object"] = "payment_intent", ["amount_received"] = cents, ["metadata"] = new JsonObject([.. meta.Select((m) => KeyValuePair.Create(m.Key, (JsonNode?)m.Value))]),
    };

    private static async Task<HttpStatusCode> WebhookAsync(WebApplicationFactory<Program> host, string type, JsonObject obj)
    {
        var body = new JsonObject { ["id"] = $"evt_{Guid.NewGuid():N}", ["type"] = type, ["data"] = new JsonObject { ["object"] = obj } }.ToJsonString();
        using var req = new HttpRequestMessage(HttpMethod.Post, At("/api/stripe/webhook")) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Add("Stripe-Signature", Signature(body));
        return (await host.CreateClient().SendAsync(req)).StatusCode;
    }

    [Fact]
    public async Task AHistoryReportIsBoughtAndReadByItsBuyerAlone()
    {
        await OffAsync();
        var reports = new FakeReports();
        using var host = With(reports);
        try
        {
            using var anon = host.CreateClient();
            var seller = await MemberAsync("report.seller");
            var buyer = await MemberAsync("report.buyer");
            using var mine = Client(host, buyer);
            using var theirs = Client(host, await MemberAsync("report.other"));
            var lot = await ListedAsync(seller.Id, "2015 Mazda CX-5 Akera", "RPT 101");
            var bare = await ListedAsync(seller.Id, "2015 Mazda CX-5, nothing to go by", null);

            // nothing's for sale until there's a supplier, what one costs us, and a price that covers it
            Assert.Null((await Get(anon, "/api/app/config"))["vehicle"]!["report"]);
            Assert.Null((await Get(anon, $"/api/lots/{lot}"))["report"]);
            object For(object listing, string method = "balance") => new { kind = "report", lotId = listing, method };
            Assert.Equal("History reports aren't available right now. Try again later.", await ErrorOf(await Post(mine, "/api/services", For(lot))));
            Assert.DoesNotContain("vehicle history report", (await Get(anon, "/api/legal/help")).ToJsonString(), StringComparison.OrdinalIgnoreCase);

            await OnAsync(host);
            using var now = With(reports);
            using var fresh = now.CreateClient();
            Assert.Equal(24.95, (double)(await Get(fresh, "/api/app/config"))["vehicle"]!["report"]!, 2);
            Assert.Equal(24.95, (double)(await Get(fresh, $"/api/lots/{lot}"))["report"]!["price"]!, 2);
            Assert.Null((await Get(fresh, $"/api/lots/{bare}"))["report"]);
            Assert.Contains("What's a vehicle history report?", (await Get(fresh, "/api/legal/help")).ToJsonString(Plain), StringComparison.Ordinal);

            // paid for first: short of it, nothing's asked for
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(anon, "/api/services", For(lot))).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/services"))).StatusCode);
            Assert.Equal(ServiceWords.Said("how"), await ErrorOf(await Post(mine, "/api/services", For(lot, "cheque"))));
            Assert.Equal(ServiceWords.Said("which"), await ErrorOf(await Post(mine, "/api/services", new { kind = "wash", lotId = lot, method = "balance" })));
            Assert.Contains("$24.95", await ErrorOf(await Post(mine, "/api/services", For(lot))), StringComparison.Ordinal);
            Assert.Empty(reports.Asked);
            await TopUpAsync(buyer.Id, 80);
            var ways = await Get(mine, "/api/services");
            Assert.Equal("80||[]|", $"{(double)ways["balance"]!}|{ways["account"]}|{ways["cards"]!.ToJsonString()}|{ways["autopay"]}");

            var got = await Json(await Post(mine, "/api/services", For(lot)));
            Assert.Null(got["error"]);
            Assert.Equal("true|ready|report|paid|balance|24.95|2.27", $"{got["paid"]}|{got["report"]!["status"]}|{got["sale"]!["kind"]}|{got["sale"]!["status"]}|{got["sale"]!["how"]}|{(double)got["sale"]!["amount"]!}|{(double)got["sale"]!["gst"]!}", ignoreCase: true);
            Assert.Equal("55.05", await BalanceAsync(buyer.Id));
            // the supplier's told what to look up, and nothing about who's buying or selling
            Assert.Equal(("RPT101", "QLD", (string?)null), (reports.Asked.Single().Plate, reports.Asked.Single().State, reports.Asked.Single().Vin));
            Assert.DoesNotContain("@", string.Join(" ", reports.Asked), StringComparison.Ordinal);

            // in words, the same ones its PDF has; what the records said as they gave it stays here
            var id = (string)got["report"]!["id"]!;
            var r = await Get(mine, $"/api/reports/{id}");
            Assert.Equal("stolen,written,owing,registered,km,listings,vehicle", string.Join(",", r["sections"]!.AsArray().Select((s) => (string?)s!["key"])));
            Assert.Equal("ok", (string?)r["sections"]![0]!["look"]);
            Assert.Contains("88,000 km", r["sections"]![4]!.ToJsonString(), StringComparison.Ordinal);
            Assert.StartsWith("This is the first time it's been listed here", (string?)r["sections"]![5]!["says"], StringComparison.Ordinal);
            Assert.Equal("2015 Mazda CX-5 Akera|ready|true|", $"{r["what"]}|{r["status"]}|{r["certificate"]}|{r["content"]}");
            Assert.Contains("isn't", (string?)r["foot"], StringComparison.Ordinal);
            Assert.Equal(id, (string?)(await Get(mine, "/api/reports"))["reports"]!.AsArray().Single()!["id"]);
            // in their menu from now on, whether reports are still sold or not
            Assert.True((bool)(await Get(mine, "/api/me"))["profile"]!["reports"]!);
            var pdf = await mine.GetAsync(At($"/api/reports/{id}/pdf"));
            Assert.Equal("application/pdf", pdf.Content.Headers.ContentType!.MediaType);
            Assert.Contains($"Tyrebiter-report-{got["sale"]!["ref"]}.pdf", pdf.Content.Headers.ContentDisposition!.ToString(), StringComparison.Ordinal);
            Assert.StartsWith("%PDF", Encoding.ASCII.GetString(await pdf.Content.ReadAsByteArrayAsync()), StringComparison.Ordinal);
            var cert = await mine.GetAsync(At($"/api/reports/{id}/certificate"));
            Assert.Equal(FakeReports.Certificate, await cert.Content.ReadAsByteArrayAsync());
            Assert.StartsWith("attachment", cert.Content.Headers.ContentDisposition!.ToString(), StringComparison.Ordinal);
            var invoice = await mine.GetAsync(At($"/api/services/{got["sale"]!["id"]}/invoice"));
            Assert.Contains($"Tyrebiter-{got["sale"]!["ref"]}.pdf", invoice.Content.Headers.ContentDisposition!.ToString(), StringComparison.Ordinal);

            // nobody else's to read
            foreach (var path in (string[])[$"/api/reports/{id}", $"/api/reports/{id}/pdf", $"/api/reports/{id}/certificate", $"/api/services/{got["sale"]!["id"]}/invoice"])
            {
                Assert.Equal(HttpStatusCode.NotFound, (await theirs.GetAsync(At(path))).StatusCode);
                Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At(path))).StatusCode);
            }
            Assert.Empty((await Get(theirs, "/api/reports"))["reports"]!.AsArray());
            Assert.False((bool)(await Get(theirs, "/api/me"))["profile"]!["reports"]!);

            // for a listing whose number plate is something else's: that's said first, in its own words and on its PDF
            var wrong = await ListedAsync(seller.Id, "2015 Mazda CX-5, another car's plate", "RPT102");
            reports.Says["RPT102"] = (a) => FakeReports.Clean(a) with { History = FakeReports.Clean(a).History! with { Vehicle = new(2009, "HOLDEN", "Commodore", "Ute", "White", null, "6G1EXAMPLE9999999", a.Plate, a.State, null) } };
            var not = await Json(await Post(mine, "/api/services", For(wrong)));
            var odd = await Get(mine, $"/api/reports/{(string)not["report"]!["id"]!}");
            Assert.Equal("vehicle|bad|2009 HOLDEN Commodore", $"{odd["sections"]![0]!["key"]}|{odd["sections"]![0]!["look"]}|{odd["sections"]![0]!["says"]}");
            Assert.StartsWith("The listing says it's a 2015 Mazda CX-5. ", (string?)odd["sections"]![0]!["notes"]![0], StringComparison.Ordinal);
            Assert.Null(odd["said"]);
            Assert.Equal(HttpStatusCode.OK, (await mine.GetAsync(At($"/api/reports/{(string)not["report"]!["id"]!}/pdf"))).StatusCode);
            Assert.Equal("30.10", await BalanceAsync(buyer.Id));

            // by number plate: the records don't know it, so what was paid is given back while they wait
            reports.Says["QRS77Z"] = (_) => new HistoryAnswer(null, Unknown: true);
            var unknown = await Json(await Post(mine, "/api/services", new { kind = "report", plate = "qrs 77z", state = "VIC", method = "balance" }));
            Assert.Equal("failed|refunded|QRS77Z (VIC)", $"{unknown["report"]!["status"]}|{unknown["sale"]!["status"]}|{unknown["sale"]!["what"]}");
            Assert.Equal("30.10", await BalanceAsync(buyer.Id));
            Assert.Equal("Choose the state it's registered in.", await ErrorOf(await Post(mine, "/api/services", new { kind = "report", plate = "QRS77Z", method = "balance" })));
            Assert.StartsWith("Check the VIN", await ErrorOf(await Post(mine, "/api/services", new { kind = "report", vin = "JM0KE1072AO123456", method = "balance" })), StringComparison.Ordinal);
            Assert.Equal(VehicleReport.Said("noCertificate"), await ErrorOf(await mine.GetAsync(At($"/api/reports/{unknown["report"]!["id"]}/certificate"))));

            // the records are down: it's on its way, and the clock gets it, with a notice
            reports.Says["JM0KE1072A0777777"] = (_) => throw new HttpRequestException("503 from the records");
            var slow = await Json(await Post(mine, "/api/services", new { kind = "report", vin = "jm0ke1072a0777777", method = "balance" }));
            Assert.Equal("waiting|paid", $"{slow["report"]!["status"]}|{slow["sale"]!["status"]}");
            var waiting = await Get(mine, $"/api/reports/{slow["report"]!["id"]}");
            Assert.Empty(waiting["sections"]!.AsArray());
            Assert.Equal("503 from the records", await Row("select problem from vehicle_reports where id = $1::uuid", (string)slow["report"]!["id"]!));
            reports.Says.Clear();
            await api.Database.RunAsync("update vehicle_reports set next_at = now() where id = $1::uuid", (string)slow["report"]!["id"]!);
            await RunAsync(host);
            Assert.Equal("ready", (string?)(await Get(mine, $"/api/reports/{slow["report"]!["id"]}"))["status"]);
            Assert.Equal($"/account/reports/{slow["report"]!["id"]}", await Row("select link from notifications where user_id = $1 and title = 'Your vehicle history report is ready' order by created_at desc limit 1", buyer.Id));
            Assert.Equal("5.15", await BalanceAsync(buyer.Id));
        }
        finally
        {
            await OffAsync();
        }
    }

    [Fact]
    public async Task PaidByCardItsRecordedOnceHoweverItsHeardOf()
    {
        await OffAsync();
        var reports = new FakeReports();
        var stripe = new FakeStripe();
        using var host = With(reports, stripe);
        try
        {
            await OnAsync(host);
            var seller = await MemberAsync("card.seller");
            var buyer = await MemberAsync("card.buyer");
            using var mine = Client(host, buyer);
            using var theirs = Client(host, await MemberAsync("card.other"));
            var lot = await ListedAsync(seller.Id, "2015 Mazda CX-5 Maxx", "CRD201");
            object Ask(string plate) => new { kind = "report", plate, state = "NSW", method = "card" };
            Task<string?> Status(string service) => Row("select status || '|' || coalesce(payment, '') from service_sales where id = $1", long.Parse(service, System.Globalization.CultureInfo.InvariantCulture));

            // a new card, on Stripe's own page, and back to their reports with the session
            var page = await Json(await Post(mine, "/api/services", new { kind = "report", lotId = lot, method = "card" }));
            Assert.StartsWith("https://checkout.stripe.example/", (string?)page["url"], StringComparison.Ordinal);
            var sent = stripe.PaymentPages[^1];
            var service = sent.Metadata["service_id"];
            Assert.Equal($"Vehicle history report|2495|service|{buyer.Id}", $"{sent.Name}|{sent.AmountCents}|{sent.Metadata["kind"]}|{sent.Metadata["user_id"]}");
            Assert.EndsWith($"/account/reports?service={service}&session={{CHECKOUT_SESSION_ID}}", sent.SuccessUrl, StringComparison.Ordinal);
            Assert.EndsWith($"/history-report?lot={lot}", sent.CancelUrl, StringComparison.Ordinal);
            Assert.Equal("started|", await Status(service));
            Assert.Empty(reports.Asked);
            // not paid, not theirs: nothing happens
            Assert.Equal((HttpStatusCode.Conflict, ServiceWords.Said("notPaid")), await Refused(await Post(mine, "/api/services/confirm", new { sessionId = "cs_report_1" })));
            stripe.Known["cs_report_1"] = new(true, sent.Metadata, "pi_report_1", 2495);
            stripe.Cards["pi_report_1"] = new("fpREPORT11112222", "visa", "4242", "AU", "normal", 12);
            Assert.Equal((HttpStatusCode.Conflict, ServiceWords.Said("notPaid")), await Refused(await Post(theirs, "/api/services/confirm", new { sessionId = "cs_report_1" })));
            var back = await Json(await Post(mine, "/api/services/confirm", new { sessionId = "cs_report_1" }));
            Assert.Equal("ready|paid|card", $"{back["report"]!["status"]}|{back["sale"]!["status"]}|{back["sale"]!["how"]}");
            Assert.Equal("paid|pi_report_1", await Status(service));
            // told again, by the page and by Stripe: it's the same one
            Assert.Equal("ready", (string?)(await Json(await Post(mine, "/api/services/confirm", new { sessionId = "cs_report_1" })))["report"]!["status"]);
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", Paid("pi_report_1", 2495, sent.Metadata)));
            Assert.Single(reports.Asked);
            Assert.Equal("4242|normal", await Row("select last4 || '|' || risk from payment_cards where kind = 'service' and intent = 'pi_report_1'"));
            // paid twice (two pages open): the second goes straight back
            stripe.Known["cs_report_1b"] = new(true, sent.Metadata, "pi_report_1b", 2495);
            var again = await Post(mine, "/api/services/confirm", new { sessionId = "cs_report_1b" });
            // its code tells an app it's final (it asks again while a payment isn't in yet)
            Assert.Contains("\"code\":\"given_back\"", await again.Content.ReadAsStringAsync());
            Assert.Equal((HttpStatusCode.Conflict, ServiceWords.Said("gaveBack")), await Refused(again));
            Assert.Equal("pi_report_1b", stripe.Refunds.Single().Intent);

            // only Stripe's message, the page closed on the way back: the clock gets the report
            await Post(mine, "/api/services", Ask("CRD202"));
            var closed = stripe.PaymentPages[^1].Metadata;
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.succeeded", Paid("pi_report_2", 2495, closed)));
            Assert.Equal("paid|pi_report_2", await Status(closed["service_id"]));
            await RunAsync(host);
            Assert.Contains(reports.Asked, (a) => a.Plate == "CRD202");
            // nor even that: matching with Stripe records it
            await Post(mine, "/api/services", Ask("CRD203"));
            var lost = stripe.PaymentPages[^1].Metadata;
            stripe.Events.Add(new JsonObject { ["id"] = "evt_lost", ["type"] = "payment_intent.succeeded", ["created"] = DateTimeOffset.UtcNow.AddMinutes(-30).ToUnixTimeSeconds(), ["data"] = new JsonObject { ["object"] = Paid("pi_report_3", 2495, lost) } });
            await host.Services.GetRequiredService<StripeMatching>().RunAsync(DateTimeOffset.UtcNow);
            Assert.Equal("paid|pi_report_3", await Status(lost["service_id"]));

            // another check on a listing of your own, in an app: its card sheet, then which payment it was
            await TopUpAsync(seller.Id, 1);
            await api.Database.RunAsync("select background_mark(true, true, 'Sample records')");
            using var sells = Client(host, seller);
            var sheet = await Json(await Post(sells, "/api/services", new { kind = "check", lotId = lot, method = "card", app = true }));
            Assert.NotNull(sheet["clientSecret"]);
            var charge = stripe.PaymentSheets[^1];
            Assert.Equal(660, charge.AmountCents);
            var intent = (string)sheet["intentId"]!;
            stripe.Known[intent] = new(true, charge.Metadata, intent, 660);
            var checkedNow = await Json(await Post(sells, "/api/services/confirm", new { intentId = intent }));
            Assert.Equal("check|paid|true", $"{checkedNow["sale"]!["kind"]}|{checkedNow["sale"]!["status"]}|{checkedNow["background"]!["checking"]}", ignoreCase: true);

            // a saved card: at once, the bank's check on its page, or its own words when it's declined
            var cardId = long.Parse((await Row("""
                insert into saved_cards (user_id, method, fingerprint, brand, last4, exp_month, exp_year, funding, country) values ($1, 'pm_report_saved', 'fpREPORT33334444', 'visa', '1881', 12, 2031, 'credit', 'AU') returning id
                """, buyer.Id))!, System.Globalization.CultureInfo.InvariantCulture);
            await api.Database.RunAsync("update profiles set stripe_customer_id = $2 where id = $1", buyer.Id, $"cus_member_{buyer.Id:N}");
            object WithCard(string plate) => new { kind = "report", plate, state = "NSW", method = "card", card = cardId };
            Assert.Equal("ready", (string?)(await Json(await Post(mine, "/api/services", WithCard("CRD204"))))["report"]!["status"]);
            Assert.Equal("service|1", $"{stripe.CardCharges[^1].Metadata["kind"]}|{stripe.CardCharges[^1].Metadata["saved_card"]}");
            stripe.NextCardPayment = new("action", "pi_report_3ds", "secret", "https://hooks.stripe.example/3ds/9", null);
            Assert.Equal("https://hooks.stripe.example/3ds/9", (string?)(await Json(await Post(mine, "/api/services", WithCard("CRD205"))))["url"]);
            stripe.NextCardPayment = new("processing", "pi_report_slow", null, null, null);
            Assert.Equal(SavedCards.Said("processing"), (string?)(await Json(await Post(mine, "/api/services", WithCard("CRD206"))))["said"]);
            stripe.NextCardPayment = new("failed", null, null, null, "Your card has insufficient funds.");
            Assert.StartsWith("Your card has insufficient funds.", await ErrorOf(await Post(mine, "/api/services", WithCard("CRD207"))), StringComparison.Ordinal);
            stripe.NextCardPayment = null;
            Assert.Equal(HttpStatusCode.NotFound, (await Post(mine, "/api/services", new { kind = "report", plate = "CRD208", state = "NSW", method = "card", card = "x" })).StatusCode);

            // one Stripe Radar blocked counts for its buyer, as any card payment to us does
            stripe.Attempts["ch_report_blocked"] = new("ch_report_blocked", "blocked", "highest_risk_level", "highest", 92, 2495, "aud", DateTimeOffset.UtcNow.ToUnixTimeSeconds(), "pi_report_blocked", null, "fpREPORT55556666", "visa", "0019", "US");
            await Post(mine, "/api/services", Ask("CRD209"));
            var refused = Paid("pi_report_blocked", 0, stripe.PaymentPages[^1].Metadata);
            refused["last_payment_error"] = new JsonObject { ["charge"] = "ch_report_blocked", ["payment_method"] = new JsonObject { ["type"] = "card" } };
            Assert.Equal(HttpStatusCode.OK, await WebhookAsync(host, "payment_intent.payment_failed", refused));
            Assert.Equal($"service|{buyer.Id}", await Row("select kind || '|' || user_id from card_blocks where charge = 'ch_report_blocked'"));
        }
        finally
        {
            await OffAsync();
        }

        static async Task<(HttpStatusCode, string?)> Refused(HttpResponseMessage r) => (r.StatusCode, await ErrorOf(r));
    }

    [Fact]
    public async Task OnABusinesssAccountItsOnTheMonthlyInvoice()
    {
        await OffAsync();
        using var host = With(new FakeReports());
        try
        {
            await OnAsync(host);
            var business = await MemberAsync("report.business");
            using var mine = Client(host, business);
            await api.Database.RunAsync("insert into billing_accounts (user_id, status, asked_at, opened_at, pay_by, credit_limit) values ($1, 'open', now(), now(), 'card', 100)", business.Id);
            Assert.Equal("false|100", $"{(await Get(mine, "/api/services"))["account"]!["hold"]}|{(double)(await Get(mine, "/api/services"))["account"]!["room"]!}", ignoreCase: true);
            var got = await Json(await Post(mine, "/api/services", new { kind = "report", plate = "ACC301", state = "SA", method = "account" }));
            Assert.Equal("ready|account", $"{got["report"]!["status"]}|{got["sale"]!["how"]}");
            Assert.Equal((HttpStatusCode.Conflict, Billing.Said("notYet")), (await mine.GetAsync(At($"/api/services/{got["sale"]!["id"]}/invoice"))) is var r ? (r.StatusCode, await ErrorOf(r)) : default);
            Assert.Equal("0.00", await BalanceAsync(business.Id));
        }
        finally
        {
            await OffAsync();
        }
    }

    [Fact]
    public async Task CompaniesToBookWithAndWorkshopsNearAPlace()
    {
        await OffAsync();
        var seller = await MemberAsync("book.seller");
        var here = await ListedAsync(seller.Id, "2015 Mazda CX-5, in Toowoomba", "BKG401");
        var there = await ListedAsync(seller.Id, "2015 Mazda CX-5, in Perth", "BKG402", state: "WA");
        var boat = await ListedAsync(seller.Id, "A tinny", null, "boats");
        using (var before = With(new FakeReports()))
        {
            var none = (await Get(before.CreateClient(), "/api/app/config"))["vehicle"]!;
            Assert.Equal("false|false", $"{none["inspections"]}|{none["mechanics"]}", ignoreCase: true);
            Assert.False((bool)(await Get(before.CreateClient(), $"/api/lots/{here}"))["inspect"]!);
        }
        await api.Database.RunAsync("""
            insert into partners (kind, slug, name, active, commission_note, referral_url, states, categories) values
              ('inspection', 'sample-looks', 'Sample Looks', true, 'We get a fee.', 'https://looks.example/book?rego={plate}&state={state}&where={suburb}&car={year}+{make}+{model}&from={listing}', '{QLD,NSW}', '{cars}')
            """);
        var owner = await MemberAsync("book.workshop");
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until, street, suburb, state, postcode, phone, logo_path, services)
            values ($1, 'range-autos', 'Range Autos', 'approved', 'active', now() + interval '30 days', '1 Ruthven St', 'Toowoomba', 'QLD', '4350', '07 4600 0000', 'stores/logo.png', '[{"kind":"workshop","link":"https://range.example/workshop"}]')
            """, owner.Id);
        await api.Database.RunAsync("insert into store_private (store_id, plan, listing_limit) select id, 'premium', 10 from stores where owner_id = $1 on conflict (store_id) do update set plan = 'premium', listing_limit = 10", owner.Id);
        try
        {
            using var host = With(new FakeReports());
            using var anon = host.CreateClient(new() { AllowAutoRedirect = false });
            var on = (await Get(anon, "/api/app/config"))["vehicle"]!;
            Assert.Equal("true|true", $"{on["inspections"]}|{on["mechanics"]}", ignoreCase: true);
            // the row's on a listing somebody covers, and no other
            Assert.Equal("True|False|False", string.Join("|", await Task.WhenAll(((long[])[here, there, boat]).Select(async (l) => (bool)(await Get(anon, $"/api/lots/{l}"))["inspect"]!))));
            var legal = (await Get(anon, "/api/legal/help")).ToJsonString();
            Assert.Contains("inspect", legal, StringComparison.OrdinalIgnoreCase);

            // on to their site, with what the listing shows anyone
            var go = await anon.GetAsync(At($"/go/sample-looks?lot={here}&src=lot"));
            Assert.Equal(HttpStatusCode.Found, go.StatusCode);
            var to = go.Headers.Location!.ToString();
            Assert.StartsWith("https://looks.example/book?rego=BKG401&state=QLD&where=Toowoomba&car=2015+Mazda+CX-5&from=", to, StringComparison.Ordinal);
            Assert.EndsWith($"%2Flot%2F{here}", to, StringComparison.Ordinal);
            // without one, or one that isn't on show, nothing's filled in
            Assert.Equal("https://looks.example/book?rego=&state=&where=&car=++&from=", (await anon.GetAsync(At("/go/sample-looks?src=inspections"))).Headers.Location!.ToString());
            await api.Database.RunAsync("update partners set referral_url = 'nonsense' where slug = 'sample-looks'");
            using var broken = With(new FakeReports());
            Assert.EndsWith("/inspections", (await broken.CreateClient(new() { AllowAutoRedirect = false }).GetAsync(At("/go/sample-looks"))).Headers.Location!.ToString(), StringComparison.Ordinal);

            // workshops near a place, nearest first; a place there isn't
            var found = await Get(anon, "/api/mechanics?near=Toowoomba,%20QLD%204350&within=25");
            var w = found["workshops"]!.AsArray().Single((x) => (string?)x!["slug"] == "range-autos")!;
            Assert.Equal("25|Range Autos|07 4600 0000|https://range.example/workshop|0", $"{found["within"]}|{w["name"]}|{w["phone"]}|{w["link"]}|{(double)w["distance"]!}");
            Assert.EndsWith("/store-images/stores/logo.png", (string?)w["logo_url"], StringComparison.Ordinal);
            Assert.False(w.AsObject().ContainsKey("logo_path"));
            Assert.Null((await Get(anon, "/api/mechanics?near=Nowhere%20At%20All&within=25"))["workshops"]);
            Assert.Null((await Get(anon, "/api/mechanics"))["workshops"]);
            Assert.DoesNotContain((await Get(anon, "/api/mechanics?near=Perth,%20WA%206000&within=25"))["workshops"]!.AsArray(), (x) => (string?)x!["slug"] == "range-autos");
        }
        finally
        {
            await api.Database.RunAsync("delete from partners where slug = 'sample-looks'");
            await api.Database.RunAsync("delete from stores where owner_id = $1", owner.Id);
        }
    }

    [Fact]
    public async Task OurTeamSaysWhatEachCostsUsAndTurnsThemOnAndOff()
    {
        await OffAsync();
        using var host = With(new FakeReports());
        try
        {
            await RunAsync(host);
            using var finance = Client(host, await MemberAsync("cost.finance", "finance"), staff: true);
            using var support = Client(host, await MemberAsync("cost.support", "support"), staff: true);
            using var sales = Client(host, await MemberAsync("cost.sales", "sales"), staff: true);
            var page = await Get(finance, "/api/admin/vehicle-checks");
            Assert.Equal("false|costs|false|costs", $"{page["checks"]!["on"]}|{page["checks"]!["off"]!["why"]}|{page["reports"]!["on"]}|{page["reports"]!["off"]!["why"]}", ignoreCase: true);
            Assert.Equal(HttpStatusCode.Forbidden, (await sales.GetAsync(At("/api/admin/vehicle-checks"))).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await support.GetAsync(At("/api/admin/vehicle-checks"))).StatusCode);

            // checked first: too dear for our prices, and which ones
            var dry = await Json(await Post(finance, "/api/admin/vehicle-costs", new { records = "9", owing = 4.5, report = " 12.50 ", dry = true }));
            Assert.Equal("false|true|true", $"{dry["check"]!["checks"]}|{dry["check"]!["report"]}|{dry["check"]!["dry"]}", ignoreCase: true);
            Assert.NotEmpty(dry["check"]!["short"]!.AsArray());
            Assert.Equal("{}", await Row("select value::text from settings where key = 'vehicle_costs'"));
            Assert.Equal("Give each cost in dollars and cents, before GST.", await ErrorOf(await Post(finance, "/api/admin/vehicle-costs", new { records = "two" })));
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(support, "/api/admin/vehicle-costs", new { records = "2" })).StatusCode);

            // saved: they're on straight away, on the site too
            var saved = await Json(await Post(finance, "/api/admin/vehicle-costs", new { records = "2", owing = "1.5", report = "12.5" }));
            Assert.Equal((AdminActions.Word("vehicleCosts"), "true|true"), ((string?)saved["note"], $"{saved["check"]!["checks"]}|{saved["check"]!["report"]}".ToLowerInvariant()));
            Assert.Equal("6.6|24.95", await PricesAsync());
            // turned off by support while the supplier's having trouble, then on again
            var off = await Json(await Post(support, "/api/admin/vehicle-switch", new { what = "reports", on = false }));
            Assert.Equal((AdminActions.Word("vehicleOff"), "false|team"), ((string?)off["note"], $"{off["page"]!["reports"]!["on"]}|{off["page"]!["reports"]!["off"]!["why"]}".ToLowerInvariant()));
            Assert.Equal("6.6|", await PricesAsync());
            Assert.Equal("Choose what to turn on or off.", await ErrorOf(await Post(support, "/api/admin/vehicle-switch", new { what = "wipers", on = true })));
            Assert.Equal(AdminActions.Word("vehicleOn"), (string?)(await Json(await Post(support, "/api/admin/vehicle-switch", new { what = "reports", on = true })))["note"]);
            Assert.Equal("6.6|24.95", await PricesAsync());
            // a price that no longer covers them can't be set, on Prices or anywhere
            Assert.Equal("4", await Row("select count(*)::text from admin_audit where action in ('vehicle-costs', 'vehicle-switch') and outcome = 'ok' and at > now() - interval '1 minute'"));
        }
        finally
        {
            await OffAsync();
        }

        async Task<string> PricesAsync()
        {
            var v = (await Get(host.CreateClient(), "/api/app/config"))["vehicle"]!;
            return $"{(v["check"] is { } c ? ((double)c).ToString(System.Globalization.CultureInfo.InvariantCulture) : "")}|{(v["report"] is { } r ? ((double)r).ToString(System.Globalization.CultureInfo.InvariantCulture) : "")}";
        }
    }

    [Fact]
    public async Task TheTestSupplierOfReportsSaysWhatAPlateSays()
    {
        var test = new TestVehicleReports();
        static HistoryAsk Plate(string plate) => new(Guid.NewGuid(), plate, "NSW", null);
        var a = await test.AskAsync(Plate("ABC12D"));
        Assert.Equal((false, 0, false, "registered"), (a.History!.Stolen!.Now, a.History.WrittenOff!.Count, a.History.Owing!.Any, a.History.Registration!.Status));
        Assert.True((await test.AskAsync(Plate("STOLEN1"))).History!.Stolen!.Now);
        Assert.Equal(2, (await test.AskAsync(Plate("WOFF22"))).History!.WrittenOff!.Count);
        Assert.True((await test.AskAsync(Plate("OWING1"))).History!.Owing!.Any);
        Assert.True((await test.AskAsync(Plate("NOTFND"))).Unknown);
        await Assert.ThrowsAsync<HttpRequestException>(() => test.AskAsync(Plate("DOWN01")));
        // as the database keeps it, it reads as the website's own type does
        var kept = System.Text.Json.JsonSerializer.SerializeToNode((await test.AskAsync(Plate("WOUND1"))).History, Kept) as JsonObject;
        Assert.Equal("note", VehicleReport.Sections(kept, "2026-12-28T00:00:00Z").Single((s) => s.Key == "km").Look);
        Assert.IsType<NoVehicleReports>(api.Services.GetRequiredService<IVehicleReports>());
        await Assert.ThrowsAsync<InvalidOperationException>(() => new NoVehicleReports().AskAsync(Plate("ABC12D")));
        using var live = api.WithWebHostBuilder((b) => b.UseSetting("Checks:Reports", "test"));
        Assert.IsType<NoVehicleReports>(live.Services.GetRequiredService<IVehicleReports>());
        using var dev = api.WithWebHostBuilder((b) => { b.UseSetting("Checks:Reports", "test"); b.UseSetting("Site:TestMode", "true"); });
        Assert.IsType<TestVehicleReports>(dev.Services.GetRequiredService<IVehicleReports>());
    }
}
