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

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Native ads in search results (migration 120), the way the reference site's are: a sixth spot among the listings, its words built
/// in to the reference site's limits (a headline of 30, a line of 90, a button of 25, the name it shows of 25), its picture and logo
/// in the reference site's sizes (702 x 367 and 200 x 200), bought by the thousand views only. Staff book it and add it through the
/// same actions as a banner, refused in words; the site's list (/api/ads) carries its words and never the advertiser, the
/// link or the price; a click goes on tagged utm_medium=native, and views and clicks are counted at its picture's size.
/// </summary>
[Collection("api")]
public sealed class NativeAdApiTests(ApiFactory api)
{
    private static readonly string[] Checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
    private static readonly string[] AllChecks = ["plain", "true", "allowed", "rights", "link", "licensed", "native"];
    private static readonly string[] Native = ["native"];
    private static readonly string[] NativeAndSearch = ["native", "search"];
    private static readonly string[] Boats = ["boats"];
    private static readonly string[] Queensland = ["QLD"];
    private static readonly string[] None = [];
    private const string Browser = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private static byte[] Be32(long n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];

    /// <summary>A PNG of the size given (its header is all the checks read).</summary>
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
        Chunk("IDAT", [5, 6, 7]);
        Chunk("IEND", []);
        return [.. b];
    }

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Upload(HttpClient c, string size, byte[] file)
    {
        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(size), "size");
        form.Add(new ByteArrayContent(file), "file", "native.png");
        var r = await c.PostAsync(At("/api/admin/ad-image"), form);
        return (r.StatusCode, await Json(r));
    }

    [Fact]
    public async Task StaffBookANativeAdAmongTheListingsAndTheSiteShowsItsWordsLabelledAndCounted()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var tag = Guid.NewGuid().ToString("N")[..8];
        var staffId = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", staffId, $"native-{tag}@example.com");
        await api.Database.RunAsync("update profiles set role = 'admin', first_name = 'Nat', last_name = 'Ads' where id = $1", staffId);
        using var staff = host.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, $"native-{tag}@example.com", aal: "aal2"));
        try
        {
            var today = (await Row("select ((now() at time zone 'Australia/Brisbane')::date)::text"))!;
            var last = DateOnly.ParseExact(today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(9).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var advertiser = $"Bayside Boats {tag}";

            // bought by the thousand views, as the reference site sells its own
            var booking = new { name = "Boats native", advertiser, spot = "native", buy = "day", starts = today, ends = last, rate = "$30", categories = None, states = None };
            var res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), booking);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("A native ad is bought by the thousand views.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-campaign-save"), new { name = "Boats native", advertiser, spot = "native", buy = "views", starts = today, ends = last,
                views = "10,000", rate = "$30", categories = Boats, states = Queensland });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var campaign = (long)(await Json(res))["id"]!;

            // its picture and logo: the reference site's sizes, exactly or twice
            var (status, body) = await Upload(staff, "702x367", Png(702, 368));
            Assert.Equal(HttpStatusCode.BadRequest, status);
            Assert.Equal("That image is 702 × 368. This one needs exactly 702 × 367 (or 1404 × 734 for sharper screens).", (string?)body["error"]);
            (status, body) = await Upload(staff, "702x367", Png(1404, 734));
            Assert.Equal(HttpStatusCode.OK, status);
            var picture = (string)body["path"]!;
            (status, body) = await Upload(staff, "200x200", Png(200, 200));
            Assert.Equal(HttpStatusCode.OK, status);
            var logo = (string)body["path"]!;
            var images = new Dictionary<string, string> { ["702x367"] = picture, ["200x200"] = logo };

            // its words, refused in words before the database is asked
            var words = new { headline = "  Summer sale on\ntrailer boats ", body = "Ready to tow away from our Brisbane yard.", cta = "Get a quote", name = "Bayside Boats" };
            object Ad(object native, string[]? spots = null, string[]? checks = null, string kind = "paid", long? camp = null) => new
            {
                kind, name = "Boats native", advertiser, link = "https://bayside.example/boats", alt = "", spots = spots ?? Native, images, checks = checks ?? AllChecks,
                campaignId = kind == "paid" ? camp ?? campaign : (long?)null, native,
            };
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(words with { headline = new string('x', 31) }));
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal("Write the native ad's headline, up to 30 characters.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(words with { cta = new string('x', 26) }));
            Assert.Equal("Write the words on the native ad's button, up to 25 characters (like \"Get a quote\").", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(words, NativeAndSearch, kind: "ours"));
            Assert.Equal("A native ad goes among the listings on its own: make a banner of its own for the other spots.", (string?)(await Json(res))["error"]);
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(words, checks: Checks));
            Assert.Equal("Make every check before it runs (or save it switched off).", (string?)(await Json(res))["error"]);

            // a complete one, in its campaign
            res = await staff.PostAsJsonAsync(At("/api/admin/ad-save"), Ad(words));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var ad = (long)(await Json(res))["id"]!;
            Assert.Equal("native|Summer sale on trailer boats: Ready to tow away from our Brisbane yard.|Summer sale on trailer boats|Get a quote", await Row("""
                select concat_ws('|', array_to_string(spots, ','), alt, native->>'headline', native->>'cta') from ad_banners where id = $1
                """, ad));
            Assert.Equal($"ad-save|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 and action = 'ad-save' order by id desc limit 1", staffId));

            // what the site gets: its words, how it was bought and its aim; never the advertiser, the link or the price
            using var visitor = host.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            visitor.DefaultRequestHeaders.UserAgent.ParseAdd(Browser);
            var ads = await Json(await visitor.GetAsync(At("/api/ads")));
            var shown = ads["banners"]!.AsArray().Single((b) => (long)b!["id"]! == ad)!;
            Assert.Equal("Summer sale on trailer boats|Ready to tow away from our Brisbane yard.|Get a quote|Bayside Boats|views|boats",
                $"{shown["native"]!["headline"]}|{shown["native"]!["body"]}|{shown["native"]!["cta"]}|{shown["native"]!["name"]}|{shown["buy"]}|{shown["aim"]!["cats"]![0]}");
            Assert.Equal(picture, (string?)shown["images"]!["702x367"]);
            Assert.DoesNotContain("bayside.example", ads.ToJsonString(), StringComparison.Ordinal);
            Assert.DoesNotContain(advertiser, ads.ToJsonString(), StringComparison.Ordinal);

            // a click goes on, tagged as native; views and clicks counted at its picture's size and the page's category and state
            var go = await visitor.GetAsync(At($"/go/ad/{ad}?s=native&z=702x367&c=boats&st=QLD"));
            Assert.Equal(HttpStatusCode.Redirect, go.StatusCode);
            Assert.Equal("https://bayside.example/boats?utm_source=tyrebiter&utm_medium=native&utm_campaign=native", go.Headers.Location?.OriginalString);
            using (var req = new HttpRequestMessage(HttpMethod.Post, At("/api/ads/seen")) { Content = new StringContent($$"""{"id":{{ad}},"s":"native","z":"702x367","c":"boats","st":"QLD"}""", Encoding.UTF8, "text/plain") })
            {
                req.Headers.TryAddWithoutValidation("Origin", "https://tyrebiter.com.au");
                req.Headers.TryAddWithoutValidation("Fastly-Client-IP", "198.51.250.17");
                Assert.Equal(HttpStatusCode.NoContent, (await visitor.SendAsync(req)).StatusCode);
            }
            string? counted = null;
            for (var i = 0; i < 50 && counted != "702x367|boats|QLD|1|1"; i++)
            {
                counted = await Row("select concat_ws('|', size, cat, state, views, clicks) from ad_stats where banner_id = $1 and spot = 'native'", ad);
                if (counted != "702x367|boats|QLD|1|1") await Task.Delay(100);
            }
            Assert.Equal("702x367|boats|QLD|1|1", counted);

            // its report names its size as a native ad
            var sheet = await staff.GetAsync(At($"/api/admin-export/ad-campaign?id={campaign}"));
            Assert.Contains("Native ad 702 × 367", await sheet.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
        finally
        {
            await api.Database.RunAsync("update ad_banners set active = false where native is not null");
        }
    }
}
