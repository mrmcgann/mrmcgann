using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// 360° spins (migration 88), the reference site's 360° spins: a business with a dealer package (its owner, or anyone on
/// its team) sends a spin's pictures in order; each is checked (a JPEG, all the same size, within the limits), stripped
/// of everything but the picture and kept under a new key; the listing shows it with every picture's address, and its
/// card the 360° tag. Made again, turned round or taken off, the pictures no listing has any more are taken away, and the
/// clock tidies a spin away 90 days after its listing ends.
/// </summary>
[Collection("api")]
public sealed class SpinsApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A JPEG of a size (only its markers: what the API reads), with the place it was taken when asked.</summary>
    private static byte[] Jpeg(int width, int height, bool withPlace = false)
    {
        var b = new List<byte> { 0xFF, 0xD8 };
        if (withPlace)
        {
            var exif = Encoding.ASCII.GetBytes("Exif\0\0GPS -27.4698 153.0251");
            b.AddRange([0xFF, 0xE1, (byte)((exif.Length + 2) >> 8), (byte)((exif.Length + 2) & 0xFF)]);
            b.AddRange(exif);
        }
        b.AddRange([0xFF, 0xC0, 0x00, 0x0B, 0x08, (byte)(height >> 8), (byte)(height & 0xFF), (byte)(width >> 8), (byte)(width & 0xFF), 0x01, 0x01, 0x11, 0x00]);
        b.AddRange([0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, 0x12, 0x34, 0xFF, 0xD9]);
        return [.. b];
    }

    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgEBAQEBAQEBAQEBAQEBAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

    private static MultipartFormDataContent Form(long lot, IEnumerable<byte[]> frames, string source = "video", bool reverse = false)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(lot.ToString(System.Globalization.CultureInfo.InvariantCulture)), "lotId" },
            { new StringContent(source), "source" },
            { new StringContent(reverse ? "true" : "false"), "reverse" },
        };
        var n = 0;
        foreach (var f in frames)
        {
            var part = new ByteArrayContent(f);
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, "frame", $"{n++:00}.jpg");
        }
        return form;
    }

    private static IEnumerable<byte[]> Frames(int n, int width = 1280, int height = 720) => Enumerable.Range(0, n).Select((i) => Jpeg(width, height, withPlace: i == 0));

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Spinner', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's (put in as it is once live; the test's own titles: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title, string status = "live")
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from)
            values ({{id}}, '{{status}}', '{{title}}', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', 41990, 41990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller');
            set session_replication_role = origin;
            """);
        return id;
    }

    private static async Task<JsonObject> BundleAsync(HttpClient anon, IServiceProvider services, long lot)
    {
        services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        var res = await anon.GetAsync(At($"/api/lots/{lot}"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return await Json(res);
    }

    private static async Task<bool?> CardTagAsync(HttpClient anon, IServiceProvider services, long lot)
    {
        services.GetRequiredService<PublicCache>().Forget($"cards:{lot}");
        var cards = await Json(await anon.GetAsync(At($"/api/lots/cards?ids={lot}")));
        return (bool?)cards["lots"]![0]!["spin"];
    }

    [Fact]
    public async Task ABusinessMakesASpinItsListingShowsAndItsPicturesAreKeptAndTakenAway()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var anon = host.CreateClient();
        var ownerId = await MemberAsync("spins-stella@example.com", "Stella");
        var salesId = await MemberAsync("spins-sam@example.com", "Sam");
        var slug = "spins-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until, colour)
            values ($1, $2, 'Stella Motors', 'approved', 'active', now() + interval '30 days', '#2F5BFF')
            """, ownerId, slug);
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) select id, 'premium', 30 from stores where owner_id = $1
            on conflict (store_id) do update set plan = 'premium', listing_limit = 30
            """, ownerId);
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at) select id, 'spins-sam@example.com', $2, 'sales', 'active', now() from stores where owner_id = $1
            """, ownerId, salesId);
        var lot = await LiveAsync(ownerId, "2019 Toyota HiLux SR5");
        var owner = host.CreateClient();
        owner.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(ownerId, "spins-stella@example.com"));
        var sales = host.CreateClient();
        sales.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(salesId, "spins-sam@example.com"));

        // the page: its listings, none spun yet
        var page = await Json(await owner.GetAsync(At("/api/dealer/spins")));
        Assert.True((bool)page["can"]!);
        var row = page["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!;
        Assert.Null(row["spin"]);
        Assert.Equal(12, (int)page["limits"]!["min_frames"]!);

        // what isn't a spin
        Assert.Equal("A spin is 12 to 72 pictures.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(11)))));
        Assert.Equal("The spin's pictures must all be the same size.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"),
            Form(lot, Frames(35).Append(Jpeg(1280, 721))))));
        Assert.Equal("Each of the spin's pictures must be a JPEG.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(35).Append(Png)))));
        Assert.Equal("The spin's pictures are an odd size, so make it again.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(36, 200, 150)))));
        Assert.Equal("Choose the listing.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(0, Frames(36)))));
        Assert.Equal("Add the spin's pictures.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, []))));
        Assert.Empty(media.Stored);

        // made by sales on its team: kept under a new key, stripped of the place, shown on the listing and its card
        var res = await sales.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(36)));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var made = await Json(res);
        var spin = made["spin"]!;
        var key = (string)spin["key"]!;
        Assert.Equal((36, 1280, 720, false, "video"), ((int)spin["frames"]!, (int)spin["width"]!, (int)spin["height"]!, (bool)spin["reverse"]!, (string?)spin["source"]));
        Assert.Equal($"https://photos.example/storage/lot-photos/spins/{key}/00.jpg", (string?)spin["urls"]![0]);
        Assert.Equal(36, spin["urls"]!.AsArray().Count);
        Assert.Null(made["gone"]);
        Assert.Equal(36, media.Stored.Keys.Count((k) => k.StartsWith($"lot-photos/spins/{key}/", StringComparison.Ordinal)));
        var first = media.Stored[$"lot-photos/spins/{key}/00.jpg"];
        Assert.Equal("image/jpeg", first.Type);
        Assert.Equal(Jpeg(1280, 720), first.Bytes);
        Assert.Equal(30 * 86400, first.MaxAge);
        var bundle = await BundleAsync(anon, host.Services, lot);
        Assert.Equal((36, 1280, 720, false), ((int)bundle["spin"]!["frames"]!, (int)bundle["spin"]!["width"]!, (int)bundle["spin"]!["height"]!, (bool)bundle["spin"]!["reverse"]!));
        Assert.Equal($"https://photos.example/storage/lot-photos/spins/{key}/35.jpg", (string?)bundle["spin"]!["urls"]![35]);
        Assert.True((bool)bundle["lot"]!["spin"]!);
        Assert.True(await CardTagAsync(anon, host.Services, lot));
        row = (await Json(await owner.GetAsync(At("/api/dealer/spins"))))["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!;
        Assert.Equal(("Sam Spinner", 36), ((string?)row["spin"]!["by"], row["spin"]!["urls"]!.AsArray().Count));

        // made again by its owner, from photos: the first spin's pictures are taken away
        made = await Json(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(24, 1600, 900), "photos", reverse: true)));
        var key2 = (string)made["spin"]!["key"]!;
        Assert.NotEqual(key, key2);
        Assert.Equal(36, media.Removed.Count((p) => p.StartsWith($"lot-photos/spins/{key}/", StringComparison.Ordinal)));
        Assert.DoesNotContain(media.Stored.Keys, (k) => k.Contains(key, StringComparison.Ordinal));
        bundle = await BundleAsync(anon, host.Services, lot);
        Assert.Equal((24, true), ((int)bundle["spin"]!["frames"]!, (bool)bundle["spin"]!["reverse"]!));

        // turned the other way round
        Assert.Equal("Say which way round it goes.", await ErrorOf(await owner.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "turn" }))));
        var turned = await Json(await sales.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "turn", reverse = false })));
        Assert.False((bool)turned["reverse"]!);
        Assert.False((bool)(await BundleAsync(anon, host.Services, lot))["spin"]!["reverse"]!);

        // someone else's listing, someone with no business, nobody signed in
        var otherId = await MemberAsync("spins-olly@example.com", "Olly");
        var other = await LiveAsync(otherId, "2017 Toyota HiLux Workmate");
        Assert.Equal("We couldn't find that listing in your business's listings.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(other, Frames(36)))));
        var stranger = host.CreateClient();
        stranger.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(otherId, "spins-olly@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(36)))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync(At("/api/dealer/spins"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/spins"))).StatusCode);

        // storage that won't keep them: nothing saved, nothing left behind
        media.Refuse = true;
        Assert.Equal("We couldn't keep the spin's pictures. Try again.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(36)))));
        media.Refuse = false;
        Assert.Equal(24, (int)(await BundleAsync(anon, host.Services, lot))["spin"]!["frames"]!);

        // without a dealer package it can't be made (the one there stays while the store's on show)
        await api.Database.RunAsync("update store_private set plan = 'store', listing_limit = null where store_id = (select id from stores where owner_id = $1)", ownerId);
        Assert.Equal("360° spins come with a dealer package, while your store is on show.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins"), Form(lot, Frames(36)))));
        Assert.Equal(24, (int)(await BundleAsync(anon, host.Services, lot))["spin"]!["frames"]!);
        await api.Database.RunAsync("update store_private set plan = 'premium', listing_limit = 30 where store_id = (select id from stores where owner_id = $1)", ownerId);

        // taken off: its pictures taken away, the listing and its card without it
        var removed = await Json(await owner.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "remove" })));
        Assert.True((bool)removed["ok"]!);
        Assert.Null(removed["gone"]);
        Assert.Equal(24, media.Removed.Count((p) => p.StartsWith($"lot-photos/spins/{key2}/", StringComparison.Ordinal)));
        Assert.Null((await BundleAsync(anon, host.Services, lot))["spin"]);
        Assert.False(await CardTagAsync(anon, host.Services, lot));
        Assert.Equal("That listing has no spin.", await ErrorOf(await owner.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "remove" }))));

        // the clock's tidy-up: 90 days after a listing ends, its spin and its pictures go
        var ended = await LiveAsync(ownerId, "2016 Toyota HiLux SR");
        var key3 = (string)(await Json(await owner.PostAsync(At("/api/dealer/spins"), Form(ended, Frames(12)))))["spin"]!["key"]!;
        // sold long ago, its alerts long sent (the clock's tests share this database)
        await api.Database.RunAsync($"update lots set status = 'sold', sold_price = asking_price, notified_status = 'sold', ends_at = now() - interval '91 days' where id = {ended}");
        var gone = await host.Services.GetRequiredService<SpinStore>().PruneAsync();
        Assert.True(gone >= 1);
        Assert.Equal(12, media.Removed.Count((p) => p.StartsWith($"lot-photos/spins/{key3}/", StringComparison.Ordinal)));
        Assert.Equal("0", (await api.Database.RunAsync($"select count(*)::text from lot_spins where lot_id = {ended}"))?.ToString());
    }
}
