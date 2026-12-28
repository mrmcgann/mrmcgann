using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The leads inbox (migration 78): a buyer emails a business from its listing; the business finds the email in its inbox
/// (nobody else does), opens it, marks where it's up to, keeps a note and downloads them all; the menu's count of new
/// emails and questions waiting. Only a member with a store has one, and never signed out.
/// </summary>
[Collection("api")]
public sealed class DealerInboxApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Inbox', mobile = $2, mobile_verified = true,
              company_name = $3 || ' Trading Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0476{Interlocked.Increment(ref mobiles) + 800000:D6}", first);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A live asking-price listing of the seller's, with its stock number and cover photo (put in as it is once live).</summary>
    private async Task<long> LiveAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, show_phone, take, registration, collect_from, cover_path, stock_ref)
            values ({{id}}, 'live', '2018 Bloomfield Statesman', 'horse-floats', 'two-horse', 2018, 'Bloomfield', 'Statesman', 'QLD', 'Rocklea', '4106', 15000, 15000,
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', true,
              'Two horse float, tidy, new tyres.', 'unregistered', 'seller', 'floats/one.jpg', 'F1');
            set session_replication_role = origin;
            """);
        return id;
    }

    [Fact]
    public async Task ABusinessKeepsTrackOfTheEmailsBuyersSendIt()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/inbox"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/inbox/counts"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/inbox.csv"))).StatusCode);

        // a member without a store has no inbox: they're told to set one up
        var buyerId = await MemberAsync("inbox-buyer@example.com", "Bea");
        var buyer = Signed(api.CreateClient(), buyerId, "inbox-buyer@example.com");
        var res = await buyer.GetAsync(At("/api/dealer/inbox"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("no_store").Text, (string?)(await Json(res))["error"]);

        // a business with a store and a live asking-price listing; a buyer emails it, and asks a question on it
        var owner = await MemberAsync("inbox-floats@example.com", "Ivy");
        var client = Signed(api.CreateClient(), owner, "inbox-floats@example.com");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/stores"), new { slug = "inbox-" + Guid.NewGuid().ToString("N")[..10], name = "Ivy Floats" })).StatusCode);
        var lot = await LiveAsync(owner);
        Assert.Equal(HttpStatusCode.OK, (await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new { message = "Is the float still for sale? Could I see it Saturday?" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await buyer.PostAsJsonAsync(At("/api/questions"), new { lotId = lot, question = "Have the bearings been done lately?" })).StatusCode);

        // the menu's count, and the inbox (never kept anywhere)
        var counts = await Json(await client.GetAsync(At("/api/dealer/inbox/counts")));
        Assert.Equal((1, 1), ((int)counts["new"]!, (int)counts["questions"]!));
        res = await client.GetAsync(At("/api/dealer/inbox"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var inbox = await Json(res);
        Assert.Equal((1, 1, 1, false), ((int)inbox["counts"]!["all"]!, (int)inbox["counts"]!["new"]!, (int)inbox["questions"]!, (bool)inbox["more"]!));
        var lead = inbox["leads"]![0]!;
        Assert.Equal(("Bea", "inbox-buyer@example.com", "new", false, lot, "F1"),
            ((string?)lead["first_name"], (string?)lead["email"], (string?)lead["status"], (bool)lead["read"]!, (long)lead["lot"]!, (string?)lead["stock_ref"]));
        var id = (long)lead["id"]!;

        // found by its words, a listing's number or a stock number; a step it doesn't have is refused in words
        Assert.Single((await Json(await client.GetAsync(At("/api/dealer/inbox?q=SATURDAY"))))["leads"]!.AsArray());
        Assert.Single((await Json(await client.GetAsync(At($"/api/dealer/inbox?q={lot}"))))["leads"]!.AsArray());
        Assert.Empty((await Json(await client.GetAsync(At("/api/dealer/inbox?q=nothing-like-it"))))["leads"]!.AsArray());
        Assert.Empty((await Json(await client.GetAsync(At($"/api/dealer/inbox?before={id}"))))["leads"]!.AsArray());
        res = await client.GetAsync(At("/api/dealer/inbox?status=maybe"));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("lead_status").Text, (string?)(await Json(res))["error"]);

        // opened: the message, the listing as it is now with its cover photo, and read
        var one = await Json(await client.GetAsync(At($"/api/dealer/inbox/{id}")));
        Assert.Equal("Is the float still for sale? Could I see it Saturday?", (string?)one["message"]);
        Assert.True((bool)one["read"]!);
        Assert.Equal(("F1", "live"), ((string?)one["listing"]!["stock_ref"], (string?)one["listing"]!["status"]));
        Assert.EndsWith("/lot-photos/floats/one.jpg", (string?)one["listing"]!["cover_url"], StringComparison.Ordinal);
        Assert.Empty(one["others"]!.AsArray());

        // nobody else opens or changes it, even with a store of their own
        var other = Signed(api.CreateClient(), await MemberAsync("inbox-other@example.com", "Oz"), "inbox-other@example.com");
        Assert.Equal(HttpStatusCode.OK, (await other.PostAsJsonAsync(At("/api/stores"), new { slug = "inbox-o-" + Guid.NewGuid().ToString("N")[..8], name = "Oz Trailers" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(At($"/api/dealer/inbox/{id}"))).StatusCode);
        res = await other.PostAsJsonAsync(At($"/api/dealer/inbox/{id}"), new { status = "lost" });
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("lead_gone").Text, (string?)(await Json(res))["error"]);
        Assert.Empty((await Json(await other.GetAsync(At("/api/dealer/inbox"))))["leads"]!.AsArray());

        // where it's up to, and a private note; nothing to change is refused; an empty note takes it away
        var updated = await Json(await client.PostAsJsonAsync(At($"/api/dealer/inbox/{id}"), new { status = "contacted", note = "Booked Saturday 10am" }));
        Assert.Equal(("contacted", "Booked Saturday 10am"), ((string?)updated["status"], (string?)updated["note"]));
        Assert.NotNull(updated["contacted_at"]);
        Assert.EndsWith("/lot-photos/floats/one.jpg", (string?)updated["listing"]!["cover_url"], StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(At($"/api/dealer/inbox/{id}"), new { status = (string?)null })).StatusCode);
        res = await client.PostAsJsonAsync(At($"/api/dealer/inbox/{id}"), new { note = new string('x', 1001) });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("lead_note").Text, (string?)(await Json(res))["error"]);
        updated = await Json(await client.PostAsJsonAsync(At($"/api/dealer/inbox/{id}"), new { note = "" }));
        Assert.Equal(((string?)"contacted", (string?)null), ((string?)updated["status"], (string?)updated["note"]));
        counts = await Json(await client.GetAsync(At("/api/dealer/inbox/counts")));
        Assert.Equal(0, (int)counts["new"]!);

        // the inbox as a spreadsheet
        res = await client.GetAsync(At("/api/dealer/inbox.csv"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.StartsWith("tyrebiter-leads-", res.Content.Headers.ContentDisposition!.FileName!.Trim('"'), StringComparison.Ordinal);
        var csv = await res.Content.ReadAsStringAsync();
        Assert.Contains("Received,About,Listing,Stock number,Title,Name,Member name,Email,Mobile,Message,Viewing asked for,Trade-in,Finance offer,Status,Note", csv, StringComparison.Ordinal);
        Assert.Contains($",Email,{lot},F1,2018 Bloomfield Statesman,Bea,,inbox-buyer@example.com,,Is the float still for sale? Could I see it Saturday?,,,,Contacted,", csv, StringComparison.Ordinal);
    }
}
