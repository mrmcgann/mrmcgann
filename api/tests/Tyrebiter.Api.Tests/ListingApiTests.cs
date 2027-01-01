using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>Photos kept in memory, as the API hands them to Cloud Storage.</summary>
internal sealed class FakeMedia : IMediaStore
{
    public ConcurrentDictionary<string, (byte[] Bytes, string Type, int MaxAge)> Stored { get; } = new();
    public ConcurrentQueue<string> Removed { get; } = new();
    public bool Refuse { get; set; }

    public Task<bool> PutAsync(string folder, string path, byte[] bytes, string contentType, int maxAge = 3600)
    {
        if (Refuse) return Task.FromResult(false);
        return Task.FromResult(Stored.TryAdd($"{folder}/{path}", (bytes, contentType, maxAge)));
    }

    public Task DeleteAsync(string folder, IReadOnlyCollection<string> paths)
    {
        foreach (var p in paths)
        {
            Removed.Enqueue($"{folder}/{p}");
            Stored.TryRemove($"{folder}/{p}", out _);
        }
        return Task.CompletedTask;
    }

    public ConcurrentQueue<string> Read { get; } = new();

    public Task<byte[]?> GetAsync(string folder, string path, long maxBytes)
    {
        Read.Enqueue($"{folder}/{path}");
        return Task.FromResult(Stored.TryGetValue($"{folder}/{path}", out var x) && x.Bytes.LongLength <= maxBytes ? x.Bytes : null);
    }
}

/// <summary>Answers every request with one status, and keeps what was sent.</summary>
internal sealed class Recorder(HttpStatusCode status) : HttpMessageHandler
{
    public List<(HttpMethod Method, Uri Uri, Dictionary<string, string> Headers, byte[] Body)> Sent { get; } = [];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var headers = request.Headers.Concat(request.Content?.Headers ?? Enumerable.Empty<KeyValuePair<string, IEnumerable<string>>>())
            .ToDictionary((h) => h.Key.ToLowerInvariant(), (h) => string.Join(",", h.Value));
        Sent.Add((request.Method, request.RequestUri!, headers, request.Content is null ? [] : await request.Content.ReadAsByteArrayAsync(cancellationToken)));
        return new HttpResponseMessage(status) { Content = new StringContent("{}") };
    }
}

/// <summary>List an item: the seller's drafts step by step, the seller terms, deleting a draft, and its photos.</summary>
[Collection("api")]
public sealed class ListingApiTests(ApiFactory api)
{
    private static int mobiles;
    private static readonly string[] AllAcks = ["owner", "handover", "viewings", "true"];
    private static readonly string[] ThreeAcks = ["owner", "handover", "viewings"];
    private static readonly int[] SortsAfterOrder = [0, 2];

    // a photo carrying the place it was taken (EXIF "GPS -27.4698 153.0251"), and what's kept of it: the website's own case
    private static readonly byte[] JpegWithPlace = Convert.FromBase64String(
        "/9j/4AAJSkZJRgABAv/hAB1FeGlmAABHUFMgLTI3LjQ2OTggMTUzLjAyNTH/4gAVSUNDX1BST0ZJTEUAY29sb3Vyc//hAD5odHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvADx4OnhtcG1ldGE+QnJpc2JhbmU8L3g6eG1wbWV0YT7/7QAbUGhvdG9zaG9wIDMuMAA4QklNIEJ5bGluZf/uAAlBZG9iZQBk//4AFlRha2VuIGF0IDEgU2FtcGxlIFN0/9sABgABAgP/wAAICAABAAEB/9oABQECAxL/ADT/01Z4/9n/2P/hAAxFeGlmAABHUFMy/9k=");
    private static readonly byte[] JpegKept = Convert.FromBase64String(
        "/9j/4AAJSkZJRgABAv/iABVJQ0NfUFJPRklMRQBjb2xvdXJz/+4ACUFkb2JlAGT/2wAGAAECA//AAAgIAAEAAQH/2gAFAQIDEv8ANP/TVnj/2Q==");
    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAQEAAAEBCAIAAAABAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

    private async Task<Guid> MemberAsync(string email, bool details = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        if (details)
            await api.Database.RunAsync("""
                update profiles set details_done = true, first_name = 'Sal', last_name = 'Seller', mobile = $2, mobile_verified = true, authenticated_at = now(),
                  terms_version = (select value->>'buyer_version' from settings where key = 'terms')
                where id = $1
                """, id, $"0478{Interlocked.Increment(ref mobiles) + 300000:D6}");
        return id;
    }

    /// <summary>A member name nobody has: letters only (six digits in a name read as a phone number).</summary>
    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, object body) => client.PostAsJsonAsync(new Uri("/api/listings", UriKind.Relative), body);

    private static Task<HttpResponseMessage> Send(HttpClient client, HttpMethod method, object body) =>
        client.SendAsync(new HttpRequestMessage(method, new Uri("/api/listings/photos", UriKind.Relative)) { Content = JsonContent.Create(body) });

    private static async Task<HttpResponseMessage> PhotoAsync(HttpClient client, string? lotId, byte[]? bytes, string name = "photo.jpg")
    {
        using var form = new MultipartFormDataContent();
        if (lotId is not null) form.Add(new StringContent(lotId), "lotId");
        if (bytes is not null) form.Add(new ByteArrayContent(bytes), "file", name);
        return await client.PostAsync(new Uri("/api/listings/photos", UriKind.Relative), form);
    }

    /// <summary>A ute, filled in up to the step asked for (as the List an item pages send it).</summary>
    private static Dictionary<string, object> Form(string step = "delivery", string reserve = "18000") => step switch
    {
        "category" => new() { ["category"] = "cars", ["kind"] = "ute" },
        "details" => new(Form("category"))
        {
            ["title"] = "Toyota HiLux SR5 dual cab", ["description"] = "One owner, serviced on time, towbar and canopy, small dent on the tailgate.",
            ["make"] = "Toyota", ["model"] = "HiLux", ["year"] = "2019", ["odometer"] = "98500", ["registration"] = "unregistered",
            ["suburb"] = "Penrith", ["state"] = "NSW", ["postcode"] = "2750",
        },
        "price" => new(Form("details")) { ["start_price"] = "15000", ["reserve"] = reserve, ["buy_now"] = "25000" },
        _ => new(Form("price", reserve)) { ["pickup"] = "allowed", ["pay_methods"] = new[] { "bank" } },
    };

    private async Task<long> SaveAsync(HttpClient client, string step = "delivery")
    {
        var res = await Post(client, new { op = "save", step, form = Form(step) });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (long)(await Json(res))["id"]!;
    }

    [Fact]
    public async Task ADraftIsSavedStepByStep()
    {
        var anon = api.CreateClient();
        var noDraft = await anon.GetAsync(new Uri("/api/listings?id=1", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, noDraft.StatusCode);
        Assert.Equal("Log in first.", await ErrorOf(noDraft));

        var newcomer = api.MemberClient(await MemberAsync("newcomer@example.com", details: false), "newcomer@example.com");
        Assert.Equal("Add your details and check your mobile number first.", await ErrorOf(await Post(newcomer, new { op = "save", form = Form("category") })));

        var seller = await MemberAsync("drafts@example.com");
        var client = api.MemberClient(seller, "drafts@example.com");
        Assert.Equal("Unknown request.", await ErrorOf(await Post(client, new { op = "publish" })));
        // each step is checked with the website's words, up to the one they've reached
        Assert.Equal("Choose what kind of car it is.", await ErrorOf(await Post(client, new { op = "save", step = "category", form = new { category = "cars" } })));
        Assert.Equal("The title is 5 to 80 characters.", await ErrorOf(await Post(client, new { op = "save", step = "details", form = Form("category") })));

        // a new draft keeps a reserve however far it got ("$12,000" is 12000)
        var made = await Post(client, new { op = "save", step = "category", form = new Dictionary<string, object>(Form("category")) { ["reserve"] = "$12,000" } });
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var id = (long)(await Json(made))["id"]!;
        Assert.Equal("draft|auction|cars|ute|car|tangerine|" + seller, (string?)await api.Database.RunAsync(
            "select concat_ws('|', status, method, category, kind, vehicle_type, backdrop, seller_id) from lots where id = $1", id));
        Assert.Equal(12000m, (decimal?)await api.Database.RunAsync("select reserve_price from lot_private where lot_id = $1", id));

        // later steps update it; the reserve only from the price step on
        Assert.Equal(HttpStatusCode.OK, (await Post(client, new { op = "save", id, step = "details", form = new Dictionary<string, object>(Form("details")) { ["reserve"] = "99999" } })).StatusCode);
        Assert.Equal(12000m, (decimal?)await api.Database.RunAsync("select reserve_price from lot_private where lot_id = $1", id));
        Assert.Equal("The reserve can't be below the starting price.", await ErrorOf(await Post(client, new { op = "save", id = id.ToString(CultureInfo.InvariantCulture), step = "price", form = Form("price", "9000") })));
        var priced = await Post(client, new { op = "save", id = id.ToString(CultureInfo.InvariantCulture), step = "price", form = Form("price") });
        Assert.Equal(id, (long)(await Json(priced))["id"]!);
        Assert.Equal("Toyota HiLux SR5 dual cab|Toyota|2019|98500|15000.00|25000.00|18000.00", (string?)await api.Database.RunAsync(
            "select concat_ws('|', l.title, l.make, l.year, l.odometer, l.start_price, l.buy_now_price, p.reserve_price) from lots l join lot_private p on p.lot_id = l.id where l.id = $1", id));

        // read back as the form, with its photos and what's been confirmed
        var draft = await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative)));
        Assert.Equal(id, (long)draft["id"]!);
        Assert.Equal("draft", (string?)draft["status"]);
        Assert.Equal("18000", (string?)draft["form"]!["reserve"]);
        Assert.Equal("Penrith", (string?)draft["form"]!["suburb"]);
        Assert.Equal("25000", (string?)draft["form"]!["buy_now"]);
        Assert.Empty(draft["photos"]!.AsArray());
        Assert.False((bool)draft["confirmed"]!);
        Assert.Equal("", (string?)draft["address"]);

        Assert.Equal("Which listing?", await ErrorOf(await client.GetAsync(new Uri("/api/listings?id=abc", UriKind.Relative))));
        Assert.Equal("Which listing?", await ErrorOf(await client.GetAsync(new Uri("/api/listings", UriKind.Relative))));
        var stranger = api.MemberClient(await MemberAsync("stranger@example.com"), "stranger@example.com");
        var notTheirs = await stranger.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, notTheirs.StatusCode);
        Assert.Equal("We couldn't find that listing in your account.", await ErrorOf(notTheirs));
        Assert.Equal(HttpStatusCode.NotFound, (await Post(stranger, new { op = "save", id, step = "category", form = Form("category") })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Post(client, new { op = "save", id = 1.5, step = "category", form = Form("category") })).StatusCode);

        // once it's listed, it isn't changed here
        await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", id);
        Assert.Equal("It's listed now, so it can't be changed here. Ask us if something needs correcting.",
            await ErrorOf(await Post(client, new { op = "save", id, step = "category", form = Form("category") })));

        // 20 unfinished at most
        await api.Database.RunAsync("""
            insert into lots (status, title, category, vehicle_type, state, suburb, postcode, start_price, ends_at, method, seller_id)
            select 'draft', 'Spare ute ' || n, 'cars', 'car', 'NSW', 'Penrith', '2750', 1, now() + interval '30 days', 'auction', $1 from generate_series(1, 20) n
            """, seller);
        Assert.Equal("You have 20 listings you haven't finished. Finish or delete some first.",
            await ErrorOf(await Post(client, new { op = "save", step = "category", form = Form("category") })));
    }

    [Fact]
    public async Task APersonalMembershipThatHasListedItsShareHearsItBeforeItPays()
    {
        var seller = await MemberAsync("share@example.com");
        var client = api.MemberClient(seller, "share@example.com");
        var id = await SaveAsync(client);
        // three vehicles listed in the last 12 months, however they ended
        await api.Database.RunAsync("""
            insert into lots (status, title, category, vehicle_type, state, suburb, postcode, start_price, ends_at, method, seller_id, published_at)
            select 'passed', 'Ute ' || n, 'cars', 'car', 'NSW', 'Penrith', '2750', 1, now() - interval '1 day', 'auction', $1, now() - interval '2 months' from generate_series(1, 3) n
            """, seller);
        var refused = await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = AllAcks, agree = true }));
        Assert.StartsWith("Not ready to publish: a personal membership can list 3 vehicles in 12 months, and this one has listed 3", refused, StringComparison.Ordinal);
        Assert.Contains("switch to a business membership", refused, StringComparison.Ordinal);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from listing_fees where lot_id = $1", id));
        // one in trade has no such limit
        await api.Database.RunAsync("update profiles set membership = 'business', company_name = 'Share Motors', business_since = now() where id = $1", seller);
        await api.Database.RunAsync("update lots set seller_type = 'business' where id = $1", id);
        Assert.StartsWith("Add the street address", await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = AllAcks, agree = true })), StringComparison.Ordinal);
    }

    [Fact]
    public async Task TheSellerTermsAddressAndAccount()
    {
        var seller = await MemberAsync("terms@example.com");
        var client = api.MemberClient(seller, "terms@example.com");
        var id = await SaveAsync(client);
        var acks = AllAcks;
        var bank = new { name = "S Seller", bsb = "123 456", account = "1234 5678" };
        var name = Letters("sal");

        Assert.Equal("Tick each box to agree to it.", await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = ThreeAcks })));
        Assert.Equal("Tick the box to accept the seller terms.", await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = acks })));
        Assert.Equal("Add the street address where it is. Buyers get it only once you've confirmed their payment.",
            await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = acks, agree = true, address = "  12 Ab " })));
        Assert.Equal("Add the account the buyer pays into (name, 6-digit BSB and account number). They see it only once they've won.",
            await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith" })));
        Assert.Equal("Choose your member name: it's shown on your listing instead of your real name.", await ErrorOf(await Post(client, new
        {
            op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith", bank,
        })));
        var badName = await Post(client, new { op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith", bank, memberName = "x" });
        Assert.Equal(HttpStatusCode.BadRequest, badName.StatusCode);
        Assert.Equal("A member name is 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number.", await ErrorOf(badName));
        // a name the database refuses (taken) in the member name page's words
        var other = await MemberAsync("taken@example.com");
        var taken = Letters("tkn");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", other, taken);
        Assert.Equal("That member name is taken. Try another.", await ErrorOf(await Post(client, new
        {
            op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith", bank, memberName = taken.ToUpperInvariant(),
        })));

        // what the form says about a business is never taken: a personal membership's listing is a private seller's (migration 87)
        var ok = await Post(client, new
        {
            op = "confirm", id, acknowledgements = acks.Append("extra"), agree = true, address = "  12 Mulgoa Road, Penrith ", addressNotes = "Gate code at the shed",
            bank, business = true, gst = 1, abn = "51 824 753 556", memberName = name,
        });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.True((bool)(await Json(ok))["ok"]!);
        Assert.Equal("signed|market-2026-12-31|Sal Seller|49|no|f|individual|{owner,handover,viewings,true}|t", (string?)await api.Database.RunAsync("""
            select concat_ws('|', status, version, signed_name, fees->>'listing_fee', disclosures->>'business', gst_registered, abn, owner_type, acknowledgements, ip is not null)
            from seller_agreements where lot_id = $1
            """, id));
        Assert.Equal("no|private|12 Mulgoa Road, Penrith|Gate code at the shed", (string?)await api.Database.RunAsync(
            "select concat_ws('|', l.disclosures->>'business', l.gst_status, p.seller_address, p.pickup_notes) from lots l join lot_private p on p.lot_id = l.id where l.id = $1", id));
        // (the account's sealed as it's kept: Security/Vault.cs)
        Assert.Matches(@"^S Seller\|123-456\|s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]+:678\|$", (string)(await api.Database.RunAsync(
            "select concat_ws('|', account_name, bsb, account_number, coalesce(payid, '')) from seller_bank where seller_id = $1", seller))!);
        Assert.Equal(name, (string?)await api.Database.RunAsync("select name from member_names where user_id = $1", seller));

        var draft = await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative)));
        Assert.True((bool)draft["confirmed"]!);
        Assert.Equal("12 Mulgoa Road, Penrith", (string?)draft["address"]);
        Assert.Equal("Gate code at the shed", (string?)draft["addressNotes"]);

        // confirming again replaces the agreement (the member name stays); now a business member, registered for GST, paid by PayID
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(new Uri("/api/account/business", UriKind.Relative),
            new { company = "Sal's Machinery", abn = "51 824 753 556", gst = true, @switch = true })).StatusCode);
        await api.Database.RunAsync("update lots set pay_methods = '{payid}' where id = $1", id);
        Assert.Equal("Add your PayID (an email address, mobile number or ABN).", await ErrorOf(await Post(client, new
        {
            op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith", bank,
        })));
        Assert.Equal(HttpStatusCode.OK, (await Post(client, new
        {
            op = "confirm", id, acknowledgements = acks, agree = true, address = "12 Mulgoa Road, Penrith", bank = new { name = "S Seller", bsb = "123456", account = "12345678", payid = "sal@example.com" },
        })).StatusCode);
        Assert.Equal("superseded:1 signed:1", (string?)await api.Database.RunAsync(
            "select string_agg(status || ':' || n, ' ' order by status desc) from (select status, count(*) n from seller_agreements where lot_id = $1 group by status) s", id));
        Assert.Equal("yes|inc|business|company|51824753556|t", (string?)await api.Database.RunAsync("""
            select concat_ws('|', l.disclosures->>'business', l.gst_status, l.seller_type, a.owner_type, a.abn, a.gst_registered)
            from lots l join seller_agreements a on a.lot_id = l.id and a.status = 'signed' where l.id = $1
            """, id));
        Assert.Equal("sal@example.com", api.Services.GetRequiredService<Security.Vault>().PayId(seller, (string?)await api.Database.RunAsync("select payid from seller_bank where seller_id = $1", seller)));

        await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", id);
        Assert.Equal("It's listed already.", await ErrorOf(await Post(client, new { op = "confirm", id, acknowledgements = acks, agree = true })));
    }

    [Fact]
    public async Task PhotosAreStrippedStoredOrderedAndRemoved()
    {
        var media = new FakeMedia();
        using var withMedia = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var seller = await MemberAsync("photos@example.com");
        var client = withMedia.CreateClient();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(seller, "photos@example.com"));
        var id = await SaveAsync(client, "category");
        var lot = id.ToString(CultureInfo.InvariantCulture);

        // the place it was taken never reaches storage
        var first = await Json(await PhotoAsync(client, lot, JpegWithPlace));
        Assert.True((bool)first["ok"]!);
        var firstPhoto = first["photo"]!.AsObject();
        Assert.Matches($"^{id}/[0-9a-f-]{{36}}\\.jpg$", (string)firstPhoto["path"]!);
        Assert.Equal(0, (int)firstPhoto["sort"]!);
        // its address, for the apps (photoUrl())
        Assert.Equal($"https://photos.example/storage/lot-photos/{firstPhoto["path"]}", (string?)firstPhoto["url"]);
        var stored = media.Stored[$"{ListingsEndpoints.PhotoFolder}/{firstPhoto["path"]}"];
        Assert.Equal(JpegKept, stored.Bytes);
        Assert.Equal("image/jpeg", stored.Type);
        Assert.Equal(3600, stored.MaxAge);
        Assert.DoesNotContain("GPS", Encoding.Latin1.GetString(stored.Bytes), StringComparison.Ordinal);

        var second = (await Json(await PhotoAsync(client, $" {lot} ", Png, "photo.png")))["photo"]!.AsObject();
        Assert.EndsWith(".png", (string)second["path"]!, StringComparison.Ordinal);
        Assert.Equal(1, (int)second["sort"]!);
        Assert.Equal("image/png", media.Stored[$"{ListingsEndpoints.PhotoFolder}/{second["path"]}"].Type);

        Assert.Equal("Photos must be JPEG, PNG or WebP.", await ErrorOf(await PhotoAsync(client, lot, Encoding.UTF8.GetBytes("%PDF-1.7 not a photo"))));
        Assert.Equal("Choose a photo.", await ErrorOf(await PhotoAsync(client, lot, null)));
        Assert.Equal("Choose a photo.", await ErrorOf(await PhotoAsync(client, "abc", JpegWithPlace)));
        Assert.Equal("Choose a photo.", await ErrorOf(await client.PostAsJsonAsync(new Uri("/api/listings/photos", UriKind.Relative), new { lotId = id })));
        // no lotId is Number(null): 0, a listing nobody has
        Assert.Equal(HttpStatusCode.NotFound, (await PhotoAsync(client, null, JpegWithPlace)).StatusCode);
        Assert.Equal("That photo is too big. Try a smaller one.", await ErrorOf(await PhotoAsync(client, lot, new byte[(8 * 1024 * 1024) + 1])));
        media.Refuse = true;
        Assert.Equal("We couldn't store that photo. Try again.", await ErrorOf(await PhotoAsync(client, lot, JpegWithPlace)));
        media.Refuse = false;

        var stranger = withMedia.CreateClient();
        stranger.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(await MemberAsync("nosy@example.com"), "nosy@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await PhotoAsync(stranger, lot, JpegWithPlace)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(stranger, HttpMethod.Put, new { lotId = id, order = Array.Empty<string>() })).StatusCode);

        // the seller's order (Postgres reads an id in capitals or braces as the same id)
        var firstId = (string)firstPhoto["id"]!;
        var secondId = (string)second["id"]!;
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Put, new { lotId = id, order = new[] { $"{{{secondId.ToUpperInvariant()}}}", "not-an-id", firstId } })).StatusCode);
        var photos = (await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative))))["photos"]!.AsArray();
        Assert.Equal(new[] { secondId, firstId }, photos.Select((p) => (string)p!["id"]!));
        Assert.Equal(SortsAfterOrder, photos.Select((p) => (int)p!["sort"]!));
        Assert.All(photos, (p) => Assert.Equal($"https://photos.example/storage/lot-photos/{p!["path"]}", (string?)p["url"]));

        Assert.Equal("That photo has gone already.", await ErrorOf(await Send(client, HttpMethod.Delete, new { lotId = id, id = "nonsense" })));
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Delete, new { lotId = id, id = secondId.Replace("-", "", StringComparison.Ordinal) })).StatusCode);
        Assert.Contains($"{ListingsEndpoints.PhotoFolder}/{second["path"]}", media.Removed);
        Assert.Equal(1L, (long?)await api.Database.RunAsync("select count(*) from lot_photos where lot_id = $1", id));

        // the database's limit, in its own words; the photo it refused isn't kept
        await api.Database.RunAsync("insert into lot_photos (lot_id, path, sort) select $1, $1 || '/filler-' || n || '.jpg', n from generate_series(1, 9) n", id);
        var refused = await PhotoAsync(client, lot, JpegWithPlace);
        Assert.Equal("A listing can have 10 photos and videos in total. Remove one first.", await ErrorOf(refused));
        Assert.Single(media.Stored);
        Assert.Equal(2, media.Removed.Count);

        // deleting the draft removes its photos
        var deleted = await Post(client, new { op = "delete", id });
        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        Assert.Equal("cancelled", (string?)await api.Database.RunAsync("select status from lots where id = $1", id));
        Assert.Contains($"{ListingsEndpoints.PhotoFolder}/{id}/filler-9.jpg", media.Removed);
        Assert.Empty(media.Stored);
        Assert.Equal("Only a listing that isn't live yet can be deleted.", await ErrorOf(await Post(client, new { op = "delete", id })));
    }

    /// <summary>The form a GET gives back, with some fields changed (the way the edit page sends it).</summary>
    private static JsonObject Changed(JsonObject form, params (string Key, JsonNode? Value)[] changes)
    {
        var f = (JsonObject)form.DeepClone();
        foreach (var (k, v) in changes) f[k] = v;
        return f;
    }

    private static string Words(string code) => Wording.ErrorWords.Friendly(code).Text;

    [Fact]
    public async Task ASellerEditsTheirLiveListingUntilTheFirstBid()
    {
        var seller = await MemberAsync("edits@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", seller, Letters("edit"));
        const string topUp = """
            with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, $2, 1, $2 + 1, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
            select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
            """;
        await api.Database.RunAsync(topUp, seller, 40m);
        var client = api.MemberClient(seller, "edits@example.com");
        // a ute with an $18,000 reserve: Basic is $39 in its price band, from the balance; live for 7 days
        var id = await SaveAsync(client);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sal Seller', '{}', '{}')", id, seller);
        await api.Database.RunAsync("update lot_private set seller_address = 'Sample address, Penrith NSW 2750' where lot_id = $1", id);
        var listed = await client.PostAsJsonAsync(new Uri("/api/listing-fee", UriKind.Relative), new { lotId = id, plan = new { package = "basic" }, method = "balance", options = new { run_days = 7, end_hour = 19 } });
        Assert.True((bool)(await Json(listed))["live"]!);

        // what the edit page gets: it can be changed, what stays, and when it closes
        var got = await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative)));
        Assert.Equal("live", (string?)got["status"]);
        Assert.Equal("open|category,state,sale,run_days,end_hour", $"{got["edit"]!["state"]}|{string.Join(',', got["edit"]!["locks"]!.AsArray().Select((x) => (string?)x))}");
        Assert.Equal((string?)await api.Database.RunAsync("select to_jsonb(ends_at) #>> '{}' from lots where id = $1", id), (string?)got["edit"]!["closes"]);
        var form = got["form"]!.AsObject();
        Assert.Equal("7|19|18000", $"{form["run_days"]}|{form["end_hour"]}|{form["reserve"]}");

        // a change to its details: saved, shown on the listing
        var res = await Post(client, new { op = "edit", id, form = Changed(form, ("odometer", "99000"), ("title", "Toyota HiLux SR5 dual cab, one owner")) });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var saved = await Json(res);
        Assert.Equal("true|0|false", $"{saved["ok"]}|{saved["paid"]}|{saved["extended"]}");
        Assert.Equal("title,odometer", (string?)await api.Database.RunAsync("select string_agg(field, ',' order by id) from lot_corrections where lot_id = $1", id));
        form = (await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative))))["form"]!.AsObject();

        // what stays, in the words the database uses; the form's own checks first
        Assert.Equal(Words("edit_state"), await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("state", "QLD")) })));
        Assert.Equal(Words("edit_close"), await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("run_days", "10")) })));
        Assert.Equal(Words("edit_category"), await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("category", "trucks"), ("kind", "tipper")) })));
        Assert.Equal("The reserve can't be below the starting price.", await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("reserve", "100")) })));

        // a reserve in the next band ($49): the $10 difference is asked for first, then taken from the balance
        res = await Post(client, new { op = "edit", id, form = Changed(form, ("reserve", "22000")) });
        Assert.Equal(HttpStatusCode.PaymentRequired, res.StatusCode);
        var fee = await Json(res);
        Assert.Equal($"edit_fee|10|{Words("edit_fee:10")}", $"{fee["code"]}|{fee["due"]}|{fee["error"]}");
        Assert.Equal("That puts it in a higher price band, so it costs $10 more to list. It comes off your balance.", (string?)fee["error"]);
        Assert.Equal("This needs $10 and your balance has $1. Top up first.", await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("reserve", "22000")), pay = 10 })));
        await api.Database.RunAsync(topUp, seller, 20m);
        res = await Post(client, new { op = "edit", id, form = Changed(form, ("reserve", "22000")), pay = "10" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(10m, (decimal)(await Json(res))["paid"]!);
        Assert.Equal("22000|2|11", (string?)await api.Database.RunAsync(
            "select concat_ws('|', (select reserve_price::int from lot_private where lot_id = $1), listing_lot_band($1), (select sum(amount)::int from balance_entries where user_id = $2))", id, seller));

        // once there's a bid, the details stay as bidders saw them
        var bidder = await MemberAsync("edit.bidder@example.com");
        Assert.Equal(HttpStatusCode.OK, (await api.MemberClient(bidder, "edit.bidder@example.com").PostAsJsonAsync(new Uri("/api/bid", UriKind.Relative), new { lotId = id, max = 15000 })).StatusCode);
        Assert.Equal("bids", (string?)(await Json(await client.GetAsync(new Uri($"/api/listings?id={id}", UriKind.Relative))))["edit"]!["state"]);
        Assert.Equal(Words("edit_bids"), await ErrorOf(await Post(client, new { op = "edit", id, form = Changed(form, ("odometer", "100000")) })));

        // never someone else's; a draft isn't edited here (it's saved step by step)
        var other = api.MemberClient(await MemberAsync("not.mine@example.com"), "not.mine@example.com");
        Assert.Equal(HttpStatusCode.NotFound, (await Post(other, new { op = "edit", id, form })).StatusCode);
        var draft = await SaveAsync(client, "details");
        Assert.Null((await Json(await client.GetAsync(new Uri($"/api/listings?id={draft}", UriKind.Relative))))["edit"]);
        Assert.Equal(Words("edit_closed"), await ErrorOf(await Post(client, new { op = "edit", id = draft, form })));
    }

    [Fact]
    public async Task StaffFindTakeDownCorrectAndRefundAListing()
    {
        var seller = await MemberAsync("staff.tools.seller@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", seller, Letters("tools"));
        await api.Database.RunAsync("""
            with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, 40, 1, 41, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
            select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
            """, seller);
        var client = api.MemberClient(seller, "staff.tools.seller@example.com");
        var id = await SaveAsync(client);
        await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sal Seller', '{}', '{}')", id, seller);
        await api.Database.RunAsync("update lot_private set seller_address = 'Sample address, Penrith NSW 2750' where lot_id = $1", id);
        var listed = await client.PostAsJsonAsync(new Uri("/api/listing-fee", UriKind.Relative), new { lotId = id, plan = new { package = "basic" }, method = "balance", options = new { run_days = 7, end_hour = 19 } });
        Assert.True((bool)(await Json(listed))["live"]!);
        var bidder = await MemberAsync("staff.tools.bidder@example.com");
        var bids = api.MemberClient(bidder, "staff.tools.bidder@example.com");
        Assert.Equal(HttpStatusCode.OK, (await bids.PostAsJsonAsync(new Uri("/api/bid", UriKind.Relative), new { lotId = id, max = 15000 })).StatusCode);

        var admin = await MemberAsync("staff.tools.admin@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", admin);
        using var staff = api.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(admin, "staff.tools.admin@example.com", aal: "aal2"));
        Task<HttpResponseMessage> Act(string action, object body) => staff.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);

        // finding it, and what staff see; never the seller
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(new Uri($"/api/admin/listings?q={id}", UriKind.Relative))).StatusCode);
        var found = await Json(await staff.GetAsync(new Uri($"/api/admin/listings?q=%23{id}", UriKind.Relative)));
        Assert.Equal($"{id}|s•••@example.com|live|1", string.Join('|', found["rows"]!.AsArray().Select((r) => $"{r!["id"]}|{r["seller_email"]}|{r["status"]}|{r["bid_count"]}")));
        var one = await Json(await staff.GetAsync(new Uri($"/api/admin/listings/{id}", UriKind.Relative)));
        Assert.Equal($"{id}|balance|1", $"{one["lot"]!["id"]}|{one["fees"]![0]!["paid_by"]}|{one["bidders"]!.AsArray().Count}");
        // (what anyone would go to is never theirs to see, and the reserve isn't until it's closed)
        Assert.Null(one["private"]!["reserve_price"]);
        Assert.True((bool)one["private"]!["reserve_hidden"]!);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(new Uri("/api/admin/listings/987654321", UriKind.Relative))).StatusCode);

        // corrected on the seller's word, with List an item's own checks
        Assert.Equal(Wording.AdminActions.Word("correctNote"), await ErrorOf(await Act("listing-correct", new { lotId = id, changes = new { odometer = "99000" }, note = "" })));
        Assert.Equal("Leave phone numbers, emails and websites out of the title and subtitle: buyers contact you through Tyrebiter.",
            await ErrorOf(await Act("listing-correct", new { lotId = id, changes = new { title = "Call 0400 000 000" }, note = "The seller asked" })));
        var res = await Act("listing-correct", new { lotId = id, changes = new { odometer = "99000", category = "trucks" }, note = "Seller rang: it reads 99,000 km" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.StartsWith("Corrected", (string?)(await Json(res))["note"], StringComparison.Ordinal);
        Assert.Equal("99000|cars|odometer", (string?)await api.Database.RunAsync(
            "select concat_ws('|', odometer, category, (select string_agg(field, ',') from lot_corrections where lot_id = $1)) from lots where id = $1", id));

        // a bidder's bids removed, in the marketplace's words
        Assert.Equal(HttpStatusCode.OK, (await Act("remove-bidder", new { lotId = id, userId = bidder, reason = "Bidding for the seller" })).StatusCode);
        Assert.Equal("We've cancelled your bids on this listing. Reason: Bidding for the seller",
            (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and title like 'Your bids on the%' order by created_at desc limit 1", bidder));
        Assert.Equal(Words("no_bids"), await ErrorOf(await Act("remove-bidder", new { lotId = id, userId = bidder, reason = "Again" })));
        Assert.Equal(HttpStatusCode.OK, (await bids.PostAsJsonAsync(new Uri("/api/bid", UriKind.Relative), new { lotId = id, max = 15500 })).StatusCode);

        // taken down: the seller told why, the bidder that nothing was sold
        Assert.Equal(Wording.AdminActions.Word("withdrawWhy"), await ErrorOf(await Act("listing-withdraw", new { lotId = id, reason = "no" })));
        Assert.Equal(Wording.AdminActions.Word("listingNumber"), await ErrorOf(await Act("listing-withdraw", new { lotId = "#1", reason = "Sold elsewhere" })));
        res = await Act("listing-withdraw", new { lotId = id, reason = "The seller sold it elsewhere" });
        Assert.Equal("Taken down. The seller has been told why, and 1 bidder that nothing was sold.", (string?)(await Json(res))["note"]);
        Assert.Equal("cancelled|true", (string?)await api.Database.RunAsync("select status || '|' || (withdrawn_at is not null)::text from lots where id = $1", id));
        Assert.StartsWith($"We've taken down your listing #{id}. Why: The seller sold it elsewhere.",
            (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and title like 'We''ve taken down your listing%'", seller), StringComparison.Ordinal);
        Assert.Equal(Words("listing_withdrawn"), await ErrorOf(await Act("listing-withdraw", new { lotId = id, reason = "Again, by mistake" })));
        Assert.Equal(Words("correct_closed"), await ErrorOf(await Act("listing-correct", new { lotId = id, changes = new { odometer = "98000" }, note = "Too late for this one" })));

        // its fee back on the balance, once
        Assert.Equal("Refunded $39.00 to the seller's balance. They've been told.",
            (string?)(await Json(await Act("listing-fee-refund", new { lotId = id, reason = "We took it down by mistake" })))["note"]);
        Assert.Equal(Words("nothing_to_refund"), await ErrorOf(await Act("listing-fee-refund", new { lotId = id, reason = "We took it down by mistake" })));
        Assert.Equal("40", (string?)await api.Database.RunAsync("select trim_scale(sum(amount))::text from balance_entries where user_id = $1", seller));
        Assert.Contains(admin.ToString(), (string?)await api.Database.RunAsync("select string_agg(actor::text || ':' || action, ',') from admin_audit where target = $1", $"lotId:{id}"), StringComparison.Ordinal);

        // the seller's own report: the marketplace's columns, each cell as the database wrote it
        var csv = await client.GetAsync(new Uri("/api/seller/report", UriKind.Relative));
        Assert.Equal("text/csv", csv.Content.Headers.ContentType?.MediaType);
        Assert.Equal("tyrebiter-my-listings.csv", csv.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
        var text = await csv.Content.ReadAsStringAsync();
        Assert.StartsWith("Listing,Title,Status,Bids,Highest bid,Sold for,How it sold,Closes,Time zone,Views,Listing fees,Refunded,Success fee\r\n", text.TrimStart('\uFEFF'), StringComparison.Ordinal);
        Assert.Contains($"\r\n{id},Toyota HiLux SR5 dual cab,Taken down,1,15500,,,", text, StringComparison.Ordinal);
        Assert.Contains(",Sydney,", text, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/seller/report", UriKind.Relative))).StatusCode);

        // the admin home's numbers, and the sitemap (a taken-down listing isn't in it)
        var home = await Json(await staff.GetAsync(new Uri("/api/admin/home", UriKind.Relative)));
        Assert.True((long)home["listed"]! >= 1 && home["sales"] is JsonArray, home.ToJsonString());
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(new Uri("/api/admin/home", UriKind.Relative))).StatusCode);
        api.Services.GetRequiredService<Data.PublicCache>().Forget("sitemap");
        var map = await api.CreateClient().GetAsync(new Uri("/api/sitemap", UriKind.Relative));
        Assert.Contains("s-maxage=600", map.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        var rows = await Json(map);
        Assert.True(rows["listings"] is JsonArray l && !l.Any((x) => (long)x!["id"]! == id) && rows["stores"] is JsonArray, rows.ToJsonString()[..Math.Min(300, rows.ToJsonString().Length)]);
    }

    [Fact]
    public async Task MyListingsShowsWhatTheDashboardDoes()
    {
        var seller = await MemberAsync("dash@example.com");
        await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", seller, Letters("dash"));
        await api.Database.RunAsync("""
            with t as (insert into balance_topups (user_id, amount, fee, total, method, reference) values ($1, 80, 1, 81, 'bank', 'TU' || lpad((floor(random() * 9999999))::text, 7, '0')) returning id)
            select record_topup((select id from t), 'pi_test_' || gen_random_uuid(), null)
            """, seller);
        var client = api.MemberClient(seller, "dash@example.com");
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/seller/listings", UriKind.Relative))).StatusCode);
        // one left as a draft, one listed (Basic from the balance) and bid on, one bought outright
        var draft = await SaveAsync(client, "details");
        async Task<long> ListAsync()
        {
            var id = await SaveAsync(client);
            await api.Database.RunAsync("insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sal Seller', '{}', '{}')", id, seller);
            await api.Database.RunAsync("update lot_private set seller_address = 'Sample address, Penrith NSW 2750' where lot_id = $1", id);
            var listed = await client.PostAsJsonAsync(new Uri("/api/listing-fee", UriKind.Relative), new { lotId = id, plan = new { package = "basic" }, method = "balance", options = new { run_days = 7, end_hour = 19 } });
            Assert.True((bool)(await Json(listed))["live"]!);
            return id;
        }
        var live = await ListAsync();
        var bought = await ListAsync();
        var buyer = await MemberAsync("dash.buyer@example.com");
        var buyerClient = api.MemberClient(buyer, "dash.buyer@example.com");
        Assert.Equal(HttpStatusCode.OK, (await buyerClient.PostAsJsonAsync(new Uri("/api/bid", UriKind.Relative), new { lotId = live, max = 16000 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await buyerClient.PostAsJsonAsync(new Uri("/api/buy-now", UriKind.Relative), new { lotId = bought })).StatusCode);

        var res = await client.GetAsync(new Uri("/api/seller/listings", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.Private);
        var listings = (await Json(res))["listings"]!.AsArray();
        JsonNode One(long id) => listings.Single((l) => (long)l!["id"]! == id)!;
        Assert.Equal(3, listings.Count);
        Assert.Equal("draft", (string?)One(draft)["status"]);
        Assert.False((bool)One(draft)["fee_paid"]!);
        Assert.Empty(One(draft)["fees"]!.AsArray());
        Assert.Null(One(draft)["bids"]);
        Assert.Equal("live", (string?)One(live)["status"]);
        Assert.True((bool)One(live)["fee_paid"]!);
        Assert.True((int)One(live)["watchers"]! >= 1);
        var bid = Assert.Single(One(live)["bids"]!.AsArray())!;
        Assert.Equal(16000m, (decimal)bid["amount"]!);   // all of it: the reserve isn't met yet (migration 152)
        Assert.False(string.IsNullOrEmpty((string?)bid["bidder_mask"]));
        Assert.DoesNotContain("Sal", bid.ToJsonString(), StringComparison.Ordinal);
        var fee = Assert.Single(One(live)["fees"]!.AsArray())!;
        Assert.False((bool)fee["raised"]!);
        Assert.Equal("sold", (string?)One(bought)["status"]);
        Assert.Equal("Sal Seller", (string?)One(bought)["sale"]!["buyer"]!["name"]);
        Assert.Equal(25000m, (decimal)One(bought)["sale"]!["price"]!);
        Assert.Null(One(bought)["relist"]);
        Assert.True(One(live).AsObject().ContainsKey("cover_url"));
        // nobody else's
        Assert.Empty((await Json(await buyerClient.GetAsync(new Uri("/api/seller/listings", UriKind.Relative))))["listings"]!.AsArray());

        // a draft: how many photos it can have, and the account their buyers pay into once they've given it
        var got = await Json(await client.GetAsync(new Uri($"/api/listings?id={draft}", UriKind.Relative)));
        Assert.Equal(10, (int)got["mediaMax"]!);
        Assert.Null(got["bank"]);
        await api.Database.RunAsync("insert into seller_bank (seller_id, account_name, bsb, account_number, payid) values ($1, 'S Seller', '123-456', '12345678', null)", seller);
        got = await Json(await client.GetAsync(new Uri($"/api/listings?id={draft}", UriKind.Relative)));
        Assert.Equal("S Seller|123-456|12345678|", $"{got["bank"]!["name"]}|{got["bank"]!["bsb"]}|{got["bank"]!["account"]}|{got["bank"]!["payid"]}");
    }

    /// <summary>
    /// What a seller writes (migration 112), the way the reference site checks it: no word over 20 characters in a title or subtitle,
    /// a subtitle up to 50 characters without angle brackets, and a business never saying its buyers have no refunds,
    /// returns, warranty or guarantees, or that it's sold as is ("no refunds for change of mind" is fine), nor in its answers
    /// to buyers' questions (migration 113), its note on how to pay (migration 115) or its shipping options (migration 116).
    /// Who's selling is the member's membership, never the form; the database holds every listing and answer to the same.
    /// </summary>
    [Fact]
    public async Task ABusinessNeverSaysItsBuyersHaveNoRightsAndEveryListingFollowsTheWordRules()
    {
        const string Rights = "Leave out of the description anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: "
            + "when you sell as a business, your buyers' rights under the Australian Consumer Law apply whatever the listing says. \"No refunds for change of mind\" is fine.";
        var business = await MemberAsync("words-business@example.com");
        await api.Database.RunAsync("update profiles set membership = 'business', business_since = now(), company_name = 'Sal Motors Pty Ltd' where id = $1", business);
        var shop = api.MemberClient(business, "words-business@example.com");
        var person = api.MemberClient(await MemberAsync("words-person@example.com"), "words-person@example.com");
        Dictionary<string, object> Details(string description, string? title = null, string? subtitle = null) =>
            new(Form("details")) { ["description"] = description, ["title"] = title ?? "Toyota HiLux SR5 dual cab", ["subtitle"] = subtitle ?? "" };

        // a business can't sell as is, whatever the form says about who's selling; a private seller can
        var asIs = Details("One owner, logbooks, towbar and canopy. Sold as is, where is.");
        Assert.Equal(Rights, await ErrorOf(await Post(shop, new { op = "save", step = "details", form = asIs })));
        Assert.Equal(Rights, await ErrorOf(await Post(shop, new { op = "save", step = "details", form = new Dictionary<string, object>(asIs) { ["business"] = false } })));
        var theirs = await Post(person, new { op = "save", step = "details", form = asIs });
        Assert.Equal(HttpStatusCode.OK, theirs.StatusCode);
        var theirsId = (long)(await Json(theirs))["id"]!;
        Assert.Equal(Rights.Replace("of the description", "of the subtitle", StringComparison.Ordinal),
            await ErrorOf(await Post(shop, new { op = "save", step = "details", form = Details("One owner, logbooks, towbar and canopy.", subtitle: "No warranty, no refunds") })));
        var made = await Post(shop, new { op = "save", step = "details", form = Details("One owner, logbooks, towbar and canopy. No refunds for change of mind.") });
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var id = (long)(await Json(made))["id"]!;

        // the reference site's word rules, for everyone
        Assert.Equal("The subtitle is up to 50 characters.",
            await ErrorOf(await Post(person, new { op = "save", step = "details", form = Details("One owner, logbooks.", subtitle: "Dual cab 4x4, towbar, tub liner and full logbooks!!") })));
        Assert.Equal("Words in the title are up to 20 characters each: put spaces between them.",
            await ErrorOf(await Post(person, new { op = "save", step = "details", form = Details("One owner, logbooks.", title: "Toyota HiLux-SR5-Dual-Cab-4x4") })));
        Assert.Equal("Leave \"<\" and \">\" out of the subtitle.",
            await ErrorOf(await Post(person, new { op = "save", step = "details", form = Details("One owner, logbooks.", subtitle: "Logbooks <full>") })));

        // the plan picker's subtitle, by the same rules
        Assert.Equal("Words in the subtitle are up to 20 characters each: put spaces between them.",
            await ErrorOf(await shop.PostAsJsonAsync(new Uri("/api/listing-fee/options", UriKind.Relative), new { lotId = id, subtitle = "Towbar, tub-liner-and-logbooks-too" })));
        Assert.Equal("A subtitle is up to 50 characters.",
            await ErrorOf(await shop.PostAsJsonAsync(new Uri("/api/listing-fee/options", UriKind.Relative), new { lotId = id, subtitle = string.Join(' ', Enumerable.Repeat("logbooks", 6)) })));
        Assert.Equal(HttpStatusCode.OK, (await shop.PostAsJsonAsync(new Uri("/api/listing-fee/options", UriKind.Relative), new { lotId = id, subtitle = "One owner, full logbooks" })).StatusCode);

        // the database holds every listing to the same, whoever writes it
        var refused = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => api.Database.RunAsync("update lots set take = 'One owner. No refunds.' where id = $1", id));
        Assert.StartsWith("listing_words:leave out of the description anything saying", refused.MessageText, StringComparison.Ordinal);

        // and a business's answers to buyers' questions, which everyone sees on the listing (migration 113); a private seller's can say it's sold as is
        var buyer = await MemberAsync("words-buyer@example.com");
        const string Ask = "insert into lot_questions (lot_id, user_id, question) values ($1, $2, 'Any warranty with it?') returning id::text";
        var asked = (string)(await api.Database.RunAsync(Ask, id, buyer))!;
        var answers = new Uri("/api/seller/questions", UriKind.Relative);
        Assert.Equal(Rights.Replace("of the description", "of the answer", StringComparison.Ordinal),
            await ErrorOf(await shop.PostAsJsonAsync(answers, new { id = asked, answer = "No warranty, sorry: it's sold as is." })));
        Assert.Equal("open", (string?)await api.Database.RunAsync("select status from lot_questions where id = $1::uuid", asked));
        Assert.Equal(HttpStatusCode.OK, (await shop.PostAsJsonAsync(answers, new { id = asked, answer = "No refunds for change of mind, and your consumer guarantees always apply." })).StatusCode);
        var theirsAsked = (string)(await api.Database.RunAsync(Ask, theirsId, buyer))!;
        Assert.Equal(HttpStatusCode.OK, (await person.PostAsJsonAsync(answers, new { id = theirsAsked, answer = "No warranty, it's sold as is." })).StatusCode);

        // and its note on how to pay, which shows under Payment options (migration 115); a private seller's can say it's sold as is
        Dictionary<string, object> Pay(string note) => new(Form("delivery")) { ["pay_methods"] = new[] { "bank", "other" }, ["pay_note"] = note };
        Assert.Equal(Rights.Replace("of the description", "of the other way to pay", StringComparison.Ordinal),
            await ErrorOf(await Post(shop, new { op = "save", step = "delivery", form = Pay("Cash on pick-up, no refunds") })));
        Assert.Equal(HttpStatusCode.OK, (await Post(shop, new { op = "save", step = "delivery", form = Pay("Cash on pick-up. No refunds for change of mind.") })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(person, new { op = "save", step = "delivery", form = Pay("Cash, sold as is, no refunds") })).StatusCode);

        // and its shipping options, which show on it and as a buyer chooses (migration 116); a private seller's can say it's sold as is
        Dictionary<string, object> Ship(string label) => new(Form("delivery")) { ["pickup"] = "allowed", ["shipping"] = new[] { new { label = "Brisbane metro", cost = 8 }, new { label, cost = 15 } } };
        Assert.Equal(Rights.Replace("of the description", "of the shipping options", StringComparison.Ordinal),
            await ErrorOf(await Post(shop, new { op = "save", step = "delivery", form = Ship("Courier, no returns") })));
        Assert.Equal(HttpStatusCode.OK, (await Post(shop, new { op = "save", step = "delivery", form = Ship("Courier (no returns for change of mind)") })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(person, new { op = "save", step = "delivery", form = Ship("Courier, sold as is") })).StatusCode);
        refused = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => api.Database.RunAsync(
            "update lots set shipping = '[{\"label\": \"Courier, no warranty\", \"cost\": 15}]' where id = $1", id));
        Assert.StartsWith("listing_words:leave out of the shipping options anything saying", refused.MessageText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task APaidDraftIsKept()
    {
        var seller = await MemberAsync("paid@example.com");
        var client = api.MemberClient(seller, "paid@example.com");
        var id = await SaveAsync(client, "category");
        await api.Database.RunAsync("insert into listing_fees (lot_id, seller_id, amount, status) values ($1, $2, 49, 'paid')", id, seller);
        Assert.Equal("It's paid for, so it can't be deleted. List it, or ask us about a refund.", await ErrorOf(await Post(client, new { op = "delete", id })));
        Assert.Equal("draft", (string?)await api.Database.RunAsync("select status from lots where id = $1", id));
        Assert.Equal(HttpStatusCode.NotFound, (await Post(client, new { op = "delete", id = "nope" })).StatusCode);
    }

    [Theory]
    [InlineData("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", true)]
    [InlineData("A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11", true)]
    [InlineData("{a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11}", true)]
    [InlineData("a0eebc999c0b4ef8bb6d6bb9bd380a11", true)]
    [InlineData("a0ee-bc99-9c0b-4ef8-bb6d-6bb9-bd38-0a11", true)]
    [InlineData(" a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", false)]
    [InlineData("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11 ", false)]
    [InlineData("(a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11)", false)]
    [InlineData("{a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", false)]
    [InlineData("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11}", false)]
    [InlineData("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a1", false)]
    [InlineData("a0eebc99--9c0b-4ef8-bb6d-6bb9bd380a11", false)]
    [InlineData("a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11-", false)]
    [InlineData("", false)]
    public async Task PhotoIdsAreReadAsPostgresReadsThem(string text, bool valid)
    {
        Assert.Equal(valid, ListingsEndpoints.PgUuid(text) is not null);
        // and Postgres agrees, with the same id
        var pg = await api.Database.RunAsync("select pg_input_is_valid($1, 'uuid')", text);
        Assert.Equal(valid, (bool)pg!);
        if (valid) Assert.Equal(ListingsEndpoints.PgUuid(text)!.Value.ToString(), (string?)await api.Database.RunAsync("select $1::uuid::text", text));
    }

    [Fact]
    public async Task SupabaseStorageGetsWhatSupabaseJsSends()
    {
        using var ok = new Recorder(HttpStatusCode.OK);
        var store = new SupabaseMedia(new HttpClient(ok), "https://project.example/", "service-key-for-tests",
            Microsoft.Extensions.Logging.Abstractions.NullLogger<SupabaseMedia>.Instance);
        Assert.True(await store.PutAsync("lot-photos", "12/a.jpg", JpegKept, "image/jpeg"));
        var (method, uri, headers, body) = ok.Sent.Single();
        Assert.Equal(HttpMethod.Post, method);
        Assert.Equal("https://project.example/storage/v1/object/lot-photos/12/a.jpg", uri.ToString());
        Assert.Equal("Bearer service-key-for-tests", headers["authorization"]);
        Assert.Equal("service-key-for-tests", headers["apikey"]);
        Assert.Equal("false", headers["x-upsert"]);
        Assert.Equal("max-age=3600", headers["cache-control"]);
        Assert.Equal("image/jpeg", headers["content-type"]);
        Assert.Equal(JpegKept, body);

        await store.DeleteAsync("lot-photos", ["12/a.jpg", "12/b.png"]);
        var (delete, at, _, sent) = ok.Sent[1];
        Assert.Equal(HttpMethod.Delete, delete);
        Assert.Equal("https://project.example/storage/v1/object/lot-photos", at.ToString());
        Assert.Equal("""{"prefixes":["12/a.jpg","12/b.png"]}""", Encoding.UTF8.GetString(sent));

        using var refused = new Recorder(HttpStatusCode.BadRequest);
        Assert.False(await new SupabaseMedia(new HttpClient(refused), "https://project.example", "k",
            Microsoft.Extensions.Logging.Abstractions.NullLogger<SupabaseMedia>.Instance).PutAsync("lot-photos", "12/c.jpg", JpegKept, "image/jpeg"));
    }
}
