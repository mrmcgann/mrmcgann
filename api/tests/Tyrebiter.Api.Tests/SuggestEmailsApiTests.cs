using System.Globalization;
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

/// <summary>
/// Listings you might like by email (migration 135; register section 84), the way the reference site sends its active buyers vehicle
/// recommendation emails, similar listings in the same locations: only to members who tick for it (on Recently viewed, or
/// the 'suggestions' row of their alert settings), each yes and no recorded with how it was said; Saturday from 9 am on
/// their own clock, at most once a week, while they're active; up to 6 listings new this week like what they looked at,
/// vehicles in the same state, none closing within 12 hours; sent with its cards, "See more you might like" and the
/// one-click unsubscribe, which turns it off.
/// </summary>
[Collection("api")]
public sealed class SuggestEmailsApiTests(ApiFactory api) : IAsyncLifetime
{
    // the listings this test made: listed "before" a Saturday that can be days away, so put back in the past once it's
    // done, or they'd be the newest listings for the tests after it (the newsletter's, the home page's)
    private readonly List<long> made = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync() =>
        await api.Database.RunAsync("update lots set published_at = now() - interval '1 minute' where id = any($1) and published_at > now()", made.ToArray());

    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private async Task<Guid> PersonAsync(string email, string state)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set state = $2 where id = $1", id, state);
        return id;
    }

    private HttpClient Signed(Guid id, string email, string? agent = null)
    {
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        if (agent is not null) client.DefaultRequestHeaders.UserAgent.ParseAdd(agent);
        return client;
    }

    /// <summary>
    /// A live listing, listed <paramref name="ago"/> before <paramref name="listed"/> (the Saturday the email is made on: on a
    /// Saturday morning that Saturday can be a week away, and a listing from 3 hours ago wouldn't be new by then) and closing at
    /// <paramref name="ends"/>. (In a category no other test sells in: one of a business's with a paid first place, left up by a test
    /// before this one, would come first in the email here.)
    /// </summary>
    private async Task<long> LiveAsync(Guid seller, string make, string model, int price, string state, TimeSpan ago, DateTimeOffset ends, DateTimeOffset listed)
    {
        var id = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, make, model, year, state, suburb, postcode, start_price, method, seller_id, starts_at, ends_at, published_at)
            values ('live', concat_ws(' ', '2019', $1, $2, 'for test'), 'specialist-cars', 'muscle', $1, $2, 2019, $4, 'Rocklea', '4106', $3, 'auction', $5,
                    now() - $6::interval, $7, $8::timestamptz - $6::interval)
            returning id
            """, make, model, price, state, seller, ago, ends.ToUniversalTime(), listed.ToUniversalTime()))!;
        made.Add(id);
        return id;
    }

    /// <summary>The next Saturday at that time in Brisbane, always ahead of now.</summary>
    private static DateTimeOffset NextSaturday(int hour, int minute)
    {
        var b = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Brisbane);
        var day = b.Date.AddDays(((int)DayOfWeek.Saturday - (int)b.DayOfWeek + 7) % 7);
        var at = new DateTimeOffset(day.AddHours(hour).AddMinutes(minute), TimeSpan.FromHours(10));
        return at <= DateTimeOffset.UtcNow ? at.AddDays(7) : at;
    }

    private async Task<JsonArray> OutboxAsync(Guid member) =>
        JsonNode.Parse((string)(await api.Database.RunAsync("""
            select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'link', link, 'meta', meta, 'dedupe', dedupe_key,
              'priority', priority, 'to', to_addr, 'expires', expires_at > now()) order by id), '[]')::text
            from outbox where user_id = $1 and kind = 'suggestions'
            """, member))!)!.AsArray();

    private async Task<string> ConsentsAsync(Guid member) =>
        (string)(await api.Database.RunAsync("""
            select coalesce(string_agg(kind || ':' || given || ':' || how, ' | ' order by id), '') from email_consents where user_id = $1
            """, member))!;

    [Fact]
    public async Task MembersWhoTickForItGetAWeeklyEmailOfNewListingsLikeWhatTheyLookedAt()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var make = "Wyn" + tag;
        var sat = NextSaturday(10, 0);
        var far = sat.AddDays(20);
        var s1 = await PersonAsync($"se1-{tag}@example.com", "QLD");
        var s2 = await PersonAsync($"se2-{tag}@example.com", "QLD");
        var viewed = await LiveAsync(s1, make, "Prowl", 30000, "QLD", TimeSpan.FromDays(2), far, sat);
        var a1 = await LiveAsync(s2, make, "Prowl", 31000, "QLD", TimeSpan.FromHours(3), far, sat);
        var a2 = await LiveAsync(s2, make, "Prowl", 28000, "QLD", TimeSpan.FromHours(4), far, sat);
        var a3 = await LiveAsync(s2, make, "Sprint", 30000, "QLD", TimeSpan.FromHours(5), far, sat);
        var a4 = await LiveAsync(s1, make, "Sprint", 29000, "QLD", TimeSpan.FromHours(6), far, sat);
        var westward = await LiveAsync(s2, make, "Prowl", 30000, "WA", TimeSpan.FromHours(3), far, sat);
        var closing = await LiveAsync(s2, make, "Prowl", 30000, "QLD", TimeSpan.FromHours(3), sat.AddHours(6), sat);
        var old = await LiveAsync(s2, make, "Prowl", 30000, "QLD", TimeSpan.FromDays(20), far, sat);

        // Amy looks at one, then ticks for the email on Recently viewed (on the website)
        var amyEmail = $"amy-{tag}@example.com";
        var amy = await PersonAsync(amyEmail, "QLD");
        using var amyClient = Signed(amy, amyEmail);
        Assert.Equal(HttpStatusCode.NoContent, (await amyClient.PostAsync(At($"/api/lots/{viewed}/view"), null)).StatusCode);
        var page = await Json(await amyClient.GetAsync(At("/api/recently-viewed")));
        Assert.False((bool)page["suggest_email"]!);
        var res = await amyClient.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest-email" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        page = await Json(await amyClient.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest-email", on = true }));
        Assert.True((bool)page["suggest_email"]!);
        Assert.True((bool)page["suggest"]!);
        Assert.Equal("suggestions:true:Listings you might like on Recently viewed, on the website", await ConsentsAsync(amy));

        // Bea, in Perth, watches it and ticks the row in her alert settings in the iPhone app
        var beaEmail = $"bea-{tag}@example.com";
        var bea = await PersonAsync(beaEmail, "WA");
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", bea, viewed);
        using var beaClient = Signed(bea, beaEmail, "Tyrebiter/1.0 CFNetwork/1568 Darwin/25.0");
        res = await beaClient.PostAsJsonAsync(At("/api/notify-settings"), new { notify = new { suggestions = new { email = true }, outbid = new { email = true } } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("suggestions:true:their alert settings in the iPhone app", await ConsentsAsync(bea));

        // Cal is just as active but never ticked; Dee ticked but hasn't looked at anything for a month
        var cal = await PersonAsync($"cal-{tag}@example.com", "QLD");
        await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", cal, viewed);
        var dee = await PersonAsync($"dee-{tag}@example.com", "QLD");
        await api.Database.RunAsync("update profiles set notify = notify || '{\"suggestions\": {\"email\": true}}' where id = $1", dee);

        var run = api.Services.GetRequiredService<SuggestEmails>();
        // Saturday 10 am in Brisbane: Amy's morning (Bea's is still 8 am in Perth)
        var first = await run.RunAsync(sat, TimeSpan.FromSeconds(30));
        Assert.True((int)first["sent"]! >= 1);
        var mail = Assert.Single(await OutboxAsync(amy))!.AsObject();
        Assert.Empty(await OutboxAsync(bea));
        Assert.Empty(await OutboxAsync(cal));
        Assert.Empty(await OutboxAsync(dee));
        Assert.Equal(amyEmail, (string?)mail["to"]);
        Assert.StartsWith("Listings you might like: ", (string?)mail["title"], StringComparison.Ordinal);
        Assert.Equal(SuggestEmailWords.Body(), (string?)mail["body"]);
        Assert.Equal("/", (string?)mail["link"]);
        Assert.Equal(9, (int)mail["priority"]!);
        Assert.True((bool)mail["expires"]!);
        var day = TimeZoneInfo.ConvertTime(sat, Brisbane).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Assert.Equal($"suggestions:{amy}:{day}:email", (string?)mail["dedupe"]);
        var cards = mail["meta"]!["cards"]!.AsArray().Select((c) => (string)c!["href"]!).ToList();
        Assert.InRange(cards.Count, SuggestEmailWords.Limits.Least, SuggestEmailWords.Limits.Items);
        // the same make and model first, then the same make; never the one she looked at, one in another state, one closing
        // within 12 hours or one that isn't new
        Assert.Equal(new[] { $"/lot/{a1}", $"/lot/{a2}" }.Order(), cards.Take(2).Order());
        Assert.Equal(new[] { $"/lot/{a3}", $"/lot/{a4}" }.Order(), cards.Skip(2).Take(2).Order());
        foreach (var no in new[] { viewed, westward, closing, old }) Assert.DoesNotContain($"/lot/{no}", cards);
        var card = mail["meta"]!["cards"]![0]!.AsObject();
        Assert.Contains("QLD", (string?)card["line"], StringComparison.Ordinal);
        Assert.Contains("closes ", (string?)card["line"], StringComparison.Ordinal);

        // once a week: not again that Saturday
        var again = await run.RunAsync(sat.AddMinutes(5), TimeSpan.FromSeconds(30));
        Assert.Single(await OutboxAsync(amy));
        Assert.Equal(0, (int)again["sent"]!);

        // 11:30 in Brisbane is Bea's 9:30 in Perth: hers, from the state of what she watched
        await run.RunAsync(sat.AddMinutes(90), TimeSpan.FromSeconds(30));
        var beas = Assert.Single(await OutboxAsync(bea))!.AsObject();
        Assert.Contains($"/lot/{a1}", beas["meta"]!["cards"]!.AsArray().Select((c) => (string)c!["href"]!));
        Assert.Empty(await OutboxAsync(cal));
        Assert.Empty(await OutboxAsync(dee));

        // sent as the website sends it: the cards after the first paragraph, "See more you might like", our details and
        // the one-click unsubscribe
        var email = new FakeEmail();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(new FakeSms()).AddSingleton<IPush>(new FakePush())));
        await host.Services.GetRequiredService<Sender>().DrainAsync(max: 50_000, deadline: SenderTests.HoweverLong);
        var sent = Assert.Single(email.Batches.SelectMany((m) => m), (m) => m.To == amyEmail);
        Assert.Equal((string?)mail["title"], sent.Subject);
        Assert.Contains("See more you might like", sent.Html, StringComparison.Ordinal);
        Assert.Contains($"https://tyrebiter.com.au/lot/{a1}", sent.Html, StringComparison.Ordinal);
        Assert.Contains("Nobody paid to be in this email.", sent.Text, StringComparison.Ordinal);
        Assert.True(sent.Text.IndexOf($"/lot/{a1}", StringComparison.Ordinal) < sent.Text.IndexOf("Nobody paid", StringComparison.Ordinal));
        Assert.True(sent.Headers!.ContainsKey("List-Unsubscribe"));

        // the one-click link turns it off, and says so in the record
        var token = host.Services.GetRequiredService<SignedLinks>().Sign($"u:{amy}");
        using var anon = api.CreateClient();
        using var form = new FormUrlEncodedContent([KeyValuePair.Create("List-Unsubscribe", "One-Click")]);
        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsync(At($"/api/unsubscribe?t={Uri.EscapeDataString(token)}"), form)).StatusCode);
        Assert.False((bool)(await Json(await amyClient.GetAsync(At("/api/recently-viewed"))))["suggest_email"]!);
        Assert.Equal("suggestions:true:Listings you might like on Recently viewed, on the website | suggestions:false:the unsubscribe link in an email",
            await ConsentsAsync(amy));

        // Bea turns Listings you might like off: no more emails, though her tick stays as she left it
        await beaClient.PostAsJsonAsync(At("/api/recently-viewed"), new { op = "suggest", on = false });
        await run.RunAsync(sat.AddDays(7).AddMinutes(90), TimeSpan.FromSeconds(30));
        Assert.Single(await OutboxAsync(bea));
    }
}
