using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Enquiry forms and the automatic reply (migration 79): a business sets its opening hours, its "Arrange a viewing" and
/// trade-in forms and its automatic reply; its listing and store page show them; a buyer asks for a viewing (with their
/// mobile and a copy) and offers a trade-in; the business's inbox has both; the buyer's reply goes out under the
/// business's name, replying to it, with the opt-out. Signed out, or without a store, there's nothing to set.
/// </summary>
[Collection("api")]
public sealed class EnquiryFormsApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Forms', mobile = $2, mobile_verified = true,
              company_name = $3 || ' Trading Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0476{Interlocked.Increment(ref mobiles) + 900000:D6}", first);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A live asking-price listing of the seller's (put in as it is once live).</summary>
    private async Task<long> LiveAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, show_phone, take, registration, collect_from, stock_ref)
            values ({{id}}, 'live', '2019 Toyota HiLux SR5', 'cars', 'ute', 2019, 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', 41990, 41990,
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', true,
              'One owner, full service history, new tyres and a tow bar.', 'unregistered', 'seller', 'H7');
            set session_replication_role = origin;
            """);
        return id;
    }

    [Fact]
    public async Task ABusinessSetsUpItsFormsAndBuyersUseThem()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/forms"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/dealer/forms"), new { viewings = true })).StatusCode);

        // a member without a store has nothing to set
        var buyerId = await MemberAsync("forms-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "forms-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/forms"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store on show and a live asking-price listing: all off to start with
        var ownerId = await MemberAsync("forms-stella@example.com", "Stella");
        var owner = Signed(api.CreateClient(), ownerId, "forms-stella@example.com");
        var slug = "forms-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Stella Motors" })).StatusCode);
        await api.Database.RunAsync("update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days' where owner_id = $1", ownerId);
        var lot = await LiveAsync(ownerId);
        res = await owner.GetAsync(At("/api/dealer/forms"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var forms = await Json(res);
        Assert.Equal((false, false, false, "forms-stella@example.com", true), ((bool)forms["viewings"]!, (bool)forms["trade_ins"]!, (bool)forms["reply"]!["on"]!,
            (string?)forms["email"], (bool)forms["store"]!["live"]!));
        // the line its reply ends with, for the page's preview: the business by the name and ABN on its account (migration 104)
        const string sentFor = "Sent by Tyrebiter for Stella Trading Pty Ltd, ABN 51 824 753 556.";
        Assert.Equal(sentFor, (string?)forms["sender"]);

        // each part checked, in words
        res = await owner.PostAsJsonAsync(At("/api/dealer/forms"), new { viewings = true });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("Add your opening hours first", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        res = await owner.PostAsJsonAsync(At("/api/dealer/forms"), new { reply = new { on = true, subject = "Thanks", open = "Hi {frist_name}" } });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("{frist_name} isn't one we fill in", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        // what they say never takes away the business's buyers' rights (migration 114): the viewing form's line, its reply
        res = await owner.PostAsJsonAsync(At("/api/dealer/forms"), new { viewing_note = "Test drives welcome. No warranty." });
        Assert.Equal((HttpStatusCode.BadRequest, ListItem.StoreRights("viewing")), (res.StatusCode, (string?)(await Json(res))["error"]));
        res = await owner.PostAsJsonAsync(At("/api/dealer/forms"), new { reply = new { on = true, subject = "Thanks", open = "Hi {first_name}, all our cars are sold as is." } });
        Assert.Equal((HttpStatusCode.BadRequest, ListItem.StoreRights("reply")), (res.StatusCode, (string?)(await Json(res))["error"]));

        // saved together
        var day = new[] { "00:00", "23:30" };
        var hours = new { mon = day, tue = day, wed = day, thu = day, fri = day, sat = day, sun = day };
        res = await owner.PostAsJsonAsync(At("/api/dealer/forms"), new
        {
            hours, viewings = true, viewing_note = "Test drives welcome 7 days.", trade_ins = true,
            reply = new { on = true, name = "Sam", email = "sales@stella.example", subject = "Thanks for your enquiry about the {listing}",
                open = "Hi {first_name}, thanks for asking about the {year} {make} {model}.", closed = "Hi {first_name}, we're closed: we'll be in touch when we open." },
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        forms = await Json(res);
        Assert.Equal((true, true, "Test drives welcome 7 days.", "00:00", "sales@stella.example"), ((bool)forms["viewings"]!, (bool)forms["trade_ins"]!,
            (string?)forms["viewing_note"], (string?)forms["hours"]!["sun"]![0], (string?)forms["reply"]!["email"]));

        // the listing shows them, with the days and times on the store's clock; the store's page its hours and trade-ins
        var bundle = await Json(await anon.GetAsync(At($"/api/lots/{lot}")));
        var shown = bundle["seller"]!["store"]!["forms"]!;
        Assert.Equal((true, true, "Test drives welcome 7 days.", "QLD"), ((bool)shown["viewing"]!, (bool)shown["trade_in"]!, (string?)shown["note"], (string?)shown["state"]));
        var days = shown["days"]!.AsArray();
        Assert.True(days.Count >= 13 && days.All((d) => d!["times"]!.AsArray().Count > 0), shown.ToJsonString());
        var page = await Json(await anon.GetAsync(At($"/api/stores/{slug}")));
        Assert.Equal(("00:00", true), ((string?)page["store"]!["hours"]!["mon"]![0], (bool)page["store"]!["trade_ins"]!));
        Assert.Null(page["store"]!["reply_open"]);

        // a viewing request with her mobile and a copy: on her watchlist, and the business's reply goes
        var ask = days[^1]!;
        res = await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new
        {
            message = "", kind = "viewing", viewing = new { day = (string?)ask["day"], time = (string?)ask["times"]![0] }, phone = true, copy = true,
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sent = await Json(res);
        Assert.Equal((true, true, true), ((bool)sent["ok"]!, (bool)sent["watched"]!, (bool)sent["replied"]!));
        // a time it doesn't offer, and a trade-in that isn't finished, in words
        res = await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new { kind = "viewing", viewing = new { day = (string?)ask["day"], time = "23:30" } });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("That time isn't one they offer now. Choose another.", (string?)(await Json(res))["error"]);
        res = await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new { kind = "trade_in", trade = new { year = 2015, make = "Toyota" } });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Say what you'd trade in: its make and model.", (string?)(await Json(res))["error"]);
        res = await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new
        {
            message = "Happy to bring it in.", kind = "trade_in", trade = new { year = 2015, make = "Toyota", model = "Corolla Ascent", km = 120500, rego = "abc 123" },
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        sent = await Json(res);
        Assert.Equal((false, false), ((bool)sent["watched"]!, (bool)sent["replied"]!));

        // the business's inbox: each by what it's about
        var inbox = await Json(await owner.GetAsync(At("/api/dealer/inbox?kind=viewing")));
        var viewing = Assert.Single(inbox["leads"]!.AsArray())!;
        Assert.Equal(("viewing", "QLD", 1, 1), ((string?)viewing["kind"], (string?)viewing["viewing_state"], (int)inbox["kinds"]!["viewing"]!, (int)inbox["kinds"]!["trade_in"]!));
        var one = await Json(await owner.GetAsync(At($"/api/dealer/inbox/{(long)viewing["id"]!}")));
        Assert.StartsWith("0476 9", (string?)one["phone"], StringComparison.Ordinal);
        Assert.NotNull(one["replied_at"]);
        var trade = Assert.Single((await Json(await owner.GetAsync(At("/api/dealer/inbox?q=corolla"))))["leads"]!.AsArray())!;
        Assert.Equal(("trade_in", "ABC 123", 120500), ((string?)trade["kind"], (string?)trade["trade_in"]!["rego"], (int)trade["trade_in"]!["km"]!));
        res = await owner.GetAsync(At("/api/dealer/inbox?kind=swap"));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("inbox_kind").Text, (string?)(await Json(res))["error"]);
        var csv = await (await owner.GetAsync(At("/api/dealer/inbox.csv"))).Content.ReadAsStringAsync();
        Assert.Contains(",Trade-in,", csv, StringComparison.Ordinal);
        Assert.Contains("\"2015 Toyota Corolla Ascent, Kilometres: 120,500, Rego: ABC 123\"", csv, StringComparison.Ordinal);

        // sent as the website sends it: the reply under the business's name, replying to it, with the opt-out
        var email = new FakeEmail();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<ISms>(new FakeSms()).AddSingleton<IPush>(new FakePush())));
        await host.Services.GetRequiredService<Sender>().DrainAsync(max: 50_000, deadline: SenderTests.HoweverLong);
        var mails = email.Batches.SelectMany((b) => b).Where((m) => m.To == "forms-buyer@example.com").ToList();
        var reply = Assert.Single(mails, (m) => m.Subject == "Thanks for your enquiry about the 2019 Toyota HiLux SR5");
        Assert.Equal("Stella Motors via Tyrebiter", reply.FromName);
        Assert.Equal("sales@stella.example", reply.Headers!["Reply-To"]);
        Assert.True(reply.Headers.ContainsKey("List-Unsubscribe"));
        Assert.Contains("See the listing", reply.Html, StringComparison.Ordinal);
        Assert.Contains("Sam\nStella Motors", reply.Text, StringComparison.Ordinal);
        // naming who it's sent for, as the law asks of an email sent for a business
        Assert.Contains("Reply to this email to reach them.\n" + sentFor + "\n\n", reply.Text, StringComparison.Ordinal);
        Assert.Contains(sentFor, reply.Html, StringComparison.Ordinal);
        var copy = Assert.Single(mails, (m) => m.Subject == "Your email about the 2019 Toyota HiLux SR5");
        Assert.Null(copy.FromName);
        Assert.Equal("\"Stella Motors via Tyrebiter\" <hello@tyrebiter.com.au>", OutboxWords.WithFromName("Tyrebiter <hello@tyrebiter.com.au>", reply.FromName));

        // a buyer turns them off from the email's one-click link
        var token = host.Services.GetRequiredService<SignedLinks>().Sign($"u:{buyerId}");
        using var form = new FormUrlEncodedContent([KeyValuePair.Create("List-Unsubscribe", "One-Click")]);
        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsync(At($"/api/unsubscribe?t={Uri.EscapeDataString(token)}"), form)).StatusCode);
        Assert.Equal("false", (await api.Database.RunAsync("select (notify->'dealer_reply'->>'email') from profiles where id = $1", buyerId))?.ToString());
    }
}
