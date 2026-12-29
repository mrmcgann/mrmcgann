using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Reviews &amp; advice and the New Car Showroom (migration 168): our own team writes a piece, says who paid for it and puts it
/// up; the guides we start with come as drafts; a publisher's feed is read only with its permission written down, and
/// everything of theirs goes when it ends; the showroom is made of what businesses list as new or a demonstrator, beside a
/// data company's versions once there's one, or is a partner's own; and what a listing says about itself is checked.
/// </summary>
[Collection("api")]
public sealed class ReadingApiTests(ApiFactory api)
{
    private static int mobiles;

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode, string?)> Refused(Task<HttpResponseMessage> asked) { using var r = await asked; return (r.StatusCode, (string?)(await Json(r))["error"]); }

    private static async Task<JsonObject> Do(HttpClient c, string action, object body)
    {
        using var r = await c.PostAsJsonAsync(At($"/api/admin/{action}"), body);
        var said = await Json(r);
        Assert.True(r.IsSuccessStatusCode, $"{action}: {said.ToJsonString()}");
        return said;
    }

    private static Task<HttpResponseMessage> Try(HttpClient c, string action, object body) => c.PostAsJsonAsync(At($"/api/admin/{action}"), body);

    private static async Task<JsonObject> Get(HttpClient c, string path) { using var r = await c.GetAsync(At(path)); Assert.True(r.IsSuccessStatusCode, $"{path}: {(int)r.StatusCode}"); return await Json(r); }

    private async Task<(Guid Id, string Email)> MemberAsync(string who, string? company = null, params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"read.{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Rhea', last_name = 'Reader', mobile = $2, mobile_verified = true, authenticated_at = now(), state = 'QLD', id_status = 'verified',
              company_name = $3, abn = case when $3::text is not null then '51824753556' end, role = case when $4 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0481{Interlocked.Increment(ref mobiles) + 680000:D6}", company, roles.Length > 0);
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, (Guid Id, string Email) who, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(who.Id, who.Email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static byte[] Picture(int w, int h, SKEncodedImageFormat format = SKEncodedImageFormat.Png)
    {
        using var surface = SKSurface.Create(new SKImageInfo(w, h));
        surface.Canvas.Clear(SKColors.SteelBlue);
        using var data = surface.Snapshot().Encode(format, 80);
        return data.ToArray();
    }

    /// <summary>Red, green, blue and yellow, a quarter each (as it's read: the top left first), and which way up the file says it is.</summary>
    private static byte[] Quarters(int w, int h, byte? turned = null)
    {
        using var surface = SKSurface.Create(new SKImageInfo(w, h));
        using var paint = new SKPaint();
        foreach (var (colour, x, y) in new[] { (SKColors.Red, 0, 0), (SKColors.Lime, 1, 0), (SKColors.Blue, 0, 1), (SKColors.Yellow, 1, 1) })
        {
            paint.Color = colour;
            surface.Canvas.DrawRect(x * w / 2f, y * h / 2f, w / 2f, h / 2f, paint);
        }
        using var data = surface.Snapshot().Encode(SKEncodedImageFormat.Jpeg, 90);
        var jpeg = data.ToArray();
        if (turned is not { } way) return jpeg;
        // what a camera writes straight after the start: one Exif tag, its orientation
        byte[] exif = [0xFF, 0xE1, 0, 34, .. "Exif\0\0MM\0*"u8, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0];
        return [.. jpeg[..2], .. exif, .. jpeg[2..]];
    }

    /// <summary>A plain grey one, which is light to make however big it is.</summary>
    private static byte[] Grey(int w, int h, SKEncodedImageFormat format)
    {
        using var bitmap = new SKBitmap(new SKImageInfo(w, h, SKColorType.Gray8, SKAlphaType.Opaque));
        bitmap.Erase(SKColors.Gray);
        using var data = bitmap.Encode(format, 80);
        return data.ToArray();
    }

    /// <summary>A big photo is opened no bigger than it's needed, and comes out the right way up, the right size and in the right colours.</summary>
    [Fact]
    public async Task ABigPictureIsKeptSmallTheRightWayUpAndNeverOpenedWhole()
    {
        var media = new FakeMedia();
        var pictures = new ArticlePictures(media, Microsoft.Extensions.Logging.Abstractions.NullLogger<ArticlePictures>.Instance);
        async Task<(int W, int H, string Corners)> Kept(byte[] raw)
        {
            var kept = await pictures.KeepAsync(raw);
            Assert.NotNull(kept);
            using var b = SKBitmap.Decode(media.Stored[$"{ArticlePictures.Folder}/{(string)kept["path"]!}"].Bytes);
            Assert.Equal(((int)kept["w"]!, (int)kept["h"]!), (b.Width, b.Height));
            string At(double x, double y)
            {
                var c = b.GetPixel((int)(b.Width * x), (int)(b.Height * y));
                return c.Red > 180 ? c.Green > 180 ? "yellow" : "red" : c.Green > 180 ? "green" : c.Blue > 180 ? "blue" : "?";
            }
            return (b.Width, b.Height, string.Join(' ', At(0.02, 0.02), At(0.98, 0.02), At(0.02, 0.98), At(0.98, 0.98)));
        }
        Assert.Equal((1920, 1280, "red green blue yellow"), await Kept(Quarters(4500, 3000)));
        Assert.Equal((1920, 1277, "red green blue yellow"), await Kept(Quarters(2111, 1404)));
        Assert.Equal((800, 600, "red green blue yellow"), await Kept(Quarters(800, 600)));
        // held upright, a quarter turn either way, and upside down
        Assert.Equal((1920, 2880, "blue red yellow green"), await Kept(Quarters(4500, 3000, 6)));
        Assert.Equal((1920, 2880, "green yellow red blue"), await Kept(Quarters(4500, 3000, 8)));
        Assert.Equal((1920, 1280, "yellow blue green red"), await Kept(Quarters(4500, 3000, 3)));
        // a JPEG of 32 megapixels is opened at a quarter of that; a PNG can only be opened whole, so one that size isn't
        Assert.Equal((1920, 960), await pictures.KeepAsync(Grey(8000, 4000, SKEncodedImageFormat.Jpeg)) is { } big ? ((int)big["w"]!, (int)big["h"]!) : (0, 0));
        Assert.Null(await pictures.KeepAsync(Grey(8000, 4000, SKEncodedImageFormat.Png)));
        Assert.Null(await pictures.KeepAsync(Grey(299, 400, SKEncodedImageFormat.Png)));
        Assert.Null(await pictures.KeepAsync(Encoding.UTF8.GetBytes("<svg xmlns='http://www.w3.org/2000/svg'/>")));
    }

    private static async Task<(HttpStatusCode Status, JsonObject Said)> Upload(HttpClient c, byte[] bytes)
    {
        using var form = new MultipartFormDataContent { { new ByteArrayContent(bytes), "file", "front.png" } };
        using var r = await c.PostAsync(At("/api/admin/article-picture"), form);
        return (r.StatusCode, await Json(r));
    }

    [Fact]
    public async Task OurTeamWritesOneSaysWhoPaidAndPutsItUp()
    {
        var media = new FakeMedia();
        await using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var writer = Client(host, await MemberAsync("writer", null, "marketing"), staff: true);
        var other = Client(host, await MemberAsync("finance", null, "finance"), staff: true);
        var anyone = host.CreateClient();
        Assert.Equal(HttpStatusCode.Forbidden, (await other.GetAsync(At("/api/admin/articles"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Refused(Try(other, "article-save", new { article = new { } }))).Item1);
        Assert.Equal(HttpStatusCode.Forbidden, (await Upload(other, Picture(1200, 800))).Status);

        // what's typed, as it will look, with what's wrong with it in words
        var preview = (await Do(writer, "article-preview", new { source = "## Hello\n\nIt's [here](http://example.com)." }))["preview"]!;
        Assert.Equal("h2 p", string.Join(' ', preview["body"]!.AsArray().Select((x) => (string)x!["t"]!)));
        Assert.Contains("A link goes to", (string)preview["problems"]![0]!, StringComparison.Ordinal);

        // a picture's kept here, drawn afresh and no wider than it needs to be; a logo or something that isn't one is refused
        var (ok, front) = await Upload(writer, Picture(2400, 1600));
        Assert.Equal(HttpStatusCode.OK, ok);
        var name = (string)front["path"]!;
        Assert.Equal((1920, 1280, "image/jpeg"), ((int)front["w"]!, (int)front["h"]!, media.Stored[$"articles/{name}"].Type));
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("articlePictureNot")), (await Upload(writer, Picture(40, 40)) is var small ? (small.Status, (string?)small.Said["error"]) : default));
        Assert.Equal(AdminActions.Word("articlePictureNot"), (string?)(await Upload(writer, Encoding.UTF8.GetBytes("<svg onload=x()></svg>"))).Said["error"]);
        var inside = (string)(await Upload(writer, Picture(900, 600)))
            .Said["path"]!;

        var make = "Bilby" + Guid.NewGuid().ToString("N")[..6];
        JsonObject Piece(long? id = null, bool driven = false, string? money = "none", string title = "Bilby Outback review: a week in the mud", string? source = null, string? path = null) => new()
        {
            ["id"] = id, ["section"] = "reviews", ["title"] = title, ["standfirst"] = "Seven seats, three rows and one very long road.", ["author"] = "Jo Marsh", ["author_role"] = "Road tester",
            ["source"] = source ?? $"It's **good**.\n\n![Mud on the back](articles/{inside} \"Jo Marsh\")", ["money"] = money, ["driven"] = driven, ["make"] = make, ["model"] = "Outback", ["year"] = "2027",
            ["picture"] = new JsonObject { ["path"] = path ?? name, ["w"] = 1920, ["h"] = 1280, ["alt"] = "The front corner", ["credit"] = "Jo Marsh" },
            // what's sent as already read is never believed
            ["body"] = new JsonArray { new JsonObject { ["t"] = "p", ["runs"] = new JsonArray { new JsonObject { ["text"] = "x", ["href"] = "javascript:x()" } } } }, ["words"] = 9999,
        };
        var saved = (await Do(writer, "article-save", new { article = Piece(money: null) }))["article"]!.AsObject();
        var (id, slug) = ((long)saved["id"]!, (string)saved["slug"]!);
        Assert.Equal(("draft", "p img", 7), ((string)saved["status"]!, string.Join(' ', saved["body"]!.AsArray().Select((x) => (string)x!["t"]!)), (int)saved["words"]! + 5));
        Assert.DoesNotContain("javascript", saved.ToJsonString(), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At($"/api/articles/{slug}"))).StatusCode);

        // before anyone reads it: whether anyone paid for it, and that whoever reviewed it drove it
        Assert.Equal((HttpStatusCode.BadRequest, "Say whether anyone paid for it or lent us anything for it."), await Refused(Try(writer, "article-do", new { id, @do = "publish" })));
        await Do(writer, "article-save", new { article = Piece(id) });
        Assert.Equal("A review is by someone who's driven it. Say they have, or put it somewhere else.", (await Refused(Try(writer, "article-do", new { id, @do = "publish" }))).Item2);
        await Do(writer, "article-save", new { article = Piece(id, driven: true) });
        var up = await Do(writer, "article-do", new { id, @do = "publish" });
        Assert.Equal((AdminActions.Word("articlePublished"), "live"), ((string)up["note"]!, (string)up["article"]!["status"]!));
        Assert.Equal("It's up already.", (await Refused(Try(writer, "article-do", new { id, @do = "publish" }))).Item2);

        var one = await Get(anyone, $"/api/articles/{slug}");
        Assert.Equal(("Bilby Outback review: a week in the mud", "Jo Marsh", "Road tester", "outback"), ((string)one["title"]!, (string)one["author"]!, (string)one["author_role"]!, (string)one["model_slug"]!));
        Assert.EndsWith($"/articles/{name}", (string)one["picture"]!["url"]!, StringComparison.Ordinal);
        Assert.EndsWith($"/articles/{inside}", (string)one["body"]![1]!["url"]!, StringComparison.Ordinal);
        foreach (var never in new[] { "source", "money", "driven", "edited_by", "down_why", "paid_by", "publisher" }) Assert.False(one.ContainsKey(never), never);
        var front2 = await Get(anyone, "/api/articles");
        Assert.Contains(front2["sections"]!.AsArray(), (s) => (string)s!["section"]! == "reviews" && s["items"]!.AsArray().Any((a) => (string)a!["slug"]! == slug));
        var found = await Get(anyone, $"/api/articles/list?section=reviews&make={make.ToLowerInvariant()}&model=outback");
        Assert.Equal((1, 1), ((int)found["total"]!, (int)found["pages"]!));
        Assert.Contains(found["makes"]!.AsArray(), (m) => (string)m!["make"]! == make && (string)m["models"]![0]!["model"]! == "Outback");
        Assert.Equal(1, (int)(await Get(anyone, $"/api/articles/list?q={make}%20outback%20mud"))["total"]!);
        Assert.Equal(0, (int)(await Get(anyone, $"/api/articles/list?q={make}%20caravan"))["total"]!);
        Assert.Equal(1, (int)(await Get(anyone, $"/api/articles/list?q={make}%20%25"))["total"]!);
        foreach (var not in new[] { "/api/articles/list?section=gossip", "/api/articles/list?section=reviews&topic=ready", "/api/articles/list?page=0", "/api/articles/list?page=99", "/api/articles/list?make=%27", "/api/articles/No%20Such" })
            Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At(not))).StatusCode);
        Assert.True((bool)(await Get(anyone, "/api/app/config"))["reading"]!);

        // changed once it's up: it says when, and a picture nobody has any more goes
        Assert.Null(up["article"]!["changed_at"]);
        await Do(writer, "article-save", new { article = Piece(id, driven: true, title: "A title that won't do as an address", source: "It's **very** good.") });
        Assert.Contains($"articles/{inside}", media.Removed);
        Assert.DoesNotContain($"articles/{name}", media.Removed);
        one = await Get(anyone, $"/api/articles/{slug}");
        Assert.Equal(("A title that won't do as an address", true), ((string)one["title"]!, one.ContainsKey("changed_at")));
        // and can't be left without what it needed to go up
        Assert.Equal("Say whether anyone paid for it or lent us anything for it.", (await Refused(Try(writer, "article-save", new { article = Piece(id, driven: true, money: null) }))).Item2);
        Assert.Equal("Say who paid for it, or lent us what it's about, in up to 80 characters.", (await Refused(Try(writer, "article-save", new { article = Piece(id, driven: true, money: "paid") }))).Item2);
        var paid = Piece(id, driven: true, money: "paid", source: "It's **very** good.");
        paid["money_by"] = "Bilby Motors";
        await Do(writer, "article-save", new { article = paid });
        Assert.Equal("Bilby Motors", (string)(await Get(anyone, $"/api/articles/{slug}"))["paid_by"]!);

        // taken down, with why, for our own team to see
        Assert.Equal(HttpStatusCode.BadRequest, (await Refused(Try(writer, "article-do", new { id, @do = "down", why = "no" }))).Item1);
        Assert.Equal("Only a draft nobody has read can be deleted. Take this one down instead.", (await Refused(Try(writer, "article-do", new { id, @do = "delete" }))).Item2);
        await Do(writer, "article-do", new { id, @do = "down", why = "The price in it changed" });
        Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At($"/api/articles/{slug}"))).StatusCode);
        var listed = (await Get(writer, $"/api/admin/articles?status=down&q={make}"))["items"]!.AsArray();
        Assert.Equal("The price in it changed", (string)Assert.Single(listed)!["down_why"]!);
        var logged = (long)(await api.Database.RunAsync("select count(*) from admin_audit where action = 'article-do' and target like $1", $"%{id}%"))!;
        Assert.True(logged >= 3);
    }

    [Fact]
    public async Task TheGuidesWeStartWithComeAsDraftsAndAreCheckedEachYear()
    {
        await using var host = api.WithWebHostBuilder((_) => { });
        var writer = Client(host, await MemberAsync("guides", null, "marketing"), staff: true);
        var anyone = host.CreateClient();
        var all = AdminEndpoints.Starters.Count;
        Assert.Equal(all, (int)(await Get(writer, "/api/admin/articles"))["starters"]!);
        var added = await Do(writer, "article-starters", new { });
        Assert.Equal((all, AdminActions.StartersNote(all)), ((int)added["added"]!, (string)added["note"]!));
        Assert.Equal(AdminActions.Word("startersNone"), (string)(await Do(writer, "article-starters", new { }))["note"]!);
        // and the button to add them goes once they're here
        Assert.Equal(0, (int)(await Get(writer, "/api/admin/articles"))["starters"]!);
        const string slug = "paying-safely";
        Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At($"/api/articles/{slug}"))).StatusCode);
        var drafts = (await Get(writer, "/api/admin/articles?status=draft&section=buying&q=paying"))["items"]!.AsArray();
        var id = (long)drafts.Single((d) => (string)d!["slug"]! == slug)!["id"]!;
        await Do(writer, "article-do", new { id, @do = "publish" });
        var one = await Get(anyone, $"/api/articles/{slug}");
        Assert.Equal(("buying", "deal", "The Tyrebiter team"), ((string)one["section"]!, (string)one["topic"]!, (string)one["author"]!));
        Assert.Contains((await Get(anyone, "/api/articles/list?section=buying"))["topics"]!.AsArray(), (t) => (string)t!["topic"]! == "deal");

        // a year on it's due again, until somebody has checked it
        await api.Database.RunAsync("update articles set checked_on = current_date - 400 where id = $1", id);
        Assert.Contains((await Get(writer, "/api/admin/articles?status=due"))["items"]!.AsArray(), (d) => (long)d!["id"]! == id);
        Assert.Equal(AdminActions.Word("articleChecked"), (string)(await Do(writer, "article-do", new { id, @do = "checked" }))["note"]!);
        Assert.DoesNotContain((await Get(writer, "/api/admin/articles?status=due"))["items"]!.AsArray(), (d) => (long)d!["id"]! == id);

        // search engines hear about ours
        host.Services.GetRequiredService<Data.PublicCache>().Forget("sitemap");
        var map = await Get(anyone, "/api/sitemap");
        Assert.Contains(map["reading"]!["articles"]!.AsArray(), (a) => (string)a!["slug"]! == slug);
        Assert.Contains("buying", map["reading"]!["sections"]!.AsArray().Select((s) => (string)s!));
        // a draft nobody's read can go
        var draft = (await Get(writer, "/api/admin/articles?status=draft&q=getting%20it%20home"))["items"]![0]!;
        Assert.Equal((long)draft["id"]!, (long)(await Do(writer, "article-do", new { id = (long)draft["id"]!, @do = "delete" }))["deleted"]!);
        await api.Database.RunAsync("delete from articles where feed_id is null and author = 'The Tyrebiter team'");
    }

    private static byte[] Feed(params (string Guid, string Title, string Filed, string Body, string At, string? Changed)[] items) => Encoding.UTF8.GetBytes($"""
        <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Sample</title>
        {string.Concat(items.Select((x) => $"<item><title>{x.Title}</title><link>https://www.sample-motoring.example.com/{x.Guid}</link><guid>{x.Guid}</guid><dc:creator>Al Reeve</dc:creator><pubDate>{x.At}</pubDate>{(x.Changed is null ? "" : $"<atom:updated>{x.Changed}</atom:updated>")}<category>{x.Filed}</category><description>What it's about.</description><content:encoded><![CDATA[{x.Body}]]></content:encoded></item>"))}
        </channel></rss>
        """);

    [Fact]
    public async Task APublishersFeedIsReadWithItsPermissionAndEverythingGoesWhenThatEnds()
    {
        var (web, media) = (new FakeWeb(), new FakeMedia());
        await using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => { s.AddSingleton<IWebFetch>(web); s.AddSingleton<IMediaStore>(media); }));
        var writer = Client(host, await MemberAsync("feeds", null, "marketing"), staff: true);
        var anyone = host.CreateClient();
        var tag = Guid.NewGuid().ToString("N")[..8];
        var address = $"https://www.sample-motoring.example.com/{tag}/feed";
        string Whole(string picture) => $"<p><img src=\"https://img.example.com/{picture}.jpg\" alt=\"The front\"></p><p>{string.Join(' ', Enumerable.Repeat("It drives well and it's quiet on the road.", 15))}</p><script>steal()</script>";
        object Publisher(string agreement, bool running = true) => new { feed = new { name = "Sample Motoring", site = "https://www.sample-motoring.example.com", address, section = "auto", auto = true, running, agreement } };

        Assert.Equal("Say who gave us their permission in writing, when, and what for, in 10 to 500 characters.", (await Refused(Try(writer, "article-feed-save", Publisher("")))).Item2);
        var feed = (long)(await Do(writer, "article-feed-save", Publisher("Kim Lee, by email on 12 December 2026: every review and news piece, with its pictures.")))["feed"]!["id"]!;
        Assert.Equal("That feed is here already.", (await Refused(Try(writer, "article-feed-save", Publisher("Kim Lee again, by email.")))).Item2);

        // whole pieces go up as they come, with their pictures kept here; one somebody paid for waits; the start of one shows nothing
        web.Files["https://img.example.com/a.jpg"] = new(Picture(1600, 900, SKEncodedImageFormat.Jpeg), "image/jpeg", null);
        web.Files["https://img.example.com/b.jpg"] = new(Picture(1600, 900, SKEncodedImageFormat.Jpeg), "image/jpeg", null);
        web.Files[address] = new(Feed(($"{tag}-1", "2024 Toyota HiLux review: still the one?", "Reviews", Whole("a"), "Tue, 29 Dec 2026 01:00:00 GMT", null),
            ($"{tag}-2", "Sponsored: why these tyres", "Partner content", Whole("b"), "Tue, 29 Dec 2026 02:00:00 GMT", null), ($"{tag}-3", "Only the start of one", "News", "<p>Read more on our site.</p>", "Tue, 29 Dec 2026 03:00:00 GMT", null)), "application/rss+xml", null);
        var read = await Do(writer, "article-feed-read", new { id = feed });
        Assert.Equal((2, null, AdminActions.FeedReadNote(2)), ((int)read["read"]!, (string?)read["problem"], (string)read["note"]!));
        var mine = (await Get(writer, "/api/admin/articles?q=2024%20toyota%20hilux%20review"))["items"]!.AsArray().First((a) => (long?)a!["feed"] == feed)!;
        var slug = (string)mine["slug"]!;
        var one = await Get(anyone, $"/api/articles/{slug}");
        Assert.Equal(("reviews", "Sample Motoring", "Al Reeve", "toyota", "hilux", $"https://www.sample-motoring.example.com/{tag}-1"),
            ((string)one["section"]!, (string)one["publisher"]!, (string)one["author"]!, (string)one["make_slug"]!, (string)one["model_slug"]!, (string)one["original"]!));
        Assert.Equal("The front", (string)one["picture"]!["alt"]!);
        Assert.DoesNotContain("img.example.com", one.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain("steal", one.ToJsonString(), StringComparison.Ordinal);
        Assert.Equal(2, media.Stored.Keys.Count((k) => k.StartsWith("articles/", StringComparison.Ordinal)));
        Assert.Contains((await Get(anyone, "/api/articles/list?make=toyota&model=hilux"))["items"]!.AsArray(), (a) => (string)a!["slug"]! == slug);

        // the one that says it was paid for: only once one of us has said who by
        var paid = (await Get(writer, "/api/admin/articles?status=draft&q=why%20these%20tyres"))["items"]!.AsArray().First((a) => (long?)a!["feed"] == feed)!;
        var paidId = (long)paid["id"]!;
        Assert.True((bool)paid["flagged"]!);
        Assert.Equal("Say whether anyone paid for it or lent us anything for it.", (await Refused(Try(writer, "article-do", new { id = paidId, @do = "publish" }))).Item2);
        await Do(writer, "article-save", new { article = new { id = paidId, section = "news", title = "Our own words", money = "paid", money_by = "Grip Tyres" } });
        await Do(writer, "article-do", new { id = paidId, @do = "publish" });
        var ad = await Get(anyone, $"/api/articles/{(string)paid["slug"]!}");
        // whose words they are never changes: only where it goes and who paid
        Assert.Equal(("Sponsored: why these tyres", "Grip Tyres"), ((string)ad["title"]!, (string)ad["paid_by"]!));

        // read again with nothing changed, nothing's done twice; changed by them, it's changed here and its old picture goes
        Assert.Equal(AdminActions.Word("feedReadNone"), (string)(await Do(writer, "article-feed-read", new { id = feed }))["note"]!);
        web.Files["https://img.example.com/c.jpg"] = new(Picture(1600, 900, SKEncodedImageFormat.Jpeg), "image/jpeg", null);
        var had = (string)one["picture"]!["url"]!;
        web.Files[address] = new(Feed(($"{tag}-1", "2024 Toyota HiLux review: still the one", "Reviews", Whole("c"), "Tue, 29 Dec 2026 01:00:00 GMT", "2026-12-29T09:00:00Z")), "application/rss+xml", null);
        var again = await Do(writer, "article-feed-read", new { id = feed });
        Assert.Equal((1, null), ((int)again["read"]!, (string?)again["problem"]));
        one = await Get(anyone, $"/api/articles/{slug}");
        Assert.Equal(("2024 Toyota HiLux review: still the one", true), ((string)one["title"]!, one.ContainsKey("changed_at")));
        Assert.NotEqual(had, (string)one["picture"]!["url"]!);
        Assert.Contains(media.Removed, (r) => had.EndsWith(r, StringComparison.Ordinal));

        // a feed that stops answering says so, and nothing comes down for it
        web.Files[address] = WebFile.Failed("status");
        Assert.Contains("didn't give us the feed", (string)(await Do(writer, "article-feed-read", new { id = feed }))["problem"]!, StringComparison.Ordinal);
        web.Files[address] = new(Encoding.UTF8.GetBytes("<html>Sorry</html>"), "text/html", null);
        Assert.Contains("isn't a feed", (string)(await Do(writer, "article-feed-read", new { id = feed }))["problem"]!, StringComparison.Ordinal);
        web.Files[address] = new(Feed(($"{tag}-9", "Only the start", "News", "<p>Read more.</p>", "Tue, 29 Dec 2026 03:00:00 GMT", null)), "application/rss+xml", null);
        Assert.Contains("only the start of each piece", (string)(await Do(writer, "article-feed-read", new { id = feed }))["problem"]!, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.OK, (await anyone.GetAsync(At($"/api/articles/{slug}"))).StatusCode);
        host.Services.GetRequiredService<Data.PublicCache>().Forget("sitemap");
        Assert.DoesNotContain((await Get(anyone, "/api/sitemap"))["reading"]!["articles"]!.AsArray(), (a) => (string)a!["slug"]! == slug);

        // their permission ends: every piece and every picture of theirs goes
        Assert.Equal(HttpStatusCode.BadRequest, (await Refused(Try(writer, "article-feed-end", new { id = feed, why = "" }))).Item1);
        var ended = await Do(writer, "article-feed-end", new { id = feed, why = "The agreement ran out" });
        Assert.Equal((2, AdminActions.FeedEndedNote(2)), ((int)ended["down"]!, (string)ended["note"]!));
        Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At($"/api/articles/{slug}"))).StatusCode);
        Assert.DoesNotContain(media.Stored.Keys, (k) => k.StartsWith("articles/", StringComparison.Ordinal));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from articles where feed_id = $1", feed));
        Assert.Equal("Turn it on first.", (await Refused(Try(writer, "article-feed-read", new { id = feed }))).Item2);
        var off = (await Get(writer, "/api/admin/articles"))["feeds"]!.AsArray().Single((f) => (long)f!["id"]! == feed)!;
        Assert.Equal((false, "The agreement ran out"), ((bool)off["running"]!, (string)off["ended_why"]!));
        // read again only once there's a new permission, written down
        object Again(string agreement) => new { feed = new { id = feed, name = "Sample Motoring", site = "https://www.sample-motoring.example.com", address, section = "auto", auto = true, running = true, agreement } };
        Assert.Equal("Their permission ended, so say who gave us a new one in writing, when, and what for.", (await Refused(Try(writer, "article-feed-save", Again((string)off["agreement"]!)))).Item2);
        Assert.True((bool)(await Do(writer, "article-feed-save", Again("Kim Lee, by email on 5 January 2027: every review, with its pictures.")))["feed"]!["running"]!);
        await Do(writer, "article-feed-end", new { id = feed, why = "Only a test" });
    }

    /// <summary>A live asking price in the marketplace, put in as it is once live.</summary>
    private async Task<long> LiveAsync(Guid seller, string make, string model, string? condition, int price, string category = "cars", string kind = "suv", string way = "asking") => (long)(await api.Database.RunAsync("""
        insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, method, price_type, start_price, asking_price, starts_at, ends_at, published_at, seller_id, condition, odometer, pickup, shipping, registration, fees)
        values ('live', $2 || ' ' || $3, $8, $6, $2, $3, 2026, 'QLD', 'Yatala', '4207', 'classified', $7, $5, case when $7 <> 'poa' then $5::int end, now(), now() + interval '30 days', now(), $1, $4, 12, 'allowed', '[]', 'unregistered', '{"pay_mode": "direct"}') returning id
        """, seller, make, model, condition, price, kind, way, category))!;

    [Fact]
    public async Task TheShowroomIsWhatBusinessesListAsNewOrADemonstrator()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var make = "Wombat" + tag;
        var ms = make.ToLowerInvariant();
        var dealer = await MemberAsync("dealer", "Wombat Yatala Pty Ltd");
        var seller = await MemberAsync("private");
        await using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<INewCarData>(new TestNewCarData())));
        var anyone = host.CreateClient();
        var sales = Client(host, await MemberAsync("sales", null, "sales"), staff: true);
        void Forget() => host.Services.GetRequiredService<ReadingState>().Forget();
        try
        {
            var isNew = await LiveAsync(dealer.Id, make, "One", "new", 52990);
            var demo = await LiveAsync(dealer.Id, make, "One", "demo", 47990);
            await LiveAsync(dealer.Id, make, "Two", "new", 89000, category: "trucks", kind: "tipper");
            var used = await LiveAsync(seller.Id, make, "One", null, 21000);
            await LiveAsync(seller.Id, make, "One", "used", 19000);
            Forget();

            var home = await Get(anyone, "/api/new-cars");
            var here = home["makes"]!.AsArray().Single((m) => (string)m!["slug"]! == ms)!;
            // cars only: a new truck is in search
            Assert.Equal((make, 1, 1, 1), ((string)here["make"]!, (int)here["models"]!, (int)here["new"]!, (int)here["demo"]!));
            Assert.Contains(home["latest"]!.AsArray(), (l) => (long)l!["id"]! == demo);
            var page = await Get(anyone, $"/api/new-cars/{ms}");
            var model = Assert.Single(page["models"]!.AsArray())!;
            Assert.Equal((2, 47990, "suv"), ((int)page["used"]!, (int)model["here_from"]!, (string)model["kind"]!));
            Assert.False(model.AsObject().ContainsKey("from"));
            var one = await Get(anyone, $"/api/new-cars/{ms}/one");
            Assert.Equal([demo, isNew], one["items"]!.AsArray().Select((l) => (long)l!["id"]!));
            Assert.Equal((2, 0), ((int)one["used"]!, (int)one["dealers"]!["total"]!));
            Assert.Equal("demo", (string)one["items"]![0]!["condition"]!);
            Assert.False(one.ContainsKey("versions"));
            foreach (var not in new[] { $"/api/new-cars/{ms}/two", $"/api/new-cars/{ms}/three", "/api/new-cars/nobody-makes-this", "/api/new-cars/%27", $"/api/new-cars/{ms}/%20" })
                Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At(not))).StatusCode);

            // a search says it the same way: one that doesn't say counts as used
            async Task<long[]> Found(string cond) => [.. (await Get(anyone, $"/api/lots/search?make={make}&cat=cars&cond={cond}"))["lots"]!.AsArray().Select((l) => (long)l!["id"]!)];
            Assert.Equal([isNew], await Found("new"));
            Assert.Equal([demo], await Found("demo"));
            Assert.Equal(2, (await Found("used")).Length);
            Assert.Contains(used, await Found("used"));

            // who's authorised to sell it, and what there is to read about it
            var store = (long)(await api.Database.RunAsync("insert into stores (owner_id, slug, name, suburb, state, status, approval, paid_until) values ($1, $2, 'Wombat Yatala', 'Yatala', 'QLD', 'active', 'approved', now() + interval '20 days') returning id", dealer.Id, $"wombat-{tag}"))!;
            await api.Database.RunAsync("insert into store_makes (store_id, category, make, status, checked_at, note) values ($1, 'cars', $2, 'approved', now(), 'On the maker''s own list')", store, make);
            await api.Database.RunAsync("insert into articles (slug, section, title, standfirst, status, published_at, make, model, author, money, driven, body) values ($1, 'reviews', 'The One, driven', 'A week with it on dirt and tar.', 'live', now(), $2, 'One', 'Jo', 'none', true, '[{\"t\":\"p\",\"runs\":[{\"text\":\"Good.\"}]}]')", $"one-{tag}", make);
            Forget();
            one = await Get(anyone, $"/api/new-cars/{ms}/one");
            Assert.Equal(("Wombat Yatala", 1), ((string)one["dealers"]!["items"]![0]!["name"]!, (int)one["dealers"]!["total"]!));
            Assert.Equal($"one-{tag}", (string)one["articles"]![0]!["slug"]!);

            // a data company's versions beside them, read again each day, their prices gone once they're a week old
            var cars = host.Services.GetRequiredService<NewCars>();
            Assert.Equal(2, await cars.RunAsync(DateTimeOffset.UtcNow));
            Assert.Equal(0, await cars.RunAsync(DateTimeOffset.UtcNow));
            Forget();
            var outback = await Get(anyone, "/api/new-cars/bilby/outback");
            Assert.Equal((2027, "QLD", "Sample Car Data", 3, 0), ((int)outback["versions"]!["year"]!, (string)outback["versions"]!["state"]!, (string)outback["versions"]!["source"]!, outback["versions"]!["rows"]!.AsArray().Count, outback["items"]!.AsArray().Count));
            Assert.Equal(("Outback GX", 42990, 140), ((string)outback["versions"]!["rows"]![0]!["name"]!, (int)outback["versions"]!["rows"]![0]!["price"]!, (int)outback["versions"]!["rows"]![0]!["power_kw"]!));
            Assert.Equal((42990, "QLD"), ((await Get(anyone, "/api/new-cars/bilby"))["models"]!.AsArray().Single((m) => (string)m!["slug"]! == "outback") is { } o ? ((int)o["from"]!, (string)o["state"]!) : default));
            host.Services.GetRequiredService<Data.PublicCache>().Forget("sitemap");
            Assert.Contains("bilby/outback", (await Get(anyone, "/api/sitemap"))["showroom"]!.AsArray().Select((x) => (string)x!));
            await api.Database.RunAsync("update new_car_models set loaded_at = now() - interval '8 days'");
            Forget();
            Assert.Equal(HttpStatusCode.NotFound, (await anyone.GetAsync(At("/api/new-cars/bilby/outback"))).StatusCode);

            // what the menus open: ours, nothing, or a partner's own
            async Task<JsonNode?> Menu() => (await Get(anyone, "/api/app/config"))["showroom"];
            Assert.Equal("ours", (string)(await Menu())!["show"]!);
            await Do(sales, "new-cars-set", new { show = "off" });
            Assert.Null(await Menu());
            Assert.Equal("Give the partner's name, and the full https:// address of their showroom.", (await Refused(Try(sales, "new-cars-set", new { show = "partner", name = "Sample Motoring", url = "http://cars.example.com" }))).Item2);
            var set = await Do(sales, "new-cars-set", new { show = "partner", name = "Sample Motoring", url = "https://cars.example.com/new" });
            Assert.Equal("partner", (string)set["newCars"]!["state"]!["show"]!);
            var theirs = (await Menu())!;
            Assert.Equal(("partner", "Sample Motoring", "https://cars.example.com/new"), ((string)theirs["show"]!, (string)theirs["name"]!, (string)theirs["url"]!));
            host.Services.GetRequiredService<Data.PublicCache>().Forget("sitemap");
            Assert.Null((await Get(anyone, "/api/sitemap"))["showroom"]);
        }
        finally
        {
            await api.Database.RunAsync("update settings set value = '{\"show\": \"auto\"}' where key = 'new_cars'");
            await api.Database.RunAsync("delete from new_car_models");
            await api.Database.RunAsync("delete from health_marks where key = 'new_cars'");
            await api.Database.RunAsync("delete from articles where make = $1", make);
            await api.Database.RunAsync("update lots set status = 'cancelled' where make = $1", make);
        }
    }

    [Fact]
    public async Task ADataCompanysHalfAnswerChangesNothing()
    {
        await api.Database.RunAsync("insert into new_car_models (id, make, model, year, source, run) select 'old-' || n, 'Emu', 'M' || n, 2027, 'Sample Car Data', 1 from generate_series(1, 9) n on conflict (id) do nothing");
        try
        {
            await using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<INewCarData>(new TestNewCarData())));
            var short_ = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => host.Services.GetRequiredService<NewCars>().RunAsync(DateTimeOffset.UtcNow));
            Assert.StartsWith("new_cars_short", short_.MessageText, StringComparison.Ordinal);
            Assert.Equal(9L, await api.Database.RunAsync("select count(*) from new_car_models where make = 'Emu'"));
            // and with nobody to ask, nothing's asked
            Assert.Equal(0, await api.Services.GetRequiredService<NewCars>().RunAsync(DateTimeOffset.UtcNow));
        }
        finally
        {
            await api.Database.RunAsync("delete from new_car_models");
        }
    }

    [Fact]
    public async Task AListingSaysWhatItIsAndOnlyABusinessListsADemonstrator()
    {
        var (dealer, seller) = (await MemberAsync("lists", "Quoll Motors Pty Ltd"), await MemberAsync("sells"));
        Dictionary<string, object> Form(string condition, string registration = "unregistered", string km = "12") => new()
        {
            ["category"] = "cars", ["kind"] = "suv", ["title"] = "2026 Mazda CX-5 Touring", ["description"] = "On the floor in Yatala, with both keys, its service book and a full tank.", ["make"] = "Mazda", ["model"] = "CX-5", ["year"] = "2026",
            ["odometer"] = km, ["transmission"] = "Automatic", ["fuel"] = "Petrol", ["registration"] = registration, ["rego_plate"] = "ABC123", ["rego_expiry"] = "2027-10-01", ["suburb"] = "Yatala", ["state"] = "QLD", ["postcode"] = "4207", ["condition"] = condition,
        };
        async Task<(HttpStatusCode, string?)> Save(HttpClient c, Dictionary<string, object> form) => await Refused(c.PostAsJsonAsync(At("/api/listings"), new { op = "save", step = "details", form }));
        var (business, person) = (Client(api, dealer), Client(api, seller));
        Assert.Equal((HttpStatusCode.OK, null), await Save(business, Form("demo", "registered", "4800")));
        Assert.Equal((HttpStatusCode.OK, null), await Save(business, Form("new")));
        Assert.Equal("A demonstrator is a business's own, used for test drives. Say it's new or used.", (await Save(person, Form("demo"))).Item2);
        Assert.Equal((HttpStatusCode.OK, null), await Save(person, Form("used", km: "88000")));
        Assert.StartsWith("Something that's been registered isn't new.", (await Save(business, Form("new", "registered"))).Item2, StringComparison.Ordinal);
        Assert.StartsWith("With more than 5,000 km on it, it isn't new.", (await Save(business, Form("new", km: "5001"))).Item2, StringComparison.Ordinal);
        // and the database holds one that's up to it, whoever changes it
        var lot = await LiveAsync(dealer.Id, "Mazda", "CX-5", "new", 45000);
        var e = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => api.Database.RunAsync("update lots set odometer = 9000 where id = $1", lot));
        Assert.StartsWith("condition:with more than 5,000 km", e.MessageText, StringComparison.Ordinal);
        await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", lot);
    }
}
