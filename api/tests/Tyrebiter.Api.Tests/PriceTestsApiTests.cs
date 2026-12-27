using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Price tests (migration 145), the reference site's way: staff try a listing's package or promotion at another price with some
/// members chosen at random (checked first, then planned), the test group sees and pays its own price in the plan picker
/// with the usual one beside it, everyone else the usual price, staff see what came of it side by side, and stopping it
/// puts everyone back on the usual prices.
/// </summary>
[Collection("api")]
public sealed class PriceTestsApiTests(ApiFactory api)
{
    private static readonly string[] Packages = ["basic", "standard", "premium"];
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Tess', last_name = 'Tester', mobile = $2, mobile_verified = true, authenticated_at = now(),
              created_at = now() - interval '30 days', role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0476{Interlocked.Increment(ref mobiles) + 400000:D6}", admin);
        return (id, email);
    }

    /// <summary>Money on a member's balance (a top-up recorded as Stripe would record it).</summary>
    private async Task TopUpAsync(Guid member, decimal amount) => await api.Database.RunAsync("""
        with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, $2, 1, $2 + 1, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
        select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
        """, member, amount);

    /// <summary>A draft of the seller's own under $5,000 (its reserve), with their terms accepted.</summary>
    private async Task<long> DraftAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, seller_id, registration, year)
            values ($1, 'draft', $2, 'cars', 'ute', 'Toyota', 'HiLux', 'NSW', 'Penrith', '2750', 1000, now() + interval '30 days', 'auction', $3, 'unregistered', 2009)
            """, id, title, seller);
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price, seller_address) values ($1, 3000, 'Sample address, Penrith NSW 2750')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Tess Tester', '{}', '{}')", id, seller);
        return id;
    }

    private static HttpClient Staff(ApiFactory host, Guid user, string email)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: "aal2"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, await Json(r));
    }

    [Fact]
    public async Task SomeMembersChosenAtRandomSeeAndPayAnotherPriceAndStaffCompareThem()
    {
        var (admin, adminEmail) = await MemberAsync("tests.admin", admin: true);
        var (tess, tessEmail) = await MemberAsync("tests.tess");
        var (uma, umaEmail) = await MemberAsync("tests.uma");
        using var staff = Staff(api, admin, adminEmail);
        using var mine = api.MemberClient(tess, tessEmail);
        using var theirs = api.MemberClient(uma, umaEmail);
        await TopUpAsync(tess, 100);
        var today = DateOnly.ParseExact((await Row("select (now() at time zone 'Australia/Brisbane')::date::text"))!, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        string Day(int n) => today.AddDays(n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var usual = decimal.Parse((await Row("select listing_price('{\"package\":\"standard\"}'::jsonb, 0)"))!, CultureInfo.InvariantCulture);
        var tried = usual - 10;
        long? test = null;
        var plan = new
        {
            name = "Standard for less", why = "Does a lower price sell more Standard listings?", share = 1, starts_on = Day(1), ends_on = Day(14),
            items = new object[] { new { product = "auction.standard", band = 0, amount = tried } },
        };
        try
        {
            // staff only: checked first (nothing done), then planned; a member can't
            Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "price-test-plan", new { test = plan, dry = true })).Status);
            var (status, said) = await Act(staff, "price-test-plan", new { test = new { name = "ab" }, dry = true });
            Assert.Equal(HttpStatusCode.BadRequest, status);
            Assert.Equal(ErrorWords.Friendly("price_test:give the test a name of 3 to 60 characters").Text, (string?)said["error"]);
            Assert.Equal("Give the test a name of 3 to 60 characters.", (string?)said["error"]);
            Assert.Equal(AdminActions.Word("priceTestWhat"), (string?)(await Act(staff, "price-test-plan", new { dry = true })).Body["error"]);
            (status, said) = await Act(staff, "price-test-plan", new { test = plan, dry = true });
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.True((bool)said["test"]!["dry"]!);
            Assert.False((bool)said["test"]!["rise"]!);
            Assert.Equal(0, int.Parse((await Row("select count(*) from price_tests"))!, CultureInfo.InvariantCulture));
            (status, said) = await Act(staff, "price-test-plan", new { test = plan });
            Assert.Equal(HttpStatusCode.OK, status);
            test = (long)said["test"]!["id"]!;
            Assert.Equal("planned", (string?)said["test"]!["state"]);

            // Admin → Prices lists it, with the categories a test can be in
            var page = await Json(await staff.GetAsync(new Uri("/api/admin/prices", UriKind.Relative)));
            Assert.Contains(page["tests"]!.AsArray(), (t) => (long)t!["id"]! == test);
            Assert.Contains(page["categories"]!.AsArray(), (c) => (string?)c == "boats");

            // running (time moved on here), Tess in its test group and Uma not
            var salt = await Row("""
                select s from (select 'api' || g s from generate_series(1, 50000) g) x
                 where price_test_bucket(s, $1) < 100 and price_test_bucket(s, $2) >= 100 limit 1
                """, tess, uma);
            await api.Database.RunAsync("update price_tests set salt = $1, starts_on = $2::date, ends_on = $2::date + 13 where id = $3", salt, Day(0), test);
            var draft = await DraftAsync(tess, "2009 Toyota HiLux");
            var other = await DraftAsync(uma, "2009 Toyota HiLux SR");

            // the test group's plan picker: its own price, the usual one beside it, and what it says
            var picker = await Json(await mine.GetAsync(new Uri($"/api/listing-fee?lotId={draft}", UriKind.Relative)));
            Assert.Equal(tried, (decimal)picker["packagePrices"]!["standard"]!);
            Assert.Equal(usual, (decimal)picker["usualPackagePrices"]!["standard"]!);
            Assert.Equal(tried, (decimal)picker["prices"]!["packages"]!["standard"]![0]!);
            Assert.Equal(usual, (decimal)picker["usualPrices"]!["packages"]!["standard"]![0]!);
            Assert.True((bool)picker["test"]!["lower"]!);
            Assert.False((bool)picker["test"]!["higher"]!);
            Assert.Equal("platform", (string?)picker["prices"]!["model"]);
            // everyone else's: the usual prices, nothing to say
            var theirsPicker = await Json(await theirs.GetAsync(new Uri($"/api/listing-fee?lotId={other}", UriKind.Relative)));
            Assert.Equal(usual, (decimal)theirsPicker["packagePrices"]!["standard"]!);
            Assert.Null(theirsPicker["usualPrices"]);
            Assert.Null(theirsPicker["usualPackagePrices"]);
            Assert.Null(theirsPicker["test"]);
            var seen = await Row("select string_agg(grp, ',' order by grp) from price_test_seen where test_id = $1", test);
            Assert.Equal("control,test", seen);

            // what they see is what they pay: Standard from the balance at the test's price
            var r = await mine.PostAsJsonAsync(new Uri("/api/listing-fee", UriKind.Relative), new { lotId = draft, method = "balance", plan = new { package = "standard" } });
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal(-tried, decimal.Parse((await Row("select amount from balance_entries where user_id = $1 and kind = 'listing_fee'", tess))!, CultureInfo.InvariantCulture));

            // what came of it, for staff
            var one = await Json(await staff.GetAsync(new Uri($"/api/admin/prices/tests/{test}", UriKind.Relative)));
            Assert.Equal("running", (string?)one["state"]);
            Assert.Equal(1, (int)one["results"]!["test"]!["n"]!);
            Assert.Equal(1, (int)one["results"]!["test"]!["listed"]!);
            Assert.Equal(tried, (decimal)one["results"]!["test"]!["money"]!);
            Assert.Equal(1, (int)one["results"]!["control"]!["n"]!);
            Assert.Equal(0, (int)one["results"]!["control"]!["listed"]!);
            var missing = await staff.GetAsync(new Uri("/api/admin/prices/tests/999999999", UriKind.Relative));
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
            Assert.Equal("We couldn't find that test.", (string?)(await Json(missing))["error"]);
            Assert.Equal(HttpStatusCode.Forbidden, (await mine.GetAsync(new Uri($"/api/admin/prices/tests/{test}", UriKind.Relative))).StatusCode);
            // and on Tess's staff page
            var member = await Json(await staff.GetAsync(new Uri($"/api/admin/members/{tess}", UriKind.Relative)));
            Assert.Equal("test", (string?)member["price_tests"]![0]!["grp"]);

            // stopped while it runs, saying why: everyone pays the usual prices straight away
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, (string?)(await Act(staff, "price-test-stop", new { id = test, why = "no" })).Body["error"]);
            (status, said) = await Act(staff, "price-test-stop", new { id = test, why = "Enough to go on" });
            Assert.Equal(HttpStatusCode.OK, status);
            Assert.Equal("stopped", (string?)said["test"]!["state"]);
            test = null;
            var after = await DraftAsync(tess, "2009 Toyota HiLux workmate");
            picker = await Json(await mine.GetAsync(new Uri($"/api/listing-fee?lotId={after}", UriKind.Relative)));
            Assert.Equal(Packages.Select((k) => (decimal)theirsPicker["packagePrices"]![k]!), Packages.Select((k) => (decimal)picker["packagePrices"]![k]!));
            Assert.Null(picker["test"]);
            Assert.Equal("That test has already ended.", (string?)(await Act(staff, "price-test-stop", new { id = (long)one["id"]!, why = "Enough to go on" })).Body["error"]);
        }
        finally
        {
            // never left running for the other tests' members
            if (test is not null) await api.Database.RunAsync("update price_tests set stopped_at = now(), stop_why = 'The test ended' where id = $1 and stopped_at is null", test);
        }
    }
}
