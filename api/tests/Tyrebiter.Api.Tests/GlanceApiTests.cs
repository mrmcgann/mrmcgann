using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What can be done from an alert itself (migration 174), as the pushes carry it to each kind of phone, and what a member
/// needs at a glance (/api/glance): the watch app's first page, the list on a watch face, and what the phone says about their
/// bids and listings.
/// </summary>
[Collection("api")]
public sealed class GlanceApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string first, string? name = null, bool ready = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Glance', mobile = $2, mobile_verified = true,
              authenticated_at = case when $4 then now() end, terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 174000:D6}", first, ready);
        if (name is not null) await api.Database.RunAsync("insert into member_names (user_id, name) values ($1, $2)", id, name);
        return id;
    }

    /// <summary>A private seller's part, live: an auction from $40 or a Buy Now only listing of five, closing in so many hours.</summary>
    private async Task<long> ListedAsync(Guid seller, string title, double hours, string method = "auction")
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, take, category, state, suburb, postcode, condition, method, start_price, buy_now_price, quantity,
              starts_at, ends_at, seller_id, run_days, end_hour, pickup, shipping, takes_offers)
            values ('live', $1, 'A long description that a watch has no room for.', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'used', $3, 40, case when $3 = 'buynow' then 40 end, case when $3 = 'buynow' then 5 else 1 end,
              now() - interval '1 day', now() + make_interval(mins => $4), $2, 7, 19, 'allowed', '[]'::jsonb, true)
            returning id
            """, title, seller, method, (int)(hours * 60)))!;
        await api.Database.RunAsync("update lots set fees = coalesce(fees, '{}'::jsonb) || '{\"pay_mode\":\"direct\"}'::jsonb where id = $1", lot);
        return lot;
    }

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(new Uri(path, UriKind.Relative)))!;

    private static async Task<JsonNode> Post(HttpClient client, string path, object body)
    {
        using var res = await client.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);
        var text = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"{path}: {text}");
        return JsonNode.Parse(text)!;
    }

    private static string Titles(JsonNode? list) => string.Join("|", list!.AsArray().Select((x) => (string?)x!["title"]));

    [Fact]
    public async Task EverythingAMemberNeedsInOneAnswer()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/glance", UriKind.Relative))).StatusCode);
        var sal = await MemberAsync("sal.glance@example.com", "Sal", "SalGlance");
        var (bo, cy) = (await MemberAsync("bo.glance@example.com", "Bo"), await MemberAsync("cy.glance@example.com", "Cy"));
        var (seller, buyer, other) = (api.MemberClient(sal), api.MemberClient(bo), api.MemberClient(cy));

        // nothing yet: their first name where they haven't chosen a member name, and nothing to do
        var g = await Get(buyer, "/api/glance");
        Assert.Equal($"{bo}|Bo||0|0|0|0|0|0|", $"{g["member"]!["id"]}|{g["member"]!["name"]}|{g["stop"]}|{g["unread"]}|{g["items"]!.AsArray().Count}|{g["questions"]!.AsArray().Count}|{g["offers"]!.AsArray().Count}|{g["notices"]!.AsArray().Count}|{g["selling"]!["live"]}|{g["selling"]!["next"]}");

        // four listings: one they'll be outbid on, one they watch, one they've offered on, and one they've nothing to do with
        var soon = await ListedAsync(sal, "Glance tail light", 2);
        var later = await ListedAsync(sal, "Glance wheel nuts", 30, "buynow");
        var offered = await ListedAsync(sal, "Glance bonnet struts", 60);
        await ListedAsync(sal, "Glance hub caps", 1);
        await Post(buyer, "/api/bid", new { lotId = soon, max = 50, ack = true, auto = false });
        await Post(other, "/api/bid", new { lotId = soon, max = 60, ack = true, auto = false });
        await Post(buyer, "/api/watch", new { lotId = later, on = true });
        await Post(buyer, "/api/price-offer", new { lotId = offered, op = "make", amount = 30, delivery = "pickup" });
        await Post(buyer, "/api/questions", new { lotId = soon, question = "Does it fit a VZ as well?" });

        g = await Get(buyer, "/api/glance");
        // closing soonest first, each with their side of it, and never the description
        Assert.Equal("Glance tail light|Glance wheel nuts|Glance bonnet struts", Titles(g["items"]));
        var first = g["items"]![0]!;
        Assert.Equal("50|60|false|false", $"{first["my_max"]!.GetValue<decimal>():0}|{first["current_bid"]!.GetValue<decimal>():0}|{first["my_auto"]}|{first["is_seller"]}".ToLowerInvariant());
        Assert.All(g["items"]!.AsArray(), (x) => Assert.False(x!.AsObject().ContainsKey("take")));
        Assert.Equal("open", (string?)g["items"]![2]!["price_offer"]!["status"]);
        // the alert that says they've been outbid can be bid on again from; it's the same on the notifications page
        var alert = g["notices"]!.AsArray().Single((x) => (string?)x!["kind"] == "outbid")!;
        Assert.Equal($$"""{"do":"again","lot":{{soon}}}""", alert["act"]!.ToJsonString().Replace(" ", "", StringComparison.Ordinal));
        Assert.Equal(1, (int)g["unread"]!);
        Assert.Equal(alert["act"]!.ToJsonString(), (await Get(buyer, "/api/notifications")).AsArray().Single((x) => (string?)x!["kind"] == "outbid")!["act"]!.ToJsonString());

        // the seller's: the question and the offer to answer, and how their listings are going
        g = await Get(seller, "/api/glance");
        Assert.Equal("SalGlance|4|1|Glance hub caps", $"{g["member"]!["name"]}|{g["selling"]!["live"]}|{g["selling"]!["bid_on"]}|{g["selling"]!["next"]!["title"]}");
        Assert.Equal("Does it fit a VZ as well?|Glance tail light", $"{g["questions"]!.AsArray().Single()!["question"]}|{g["questions"]![0]!["title"]}");
        Assert.Equal($"Glance bonnet struts|30|{offered}", $"{g["offers"]!.AsArray().Single()!["title"]}|{g["offers"]![0]!["amount"]!.GetValue<decimal>():0}|{g["offers"]![0]!["lot_id"]}");
        Assert.Equal("answer,offers", string.Join(",", g["notices"]!.AsArray().Select((x) => (string?)x!["act"]?["do"]).Where((x) => x is not null).Order(StringComparer.Ordinal)));
        Assert.Empty(g["items"]!.AsArray());

        // answered from the alert, it's gone from here
        await Post(seller, "/api/seller/questions", new { id = (string?)g["questions"]![0]!["id"], answer = "It does, yes." });
        await Post(seller, "/api/seller/price-offer", new { offerId = (long)g["offers"]![0]!["id"]!, op = "counter", amount = 36 });
        g = await Get(seller, "/api/glance");
        Assert.True(g["questions"]!.AsArray().Count == 0 && g["offers"]!.AsArray().Count == 0);
        // and the counter-offer is the buyer's to answer
        g = await Get(buyer, "/api/glance");
        Assert.Equal("countered", (string?)g["items"]![2]!["price_offer"]!["status"]);
        Assert.Contains(g["notices"]!.AsArray(), (x) => (string?)x!["act"]?["do"] == "counter" && (long)x["act"]!["lot"]! == offered);
    }

    [Fact]
    public async Task ItSaysWhatsLeftBeforeTheyCanBid()
    {
        var id = await MemberAsync("new.glance@example.com", "Nel", ready: false);
        var client = api.MemberClient(id);
        Assert.Equal("setup", (string?)(await Get(client, "/api/glance"))["stop"]);
        await api.Database.RunAsync("update profiles set authenticated_at = now(), terms_version = '2020-01-01' where id = $1", id);
        Assert.Equal("terms", (string?)(await Get(client, "/api/glance"))["stop"]);
        await api.Database.RunAsync("update profiles set terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1", id);
        Assert.Null((await Get(client, "/api/glance"))["stop"]);
        await api.Database.RunAsync("update profiles set suspended = true where id = $1", id);
        Assert.Equal("suspended", (string?)(await Get(client, "/api/glance"))["stop"]);
    }

    [Fact]
    public async Task OnlyTheClosingSoonestAreInIt()
    {
        var (seller, watcher) = (await MemberAsync("many.sells@example.com", "Mel"), await MemberAsync("many.watches@example.com", "Wim"));
        for (var n = 0; n < Endpoints.GlanceEndpoints.Listings + 3; n++)
        {
            var lot = await ListedAsync(seller, $"Glance bolt {n:00}", 100 - n);
            await api.Database.RunAsync("insert into watchlist (user_id, lot_id) values ($1, $2)", watcher, lot);
        }
        var items = (await Get(api.MemberClient(watcher), "/api/glance"))["items"]!.AsArray();
        Assert.Equal($"{Endpoints.GlanceEndpoints.Listings}|Glance bolt 32|Glance bolt 03", $"{items.Count}|{items[0]!["title"]}|{items[^1]!["title"]}");
    }

    [Fact]
    public void AnAlertThatCanBeAnsweredCarriesItsButton()
    {
        PushMessage To(string service, string kind, string? act) =>
            new(7, "token", service, kind, "You've been outbid on the Hilux", "It's now at $520.", "/lot/12", 3, act is null ? null : JsonNode.Parse(act)!.AsObject());

        // Apple: the app's own category for it, and which listing
        var apple = ApplePush.Payload(To("apns", "outbid", """{"do":"again","lot":12}"""));
        Assert.Equal("again|12|You've been outbid on the Hilux|3|/lot/12", $"{apple["aps"]!["category"]}|{apple["act"]!["lot"]}|{apple["aps"]!["alert"]!["title"]}|{apple["aps"]!["badge"]}|{apple["link"]}");
        var plain = ApplePush.Payload(To("apns", "won", null));
        Assert.False(plain["aps"]!.AsObject().ContainsKey("category") || plain.ContainsKey("act"));

        // Google: data alone, every value as text, and at once: the app draws it, since Android's own drawing has nowhere for a button
        var google = GooglePush.Message(To("fcm", "question", """{"do":"answer","question":"0b0f"}"""))["message"]!;
        Assert.Null(google["notification"]);
        Assert.Equal("HIGH", (string?)google["android"]!["priority"]);
        Assert.Null(google["android"]!["notification"]);
        Assert.Equal("You've been outbid on the Hilux|It's now at $520.|/lot/12|question|updates|3|{\"do\":\"answer\",\"question\":\"0b0f\"}",
            $"{google["data"]!["title"]}|{google["data"]!["body"]}|{google["data"]!["link"]}|{google["data"]!["kind"]}|{google["data"]!["channel"]}|{google["data"]!["unread"]}|{google["data"]!["act"]}");
        Assert.All(google["data"]!.AsObject(), (x) => Assert.Equal(System.Text.Json.JsonValueKind.String, x.Value!.GetValueKind()));
        // a question or a chat's message is answered while it's fresh, so it doesn't wait for the phone to wake
        Assert.True(To("apns", "chat", """{"do":"reply","chat":5}""").Urgent);
        Assert.False(To("apns", "chat", null).Urgent);
        // one without a button goes as it always has
        var before = GooglePush.Message(To("fcm", "won", null))["message"]!;
        Assert.Equal("You've been outbid on the Hilux|updates|3", $"{before["notification"]!["title"]}|{before["android"]!["notification"]!["channel_id"]}|{before["android"]!["notification"]!["notification_count"]}");
    }
}
