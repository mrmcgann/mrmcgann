using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Standard listing text (migration 86), the dealer tool's standard vehicle text and default subtitle: a business sets a
/// subtitle and a text for every listing on its dealer dashboard; each listing without a subtitle of its own shows the
/// standard one (on its page and its cards), and every listing's description ends with the text. Checked by a listing's
/// own rules; signed out, or without a store, there's nothing to set.
/// </summary>
[Collection("api")]
public sealed class ListingTextApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Text', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    /// <summary>A live asking-price listing of the seller's on Standard (its card shows a subtitle), with a subtitle of its own or not (the test's own words: no quotes).</summary>
    private async Task<long> LiveAsync(Guid seller, string title, string? subtitle)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        var sub = subtitle is null ? "null" : $"'{subtitle}'";
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, subtitle, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, package)
            values ({{id}}, 'live', '{{title}}', {{sub}}, 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Wacol', '4076', 41990, 41990, 'classified', '{{seller}}',
              '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days',
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', 'standard');
            set session_replication_role = origin;
            """);
        return id;
    }

    private async Task<JsonObject> BundleAsync(HttpClient anon, long lot)
    {
        api.Services.GetRequiredService<PublicCache>().Forget($"lot:{lot}");
        return await Json(await anon.GetAsync(At($"/api/lots/{lot}")));
    }

    [Fact]
    public async Task ABusinessSetsWordsForEveryListing()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/listing-text"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "x" })).StatusCode);

        // a member without a store has nothing to set
        var buyerId = await MemberAsync("text-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "text-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/listing-text"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store on show: none to start with
        var ownerId = await MemberAsync("text-stella@example.com", "Stella");
        var owner = Signed(api.CreateClient(), ownerId, "text-stella@example.com");
        var slug = "text-" + Guid.NewGuid().ToString("N")[..10];
        await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, approval, status, paid_until) values ($1, $2, 'Stella Motors', 'approved', 'active', now() + interval '30 days')
            """, ownerId, slug);
        var bare = await LiveAsync(ownerId, "2019 Toyota HiLux SR5", null);
        var own = await LiveAsync(ownerId, "2021 Toyota HiLux Rogue", "One owner, low kms");
        res = await owner.GetAsync(At("/api/dealer/listing-text"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var t = await Json(res);
        Assert.Equal((null, null, true, 2, 1), ((string?)t["subtitle"], (string?)t["text"], (bool)t["store"]!["live"]!, (int)t["listings"]!, (int)t["own_subtitles"]!));

        // a listing's own rules, in words
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "Call us on 0412 345 678", text = "" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("Leave phone numbers, emails and websites out of it", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "", text = "Every car is sold as is, where is." });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("Leave out anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        // a subtitle by a listing's own rules (migration 112): up to 50 characters, its words up to 20; "no refunds for change of mind" is fine
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "Finance-available-trade-ins-welcome", text = "" });
        Assert.Equal("Words in the standard subtitle are up to 20 characters each: put spaces between them.", (string?)(await Json(res))["error"]);
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "", text = "No refunds for change of mind." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);

        // saved: each listing without its own subtitle shows the standard one, every listing's description ends with the text
        const string Text = "Stella Motors has sold utes from Wacol since 1998.\n\nFinance, delivery and trade-ins welcome.";
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = "Finance available, trade-ins welcome", text = Text });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        t = await Json(res);
        Assert.Equal(("Finance available, trade-ins welcome", Text), ((string?)t["subtitle"], (string?)t["text"]));
        var bundle = await BundleAsync(anon, bare);
        Assert.Equal("Finance available, trade-ins welcome", (string?)bundle["lot"]!["subtitle"]);
        Assert.Equal(Text, (string?)bundle["seller"]!["store"]!["standard_text"]);
        var more = bundle["more"]!.AsArray().Single()!;
        Assert.Equal((own, "One owner, low kms"), ((long)more["id"]!, (string?)more["subtitle"]));
        bundle = await BundleAsync(anon, own);
        Assert.Equal("One owner, low kms", (string?)bundle["lot"]!["subtitle"]);
        Assert.Equal("Finance available, trade-ins welcome", (string?)bundle["more"]!.AsArray().Single()!["subtitle"]);
        // its store page's cards too
        api.Services.GetRequiredService<PublicCache>().Forget($"store:{slug}");
        var page = await Json(await anon.GetAsync(At($"/api/stores/{slug}")));
        var cards = page["lots"]!.AsArray().ToDictionary((c) => (long)c!["id"]!, (c) => (string?)c!["subtitle"]);
        Assert.Equal(("Finance available, trade-ins welcome", "One owner, low kms"), (cards[bare], cards[own]));
        // never copied into the listing: its own subtitle is still none, for the seller's own form
        Assert.True(await api.Database.RunAsync("select subtitle from lots where id = $1", bare) is null or DBNull);

        // left empty, it's gone
        res = await owner.PostAsJsonAsync(At("/api/dealer/listing-text"), new { subtitle = " ", text = "" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        bundle = await BundleAsync(anon, bare);
        Assert.Null((string?)bundle["lot"]!["subtitle"]);
        Assert.Null((string?)bundle["seller"]!["store"]!["standard_text"]);
    }
}
