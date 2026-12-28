using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A courier company that charges what the test says, books what it's asked to, and says where each one is when it's told to.</summary>
internal sealed class FakeCourier : ICourier
{
    public ConcurrentQueue<CourierAsk> Asked { get; } = new();
    public ConcurrentQueue<CourierOrder> Prepared { get; } = new();
    public ConcurrentQueue<string> Confirmed { get; } = new();
    public ConcurrentQueue<string> Cancelled { get; } = new();
    public ConcurrentDictionary<string, CourierNews> News { get; } = new(StringComparer.Ordinal);

    public Func<CourierAsk, IReadOnlyList<CourierPrice>>? Says { get; set; }
    public Func<CourierOrder, CourierReady>? Prepares { get; set; }
    public Func<string, bool, bool?> Cancels { get; set; } = (_, _) => true;
    public Exception? Confirming { get; set; }
    public byte[]? Pdf { get; set; } = "%PDF-1.4 a label"u8.ToArray();

    public bool Ready { get; set; } = true;
    public string Name => "Sample couriers";

    public static readonly DateOnly Day = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(10)).AddDays(2);

    public static IReadOnlyList<CourierPrice> Two(decimal cost) =>
    [
        new("swift", "Swift Couriers", "Road", cost, 1, 2, [Day, Day.AddDays(1)], "09:00", "17:00"),
        new("signed", "Careful Freight", null, cost + 6, 2, 3, [Day], "12:00", "17:00", Signed: true, Print: false),
    ];

    public Task<IReadOnlyList<CourierPrice>> PricesAsync(CourierAsk ask, CancellationToken cancel = default)
    {
        Asked.Enqueue(ask);
        return Task.FromResult(Says?.Invoke(ask) ?? Two(ask.From.State == ask.To.State ? 10.30m : 18.40m));
    }

    public Task<CourierReady> PrepareAsync(CourierOrder order, CancellationToken cancel = default)
    {
        Prepared.Enqueue(order);
        return Task.FromResult(Prepares?.Invoke(order) ?? new($"R-{order.Ref}", 10.30m));
    }

    public Task ConfirmAsync(string reference, CourierOrder order, CancellationToken cancel = default)
    {
        Confirmed.Enqueue(reference);
        if (Confirming is { } e) throw e;
        News.TryAdd(reference, new("booked", "SW123456789AU"));
        return Task.CompletedTask;
    }

    public Task<CourierNews> NewsAsync(string reference, CancellationToken cancel = default) => Task.FromResult(News.TryGetValue(reference, out var n) ? n : new CourierNews("draft"));

    public Task<bool?> CancelAsync(string reference, string why, bool again, CancellationToken cancel = default)
    {
        Cancelled.Enqueue(reference);
        return Task.FromResult(Cancels(reference, again));
    }

    public Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default) => Task.FromResult(Pdf);
}

/// <summary>
/// Shipping estimates and Book a courier (migration 162), through the API: what a courier costs to each state, kept so the company's asked
/// once, and what it's sent in kept on a listing and a template; a seller's courier paid for, booked while they wait, its label, picked up
/// (the sale's sent), and there; a buyer's courier for something they were to pick up; paid by card and booked once however it's heard of; never
/// booked for more than was paid, given back when it can't be, cancelled until it's picked up; our team's page; and Transdirect's own
/// answers, as its guide gives them.
/// </summary>
[Collection("api")]
public sealed class CourierApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly object Box = new { kind = "box", length = 40, width = 30, height = 20, weight = 5 };
    private static readonly object Yard = new { suburb = "Eagle Farm", state = "QLD", postcode = "4009" };
    private static readonly object ShipTo = new { name = "Mel Ship", line1 = "12 Example St", line2 = "Unit 3", suburb = "Paddington", state = "QLD", postcode = "4064" };

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, string first = "Mel", params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $4, last_name = 'Ship', mobile = $2, mobile_verified = true, authenticated_at = now(), street = '4 Home St', suburb = 'Paddington', state = 'QLD',
              postcode = '4064', role = case when $3 then 'admin' else role end, terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 162000:D6}", roles.Length > 0, first);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private async Task TopUpAsync(Guid user, decimal amount) =>
        await api.Database.RunAsync("insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', $2, 'For the test')", user, amount);

    private Task<string?> BalanceAsync(Guid user) => Row("select balance_of($1)::numeric(10,2)::text", user);

    private async Task<decimal> MoneyAsync(Guid user) => decimal.Parse((await BalanceAsync(user))!, CultureInfo.InvariantCulture);

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    /// <summary>The API with this company connected; what's paid for and not waited for is left for the clock.</summary>
    private WebApplicationFactory<Program> With(ICourier courier, FakeStripe? stripe = null) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Couriers:Kick", "false");
        b.ConfigureTestServices((s) =>
        {
            s.AddSingleton(courier);
            if (stripe is not null) s.AddSingleton<IPayments>(stripe);
        });
    });

    private static Uri At(string path) => new(path, UriKind.Relative);
    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];
    private static async Task<(HttpStatusCode, string?)> Refused(HttpResponseMessage r) => (r.StatusCode, (string?)(await Json(r))["error"]);
    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(At(path), body);
    private static async Task<JsonNode> Get(HttpClient c, string path) => JsonNode.Parse(await c.GetStringAsync(At(path)))!;
    private static Task<JsonObject> RunAsync(WebApplicationFactory<Program> host) => host.Services.GetRequiredService<CourierDesk>().RunAsync(TimeSpan.FromSeconds(20));

    private async Task OffAsync()
    {
        await api.Database.RunAsync("delete from health_marks where key = 'courier'");
        await api.Database.RunAsync("delete from courier_estimates");
        await api.Database.RunAsync("update courier_bookings set next_at = null where next_at is not null");
        await api.Database.RunAsync("""update settings set value = '{"on": true, "percent": 10, "least": 1.5}' where key = 'couriers'""");
    }

    /// <summary>One of the seller's sold to the buyer and paid for, to be sent there or picked up.</summary>
    private async Task<(long Lot, string Invoice)> SoldAsync(WebApplicationFactory<Program> host, (Guid Id, string Email) seller, (Guid Id, string Email) buyer, string title, string delivery = "ship:0", bool paid = true)
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour, pickup, shipping)
            values ('live', $2, 'car-parts', 'part', 'QLD', 'Eagle Farm', '4009', 'used', 'buynow', 289, 1, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19, 'allowed', '[{"label": "Courier to Queensland", "cost": 14, "to": "QLD"}]')
            returning id
            """, seller.Id, title))!;
        await api.Database.RunAsync("insert into lot_private (lot_id, seller_address) values ($1, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009') on conflict (lot_id) do update set seller_address = excluded.seller_address", lot);
        using var buys = Client(host, buyer);
        var bought = await Post(buys, "/api/buy-now", new { lotId = lot, quantity = 1, delivery, shipTo = delivery == "pickup" ? null : ShipTo });
        Assert.Equal(HttpStatusCode.OK, bought.StatusCode);
        var invoice = (string)(await Json(bought))["invoiceId"]!;
        if (paid)
        {
            using var sells = Client(host, seller);
            Assert.Equal(HttpStatusCode.OK, (await Post(sells, "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice })).StatusCode);
        }
        return (lot, invoice);
    }

    [Fact]
    public async Task AnEstimateToEachStateIsKeptAndPutOnAListingWithWhatItsSentIn()
    {
        await OffAsync();
        var courier = new FakeCourier();
        using var host = With(courier);
        try
        {
            var seller = await MemberAsync("est.seller");
            using var mine = Client(host, seller);
            using var visitor = host.CreateClient();
            var from = new { suburb = "eagle farm", state = "QLD", postcode = "4009" };
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(visitor, "/api/couriers/estimate", new { from, parcel = Box })).StatusCode);
            // the clock hasn't said one's connected yet
            Assert.Equal((HttpStatusCode.Conflict, "Couriers can't be booked right now. Try again later."), await Refused(await Post(mine, "/api/couriers/estimate", new { from, parcel = Box })));
            Assert.False((bool)(await Get(mine, "/api/couriers"))["on"]!);
            await RunAsync(host);
            Assert.True((bool)(await Get(mine, "/api/couriers"))["on"]!);
            Assert.True((await host.Services.GetRequiredService<VehicleState>().NowAsync(fresh: true)).Couriers);
            Assert.True((bool)(await Get(visitor, "/api/app/config"))["couriers"]!);

            // the place and the parcel first, in words, and nobody's asked
            Assert.Equal((HttpStatusCode.BadRequest, "Check the suburb and postcode for the pick-up: we couldn't find Eagle Farm in QLD 4350."),
                await Refused(await Post(mine, "/api/couriers/estimate", new { from = new { suburb = "Eagle Farm", state = "QLD", postcode = "4350" }, parcel = Box })));
            Assert.Equal((HttpStatusCode.BadRequest, "Choose a bag or a box."), await Refused(await Post(mine, "/api/couriers/estimate", new { from })));
            Assert.Equal((HttpStatusCode.BadRequest, "Couriers take a box of up to 25 kg. Pack it in more than one, or ask a freight company."),
                await Refused(await Post(mine, "/api/couriers/estimate", new { from, parcel = new { kind = "box", length = 40, width = 30, height = 20, weight = 60 } })));
            Assert.Empty(courier.Asked);

            var e = await Json(await Post(mine, "/api/couriers/estimate", new { from, parcel = Box }));
            // each state's main city and a regional one, never whose it is
            Assert.Equal(15, courier.Asked.Count);
            Assert.All(courier.Asked, (a) => Assert.Equal("Eagle Farm|QLD|4009|False|box 40x30x20 5 x1", $"{a.From.Suburb}|{a.From.State}|{a.From.Postcode}|{a.From.Business}|{a.Parcel.Kind} {a.Parcel.Length}x{a.Parcel.Width}x{a.Parcel.Height} {a.Parcel.Weight.ToString(CultureInfo.InvariantCulture)} x{a.Parcel.Count}"));
            Assert.Contains(courier.Asked, (a) => a.To is { Suburb: "Townsville", Postcode: "4810" });
            // $10.30 and $1.50 on top, up to the next 50 cents; $18.40 and 10% on top
            var qld = e["states"]!.AsArray().First((s) => (string)s!["state"]! == "QLD")!;
            Assert.Equal("12.00|12.00", $"{qld["city"]!["price"]}|{qld["region"]!["price"]}");
            Assert.Equal("20.50", e["states"]!.AsArray().First((s) => (string)s!["state"]! == "WA")!["city"]!["price"]!.ToString());
            var ways = e["choices"]!.AsArray();
            Assert.Equal("region,wide", string.Join(",", ways.Select((w) => (string)w!["key"]!)));
            Assert.Equal("Courier to Queensland|12|QLD|1-2", $"{ways[0]!["options"]![2]!["label"]}|{ways[0]!["options"]![2]!["cost"]}|{ways[0]!["options"]![2]!["to"]}|{ways[0]!["options"]![2]!["time"]}");
            Assert.Equal("Courier Australia-wide|20.5|AU", $"{ways[1]!["options"]![0]!["label"]}|{ways[1]!["options"]![0]!["cost"]}|{ways[1]!["options"]![0]!["to"]}");
            // the next seller there with the same parcel is answered at once
            using var next = Client(host, await MemberAsync("est.next"));
            Assert.Equal(12d, (double)(await Json(await Post(next, "/api/couriers/estimate", new { from, parcel = new { kind = "box", length = 30, width = 20, height = 40, weight = 5.0, count = 1 } })))["states"]![2]!["city"]!["price"]!);
            Assert.Equal(15, courier.Asked.Count);

            // nobody answers: said so, and nothing's kept
            courier.Says = (_) => throw new HttpRequestException("Down");
            Assert.Equal((HttpStatusCode.ServiceUnavailable, "The couriers didn't answer. Try again in a minute."), await Refused(await Post(mine, "/api/couriers/estimate", new { from, parcel = new { kind = "bag", length = 30, width = 20, height = 5, weight = 1.2 } })));
            Assert.Equal("1", await Row("select count(*) from courier_estimates"));

            // kept with the listing, and given back with it; a wrong one's refused before anything's saved
            var form = new { category = "car-parts", kind = "performance", title = "Brembo brake calipers, front pair", condition = "used" };
            Assert.Equal((HttpStatusCode.BadRequest, "Enter its weight in kilograms."), await Refused(await Post(mine, "/api/listings", new { op = "save", step = "category", form, parcel = new { kind = "box", length = 40, width = 30, height = 20 } })));
            Assert.Equal("0", await Row("select count(*) from lots where seller_id = $1", seller.Id));
            var made = await Post(mine, "/api/listings", new { op = "save", step = "category", form, parcel = Box });
            Assert.Equal((HttpStatusCode.OK, null), await Refused(made));
            var draft = (long)(await Json(made))["id"]!;
            Assert.Equal("40|5", $"{(await Get(mine, $"/api/listings?id={draft}"))["parcel"]!["length"]}|{(await Get(mine, $"/api/listings?id={draft}"))["parcel"]!["weight"]}");
            // a form that says nothing of it leaves it; null takes it away
            await Post(mine, "/api/listings", new { op = "save", id = draft, step = "category", form });
            Assert.NotNull((await Get(mine, $"/api/listings?id={draft}"))["parcel"]);
            await Post(mine, "/api/listings", new { op = "save", id = draft, step = "category", form, parcel = (object?)null });
            Assert.Null((await Get(mine, $"/api/listings?id={draft}"))["parcel"]);

            // on a template too, and so on a listing put on it
            var template = new { name = "Calipers", pickup = "allowed", shipping = new[] { new { label = "Courier to Queensland", cost = 12, to = "QLD" } }, handling = 1, cutoff = "14:00", times = new[] { "1-2" }, parcel = Box };
            Assert.Equal((HttpStatusCode.BadRequest, "Choose a bag or a box."), await Refused(await Post(mine, "/api/seller/shipping-templates", new { op = "save", template = new { template.name, template.pickup, template.shipping, template.handling, template.cutoff, template.times, parcel = new { kind = "tube" } } })));
            var saved = await Json(await Post(mine, "/api/seller/shipping-templates", new { op = "save", template }));
            Assert.Equal("30", saved["templates"]![0]!["parcel"]!["width"]!.ToString());
            await Post(mine, "/api/listings", new { op = "save", id = draft, step = "category", form, shipTemplate = (long)saved["id"]! });
            Assert.Equal("20", (await Get(mine, $"/api/listings?id={draft}"))["parcel"]!["height"]!.ToString());
        }
        finally
        {
            await OffAsync();
            await RunAsync(host);
        }
    }

    [Fact]
    public async Task ASellersCourierIsPaidForBookedPickedUpAndTracked()
    {
        await OffAsync();
        var courier = new FakeCourier();
        using var host = With(courier);
        try
        {
            await RunAsync(host);
            var seller = await MemberAsync("c.seller", "Hal");
            var buyer = await MemberAsync("c.buyer");
            using var sells = Client(host, seller);
            using var buys = Client(host, buyer);
            using var other = Client(host, await MemberAsync("c.other"));
            var (lot, invoice) = await SoldAsync(host, seller, buyer, "Brembo brake calipers, front pair");

            // the form starts with both addresses, the street without its suburb, and what's known of the parcel
            var form = await Get(sells, $"/api/couriers/form?invoice={invoice}");
            Assert.Equal("seller|Unit 4, 12 Sample Street|Eagle Farm|Mel Ship|12 Example St|14.00|true", $"{form["role"]}|{form["from"]!["line1"]}|{form["from"]!["suburb"]}|{form["to"]!["name"]}|{form["to"]!["line1"]}|{form["paid"]}|{form["on"]}");
            Assert.Null(form["why"]);
            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(At($"/api/couriers/form?invoice={invoice}"))).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await sells.GetAsync(At("/api/couriers/form?invoice=x"))).StatusCode);

            var prices = await Json(await Post(sells, "/api/couriers/prices", new { invoice, from = Yard, parcel = Box }));
            // where the buyer said, whatever the page sends
            Assert.Equal("Paddington|4064|False", courier.Asked.Last() is var a ? $"{a.To.Suburb}|{a.To.Postcode}|{a.To.Business}" : "");
            var first = prices["options"]![0]!;
            Assert.Equal("swift|Swift Couriers|11.80|1–2 business days|Left somewhere safe if nobody's home|between 9am and 5pm", $"{first["key"]}|{first["carrier"]}|{first["price"]}|{first["eta"]}|{first["door"]}|{first["when"]}");
            Assert.Equal(CourierWords.Day(FakeCourier.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)), (string?)first["pickup"]![0]!["label"]);
            Assert.DoesNotContain("cost", prices.ToJsonString(), StringComparison.Ordinal);
            var booking = new
            {
                quote = (string)prices["quote"]!, option = "swift", day = FakeCourier.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), agree = true, contents = "Brake calipers", note = "By the roller door",
                from = new { name = "Hal Ship", line1 = "Unit 4, 12 Sample Street", phone = "0400 111 222" },
            };
            Assert.Equal((HttpStatusCode.BadRequest, "Choose a courier and a day first."), await Refused(await Post(sells, "/api/services", new { kind = "courier", method = "balance" })));
            // nothing on the balance: nothing's booked
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(sells, "/api/services", new { kind = "courier", method = "balance", booking })).StatusCode);
            Assert.Empty(courier.Prepared);
            await TopUpAsync(seller.Id, 50);
            var before = await MoneyAsync(seller.Id);
            var paid = await Json(await Post(sells, "/api/services", new { kind = "courier", method = "balance", booking }));
            var c = paid["courier"]!;
            Assert.Equal("booked|Courier booked|SW123456789AU|true|11.80|paid", $"{c["status"]}|{c["title"]}|{c["number"]}|{c["label"]}|{c["price"]}|{paid["sale"]!["status"]}");
            Assert.Equal(before - 11.80m, await MoneyAsync(seller.Id));
            // never an email address, and the buyer's phone from their account
            var order = courier.Prepared.Single();
            Assert.Equal($"Hal Ship|Unit 4, 12 Sample Street|Mel Ship|12 Example St|Unit 3|{FakeCourier.Day:yyyy-MM-dd}|Brake calipers|By the roller door|box", $"{order.From.Name}|{order.From.Line1}|{order.To.Name}|{order.To.Line1}|{order.To.Line2}|{order.Day:yyyy-MM-dd}|{order.Contents}|{order.Note}|{order.Parcel.Kind}");
            Assert.Matches("^047816[0-9]{4}$", order.To.Phone);
            var id = (long)c["id"]!;
            // another for the same sale: no, and it isn't paid for
            var again = await Json(await Post(sells, "/api/couriers/prices", new { invoice, from = Yard, parcel = Box }));
            Assert.Equal((HttpStatusCode.BadRequest, "A courier's already booked for this sale."), await Refused(await Post(sells, "/api/services", new { kind = "courier", method = "balance", booking = new { quote = (string)again["quote"]!, booking.option, booking.day, booking.agree, booking.contents, booking.from } })));

            // its label, for whoever's handing it over
            var label = await sells.GetAsync(At($"/api/couriers/{id}/label"));
            Assert.Equal("application/pdf", label.Content.Headers.ContentType?.MediaType);
            Assert.Equal(HttpStatusCode.NotFound, (await buys.GetAsync(At($"/api/couriers/{id}/label"))).StatusCode);
            courier.Pdf = null;
            Assert.Equal((HttpStatusCode.Conflict, "The label's on its way. Try again in a minute."), await Refused(await sells.GetAsync(At($"/api/couriers/{id}/label"))));
            // both sides see it with the sale, and only its sender what it cost
            Assert.Equal("Courier booked", (string?)(await Get(buys, $"/api/purchases/{invoice}"))["contacts"]!["courier"]!["title"]);
            var coming = await Get(buys, $"/api/couriers/{id}");
            Assert.Equal("false|Courier booked", $"{coming["mine"]}|{coming["title"]}");
            Assert.False(coming.AsObject().ContainsKey("price"));
            Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(At($"/api/couriers/{id}"))).StatusCode);

            // the driver's been: the sale's marked as sent, with its number, and the buyer's told
            courier.News[$"R-{(string)c["ref"]!}"] = new("collected", "SW123456789AU", "Picked up", [new(DateTimeOffset.UtcNow, "Picked up from the sender")]);
            await api.Database.RunAsync("update courier_bookings set next_at = now() where id = $1", id);
            await RunAsync(host);
            Assert.Equal("Swift Couriers|SW123456789AU|t", await Row("select sent_courier || '|' || sent_number || '|' || (sent_at is not null)::text::char(1) from invoices where id = $1::uuid", invoice));
            Assert.Equal("1", await Row("select count(*) from notifications where user_id = $1 and title = 'Sent: the Brembo brake calipers, front pair'", buyer.Id));
            Assert.Equal((HttpStatusCode.BadRequest, "The courier already has it, so it can't be cancelled."), await Refused(await Post(sells, $"/api/couriers/{id}", new { op = "cancel" })));
            // it's there, and it was heavier than they said: what the courier charged, at exactly that
            courier.News[$"R-{(string)c["ref"]!}"] = new("delivered", "SW123456789AU", "Delivered", [new(DateTimeOffset.UtcNow, "Delivered")], 3.40m, "Re-weighed at 7 kg");
            await api.Database.RunAsync("update courier_bookings set next_at = now() where id = $1", id);
            await RunAsync(host);
            var there = await Get(sells, $"/api/couriers/{id}");
            Assert.Equal("delivered|Delivered|good|3.40", $"{there["status"]}|{there["title"]}|{there["tone"]}|{there["extra"]}");
            Assert.Equal(before - 11.80m - 3.40m, await MoneyAsync(seller.Id));
            Assert.Equal((HttpStatusCode.BadRequest, "Choose what's wrong."), await Refused(await Post(sells, $"/api/couriers/{id}", new { op = "help", reason = "sad", note = "x" })));
            Assert.Contains("I weighed it", (string?)(await Json(await Post(sells, $"/api/couriers/{id}", new { op = "help", reason = "price", note = "I weighed it at 5 kg" })))["asked"], StringComparison.Ordinal);
            Assert.Single((await Get(sells, "/api/couriers"))["couriers"]!.AsArray());

            // its tax invoice says whose courier it is
            var paper = await sells.GetAsync(At($"/api/services/{paid["sale"]!["id"]}/invoice"));
            Assert.Equal("application/pdf", paper.Content.Headers.ContentType?.MediaType);

            // our team: the ones that need a hand, dealt with, and what goes on top
            using var staff = Client(host, await MemberAsync("c.support", "Sam", "support"), staff: true);
            using var money = Client(host, await MemberAsync("c.finance", "Fin", "finance"), staff: true);
            var page = await Get(staff, "/api/admin/couriers?show=trouble");
            Assert.Equal("true|1|help", $"{page["on"]}|{page["counts"]!["trouble"]}|{page["bookings"]![0]!["trouble"]}");
            Assert.Equal("10.30|R-", $"{(await Get(staff, $"/api/admin/couriers/{id}"))["cost"]}|{((string)(await Get(staff, $"/api/admin/couriers/{id}"))["reference"]!)[..2]}");
            Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(At("/api/admin/couriers/999999"))).StatusCode);
            Assert.Contains((await Get(staff, "/api/admin/queue?kind=courier"))["items"]!.AsArray(), (i) => (string?)i!["kind"] == "courier");
            Assert.Equal((HttpStatusCode.NotFound, "Which booking?"), await Refused(await Post(staff, "/api/admin/courier", new { @do = "dealt", note = "Asked them" })));
            Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("courierWhy")), await Refused(await Post(staff, "/api/admin/courier", new { bookingId = id, @do = "dealt", note = "ok" })));
            var dealt = await Json(await Post(staff, "/api/admin/courier", new { bookingId = id, @do = "dealt", note = "They're sending us the scale's photo" }));
            Assert.Equal(AdminActions.Word("courierDealt"), (string?)dealt["note"]);
            Assert.Equal("They're sending us the scale's photo", (string?)(await Get(sells, $"/api/couriers/{id}"))["answer"]);
            Assert.Equal($"bookingId:{id}", await Row("select target from admin_audit where action = 'courier' order by id desc limit 1"));
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(staff, "/api/admin/courier-settings", new { percent = 20 })).StatusCode);
            Assert.Equal((HttpStatusCode.BadRequest, "Enter from 7 to 50 per cent: any less, and a card payment can cost us more than we make."), await Refused(await Post(money, "/api/admin/courier-settings", new { percent = 2 })));
            Assert.Equal("20|2", (await Json(await Post(money, "/api/admin/courier-settings", new { percent = "20", least = 2 })))["page"] is { } set ? $"{set["percent"]}|{set["least"]}" : "");
            await Post(money, "/api/admin/courier-settings", new { on = false });
            Assert.Equal((HttpStatusCode.BadRequest, "Couriers can't be booked right now. Try again later."), await Refused(await Post(sells, "/api/couriers/prices", new { invoice, from = Yard, parcel = Box })));
            Assert.Equal(lot, (long)there["lot"]!);
        }
        finally
        {
            await OffAsync();
            await RunAsync(host);
        }
    }

    [Fact]
    public async Task ABuyerSendsACourierForWhatTheyWereToPickUp()
    {
        await OffAsync();
        var courier = new FakeCourier();
        using var host = With(courier);
        try
        {
            await RunAsync(host);
            var seller = await MemberAsync("p.seller", "Hal");
            var buyer = await MemberAsync("p.buyer");
            using var sells = Client(host, seller);
            using var buys = Client(host, buyer);
            var (_, unpaid) = await SoldAsync(host, seller, buyer, "Steel wheels, set of 4", "pickup", paid: false);
            Assert.Equal((HttpStatusCode.BadRequest, "You can send a courier once the seller has confirmed your payment."), await Refused(await buys.GetAsync(At($"/api/couriers/form?invoice={unpaid}"))));
            var (_, invoice) = await SoldAsync(host, seller, buyer, "Roof racks for a HiLux", "pickup");
            var form = await Get(buys, $"/api/couriers/form?invoice={invoice}");
            Assert.Equal("buyer|Hal Ship|Unit 4, 12 Sample Street|4 Home St", $"{form["role"]}|{form["from"]!["name"]}|{form["from"]!["line1"]}|{form["to"]!["line1"]}");
            var prices = await Json(await Post(buys, "/api/couriers/prices", new { invoice, to = new { suburb = "Toowoomba", state = "QLD", postcode = "4350" }, parcel = Box }));
            await TopUpAsync(buyer.Id, 20);
            var paid = await Json(await Post(buys, "/api/services", new
            {
                kind = "courier", method = "balance",
                booking = new
                {
                    quote = (string)prices["quote"]!, option = "swift", day = FakeCourier.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), agree = true, contents = "Roof racks",
                    // the seller's own street can't be changed here
                    from = new { name = "Somebody else", line1 = "1 Wrong St", phone = "0400 000 000" }, to = new { name = "Mel Ship", line1 = "9 Range Rd", phone = "0400 333 444" },
                },
            }));
            var id = (long)paid["courier"]!["id"]!;
            Assert.Equal("Hal Ship|Unit 4, 12 Sample Street|9 Range Rd", courier.Prepared.Single() is var o ? $"{o.From.Name}|{o.From.Line1}|{o.To.Line1}" : "");
            // the seller's told, sees it with the sale and has its label; the sale isn't marked as sent when it goes
            Assert.Equal("1", await Row("select count(*) from notifications where user_id = $1 and title like 'Your buyer''s sending a courier for the Roof racks%'", seller.Id));
            var seen = await Get(sells, $"/api/couriers/{id}");
            Assert.Equal("false|true", $"{seen["mine"]}|{seen["label"]}");
            Assert.Equal(HttpStatusCode.OK, (await sells.GetAsync(At($"/api/couriers/{id}/label"))).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Post(sells, $"/api/couriers/{id}", new { op = "cancel" })).StatusCode);

            // cancelled, once it's booked: asked of the company while they wait, and given back
            var off = await Json(await Post(buys, $"/api/couriers/{id}", new { op = "cancel" }));
            Assert.Equal("cancelled|Cancelled|refunded", $"{off["status"]}|{off["title"]}|{off["sale"]!["status"]}");
            Assert.Equal($"R-{(string)paid["courier"]!["ref"]!}", courier.Cancelled.Single());
            Assert.Equal("20.00", await BalanceAsync(buyer.Id));

            // something of their own, from anywhere to anywhere
            var own = await Json(await Post(buys, "/api/couriers/prices", new { from = new { suburb = "Paddington", state = "QLD", postcode = "4064" }, to = new { suburb = "Perth", state = "WA", postcode = "6000", business = true }, parcel = new { kind = "bag", length = 30, width = 20, height = 5, weight = 1.2 } }));
            Assert.Equal("other|20.24", $"{own["role"]}|{own["options"]![0]!["price"]}");
            Assert.True(courier.Asked.Last().To.Business);
            courier.Says = (_) => [];
            Assert.Equal((HttpStatusCode.UnprocessableEntity, "No courier will take that between those addresses. Check the size and weight, or try a freight company."),
                await Refused(await Post(buys, "/api/couriers/prices", new { from = new { suburb = "Paddington", state = "QLD", postcode = "4064" }, to = new { suburb = "Perth", state = "WA", postcode = "6000" }, parcel = Box })));
        }
        finally
        {
            await OffAsync();
            await RunAsync(host);
        }
    }

    [Fact]
    public async Task ItsBookedOnceNeverForMoreThanWasPaidAndGivenBackWhenItCant()
    {
        await OffAsync();
        var courier = new FakeCourier();
        var stripe = new FakeStripe();
        using var host = With(courier, stripe);
        try
        {
            await RunAsync(host);
            var who = await MemberAsync("o.sender");
            using var mine = Client(host, who);
            await TopUpAsync(who.Id, 100);
            async Task<object> Asked(string contents = "Roof racks")
            {
                var p = await Json(await Post(mine, "/api/couriers/prices", new { from = new { suburb = "Paddington", state = "QLD", postcode = "4064" }, to = new { suburb = "Toowoomba", state = "QLD", postcode = "4350" }, parcel = Box }));
                return new
                {
                    quote = (string)p["quote"]!, option = "swift", day = FakeCourier.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), agree = true, contents,
                    from = new { name = "Mel Ship", line1 = "4 Home St", phone = "0400 333 444" }, to = new { name = "Kit Range", line1 = "9 Range Rd", phone = "0400 555 666" },
                };
            }
            async Task<JsonObject> Buy() => await Json(await Post(mine, "/api/services", new { kind = "courier", method = "balance", booking = await Asked() }));

            // by card, on Stripe's own page: back to their couriers, booked once
            var page = await Json(await Post(mine, "/api/services", new { kind = "courier", method = "card", booking = await Asked() }));
            Assert.StartsWith("https://checkout.stripe.example/", (string?)page["url"], StringComparison.Ordinal);
            var sent = stripe.PaymentPages[^1];
            Assert.Equal("Courier booking|1180", $"{sent.Name}|{sent.AmountCents}");
            Assert.EndsWith($"/account/couriers?service={sent.Metadata["service_id"]}&session={{CHECKOUT_SESSION_ID}}", sent.SuccessUrl, StringComparison.Ordinal);
            Assert.EndsWith("/account/couriers/new", sent.CancelUrl, StringComparison.Ordinal);
            Assert.Empty(courier.Prepared);
            Assert.Empty((await Get(mine, "/api/couriers"))["couriers"]!.AsArray());
            stripe.Known["cs_courier_1"] = new(true, sent.Metadata, "pi_courier_1", 1180);
            var back = await Json(await Post(mine, "/api/services/confirm", new { sessionId = "cs_courier_1" }));
            Assert.Equal("booked|card", $"{back["courier"]!["status"]}|{back["sale"]!["how"]}");
            await Json(await Post(mine, "/api/services/confirm", new { sessionId = "cs_courier_1" }));
            await RunAsync(host);
            Assert.Single(courier.Confirmed);

            // its price has gone up since: never booked for more, and given back
            courier.Prepares = (o) => new($"R-{o.Ref}", 11.81m);
            var dearer = await Buy();
            Assert.Equal("failed|bad|refunded", $"{dearer["courier"]!["status"]}|{dearer["courier"]!["tone"]}|{dearer["sale"]!["status"]}");
            Assert.StartsWith("Its price has gone up since you paid.", (string?)dearer["courier"]!["problem"], StringComparison.Ordinal);
            Assert.Single(courier.Confirmed);
            Assert.Equal("100.00", await BalanceAsync(who.Id));
            // they won't take it
            courier.Prepares = (_) => throw new CourierRefusedException("The courier won't take that");
            Assert.Equal("failed|Not booked|The courier won't take that. What you paid is going back the way you paid it.", (await Buy())["courier"] is { } no ? $"{no["status"]}|{no["title"]}|{no["line"]}" : "");
            Assert.Equal("100.00", await BalanceAsync(who.Id));

            // no answer after they'd prepared it: it's asked where it is before anything's booked again, so it's only booked once
            courier.Prepares = null;
            courier.Confirming = new HttpRequestException("Gone away");
            var slow = await Buy();
            var id = (long)slow["courier"]!["id"]!;
            var reference = $"R-{(string)slow["courier"]!["ref"]!}";
            Assert.Equal("waiting|Booking your courier", $"{slow["courier"]!["status"]}|{slow["courier"]!["title"]}");
            courier.News[reference] = new("booked", "SW55");
            courier.Confirming = null;
            var confirmed = courier.Confirmed.Count;
            await api.Database.RunAsync("update courier_bookings set next_at = now() where id = $1", id);
            await RunAsync(host);
            Assert.Equal("booked|SW55", (await Get(mine, $"/api/couriers/{id}")) is { } b ? $"{b["status"]}|{b["number"]}" : "");
            Assert.Equal(confirmed, courier.Confirmed.Count);

            // they change their mind before it's booked: it never is, though the company had it ready
            courier.Confirming = new HttpRequestException("Gone away");
            var changed = (long)(await Buy())["courier"]!["id"]!;
            courier.Confirming = null;
            var off = await Json(await Post(mine, $"/api/couriers/{changed}", new { op = "cancel" }));
            Assert.Equal("cancelled|refunded", $"{off["status"]}|{off["sale"]!["status"]}");
            Assert.Equal(confirmed + 1, courier.Confirmed.Count);

            // too late: it's kept, and they're told
            courier.Cancels = (_, _) => false;
            var kept = await Json(await Post(mine, $"/api/couriers/{id}", new { op = "cancel" }));
            Assert.Equal("booked|true", $"{kept["status"]}|{kept["can_cancel"]}");
            Assert.Equal("1", await Row("select count(*) from notifications where user_id = $1 and title = 'It was too late to cancel the courier'", who.Id));

            // nobody answers at all: five tries, then it's given back
            courier.Confirming = new HttpRequestException("Gone away");
            var never = (long)(await Buy())["courier"]!["id"]!;
            for (var n = 0; n < 4; n++)
            {
                await api.Database.RunAsync("update courier_bookings set next_at = now() where id = $1", never);
                await RunAsync(host);
            }
            Assert.Equal("failed|refunded", (await Get(mine, $"/api/couriers/{never}")) is { } f ? $"{f["status"]}|{f["sale"]!["status"]}" : "");
        }
        finally
        {
            await OffAsync();
            await RunAsync(host);
        }
    }

    [Fact]
    public async Task ASaleThatsCancelledTakesItsCourierWithIt()
    {
        await OffAsync();
        var courier = new FakeCourier();
        using var host = With(courier);
        try
        {
            await RunAsync(host);
            var seller = await MemberAsync("off.seller", "Hal");
            var buyer = await MemberAsync("off.buyer");
            using var sells = Client(host, seller);
            using var buys = Client(host, buyer);
            var (_, invoice) = await SoldAsync(host, seller, buyer, "Brembo brake calipers, front pair");
            await TopUpAsync(seller.Id, 100);
            var from = new { name = "Hal Ship", line1 = "12 Sample Street", suburb = "Eagle Farm", state = "QLD", postcode = "4009", phone = "0491 570 156" };
            var q = await Json(await Post(sells, "/api/couriers/prices", new { invoice, from, to = new { }, parcel = Box }));
            var booked = await Json(await Post(sells, "/api/services", new { kind = "courier", method = "balance", booking = new { quote = (string)q["quote"]!, option = "swift", day = FakeCourier.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                from, contents = "Brake calipers", agree = true } }));
            var id = (long)booked["courier"]!["id"]!;
            Assert.Equal("booked", (string?)booked["courier"]!["status"]);

            // the seller's sale says who's coming, and the reminder to send it waits for them
            var mine = (await Get(sells, "/api/seller/listings"))["listings"]!.AsArray().SelectMany((l) => l!["sales"] as JsonArray ?? []).First((x) => (string?)x!["invoice"] == invoice)!["sale"]!;
            Assert.StartsWith("Swift Couriers picks it up on ", (string?)mine["courier"]!["line"], StringComparison.Ordinal);
            Assert.False((bool)mine["courier"]!["missed"]!);

            // a week on and still not sent: the buyer cancels it, and the courier company's asked to on the clock's next go
            await api.Database.RunAsync("update invoices set send_by = current_date - 20, balance_paid_at = now() - interval '20 days' where id = $1::uuid", invoice);
            Assert.Equal(HttpStatusCode.OK, (await Post(buys, "/api/purchase", new { action = "cancel", invoiceId = invoice })).StatusCode);
            var had = await MoneyAsync(seller.Id);
            Assert.Equal("Cancelling|true", $"{(await Get(sells, $"/api/couriers/{id}"))["title"]}|{(await Get(sells, $"/api/couriers/{id}"))["cancelling"]}");
            Assert.Empty(courier.Cancelled);
            await RunAsync(host);
            Assert.Single(courier.Cancelled);
            Assert.Equal("cancelled|The sale was cancelled. What you paid is going back the way you paid it.", (await Get(sells, $"/api/couriers/{id}")) is { } b ? $"{b["status"]}|{b["line"]}" : "");
            Assert.Equal(had + 11.80m, await MoneyAsync(seller.Id));
            Assert.Equal("1", await Row("select count(*) from notifications where user_id = $1 and title = 'We''re cancelling your courier'", seller.Id));
        }
        finally
        {
            await OffAsync();
            await RunAsync(host);
        }
    }

    /// <summary>What Transdirect is sent, and answers with, by its guide.</summary>
    private sealed class Transdirect : HttpMessageHandler, IHttpClientFactory
    {
        public List<(string What, JsonNode? Body, string? Key)> Sent { get; } = [];
        public Dictionary<string, (int Status, string Body)> Says { get; } = new(StringComparer.Ordinal);

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var what = $"{request.Method} {request.RequestUri!.AbsolutePath["/api/v5/".Length..]}";
            var body = request.Content is null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(cancellationToken));
            Sent.Add((what, body, request.Headers.TryGetValues("api-key", out var k) ? k.Single() : null));
            var (status, said) = Says.TryGetValue(what, out var s) ? s : (404, """{"error":"not_found"}""");
            return new((HttpStatusCode)status) { Content = new StringContent(said, Encoding.UTF8, "application/json") };
        }
    }

    [Fact]
    public async Task TransdirectIsAskedAndReadAsItsGuideSays()
    {
        const string Quotes = """
            {"id": 7001, "status_code": "new", "quotes": {
              "aramex": {"total": 14.62, "fee": 0.5, "service": "road", "transit": {"type": "business_days", "min_days": 1, "max_days": 3}, "pickup_dates": ["2027-01-05", "2027-01-06"], "pickup_time": {"from": "09:00", "to": "16:00"}},
              "tnt_overnight": {"total": "31.10", "service": "express", "transit": {"type": "overnight"}, "pickup_dates": ["2027-01-05"], "pickup_time": {"from": "12:00", "to": "17:00"}},
              "broken": {"total": 0}, "odd": null}, "quote_errors": [{"courier": "allied", "code": "no_service"}]}
            """;
        var http = new Transdirect();
        var td = new TransdirectCourier(http, Options.Create(new CourierOptions { Supplier = "transdirect", ApiKey = "a-key" }), Options.Create(new SiteOptions { SupportEmail = "help@example.com" }));
        Assert.True(td.Ready);
        Assert.False(new TransdirectCourier(http, Options.Create(new CourierOptions()), Options.Create(new SiteOptions())).Ready);
        // its practice mode sends nobody, so it's never sold for real money
        TransdirectCourier Practice(bool real) => new(http, Options.Create(new CourierOptions { Supplier = "transdirect", ApiKey = "a-key", Demo = true, RealMoney = real }), Options.Create(new SiteOptions()));
        Assert.True(Practice(false).Ready);
        Assert.False(Practice(true).Ready);
        Assert.Equal("Transdirect (practice)", Practice(true).Name);
        var from = new CourierSpot("Eagle Farm", "QLD", "4009", true);
        var to = new CourierSpot("Paddington", "QLD", "4064", false);
        var parcel = new CourierParcel("box", 40, 30, 20, 5.5, 2);

        http.Says["POST quotes"] = (201, Quotes);
        var prices = await td.PricesAsync(new(from, to, parcel));
        Assert.Equal("aramex|Aramex|road|14.62|1-3|2027-01-05,2027-01-06|09:00-16:00", $"{prices[0].Key}|{prices[0].Carrier}|{prices[0].Service}|{prices[0].Cost.ToString(CultureInfo.InvariantCulture)}|{prices[0].DaysFrom}-{prices[0].DaysTo}|{string.Join(",", prices[0].Pickup.Select((d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)))}|{prices[0].From}-{prices[0].To}");
        Assert.Equal("Tnt Overnight|31.1|1-1", $"{prices[1].Carrier}|{prices[1].Cost.ToString(CultureInfo.InvariantCulture)}|{prices[1].DaysFrom}-{prices[1].DaysTo}");
        Assert.Equal(2, prices.Count);
        var (_, asked, key) = http.Sent.Single();
        Assert.Equal("a-key", key);
        // a price is asked for with a suburb and a parcel, and nobody's name
        Assert.Equal("""{"sender":{"suburb":"EAGLE FARM","postcode":"4009","state":"QLD","country":"AU","type":"business"},"receiver":{"suburb":"PADDINGTON","postcode":"4064","state":"QLD","country":"AU","type":"residential"},"items":[{"description":"Carton","weight":5.5,"length":40,"width":30,"height":20,"quantity":2}],"declared_value":0,"include_warranty":false}""", asked!.ToJsonString());
        http.Says["POST quotes"] = (400, """{"error":"invalid_suburb"}""");
        Assert.Empty(await td.PricesAsync(new(from, to, parcel)));
        foreach (var down in (int[])[401, 402, 403, 429, 500, 503])
        {
            http.Says["POST quotes"] = (down, """{"error":"no"}""");
            await Assert.ThrowsAsync<HttpRequestException>(() => td.PricesAsync(new(from, to, parcel)));
        }

        // booked in two steps, on our credit account, with our email address at both ends and never theirs
        http.Says["POST quotes"] = (201, Quotes);
        http.Says["PATCH bookings/7001"] = (200, "{}");
        var order = new CourierOrder("CB-00012", "aramex", new(2027, 1, 5), "09:00", "16:00", new("Hal Ship", "Hal's Parts", "12 Sample Street", "Unit 4", "0400111222", from), new("Mel Ship", null, "12 Example St", null, "0400333444", to), parcel, "Brake calipers", "By the roller door");
        http.Sent.Clear();
        Assert.Equal(new CourierReady("7001", 14.62m), await td.PrepareAsync(order));
        var made = http.Sent[0].Body!;
        Assert.Equal("Hal Ship|Hal's Parts|Unit 4, 12 Sample Street|0400111222|help@example.com|help@example.com|CB-00012|Brake calipers",
            $"{made["sender"]!["name"]}|{made["sender"]!["company_name"]}|{made["sender"]!["address"]}|{made["sender"]!["phone"]}|{made["sender"]!["email"]}|{made["receiver"]!["email"]}|{made["customer_reference"]}|{made["goods_description"]}");
        Assert.Equal("By the roller door", (string?)http.Sent[1].Body!["instructions"]!["pickup"]);
        await Assert.ThrowsAsync<CourierRefusedException>(() => td.PrepareAsync(order with { Key = "allied" }));
        await Assert.ThrowsAsync<CourierRefusedException>(() => td.PrepareAsync(order with { Day = new(2027, 1, 9) }));
        http.Says["POST bookings/7001/confirm"] = (204, "");
        http.Sent.Clear();
        await td.ConfirmAsync("7001", order);
        Assert.Equal("""{"courier":"aramex","pickup_date":"2027-01-05","payment_method":"credit"}""", http.Sent.Single().Body!.ToJsonString());
        http.Says["POST bookings/7001/confirm"] = (422, """{"error":"cant_send"}""");
        Assert.Equal("The courier won't take that", (await Assert.ThrowsAsync<CourierRefusedException>(() => td.ConfirmAsync("7001", order))).Message);
        http.Says["POST bookings/7001/confirm"] = (402, """{"error":"no_credit"}""");
        await Assert.ThrowsAsync<HttpRequestException>(() => td.ConfirmAsync("7001", order));

        // where it is
        async Task<string> News(string booking, string? tracking = null)
        {
            http.Says["GET bookings/7001"] = (200, booking);
            if (tracking is null) http.Says.Remove("GET tracking/7001");
            else http.Says["GET tracking/7001"] = (200, tracking);
            var n = await td.NewsAsync("7001");
            return $"{n.State}|{n.Number}|{n.Said}|{n.Events?.Count}|{n.Extra?.ToString(CultureInfo.InvariantCulture)}|{n.ExtraWhy}";
        }
        Assert.Equal("draft|||||", await News("""{"status_code": "new"}"""));
        Assert.Equal("booked|||||", await News("""{"status_code": "sending_to_courier", "connote": null}"""));
        Assert.Equal("booked|ARX1||||", await News("""{"status_code": "confirmed", "connote": "ARX1"}"""));
        Assert.Equal("cancelled|ARX1||||", await News("""{"status_code": "cancelled_refund", "connote": "ARX1"}"""));
        const string Track = """{"state": "in_transit", "headline": "On its way", "summary": "It left Brisbane", "items": [{"events": [{"description": "Picked up", "occurredAt": "2027-01-05T03:10:00Z"}, {"description": "Left Brisbane", "occurredAt": "2027-01-05T09:00:00Z"}]}]}""";
        Assert.Equal("moving|ARX1|On its way|2|3.4|Re-weighed", await News("""{"status_code": "confirmed", "connote": "ARX1", "additional_charges": [{"amount": 3.4, "reason": "Re-weighed"}]}""", Track));
        Assert.Equal("problem|ARX1|Nobody was home|0|12.5|", await News("""{"status_code": "confirmed", "connote": "ARX1", "additional_charges": 12.5}""", """{"state": "attention", "headline": "Needs attention", "summary": "Nobody was home", "items": []}"""));
        Assert.Equal("delivered|ARX1|Delivered|0||", await News("""{"status_code": "confirmed", "connote": "ARX1"}""", """{"state": "delivered", "headline": "Delivered"}"""));

        // cancelled at once, or looked at by them
        http.Says["GET bookings/7001"] = (200, """{"status_code": "confirmed", "connote": "ARX1"}""");
        http.Says["POST bookings/7001/cancel"] = (200, """{"cancelled": true}""");
        Assert.True(await td.CancelAsync("7001", "Changed my mind", false));
        http.Says["POST bookings/7001/cancel"] = (200, """{"cancelled": false}""");
        Assert.Null(await td.CancelAsync("7001", "Changed my mind", false));
        http.Sent.Clear();
        Assert.Null(await td.CancelAsync("7001", "Changed my mind", true));
        Assert.Equal("GET bookings/7001", http.Sent.Single().What);
        http.Says["GET bookings/7001"] = (200, """{"status_code": "cancelled"}""");
        Assert.True(await td.CancelAsync("7001", "Changed my mind", true));
        http.Says["GET bookings/7001/label"] = (409, """{"error":"label_not_ready"}""");
        Assert.Null(await td.LabelAsync("7001"));
        http.Says["GET bookings/7001/label"] = (200, "%PDF-1.4 label");
        Assert.NotNull(await td.LabelAsync("7001"));
        http.Says["GET bookings/7001/label"] = (200, "<html>");
        Assert.Null(await td.LabelAsync("7001"));
    }
}
