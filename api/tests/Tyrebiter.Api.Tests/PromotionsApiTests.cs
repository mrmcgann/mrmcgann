using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Promotions for dealers (migration 148; register section 97), what Trade Me's Premium and Ultimate dealer packages
/// include beside its Watchlist Activator: Discover More Buyers (a member who watches one of the business's listings, or
/// looks at it a 4th time, gets an email about the business an hour on: its other listings, its words, who it's sent
/// for and its store page, once a business every 30 days) and Recommendation Advantage (the business's listing first in
/// our weekly email of listings you might like, when it's one of the member's own matches, marked Sponsored). The
/// business sees how many of each went out on its Offers page, never to whom.
/// </summary>
[Collection("api")]
public sealed class PromotionsApiTests(ApiFactory api) : IAsyncLifetime
{
    // the listings this test made: the weekly email's are listed "before" a Saturday that can be days away, so they're put
    // back in the past once it's done, or they'd be the newest listings for the tests after it (the newsletter's)
    private readonly List<long> made = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync() =>
        await api.Database.RunAsync("update lots set published_at = now() - interval '1 minute' where id = any($1) and published_at > now()", made.ToArray());

    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private async Task<(Guid Id, string Email, HttpClient Client)> PersonAsync(string who, string state)
    {
        var email = $"promo-{who}-{Guid.NewGuid():N}"[..24] + "@example.com";
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = $2, last_name = 'Promo', state = $3 where id = $1", id, who, state);
        var client = api.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (id, email, client);
    }

    /// <summary>A business with its store on show, on the package given.</summary>
    private async Task<(Guid Owner, HttpClient Client, long Store, string Slug)> BusinessAsync(string name, string plan)
    {
        var owner = await PersonAsync("biz", "QLD");
        await api.Database.RunAsync("update profiles set company_name = $2 || ' Pty Ltd', abn = '51824753556', membership = 'business', id_status = 'verified' where id = $1",
            owner.Id, name);
        var slug = "promo-" + Guid.NewGuid().ToString("N")[..10];
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, tagline, status, approval, paid_until)
            values ($1, $2, $3, 'Toowoomba', 'QLD', 'Family owned since 1988', 'active', 'approved', now() + interval '20 days') returning id
            """, owner.Id, slug, name))!;
        await api.Database.RunAsync("""
            insert into store_private (store_id, plan, listing_limit) values ($1, $2, 30)
            on conflict (store_id) do update set plan = excluded.plan, listing_limit = excluded.listing_limit
            """, store, plan);
        return (owner.Id, owner.Client, store, slug);
    }

    /// <summary>
    /// A live auction of the seller's, listed <paramref name="ago"/> before <paramref name="listed"/>: in Broome, or in Hobart
    /// (each far from where other tests search, and Tasmania a state of its own, so the weekly emails of other tests'
    /// members, in Queensland, never match it).
    /// </summary>
    private async Task<long> LiveAsync(Guid seller, string make, string model, int price, TimeSpan ago, DateTimeOffset listed, DateTimeOffset ends, bool tas = false)
    {
        var id = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, start_price, method, seller_id, starts_at, ends_at, published_at)
            values ('live', concat_ws(' ', '2019', $1, $2, 'for test'), 'cars', 'ute', $1, $2, 2019, $8, $9, $10, $3, 'auction', $4,
                    now() - $5::interval, $7, $6::timestamptz - $5::interval)
            returning id
            """, make, model, price, seller, ago, listed.ToUniversalTime(), ends.ToUniversalTime(), tas ? "TAS" : "WA", tas ? "Hobart" : "Broome", tas ? "7000" : "6725"))!;
        made.Add(id);
        return id;
    }

    private async Task<JsonArray> OutboxAsync(Guid member, string kind) =>
        JsonNode.Parse((string)(await api.Database.RunAsync("""
            select coalesce(jsonb_agg(jsonb_build_object('title', title, 'body', body, 'link', link, 'meta', meta, 'to', to_addr, 'channel', channel) order by id), '[]')::text
            from outbox where user_id = $1 and kind = $2
            """, member, kind))!)!.AsArray();

    /// <summary>Tomorrow at that hour in Brisbane: an hour and more after anything noted now, and inside the day's hours.</summary>
    private static DateTimeOffset Tomorrow(int hour)
    {
        var b = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Brisbane);
        return new DateTimeOffset(b.Date.AddDays(1).AddHours(hour), TimeSpan.FromHours(10));
    }

    /// <summary>The next Saturday at that time in Brisbane, always ahead of now.</summary>
    private static DateTimeOffset NextSaturday(int hour)
    {
        var b = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Brisbane);
        var day = b.Date.AddDays(((int)DayOfWeek.Saturday - (int)b.DayOfWeek + 7) % 7);
        var at = new DateTimeOffset(day.AddHours(hour), TimeSpan.FromHours(10));
        return at <= DateTimeOffset.UtcNow ? at.AddDays(7) : at;
    }

    [Fact]
    public async Task AMemberWhoWatchesAPremiumBusinesssListingGetsAnEmailAboutTheBusinessAnHourOn()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var make = "Bre" + tag;
        var biz = await BusinessAsync("Bree Motors " + tag, "premium");
        var lite = await BusinessAsync("Lee Cars " + tag, "lite");
        var far = DateTimeOffset.UtcNow.AddDays(20);
        var watched = await LiveAsync(biz.Owner, make, "Hilux", 40000, TimeSpan.FromDays(1), DateTimeOffset.UtcNow, far);
        var other1 = await LiveAsync(biz.Owner, make, "Hilux", 42000, TimeSpan.FromDays(1), DateTimeOffset.UtcNow, far);
        var other2 = await LiveAsync(biz.Owner, "Mazda", "BT-50", 30000, TimeSpan.FromDays(1), DateTimeOffset.UtcNow, far);
        var liteLot = await LiveAsync(lite.Owner, make, "Hilux", 41000, TimeSpan.FromDays(1), DateTimeOffset.UtcNow, far);

        // Wes watches the business's listing, and the Lite one's (which has no such promotion)
        var wes = await PersonAsync("wes", "QLD");
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2), ($1, $3)", wes.Id, watched, liteLot);
        // Val looks at it four times, 30 minutes or more apart (the looks before are counted already)
        var val = await PersonAsync("val", "QLD");
        Assert.Equal(HttpStatusCode.NoContent, (await val.Client.PostAsync(At($"/api/lots/{watched}/view"), null)).StatusCode);
        await api.Database.RunAsync("update recently_viewed set views = 3, counted_at = now() - interval '31 minutes' where member = $1 and lot_id = $2", val.Id, watched);
        Assert.Equal(HttpStatusCode.NoContent, (await val.Client.PostAsync(At($"/api/lots/{watched}/view"), null)).StatusCode);
        Assert.Equal(4, (int)(await api.Database.RunAsync("select views from recently_viewed where member = $1 and lot_id = $2", val.Id, watched))!);
        // a reload doesn't count again
        Assert.Equal(HttpStatusCode.NoContent, (await val.Client.PostAsync(At($"/api/lots/{watched}/view"), null)).StatusCode);
        Assert.Equal(4, (int)(await api.Database.RunAsync("select views from recently_viewed where member = $1 and lot_id = $2", val.Id, watched))!);
        // Ozzy watches it too, but has turned these emails off in his alert settings
        var ozzy = await PersonAsync("ozzy", "QLD");
        var res = await ozzy.Client.PostAsJsonAsync(At("/api/notify-settings"), new { notify = new { discover = new { email = false } } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", ozzy.Id, watched);

        var run = api.Services.GetRequiredService<DiscoverEmails>();
        // not yet: the hour hasn't passed
        await run.RunAsync(DateTimeOffset.UtcNow, TimeSpan.FromSeconds(30));
        Assert.Empty(await OutboxAsync(wes.Id, "discover"));

        // tomorrow at 10 in Brisbane: Wes's and Val's go
        var at = Tomorrow(10);
        var done = await run.RunAsync(at, TimeSpan.FromSeconds(30));
        Assert.True((int)done["sent"]! >= 2, done.ToJsonString());
        var mail = Assert.Single(await OutboxAsync(wes.Id, "discover"))!.AsObject();
        Assert.Equal(wes.Email, (string?)mail["to"]);
        Assert.Equal("email", (string?)mail["channel"]);
        var title = (string)(await api.Database.RunAsync("select title from lots where id = $1", watched))!;
        Assert.Equal($"Bree Motors {tag} has more like the {title}", (string?)mail["title"]);
        var body = (string)mail["body"]!;
        Assert.StartsWith($"You're watching the {title} from Bree Motors {tag} in Toowoomba, QLD. Here's what else they have for sale.", body, StringComparison.Ordinal);
        Assert.Contains("In their own words: \u201cFamily owned since 1988\u201d", body, StringComparison.Ordinal);
        Assert.Contains($"Sent by Tyrebiter for Bree Motors {tag} Pty Ltd, ABN 51 824 753 556.", body, StringComparison.Ordinal);
        Assert.Equal($"/stores/{biz.Slug}", (string?)mail["link"]);
        var cards = mail["meta"]!["cards"]!.AsArray().Select((c) => (string)c!["href"]!).ToList();
        Assert.Equal($"/lot/{other1}", cards[0]);
        Assert.Contains($"/lot/{other2}", cards);
        Assert.DoesNotContain($"/lot/{watched}", cards);
        Assert.DoesNotContain($"/lot/{liteLot}", cards);
        var valMail = Assert.Single(await OutboxAsync(val.Id, "discover"))!.AsObject();
        Assert.StartsWith($"You've looked at the {title} from Bree Motors {tag} in Toowoomba, QLD a few times.", (string)valMail["body"]!, StringComparison.Ordinal);
        Assert.Empty(await OutboxAsync(ozzy.Id, "discover"));

        // once only, and never for the Lite business
        await run.RunAsync(at.AddHours(1), TimeSpan.FromSeconds(30));
        Assert.Single(await OutboxAsync(wes.Id, "discover"));
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from discover_mores where store_id = $1", lite.Store))!);

        // the business sees how many, never who; the Lite one that its package doesn't include them
        var page = await Json(await biz.Client.GetAsync(At("/api/dealer/offers")));
        var promos = page["promotions"]!.AsObject();
        Assert.True((bool)promos["on"]!);
        Assert.Equal(30, (int)promos["days"]!);
        Assert.Equal(2L, (long)promos["discover"]!);
        Assert.Equal(0L, (long)promos["first"]!);
        Assert.DoesNotContain(wes.Email, page.ToJsonString(), StringComparison.Ordinal);
        var litePage = await Json(await lite.Client.GetAsync(At("/api/dealer/offers")));
        Assert.False((bool)litePage["promotions"]!["on"]!);
    }

    [Fact]
    public async Task APremiumBusinesssListingIsFirstInTheWeeklyEmailMarkedSponsoredAndCountedForIt()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var make = "Wsp" + tag;
        var sat = NextSaturday(10);
        var far = sat.AddDays(20);
        var biz = await BusinessAsync("Sunny Motors " + tag, "ultimate");
        var s1 = await PersonAsync("s1", "TAS");
        var s2 = await PersonAsync("s2", "TAS");
        var viewed = await LiveAsync(s1.Id, make, "Prowl", 30000, TimeSpan.FromDays(2), sat, far, tas: true);
        var a1 = await LiveAsync(s2.Id, make, "Prowl", 30000, TimeSpan.FromHours(3), sat, far, tas: true);
        var a2 = await LiveAsync(s2.Id, make, "Prowl", 29000, TimeSpan.FromHours(4), sat, far, tas: true);
        var a3 = await LiveAsync(s1.Id, make, "Prowl", 31000, TimeSpan.FromHours(5), sat, far, tas: true);
        // the business's listing is a little less alike (a different model), so without the promotion it'd come later
        var theirs = await LiveAsync(biz.Owner, make, "Sprint", 34000, TimeSpan.FromHours(6), sat, far, tas: true);

        var amy = await PersonAsync("amy", "TAS");
        Assert.Equal(HttpStatusCode.NoContent, (await amy.Client.PostAsync(At($"/api/lots/{viewed}/view"), null)).StatusCode);
        await amy.Client.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest-email", on = true });

        var run = api.Services.GetRequiredService<SuggestEmails>();
        await run.RunAsync(sat, TimeSpan.FromSeconds(30));
        var mail = Assert.Single(await OutboxAsync(amy.Id, "suggestions"))!.AsObject();
        var cards = mail["meta"]!["cards"]!.AsArray().Select((c) => c!.AsObject()).ToList();
        Assert.Equal($"/lot/{theirs}", (string?)cards[0]["href"]);
        Assert.Equal("Sponsored", (string?)cards[0]["tag"]);
        Assert.All(cards.Skip(1), (c) => Assert.Null(c["tag"]));
        Assert.Contains($"/lot/{a1}", cards.Select((c) => (string)c["href"]!));
        Assert.Contains($"/lot/{a2}", cards.Select((c) => (string)c["href"]!));
        Assert.Contains($"/lot/{a3}", cards.Select((c) => (string)c["href"]!));
        Assert.Contains("The first listing is from a business that pays to be shown first", (string)mail["body"]!, StringComparison.Ordinal);
        Assert.DoesNotContain(SuggestEmailWords.Body(), (string)mail["body"]!, StringComparison.Ordinal);
        // the subject names the member's own first match, never the paid one
        Assert.DoesNotContain("Sprint", (string)mail["title"]!, StringComparison.Ordinal);

        // counted for the business, never who
        var page = await Json(await biz.Client.GetAsync(At("/api/dealer/offers")));
        Assert.Equal(1L, (long)page["promotions"]!["first"]!);
        Assert.DoesNotContain(amy.Email, page.ToJsonString(), StringComparison.Ordinal);
    }
}
