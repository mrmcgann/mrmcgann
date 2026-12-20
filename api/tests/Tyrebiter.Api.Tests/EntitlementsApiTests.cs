using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Entitlements (migration 83): what a listing has (paid for or given) against what it shows, on staff's view of it; a
/// free promotion staff give it, the seller told and shown it on My listings; and the nightly check of what's on show,
/// kept for Site health.
/// </summary>
[Collection("api")]
public sealed class EntitlementsApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] FeatureAndMore = ["feature", "gold"];

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Enid', last_name = 'Entwistle', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 400000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static Task<HttpResponseMessage> Get(HttpClient c, string path) => c.GetAsync(new Uri(path, UriKind.Relative));

    /// <summary>A draft of the seller's, ready to list (a car auction with a reserve).</summary>
    private async Task<long> DraftAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
              vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status)
            values ($1, 'draft', $3, 'cars', 'suv', 2018, 'Mazda', 'CX-5', 'QLD', 'Rocklea', '4106', 12000, now() + interval '30 days',
              'unregistered', 'auction', $2, 'JM0KF000000' || lpad($1::text, 6, '0'), now(), 'none', 'drives', false, listing_check_keys(), 80000, 'inc')
            """, id, seller, title);
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values ($1, 12000, now(), '2 Sample Street, Rocklea QLD 4106')", id);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Enid', '{}', '{}')", id, seller);
        return id;
    }

    [Fact]
    public async Task StaffSeeWhatAListingHasGiveItAPromotionAndTheNightlyCheckKeepsWatch()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var (admin, adminEmail) = await MemberAsync("ent.admin", admin: true);
        var (seller, email) = await MemberAsync("ent.seller");
        using var staff = Client(testMode, admin, adminEmail, staff: true);
        using var mine = Client(testMode, seller, email);

        // a listing paid for on Standard from the balance, live
        await api.Database.RunAsync("""
            with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, 300, 1, 301, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
            select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
            """, seller);
        var lot = await DraftAsync(seller, "2018 Mazda CX-5 Maxx");
        var paid = await Json(await Post(mine, "/api/listing-fee", new { lotId = lot, plan = new { package = "standard" }, method = "balance", options = new { run_days = 7, end_hour = 19 } }));
        Assert.True((bool?)paid["live"] == true, paid.ToJsonString());

        // staff's view: what it shows, what it has, and that it shows no more
        var view = await Json(await Get(staff, $"/api/admin/listings/{lot}"));
        Assert.Equal(("Standard", "Standard", false), ((string?)view["has"]!["shows_name"], (string?)view["has"]!["has_name"], (bool)view["has"]!["beyond"]!));
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(mine, "/api/admin/listing-give", new { lotId = lot, package = "premium", why = "Just because" })).StatusCode);

        // promoted any other way: staff's view says so, and the nightly check finds it
        await api.Database.RunAsync("update lots set package = 'premium' where id = $1", lot);
        view = await Json(await Get(staff, $"/api/admin/listings/{lot}"));
        Assert.Equal(("Premium", "Standard", true), ((string?)view["has"]!["shows_name"], (string?)view["has"]!["has_name"], (bool)view["has"]!["beyond"]!));
        await api.Database.RunAsync("select entitlement_check_mark()");
        await api.Database.RunAsync("delete from health_marks where key in ('probe', 'ledger', 'stripe', 'bank', 'catalogue')");
        var health = testMode.Services.GetRequiredService<Health>();
        await health.RunAsync(DateTimeOffset.UtcNow);
        var check = (string?)await api.Database.RunAsync("select status || '|' || title || '|' || detail from health_checks where key = 'money.entitlements'") ?? "";
        Assert.StartsWith("fail|", check, StringComparison.Ordinal);
        Assert.Contains("on show beyond what was paid for or given", check, StringComparison.Ordinal);
        Assert.Contains($"Listing {lot} (2018 Mazda CX-5 Maxx) shows Premium, but Standard was paid for or given.", check, StringComparison.Ordinal);

        // staff put it right with a free promotion, saying why; the seller is told and sees it on My listings
        var refused = await Json(await Post(staff, "/api/admin/listing-give", new { lotId = lot, package = "premium", why = "no" }));
        Assert.Equal(AdminActions.Word("giveWhy"), (string?)refused["error"]);
        var given = await Json(await Post(staff, "/api/admin/listing-give", new { lotId = lot, package = "premium", extras = FeatureAndMore, why = "Sorry about Tuesday's outage" }));
        Assert.Equal("Given: Premium, free. The seller's been told.", (string?)given["note"]);
        var again = await Json(await Post(staff, "/api/admin/listing-give", new { lotId = lot, package = "standard", why = "Second time round" }));
        Assert.Equal(ErrorWords.Friendly("give_nothing").Text, (string?)again["error"]);
        view = await Json(await Get(staff, $"/api/admin/listings/{lot}"));
        Assert.Equal(("Premium", false), ((string?)view["has"]!["has_name"], (bool)view["has"]!["beyond"]!));
        var gift = view["fees"]!.AsArray().OfType<JsonObject>().Single((f) => (bool?)f["given"] == true);
        Assert.Equal(("credit", "Given by Tyrebiter: Sorry about Tuesday's outage", "Enid"), ((string?)gift["kind"], (string?)gift["reason"], (string?)gift["given_by"]!["first_name"]));
        Assert.Equal("We've given your listing \"2018 Mazda CX-5 Maxx\" Premium, free: Sorry about Tuesday's outage. It has no cash value, and it lasts as long as the listing does.",
            (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and title = 'A free promotion for your listing'", seller));
        var listings = (await Json(await Get(mine, "/api/seller/listings")))["listings"]!.AsArray().OfType<JsonObject>();
        var mineNow = listings.Single((l) => (long)l["id"]! == lot);
        Assert.Equal(("Premium", "Sorry about Tuesday's outage"), ((string?)mineNow["given"]![0]!["name"], (string?)mineNow["given"]![0]!["why"]));
        Assert.Single(mineNow["fees"]!.AsArray());

        // the nightly check no longer names it
        await api.Database.RunAsync("select entitlement_check_mark()");
        var examples = (string?)await api.Database.RunAsync("select value->>'examples' from health_marks where key = 'entitlements'") ?? "";
        Assert.DoesNotContain($"\"id\": {lot},", examples, StringComparison.Ordinal);
        await api.Database.RunAsync("delete from health_marks where key = 'entitlements'");
    }
}
