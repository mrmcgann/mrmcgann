using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Bidding, buying, questions, feedback, member names, saved searches, push, alerts and the small public reads, against
/// the real database. The listings these tests trade are their own (aircraft, closing in 20 days), so the seed's
/// listings and counts other tests read never change.
/// </summary>
[Collection("api")]
public sealed class TradeApiTests(ApiFactory api)
{
    private static int mobiles;

    /// <summary>A member who can bid: details done, mobile checked, the current Terms, and (unless not) authenticated by a top-up.</summary>
    private async Task<Guid> MemberAsync(string email, bool authenticated = true)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Tia', last_name = 'Trader', mobile = $2, mobile_verified = true,
              authenticated_at = case when $3 then now() end, terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 500000:D6}", authenticated);
        return id;
    }

    private async Task<long> ListingAsync(string title, decimal? buyNow = null, Guid? seller = null) => (long)(await api.Database.RunAsync("""
        insert into lots (status, title, category, state, start_price, buy_now_price, starts_at, ends_at, seller_id)
        values ('live', $1, 'aircraft', 'QLD', 100, $2, now() - interval '1 hour', now() + interval '20 days', $3) returning id
        """, title, buyNow, seller))!;

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Send(HttpClient client, HttpMethod method, string path, object? body = null) =>
        client.SendAsync(new HttpRequestMessage(method, new Uri(path, UriKind.Relative)) { Content = body is null ? null : JsonContent.Create(body) });

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    /// <summary>
    /// the reference site's rules (migration 152): a bid in the last 2 minutes adds 2 minutes to the close, a maximum at or below a
    /// reserve that isn't met goes in in full, and Buy Now goes from the live price once bidding meets it.
    /// </summary>
    [Fact]
    public async Task ALateBidAddsTwoMinutesAndAMaximumBelowTheReserveGoesInInFull()
    {
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, buy_now_price, has_reserve, reserve_met, starts_at, ends_at)
            values ('live', 'Test Jabiru J160', 'aircraft', 'QLD', 100, 5000, true, false, now() - interval '1 hour', now() + interval '90 seconds') returning id
            """))!;
        await api.Database.RunAsync("insert into lot_private (lot_id, reserve_price) values ($1, 2000)", lot);
        var close = (DateTime)(await api.Database.RunAsync("select ends_at from lots where id = $1", lot))!;
        var amy = api.MemberClient(await MemberAsync("amy.late@example.com"));

        var res = await Send(amy, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 1500 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Json(res);
        Assert.Equal("leading", (string?)body["status"]);
        Assert.Equal(1500m, (decimal)body["current_bid"]!);
        Assert.False((bool)body["reserve_met"]!);
        Assert.True((bool)body["extended"]!);
        Assert.Equal(close.AddMinutes(2), (DateTime)(await api.Database.RunAsync("select ends_at from lots where id = $1", lot))!);

        // above the reserve: at the reserve, which is met, so Buy Now has gone; over 2 minutes left, so the close stays
        var ben = api.MemberClient(await MemberAsync("ben.late@example.com"));
        var before = (long)body["live"]!["rev"]!;
        body = await Json(await Send(ben, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 2600 }));
        Assert.Equal(2000m, (decimal)body["current_bid"]!);
        Assert.True((bool)body["reserve_met"]!);
        Assert.False((bool)body["extended"]!);
        var live = JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri($"/api/lots/{lot}/live", UriKind.Relative)))!;
        Assert.Equal(2000m, (decimal)live["current_bid"]!);
        Assert.True((bool)live["reserve_met"]!);
        Assert.Null(live["buy_now_price"]);
        // the answer carries the listing as the bid left it, the same copy (by its change number) as everyone's
        Assert.True((long)live["rev"]! > before);
        foreach (var key in new[] { "rev", "current_bid", "bid_count", "leader", "ends_at", "reserve_met", "buy_now_price", "bids" })
            Assert.True(JsonNode.DeepEquals(live[key], body["live"]![key]), key);
        res = await Send(amy, HttpMethod.Post, "/api/buy-now", new { lotId = lot });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Buy Now is no longer available on this listing.", await ErrorOf(res));

        // withdrawn: the first bidder in front again at their whole maximum, the reserve unmet and Buy Now back, said at once
        body = await Json(await Send(ben, HttpMethod.Delete, "/api/bid", new { lotId = lot }));
        Assert.True((bool)body["ok"]!);
        Assert.Equal(1500m, (decimal)body["live"]!["current_bid"]!);
        Assert.False((bool)body["live"]!["reserve_met"]!);
        Assert.Equal(5000m, (decimal)body["live"]!["buy_now_price"]!);
        Assert.True((long)body["live"]!["rev"]! > (long)live["rev"]!);

        // the settings and the legal copy the API serves say 2 minutes too
        Assert.Contains("A bid in the last 2 minutes moves the close 2 minutes later", await api.CreateClient().GetStringAsync(new Uri("/api/legal/terms", UriKind.Relative)), StringComparison.Ordinal);
    }

    /// <summary>A plain bid (migration 154) goes in in full, up to a limit; an auto-bid only as far as it takes, whatever its maximum.</summary>
    [Fact]
    public async Task APlainBidGoesInInFullUpToALimitAndAnAutoBidOnlyAsFarAsItTakes()
    {
        var lot = await ListingAsync("Test Foxcon Terrier");
        var amy = api.MemberClient(await MemberAsync("amy.plain@example.com"));
        var ben = api.MemberClient(await MemberAsync("ben.plain@example.com"));
        async Task<(HttpResponseMessage Res, JsonNode Body)> Bid(HttpClient who, object body)
        {
            var res = await Send(who, HttpMethod.Post, "/api/bid", body);
            return (res, res.IsSuccessStatusCode ? await Json(res) : JsonNode.Parse("{}")!);
        }

        var (res, body) = await Bid(amy, new { lotId = lot, max = 500, auto = false });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("leading", (string?)body["status"]);
        Assert.False((bool)body["auto"]!);
        Assert.Equal(500m, (decimal)body["current_bid"]!);
        Assert.Equal(500m, (decimal)body["live"]!["current_bid"]!);
        var me = JsonNode.Parse(await amy.GetStringAsync(new Uri($"/api/lots/{lot}/me", UriKind.Relative)))!["state"]!;
        Assert.Equal(500m, (decimal)me["my_max"]!);
        Assert.False((bool)me["my_auto"]!);

        // at $500, nobody bids $50,000: ten times the price now is the most a plain bid can be
        (res, _) = await Bid(ben, new { lotId = lot, max = 50000, auto = false });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("The most you can bid right now is $5,000. To go higher, set an auto-bid.", await ErrorOf(res));
        (res, _) = await Bid(amy, new { lotId = lot, max = 700, auto = false });
        Assert.Equal("You're already in front. To stay there, set an auto-bid.", await ErrorOf(res));

        // an auto-bid has no limit: it's a step above, and their side of it says it's a maximum
        (_, body) = await Bid(ben, new { lotId = lot, max = 50000, auto = true });
        Assert.True((bool)body["auto"]!);
        Assert.Equal(505m, (decimal)body["current_bid"]!);
        var watching = JsonNode.Parse(await ben.GetStringAsync(new Uri("/api/watchlist", UriKind.Relative)))!["items"]!.AsArray().Single((x) => (long)x!["id"]! == lot)!;
        Assert.Equal(50000m, (decimal)watching["my_max"]!);
        Assert.True((bool)watching["my_auto"]!);

        // lowered while they lead, but never below what they've bid
        (_, body) = await Bid(ben, new { lotId = lot, max = 5000, auto = true });
        Assert.Equal(505m, (decimal)body["current_bid"]!);
        Assert.Equal(5000m, (decimal)body["max"]!);
        (res, _) = await Bid(ben, new { lotId = lot, max = 100, auto = true });
        Assert.Equal("You've bid $505 already, so your maximum can't be lower than that.", await ErrorOf(res));

        // a plain bid under it: in, and answered; only exactly false is a plain bid (a caller that doesn't say sets a maximum)
        (_, body) = await Bid(amy, new { lotId = lot, max = 600, auto = false });
        Assert.Equal("outbid", (string?)body["status"]);
        Assert.Equal(605m, (decimal)body["current_bid"]!);
        (_, body) = await Bid(amy, new { lotId = lot, max = 6000, auto = "false" });
        Assert.Equal("leading", (string?)body["status"]);
        Assert.True((bool)body["auto"]!);
        Assert.Equal(5050m, (decimal)body["current_bid"]!);
    }

    [Fact]
    public async Task BiddingAsTheWebsiteDoes()
    {
        var lot = await ListingAsync("Test Cessna 172");
        var anon = api.CreateClient();
        var res = await Send(anon, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 200 });
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Equal("Log in to bid.", await ErrorOf(res));

        var tia = await MemberAsync("tia.bids@example.com");
        var tiaClient = api.MemberClient(tia);
        res = await Send(tiaClient, HttpMethod.Post, "/api/bid", new { lotId = lot, max = "lots" });
        Assert.Equal("Enter a whole-dollar amount.", await ErrorOf(res));
        res = await Send(tiaClient, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 0.4 });
        Assert.Equal("Enter a whole-dollar amount.", await ErrorOf(res));

        // not authenticated (no top-up yet): the engine's words
        var nate = api.MemberClient(await MemberAsync("nate@example.com", authenticated: false));
        res = await Send(nate, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 300 });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(Words("not_authenticated"), await ErrorOf(res));

        // a bid in dollars and cents is rounded the way the website rounds (Math.round)
        res = await Send(tiaClient, HttpMethod.Post, "/api/bid", new { lotId = lot.ToString(CultureInfo.InvariantCulture), max = 600.5 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(601m, (decimal)(await api.Database.RunAsync("select max_amount from max_bids where lot_id = $1 and bidder_id = $2", lot, tia))!);

        var tom = await MemberAsync("tom.bids@example.com");
        res = await Send(api.MemberClient(tom), HttpMethod.Post, "/api/bid", new { lotId = lot, max = 900 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        // (somebody else was outbid, and never who: migration 177)
        var toms = await Json(res);
        Assert.True((bool)toms["told"]!);
        Assert.DoesNotContain(tia.ToString(), toms.ToJsonString(), StringComparison.Ordinal);

        // the history shows made-up names only, kept at the edge for two seconds
        var history = await anon.GetAsync(new Uri($"/api/lots/{lot}/history", UriKind.Relative));
        Assert.Contains("s-maxage=2", history.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        var rows = JsonNode.Parse(await history.Content.ReadAsStringAsync())!.AsArray();
        Assert.NotEmpty(rows);
        Assert.All(rows, (r) =>
        {
            Assert.Equal(["amount", "bidder_mask", "bidder_tag", "created_at", "is_auto"], r!.AsObject().Select((kv) => kv.Key).Order(StringComparer.Ordinal));
            Assert.DoesNotContain(tia.ToString(), r.ToJsonString(), StringComparison.Ordinal);
        });

        // their own position on it, and none for the public
        Assert.Equal("{\"state\":null}", await anon.GetStringAsync(new Uri($"/api/lots/{lot}/me", UriKind.Relative)));
        var state = (await Json(await api.MemberClient(tom).GetAsync(new Uri($"/api/lots/{lot}/me", UriKind.Relative))))["state"];
        Assert.NotNull(state);

        // withdrawing before the close
        res = await Send(api.MemberClient(tom), HttpMethod.Delete, "/api/bid", new { lotId = lot });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["ok"]!);
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from max_bids where lot_id = $1 and bidder_id = $2", lot, tom))!);

        // outdated Terms: 409, so the apps ask them to accept the new ones
        await api.Database.RunAsync("update profiles set terms_version = 'old' where id = $1", tia);
        res = await Send(tiaClient, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 2000 });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        res = await Send(tiaClient, HttpMethod.Post, "/api/terms/accept");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var version = (string?)(await api.Database.RunAsync("select value->>'buyer_version' from settings where key = 'terms'"));
        Assert.Equal(version, (string?)(await Json(res))["version"]);
        Assert.Equal(version, (string?)(await api.Database.RunAsync("select terms_version from profiles where id = $1", tia)));
        res = await Send(tiaClient, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 2000 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    [Fact]
    public async Task BuyNowThenPayTheSellerThenFeedback()
    {
        var seller = await MemberAsync("sam.sells@example.com");
        var lot = await ListingAsync("Test Piper Cub", 45000m, seller);
        var bea = await MemberAsync("bea.buys@example.com");
        var client = api.MemberClient(bea);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(api.CreateClient(), HttpMethod.Post, "/api/buy-now", new { lotId = lot })).StatusCode);

        var res = await Send(client, HttpMethod.Post, "/api/buy-now", new { lotId = lot });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var invoice = (string)(await Json(res))["invoiceId"]!;
        // a marketplace sale: waiting for the buyer to pay the seller, and the buyer told how, in the website's words
        Assert.Equal("deposit_paid", (string?)(await api.Database.RunAsync("select status::text from invoices where id = $1::uuid", invoice)));
        var due = (DateTime?)(await api.Database.RunAsync("select due_at from invoices where id = $1::uuid", invoice));
        var told = (string?)(await api.Database.RunAsync("select body from notifications where user_id = $1 and kind = 'won' and title = 'You won the Test Piper Cub'", bea));
        // and no tax invoice of ours attached: nothing of the price passes through us. The email (only) carries the seller's
        // name, mobile and email, and a reply goes straight to them (migration 64: the reference site's sale emails)
        var wonMeta = JsonNode.Parse((string?)(await api.Database.RunAsync("select meta::text from outbox where user_id = $1 and kind = 'won' and channel = 'email'", bea)) ?? "{}")!.AsObject();
        Assert.Null(wonMeta["invoice_id"]);
        Assert.Equal("sam.sells@example.com", (string?)wonMeta["reply_to"]);
        Assert.StartsWith("The seller, to sort out the payment and the pick-up or delivery:\nTia Trader\nMobile: 0477 ", (string?)wonMeta["email_extra"], StringComparison.Ordinal);
        Assert.EndsWith("\nEmail: sam.sells@example.com\nReply to this email and it goes straight to them.", (string?)wonMeta["email_extra"], StringComparison.Ordinal);
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from outbox where user_id = $1 and channel = 'sms'", bea))!);
        // a listing that can only be picked up: that's how they get it (migration 90), so the line says what to pay
        Assert.Equal("pickup", (string?)(await api.Database.RunAsync("select delivery->>'kind' from invoices where id = $1::uuid", invoice)));
        Assert.Equal(Wording.Words.BuyerWonDirectLine("Test Piper Cub", 45000, due is null ? null : new DateTimeOffset(DateTime.SpecifyKind(due.Value, DateTimeKind.Utc)), "pickup", 0), told);
        res = await Send(client, HttpMethod.Post, "/api/buy-now", new { lotId = lot });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);

        // "I've paid the seller": once, then nothing more to do; nobody else's purchase
        res = await Send(client, HttpMethod.Post, "/api/purchase", new { invoiceId = invoice });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.NotNull(await api.Database.RunAsync("select buyer_says_paid_at from invoices where id = $1::uuid", invoice));
        res = await Send(api.MemberClient(seller), HttpMethod.Post, "/api/purchase", new { invoiceId = invoice });
        Assert.Equal(Words("not_found"), await ErrorOf(res));
        res = await Send(client, HttpMethod.Post, "/api/purchase", new { invoiceId = "" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);

        // what the buyer has bought, and what we've told them: their own only
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/purchases", UriKind.Relative))).StatusCode);
        res = await client.GetAsync(new Uri("/api/purchases", UriKind.Relative));
        Assert.True(res.Headers.CacheControl!.Private);
        var bought = JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsArray();
        var mine = Assert.Single(bought)!;
        Assert.Equal(invoice, (string?)mine["id"]);
        Assert.Equal("Test Piper Cub", (string?)mine["lots"]!["title"]);
        Assert.Equal("direct", (string?)mine["pay_method"]);
        Assert.NotNull(mine["buyer_says_paid_at"]);
        Assert.Empty(JsonNode.Parse(await (await api.MemberClient(seller).GetAsync(new Uri("/api/purchases", UriKind.Relative))).Content.ReadAsStringAsync())!.AsArray());
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/notifications", UriKind.Relative))).StatusCode);
        var notes = JsonNode.Parse(await (await client.GetAsync(new Uri("/api/notifications", UriKind.Relative))).Content.ReadAsStringAsync())!.AsArray();
        Assert.Contains(notes, (n) => (string?)n!["title"] == "You won the Test Piper Cub" && (string?)n["kind"] == "won");
        Assert.DoesNotContain(JsonNode.Parse(await (await api.MemberClient(seller).GetAsync(new Uri("/api/notifications", UriKind.Relative))).Content.ReadAsStringAsync())!.AsArray(),
            (n) => (string?)n!["title"] == "You won the Test Piper Cub");

        // feedback: the checks first, then the database's
        Assert.Equal("Nothing to do.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/feedback", new { })));
        Assert.Equal("Choose positive, neutral or negative.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "great", comment = "Smooth trade" })));
        Assert.Equal("No phone numbers, emails or websites.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "positive", comment = "call 0412 345 678" })));
        res = await Send(client, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "positive", comment = "Smooth trade, would buy again" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var feedback = (long)(await api.Database.RunAsync("select id from member_feedback where invoice_id = $1::uuid and from_id = $2", invoice, bea))!;
        var sellerClient = api.MemberClient(seller);
        Assert.Equal("Write a short reply.", await ErrorOf(await Send(sellerClient, HttpMethod.Post, "/api/feedback", new { id = feedback, reply = "ok" })));
        res = await Send(sellerClient, HttpMethod.Post, "/api/feedback", new { id = feedback, reply = "Thanks, enjoy flying it" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("Tell us which rule it breaks, and why.", await ErrorOf(await Send(sellerClient, HttpMethod.Post, "/api/feedback", new { id = feedback, report = "rude" })));
        // only feedback about you can be reported
        res = await Send(client, HttpMethod.Post, "/api/feedback", new { id = feedback, report = "It is about me, not the plane" });
        Assert.Equal(ErrorWords.Feedback("not_found"), await ErrorOf(res));
        res = await Send(sellerClient, HttpMethod.Post, "/api/feedback", new { id = feedback, report = "It names me and breaks the rules" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.NotNull(await api.Database.RunAsync("select reported_at from member_feedback where id = $1", feedback));
    }

    /// <summary>
    /// A business's feedback words (migration 117): the feedback it leaves for its buyer and its reply to its buyer's
    /// feedback show on its public page, so they never say buyers have no refunds, returns, warranty or guarantees, or that
    /// it's sold as is ("no refunds for change of mind" is fine), in the database's words. A buyer's is never checked.
    /// </summary>
    [Fact]
    public async Task ABusinessNeverSaysItsBuyersHaveNoRightsInItsFeedback()
    {
        var seller = await MemberAsync("tess.trades@example.com");
        await api.Database.RunAsync("update profiles set company_name = 'Tess Aviation Pty Ltd' where id = $1", seller);
        var lot = await ListingAsync("Test Cessna 152", 38000m, seller);
        Assert.Equal("business", (string?)await api.Database.RunAsync("select seller_type from lots where id = $1", lot));
        var buyer = await MemberAsync("ben.buys@example.com");
        var ben = api.MemberClient(buyer);
        var invoice = (string)(await Json(await Send(ben, HttpMethod.Post, "/api/buy-now", new { lotId = lot })))["invoiceId"]!;
        var res = await Send(ben, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "negative", comment = "Radio faulty and they said no refunds, sold as is" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var feedback = (long)(await api.Database.RunAsync("select id from member_feedback where invoice_id = $1::uuid and from_id = $2", invoice, buyer))!;

        var tess = api.MemberClient(seller);
        Assert.Equal(ListItem.StoreRights("feedbackReply"), await ErrorOf(await Send(tess, HttpMethod.Post, "/api/feedback", new { id = feedback, reply = "It was sold as is, no refunds." })));
        Assert.True((bool)(await api.Database.RunAsync("select reply is null from member_feedback where id = $1", feedback))!);
        res = await Send(tess, HttpMethod.Post, "/api/feedback", new { id = feedback, reply = "We tested the radio before it went, and we've offered to repair it." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(ListItem.StoreRights("feedback"),
            await ErrorOf(await Send(tess, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "positive", comment = "Paid quickly. Sold as is, no warranty." })));
        res = await Send(tess, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "positive", comment = "Paid quickly. No refunds for change of mind, as agreed." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    [Fact]
    public async Task TheWatchlistAPurchaseAndAMembersProfile()
    {
        var seller = await MemberAsync("wanda.wings@example.com");
        var sellerClient = api.MemberClient(seller);
        Assert.Equal(HttpStatusCode.OK, (await Send(sellerClient, HttpMethod.Post, "/api/member-name", new { name = "wanda_wings" })).StatusCode);
        var watched = await ListingAsync("Test Auster J5", seller: seller);
        var bidOn = await ListingAsync("Test Tiger Moth", seller: seller);
        var bought = await ListingAsync("Test Gipsy Moth", 52000m, seller);
        var ben = await MemberAsync("ben.watches@example.com");
        var client = api.MemberClient(ben);

        // a watch with a private note: trimmed, cut at 500 without splitting a character, nothing at all clears it
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched, on = true })).StatusCode);
        Assert.Equal("A note is words.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched, note = 5 })));
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched, note = new string('a', 499) + "\U0001F697" })).StatusCode);
        Assert.Equal(499, (int)(await api.Database.RunAsync("select length(note) from watchlist where user_id = $1 and lot_id = $2", ben, watched))!);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched, note = "   " })).StatusCode);
        Assert.True((bool)(await api.Database.RunAsync("select note is null from watchlist where user_id = $1 and lot_id = $2", ben, watched))!);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched, note = "  Ask about the radio  " })).StatusCode);
        Assert.Equal("Nothing to change.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/watch", new { lotId = watched })));
        // a bid on another, no longer watched: it stays on the watchlist as something they've bid on
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/bid", new { lotId = bidOn, max = 500 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = bidOn, on = false })).StatusCode);
        // a third watched, then bought: its purchase goes with it
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/watch", new { lotId = bought, on = true })).StatusCode);
        var invoice = (string)(await Json(await Send(client, HttpMethod.Post, "/api/buy-now", new { lotId = bought })))["invoiceId"]!;
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/saved-searches", new { query = new { cat = "aircraft" } })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/favourites", new { name = "wanda_wings", on = true })).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/watchlist", UriKind.Relative))).StatusCode);
        var res = await client.GetAsync(new Uri("/api/watchlist", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.Private);
        var list = await Json(res);
        JsonNode Item(long id) => list["items"]!.AsArray().Single((i) => (long)i!["id"]! == id)!;
        Assert.Equal(3, list["items"]!.AsArray().Count);
        Assert.True((bool)Item(watched)["watched"]!);
        Assert.Equal("Ask about the radio", (string?)Item(watched)["note"]);
        Assert.Null(Item(watched)["my_max"]);
        Assert.False((bool)Item(watched)["is_seller"]!);
        Assert.Equal("Test Auster J5", (string?)Item(watched)["title"]);
        Assert.False((bool)Item(bidOn)["watched"]!);
        Assert.Equal(500m, (decimal)Item(bidOn)["my_max"]!);
        Assert.NotNull(Item(bidOn)["mask"]);
        Assert.Equal((string?)Item(bidOn)["mask"], (string?)Item(bidOn)["leader"]);
        Assert.Equal("sold", (string?)Item(bought)["status"]);
        Assert.Equal(invoice, (string?)Item(bought)["invoice_id"]);
        Assert.Null(Item(watched)["invoice_id"]);
        Assert.Equal("Aircraft", (string?)Assert.Single(list["searches"]!.AsArray())!["label"]);
        Assert.Equal("wanda_wings", (string?)Assert.Single(list["sellers"]!.AsArray())!["name"]);
        // nobody else's
        var other = await Json(await api.MemberClient(seller).GetAsync(new Uri("/api/watchlist", UriKind.Relative)));
        Assert.Empty(other["items"]!.AsArray());
        Assert.Empty(other["sellers"]!.AsArray());

        // the purchase: the buyer's own, with the seller's details and the feedback both ways
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative))).StatusCode);
        res = await client.GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.Private);
        var purchase = await Json(res);
        Assert.Equal("deposit_paid", (string?)purchase["purchase"]!["status"]);
        Assert.Equal("direct", (string?)purchase["purchase"]!["pay_method"]);
        Assert.Equal(52000m, (decimal)purchase["purchase"]!["price"]!);
        Assert.Equal((string?)(await api.Database.RunAsync("select ref from invoices where id = $1::uuid", invoice)), (string?)purchase["purchase"]!["ref"]);
        Assert.Equal("Test Gipsy Moth", (string?)purchase["lot"]!["title"]);
        Assert.Equal("Tia Trader", (string?)purchase["contacts"]!["seller"]!["name"]);
        Assert.Null(purchase["contacts"]!["pickup"]);
        Assert.Equal("buyer", (string?)purchase["feedback"]!["role"]);
        Assert.Null(purchase["feedback"]!["mine"]);
        res = await sellerClient.GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("We couldn't find that purchase.", await ErrorOf(res));
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(new Uri($"/api/purchases/{Guid.NewGuid()}", UriKind.Relative))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/member-name", new { name = "ben_buys" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/feedback", new { invoiceId = invoice, rating = "positive", comment = "Lovely old plane, easy trade" })).StatusCode);
        purchase = await Json(await client.GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative)));
        Assert.Equal("positive", (string?)purchase["feedback"]!["mine"]!["rating"]);

        // the seller's profile, for anyone: their feedback and what they're selling now, kept out of search engines
        res = await api.CreateClient().GetAsync(new Uri("/api/members/wanda_wings", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.Public);
        Assert.Equal("noindex", res.Headers.GetValues("X-Robots-Tag").Single());
        var member = await Json(res);
        Assert.Equal("wanda_wings", (string?)member["name"]);
        Assert.Equal(1, (int)member["summary"]!["positive"]!);
        var said = Assert.Single(member["feedback"]!.AsArray())!;
        Assert.Equal("Lovely old plane, easy trade", (string?)said["comment"]);
        // the person who left it, half hidden (maskMemberName)
        Assert.Equal("be***s", (string?)said["from_name"]);
        var selling = member["lots"]!.AsArray().Select((l) => (long)l!["id"]!).ToList();
        Assert.Contains(watched, selling);
        Assert.Contains(bidOn, selling);
        Assert.DoesNotContain(bought, selling);
        Assert.Null(member["lots"]![0]!["reserve_price"]);
        Assert.Empty((await Json(await api.CreateClient().GetAsync(new Uri("/api/members/wanda_wings?page=2", UriKind.Relative))))["feedback"]!.AsArray());
        res = await api.CreateClient().GetAsync(new Uri("/api/members/nobody_at_all", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal("We couldn't find that member.", await ErrorOf(res));
    }

    [Fact]
    public async Task QuestionsGoToTheSeller()
    {
        var lot = await ListingAsync("Test Jabiru J230");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(api.CreateClient(), HttpMethod.Post, "/api/questions", new { lotId = lot, question = "Is the logbook up to date?" })).StatusCode);
        var nate = api.MemberClient(await MemberAsync("nate.asks@example.com", authenticated: false));
        var res = await Send(nate, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "Is the logbook up to date?" });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal(Words("not_authenticated"), await ErrorOf(res));

        var amy = await MemberAsync("amy.asks@example.com");
        var client = api.MemberClient(amy);
        Assert.Equal("Please write a little more.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "  Why?  " })));
        res = await Send(client, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "Call me on 0412345678 about it" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(Words("no_contact_details:a question can't include a phone number, email or website"), await ErrorOf(res));
        res = await Send(client, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "  Is the logbook up to date?  " });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await Json(res);
        Assert.True((bool)body["ok"]! && (bool)body["toSeller"]!);
        Assert.Equal("Is the logbook up to date?", (string?)(await api.Database.RunAsync("select question from lot_questions where lot_id = $1 and user_id = $2", lot, amy)));
    }

    [Fact]
    public async Task AnAskingPriceListingIsContactedNotBought()
    {
        // an asking-price listing (migration 64): the seller's number to signed-in members, "Email the seller", no bidding,
        // and the seller takes it down once it's sold
        var seller = await MemberAsync("sam.asks@example.com");
        var mobile = (string?)await api.Database.RunAsync("select mobile from profiles where id = $1", seller);
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, method, asking_price, near_offer, starts_at, ends_at, seller_id)
            values ('live', 'Test Cessna 172', 'aircraft', 'QLD', 'classified', 85000, true, now() - interval '1 hour', now() + interval '89 days', $1) returning id
            """, seller))!;
        Assert.Equal("85000|t|85000.00", (string?)await api.Database.RunAsync("select concat_ws('|', asking_price::int, near_offer, start_price) from lots where id = $1", lot));
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(new Uri($"/api/lots/{lot}/phone", UriKind.Relative))).StatusCode);
        var buyer = await MemberAsync("bo.asks@example.com");
        var client = api.MemberClient(buyer);
        var res = await client.GetAsync(new Uri($"/api/lots/{lot}/phone", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var phone = await Json(res);
        Assert.Equal(Wording.Words.PhoneShown(mobile!), (string?)phone["phone"]);
        Assert.Equal("+61" + mobile![1..], (string?)phone["tel"]);
        Assert.Contains("private", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        // never in the listing itself
        var listing = await anon.GetStringAsync(new Uri($"/api/lots/{lot}", UriKind.Relative));
        Assert.DoesNotContain(mobile!, listing, StringComparison.Ordinal);
        Assert.Contains("\"method\":\"classified\"", listing, StringComparison.Ordinal);

        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(anon, HttpMethod.Post, $"/api/lots/{lot}/enquiry", new { message = "Is it still for sale?" })).StatusCode);
        Assert.Equal(Words("enquiry_short:write a little more (at least 10 characters)"), await ErrorOf(await Send(client, HttpMethod.Post, $"/api/lots/{lot}/enquiry", new { message = "Hi" })));
        res = await Send(client, HttpMethod.Post, $"/api/lots/{lot}/enquiry", new { message = "Is it still for sale? Could I see it Saturday?" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("bo.asks@example.com|seller", (string?)await api.Database.RunAsync("""
            select concat_ws('|', o.meta->>'reply_to', o.kind) from outbox o where o.user_id = $1 and o.channel = 'email' and o.title = 'Message about your Test Cessna 172'
            """, seller));
        // nobody bids
        res = await Send(client, HttpMethod.Post, "/api/bid", new { lotId = lot, max = 90000 });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        // the seller marks it sold: it comes down, and its number with it
        var sellerClient = api.MemberClient(seller);
        Assert.Equal(HttpStatusCode.OK, (await Send(sellerClient, HttpMethod.Post, "/api/seller/sale", new { action = "end", lotId = lot, reason = "sold" })).StatusCode);
        Assert.Equal("cancelled", (string?)await api.Database.RunAsync("select status from lots where id = $1", lot));
        res = await client.GetAsync(new Uri($"/api/lots/{lot}/phone", UriKind.Relative));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(Words("phone_hidden:the seller's number isn't shown on this listing. Email them instead"), await ErrorOf(res));
        var mine = JsonNode.Parse(await sellerClient.GetStringAsync(new Uri("/api/seller/listings", UriKind.Relative)))!["listings"]!.AsArray();
        Assert.Equal("sold", (string?)mine.Single((x) => (long)x!["id"]! == lot)!["ended"]);
    }

    [Fact]
    public async Task MemberNames()
    {
        var client = api.MemberClient(await MemberAsync("mel.names@example.com"));
        Assert.Equal(Wording.Words.MemberNameProblem("x!"), await ErrorOf(await Send(client, HttpMethod.Post, "/api/member-name", new { name = "x!" })));
        Assert.Equal("That name is kept for Tyrebiter's own team.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/member-name", new { name = "tyrebiter_help" })));
        var res = await Send(client, HttpMethod.Post, "/api/member-name", new { name = "  mel_flies  " });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("mel_flies", (string?)(await Json(res))["name"]);
        // once every 30 days: the database says no, in the feedback words
        res = await Send(client, HttpMethod.Post, "/api/member-name", new { name = "mel_flies_2" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Feedback("name_recent:you can change your member name once every 30 days"), await ErrorOf(res));
    }

    [Fact]
    public async Task SavedSearchesAreNamedFromTheirFilters()
    {
        var id = await MemberAsync("sue.searches@example.com");
        var client = api.MemberClient(id);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(api.CreateClient(), HttpMethod.Post, "/api/saved-searches", new { query = new { cat = "cars" } })).StatusCode);
        var res = await Send(client, HttpMethod.Post, "/api/saved-searches", new { label = "mine", query = new { cat = "cars", make = "Toyota", max = 30000, sort = "ending", evil = "1" } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var row = JsonNode.Parse((string)(await api.Database.RunAsync("select jsonb_build_object('label', label, 'query', query, 'notified', last_notified_at is not null)::text from saved_searches where user_id = $1", id))!)!;
        Assert.Equal("Toyota · Cars · Under $30,000", (string?)row["label"]);
        Assert.Equal("""{"cat":"cars","max":"30000","make":"Toyota"}""", row["query"]!.ToJsonString());
        Assert.True((bool)row["notified"]!);
        await Send(client, HttpMethod.Post, "/api/saved-searches", new { label = "Everything I like", query = new { } });
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from saved_searches where user_id = $1 and label = 'Everything I like'", id))!);

        var saved = (Guid)(await api.Database.RunAsync("select id from saved_searches where user_id = $1 and label like 'Toyota%'", id))!;
        // nobody else's
        await Send(api.MemberClient(await MemberAsync("sid.other@example.com")), HttpMethod.Delete, "/api/saved-searches", new { id = saved });
        Assert.Equal(2L, (long)(await api.Database.RunAsync("select count(*) from saved_searches where user_id = $1", id))!);
        res = await Send(client, HttpMethod.Delete, "/api/saved-searches", new { id = saved });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from saved_searches where user_id = $1", id))!);

        // 50 at most
        await api.Database.RunAsync("insert into saved_searches (user_id, label) select $1, 'n' || g from generate_series(1, 49) g", id);
        Assert.Equal("You can save up to 50 searches. Delete one first.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/saved-searches", new { query = new { cat = "boats" } })));
    }

    [Fact]
    public async Task PushTokensForTheApps()
    {
        var id = await MemberAsync("pat.push@example.com");
        var client = api.MemberClient(id);
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = "abc", platform = "ios" })));
        const string token = "ExponentPushToken[abcdefghij_1234]";
        Assert.Equal("Unknown platform.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token, platform = "windows" })));
        var res = await Send(client, HttpMethod.Post, "/api/push", new { token, platform = "android", version = "3.2.1-a-very-long-build-name" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("3.2.1-a-very-long-bu", (string?)(await api.Database.RunAsync("select app_version from push_devices where token = $1 and user_id = $2", token, id)));
        res = await Send(client, HttpMethod.Delete, "/api/push", new { token });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from push_devices where token = $1", token))!);

        // the native apps: an iPhone's token for Apple's push service (a development build's for its sandbox), an Android
        // phone's for Google's; each fits only its own phone
        var apple = string.Concat(Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        var appleDev = string.Concat(Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        var google = $"d{Guid.NewGuid():N}:APA91bH{new string('q', 120)}_-x";
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = apple, platform = "android", service = "apns" })));
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = google, platform = "ios", service = "fcm" })));
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = apple, platform = "ios", service = "pigeon" })));
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = apple, platform = "ios" })));
        Assert.Equal("That isn't a valid push token.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/push", new { token = "not hex at all, sorry, not even close!", platform = "ios", service = "apns" })));
        foreach (var (t, platform, service) in new[] { (apple, "ios", "apns"), (appleDev, "ios", "apns_sandbox"), (google, "android", "fcm") })
        {
            res = await Send(client, HttpMethod.Post, "/api/push", new { token = t, platform, service, version = "2.0.0" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal($"{platform}|{service}|2.0.0", (string?)(await api.Database.RunAsync("select platform || '|' || service || '|' || app_version from push_devices where token = $1 and user_id = $2", t, id)));
        }
        res = await Send(client, HttpMethod.Delete, "/api/push", new { token = google });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(2L, (long)(await api.Database.RunAsync("select count(*) from push_devices where user_id = $1", id))!);
    }

    /// <summary>A "manage alerts" link, signed the way the website signs it (src/lib/links.ts), with the development key.</summary>
    private static string AlertsToken(Guid user)
    {
        static string B64(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var payload = $"u:{user}";
        return $"{B64(Encoding.UTF8.GetBytes(payload))}.{B64(HMACSHA256.HashData(Encoding.UTF8.GetBytes("supertrucker-dev-links"), Encoding.UTF8.GetBytes(payload)))[..22]}";
    }

    [Fact]
    public async Task AlertsAreEmailAndPushNeverText()
    {
        var id = await MemberAsync("ali.alerts@example.com");
        var client = api.MemberClient(id);
        var res = await Send(client, HttpMethod.Post, "/api/notify-settings", new { notify = new { outbid = new { sms = true, email = true, push = false }, won = new { email = 1 } } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var notify = JsonNode.Parse((string)(await api.Database.RunAsync("select notify::text from profiles where id = $1", id))!)!;
        Assert.Equal(SharedKinds(), notify.AsObject().Select((kv) => kv.Key).Order(StringComparer.Ordinal));
        Assert.Equal("""{"sms":false,"push":false,"email":true}""", notify["outbid"]!.ToJsonString());
        Assert.Equal("""{"sms":false,"email":true}""", notify["won"]!.ToJsonString());
        // a website save (no push) keeps the app's push choices
        await Send(client, HttpMethod.Post, "/api/notify-settings", new { notify = new { outbid = new { email = false } } });
        notify = JsonNode.Parse((string)(await api.Database.RunAsync("select notify::text from profiles where id = $1", id))!)!;
        Assert.Equal("""{"sms":false,"push":false,"email":false}""", notify["outbid"]!.ToJsonString());

        Assert.Equal("Choose 1, 12 or 24 hours, or no reminder.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/notify-settings", new { remindDefault = "12" })));
        Assert.Equal("Nothing to save.", await ErrorOf(await Send(client, HttpMethod.Post, "/api/notify-settings", new { })));
        // from the link in an email, without signing in
        var anon = api.CreateClient();
        res = await Send(anon, HttpMethod.Post, $"/api/notify-settings?t={AlertsToken(id)}", new { remindDefault = 12 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(12, Convert.ToInt32(await api.Database.RunAsync("select remind_default from profiles where id = $1", id), CultureInfo.InvariantCulture));
        // a link with its last character changed (to one it isn't already: a token ending in x stayed valid 1 run in 64)
        var token = AlertsToken(id);
        res = await Send(anon, HttpMethod.Post, $"/api/notify-settings?t={token[..^1]}{(token[^1] == 'x' ? 'y' : 'x')}", new { remindDefault = (int?)null });
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        await Send(client, HttpMethod.Post, "/api/notify-settings", new { remindDefault = (int?)null });
        Assert.Equal(DBNull.Value, await api.Database.RunAsync("select remind_default from profiles where id = $1", id));
    }

    private static string[] SharedKinds() => [.. Endpoints.SharedLists.AlertKinds.Order(StringComparer.Ordinal)];

    [Fact]
    public async Task NotificationsMarkedRead()
    {
        var id = await MemberAsync("nia.reads@example.com");
        await api.Database.RunAsync("insert into notifications (user_id, kind, title, body) values ($1, 'account', 'Hello', 'Welcome')", id);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(api.CreateClient(), HttpMethod.Post, "/api/notifications/read")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(api.MemberClient(id), HttpMethod.Post, "/api/notifications/read")).StatusCode);
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and read_at is null", id))!);
    }

    [Fact]
    public async Task CardsFacetsAndViews()
    {
        var anon = api.CreateClient();
        var a = await ListingAsync("Test Robinson R22");
        var b = await ListingAsync("Test Tecnam P2008");
        var res = await anon.GetAsync(new Uri($"/api/lots/cards?ids={b},x,{a},{b},0,-1,1.5", UriKind.Relative));
        Assert.Contains("s-maxage=30", res.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        var cards = await Json(res);
        Assert.Equal([b, a], cards["lots"]!.AsArray().Select((l) => (long)l!["id"]!));
        Assert.NotNull(cards["fees"]);
        Assert.Equal("""{"lots":[],"fees":null}""", await anon.GetStringAsync(new Uri("/api/lots/cards?ids=", UriKind.Relative)));

        res = await anon.GetAsync(new Uri("/api/lots/facets?cat=aircraft&sort=ending", UriKind.Relative));
        Assert.Contains("s-maxage=30", res.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        Assert.True((await Json(res)).ContainsKey("total"));

        // a view counts once a day for each visitor
        var views = async () => (int)(await api.Database.RunAsync("select views from lots where id = $1", a))!;
        var before = await views();
        res = await anon.PostAsync(new Uri($"/api/lots/{a}/view", UriKind.Relative), null);
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        var cookie = res.Headers.GetValues("Set-Cookie").Single((c) => c.StartsWith("tb_seen=", StringComparison.Ordinal));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(before + 1, await views());
        var again = new HttpRequestMessage(HttpMethod.Post, new Uri($"/api/lots/{a}/view", UriKind.Relative));
        again.Headers.Add("Cookie", cookie.Split(';')[0]);
        Assert.Equal(HttpStatusCode.NoContent, (await anon.SendAsync(again)).StatusCode);
        Assert.Equal(before + 1, await views());
    }

    /// <summary>Records what the API asks of the outbox sender.</summary>
    private sealed class FakeSender : HttpMessageHandler
    {
        public readonly List<HttpRequestMessage> Seen = [];
        public readonly TaskCompletionSource Called = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            lock (Seen) Seen.Add(request);
            Called.TrySetResult();
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        }
    }

    [Fact]
    public async Task TheSenderIsNudgedOnceTheAnswerHasGone()
    {
        var sender = new FakeSender();
        using var withSender = api.WithWebHostBuilder((b) => b
            .UseSetting("Outbox:SendUrl", "https://sender.example/api/cron/send?kick=1")
            .UseSetting("Outbox:SendSecret", new string('s', 24))
            .ConfigureTestServices((s) => s.AddHttpClient("outbox").ConfigurePrimaryHttpMessageHandler(() => sender)));
        var lot = await ListingAsync("Test Sling 4");
        var client = withSender.CreateClient();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(await MemberAsync("kim.kicks@example.com")));
        var res = await Send(client, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "Where is it hangared?" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        await sender.Called.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var seen = Assert.Single(sender.Seen);
        Assert.Equal(HttpMethod.Get, seen.Method);
        Assert.Equal("https://sender.example/api/cron/send?kick=1", seen.RequestUri!.ToString());
        Assert.Equal($"Bearer {new string('s', 24)}", seen.Headers.Authorization!.ToString());
        // a rush is one nudge: the sender sends everything queued
        await Send(client, HttpMethod.Post, "/api/questions", new { lotId = lot, question = "Any damage history at all?" });
        await Task.Delay(300);
        Assert.Single(sender.Seen);
    }

    [Fact]
    public async Task BodiesAreReadTheWayTheWebsiteReadsThem()
    {
        var client = api.MemberClient(await MemberAsync("bo.bodies@example.com"));
        // not JSON at all: an empty body, as req.json().catch(() => ({}))
        var res = await client.PostAsync(new Uri("/api/bid", UriKind.Relative), new StringContent("not json", Encoding.UTF8, "text/plain"));
        Assert.Equal("Enter a whole-dollar amount.", await ErrorOf(res));
        // a key twice: the last one counts, as JSON.parse() does
        res = await client.PostAsync(new Uri("/api/member-name", UriKind.Relative), new StringContent("""{"name":"x!","name":"bo_bodies"}""", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("bo_bodies", (string?)(await Json(res))["name"]);
        // saved searches are the exception: the website reads them without a fallback, so nothing is saved
        res = await client.PostAsync(new Uri("/api/saved-searches", UriKind.Relative), new StringContent("{oops", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        // an address with a filter twice: the last one counts, as the website reads it
        var found = await Json(await api.CreateClient().GetAsync(new Uri("/api/lots/search?cat=boats&cat=caravans&facets=0", UriKind.Relative)));
        Assert.Equal("caravans", (string?)found["filters"]!["cat"]);
    }
}
