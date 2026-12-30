using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>What YouTube says of a video in the tests: plays, unless a test says otherwise. Never asks YouTube.</summary>
internal sealed class FakeVideoCheck : IVideoCheck
{
    public ConcurrentDictionary<string, VideoState> Says { get; } = new(StringComparer.Ordinal);

    public ConcurrentQueue<string> Asked { get; } = new();

    public Task<VideoState> CheckAsync(string id, CancellationToken cancel = default)
    {
        Asked.Enqueue(id);
        return Task.FromResult(Says.TryGetValue(id, out var s) ? s : VideoState.Plays);
    }
}

/// <summary>
/// A listing's video, the reference site's way (migration 124; register section 72): the seller pastes a YouTube link in List an
/// item's photos (POST /api/listings/video), read as the website reads it, YouTube asked whether it plays on other sites,
/// and the database's rules kept (theirs and open, room beside its photos, a car part's from a business with a store).
/// The listing carries its id; our team takes one off, saying why.
/// </summary>
[Collection("api")]
public sealed class ListingVideoApiTests(ApiFactory api)
{
    private const string Id = "dQw4w9WgXcQ";
    private static int mobiles;

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Vida', last_name = 'Vance', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), role = case when $3 then 'admin' else role end
            where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 700000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email, bool staff = false)
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: staff ? "aal2" : "aal1"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, object body) => c.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    private static Task<HttpResponseMessage> Get(HttpClient c, string path) => c.GetAsync(new Uri(path, UriKind.Relative));

    private async Task<long> ListingAsync(Guid seller, string title, string category = "cars", string status = "draft")
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync("alter table lots disable trigger user; alter table lots enable always trigger zz_lots_live");
        try
        {
            await api.Database.RunAsync("""
                insert into lots (id, status, title, category, seller_id, collect_from, package, state, suburb, postcode, start_price, ends_at, method, starts_at, published_at)
                values ($1, $4, $3, $5, $2, 'seller', 'basic', 'QLD', 'Rocklea', '4106', 1000, now() + interval '7 days', 'auction',
                  case when $4 = 'live' then now() end, case when $4 = 'live' then now() end)
                """, id, seller, title, status, category);
        }
        finally
        {
            await api.Database.RunAsync("alter table lots enable trigger user; alter table lots enable always trigger zz_lots_live");
        }
        return id;
    }

    [Fact]
    public void AYouTubeLinkIsReadAsTheWebsiteReadsIt()
    {
        Assert.Equal(Id, ListingVideo.YouTubeId("https://youtu.be/dQw4w9WgXcQ?si=abc"));
        Assert.Equal(Id, ListingVideo.YouTubeId("youtube.com/watch?v=dQw4w9WgXcQ&t=42s"));
        Assert.Equal(Id, ListingVideo.YouTubeId("https://www.youtube.com/shorts/dQw4w9WgXcQ"));
        Assert.Equal(Id, ListingVideo.YouTubeId("v=dQw4w9WgXcQ"));
        Assert.Null(ListingVideo.YouTubeId("https://vimeo.com/123456789"));
        Assert.Null(ListingVideo.YouTubeId("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ"));
        Assert.Equal("https://www.youtube.com/watch?v=dQw4w9WgXcQ", ListingVideo.Watch(Id));
    }

    [Fact]
    public async Task ASellerAddsAYouTubeVideoToTheirListingAndOurTeamCanTakeItOff()
    {
        var youtube = new FakeVideoCheck();
        youtube.Says["aBcDeFgHiJk"] = VideoState.Not;
        youtube.Says["zZzZzZzZzZz"] = VideoState.Unknown;
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IVideoCheck>(youtube)));
        var (seller, email) = await MemberAsync("video.seller");
        var (other, otherEmail) = await MemberAsync("video.other");
        var (admin, adminEmail) = await MemberAsync("video.admin", admin: true);
        using var mine = Client(host, seller, email);
        using var theirs = Client(host, other, otherEmail);
        using var staff = Client(host, admin, adminEmail, staff: true);
        using var anon = host.CreateClient();
        var draft = await ListingAsync(seller, "2016 Toyota HiLux SR5");
        var live = await ListingAsync(seller, "2012 Subaru Outback", status: "live");
        var part = await ListingAsync(seller, "Steel bull bar", category: "car-parts");

        // signed out, someone else's, not a YouTube link, one YouTube won't play here
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(anon, "/api/listings/video", new { lotId = draft, video = Id })).StatusCode);
        var r = await Post(theirs, "/api/listings/video", new { lotId = draft, video = Id });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("We couldn't find that listing in your account.", (string?)(await Json(r))["error"]);
        r = await Post(mine, "/api/listings/video", new { lotId = draft, video = "https://vimeo.com/123456789" });
        Assert.Equal(ListingVideo.Word("notYouTube"), (string?)(await Json(r))["error"]);
        r = await Post(mine, "/api/listings/video", new { lotId = draft, video = "https://youtu.be/aBcDeFgHiJk" });
        Assert.Equal(ListingVideo.Word("cantPlay"), (string?)(await Json(r))["error"]);
        Assert.Equal("", await api.Database.RunAsync("select coalesce(youtube, '') from lots where id = $1", draft));

        // added from YouTube's Share link: kept as its id, with its page and the words to say
        r = await Post(mine, "/api/listings/video", new { lotId = draft, video = "https://youtu.be/dQw4w9WgXcQ?si=Kq2" });
        var added = await Json(r);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal((Id, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", ListingVideo.Word("added")), ((string?)added["video"], (string?)added["watch"], (string?)added["said"]));
        Assert.Contains(Id, youtube.Asked);
        var form = await Json(await Get(mine, $"/api/listings?id={draft}"));
        Assert.Equal((Id, false), ((string?)form["video"], (bool)form["videoStore"]!));

        // YouTube slow or down: it's added, and plays if it can
        r = await Post(mine, "/api/listings/video", new { lotId = live, video = "https://www.youtube.com/watch?v=zZzZzZzZzZz" });
        Assert.Equal("zZzZzZzZzZz", (string?)(await Json(r))["video"]);
        // on the listing, for everyone
        var bundle = await Json(await Get(anon, $"/api/lots/{live}"));
        Assert.Equal("zZzZzZzZzZz", (string?)bundle["lot"]!["youtube"]);

        // a car part's is a business's with a store
        r = await Post(mine, "/api/listings/video", new { lotId = part, video = Id });
        Assert.Equal("Only a business with a store can add a video to parts and gear.", (string?)(await Json(r))["error"]);

        // taken off by the seller
        r = await Post(mine, "/api/listings/video", new { lotId = draft, video = "" });
        Assert.Equal((null, ListingVideo.Word("removed")), ((string?)(await Json(r))["video"], (string?)(await Json(r))["said"]));
        Assert.Equal("", await api.Database.RunAsync("select coalesce(youtube, '') from lots where id = $1", draft));

        // our team takes one off, saying why; the seller's told
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(mine, "/api/admin/listing-video-off", new { lotId = live, why = "It shows a phone number." })).StatusCode);
        var refused = await Json(await Post(staff, "/api/admin/listing-video-off", new { lotId = live, why = "no" }));
        Assert.Equal(AdminActions.Word("videoOffWhy"), (string?)refused["error"]);
        var off = await Json(await Post(staff, "/api/admin/listing-video-off", new { lotId = live, why = "It shows a phone number at the end." }));
        Assert.Equal(AdminActions.Word("videoOff"), (string?)off["note"]);
        Assert.Equal("", await api.Database.RunAsync("select coalesce(youtube, '') from lots where id = $1", live));
        Assert.Equal("We've taken the video off your listing \"2012 Subaru Outback\": It shows a phone number at the end. Your photos are as they were. You can add another video that shows the item itself, without contact details or advertising.",
            (string?)await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'seller' order by created_at desc limit 1", seller));
        bundle = await Json(await Get(anon, $"/api/lots/{live}"));
        Assert.Null(bundle["lot"]!["youtube"]?.GetValue<string>());
        var again = await Json(await Post(staff, "/api/admin/listing-video-off", new { lotId = live, why = "The phone number again." }));
        Assert.Equal("That listing has no video.", (string?)again["error"]);
        // the one our team took off can't go back on (migration 126); another can
        r = await Post(mine, "/api/listings/video", new { lotId = live, video = "https://www.youtube.com/watch?v=zZzZzZzZzZz" });
        Assert.Equal("Our team took that video off this listing: add a different one.", (string?)(await Json(r))["error"]);
        r = await Post(mine, "/api/listings/video", new { lotId = live, video = Id });
        Assert.Equal(Id, (string?)(await Json(r))["video"]);
    }
}
