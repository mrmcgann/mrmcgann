using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A message that reads like a known scam (migration 186; register section 135): whoever it was written to sees a warning beside it wherever they
/// read it (an email, a question, live chat), says it's fine or reports it, and nobody else can see it or answer it; whoever wrote it never hears of
/// it; our team sees what was written once it's reported.
/// </summary>
[Collection("api")]
public sealed class ScamWarningApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<(Guid Id, HttpClient Client)> MemberAsync(string who, string aal = "aal1")
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Warned', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 860000:D6}", char.ToUpperInvariant(who[0]) + who[1..]);
        var c = api.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: aal));
        return (id, c);
    }

    private async Task<long> LiveAsync(Guid seller)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, take, registration, collect_from, gst_status)
            values ({{id}}, 'live', '2015 Mazda BT-50', 'cars', 'ute', 2015, 'Mazda', 'BT-50', 'QLD', 'Yatala', '4207', 18500, 18500, 'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb,
              now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', 'One owner, full service history.', 'unregistered', 'seller', 'private');
            set session_replication_role = origin;
            """);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Uri At(string path) => new(path, UriKind.Relative);

    [Fact]
    public async Task AnEmailToASellerSaysWhatItReadsLikeAndTheSellerAnswersIt()
    {
        var (sal, seller) = await MemberAsync("sal");
        var (con, buyer) = await MemberAsync("con");
        var lot = await LiveAsync(sal);
        using (var sent = await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new { message = "I've paid by PayID but yours has to be upgraded to a business account first. Check your email and follow the steps." }))
        {
            Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
            // whoever wrote it hears nothing of it
            Assert.DoesNotContain("warning", await sent.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
        var id = (long)(await api.Database.RunAsync("select id from message_warnings where source = 'email' and sender = $1 and reader = $2", con, sal))!;
        var mail = (string)(await api.Database.RunAsync("select body || ' / ' || (meta->>'warning') from outbox where user_id = $1 and channel = 'email' and dedupe_key like 'enquiry:%' order by id desc limit 1", sal))!;
        Assert.Contains("\n\nCareful: this reads like a known scam. PayID is free, and it never needs an upgrade or a business account.", mail, StringComparison.Ordinal);
        Assert.EndsWith($" / {id}", mail, StringComparison.Ordinal);

        // its page, from the email: the seller's alone
        using var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At($"/api/messages/warnings/{id}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await buyer.GetAsync(At($"/api/messages/warnings/{id}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await buyer.PostAsJsonAsync(At($"/api/messages/warnings/{id}"), new { op = "fine" })).StatusCode);
        using var got = await seller.GetAsync(At($"/api/messages/warnings/{id}"));
        Assert.Contains("private", got.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        var w = await Json(got);
        Assert.Equal("""["payid","paidmail"]""", w["signs"]!.ToJsonString());
        Assert.Equal("2015 Mazda BT-50", (string?)w["title"]);
        Assert.True((bool)w["yours"]!);
        Assert.Null(w["state"]);

        // what they say about it: one thing or the other, and they can change their mind
        using (var odd = await seller.PostAsJsonAsync(At($"/api/messages/warnings/{id}"), new { op = "block" }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, odd.StatusCode);
            Assert.Equal("Say whether it's fine or you're reporting it.", (string?)(await Json(odd))["error"]);
        }
        using (var fine = await seller.PostAsJsonAsync(At($"/api/messages/warnings/{id}"), new { op = "fine" })) Assert.Equal("fine", (string?)(await Json(fine))["state"]);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from member_patterns where user_id = $1", con));
        using (var report = await seller.PostAsJsonAsync(At($"/api/messages/warnings/{id}"), new { op = "report" })) Assert.Equal("reported", (string?)(await Json(report))["state"]);

        // and then our team sees what was written
        var (ada, _) = await MemberAsync("ada", "aal2");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", ada);
        await api.Database.RunAsync("update staff_members set roles = '{safety}' where user_id = $1", ada);
        using var staff = api.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(ada, "ada@example.com", aal: "aal2"));
        var page = await Json(await staff.GetAsync(At($"/api/admin/members/{con}")));
        var said = Assert.Single(page["warnings"]!.AsArray())!;
        Assert.Equal("reported", (string?)said["state"]);
        Assert.Contains("yours has to be upgraded", (string?)said["words"], StringComparison.Ordinal);
        Assert.Equal("scam_messages", (string?)page["patterns"]![0]!["kind"]);
    }

    [Fact]
    public async Task AQuestionSaysItOnTheSellersOwnPageAlone()
    {
        var (sal, seller) = await MemberAsync("sal");
        var (_, buyer) = await MemberAsync("con");
        var lot = await LiveAsync(sal);
        foreach (var q in new[] { "I sent a 6 digit code to your phone to check you're real, what is it?", "Has the timing belt been done?" })
        {
            using var asked = await buyer.PostAsJsonAsync(At("/api/questions"), new { lotId = lot, question = q });
            Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        }
        var mine = (JsonNode.Parse(await seller.GetStringAsync(At("/api/seller/questions")))! is JsonArray a ? a : (await Json(await seller.GetAsync(At("/api/seller/questions"))))["questions"]!.AsArray()).ToList();
        Assert.Equal("""["code"]""", mine.Single((x) => ((string)x!["question"]!).Contains("6 digit", StringComparison.Ordinal))!["warning"]!["signs"]!.ToJsonString());
        Assert.Null(mine.Single((x) => ((string)x!["question"]!).Contains("timing belt", StringComparison.Ordinal))!["warning"]);
        // the listing everybody reads says nothing of it
        Assert.DoesNotContain("\"warning\"", await api.CreateClient().GetStringAsync(At($"/api/lots/{lot}")), StringComparison.Ordinal);
    }
}
