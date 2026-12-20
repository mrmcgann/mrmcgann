using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Dealer packages (migration 75): a store's plan chosen while no month is running, paid for by the month at the plan's
/// price, changed while paying (dearer now through Stripe, cheaper with the next month), the listings it covers in the
/// plan picker, a part of a month from Stripe's webhook, and the prices for the apps.
/// </summary>
[Collection("api")]
public sealed class DealerPackageApiTests(ApiFactory api)
{
    private const string WebhookSecret = "whsec_test_dealers";
    private static int mobiles;

    private async Task<Guid> DealerAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Dee', last_name = 'Dealer', mobile = $2, mobile_verified = true,
              company_name = 'Dee Motors Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 700000:D6}");
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    /// <summary>A store set up and approved, its dealer licence checked (or not).</summary>
    private async Task<long> StoreAsync(HttpClient client, string name, bool cleared = true)
    {
        var slug = "dee-" + Guid.NewGuid().ToString("N")[..10];
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug, name, dealer_licence = "3401111", dealer_licence_state = "QLD" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", id);
        if (cleared) await api.Database.RunAsync("update store_private set licence_checked_at = now() where store_id = $1", id);
        return id;
    }

    /// <summary>A draft of the dealer's, ready to list (a car with an asking price).</summary>
    private async Task<long> DraftAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
              vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status, asking_price)
            values ($1, 'draft', '2019 Toyota Corolla', 'cars', 'hatch', 2019, 'Toyota', 'Corolla', 'QLD', 'Rocklea', '4106', 18000, now() + interval '30 days',
              'unregistered', 'classified', $2, 'JTDKB000000' || lpad($1::text, 6, '0'), now(), 'none', 'drives', false, listing_check_keys(), 60000, 'inc', 18000)
            """, id, seller);
        await api.Database.RunAsync("insert into lot_private (lot_id, ownership_checked_at, seller_address) values ($1, now(), '1 Sample Street, Rocklea QLD 4106')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Dee', '{}', '{}')", id, seller);
        return id;
    }

    [Fact]
    public async Task APackageIsChosenPaidForChangedAndCoversListings()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await DealerAsync("dealer-test@example.com");
        var client = Signed(testMode.CreateClient(), owner, "dealer-test@example.com");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(testMode.CreateClient(), "/api/stores/plan", new { plan = "premium", limit = 20 })).StatusCode);
        Assert.Equal(Words("no_store"), await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 20 })));

        // a level only once our team has cleared the business; one of the five, 10 to 500 listings
        var uncleared = Signed(testMode.CreateClient(), await DealerAsync("dealer-uncleared@example.com"), "dealer-uncleared@example.com");
        await StoreAsync(uncleared, "Uncleared Motors", cleared: false);
        Assert.Equal(Words("plan_dealer"), await ErrorOf(await Post(uncleared, "/api/stores/plan", new { plan = "premium", limit = 20 })));
        var id = await StoreAsync(client, "Dee Motors");
        Assert.Equal(Words("plan_unknown"), await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "gold", limit = 20 })));
        Assert.Equal("A package covers from 10 to 500 listings at once.", await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 5 })));
        Assert.Equal("A package covers from 10 to 500 listings at once.", await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 10.5 })));
        var dry = await Json(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 20, dry = true }));
        Assert.Equal(("set", 3256d), ((string?)dry["when"], (double)dry["price"]!));
        Assert.Equal("store", (string?)await api.Database.RunAsync("select plan from store_private where store_id = $1", id));
        var set = await Json(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 20 }));
        Assert.Equal(("set", "premium", 20, 3256d), ((string?)set["when"], (string?)set["plan"], (int)set["limit"]!, (double)set["price"]!));

        // Your store shows the plan, the prices and how many it covers
        var mine = await Json(await client.GetAsync(new Uri("/api/account/store", UriKind.Relative)));
        Assert.Equal(("premium", 20, true), ((string?)mine["private"]!["plan"], (int)mine["private"]!["listing_limit"]!, (bool)mine["private"]!["cleared"]!));
        Assert.Equal((162.8, 10, 500, 0), ((double)mine["dealer"]!["packages"]!["premium"]!, (int)mine["dealer"]!["limits"]!["min"]!, (int)mine["dealer"]!["limits"]!["max"]!,
            (int)mine["dealer"]!["used"]!));

        // the first month at the plan's price, with no setup
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal("3256.00|0.00|premium|20|f", (string?)await api.Database.RunAsync(
            "select concat_ws('|', amount, coalesce(setup::text, ''), plan, listing_limit, case when part then 't' else 'f' end) from store_payments where store_id = $1", id));
        Assert.Equal(Words("plan_same"), await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "premium", limit = 20 })));

        // dearer starts now: the rest of the month recorded as a part of a month (test mode, as Stripe charges it)
        var up = await Json(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 30, dry = true }));
        Assert.Equal(("now", 7029d, 3256d, 0), ((string?)up["when"], (double)up["price"]!, (double)up["from_price"]!, (int)up["used"]!));
        Assert.EndsWith("Z", (string?)up["until"], StringComparison.Ordinal);
        Assert.Equal("now", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 30 })))["when"]);
        Assert.Equal("ultimate|30|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', plan, listing_limit, case when part then 't' else 'f' end) from store_payments where store_id = $1 and part", id));
        var partId = (long)(await api.Database.RunAsync("select id from store_payments where store_id = $1 and part", id))!;
        var pdf = await client.GetAsync(new Uri($"/api/stores/invoice/{partId}", UriKind.Relative));
        Assert.Equal("application/pdf", pdf.Content.Headers.ContentType?.MediaType);

        // cheaper waits for the next month; the plan it has takes the change back
        var down = await Json(await Post(client, "/api/stores/plan", new { plan = "lite", limit = 10 }));
        Assert.Equal(("next", 473d), ((string?)down["when"], (double)down["price"]!));
        mine = await Json(await client.GetAsync(new Uri("/api/account/store", UriKind.Relative)));
        Assert.Equal(("ultimate", "lite", 10), ((string?)mine["private"]!["plan"], (string?)mine["private"]!["next_plan"], (int)mine["private"]!["next_limit"]!));
        Assert.Equal("kept", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 30 })))["when"]);
        Assert.Equal("", (string?)await api.Database.RunAsync("select coalesce(next_plan, '') from store_private where store_id = $1", id));

        // a listing it covers: the plan picker says so, with nothing to pay for its options
        var lot = await DraftAsync(owner);
        var picker = await Json(await client.GetAsync(new Uri($"/api/listing-fee?lotId={lot}", UriKind.Relative)));
        Assert.Equal(("ultimate", true, 0, 30), ((string?)picker["covered"]!["tier"], (bool)picker["covered"]!["now"]!, (int)picker["covered"]!["used"]!, (int)picker["covered"]!["limit"]!));
        Assert.Equal("premium", (string?)picker["current"]!["package"]);
        Assert.Equal((double)picker["packagePrices"]!["premium"]!, (double)picker["paid"]!);

        // the apps get the prices
        var config = await Json(await testMode.CreateClient().GetAsync(new Uri("/api/app/config", UriKind.Relative)));
        Assert.Equal((234.3, 500), ((double)config["prices"]!["dealer_packages"]!["ultimate"]!, (int)config["prices"]!["dealer_limits"]!["max"]!));
    }

    [Fact]
    public async Task StripeHasTheNewPriceBeforeThePlanChanges()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.UseSetting("Stripe:WebhookSecret", WebhookSecret)
            .ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var owner = await DealerAsync("dealer-stripe@example.com");
        var client = Signed(withStripe.CreateClient(), owner, "dealer-stripe@example.com");
        var id = await StoreAsync(client, "Dee Motors");
        await Post(client, "/api/stores/plan", new { plan = "premium", limit = 20 });

        // its first month on Stripe's own page, named for the plan, with no setup
        Assert.StartsWith("https://checkout.stripe.example/", (string?)(await Json(await Post(client, "/api/stores/subscribe", new { })))["url"], StringComparison.Ordinal);
        var page = stripe.SubscriptionPages.Single();
        Assert.Equal([("Tyrebiter Premium dealer package: Dee Motors", 325600L, true)], page.Lines.Select((l) => (l.Name, l.AmountCents, l.Monthly)));
        Assert.Equal("Up to 20 listings at once with no listing fee, and your store page, by the month. Includes GST.", page.Lines[0].Description);
        Assert.Matches($"^store-{id}-premium-20-[0-9]+$", page.IdempotencyKey);
        var sub = $"sub_dealer_{id}";
        await api.Database.RunAsync("select record_store_payment($1, 3256, $2, now(), now() + interval '30 days', 'cus_dealer', $3)", id, $"in_dealer_{id}", sub);
        stripe.Items[sub] = new("si_dealer", "prod_dealer", 325600);

        // dearer: Stripe charges the rest of the month first; only then is the plan changed
        Assert.Equal("now", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 30 })))["when"]);
        Assert.Equal(("si_dealer", 702900L, "Tyrebiter Ultimate dealer package: Dee Motors", true), (stripe.PriceChanges[^1].Item.ItemId, stripe.PriceChanges[^1].Cents,
            stripe.PriceChanges[^1].Name, stripe.PriceChanges[^1].Now));
        Assert.Equal("ultimate|30", (string?)await api.Database.RunAsync("select concat_ws('|', plan, listing_limit) from store_private where store_id = $1", id));

        // cheaper: Stripe's price from the next month, nothing charged now
        Assert.Equal("next", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "lite", limit = 10 })))["when"]);
        Assert.Equal((47300L, false), (stripe.PriceChanges[^1].Cents, stripe.PriceChanges[^1].Now));

        // dearer again with that waiting: Stripe back to the month paid for first, then the difference from it
        var before = stripe.PriceChanges.Count;
        Assert.Equal("now", (string?)(await Json(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 40 })))["when"]);
        Assert.Equal([(702900L, false), (937200L, true)], stripe.PriceChanges.Skip(before).Select((c) => (c.Cents, c.Now)));
        Assert.EndsWith("-back", stripe.PriceChanges[before].Key, StringComparison.Ordinal);
        Assert.Equal("ultimate|40|", (string?)await api.Database.RunAsync(
            "select concat_ws('|', plan, listing_limit, coalesce(next_plan, '')) from store_private where store_id = $1", id));

        // the card doesn't pay the rest of the month: nothing changes
        stripe.Declines = true;
        Assert.Equal(Dealers.Words("declined"), await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 50 })));
        Assert.Equal("40", (string?)await api.Database.RunAsync("select listing_limit::text from store_private where store_id = $1", id));
        stripe.Declines = false;
        stripe.Items.Remove(sub);
        Assert.Equal(Dealers.Words("stripeFailed"), await ErrorOf(await Post(client, "/api/stores/plan", new { plan = "ultimate", limit = 50 })));

        // Stripe's invoice for the rest of a month is kept as a part of one
        var start = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var ev = new JsonObject
        {
            ["id"] = $"evt_dealer_{id}", ["type"] = "invoice.paid",
            ["data"] = new JsonObject
            {
                ["object"] = new JsonObject
                {
                    ["id"] = $"in_dealer_part_{id}", ["object"] = "invoice", ["amount_paid"] = 120055, ["billing_reason"] = "subscription_update", ["customer"] = "cus_dealer",
                    ["parent"] = new JsonObject { ["subscription_details"] = new JsonObject { ["subscription"] = sub, ["metadata"] = new JsonObject { ["kind"] = "store", ["store_id"] = id.ToString(CultureInfo.InvariantCulture) } } },
                    ["lines"] = new JsonObject
                    {
                        ["data"] = new JsonArray(new JsonObject
                        {
                            ["amount"] = 120055, ["period"] = new JsonObject { ["start"] = start, ["end"] = start + (20 * 86400) },
                            ["parent"] = new JsonObject { ["subscription_item_details"] = new JsonObject { ["proration"] = true } },
                        }),
                    },
                },
            },
        };
        var body = ev.ToJsonString();
        var t = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes($"{t}.{body}"));
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/stripe/webhook", UriKind.Relative)) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Add("Stripe-Signature", $"t={t},v1={Convert.ToHexStringLower(mac)}");
        Assert.Equal(HttpStatusCode.OK, (await withStripe.CreateClient().SendAsync(req)).StatusCode);
        Assert.Equal("1200.55|ultimate|40|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', amount, plan, listing_limit, case when part then 't' else 'f' end) from store_payments where stripe_invoice = $1", $"in_dealer_part_{id}"));
    }
}
