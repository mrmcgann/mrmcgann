using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Special offers and finance offers on a business's listings (migration 163): a business makes them and its listings show them
/// in words and sums that are ours, a finance offer only once our team has checked its lender; each listing can choose
/// another, or none; a buyer asks about finance; our team takes one off, saying why; and the clock reminds and tidies up.
/// </summary>
[Collection("api")]
public sealed class ListingOffersApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email, string aal = "aal1")
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Offers', mobile = '0491570156', mobile_verified = true, id_status = 'verified', authenticated_at = now() where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the business's (put in as it is once live; the test's own titles: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title, int year, int price)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, make, model, year, state, suburb, postcode, method, asking_price, start_price, seller_id, seller_type, fees, starts_at, published_at, ends_at, collect_from)
            values ({{id}}, 'live', '{{title}}', 'trucks', 'truck', 'Isuzu', 'NPR', {{year}}, 'QLD', 'Yatala', '4207', 'classified', {{price}}, {{price}}, '{{seller}}', 'business',
              '{"pay_mode": "direct"}'::jsonb, now(), now(), now() + interval '40 days', 'seller');
            set session_replication_role = origin;
            """);
        return id;
    }

    /// <summary>A PNG of a size (its header: what the API reads).</summary>
    private static byte[] Png(int width, int height)
    {
        byte[] Be(int n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];
        return [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, .. Be(width), .. Be(height), 8, 2, 0, 0, 0, 1, 2, 3, 4,
            0, 0, 0, 3, 0x49, 0x44, 0x41, 0x54, 0x14, 0x05, 0x06, 7, 1, 2, 3, 0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 1, 2, 3, 4];
    }

    /// <summary>A listing of the seed's: not the business's.</summary>
    private static readonly long[] SomeoneElses = [10432];

    private static MultipartFormDataContent File(byte[] bytes)
    {
        var part = new ByteArrayContent(bytes);
        part.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        return new MultipartFormDataContent { { part, "file", "offer.png" } };
    }

    [Fact]
    public async Task ABusinessesOffersShowOnItsListingsAndFinanceOnlyOnceItsLenderIsChecked()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var anon = host.CreateClient();
        const string Path = "/api/dealer/special-offers";
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At(Path))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At(Path), new { op = "save" })).StatusCode);

        var tag = Guid.NewGuid().ToString("N")[..8];
        var ownerId = await MemberAsync($"offers-{tag}@example.com", "Olga");
        var managerId = await MemberAsync($"offers-m-{tag}@example.com", "Mel");
        var salesId = await MemberAsync($"offers-s-{tag}@example.com", "Sal");
        var buyerId = await MemberAsync($"offers-b-{tag}@example.com", "Bree");
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, approval, status, paid_until) values ($1, $2, 'Westgate Trucks', 'Yatala', 'QLD', 'approved', 'active', now() + interval '30 days') returning id
            """, ownerId, $"offers-{tag}"))!;
        await api.Database.RunAsync("insert into store_private (store_id, plan, listing_limit) values ($1, 'premium', 20) on conflict (store_id) do update set plan = 'premium', listing_limit = 20", store);
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, $2, $3, 'manager', 'active', now()), ($1, $4, $5, 'sales', 'active', now())",
            store, $"offers-m-{tag}@example.com", managerId, $"offers-s-{tag}@example.com", salesId);
        var owner = Signed(host.CreateClient(), ownerId, $"offers-{tag}@example.com");
        var manager = Signed(host.CreateClient(), managerId, $"offers-m-{tag}@example.com");
        var sales = Signed(host.CreateClient(), salesId, $"offers-s-{tag}@example.com");
        var buyer = Signed(host.CreateClient(), buyerId, $"offers-b-{tag}@example.com");
        Task<HttpResponseMessage> Post(HttpClient c, object body) => c.PostAsJsonAsync(At(Path), body);
        async Task<JsonObject> Bundle(long id)
        {
            host.Services.GetRequiredService<PublicCache>().Forget($"lot:{id}");
            return await Json(await anon.GetAsync(At($"/api/lots/{id}")));
        }

        var newer = await LiveAsync(ownerId, "2021 Isuzu NPR 45-155", 2021, 52990);
        var older = await LiveAsync(ownerId, "2016 Isuzu NPR 200", 2016, 24000);
        Assert.Null((await Bundle(newer))["offers"]);

        // whose page it is: the owner's and a manager's, never sales'; and a member without a business
        var res = await owner.GetAsync(At(Path));
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var page = await Json(res);
        Assert.Equal((true, "premium", "owner", 0, 0, 2), ((bool)page["on"]!, (string?)page["plan"], (string?)page["role"], page["offers"]!.AsArray().Count, page["lenders"]!.AsArray().Count, page["listings"]!.AsArray().Count));
        Assert.Equal("manager", (string?)(await Json(await manager.GetAsync(At(Path))))["role"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.GetAsync(At(Path))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await buyer.GetAsync(At(Path))).StatusCode);
        var today = (string)page["today"]!;
        var last = DateOnly.ParseExact(today, "yyyy-MM-dd").AddDays(30).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

        // a picture: only one that reads well, kept in the business's own folder whoever on its team sent it
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.PostAsync(At($"{Path}/picture"), File(Png(1200, 630)))).StatusCode);
        Assert.Equal(ListingOffers.PictureWord, await ErrorOf(await owner.PostAsync(At($"{Path}/picture"), File(Png(600, 400)))));
        Assert.Equal("Use a JPEG, PNG or WebP picture.", await ErrorOf(await owner.PostAsync(At($"{Path}/picture"), File([1, 2, 3]))));
        var sent = await Json(await manager.PostAsync(At($"{Path}/picture"), File(Png(1200, 630))));
        var picture = (string)sent["path"]!;
        Assert.StartsWith($"{ownerId:D}/offer-", picture);
        Assert.Equal($"https://photos.example/storage/store-images/{picture}", (string?)sent["url"]);
        Assert.Contains($"store-images/{picture}", media.Stored.Keys);

        // a special offer: refused in words, then on every listing it's for, said as buyers read it
        var special = new { kind = "special", name = "Towbar", title = "Free towbar, fitted", subtitle = "", body = "We fit a towbar rated to 3,500 kg before you pick it up, at no charge.", link = "https://westgate.example.com.au/towbar", last_day = last, auto = true, picture, confirm = true };
        Assert.Equal("That offer didn't come through, so try again.", await ErrorOf(await Post(owner, new { op = "save" })));
        Assert.Equal("Leave phone numbers, emails and web addresses out of it: a link has its own box, and buyers contact you from the listing.",
            await ErrorOf(await Post(owner, new { op = "save", offer = new { special.kind, special.name, special.title, body = "Ring us on 07 5555 1234 for a free towbar.", special.last_day } })));
        // each save is the business's word that it's right
        Assert.Equal("Tick to say it's right first.", await ErrorOf(await Post(owner, new { op = "save", offer = new { special.kind, special.name, special.title, special.body, special.last_day, special.auto } })));
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(sales, new { op = "save", offer = special })).StatusCode);
        var saved = await Json(await Post(owner, new { op = "save", offer = special }));
        Assert.Equal("on", (string?)saved["state"]);
        Assert.Equal($"https://photos.example/storage/store-images/{picture}", (string?)saved["page"]!["offers"]![0]!["picture_url"]);
        var offers = (await Bundle(newer))["offers"]!;
        Assert.Null(offers["finance"]);
        Assert.Equal(("Special offer", "Free towbar, fitted", "https://westgate.example.com.au/towbar", $"https://photos.example/storage/store-images/{picture}"),
            ((string?)offers["special"]!["tag"], (string?)offers["special"]!["title"], (string?)offers["special"]!["link"]!["href"], (string?)offers["special"]!["picture"]));
        Assert.Equal("Offered by Westgate Trucks, which has to honour it for anyone who buys this while it's on. Ask for it in writing before you pay.", (string?)offers["special"]!["foot"]);
        Assert.Equal("Hi, I'd like to know more about your offer: Free towbar, fitted.", (string?)offers["special"]!["ask"]!["text"]);

        // a finance offer waits for its lender to be checked, and never says a comparison rate that can't be right
        var asked = await Json(await Post(manager, new { op = "lender", name = "Saltbush Motor Finance", licence = "123456", how = "exempt" }));
        var lender = (long)asked["id"]!;
        Assert.Equal("asked", (string?)asked["page"]!["lenders"]![0]!["status"]);
        Assert.Equal("Enter your lender's Australian credit licence number: 5 or 6 digits, on its website and its paperwork.", await ErrorOf(await Post(owner, new { op = "lender", name = "Another", licence = "12", how = "exempt" })));
        object Finance(string comparison) => new
        {
            kind = "finance", name = "Late models", title = "Low-rate finance on late models", last_day = last, auto = true, min_year = 2020, lender, business_only = false, rate = "7.99", comparison, basis = 30000, secured = true,
            deposit = 10, term = 60, balloon = 30, setup = "395", monthly = "10", conditions = "Approved applicants only.", confirm = true,
        };
        Assert.Equal("With that rate and those fees, the comparison rate on $30,000 over 5 years comes to about 9.25%. Check it with your lender.", await ErrorOf(await Post(owner, new { op = "save", offer = Finance("7.99") })));
        saved = await Json(await Post(owner, new { op = "save", offer = Finance("9.25") }));
        var financeId = (long)saved["id"]!;
        Assert.Equal("waiting", (string?)saved["state"]);
        Assert.Null((await Bundle(newer))["offers"]!["finance"]);

        // our team: in Admin → Stores, checked, saying how
        var staffId = await MemberAsync($"offers-staff-{tag}@example.com", "Stan");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        using var staff = Signed(host.CreateClient(), staffId, $"offers-staff-{tag}@example.com", "aal2");
        try
        {
            var row = (await Json(await staff.GetAsync(At("/api/admin/stores"))))["rows"]!.AsArray().Single((x) => (long)x!["id"]! == store)!;
            Assert.Equal(("asked", "waiting", "Saltbush Motor Finance"), ((string?)row["offers"]!["lenders"]![0]!["status"], (string?)row["offers"]!["offers"]![1]!["state"], (string?)row["offers"]!["offers"]![1]!["lender_name"]));
            Assert.Equal(HttpStatusCode.Forbidden, (await owner.PostAsJsonAsync(At("/api/admin/store-lender"), new { id = lender, @do = "approve", note = "Checked it myself" })).StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/store-lender"), new { id = lender, @do = "approve", note = "On the register of credit licensees, current" });
            Assert.Equal(AdminActions.Word("lenderApproved"), (string?)(await Json(res))["note"]);
            Assert.Equal($"store-lender|id:{lender}|ok", (string?)await api.Database.RunAsync("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 and outcome = 'ok' order by id desc limit 1", staffId));

            // on the newer one only (it's for anything built from 2020), with the rates beside the repayments and what they're worked out on
            var finance = (await Bundle(newer))["offers"]!["finance"]!;
            Assert.Equal(("Finance from Westgate Trucks", "$182 a week*", "7.99% p.a.", "9.25% p.a.*"), ((string?)finance["tag"], (string?)finance["figures"]![0]!["value"], (string?)finance["figures"]![1]!["value"], (string?)finance["figures"]![2]!["value"]));
            var note = (string)finance["note"]!;
            Assert.Contains("the asking price of $52,990, less a deposit of $5,299, plus the $395 set-up fee, at a fixed 7.99% p.a., with the $10 monthly fee in it, and then a final payment of $14,307.", note, StringComparison.Ordinal);
            Assert.Contains("Comparison rate for a secured loan of $30,000 over 5 years. WARNING: This comparison rate is true only for the examples given", note, StringComparison.Ordinal);
            Assert.EndsWith("Saltbush Motor Finance, Australian credit licence 123456, decides who it lends to.", note, StringComparison.Ordinal);
            Assert.Null((await Bundle(older))["offers"]!["finance"]);

            // each listing's own choice shows at once
            var picked = await Json(await Post(owner, new { op = "pick", lots = new[] { older }, kind = "special", pick = "none" }));
            Assert.Null(picked["shows"]![older.ToString(System.Globalization.CultureInfo.InvariantCulture)]);
            Assert.Null((await Json(await anon.GetAsync(At($"/api/lots/{older}"))))["offers"]);
            await Post(owner, new { op = "pick", lots = new[] { older }, kind = "special", pick = (long)saved["page"]!["offers"]!.AsArray().Single((o) => (string?)o!["kind"] == "special")!["id"]! });
            Assert.Equal("Free towbar, fitted", (string?)(await Json(await anon.GetAsync(At($"/api/lots/{older}"))))["offers"]!["special"]!["title"]);
            Assert.Equal("Choose your own open listings. Parts and gear don't have offers.", await ErrorOf(await Post(owner, new { op = "pick", lots = SomeoneElses, kind = "special", pick = "none" })));

            // a buyer asks about finance: in the business's inbox as that, with the offer they saw, for sales to answer
            res = await buyer.PostAsJsonAsync(At($"/api/lots/{newer}/enquiry"), new { kind = "finance", message = "", phone = true });
            Assert.True(res.StatusCode == HttpStatusCode.OK, await res.Content.ReadAsStringAsync());
            var inbox = await Json(await sales.GetAsync(At("/api/dealer/inbox?kind=finance")));
            Assert.Equal(("finance", "Low-rate finance on late models (7.99% p.a. over 5 years, Saltbush Motor Finance)", 1), ((string?)inbox["leads"]![0]!["kind"], (string?)inbox["leads"]![0]!["offer"], (int)inbox["kinds"]!["finance"]!));
            Assert.Equal("The seller doesn't have a finance offer on this now. Email them instead.", await ErrorOf(await buyer.PostAsJsonAsync(At($"/api/lots/{older}/enquiry"), new { kind = "finance", message = "" })));

            // our team takes one off, saying why, and it's off the listing; the business sees why and puts it right
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, await ErrorOf(await staff.PostAsJsonAsync(At("/api/admin/listing-offer-off"), new { id = financeId, note = "no" })));
            res = await staff.PostAsJsonAsync(At("/api/admin/listing-offer-off"), new { id = financeId, note = "The lender's page says 8.49% now" });
            Assert.Equal(AdminActions.Word("listingOfferOff"), (string?)(await Json(res))["note"]);
            Assert.Null((await Bundle(newer))["offers"]!["finance"]);
            var off = (await Json(await owner.GetAsync(At(Path))))["offers"]!.AsArray().Single((o) => (long)o!["id"]! == financeId)!;
            Assert.Equal(("off", "The lender's page says 8.49% now"), ((string?)off["state"], (string?)off["why"]));

            // the clock: a reminder three days before the last day, once; and two years after, what was taken away and its picture
            await api.Database.RunAsync("update listing_offers set last_day = store_day('QLD') + 3 where store_id = $1 and kind = 'special'", store);
            var desk = host.Services.GetRequiredService<ListingOfferDesk>();
            var ten = (DateTime)(await api.Database.RunAsync("select (store_day('QLD') + time '10:00') at time zone 'Australia/Brisbane'"))!;
            Assert.True(await desk.RemindAsync(new DateTimeOffset(ten, TimeSpan.Zero)) >= 1);
            Assert.Equal(0, await desk.RemindAsync(new DateTimeOffset(ten, TimeSpan.Zero)));
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and title like 'Your special offer \"Towbar\" ends on %' and link = '/dealer/special-offers'", ownerId));
            var specialId = (long)(await api.Database.RunAsync("select id from listing_offers where store_id = $1 and kind = 'special'", store))!;
            saved = await Json(await Post(owner, new { op = "remove", id = specialId }));
            Assert.DoesNotContain(saved["page"]!["offers"]!.AsArray(), (o) => (long)o!["id"]! == specialId);
            Assert.Null((await Bundle(newer))["offers"]);
            await desk.PruneAsync();
            Assert.Contains($"store-images/{picture}", media.Stored.Keys);
            await api.Database.RunAsync("update listing_offers set deleted_at = now() - interval '731 days' where id = $1", specialId);
            await desk.PruneAsync();
            Assert.DoesNotContain($"store-images/{picture}", media.Stored.Keys);

            // a lender taken off by the business itself
            saved = await Json(await Post(owner, new { op = "lender-off", id = lender }));
            Assert.DoesNotContain(saved["page"]!["lenders"]!.AsArray(), (l) => (long)l!["id"]! == lender);
            Assert.Equal("That lender isn't on your list.", await ErrorOf(await Post(owner, new { op = "lender-off", id = lender })));
            Assert.Equal("Unknown request.", await ErrorOf(await Post(owner, new { op = "x" })));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            foreach (var table in new[] { "outbox", "notifications" })
                await api.Database.RunAsync($"delete from {table} where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)",
                    $"offers-staff-{tag}@example.com", staffId.ToString());
            await api.Database.RunAsync("update stores set status = 'draft', paid_until = null where id = $1", store);
        }
    }
}
