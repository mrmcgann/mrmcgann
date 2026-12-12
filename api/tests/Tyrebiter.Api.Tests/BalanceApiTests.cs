using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The balance: top-ups (card, PayID, bank), coming back from Stripe, and withdrawals, against the real database.</summary>
[Collection("api")]
public sealed class BalanceApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bo', last_name = 'Balance', mobile = $2, mobile_verified = true,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 600000:D6}");
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, object body) => client.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), body);

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    /// <summary>Stands in for Stripe: records what's asked, and answers with the payments set up beforehand.</summary>
    private sealed class FakeStripe : IPayments
    {
        public readonly List<(TopupCharge Charge, string Success, string Cancel)> Pages = [];
        public readonly List<TopupCharge> Sheets = [];
        public readonly Dictionary<string, PaymentFacts> Known = [];
        public bool Ready => true;

        public Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl)
        {
            Pages.Add((t, successUrl, cancelUrl));
            return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_{t.TopupId}");
        }

        public Task<string?> TopupSheetAsync(TopupCharge t)
        {
            Sheets.Add(t);
            return Task.FromResult<string?>($"pi_test_{t.TopupId}_secret_x");
        }

        public Task<PaymentFacts?> CheckoutAsync(string sessionId) => Task.FromResult(Known.GetValueOrDefault(sessionId));

        public Task<PaymentFacts?> IntentAsync(string intentId) => Task.FromResult(Known.GetValueOrDefault(intentId));
    }

    [Fact]
    public async Task TheBalanceAndItsChecks()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/balance", UriKind.Relative))).StatusCode);
        var id = await MemberAsync("bo.balance@example.com");
        var client = api.MemberClient(id, "bo.balance@example.com");
        var mine = await Json(await client.GetAsync(new Uri("/api/balance", UriKind.Relative)));
        Assert.Equal(0m, (decimal)mine["balance"]!);

        Assert.Equal("Unknown request.", await ErrorOf(await Post(client, new { op = "nothing" })));
        Assert.Equal("Enter how much to top up.", await ErrorOf(await Post(client, new { op = "topup", amount = "lots" })));
        Assert.Equal(Words("topup_min:10"), await ErrorOf(await Post(client, new { op = "topup", amount = "$5", method = "bank" })));
        Assert.Equal(Words("bad_method"), await ErrorOf(await Post(client, new { op = "topup", amount = 20, method = "cash" })));

        // a bank transfer: the reference to quote, and $1.25 on $50
        var res = await Post(client, new { op = "topup", amount = "$50.00", method = "bank" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var topup = (await Json(res))["topup"]!;
        Assert.Equal(50m, (decimal)topup["amount"]!);
        Assert.Equal(51.25m, (decimal)topup["total"]!);
        Assert.Matches("^TU[0-9]{7}$", (string)topup["reference"]!);
        res = await Post(client, new { op = "cancel-topup", id = (long)topup["id"]! });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);

        // a card without Stripe on the live site: said plainly, not as "something went wrong"
        Assert.Equal("Card top-ups aren't set up yet. Use PayID or a bank transfer.", await ErrorOf(await Post(client, new { op = "topup", amount = 20 })));
    }

    [Fact]
    public async Task TestModeTopsUpAtOnceThenWithdrawals()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var id = await MemberAsync("wes.withdraws@example.com");
        var client = Signed(testMode.CreateClient(), id, "wes.withdraws@example.com");
        var res = await Post(client, new { op = "topup", amount = 50, method = "card" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["paid"]!);
        Assert.NotNull(await api.Database.RunAsync("select authenticated_at from profiles where id = $1", id));
        Assert.Equal(50m, (decimal)(await Json(await client.GetAsync(new Uri("/api/balance", UriKind.Relative))))["balance"]!);

        Assert.Equal("Enter the name on the bank account.", await ErrorOf(await Post(client, new { op = "withdraw", amount = 20, name = " W ", bsb = "123456", account = "12345678" })));
        Assert.Equal("A BSB is 6 digits.", await ErrorOf(await Post(client, new { op = "withdraw", amount = 20, name = "Wes Withdraws", bsb = "12-345", account = "12345678" })));
        Assert.Equal("Check the account number (5 to 10 digits).", await ErrorOf(await Post(client, new { op = "withdraw", amount = 20, name = "Wes Withdraws", bsb = "123-456", account = "1234" })));
        res = await Post(client, new { op = "withdraw", amount = "20", name = " Wes Withdraws ", bsb = "123-456", account = "1234 5678" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var withdrawal = (await Json(res))["withdrawal"]!;
        Assert.Equal(15.9m, (decimal)withdrawal["payout"]!);
        Assert.Equal("123456|12345678|Wes Withdraws", (string?)(await api.Database.RunAsync("select bsb || '|' || account_number || '|' || account_name from balance_withdrawals where user_id = $1", id)));
        Assert.Equal(Words("withdrawal_open"), await ErrorOf(await Post(client, new { op = "withdraw", amount = 10, name = "Wes Withdraws", bsb = "123456", account = "12345678" })));
        res = await Post(client, new { op = "cancel-withdrawal", id = (long)withdrawal["id"]! });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(50m, (decimal)(await Json(await client.GetAsync(new Uri("/api/balance", UriKind.Relative))))["balance"]!);
    }

    [Fact]
    public async Task CardTopUpsGoThroughStripe()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var id = await MemberAsync("cara.cards@example.com");
        var client = Signed(withStripe.CreateClient(), id, "cara.cards@example.com");

        // Stripe's page, coming back to where they were (a path on our site only)
        var res = await Post(client, new { op = "topup", amount = 20, back = "/sell/new?step=4" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Json(res);
        var topupId = (long)body["topup"]!["id"]!;
        Assert.Equal($"https://checkout.stripe.example/c/pay/cs_test_{topupId}", (string?)body["url"]);
        var page = Assert.Single(stripe.Pages);
        Assert.Equal($"https://tyrebiter.com.au/sell/new?step=4&topup={topupId}&session={{CHECKOUT_SESSION_ID}}", page.Success);
        Assert.Equal("https://tyrebiter.com.au/sell/new?step=4", page.Cancel);
        Assert.Equal((20m, 1m, 21m, "cara.cards@example.com"), (page.Charge.Amount, page.Charge.Fee, page.Charge.Total, page.Charge.Email));
        await Post(client, new { op = "topup", amount = 20, back = "//evil.example/steal" });
        Assert.StartsWith("https://tyrebiter.com.au/account/balance?topup=", stripe.Pages[1].Success, StringComparison.Ordinal);

        // the app's card sheet
        res = await Post(client, new { op = "topup", amount = 30, sheet = true });
        Assert.StartsWith("pi_test_", (string?)(await Json(res))["clientSecret"], StringComparison.Ordinal);

        // back from Stripe: recorded once it's paid, theirs and a top-up
        var meta = new Dictionary<string, string> { ["kind"] = "topup", ["topup_id"] = topupId.ToString(CultureInfo.InvariantCulture), ["user_id"] = id.ToString() };
        stripe.Known["cs_test_unpaid"] = new(false, meta, "pi_unpaid", 2100);
        stripe.Known["cs_test_someone_else"] = new(true, new Dictionary<string, string>(meta) { ["user_id"] = Guid.NewGuid().ToString() }, "pi_other", 2100);
        stripe.Known["cs_test_paid"] = new(true, meta, "pi_paid_1", 2100);
        foreach (var (session, ok) in new[] { ("cs_test_unpaid", false), ("cs_test_someone_else", false), ("not a session", false), ("cs_test_paid", true), ("cs_test_paid", true) })
            Assert.Equal(ok, (bool)(await Json(await Post(client, new { op = "confirm", sessionId = session })))["ok"]!);
        Assert.Equal(20m, (decimal)(await Json(await client.GetAsync(new Uri("/api/balance", UriKind.Relative))))["balance"]!);
        Assert.NotNull(await api.Database.RunAsync("select authenticated_at from profiles where id = $1", id));

        // the card sheet's payment, the same way
        var sheetTopup = stripe.Sheets.Single().TopupId;
        stripe.Known["pi_sheet_1"] = new(true, new Dictionary<string, string>(meta) { ["topup_id"] = sheetTopup.ToString(CultureInfo.InvariantCulture) }, "pi_sheet_1", 3100);
        Assert.True((bool)(await Json(await Post(client, new { op = "confirm-intent", intentId = "pi_sheet_1" })))["ok"]!);
        Assert.Equal(50m, (decimal)(await Json(await client.GetAsync(new Uri("/api/balance", UriKind.Relative))))["balance"]!);
    }
}
