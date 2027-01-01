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

/// <summary>Google Cloud Vision as the tests have it: each picture a car and a wheel, or down.</summary>
internal sealed class FakeVehicleFinder : IVehicleFinder
{
    public bool Ready { get; set; } = true;
    public bool Down { get; set; }
    /// <summary>What it says is in each picture: a car in the middle and its wheel, unless a test says otherwise.</summary>
    public IReadOnlyList<FoundObject> Sees { get; set; } = [new FoundObject("Car", 0.91, 0.2, 0.3, 0.6, 0.5), new FoundObject("Wheel", 0.8, 0.25, 0.65, 0.1, 0.15)];
    public List<IReadOnlyList<byte[]>> Asked { get; } = [];

    public Task<IReadOnlyList<IReadOnlyList<FoundObject>>> FindAsync(IReadOnlyList<byte[]> pictures, CancellationToken cancel = default)
    {
        Asked.Add(pictures);
        if (Down) throw new HttpRequestException("Cloud Vision answered 503");
        return Task.FromResult<IReadOnlyList<IReadOnlyList<FoundObject>>>([.. pictures.Select((_) => Sees)]);
    }
}

/// <summary>
/// Hotspots and the background blur (migration 144), the rest of the reference site's 360° spins: a business marks a
/// listing's features and its wear or damage on its spin and its inside, each in its own words (checked as its listing's
/// are), with one of the listing's photos if it likes, and buyers see them on the listing. The background of a spin is
/// blurred by our own servers from where Google Cloud Vision finds things in a few small copies of its pictures; the
/// blurred pictures are kept beside the spin's own, shown in their place, and taken off again.
/// </summary>
[Collection("api")]
public sealed class SpinHotspotsApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A JPEG of a size (only its markers: what the API reads).</summary>
    private static byte[] Jpeg(int width, int height)
    {
        var b = new List<byte> { 0xFF, 0xD8 };
        b.AddRange([0xFF, 0xC0, 0x00, 0x0B, 0x08, (byte)(height >> 8), (byte)(height & 0xFF), (byte)(width >> 8), (byte)(width & 0xFF), 0x01, 0x01, 0x11, 0x00]);
        b.AddRange([0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, 0x12, 0x34, 0xFF, 0xD9]);
        return [.. b];
    }

    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAQEAAAEBCAIAAAABAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

    private static MultipartFormDataContent Pictures(long lot, string name, int count, Func<int, byte[]> picture, bool spin = false)
    {
        var form = new MultipartFormDataContent { { new StringContent(lot.ToString(System.Globalization.CultureInfo.InvariantCulture)), "lotId" } };
        if (spin)
        {
            form.Add(new StringContent("video"), "source");
            form.Add(new StringContent("false"), "reverse");
        }
        for (var n = 0; n < count; n++)
        {
            var part = new ByteArrayContent(picture(n));
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, name, $"{n:00}.jpg");
        }
        return form;
    }

    private static MultipartFormDataContent SpinForm(long lot) => Pictures(lot, "frame", 12, (_) => Jpeg(1280, 720), spin: true);

    private static MultipartFormDataContent InsideForm(long lot)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(lot.ToString(System.Globalization.CultureInfo.InvariantCulture)), "lotId" },
            { new StringContent("0"), "heading" },
        };
        foreach (var (name, bytes) in new[] { ("large", Jpeg(4096, 2048)), ("small", Jpeg(2048, 1024)) })
        {
            var part = new ByteArrayContent(bytes);
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, name, $"{name}.jpg");
        }
        return form;
    }

    private async Task<Guid> MemberAsync(string email, string first, bool admin = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Spot', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now(), role = case when $3 then 'admin' else role end
            where id = $1
            """, id, first, admin);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's (put in as it is once live; the test's own titles: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from)
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2021, 'Toyota', 'HiLux', 'QLD', 'Rocklea', '4106', 46990, 46990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history and a canopy.', 'unregistered', 'seller');
            set session_replication_role = origin;
            """);
        return id;
    }

    private async Task<(Guid Owner, Guid Sales, long Lot, HttpClient OwnerClient, HttpClient SalesClient)> BusinessAsync(WebApplicationFactory<Program> host, string who)
    {
        var ownerId = await MemberAsync($"spots-{who}@example.com", "Hana");
        var salesId = await MemberAsync($"spots-{who}-sales@example.com", "Hal");
        var slug = "spots-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until, colour)
            values ($1, $2, 'Hana Utes', 'approved', 'active', now() + interval '30 days', '#2F5BFF')
            """, ownerId, slug);
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) select id, 'premium', 30 from stores where owner_id = $1
            on conflict (store_id) do update set plan = 'premium', listing_limit = 30
            """, ownerId);
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at) select id, $3, $2, 'sales', 'active', now() from stores where owner_id = $1
            """, ownerId, salesId, $"spots-{who}-sales@example.com");
        var lot = await LiveAsync(ownerId, "2021 Toyota HiLux SR5");
        var owner = host.CreateClient();
        owner.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(ownerId, $"spots-{who}@example.com"));
        var sales = host.CreateClient();
        sales.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(salesId, $"spots-{who}-sales@example.com"));
        return (ownerId, salesId, lot, owner, sales);
    }

    private static async Task<JsonObject> BundleAsync(HttpClient anon, IServiceProvider services, long lot)
    {
        services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        var res = await anon.GetAsync(At($"/api/lots/{lot}"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return await Json(res);
    }

    private static Task<HttpResponseMessage> Save(HttpClient c, long lot, object spot) =>
        c.PostAsJsonAsync(At($"/api/dealer/spins/{lot}/spots"), new { op = "save", spot });

    /// <summary>Cloud Vision as it answers: each request's pictures, and their answers in order.</summary>
    private sealed class VisionHandler : HttpMessageHandler
    {
        public List<(string? Auth, JsonObject Body)> Asked { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancel))!.AsObject();
            Asked.Add((request.Headers.Authorization?.ToString(), body));
            var answers = new JsonArray();
            foreach (var _ in body["requests"]!.AsArray())
            {
                answers.Add(JsonNode.Parse("""
                    {"localizedObjectAnnotations": [
                      {"mid": "/m/0k4j", "name": "Car", "score": 0.923456, "boundingPoly": {"normalizedVertices": [{"x": 0.1, "y": 0.2}, {"x": 0.9, "y": 0.2}, {"x": 0.9, "y": 0.8}, {"x": 0.1, "y": 0.8}]}},
                      {"name": "Wheel", "score": 0.7, "boundingPoly": {"normalizedVertices": [{"y": 0.5}, {"x": 0.2, "y": 0.5}, {"x": 0.2, "y": 0.7}, {"y": 0.7}]}},
                      {"name": "Nothing", "score": 0.9, "boundingPoly": {"normalizedVertices": []}}]}
                    """));
            }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(new JsonObject { ["responses"] = answers }.ToJsonString()) };
        }
    }

    [Fact]
    public async Task CloudVisionIsAskedSixteenPicturesAtATimeAndItsBoxesRead()
    {
        var handler = new VisionHandler();
        var finder = new VisionVehicleFinder(new HttpClient(handler), new VisionOptions { On = true, Endpoint = "https://vision.example" }, (_) => Task.FromResult("token-1"));
        var found = await finder.FindAsync([.. Enumerable.Range(0, 20).Select((n) => new byte[] { 0xFF, 0xD8, (byte)n })]);
        Assert.Equal(20, found.Count);
        Assert.Equal("16,4", string.Join(",", handler.Asked.Select((a) => a.Body["requests"]!.AsArray().Count)));
        Assert.All(handler.Asked, (a) => Assert.Equal("Bearer token-1", a.Auth));
        var first = handler.Asked[0].Body["requests"]![0]!;
        Assert.Equal(Convert.ToBase64String([0xFF, 0xD8, 0]), (string?)first["image"]!["content"]);
        Assert.Equal("[{\"type\":\"OBJECT_LOCALIZATION\",\"maxResults\":10}]", first["features"]!.ToJsonString());
        Assert.Equal(new FoundObject[] { new("Car", 0.9235, 0.1, 0.2, 0.8, 0.6), new("Wheel", 0.7, 0, 0.5, 0.2, 0.2) }, found[19]);

        // a picture Google couldn't read, or no answer for it: nothing found
        Assert.Empty(VisionVehicleFinder.Read(JsonNode.Parse("""{"error": {"code": 3, "message": "Bad image data."}}""")));
        Assert.Empty(VisionVehicleFinder.Read(null));
        Assert.Empty(VisionVehicleFinder.Read(new JsonObject()));
    }

    [Fact]
    public async Task ABusinessMarksItsSpinAndItsInsideAndBuyersSeeTheHotspots()
    {
        var media = new FakeMedia();
        var youtube = new FakeVideoCheck();
        youtube.Says["aBcDeFgHiJk"] = VideoState.Not;
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) =>
        {
            s.AddSingleton<IMediaStore>(media);
            s.AddSingleton<IVideoCheck>(youtube);
        }));
        var anon = host.CreateClient();
        var (ownerId, _, lot, owner, sales) = await BusinessAsync(host, "hana");
        var photo = (Guid)(await api.Database.RunAsync("insert into lot_photos (lot_id, path, sort) values ($1, $1 || '/tow-bar.jpg', 0) returning id", lot))!;
        await api.Database.RunAsync("insert into lot_photos (lot_id, path, sort) values ($1, $1 || '/cabin.jpg', 1)", lot);

        // without a spin, there's nothing to mark
        var page = await Json(await owner.GetAsync(At($"/api/dealer/spins/{lot}/spots")));
        Assert.Equal(12, (int)page["limits"]!["max"]!);
        Assert.Null(page["spin"]);
        Assert.Equal("That listing has no spin.", await ErrorOf(await Save(owner, lot, new { place = "outside", kind = "feature", label = "Tow bar", frame = 0, track = new[] { new { d = 0, x = 0.5, y = 0.5 } } })));

        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync(At("/api/dealer/spins"), SpinForm(lot))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync(At("/api/dealer/spins/inside"), InsideForm(lot))).StatusCode);
        page = await Json(await owner.GetAsync(At($"/api/dealer/spins/{lot}/spots")));
        Assert.Equal(12, page["spin"]!["urls"]!.AsArray().Count);
        Assert.StartsWith("https://photos.example/storage/lot-photos/insides/", (string?)page["inside"]!["urls"]!["large"]);
        Assert.Equal($"https://photos.example/storage/lot-photos/{lot}/tow-bar.jpg", (string?)page["photos"]!.AsArray().Single((p) => (string?)p!["id"] == photo.ToString())!["url"]);
        Assert.Empty(page["spots"]!.AsArray());

        // what it says is checked as the listing's own words are
        Assert.Equal("Say what the hotspot shows.", await ErrorOf(await Save(owner, lot, new { place = "outside", kind = "feature", label = " ", frame = 0, track = new[] { new { d = 0, x = 0.5, y = 0.5 } } })));
        Assert.Equal("Leave phone numbers, emails and websites out of a hotspot: buyers have your details on the listing.",
            await ErrorOf(await Save(owner, lot, new { place = "outside", kind = "feature", label = "Call 0412 345 678", frame = 0, track = new[] { new { d = 0, x = 0.5, y = 0.5 } } })));
        Assert.Equal("Choose one of the listing's own photos for the hotspot.",
            await ErrorOf(await Save(owner, lot, new { place = "outside", kind = "feature", label = "Tow bar", photo = Guid.NewGuid().ToString(), frame = 0, track = new[] { new { d = 0, x = 0.5, y = 0.5 } } })));
        Assert.Equal("Tap the spin where the hotspot is.", await ErrorOf(await Save(owner, lot, new { place = "outside", kind = "feature", label = "Tow bar", frame = 12, track = new[] { new { d = 0, x = 0.5, y = 0.5 } } })));
        Assert.Equal("Tap the inside where the hotspot is.", await ErrorOf(await Save(owner, lot, new { place = "inside", kind = "damage", label = "Seat wear" })));
        // a video is a YouTube video that plays on other sites, read and checked as a listing's video is
        Assert.Equal(ListingVideo.Word("notYouTube"),
            await ErrorOf(await Save(owner, lot, new { place = "inside", kind = "feature", label = "Seats", video = "https://vimeo.com/76979871", yaw = 0, pitch = 0 })));
        Assert.Equal(ListingVideo.Word("cantPlay"),
            await ErrorOf(await Save(owner, lot, new { place = "inside", kind = "feature", label = "Seats", video = "https://youtu.be/aBcDeFgHiJk", yaw = 0, pitch = 0 })));

        // marked by sales on its team: on the spin with a photo, followed round two pictures; on the inside
        var res = await Save(sales, lot, new
        {
            place = "outside", kind = "feature", label = "  Tow bar   and wiring ", note = "Rated to 3,500 kg.", photo = photo.ToString(), frame = 3,
            track = new[] { new { d = 2, x = 0.61, y = 0.6 }, new { d = 0, x = 0.55234567, y = 0.6 } },
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var tow = (await Json(res))["spot"]!.AsObject();
        Assert.Equal(("outside", "feature", "Tow bar and wiring", 3), ((string?)tow["place"], (string?)tow["kind"], (string?)tow["label"], (int)tow["frame"]!));
        Assert.Equal("[{\"d\":0,\"x\":0.5523,\"y\":0.6},{\"d\":2,\"x\":0.61,\"y\":0.6}]", tow["track"]!.ToJsonString());
        var seat = (await Json(await Save(owner, lot, new
        {
            place = "inside", kind = "damage", label = "Wear on the driver's seat", video = " https://www.youtube.com/watch?v=M7lc1UVf-VE&t=12s ", yaw = -30, pitch = -20.54,
        })))["spot"]!;
        Assert.Equal((330.0, -20.5, "M7lc1UVf-VE"), ((double)seat["yaw"]!, (double)seat["pitch"]!, (string?)seat["video"]));
        Assert.Contains("M7lc1UVf-VE", youtube.Asked);
        Assert.Null(tow["video"]);

        // the listing shows them, the outside's on the spin and the inside's inside it
        var spin = (await BundleAsync(anon, host.Services, lot))["spin"]!;
        var shown = spin["spots"]!.AsArray().Single()!;
        Assert.Equal(("Tow bar and wiring", "Rated to 3,500 kg.", 3), ((string?)shown["label"], (string?)shown["note"], (int)shown["frame"]!));
        Assert.Equal($"https://photos.example/storage/lot-photos/{lot}/tow-bar.jpg", (string?)shown["photo"]);
        Assert.Null(shown["yaw"]);
        var inner = spin["inside"]!["spots"]!.AsArray().Single()!;
        Assert.Equal(("damage", 330.0, -20.5, "M7lc1UVf-VE"), ((string?)inner["kind"], (double)inner["yaw"]!, (double)inner["pitch"]!, (string?)inner["video"]));
        Assert.Null(inner["photo"]);
        Assert.Null(shown["video"]);

        // changed by its id; the page has both, each with its photo's address
        var changed = (await Json(await Save(owner, lot, new { id = (long)tow["id"]!, place = "outside", kind = "feature", label = "Tow bar", frame = 5, track = new[] { new { d = 0, x = 0.4, y = 0.5 } } })))["spot"]!;
        Assert.Equal(("Tow bar", (string?)null), ((string?)changed["label"], (string?)changed["photo_id"]));
        Assert.Equal("A hotspot stays on the spin or the inside it was put on.",
            await ErrorOf(await Save(owner, lot, new { id = (long)tow["id"]!, place = "inside", kind = "feature", label = "Tow bar", yaw = 10, pitch = 0 })));
        page = await Json(await owner.GetAsync(At($"/api/dealer/spins/{lot}/spots")));
        Assert.Equal(2, page["spots"]!.AsArray().Count);
        Assert.Null(page["spots"]!.AsArray().Single((s) => (string?)s!["place"] == "outside")!["photo_url"]);

        // taken off; one that isn't there
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsJsonAsync(At($"/api/dealer/spins/{lot}/spots"), new { op = "remove", id = (long)seat["id"]! })).StatusCode);
        Assert.Empty((await BundleAsync(anon, host.Services, lot))["spin"]!["inside"]!["spots"]!.AsArray());
        Assert.Equal("We couldn't find that hotspot on the listing.", await ErrorOf(await owner.PostAsJsonAsync(At($"/api/dealer/spins/{lot}/spots"), new { op = "remove", id = (long)seat["id"]! })));
        Assert.Equal("We couldn't find that hotspot on the listing.", await ErrorOf(await owner.PostAsJsonAsync(At($"/api/dealer/spins/{lot}/spots"), new { op = "remove", id = "one" })));

        // someone else's listing, someone with no business, nobody
        var otherId = await MemberAsync("spots-olly@example.com", "Olly");
        var other = await LiveAsync(otherId, "2016 Toyota HiLux SR");
        Assert.Equal("We couldn't find that listing in your business's listings.", await ErrorOf(await owner.GetAsync(At($"/api/dealer/spins/{other}/spots"))));
        var stranger = host.CreateClient();
        stranger.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(otherId, "spots-olly@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync(At($"/api/dealer/spins/{lot}/spots"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At($"/api/dealer/spins/{lot}/spots"))).StatusCode);

        // our team takes one down, saying why; the seller's told and the listing no longer shows it
        var adminId = await MemberAsync("spots-staff@example.com", "Sam", admin: true);
        var staff = host.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(adminId, "spots-staff@example.com", aal: "aal2"));
        var listing = await Json(await staff.GetAsync(At($"/api/admin/listings/{lot}")));
        Assert.Equal("Tow bar", (string?)listing["spin_spots"]!.AsArray().Single()!["label"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await owner.PostAsJsonAsync(At("/api/admin/spin-spot-off"), new { lotId = lot, spotId = (long)tow["id"]!, why = "It hides a dent." })).StatusCode);
        Assert.Equal(AdminActions.Word("spotNumber"), await ErrorOf(await staff.PostAsJsonAsync(At("/api/admin/spin-spot-off"), new { lotId = lot, spotId = "one", why = "It hides a dent." })));
        Assert.Equal(AdminActions.Word("spotOffWhy"), await ErrorOf(await staff.PostAsJsonAsync(At("/api/admin/spin-spot-off"), new { lotId = lot, spotId = (long)tow["id"]!, why = "no" })));
        var off = await Json(await staff.PostAsJsonAsync(At("/api/admin/spin-spot-off"), new { lotId = lot, spotId = (long)tow["id"]!, why = "It covers the dent on the tailgate." }));
        Assert.Equal(AdminActions.Word("spotOff"), (string?)off["note"]);
        Assert.Empty((await BundleAsync(anon, host.Services, lot))["spin"]!["spots"]!.AsArray());
        Assert.Equal("We've taken the hotspot \"Tow bar\" off the 360° spin of your listing \"2021 Toyota HiLux SR5\": It covers the dent on the tailgate. Its other hotspots are as they were. A hotspot shows only what's there, in your own words, without contact details.",
            (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'seller' order by created_at desc limit 1", ownerId));
        Assert.Equal("We couldn't find that hotspot.", await ErrorOf(await staff.PostAsJsonAsync(At("/api/admin/spin-spot-off"), new { lotId = lot, spotId = (long)tow["id"]!, why = "It covers the dent again." })));
    }

    [Fact]
    public async Task ASpinsBackgroundIsBlurredAndTakenOffAgain()
    {
        var media = new FakeMedia();
        var finder = new FakeVehicleFinder();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) =>
        {
            s.AddSingleton<IMediaStore>(media);
            s.AddSingleton<IVehicleFinder>(finder);
        }));
        var anon = host.CreateClient();
        var (_, _, lot, owner, sales) = await BusinessAsync(host, "bree");
        Task<HttpResponseMessage> Blur(HttpClient c) => c.PostAsJsonAsync(At($"/api/dealer/spins/{lot}"), new { op = "blur" });

        // the page: whether it can be blurred here, and the business's setting (its owner or a manager sets it)
        var page = await Json(await owner.GetAsync(At("/api/dealer/spins")));
        Assert.Equal((true, false, true), ((bool)page["blur"]!["ready"]!, (bool)page["blur"]!["on"]!, (bool)page["blur"]!["set"]!));
        Assert.False((bool)(await Json(await sales.GetAsync(At("/api/dealer/spins"))))["blur"]!["set"]!);
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.PostAsJsonAsync(At("/api/dealer/spins/settings"), new { blur = true })).StatusCode);
        Assert.Equal(SpinBlur.Words("noSetting"), await ErrorOf(await owner.PostAsJsonAsync(At("/api/dealer/spins/settings"), new { blur = "yes" })));
        Assert.True((bool)(await Json(await owner.PostAsJsonAsync(At("/api/dealer/spins/settings"), new { blur = true })))["on"]!);
        Assert.True((bool)(await Json(await owner.GetAsync(At("/api/dealer/spins"))))["blur"]!["on"]!);

        // nothing to blur yet, and nobody else's business: Google's never asked
        Assert.Equal(SpinBlur.Words("noSpin"), await ErrorOf(await Blur(sales)));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Blur(anon)).StatusCode);
        var (_, _, _, stranger, _) = await BusinessAsync(host, "stan");
        Assert.NotEqual(HttpStatusCode.OK, (await Blur(stranger)).StatusCode);
        Assert.Empty(finder.Asked);

        // a spin of 36 pictures taken in our app
        MultipartFormDataContent Spin()
        {
            var form = Pictures(lot, "frame", 36, (n) => SpinBlurTests.Stripes(lean: n));
            form.Add(new StringContent("app"), "source");
            form.Add(new StringContent("false"), "reverse");
            return form;
        }
        var made = await Json(await sales.PostAsync(At("/api/dealer/spins"), Spin()));
        var key = (string)made["spin"]!["key"]!;
        Assert.Equal("app", (string?)made["spin"]!["source"]);

        // blurred: 24 small copies looked at, and every picture drawn again at its own size, sharp only where it is
        var res = await Blur(sales);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var blurred = await Json(res);
        var blurKey = (string)blurred["blur_key"]!;
        Assert.NotEqual(key, blurKey);
        Assert.Null(blurred["gone"]);
        Assert.Equal(24, Assert.Single(finder.Asked).Count);
        Assert.All(finder.Asked[0], (p) => Assert.Equal((640L, 360L), Stores.ImageInfo(p) is { } i ? ((long)i.Width, (long)i.Height) : (0, 0)));
        Assert.Equal((36, $"https://photos.example/storage/lot-photos/spins/{blurKey}/00.jpg", $"https://photos.example/storage/lot-photos/spins/{key}/35.jpg"),
            (blurred["urls"]!.AsArray().Count, (string?)blurred["urls"]![0], (string?)blurred["plain"]![35]));
        var drawn = media.Stored[$"lot-photos/spins/{blurKey}/35.jpg"].Bytes;
        Assert.Equal((1280L, 720L), Stores.ImageInfo(drawn) is { } size ? ((long)size.Width, (long)size.Height) : (0, 0));
        Assert.True(SpinBlurTests.Contrast(drawn, 0.5, 0.5) > 200);
        Assert.InRange(SpinBlurTests.Contrast(drawn, 0.05, 0.1), 0, 24);

        // buyers see them, and the dealer's page has both
        Assert.Equal($"https://photos.example/storage/lot-photos/spins/{blurKey}/00.jpg", (string?)(await BundleAsync(anon, host.Services, lot))["spin"]!["urls"]![0]);
        var row = (await Json(await owner.GetAsync(At("/api/dealer/spins"))))["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["spin"]!;
        Assert.Equal(("app", $"https://photos.example/storage/lot-photos/spins/{blurKey}/00.jpg", $"https://photos.example/storage/lot-photos/spins/{key}/00.jpg"),
            ((string?)row["source"], (string?)row["urls"]![0], (string?)row["plain"]![0]));

        // not found, Google down, a picture gone, switched off for the site, or not set up here: said, and the spin as it was
        async Task Refused(HttpStatusCode status, string word)
        {
            var no = await Blur(sales);
            Assert.Equal((status, SpinBlur.Words(word)), (no.StatusCode, await ErrorOf(no)));
        }
        var sees = finder.Sees;
        finder.Sees = [new FoundObject("Person", 0.9, 0.4, 0.2, 0.2, 0.7)];
        await Refused(HttpStatusCode.UnprocessableEntity, "notFound");
        finder.Sees = sees;
        finder.Down = true;
        await Refused(HttpStatusCode.ServiceUnavailable, "failed");
        finder.Down = false;
        var asked = finder.Asked.Count;
        await api.Database.RunAsync("insert into settings (key, value) values ('spin_blur', '{\"on\": false}') on conflict (key) do update set value = excluded.value");
        try
        {
            host.Services.GetRequiredService<Settings>().Forget("spin_blur");
            Assert.False((bool)(await Json(await owner.GetAsync(At("/api/dealer/spins"))))["blur"]!["ready"]!);
            await Refused(HttpStatusCode.ServiceUnavailable, "notReady");
        }
        finally
        {
            await api.Database.RunAsync("delete from settings where key = 'spin_blur'");
            host.Services.GetRequiredService<Settings>().Forget("spin_blur");
        }
        finder.Ready = false;
        await Refused(HttpStatusCode.ServiceUnavailable, "notReady");
        finder.Ready = true;
        Assert.Equal(asked, finder.Asked.Count);
        Assert.Equal($"https://photos.example/storage/lot-photos/spins/{blurKey}/00.jpg", (string?)(await BundleAsync(anon, host.Services, lot))["spin"]!["urls"]![0]);

        // blurred again: the first blurred pictures go; taken off: the spin's own again
        var blurKey2 = (string)(await Json(await Blur(owner)))["blur_key"]!;
        Assert.Contains($"lot-photos/spins/{blurKey}/00.jpg", media.Removed);
        Assert.True((bool)(await Json(await owner.PostAsJsonAsync(At($"/api/dealer/spins/{lot}"), new { op = "blur-off" })))["ok"]!);
        Assert.Contains($"lot-photos/spins/{blurKey2}/35.jpg", media.Removed);
        Assert.Equal($"https://photos.example/storage/lot-photos/spins/{key}/00.jpg", (string?)(await BundleAsync(anon, host.Services, lot))["spin"]!["urls"]![0]);
        Assert.Equal("That spin's background isn't blurred.", await ErrorOf(await owner.PostAsJsonAsync(At($"/api/dealer/spins/{lot}"), new { op = "blur-off" })));

        // made again while blurred: its blurred pictures go with it
        var blurKey3 = (string)(await Json(await Blur(owner)))["blur_key"]!;
        var remade = await Json(await owner.PostAsync(At("/api/dealer/spins"), Spin()));
        Assert.Null(remade["blur_gone"]);
        Assert.Contains($"lot-photos/spins/{blurKey3}/00.jpg", media.Removed);
        Assert.Contains($"lot-photos/spins/{key}/00.jpg", media.Removed);

        // one whose pictures can't be read back isn't blurred, and says so
        media.Stored.Remove($"lot-photos/spins/{(string)remade["spin"]!["key"]!}/07.jpg", out _);
        await Refused(HttpStatusCode.ServiceUnavailable, "failed");
    }
}
