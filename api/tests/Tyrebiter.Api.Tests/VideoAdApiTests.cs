using System.Buffers.Binary;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Video ads in search results (migration 146; register section 95), the way the reference site's are: a seventh spot, the large
/// banner in the first ad place among the listings (640 x 360), with its video if it has one: an MP4 of one H.264
/// picture with AAC sound or none, 16:9 from 640 x 360 to 1920 x 1080, 30 seconds or less and 4,000 kbps at most, read
/// from its bytes (Mp4.Check) and kept made to start playing at once with everything but its picture and sound taken out
/// (the place it was recorded, its title, the software). Bought by the thousand views; its plays, how far through each got
/// and the seconds watched are counted, totals only, and its reports say so.
/// </summary>
[Collection("api")]
public sealed class VideoAdApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] VideoChecks = ["plain", "true", "allowed", "rights", "link", "licensed", "sound_off", "flashing", "loudness"];
    private static readonly string[] Large = ["large"];
    private static readonly string[] LargeAndSearch = ["large", "search"];
    private static readonly string[] Cars = ["cars"];
    private static readonly string[] Queensland = ["QLD"];
    private static readonly string[] None = [];
    private static readonly int[] Brands = [8, 16, 20, 24, 28];
    private static readonly string[] Problems = ["notMp4", "pieces", "codec", "long", "short", "shape", "turned", "bitrate", "unreadable", "choose", "tooBig", "notStored"];
    private static readonly string[] Events = ["play", "q25", "q50", "done"];
    private const string Browser = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    /// <summary>A 2-second MP4 made by ffmpeg (640 x 360, H.264 and AAC), its index (moov) after its picture and sound,
    /// with the place it was "recorded" (loci) and a title in its user data.</summary>
    private static byte[] Fixture() => File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "Videos", "ad-end.mp4"));

    private static Mp4.Video? Read(byte[] b, out string? problem)
    {
        (var v, problem) = Mp4.Check(b, AdminActions.VideoLimits);
        return v;
    }

    /// <summary>Each top-level box: its type, where it starts and how long it is.</summary>
    private static List<(string Type, int Start, int Size)> Top(byte[] b)
    {
        var list = new List<(string, int, int)>();
        for (var at = 0; at + 8 <= b.Length;)
        {
            var size = (int)BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(at));
            list.Add((Encoding.Latin1.GetString(b, at + 4, 4), at, size));
            if (size < 8) break;
            at += size;
        }
        return list;
    }

    /// <summary>Where a box's type (or any four letters) first is, from a place in the file.</summary>
    private static int Find(byte[] b, string four, int from = 0) => b.AsSpan(from).IndexOf(Encoding.Latin1.GetBytes(four)) is var i and >= 0 ? from + i : -1;

    /// <summary>The first chunk's place in the file, from a track's stco (the first one: the picture's).</summary>
    private static long FirstChunk(byte[] b, int track = 0)
    {
        var at = -1;
        for (var i = 0; i <= track; i++) at = Find(b, "stco", at + 1);
        return BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(at + 12));
    }

    private static byte[] Copy(byte[] b) => [.. b];

    [Fact]
    public void AnMp4IsReadCleanedOfEverythingButItsPictureAndSoundAndMadeToStartPlayingAtOnce()
    {
        var file = Fixture();
        Assert.Equal("ftyp|mdat|moov", string.Join('|', Top(file).Select((x) => x.Type)));
        Assert.True(Find(file, "loci") > 0 && Find(file, "Test ad") > 0 && Find(file, "Lavf") > 0);

        var v = Read(file, out var problem);
        Assert.Null(problem);
        Assert.NotNull(v);
        Assert.Equal(2.0, v!.Seconds);
        Assert.Equal((640, 360, true), (v.Width, v.Height, v.Audio));
        Assert.Equal((int)Math.Round(v.Bytes.Length * 8.0 / 2 / 1000, MidpointRounding.AwayFromZero), v.Kbps);
        // its index first, then the picture and sound; nothing else at the top
        Assert.Equal("ftyp|moov|mdat", string.Join('|', Top(v.Bytes).Select((x) => x.Type)));
        // where it was recorded, its title and the software that made it are gone; the picture and sound tracks stay
        Assert.Equal(-1, Find(v.Bytes, "loci"));
        Assert.Equal(-1, Find(v.Bytes, "udta"));
        Assert.Equal(-1, Find(v.Bytes, "Test ad"));
        Assert.Equal(-1, Find(v.Bytes, "Lavf"));
        Assert.True(Find(v.Bytes, "avc1", Top(v.Bytes)[1].Start) > 0 && Find(v.Bytes, "mp4a", Top(v.Bytes)[1].Start) > 0);
        // every chunk moved with its part of the picture and sound: the first of each track is the same bytes as before
        for (var track = 0; track < 2; track++)
        {
            var (before, after) = (FirstChunk(file, track), FirstChunk(v.Bytes, track));
            Assert.NotEqual(before, after);
            Assert.True(file.AsSpan((int)before, 32).SequenceEqual(v.Bytes.AsSpan((int)after, 32)));
        }
        // and reading it again changes nothing
        var again = Read(v.Bytes, out problem);
        Assert.Null(problem);
        Assert.Equal(v.Bytes, again!.Bytes);
    }

    [Fact]
    public void AnMp4ThatIsntTheRightKindIsRefusedInWords()
    {
        var file = Fixture();
        var mvhd = Find(file, "mvhd") + 4;
        var tkhd = Find(file, "tkhd") + 4;
        var matrix = tkhd + 4 + 20 + 16;
        string? Why(Func<byte[], byte[]> change)
        {
            Read(change(Copy(file)), out var problem);
            return problem;
        }

        // not an MP4: a picture, or a QuickTime movie
        Assert.Equal("notMp4", Why((_) => Encoding.ASCII.GetBytes("\x89PNG\r\n\x1a\n0000IHDR")));
        Assert.Equal("notMp4", Why((b) =>
        {
            // its kind and every kind it's compatible with (after its minor version) said to be QuickTime's
            foreach (var at in Brands) Encoding.Latin1.GetBytes("qt  ", b.AsSpan(at));
            return b;
        }));
        // made to stream in pieces
        Assert.Equal("pieces", Why((b) => [.. b, 0, 0, 0, 8, (byte)'m', (byte)'o', (byte)'o', (byte)'f']));
        // H.264 and AAC only
        Assert.Equal("codec", Why((b) => { Encoding.Latin1.GetBytes("hvc1", b.AsSpan(Find(b, "stsd") + 16)); return b; }));
        Assert.Equal("codec", Why((b) => { Encoding.Latin1.GetBytes("ac-3", b.AsSpan(Find(b, "stsd", Find(b, "stsd") + 1) + 16)); return b; }));
        // 30 seconds or less, to the nearest second; a second at least
        Assert.Equal("long", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(mvhd + 16), 30_500); return b; }));
        Assert.Null(Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(mvhd + 16), 30_499); return b; }));
        Assert.Equal("short", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(mvhd + 16), 900); return b; }));
        // 16:9 from 640 x 360 to 1920 x 1080, never turned on its side
        Assert.Equal("shape", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 36), 360u << 16); BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 40), 640u << 16); return b; }));
        Assert.Equal("shape", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 40), 480u << 16); return b; }));
        Assert.Equal("shape", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 36), 480u << 16); BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 40), 270u << 16); return b; }));
        Assert.Null(Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 36), 854u << 16); BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(matrix + 40), 480u << 16); return b; }));
        Assert.Equal("turned", Why((b) =>
        {
            BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(matrix), 0);
            BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(matrix + 4), 0x10000);
            BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(matrix + 12), -0x10000);
            BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(matrix + 16), 0);
            return b;
        }));
        // 4,000 kbps at most: another 1.1 MB in its two seconds is too much
        Assert.Equal("bitrate", Why((b) =>
        {
            var more = new byte[1_100_000];
            BinaryPrimitives.WriteUInt32BigEndian(more, (uint)more.Length);
            Encoding.Latin1.GetBytes("mdat", more.AsSpan(4));
            return [.. b, .. more];
        }));
        // cut off, or a box bigger than the file: never published as it came
        Assert.Equal("unreadable", Why((b) => b[..^100]));
        Assert.Equal("unreadable", Why((b) => { BinaryPrimitives.WriteUInt32BigEndian(b.AsSpan(Top(b)[2].Start), 0x7fffffff); return b; }));
        Assert.Equal("unreadable", Why((b) => b[..24]));
        // every problem has its words
        foreach (var key in Problems)
            Assert.False(string.IsNullOrWhiteSpace(AdminActions.VideoWord(key)));
    }

    [Fact]
    public async Task StaffAddAVideoToALargeBannerAndItsPlaysAreCountedForItsReport()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var tag = Guid.NewGuid().ToString("N")[..8];
        var staffId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", staffId, $"video-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Vid', last_name = 'Ads' where id = $1", staffId);
        using var staff = host.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, $"video-{tag}@example.com", aal: "aal2"));
        async Task<(HttpStatusCode Status, JsonObject Body)> Upload(byte[]? file, string route = "/api/admin/ad-video", string? size = null)
        {
            using var form = new MultipartFormDataContent();
            if (size is not null) form.Add(new StringContent(size), "size");
            if (file is not null) form.Add(new ByteArrayContent(file), "file", "ad.mp4");
            var r = await staff.PostAsync(At(route), form);
            return (r.StatusCode, await Json(r));
        }
        try
        {
            var today = (await Row("select ((now() at time zone 'Australia/Brisbane')::date)::text"))!;
            var last = DateOnly.ParseExact(today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(9).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var advertiser = $"Coastal Utes {tag}";

            // the video: an MP4 of the reference site's kind, 16 MB at most, read from its bytes
            var (status, body) = await Upload(null);
            Assert.Equal((HttpStatusCode.BadRequest, "Choose a video to upload."), (status, (string?)body["error"]));
            (status, body) = await Upload(Encoding.ASCII.GetBytes("\x89PNG\r\n\x1a\n0000IHDR not a video"));
            Assert.Equal("Send the video as an MP4: H.264 for the picture, with AAC sound or none.", (string?)body["error"]);
            (status, body) = await Upload(new byte[(16 << 20) + 1]);
            Assert.Equal("Keep the video to 16 MB or less: 30 seconds at up to 4,000 kbps fits.", (string?)body["error"]);
            (status, body) = await Upload(Fixture());
            Assert.Equal(HttpStatusCode.OK, status);
            var video = (string)body["path"]!;
            Assert.Matches("^videos/[0-9a-f-]{36}\\.mp4$", video);
            Assert.Equal("2.000|640|360|true", $"{body["seconds"]}|{body["width"]}|{body["height"]}|{body["audio"]?.ToString().ToLowerInvariant()}");
            var stored = media.Stored[$"ad-banners/{video}"];
            Assert.Equal(("video/mp4", 31_536_000), (stored.Type, stored.MaxAge));
            Assert.Equal("ftyp|moov|mdat", string.Join('|', Top(stored.Bytes).Select((x) => x.Type)));
            Assert.Equal(-1, Find(stored.Bytes, "loci"));
            Assert.Equal($"2.000|640|360|{stored.Bytes.Length}|true|{staffId}", await Row("select concat_ws('|', seconds, width, height, bytes, audio::text, uploaded_by) from ad_videos where path = $1", video));
            Assert.Equal("ad video|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 and target = $2", staffId, $"ad-video:{video}"));

            // bought by the thousand views, as the reference site sells its video
            var res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Utes video", advertiser, spot = "large", buy = "day", starts = today, ends = last, rate = "$40", categories = None, states = None });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("A large banner or video in search results is bought by the thousand views.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Utes video", advertiser, contact = $"video-{tag}@example.com", spot = "large", buy = "views",
                starts = today, ends = last, views = "20,000", rate = "$40", categories = Cars, states = Queensland });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var campaign = (long)(await Json(res))["id"]!;

            // its banner, which shows before the video plays and whenever it can't
            (status, body) = await Upload(PngOf(640, 360), "/api/admin/ad-image", "640x360");
            Assert.Equal(HttpStatusCode.OK, status);
            var picture = (string)body["path"]!;
            object Ad(string? v, string[]? spots = null, string[]? checks = null, string kind = "paid") => new
            {
                kind, name = "Utes video", advertiser, link = "https://coastal.example/utes", alt = "New utes from Coastal", spots = spots ?? Large,
                images = new Dictionary<string, string> { ["640x360"] = picture, ["728x90"] = picture, ["300x250"] = picture }, checks = checks ?? VideoChecks,
                campaignId = kind == "paid" ? campaign : (long?)null, video = v,
            };
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(video, checks: Checks));
            Assert.Equal("Make every check before it runs (or save it switched off).", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(video, LargeAndSearch, kind: "ours"));
            Assert.Equal("A video goes in the large spot in search results on its own: make a banner of its own for the other spots.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad($"videos/{Guid.NewGuid()}.mp4"));
            Assert.Equal("Upload the video again: we couldn't find the one you chose.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(video));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var ad = (long)(await Json(res))["id"]!;
            Assert.Equal($"large|{video}", await Row("select concat_ws('|', array_to_string(spots, ','), video) from ad_banners where id = $1", ad));

            // what the site gets: the video's address and what it is, beside its picture; never the advertiser or the link
            using var visitor = host.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            visitor.DefaultRequestHeaders.UserAgent.ParseAdd(Browser);
            var ads = await Json(await visitor.GetAsync(At("/api/ads")));
            var shown = ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == ad)!;
            Assert.Equal($"https://photos.example/storage/ad-banners/{video}|2.000|640|360|true|views|cars",
                $"{shown["video"]!["url"]}|{shown["video"]!["seconds"]}|{shown["video"]!["width"]}|{shown["video"]!["height"]}|{shown["video"]!["audio"]?.ToString().ToLowerInvariant()}|{shown["buy"]}|{shown["aim"]!["cats"]![0]}");
            Assert.DoesNotContain("coastal.example", ads.ToJsonString(), StringComparison.Ordinal);

            // its plays counted: it started, a quarter, the end, the seconds watched; anything else refused or not counted
            async Task<HttpStatusCode> Seen(string json, string ip = "198.51.250.46")
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, At("/api/ads/seen")) { Content = new StringContent(json, Encoding.UTF8, "text/plain") };
                req.Headers.TryAddWithoutValidation("Origin", "https://tyrebiter.com.au");
                req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
                return (await visitor.SendAsync(req)).StatusCode;
            }
            var page = """ "z":"640x360","c":"cars","st":"QLD" """.Trim();
            Assert.Equal(HttpStatusCode.NoContent, await Seen($$"""{"id":{{ad}},"s":"large",{{page}}}"""));
            foreach (var e in Events) Assert.Equal(HttpStatusCode.NoContent, await Seen($$"""{"id":{{ad}},"s":"large",{{page}},"e":"{{e}}"}"""));
            Assert.Equal(HttpStatusCode.NoContent, await Seen($$"""{"id":{{ad}},"s":"large",{{page}},"e":"watched","sec":1.7}"""));
            Assert.Equal(HttpStatusCode.BadRequest, await Seen($$"""{"id":{{ad}},"s":"large",{{page}},"e":"stare"}"""));
            Assert.Equal(HttpStatusCode.BadRequest, await Seen($$"""{"id":{{ad}},"s":"search",{{page}},"e":"play"}"""));
            Assert.Equal(HttpStatusCode.BadRequest, await Seen($$"""{"id":{{ad}},"s":"large",{{page}},"e":"watched"}"""));
            string? counted = null;
            const string Want = "640x360|cars|QLD|1|1|1|1|0|1|2";
            for (var i = 0; i < 50 && counted != Want; i++)
            {
                counted = await Row("select concat_ws('|', size, cat, state, views, plays, q25, q50, q75, done, watched) from ad_stats where banner_id = $1 and spot = 'large'", ad);
                if (counted != Want) await Task.Delay(100);
            }
            Assert.Equal(Want, counted);

            // its report: the video's totals and the spreadsheet's columns
            var view = await Json(await staff.GetAsync(At($"/api/admin/ads/campaigns/{campaign}")));
            Assert.Equal("1|1|0|1|2", $"{view["video"]!["plays"]}|{view["video"]!["q50"]}|{view["video"]!["q75"]}|{view["video"]!["done"]}|{view["video"]!["watched"]}");
            var creative = view["creatives"]!.AsArray().Single((c) => (long)c!["id"]! == ad)!;
            Assert.Equal($"{video}|1|1", $"{creative["video"]!["path"]}|{creative["plays"]}|{creative["done"]}");
            var sheet = await (await staff.GetAsync(At($"/api/admin-export/ad-campaign?id={campaign}"))).Content.ReadAsStringAsync();
            Assert.Contains("Video plays,Watched a quarter,Watched half,Watched three quarters,Watched to the end,Seconds watched", sheet, StringComparison.Ordinal);
            Assert.Contains("In-search banner 640 × 360", sheet, StringComparison.Ordinal);
        }
        finally
        {
            await api.Database.RunAsync("update ad_banners set active = false where 'large' = any(spots)");
        }
    }

    private static byte[] Be32(long n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];

    /// <summary>A PNG of the size given (its header is all the checks read).</summary>
    private static byte[] PngOf(long width, long height)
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
        Chunk("IDAT", [5, 6, 7]);
        Chunk("IEND", []);
        return [.. b];
    }
}
