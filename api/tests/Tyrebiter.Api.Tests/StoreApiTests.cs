using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Stores: setting one up, its logo, banner and carousel banners, our team's approval, paying by the month (test mode and Stripe), cancelling, stores among the suggestions, and the ID check.</summary>
[Collection("api")]
public sealed class StoreApiTests(ApiFactory api)
{
    private static int mobiles;

    /// <summary>A member: a business (name and ABN) with its ID checked, unless told otherwise.</summary>
    private async Task<Guid> MemberAsync(string email, bool business = true, bool verified = true, bool details = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = $5, first_name = 'Sal', last_name = 'Seller', mobile = $2, mobile_verified = true,
              company_name = case when $3 then 'Tia Trades Pty Ltd' end, abn = case when $3 then '51824753556' end,
              id_status = case when $4 then 'verified' else 'none' end
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 500000:D6}", business, verified, details);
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

    private static string Slug() => "tia-" + Guid.NewGuid().ToString("N")[..10];

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    /// <summary>A store on show: set up, approved by our team, and paid for this month.</summary>
    private async Task<long> LiveStoreAsync(HttpClient client, string slug, string name)
    {
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug, name })))["id"]!;
        await ApproveAsync(id);
        await api.Database.RunAsync("update stores set status = 'active', paid_until = now() + interval '1 month' where id = $1", id);
        return id;
    }

    /// <summary>One of the seller's asking-price listings, live for a month, its price the same for 30 days.</summary>
    private async Task<long> AskingAsync(Guid seller, string title, int price) => (long)(await api.Database.RunAsync("""
        insert into lots (status, title, category, state, method, asking_price, starts_at, published_at, price_since, ends_at, seller_id, fees)
        values ('live', $2, 'trucks', 'QLD', 'classified', $3, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days',
                now() + interval '60 days', $1, '{"pay_mode":"direct"}') returning id
        """, seller, title, price))!;

    /// <summary>Our team approves the store (migration 66), as Admin → Stores does.</summary>
    private async Task ApproveAsync(long store) => await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);

    private const string NotApproved = "Our team checks every store before it goes live, usually within two business days. You can pay for your store once it's approved.";

    private static async Task<HttpResponseMessage> PictureAsync(HttpClient client, string? kind, byte[]? bytes)
    {
        using var form = new MultipartFormDataContent();
        if (kind is not null) form.Add(new StringContent(kind), "kind");
        if (bytes is not null) form.Add(new ByteArrayContent(bytes), "file", "picture.png");
        return await client.PostAsync(new Uri("/api/stores/image", UriKind.Relative), form);
    }

    private static byte[] Be32(long n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];

    /// <summary>A PNG of the size given, carrying where it was taken (a text chunk) that storing it removes.</summary>
    private static byte[] Png(long width, long height)
    {
        var b = new List<byte> { 0x89, (byte)'P', (byte)'N', (byte)'G', 13, 10, 26, 10 };
        void Chunk(string type, byte[] data)
        {
            b.AddRange(Be32(data.Length));
            b.AddRange(Encoding.ASCII.GetBytes(type));
            b.AddRange(data);
            b.AddRange(new byte[] { 1, 2, 3, 4 });
        }
        Chunk("IHDR", [.. Be32(width), .. Be32(height), 8, 6, 0, 0, 0]);
        Chunk("tEXt", Encoding.ASCII.GetBytes("Location\0Penrith"));
        Chunk("IDAT", [5, 6, 7]);
        Chunk("IEND", []);
        return [.. b];
    }

    [Fact]
    public async Task AStoreIsABusinessesWithItsIdChecked()
    {
        var client = api.MemberClient(await MemberAsync("store-private@example.com", business: false), "store-private@example.com");
        Assert.Equal("A store is for a business: add its name and ABN to your account first.", await ErrorOf(await Post(client, "/api/stores", new { slug = Slug(), name = "Tia Trades" })));
        client = api.MemberClient(await MemberAsync("store-unverified@example.com", verified: false), "store-unverified@example.com");
        Assert.Equal("Verify your ID first.", await ErrorOf(await Post(client, "/api/stores", new { slug = Slug(), name = "Tia Trades" })));

        var owner = await MemberAsync("store-owner@example.com");
        client = api.MemberClient(owner, "store-owner@example.com");
        Assert.Equal("The web address is 3 to 40 lowercase letters, numbers or dashes.", await ErrorOf(await Post(client, "/api/stores", new { slug = "x", name = "Tia Trades" })));
        Assert.Equal("Put your phone number and website in their own boxes, not the tagline.",
            await ErrorOf(await Post(client, "/api/stores", new { slug = Slug(), name = "Tia Trades", tagline = "Call 0412 345 678" })));

        // pictures only from the owner's own uploads
        var slug = Slug();
        var logo = $"{owner}/logo-{Guid.NewGuid()}.png";
        var saved = await Post(client, "/api/stores", new
        {
            slug = $"  {slug.ToUpperInvariant()} ", name = "  Tia Trades ", tagline = "Utes and vans, Penrith", colour = "#0B6E4F", state = "nsw", suburb = "Penrith",
            logo_path = logo, banner_path = $"{Guid.NewGuid()}/banner-{Guid.NewGuid()}.png",
        });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var id = (long)(await Json(saved))["id"]!;
        Assert.Equal($"{slug}|Tia Trades|Utes and vans, Penrith|#0B6E4F|NSW|{logo}|", (string?)await api.Database.RunAsync(
            "select concat_ws('|', slug, name, tagline, colour, state, logo_path, coalesce(banner_path, '')) from stores where id = $1", id));

        // saved again: a null picture clears it, a missing one is kept, the same store
        var again = await Post(client, "/api/stores", new { slug, name = "Tia Trades", logo_path = (string?)null });
        Assert.Equal(id, (long)(await Json(again))["id"]!);
        Assert.Equal("", (string?)await api.Database.RunAsync("select coalesce(logo_path, '') from stores where id = $1", id));

        var rival = api.MemberClient(await MemberAsync("store-rival@example.com"), "store-rival@example.com");
        Assert.Equal("That web address is taken. Try another.", await ErrorOf(await Post(rival, "/api/stores", new { slug, name = "Other Trades" })));
    }

    [Fact]
    public async Task StoresOnShowAStoresPageAndYourStore()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var anon = testMode.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(new Uri("/api/account/store", UriKind.Relative))).StatusCode);

        // no store yet: what a store needs of them, and what it costs (the setup with the first month)
        var plainId = await MemberAsync("store-mine-plain@example.com", business: false, verified: false);
        var plain = await Json(await Signed(testMode.CreateClient(), plainId, "store-mine-plain@example.com").GetAsync(new Uri("/api/account/store", UriKind.Relative)));
        Assert.Null(plain["store"]);
        Assert.Null(plain["private"]);
        Assert.Empty(plain["payments"]!.AsArray());
        Assert.True((bool)plain["setup_due"]!);
        Assert.Equal("none", (string?)plain["business"]!["id_status"]);
        Assert.Null(plain["business"]!["abn"]);
        Assert.Equal(71.5, (double)plain["price"]!);
        Assert.Equal(359.7, (double)plain["setup"]!);

        // a business sets one up: a draft, for them alone
        var owner = await MemberAsync("store-mine@example.com");
        var client = Signed(testMode.CreateClient(), owner, "store-mine@example.com");
        var slug = Slug();
        var logo = $"{owner}/logo-{Guid.NewGuid()}.png";
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", tagline = "Utes and vans, Penrith", colour = "#0B6E4F", state = "NSW", suburb = "Penrith", logo_path = logo,
            dealer_licence = "MD12345", dealer_licence_state = "NSW",
            pages = new[] { new { title = " Opening hours ", body = "Monday to Friday 8 am to 5 pm\n" }, new { title = "Payment and pick-up", body = "Bank transfer, then pick it up" } },
            promos = new object[] { new { path = $"{owner}/promo-{Guid.NewGuid()}.png", alt = " Utes on sale ", cat = "cars" }, new { path = $"{owner}/promo-{Guid.NewGuid()}.jpg", alt = "Bull bars", q = "bull bar" } },
        })).StatusCode);
        // its banners (migration 66): pictures from its own uploads only, each saying what it says
        Assert.Equal("Add the banner's picture again.", await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", promos = new[] { new { path = $"{owner}/logo-{Guid.NewGuid()}.png", alt = "Sale" } },
        })));
        Assert.Equal("Add the banner's picture again.", await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", promos = new[] { new { path = $"{Guid.NewGuid()}/promo-{Guid.NewGuid()}.png", alt = "Sale" } },
        })));
        Assert.Equal("Choose one of the categories.", await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", promos = new[] { new { path = $"{owner}/promo-{Guid.NewGuid()}.png", alt = "Sale", cat = "utes" } },
        })));
        // its own pages (migration 65): up to five, each titled, none twice
        Assert.Equal("Two of your pages have the same title.", await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", pages = new[] { new { title = "Delivery", body = "Yes" }, new { title = "DELIVERY", body = "No" } },
        })));
        Assert.Equal("A store has up to 5 pages.", await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", pages = Enumerable.Range(1, 6).Select((i) => new { title = $"Page {i}", body = "Yes" }).ToArray(),
        })));
        // what it says never takes away its buyers' rights, wherever it says it, the box named (migration 114)
        Assert.Equal(ListItem.StoreRights("tagline"), await ErrorOf(await Post(client, "/api/stores", new { slug, name = "Tia Trades", tagline = "Utes and vans, sold as is" })));
        Assert.Equal(ListItem.StoreRights("about"), await ErrorOf(await Post(client, "/api/stores", new { slug, name = "Tia Trades", about = "Family owned. No refunds, no warranty." })));
        Assert.Equal(ListItem.StoreRights("page", "Returns"), await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", pages = new[] { new { title = "Hours", body = "Mon to Fri" }, new { title = " Returns ", body = "Everything is sold as is, where is." } },
        })));
        Assert.Equal(ListItem.StoreRights("banner"), await ErrorOf(await Post(client, "/api/stores", new
        {
            slug, name = "Tia Trades", promos = new[] { new { path = $"{owner}/promo-{Guid.NewGuid()}.png", alt = "Clearance: sold as is" } },
        })));
        Assert.StartsWith("Leave out of the tagline anything saying buyers have no refunds", ListItem.StoreRights("tagline"), StringComparison.Ordinal);
        var mineRes = await client.GetAsync(new Uri("/api/account/store", UriKind.Relative));
        Assert.Contains("no-store", mineRes.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var mine = await Json(mineRes);
        Assert.Equal(slug, (string?)mine["store"]!["slug"]);
        Assert.False((bool)mine["store"]!["live"]!);
        Assert.False(mine["store"]!.AsObject().ContainsKey("owner_id"));
        Assert.Equal($"https://photos.example/storage/store-images/{logo}", (string?)mine["store"]!["logo_url"]);
        Assert.Null(mine["store"]!["banner_url"]);
        Assert.Equal("MD12345|NSW", $"{mine["private"]!["dealer_licence"]}|{mine["private"]!["dealer_licence_state"]}");
        Assert.Null(mine["private"]!["licence_checked_at"]);
        Assert.False(mine["private"]!.AsObject().ContainsKey("stripe_customer"));
        Assert.Equal("Tia Trades Pty Ltd|51824753556|verified", $"{mine["business"]!["company_name"]}|{mine["business"]!["abn"]}|{mine["business"]!["id_status"]}");
        Assert.Equal("Opening hours=Monday to Friday 8 am to 5 pm|Payment and pick-up=Bank transfer, then pick it up",
            string.Join("|", mine["store"]!["pages"]!.AsArray().Select((x) => $"{x!["title"]}={x["body"]}")));
        Assert.Equal("Utes on sale>cars|Bull bars>bull bar", string.Join("|", mine["store"]!["promos"]!.AsArray().Select((x) => $"{x!["alt"]}>{x["cat"] ?? x["q"]}")));
        Assert.All(mine["store"]!["promos"]!.AsArray(), (x) => Assert.Equal($"https://photos.example/storage/store-images/{x!["path"]}", (string?)x["url"]));
        // asked: our team approves it before it goes live, and nobody pays before then
        Assert.Equal("asked", (string?)mine["store"]!["approval"]);
        Assert.Null(mine["private"]!["declined_why"]);
        Assert.Equal(NotApproved, await ErrorOf(await Post(client, "/api/stores/subscribe", new { })));

        // not on show until it's approved and paid for
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(new Uri($"/api/stores/{slug}", UriKind.Relative))).StatusCode);
        Assert.DoesNotContain(slug, await anon.GetStringAsync(new Uri("/api/stores", UriKind.Relative)), StringComparison.Ordinal);

        // approved, then paid for (test mode): on show straight away, with what it has live, best placed first
        await ApproveAsync((long)mine["store"]!["id"]!);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        var lots = new List<long>();
        foreach (var (title, package) in new[] { ("Store Test Tinnie", "basic"), ("Store Test Ute", "premium") })
            lots.Add((long)(await api.Database.RunAsync("""
                insert into lots (status, title, category, state, suburb, start_price, starts_at, ends_at, seller_id, package)
                values ('live', $1, 'boats', 'NSW', 'Penrith', 1000, now() - interval '1 hour', now() + interval '3 days', $2, $3) returning id
                """, title, owner, package))!);
        mine = await Json(await client.GetAsync(new Uri("/api/account/store", UriKind.Relative)));
        Assert.True((bool)mine["store"]!["live"]!);
        Assert.False((bool)mine["setup_due"]!);
        Assert.Equal("431.20|359.70", $"{mine["payments"]![0]!["amount"]}|{mine["payments"]![0]!["setup"]}");

        var list = (await anon.GetFromJsonAsync<JsonArray>(new Uri("/api/stores", UriKind.Relative)))!;
        var card = list.Single((x) => (string?)x!["slug"] == slug)!;
        Assert.Equal("Tia Trades|Utes and vans, Penrith|#0B6E4F|Penrith|NSW", $"{card["name"]}|{card["tagline"]}|{card["colour"]}|{card["suburb"]}|{card["state"]}");
        Assert.Equal($"https://photos.example/storage/store-images/{logo}", (string?)card["logo_url"]);
        Assert.Null(card["licence"]);

        using var fresh = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var res = await fresh.CreateClient().GetAsync(new Uri($"/api/stores/{slug.ToUpperInvariant()}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("s-maxage=60", res.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var page = await Json(res);
        Assert.Equal("Tia Trades|Penrith|NSW", $"{page["store"]!["name"]}|{page["store"]!["suburb"]}|{page["store"]!["state"]}");
        Assert.Equal("Opening hours|Payment and pick-up", string.Join("|", page["store"]!["pages"]!.AsArray().Select((x) => (string?)x!["title"])));
        Assert.True((bool)page["id_verified"]!);
        Assert.Equal($"https://photos.example/storage/store-images/{logo}", (string?)page["store"]!["logo_url"]);
        Assert.Equal(new[] { lots[1], lots[0] }, page["lots"]!.AsArray().Select((l) => (long)l!["id"]!));
        Assert.StartsWith("Store Test", (string?)page["lots"]![0]!["title"], StringComparison.Ordinal);
        // each of its listings' cards carries its name and logo, as the reference site's dealer logo appears under a dealer's vehicles
        // on its search cards; a listing whose seller has no store on show carries none
        Assert.All(page["lots"]!.AsArray(), (l) => Assert.Equal($"Tia Trades|https://photos.example/storage/store-images/{logo}", $"{l!["store"]!["name"]}|{l["store"]!["logo_url"]}"));
        var other = (long)(await api.Database.RunAsync("""
            select l.id from lots l where l.status = 'live' and not exists (select 1 from stores s where s.owner_id = l.seller_id) order by l.id limit 1
            """))!;
        var cards = (await Json(await fresh.CreateClient().GetAsync(new Uri($"/api/lots/cards?ids={lots[1]},{other}", UriKind.Relative))))["lots"]!.AsArray();
        Assert.Equal(("Tia Trades", true), ((string?)cards[0]!["store"]!["name"], cards[1]!.AsObject().ContainsKey("store")));
        Assert.Null(cards[1]!["store"]);
        Assert.NotNull(page["fees"]);
        Assert.False(page["store"]!.AsObject().ContainsKey("owner_id"));
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(new Uri("/api/stores/no-such-store-here", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(new Uri("/api/stores/x", UriKind.Relative))).StatusCode);
        // its banners on its page, each with its picture's address; never how our decision went
        Assert.Equal("Utes on sale|Bull bars", string.Join("|", page["store"]!["promos"]!.AsArray().Select((x) => (string?)x!["alt"])));
        Assert.StartsWith("https://photos.example/storage/store-images/", (string?)page["store"]!["promos"]![0]!["url"], StringComparison.Ordinal);
        Assert.False(page["store"]!.AsObject().ContainsKey("approval"));

        // by name among the search bar's suggestions (migration 66), with what it has live, and with the counts asked for with nothing
        var shop = (await fresh.CreateClient().GetFromJsonAsync<JsonArray>(new Uri("/api/lots/search/suggest?text=tia+tr", UriKind.Relative)))!
            .Where((x) => (string?)x!["kind"] == "store").ToList();
        Assert.Contains(shop, (x) => (string?)x!["href"] == $"/stores/{slug}" && (string?)x["label"] == "Tia Trades" && (string?)x["sub"] == "Store" && (double)x["count"]! == 2);
        Assert.True(shop.Count <= 2);
        var counts = await Json(await fresh.CreateClient().GetAsync(new Uri("/api/lots/facets", UriKind.Relative)));
        Assert.Contains(counts["stores"]!.AsArray(), (x) => (string?)x!["slug"] == slug && (string?)x["name"] == "Tia Trades" && (long)x["n"]! == 2);
        Assert.False((await Json(await fresh.CreateClient().GetAsync(new Uri("/api/lots/facets?cat=boats", UriKind.Relative)))).ContainsKey("stores"));
    }

    [Fact]
    public async Task LogosAndBannersAreCheckedAndStripped()
    {
        var media = new FakeMedia();
        using var withMedia = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var owner = await MemberAsync("store-pictures@example.com");
        var client = Signed(withMedia.CreateClient(), owner, "store-pictures@example.com");

        var logo = await Json(await PictureAsync(client, "logo", Png(240, 240)));
        Assert.True((bool)logo["ok"]!);
        Assert.Equal(240, (long)logo["width"]!);
        var path = (string)logo["path"]!;
        Assert.Matches($"^{owner}/logo-[0-9a-f-]{{36}}\\.png$", path);
        var stored = media.Stored[$"{StoreEndpoints.ImageFolder}/{path}"];
        Assert.Equal("image/png", stored.Type);
        Assert.Equal(31536000, stored.MaxAge);
        Assert.DoesNotContain("Penrith", Encoding.Latin1.GetString(stored.Bytes), StringComparison.Ordinal);

        Assert.True((bool)(await Json(await PictureAsync(client, "banner", Png(960, 480))))["ok"]!);
        Assert.Equal("The banner needs to be wide: at least 960 pixels across, and twice as wide as it is tall.", await ErrorOf(await PictureAsync(client, "banner", Png(1200, 700))));
        Assert.Equal("The banner needs to be wide: at least 960 pixels across, and twice as wide as it is tall.", await ErrorOf(await PictureAsync(client, "banner", Png(900, 300))));
        Assert.Equal("The logo needs to be at least 120 × 120.", await ErrorOf(await PictureAsync(client, "logo", Png(119, 400))));
        // a banner for the carousel (migration 66): at least 960 across and 3 to 5 times as wide as it is tall
        var promo = await Json(await PictureAsync(client, "promo", Png(1200, 300)));
        Assert.Matches($"^{owner}/promo-[0-9a-f-]{{36}}\\.png$", (string)promo["path"]!);
        Assert.True((bool)(await Json(await PictureAsync(client, "promo", Png(1500, 300))))["ok"]!);
        const string PromoSize = "A banner needs to be at least 960 pixels across and 3 to 5 times as wide as it is tall (1200 × 300 is ideal).";
        Assert.Equal(PromoSize, await ErrorOf(await PictureAsync(client, "promo", Png(1200, 500))));
        Assert.Equal(PromoSize, await ErrorOf(await PictureAsync(client, "promo", Png(1600, 300))));
        Assert.Equal(PromoSize, await ErrorOf(await PictureAsync(client, "promo", Png(900, 200))));
        Assert.Equal("Use a JPEG, PNG or WebP image.", await ErrorOf(await PictureAsync(client, "logo", [.. "GIF89a"u8.ToArray(), 200, 0, 200, 0, 0, 0, 0])));
        Assert.Equal("Use a JPEG, PNG or WebP image.", await ErrorOf(await PictureAsync(client, "logo", "%PDF-1.7"u8.ToArray())));
        Assert.Equal("We couldn't read that image. Save it again and try again.", await ErrorOf(await PictureAsync(client, "logo", Png(200, 200)[..^12])));
        Assert.Equal("Choose an image.", await ErrorOf(await PictureAsync(client, "icon", Png(200, 200))));
        Assert.Equal("Choose an image.", await ErrorOf(await PictureAsync(client, "logo", null)));
        Assert.Equal("The image must be 1 MB or less. Save it smaller, or as a JPEG or WebP.", await ErrorOf(await PictureAsync(client, "logo", new byte[(1024 * 1024) + 1])));
        media.Refuse = true;
        Assert.Equal("Couldn't store the image. Please try again.", await ErrorOf(await PictureAsync(client, "logo", Png(200, 200))));
    }

    [Fact]
    public async Task InTestModeAMonthIsPaidStraightAway()
    {
        using var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await MemberAsync("store-test@example.com");
        var client = Signed(testMode.CreateClient(), owner, "store-test@example.com");
        Assert.Equal("Set up your store first.", await ErrorOf(await Post(client, "/api/stores/subscribe", new { })));
        Assert.Equal("You don't have a store.", await ErrorOf(await Post(client, "/api/stores/cancel", new { })));
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug = Slug(), name = "Tia Trades" })))["id"]!;
        Assert.Equal(NotApproved, await ErrorOf(await Post(client, "/api/stores/subscribe", new { })));
        await api.Database.RunAsync("update stores set approval = 'declined' where id = $1", id);
        Assert.Equal(NotApproved, await ErrorOf(await Post(client, "/api/stores/subscribe", new { })));
        await ApproveAsync(id);

        // the first month carries the setup, on its own line
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal("431.20|359.70|t|test_sub_" + id, (string?)await api.Database.RunAsync("""
            select concat_ws('|', p.amount, p.setup, s.paid_until > now() + interval '32 days', v.stripe_subscription)
            from store_payments p join stores s on s.id = p.store_id join store_private v on v.store_id = s.id where p.store_id = $1
            """, id));
        // paid for and not cancelled: nothing more to pay
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal(1L, (long?)await api.Database.RunAsync("select count(*) from store_payments where store_id = $1", id));

        // cancelling: up until the end of the month paid for (the grace taken off)
        var paidUntil = (DateTime)(await api.Database.RunAsync("select paid_until from stores where id = $1", id))!;
        var cancelled = await Json(await Post(client, "/api/stores/cancel", new { }));
        Assert.True((bool)cancelled["ok"]!);
        Assert.Equal(StoreBilling.Iso(new DateTimeOffset(paidUntil.ToUniversalTime()).AddDays(-3)), (string?)cancelled["until"]);
        Assert.Equal(1L, (long?)await api.Database.RunAsync("select count(*) from store_private where store_id = $1 and cancel_at is not null", id));

        // starting again after cancelling pays the next month, without the setup
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal("71.50,431.20", (string?)await api.Database.RunAsync("select string_agg(amount::text, ',' order by amount) from store_payments where store_id = $1", id));

        // without Stripe and outside test mode, nobody pays online
        var plain = api.MemberClient(await MemberAsync("store-nostripe@example.com"), "store-nostripe@example.com");
        await ApproveAsync((long)(await Json(await Post(plain, "/api/stores", new { slug = Slug(), name = "Plain Trades" })))["id"]!);
        Assert.Equal("Card payments aren't set up yet. Call us and we'll set up your store.", await ErrorOf(await Post(plain, "/api/stores/subscribe", new { })));
    }

    [Fact]
    public async Task StripesPageReturnAndCancelling()
    {
        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var owner = await MemberAsync("store-stripe@example.com");
        var client = Signed(withStripe.CreateClient(), owner, "store-stripe@example.com");
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug = Slug(), name = "Tia Trades" })))["id"]!;
        Assert.Equal(NotApproved, await ErrorOf(await Post(client, "/api/stores/subscribe", new { })));
        Assert.Empty(stripe.SubscriptionPages);
        await ApproveAsync(id);

        var started = await Json(await Post(client, "/api/stores/subscribe", new { }));
        Assert.StartsWith("https://checkout.stripe.example/", (string?)started["url"], StringComparison.Ordinal);
        var page = stripe.SubscriptionPages.Single();
        Assert.Equal([("Tyrebiter store: Tia Trades", 7150L, true), ("Store setup", 35970L, false)], page.Lines.Select((l) => (l.Name, l.AmountCents, l.Monthly)));
        Assert.Equal("Your store page on Tyrebiter, by the month. Includes GST.", page.Lines[0].Description);
        Assert.Equal("Once, with your first month. Includes GST.", page.Lines[1].Description);
        Assert.Equal("store", page.Metadata["kind"]);
        Assert.Equal(id.ToString(CultureInfo.InvariantCulture), page.Metadata["store_id"]);
        Assert.Equal(owner.ToString(), page.Metadata["owner_id"]);
        Assert.Equal("https://tyrebiter.com.au/account/store?session={CHECKOUT_SESSION_ID}", page.SuccessUrl);
        Assert.Equal("https://tyrebiter.com.au/account/store", page.CancelUrl);
        Assert.Matches($"^store-{id}-store-0-[0-9]+$", page.IdempotencyKey);
        Assert.Equal("store-stripe@example.com", page.Email);

        // back from Stripe: the first month recorded from Stripe's own invoice (the setup on its own line)
        var start = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var end = start + (30 * 86400);
        var meta = new JsonObject { ["kind"] = "store", ["store_id"] = id.ToString(CultureInfo.InvariantCulture), ["owner_id"] = owner.ToString() };
        stripe.Sessions["cs_test_store_1"] = new JsonObject
        {
            ["id"] = "cs_test_store_1", ["mode"] = "subscription", ["payment_status"] = "paid", ["metadata"] = meta.DeepClone(), ["invoice"] = $"in_store_{id}",
        };
        stripe.Invoices[$"in_store_{id}"] = new JsonObject
        {
            ["id"] = $"in_store_{id}", ["amount_paid"] = 43120, ["customer"] = "cus_store_1",
            ["parent"] = new JsonObject { ["subscription_details"] = new JsonObject { ["subscription"] = $"sub_store_{id}" } },
            ["lines"] = new JsonObject
            {
                ["data"] = new JsonArray(
                    new JsonObject { ["amount"] = 7150, ["period"] = new JsonObject { ["start"] = start, ["end"] = end }, ["parent"] = new JsonObject { ["subscription_item_details"] = new JsonObject() } },
                    new JsonObject { ["amount"] = 35970, ["period"] = new JsonObject { ["start"] = start, ["end"] = start }, ["parent"] = new JsonObject { ["invoice_item_details"] = new JsonObject() } }),
            },
        };
        var someoneElse = Signed(withStripe.CreateClient(), await MemberAsync("store-other@example.com"), "store-other@example.com");
        Assert.False((bool)(await Json(await Post(someoneElse, "/api/stores/subscribe", new { sessionId = "cs_test_store_1" })))["ok"]!);
        Assert.False((bool)(await Json(await Post(client, "/api/stores/subscribe", new { sessionId = "cs_test_store_1\n" })))["ok"]!);
        Assert.False((bool)(await Json(await Post(client, "/api/stores/subscribe", new { sessionId = "cs_unknown" })))["ok"]!);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { sessionId = "cs_test_store_1" })))["ok"]!);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { sessionId = "cs_test_store_1" })))["ok"]!);
        Assert.Equal($"431.20|359.70|sub_store_{id}|cus_store_1|1", (string?)await api.Database.RunAsync("""
            select concat_ws('|', p.amount, p.setup, v.stripe_subscription, v.stripe_customer, (select count(*) from store_payments where store_id = $1))
            from store_payments p join store_private v on v.store_id = p.store_id where p.store_id = $1
            """, id));
        // paid ahead: starting again sends nobody to Stripe
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Single(stripe.SubscriptionPages);

        // cancelling asks Stripe to stop at the period's end (on the subscription's item, in Stripe's newer answers)
        Assert.Equal("We couldn't cancel it with Stripe. Try again, or call us.", await ErrorOf(await Post(client, "/api/stores/cancel", new { })));
        stripe.Subscriptions[$"sub_store_{id}"] = new JsonObject
        {
            ["id"] = $"sub_store_{id}", ["cancel_at_period_end"] = true, ["items"] = new JsonObject { ["data"] = new JsonArray(new JsonObject { ["current_period_end"] = end }) },
        };
        var cancelled = await Json(await Post(client, "/api/stores/cancel", new { }));
        Assert.Equal(StoreBilling.Iso(DateTimeOffset.FromUnixTimeSeconds(end)), (string?)cancelled["until"]);
        Assert.Equal(new[] { $"sub_store_{id}", $"sub_store_{id}" }, stripe.Cancelled);
        Assert.Equal(end, (long?)await api.Database.RunAsync("select extract(epoch from cancel_at)::bigint from store_private where store_id = $1", id));
    }

    [Fact]
    public async Task TheIdCheck()
    {
        var plain = api.MemberClient(await MemberAsync("id-plain@example.com", verified: false), "id-plain@example.com");
        Assert.Equal("ID checks aren't set up yet.", await ErrorOf(await Post(plain, "/api/identity/start", new { })));
        var noDetails = api.MemberClient(await MemberAsync("id-nodetails@example.com", verified: false, details: false), "id-nodetails@example.com");
        Assert.Equal("Add your details first.", await ErrorOf(await Post(noDetails, "/api/identity/start", new { })));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(api.CreateClient(), "/api/identity/start", new { })).StatusCode);

        using (var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true")))
        {
            var member = await MemberAsync("id-test@example.com", verified: false);
            Assert.True((bool)(await Json(await Post(Signed(testMode.CreateClient(), member, "id-test@example.com"), "/api/identity/start", new { })))["test"]!);
            Assert.Equal("verified", (string?)await api.Database.RunAsync("select id_status from profiles where id = $1", member));
        }

        var stripe = new FakeStripe();
        using var withStripe = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IPayments>(stripe)));
        var seller = await MemberAsync("id-stripe@example.com", verified: false);
        var client = Signed(withStripe.CreateClient(), seller, "id-stripe@example.com");
        Assert.Equal("none", (string?)(await Json(await Post(client, "/api/identity/refresh", new { })))["status"]);
        var started = await Json(await Post(client, "/api/identity/start", new { returnTo = "/account/store?step=2" }));
        Assert.StartsWith("https://verify.stripe.example/", (string?)started["url"], StringComparison.Ordinal);
        Assert.Equal(("id-stripe@example.com", seller, "https://tyrebiter.com.au/account/store?step=2"), stripe.IdentityStarts[^1]);
        var session = (string?)await api.Database.RunAsync("select id_session_id from profiles where id = $1 and id_status = 'pending'", seller);
        Assert.StartsWith("vs_test_", session, StringComparison.Ordinal);
        await Post(client, "/api/identity/start", new { returnTo = "//evil.example/x" });
        Assert.Equal("https://tyrebiter.com.au/join?step=5&identity=return", stripe.IdentityStarts[^1].ReturnUrl);

        // Stripe's answer: the document's name and date of birth against the member's own
        session = (string?)await api.Database.RunAsync("select id_session_id from profiles where id = $1", seller);
        stripe.Identities[session!] = new IdentityFacts("verified", false, seller.ToString(), "SALLY", "Seller", null);
        Assert.Equal("verified", (string?)(await Json(await Post(client, "/api/identity/refresh", new { })))["status"]);
        Assert.Equal("verified", (string?)await api.Database.RunAsync("select id_status from profiles where id = $1", seller));
        stripe.Identities[session!] = new IdentityFacts("verified", false, seller.ToString(), "Sally", "Someone", null);
        Assert.Equal("failed", (string?)(await Json(await Post(client, "/api/identity/refresh", new { })))["status"]);

        // six a day: each costs money, and a flood is a sign of someone testing stolen documents
        for (var i = 0; i < 4; i++) await Post(client, "/api/identity/start", new { });
        var refused = await Post(client, "/api/identity/start", new { });
        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.Equal("Too many ID checks today. Try again tomorrow, or call us.", await ErrorOf(refused));
    }

    [Fact]
    public async Task ASaleOnAStoresAskingPriceListing()
    {
        // was/now (migration 67): a store's own asking-price listing, its price held 28 days, then a sale of up to 28 days,
        // lower during it, ended early or by the clock
        var owner = await MemberAsync("store-sale@example.com");
        var client = api.MemberClient(owner, "store-sale@example.com");
        var lot = await AskingAsync(owner, "Sale Test Hino 500", 20000);
        Task<HttpResponseMessage> Sale(object body) => Post(client, "/api/seller/sale-price", body);
        var mine = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/seller/listings", UriKind.Relative)))!;
        Assert.False((bool)mine["store"]!);
        Assert.Equal(Words("sale_store:sale prices are for stores"), await ErrorOf(await Sale(new { lotId = lot, price = 18000, days = 14 })));
        await LiveStoreAsync(client, Slug(), "Sale Trades");
        mine = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/seller/listings", UriKind.Relative)))!;
        Assert.True((bool)mine["store"]!);
        var row = mine["listings"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.True(DateTimeOffset.Parse((string)row["sale_from"]!, CultureInfo.InvariantCulture) < DateTimeOffset.UtcNow, row.ToJsonString());
        Assert.Equal("Which listing?", await ErrorOf(await Sale(new { lotId = "x", price = 18000, days = 14 })));
        Assert.Equal(Words("sale_days:a sale runs 1 to 28 days"), await ErrorOf(await Sale(new { lotId = lot, price = 18000, days = 29 })));
        Assert.Equal(Words("sale_days:a sale runs 1 to 28 days"), await ErrorOf(await Sale(new { lotId = lot, price = 18000, days = 1e12 })));
        Assert.Equal(Words("sale_price:a sale price is whole dollars, at least 5% off the price before the sale"), await ErrorOf(await Sale(new { lotId = lot, price = 18000.5, days = 14 })));
        var other = api.MemberClient(await MemberAsync("store-sale-2@example.com"), "store-sale-2@example.com");
        Assert.Equal(Words("not_found"), await ErrorOf(await Post(other, "/api/seller/sale-price", new { lotId = lot, price = 18000, days = 14 })));

        var res = await Sale(new { lotId = lot, price = "18000", days = 14 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sale = (await Json(res))["sale"]!;
        Assert.Equal((18000d, 20000d), ((double)sale["price"]!, (double)sale["was"]!));
        Assert.InRange(DateTimeOffset.Parse((string)sale["ends_at"]!, CultureInfo.InvariantCulture) - DateTimeOffset.UtcNow, TimeSpan.FromDays(14) - TimeSpan.FromMinutes(1), TimeSpan.FromDays(14));
        var listing = await api.CreateClient().GetStringAsync(new Uri($"/api/lots/{lot}", UriKind.Relative));
        Assert.Contains("\"was_price\":20000", listing, StringComparison.Ordinal);
        Assert.Contains("\"asking_price\":18000", listing, StringComparison.Ordinal);
        Assert.Equal(Words("sale_lower:to change a sale price, go lower"), await ErrorOf(await Sale(new { lotId = lot, price = 19000 })));
        res = await Sale(new { lotId = lot, price = 17000, days = 3 });
        Assert.Equal("17000|20000|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', asking_price::int, was_price::int, sale_ends_at > now() + interval '13 days') from lots where id = $1", lot));
        res = await Sale(new { lotId = lot, end = true });
        Assert.True((bool)(await Json(res))["ended"]!);
        Assert.Equal("20000", (string?)await api.Database.RunAsync("select concat_ws('|', asking_price::int, was_price, sale_ends_at) from lots where id = $1", lot));
        Assert.False((bool)(await Json(await Sale(new { lotId = lot, end = true })))["ended"]!);
        Assert.StartsWith("It can go on sale from ", await ErrorOf(await Sale(new { lotId = lot, price = 18000, days = 7 })), StringComparison.Ordinal);
        // the clock ends a sale that has run its time
        await api.Database.RunAsync("update lots set price_since = now() - interval '29 days' where id = $1", lot);
        Assert.Equal(Words("sale_price:a sale price is whole dollars, at least 5% off the price before the sale"), await ErrorOf(await Sale(new { lotId = lot, price = 19001, days = 7 })));
        Assert.Equal(HttpStatusCode.OK, (await Sale(new { lotId = lot, price = 19000, days = 7 })).StatusCode);
        await api.Database.RunAsync("update lots set sale_ends_at = now() - interval '1 minute' where id = $1", lot);
        await api.Database.RunAsync("select end_due_sales()");
        Assert.Equal("20000", (string?)await api.Database.RunAsync("select concat_ws('|', asking_price::int, was_price) from lots where id = $1", lot));
    }

    [Fact]
    public async Task EachStoreHearsHowItsMonthWent()
    {
        // the monthly stats email (migration 67): last month's numbers for a store on show, in words, once a month, unless
        // the store turns it off
        var owner = await MemberAsync("store-stats@example.com");
        var client = api.MemberClient(owner, "store-stats@example.com");
        var slug = Slug();
        var store = await LiveStoreAsync(client, slug, "Stats Trades");
        var lot = await AskingAsync(owner, "Stats Test Isuzu NPR", 30000);
        await api.Database.RunAsync("update lots set published_at = '2026-11-05T00:00:00Z' where id = $1", lot);
        await api.Database.RunAsync("""
            insert into web_events (at, kind, path, page, lot_id, visitor, source, device, region)
            select '2026-11-10T02:00:00Z', 'view', '/lot/' || $1, 'lot', $1, 'v' || g, 'google', 'mobile', 'QLD' from generate_series(1, 25) g
            """, lot);
        var clock = api.Services.GetRequiredService<Clock>();
        Assert.True(await clock.StoreStatsAsync("2026-11") >= 1);
        var stats = JsonNode.Parse((string)(await api.Database.RunAsync("select store_month_stats($1, '2026-11-01')::text", store))!) as JsonObject;
        var body = StoreStats.Body(stats, "2026-11");
        Assert.Equal($"Your store in November 2026|{body}|{owner}", (string?)await api.Database.RunAsync(
            "select concat_ws('|', title, body, user_id) from outbox where dedupe_key = $1 and kind = 'store_stats'", $"store-stats:{store}:2026-11:email"));
        Assert.Equal(
            "Here's how your store did in November 2026.\nYour listings were viewed 25 times.\n1 new listing went live, and you have 1 live now.\nWhere they looked from: Queensland 100%.\n"
            + "What they looked on: a phone 100%.\nHow they found your listings: search engines 100%.\nYour most viewed listing:\n1. Stats Test Isuzu NPR: 25 views\n"
            + "A visitor counts once a day, and nothing here says who anyone is. Turn these emails off on Your store.", body);
        Assert.Equal(0L, await clock.StoreStatsAsync("2026-11"));
        // turned off on Your store: none the next month
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/stores", new { slug, name = "Stats Trades", stats_email = false })).StatusCode);
        Assert.False((bool)(await api.Database.RunAsync("select stats_email from stores where id = $1", store))!);
        Assert.False((bool)JsonNode.Parse(await client.GetStringAsync(new Uri("/api/account/store", UriKind.Relative)))!["store"]!["stats_email"]!);
        await clock.StoreStatsAsync("2026-12");
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from outbox where dedupe_key = $1", $"store-stats:{store}:2026-12:email"));
        // anything but a yes or no leaves it as it is
        await Post(client, "/api/stores", new { slug, name = "Stats Trades", stats_email = "yes" });
        Assert.False((bool)(await api.Database.RunAsync("select stats_email from stores where id = $1", store))!);
    }
}
