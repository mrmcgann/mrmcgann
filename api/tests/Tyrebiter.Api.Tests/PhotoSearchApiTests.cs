using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>A Claude that reads each photo as the test says next: the tool's input, a refusal, words without the tool, or no answer.</summary>
internal sealed class PhotoChat : IClaudeChat
{
    public ConcurrentQueue<JsonObject> Asked { get; } = new();

    /// <summary>What it answers next: the tool's input; "refuse"; "words" (no tool); "down" (it throws).</summary>
    public JsonNode? Next { get; set; }

    public bool Ready => true;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default)
    {
        Asked.Enqueue((JsonObject)request.DeepClone());
        var next = Next;
        if (next is JsonValue v && (string?)v == "down") throw new ClaudeChatException("Claude didn't answer (529: Overloaded).", 529, "Overloaded");
        if (next is JsonValue r && (string?)r == "refuse")
            return Task.FromResult(new JsonObject { ["model"] = "claude-haiku-5-5", ["stop_reason"] = "refusal", ["content"] = new JsonArray() });
        if (next is JsonValue w && (string?)w == "words")
            return Task.FromResult(new JsonObject { ["model"] = "claude-haiku-5-5", ["stop_reason"] = "end_turn", ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "A ute." }) });
        return Task.FromResult(new JsonObject
        {
            ["model"] = "claude-haiku-5-5",
            ["stop_reason"] = "tool_use",
            ["content"] = new JsonArray(new JsonObject { ["type"] = "tool_use", ["id"] = "toolu_1", ["name"] = "photo_search", ["input"] = next?.DeepClone() }),
        });
    }
}

/// <summary>
/// Search by photo (register section 82), the way the reference site's search by photo works: a photo in, an ordinary search
/// out. Claude is sent the photo once, its location taken off, with the rules and categories, and made to answer with
/// the tool; its answer is read as typed words are and becomes a search in the site's own filters, with how many it
/// finds; when that finds nothing, a wider search says so. A photo it can't place, a refusal or an answer without the
/// tool says what to try; a photo that isn't one, or is too big, never reaches Claude; a network's searches in an hour
/// are limited; and without Claude's key, or switched off, the apps aren't offered it.
/// </summary>
[Collection("api")]
public sealed class PhotoSearchApiTests(ApiFactory api)
{
    private static int networks;

    private static async Task<JsonObject> Json(HttpResponseMessage res) => (JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject)!;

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

    private static MultipartFormDataContent Form(byte[]? photo, string type = "image/jpeg")
    {
        var form = new MultipartFormDataContent { { new StringContent("1"), "app" } };
        if (photo is null) return form;
        var part = new ByteArrayContent(photo);
        part.Headers.ContentType = new MediaTypeHeaderValue(type);
        form.Add(part, "photo", "photo.jpg");
        return form;
    }

    /// <summary>A client on a network of its own (Fastly's address), so each test's limits are its own.</summary>
    private static HttpClient Visitor(WebApplicationFactory<Program> host, out string ip)
    {
        var client = host.CreateClient();
        ip = $"203.0.113.{Interlocked.Increment(ref networks) % 250 + 1}";
        client.DefaultRequestHeaders.Add("Fastly-Client-IP", ip);
        return client;
    }

    private async Task ListingAsync(string title, string category, string kind, string make, string model) => await api.Database.RunAsync("""
        insert into lots (status, title, category, kind, make, model, state, start_price, starts_at, ends_at)
        values ('live', $1, $2, $3, $4, $5, 'QLD', 100, now() - interval '1 hour', now() + interval '20 days')
        """, title, category, kind, make, model);

    private static async Task<HttpResponseMessage> SearchAsync(HttpClient client, byte[]? photo) =>
        await client.PostAsync(new Uri("/api/lots/search/photo", UriKind.Relative), Form(photo));

    [Fact]
    public async Task APhotoBecomesASearchInTheSitesOwnFiltersAndWidensWhenNothingMatches()
    {
        var chat = new PhotoChat();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
        using var me = Visitor(host, out _);
        await ListingAsync("2021 Volkswagen Amarok V6 Highline", "cars", "ute", "Volkswagen", "Amarok");
        await ListingAsync("2014 Nissan Patrol ST", "cars", "ute", "Nissan", "Patrol");

        // what Claude reads: the photo (where it was taken taken off), then the ask, with the rules and categories, made
        // to answer with the tool, on the quickest model
        chat.Next = new JsonObject { ["found"] = true, ["category"] = "cars", ["kind"] = "ute", ["search"] = "Volkswagen Amarok" };
        var res = await SearchAsync(me, Jpeg(1200, 900, withPlace: true));
        var found = await Json(res);
        Assert.True(res.StatusCode == HttpStatusCode.OK, found.ToJsonString());
        Assert.Equal("""{"cat":"cars","make":"Volkswagen","model":"Amarok"}""", found["f"]!.ToJsonString());
        Assert.Equal("/auctions?cat=cars&make=Volkswagen&model=Amarok", (string?)found["href"]);
        Assert.Equal("""["Volkswagen Amarok"]""", found["parts"]!.ToJsonString());
        Assert.Equal("Volkswagen Amarok for sale", (string?)found["heading"]);
        Assert.Equal(1L, (long)found["total"]!);
        Assert.Null(found["widened"]);
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString().Split(',')[0].Trim());
        Assert.True(chat.Asked.TryDequeue(out var asked));
        Assert.Equal("claude-haiku-5-5", (string?)asked["model"]);
        Assert.Equal(PhotoSearch.System, (string?)asked["system"]);
        Assert.Equal("photo_search", (string?)asked["tool_choice"]!["name"]);
        Assert.Equal("photo_search", (string?)asked["tools"]![0]!["name"]);
        var content = asked["messages"]![0]!["content"]!.AsArray();
        Assert.Equal("image/jpeg", (string?)content[0]!["source"]!["media_type"]);
        Assert.Equal(Convert.ToBase64String(Jpeg(1200, 900)), (string?)content[0]!["source"]!["data"]);
        Assert.Equal(PhotoSearch.Ask, (string?)content[1]!["text"]);
        Assert.Contains("horse-floats (Horse floats): one-horse = 1 horse", PhotoSearch.System, StringComparison.Ordinal);

        // a Navara isn't listed, nor any Nissan ute but the Patrol: the search widens to Nissan utes, and says so
        chat.Next = new JsonObject { ["found"] = true, ["category"] = "cars", ["kind"] = "ute", ["search"] = "Nissan Navara" };
        found = await Json(await SearchAsync(me, Jpeg(1200, 900)));
        Assert.Equal("""{"cat":"cars","make":"Nissan","type":"ute"}""", found["f"]!.ToJsonString());
        Assert.True((long)found["total"]! >= 1);
        Assert.Equal("Nothing’s listed that matches all of that right now, so we’ve searched for Nissan, Ute instead.", (string?)found["widened"]);

        // a photo of nothing sold here, a refusal and an answer without the tool all say what to try
        foreach (var next in new JsonNode[] { new JsonObject { ["found"] = false }, JsonValue.Create("refuse"), JsonValue.Create("words") })
        {
            chat.Next = next;
            res = await SearchAsync(me, Jpeg(1200, 900));
            Assert.Equal((HttpStatusCode)422, res.StatusCode);
            Assert.Equal("We couldn’t tell what’s in that photo. Try one closer up, in good light, with the whole thing in view.", (string?)(await Json(res))["error"]);
        }
        // Claude not answering is a failure, recorded for Site health
        chat.Next = JsonValue.Create("down");
        res = await SearchAsync(me, Jpeg(1200, 900));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Equal("We couldn’t look at your photo just now. Try again, or search by typing.", (string?)(await Json(res))["error"]);

        // no photo, something that isn't a photo, and a photo too big never reach Claude
        while (chat.Asked.TryDequeue(out _)) { }
        res = await SearchAsync(me, null);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Choose a photo.", (string?)(await Json(res))["error"]);
        res = await SearchAsync(me, Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, res.StatusCode);
        Assert.Equal("That photo can’t be read. Use a JPEG, PNG or WebP photo.", (string?)(await Json(res))["error"]);
        res = await SearchAsync(me, Jpeg(9000, 900));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, res.StatusCode);
        Assert.Equal("That photo is too big. Use a smaller one.", (string?)(await Json(res))["error"]);
        Assert.Empty(chat.Asked);
    }

    [Fact]
    public async Task ANetworksSearchesAreLimitedAndItsOnlyOfferedWhileItsSetUp()
    {
        var chat = new PhotoChat { Next = new JsonObject { ["found"] = true, ["category"] = "boats", ["kind"] = "runabout" } };
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
        using var me = Visitor(host, out var ip);
        await ListingAsync("Quintrex 420 Renegade, 40hp", "boats", "runabout", "Quintrex", "420 Renegade");

        // twenty searches an hour from one network: the next one waits
        for (var i = 0; i < PhotoSearch.Limits.Hour; i++) await api.Database.RunAsync("select hit_rate_limit($1, $2, 3600)", $"photo-search:{ip}", PhotoSearch.Limits.Hour);
        var res = await SearchAsync(me, Jpeg(800, 600));
        Assert.Equal(HttpStatusCode.TooManyRequests, res.StatusCode);
        Assert.Equal("You’ve searched with a lot of photos. Try again in an hour, or search by typing.", (string?)(await Json(res))["error"]);
        Assert.Empty(chat.Asked);
        using var other = Visitor(host, out _);
        res = await SearchAsync(other, Jpeg(800, 600));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("""{"cat":"boats","type":"runabout"}""", (await Json(res))["f"]!.ToJsonString());

        // the apps offer it while Claude's set up and it isn't switched off
        Assert.True((bool)(await Json(await other.GetAsync(new Uri("/api/app/config", UriKind.Relative))))["photoSearch"]!);
        Assert.False((bool)(await Json(await api.CreateClient().GetAsync(new Uri("/api/app/config", UriKind.Relative))))["photoSearch"]!);
        try
        {
            await api.Database.RunAsync("insert into settings (key, value) values ('photo_search', '{\"on\": false}') on conflict (key) do update set value = excluded.value");
            using var off = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
            using var them = Visitor(off, out _);
            Assert.False((bool)(await Json(await them.GetAsync(new Uri("/api/app/config", UriKind.Relative))))["photoSearch"]!);
            res = await SearchAsync(them, Jpeg(800, 600));
            Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
            Assert.Equal("Searching with a photo isn’t available right now. Search by typing instead.", (string?)(await Json(res))["error"]);
        }
        finally
        {
            await api.Database.RunAsync("delete from settings where key = 'photo_search'");
        }
    }
}
