using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Watchlist offers (migration 84; the reference site's watchlist offers): a business with a Premium or Ultimate dealer
/// package checks, then sends, an offer on one of its live asking-price listings to the members watching it, by email
/// only. A member who got it sees it on the listing (its /me); anyone else doesn't. One offer a listing every 7 days;
/// every refusal in words, and a role without the inbox's right gets a 403.
/// </summary>
[Collection("api")]
public sealed class WatchOffersApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Watcher', mobile = $2, mobile_verified = true,
              company_name = $3 || ' Trading Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0474{Interlocked.Increment(ref mobiles) + 600000:D6}", first);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    /// <summary>A member, signed in.</summary>
    private async Task<(Guid Id, string Email, HttpClient Client)> PersonAsync(string who, string first)
    {
        var email = $"offer-{who}-{Guid.NewGuid():N}"[..24] + "@example.com";
        var id = await MemberAsync(email, first);
        var client = api.CreateClient();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (id, email, client);
    }

    /// <summary>A live asking-price listing of the seller's.</summary>
    private async Task<long> ListingAsync(Guid seller, string title, int asking)
    {
        var lot = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from)
            values ({{lot}}, 'live', '{{title}}', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', {{asking}}, {{asking}},
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history.', 'unregistered', 'seller');
            set session_replication_role = origin;
            """);
        return lot;
    }

    private static object Offer(long lotId, string kind, int? amount = null, string? extra = null, int days = 3, bool dry = false) =>
        new { lotId, kind, amount, extra, days, dry };

    [Fact]
    public async Task ABusinessSendsAnOfferToTheMembersWatchingItsListing()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/offers"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/dealer/offers"), Offer(1, "discount", 100))).StatusCode);

        // a business with its store on show and a Standard package; two members watch its HiLux, a third watches nothing
        var owner = await PersonAsync("owner", "Stella");
        var slug = "offer-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Stella Offer Motors" })).StatusCode);
        var store = (long)(await api.Database.RunAsync("""
            update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days' where owner_id = $1 returning id
            """, owner.Id))!;
        await api.Database.RunAsync("update store_private set plan = 'standard', listing_limit = 10 where store_id = $1", store);
        var lot = await ListingAsync(owner.Id, "2019 Toyota HiLux SR5", 41990);
        var quiet = await ListingAsync(owner.Id, "2018 Toyota HiLux Workmate", 25990);
        var ann = await PersonAsync("ann", "Ann");
        var ben = await PersonAsync("ben", "Ben");
        var cal = await PersonAsync("cal", "Cal");
        foreach (var w in new[] { ann.Id, ben.Id, owner.Id })
            await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", w, lot);
        var nobody = await PersonAsync("nobody", "Nora");
        var res = await nobody.Client.GetAsync(At("/api/dealer/offers"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, await Error(res));

        // without Premium or Ultimate, it says so and refuses
        res = await owner.Client.GetAsync(At("/api/dealer/offers"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var page = await Json(res);
        Assert.Equal((false, "standard", "Stella Offer Motors"), ((bool)page["can"]!, (string?)page["plan"], (string?)page["store"]));
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "discount", 2000, dry: true));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("watch_offer_package").Text, await Error(res));

        // with Premium: its asking-price listings, and how many are watching each (never the business itself)
        await api.Database.RunAsync("update store_private set plan = 'premium' where store_id = $1", store);
        page = await Json(await owner.Client.GetAsync(At("/api/dealer/offers")));
        Assert.True((bool)page["can"]!);
        var row = page["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal((2, "2019 Toyota HiLux SR5"), ((int)row["watchers"]!, (string?)row["title"]));
        Assert.Null(row["running"]);
        Assert.True(row.AsObject().ContainsKey("cover_url"));

        // each part checked, in words
        foreach (var (body, code) in new (object, string)[]
        {
            (Offer(lot, "free"), "watch_offer_kind"), (Offer(lot, "discount", 2000, days: 8), "watch_offer_days"),
            (Offer(lot, "discount", 41990), "watch_offer_amount"), (Offer(lot, "extra", extra: "Call 0412 345 678"), "watch_offer_extra"),
            (Offer(quiet, "discount", 1000), "watch_offer_watchers"),
        })
        {
            res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly(code).Text, await Error(res));
        }
        // what's included never takes away the buyers' rights, when it's checked or sent (migration 115)
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "extra", extra: "Free rego, sold as is", dry: true));
        Assert.Equal((HttpStatusCode.BadRequest, ListItem.StoreRights("offer")), (res.StatusCode, await Error(res)));
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "extra", extra: "Free rego, no warranty"));
        Assert.Equal((HttpStatusCode.BadRequest, ListItem.StoreRights("offer")), (res.StatusCode, await Error(res)));
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), new { kind = "discount", amount = 2000, days = 3 });
        Assert.Equal("Choose the listing.", await Error(res));

        // checked first: what the email says, to how many, and nothing sent
        var facts = (await api.Database.RunAsync("""
            select to_char((now() at time zone state_tz('QLD'))::date + 3, 'FMDay FMDD FMMonth') || '|' || state_zone_name('QLD') || '|'
              || (select name || coalesce(' · ' || nullif(btrim(coalesce(suburb, '') || ' ' || coalesce(state, '')), ''), '') || coalesce(' · ' || phone, '') from stores where id = $1)
            """, store))!.ToString()!.Split('|');
        var words = $"Stella Offer Motors is offering it to you for $39,990, $2,000 off its asking price of $41,990, until the end of {facts[0]} ({facts[1]} time)."
            + " It's for the members watching this listing, and it ends early if the listing comes down. To take it up, contact Stella Offer Motors from the listing before then.";
        var check = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "discount", 2000, dry: true)));
        Assert.Equal((true, 2, "An offer on the 2019 Toyota HiLux SR5 you're watching", "$2,000 off"),
            ((bool)check["dry"]!, (int)check["watchers"]!, (string?)check["title"], (string?)check["what"]));
        var signed = $"{facts[2]}\nSent by Tyrebiter for Stella Trading Pty Ltd, ABN 51 824 753 556.";
        Assert.Equal($"{words}\n\n{signed}", (string?)check["body"]);
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from outbox where kind = 'watch_offer' and link = $1", $"/lot/{lot}"))!);

        // sent: by email to the two watching it, never a push or a text, and recorded as the business's own activity
        var sent = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "discount", 2000)));
        Assert.Equal((true, 2, "$2,000 off"), ((bool)sent["ok"]!, (int)sent["sent"]!, (string?)sent["what"]));
        Assert.Equal("email:2", (string?)await api.Database.RunAsync("""
            select string_agg(channel || ':' || n, ',') from (select channel, count(*) n from outbox where kind = 'watch_offer' and link = $1 group by channel) x
            """, $"/lot/{lot}"));
        Assert.Equal(2L, (long)(await api.Database.RunAsync("""
            select count(*) from outbox where kind = 'watch_offer' and link = $1 and user_id in ($2, $3) and expires_at > now() and body = $4
            """, $"/lot/{lot}", ann.Id, ben.Id, $"{words}\n\n{signed}"))!);
        Assert.Equal("offer", (string?)await api.Database.RunAsync("select action from store_activity where store_id = $1 order by id desc limit 1", store));

        // a member who got it sees it on the listing; one who didn't, doesn't
        var mine = (await Json(await ann.Client.GetAsync(At($"/api/lots/{lot}/me"))))["state"]!["watch_offer"]!;
        Assert.Equal(("discount", 39990m, 41990m, "Stella Offer Motors", slug),
            ((string?)mine["kind"], (decimal)mine["price"]!, (decimal)mine["was"]!, (string?)mine["store"], (string?)mine["slug"]));
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", cal.Id, lot);
        Assert.Null((await Json(await cal.Client.GetAsync(At($"/api/lots/{lot}/me"))))["state"]!["watch_offer"]);

        // one a listing every 7 days, and the page says when the next can go
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "extra", extra: "Free rego transfer", dry: true));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("One offer a listing every 7 days: the next can go from ", await Error(res), StringComparison.Ordinal);
        page = await Json(await owner.Client.GetAsync(At("/api/dealer/offers")));
        row = page["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal((2, "discount"), ((int)row["running"]!["sent_to"]!, (string?)row["running"]!["kind"]));
        Assert.NotNull((string?)row["next_at"]);
        var offer = page["offers"]![0]!;
        Assert.Equal(("running", 2, "Stella Watcher", lot), ((string?)offer["status"], (int)offer["sent_to"]!, (string?)offer["by"], (long)offer["lot_id"]!));

        // a team member whose role doesn't include the inbox can't see or send them
        var kim = await PersonAsync("kim", "Kim");
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, lower($2), $3, 'stock', 'active', now())
            """, store, kim.Email, kim.Id);
        res = await kim.Client.GetAsync(At("/api/dealer/offers"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        res = await kim.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(quiet, "discount", 500, dry: true));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
    }

    /// <summary>
    /// Our team stops one business's offers without suspending it (migration 105), saying why, from Admin -> Stores: its
    /// Offers page says so and nothing new goes, its store and account carry on, the owner is told, and staff let them
    /// back on. A member can't do either.
    /// </summary>
    [Fact]
    public async Task OurTeamStopsABusinessSendingOffersWithoutSuspendingIt()
    {
        var owner = await PersonAsync("stopowner", "Stella");
        var slug = "stop-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Stella Stop Motors" })).StatusCode);
        var store = (long)(await api.Database.RunAsync("""
            update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days' where owner_id = $1 returning id
            """, owner.Id))!;
        await api.Database.RunAsync("update store_private set plan = 'premium', listing_limit = 10 where store_id = $1", store);
        var lot = await ListingAsync(owner.Id, "2019 Toyota HiLux SR5", 41990);
        var ann = await PersonAsync("stopann", "Ann");
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", ann.Id, lot);

        // staff: an admin past two-step sign-in, taken off the team again at the end (staff alerts reach the first 20 only)
        var staff = await PersonAsync("stopstaff", "Sam");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staff.Id);
        using var desk = api.CreateClient();
        desk.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(staff.Id, staff.Email, aal: "aal2"));
        const string why = "Offers that misled about the price";
        try
        {
            // only our team, and stopping them says why
            var res = await owner.Client.PostAsJsonAsync(At("/api/admin/store"), new { id = store, decision = "offers_stop", note = why });
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            res = await desk.PostAsJsonAsync(At("/api/admin/store"), new { id = store, decision = "offers_stop", note = "no" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, await Error(res));

            // stopped: the Offers page says so with nothing to send, a check is refused in words, the owner is told
            res = await desk.PostAsJsonAsync(At("/api/admin/store"), new { id = store, decision = "offers_stop", note = why });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var page = await Json(await owner.Client.GetAsync(At("/api/dealer/offers")));
            Assert.Equal((false, why), ((bool)page["can"]!, (string?)page["stopped"]!["why"]));
            res = await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "discount", 2000, dry: true));
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly("watch_offer_stopped").Text, await Error(res));
            Assert.Equal("seller|/dealer/offers", (string?)await api.Database.RunAsync("""
                select kind || '|' || link from notifications where user_id = $1 and title = 'Your watchlist offers are stopped'
                """, owner.Id));
            // without suspending anything: its store stays on show, its account open
            Assert.Equal("active|false", (string?)await api.Database.RunAsync("""
                select s.status || '|' || p.suspended from stores s join profiles p on p.id = s.owner_id where s.id = $1
                """, store));

            // staff see it on Admin -> Stores, and it's in the admin log
            var stores = await Json(await desk.GetAsync(At("/api/admin/stores")));
            var row = stores["rows"]!.AsArray().Single((x) => (long)x!["id"]! == store)!["store_private"]!;
            Assert.Equal(why, (string?)row["offers_stopped_why"]);
            Assert.NotNull((string?)row["offers_stopped_at"]);
            Assert.Equal("store|ok", (string?)await api.Database.RunAsync("select concat_ws('|', action, outcome) from admin_audit where actor = $1 order by id desc limit 1", staff.Id));

            // let back on: the page lets it send again, and a check goes through
            res = await desk.PostAsJsonAsync(At("/api/admin/store"), new { id = store, decision = "offers_resume" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            page = await Json(await owner.Client.GetAsync(At("/api/dealer/offers")));
            Assert.True((bool)page["can"]!);
            Assert.Null(page["stopped"]);
            var check = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/offers"), Offer(lot, "discount", 2000, dry: true)));
            Assert.Equal((true, 1), ((bool)check["dry"]!, (int)check["watchers"]!));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staff.Id);
            await api.Database.RunAsync("""
                delete from outbox where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, staff.Email, staff.Id.ToString());
            await api.Database.RunAsync("""
                delete from notifications where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, staff.Email, staff.Id.ToString());
        }
    }
}
