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
/// 360° spins of the inside (migration 136), the interior spin of the reference site's 360° spins: a business that makes
/// spins sends a listing's 360° photo of the inside as two pictures (4,096 by 2,048, and half that), each checked (a JPEG
/// of exactly its size), stripped of everything but the picture and kept under a new key, with where it starts facing.
/// The listing shows it inside its spin, so only once it has a spin of the outside, as the reference site's does. Taken again,
/// turned or taken off, the pictures no listing has any more are taken away, and the clock tidies it away 90 days after
/// its listing ends.
/// </summary>
[Collection("api")]
public sealed class SpinInsidesApiTests(ApiFactory api)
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

    private static MultipartFormDataContent InsideForm(long lot, byte[]? large, byte[]? small, string? heading = "90")
    {
        var form = new MultipartFormDataContent { { new StringContent(lot.ToString(System.Globalization.CultureInfo.InvariantCulture)), "lotId" } };
        if (heading is not null) form.Add(new StringContent(heading), "heading");
        foreach (var (name, bytes) in new[] { ("large", large), ("small", small) })
        {
            if (bytes is null) continue;
            var part = new ByteArrayContent(bytes);
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, name, $"{name}.jpg");
        }
        return form;
    }

    private static MultipartFormDataContent Inside(long lot, string heading = "90") => InsideForm(lot, Jpeg(4096, 2048, withPlace: true), Jpeg(2048, 1024), heading);

    private static MultipartFormDataContent SpinForm(long lot)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(lot.ToString(System.Globalization.CultureInfo.InvariantCulture)), "lotId" },
            { new StringContent("video"), "source" },
            { new StringContent("false"), "reverse" },
        };
        for (var n = 0; n < 12; n++)
        {
            var part = new ByteArrayContent(Jpeg(1280, 720));
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, "frame", $"{n:00}.jpg");
        }
        return form;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Inside', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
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
            values ({{id}}, 'live', '{{title}}', 'cars', 'ute', 2020, 'Isuzu', 'D-Max', 'QLD', 'Eagle Farm', '4009', 38990, 38990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history and a tow bar.', 'unregistered', 'seller');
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

    [Fact]
    public async Task ABusinessAddsTheInsideItShowsInTheSpinAndItsPicturesAreKeptAndTakenAway()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var anon = host.CreateClient();
        var ownerId = await MemberAsync("insides-ivy@example.com", "Ivy");
        var salesId = await MemberAsync("insides-sid@example.com", "Sid");
        var slug = "insides-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until, colour)
            values ($1, $2, 'Ivy Motors', 'approved', 'active', now() + interval '30 days', '#2F5BFF')
            """, ownerId, slug);
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) select id, 'premium', 30 from stores where owner_id = $1
            on conflict (store_id) do update set plan = 'premium', listing_limit = 30
            """, ownerId);
        await api.Database.RunAsync("""
            insert into store_team (store_id, email, user_id, role, status, joined_at) select id, 'insides-sid@example.com', $2, 'sales', 'active', now() from stores where owner_id = $1
            """, ownerId, salesId);
        var lot = await LiveAsync(ownerId, "2020 Isuzu D-Max LS-U");
        var owner = host.CreateClient();
        owner.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(ownerId, "insides-ivy@example.com"));
        var sales = host.CreateClient();
        sales.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(salesId, "insides-sid@example.com"));

        // the page: its listings, no inside yet, and the sizes
        var page = await Json(await owner.GetAsync(At("/api/dealer/spins")));
        Assert.Equal(4096, (int)page["inside_limits"]!["width"]!);
        Assert.Null(page["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["inside"]);

        // what isn't a 360° photo of the inside, as the API takes it
        Assert.Equal("Choose the listing.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(0))));
        Assert.Equal("Say which way it starts facing (0 to 359 degrees round).", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(lot, "360"))));
        Assert.Equal("Say which way it starts facing (0 to 359 degrees round).", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(lot, "12.5"))));
        Assert.Equal("Say which way it starts facing (0 to 359 degrees round).", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"),
            InsideForm(lot, Jpeg(4096, 2048), Jpeg(2048, 1024), heading: null))));
        Assert.Equal("Add the photo of the inside.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), InsideForm(lot, Jpeg(4096, 2048), null))));
        Assert.Equal("The photo of the inside must be a JPEG.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), InsideForm(lot, Png, Jpeg(2048, 1024)))));
        Assert.Equal("The photo of the inside is an odd size, so add it again.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"),
            InsideForm(lot, Jpeg(4000, 2000), Jpeg(2048, 1024)))));
        Assert.Equal("The photo of the inside is an odd size, so add it again.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"),
            InsideForm(lot, Jpeg(4096, 2048), Jpeg(1024, 512)))));
        Assert.Empty(media.Stored);

        // added by sales on its team: kept under a new key, stripped of the place, both sizes
        var res = await sales.PostAsync(At("/api/dealer/spins/inside"), Inside(lot));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var made = await Json(res);
        var inside = made["inside"]!;
        var key = (string)inside["key"]!;
        Assert.Equal((4096, 2048, 90), ((int)inside["width"]!, (int)inside["height"]!, (int)inside["heading"]!));
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key}/large.jpg", (string?)inside["urls"]!["large"]);
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key}/small.jpg", (string?)inside["urls"]!["small"]);
        Assert.Null(made["gone"]);
        var large = media.Stored[$"lot-photos/insides/{key}/large.jpg"];
        Assert.Equal(Jpeg(4096, 2048), large.Bytes);
        Assert.Equal(("image/jpeg", 30 * 86400), (large.Type, large.MaxAge));
        Assert.Equal(Jpeg(2048, 1024), media.Stored[$"lot-photos/insides/{key}/small.jpg"].Bytes);
        var row = (await Json(await owner.GetAsync(At("/api/dealer/spins"))))["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!;
        Assert.Equal(("Sid Inside", 90), ((string?)row["inside"]!["by"], (int)row["inside"]!["heading"]!));
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key}/large.jpg", (string?)row["inside"]!["urls"]!["large"]);

        // the listing shows it only inside a spin of the outside, as the reference site's does
        Assert.Null((await BundleAsync(anon, host.Services, lot))["spin"]);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync(At("/api/dealer/spins"), SpinForm(lot))).StatusCode);
        var bundle = await BundleAsync(anon, host.Services, lot);
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key}/large.jpg", (string?)bundle["spin"]!["inside"]!["url"]);
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key}/small.jpg", (string?)bundle["spin"]!["inside"]!["small"]);
        Assert.Equal(90, (int)bundle["spin"]!["inside"]!["heading"]!);
        Assert.Equal(12, bundle["spin"]!["urls"]!.AsArray().Count);

        // where it starts facing
        Assert.Equal("Say which way it starts facing (0 to 359 degrees round).", await ErrorOf(await owner.PostAsync(At($"/api/dealer/spins/{lot}"),
            JsonContent.Create(new { op = "inside-turn" }))));
        Assert.Equal("Say which way it starts facing (0 to 359 degrees round).", await ErrorOf(await owner.PostAsync(At($"/api/dealer/spins/{lot}"),
            JsonContent.Create(new { op = "inside-turn", heading = 400 }))));
        var turned = await Json(await sales.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "inside-turn", heading = 180 })));
        Assert.Equal(180, (int)turned["heading"]!);
        Assert.Equal(180, (int)(await BundleAsync(anon, host.Services, lot))["spin"]!["inside"]!["heading"]!);

        // taken again by its owner: the first one's pictures are taken away
        var key2 = (string)(await Json(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(lot, "0"))))["inside"]!["key"]!;
        Assert.NotEqual(key, key2);
        Assert.Contains($"lot-photos/insides/{key}/large.jpg", media.Removed);
        Assert.Contains($"lot-photos/insides/{key}/small.jpg", media.Removed);
        Assert.DoesNotContain(media.Stored.Keys, (k) => k.Contains(key, StringComparison.Ordinal));
        Assert.Equal(0, (int)(await BundleAsync(anon, host.Services, lot))["spin"]!["inside"]!["heading"]!);

        // someone else's listing, someone with no business
        var otherId = await MemberAsync("insides-olly@example.com", "Olly");
        var other = await LiveAsync(otherId, "2017 Isuzu D-Max SX");
        Assert.Equal("We couldn't find that listing in your business's listings.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(other))));
        var stranger = host.CreateClient();
        stranger.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(otherId, "insides-olly@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PostAsync(At("/api/dealer/spins/inside"), Inside(lot))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsync(At("/api/dealer/spins/inside"), Inside(lot))).StatusCode);

        // storage that won't keep them: nothing saved, nothing left behind
        media.Refuse = true;
        Assert.Equal("We couldn't keep the photo of the inside. Try again.", await ErrorOf(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(lot))));
        media.Refuse = false;
        Assert.Equal($"https://photos.example/storage/lot-photos/insides/{key2}/large.jpg", (string?)(await BundleAsync(anon, host.Services, lot))["spin"]!["inside"]!["url"]);

        // taken off: its pictures taken away, the spin without it
        var removed = await Json(await owner.PostAsync(At($"/api/dealer/spins/{lot}"), JsonContent.Create(new { op = "inside-remove" })));
        Assert.True((bool)removed["ok"]!);
        Assert.Null(removed["gone"]);
        Assert.Contains($"lot-photos/insides/{key2}/large.jpg", media.Removed);
        bundle = await BundleAsync(anon, host.Services, lot);
        Assert.Null(bundle["spin"]!["inside"]);
        Assert.Equal(12, bundle["spin"]!["urls"]!.AsArray().Count);
        Assert.Equal("That listing has no 360° photo of the inside.", await ErrorOf(await owner.PostAsync(At($"/api/dealer/spins/{lot}"),
            JsonContent.Create(new { op = "inside-remove" }))));

        // the clock's tidy-up: 90 days after a listing ends, its inside and its pictures go
        var ended = await LiveAsync(ownerId, "2016 Isuzu D-Max LS-T");
        var key3 = (string)(await Json(await owner.PostAsync(At("/api/dealer/spins/inside"), Inside(ended))))["inside"]!["key"]!;
        // sold long ago, its alerts long sent (the clock's tests share this database)
        await api.Database.RunAsync($"update lots set status = 'sold', sold_price = asking_price, notified_status = 'sold', ends_at = now() - interval '91 days' where id = {ended}");
        Assert.True(await host.Services.GetRequiredService<SpinStore>().PruneAsync() >= 1);
        Assert.Contains($"lot-photos/insides/{key3}/large.jpg", media.Removed);
        Assert.Contains($"lot-photos/insides/{key3}/small.jpg", media.Removed);
        Assert.Equal("0", (await api.Database.RunAsync($"select count(*)::text from lot_spin_insides where lot_id = {ended}"))?.ToString());

        // the shared database as it was: this test's listings off the site (sold long ago, their alerts long sent), so the
        // other tests' counts of what's live (a search's first page holds 48) don't change
        await api.Database.RunAsync($"update lots set status = 'sold', sold_price = asking_price, notified_status = 'sold', ends_at = now() - interval '91 days' where id in ({lot}, {other})");
    }
}
