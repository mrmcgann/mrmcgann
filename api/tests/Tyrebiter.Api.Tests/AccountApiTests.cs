using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>Emails kept, not sent.</summary>
internal sealed class FakeEmail : IEmail
{
    private readonly List<(string To, string Subject, string Text)> sent = [];

    /// <summary>What's been sent, once whatever goes after an answer has gone too: a test that looked sooner would only sometimes see it.</summary>
    public List<(string To, string Subject, string Text)> Sent
    {
        get
        {
            if (Until is null && !Monitor.IsEntered(sent)) Settle?.Invoke();
            return sent;
        }
    }

    /// <summary>Waits for what our server's still sending after it's answered (Security/Evenly.cs).</summary>
    public Action? Settle { get; set; }

    public List<string?> ReplyTo { get; } = [];

    /// <summary>The outbox's emails, as the sender handed them over (each batch one list).</summary>
    public List<List<Wording.Mail>> Batches { get; } = [];

    /// <summary>What the provider says to a batch (Resend refusing one, say).</summary>
    public SendResult Answer { get; set; } = new(true, 200);

    /// <summary>What it says to each batch in turn (how many it's been asked for, from 1), when it isn't always the same.</summary>
    public Func<int, SendResult>? Says { get; set; }

    public bool Real => true;

    /// <summary>Whoever sends our emails isn't answering: what's sent straight away (a code, a notice) doesn't go.</summary>
    public bool Gone { get; set; }

    /// <summary>Whoever sends our emails is slow: nothing goes until this is done.</summary>
    public Task? Until { get; set; }

    public Task<SendResult> SendMailAsync(Wording.Mail mail)
    {
        lock (Batches) Batches.Add([mail]);
        return Task.FromResult(Answer);
    }

    public Task<SendResult> SendBatchAsync(IReadOnlyList<Wording.Mail> mails)
    {
        lock (Batches)
        {
            Batches.Add([.. mails]);
            return Task.FromResult(Says?.Invoke(Batches.Count) ?? Answer);
        }
    }

    public async Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null)
    {
        if (Until is { } until) await until;
        if (Gone) return false;
        lock (sent)
        {
            sent.Add((to, subject, text));
            ReplyTo.Add(replyTo);
        }
        return true;
    }
}

/// <summary>Sign-ins removed (or, when told, a refusal).</summary>
internal sealed class FakeAuthAdmin : IAuthAdmin
{
    public List<Guid> Deleted { get; } = [];
    public string? Refuse { get; set; }

    public Task<string?> DeleteUserAsync(Guid userId)
    {
        Deleted.Add(userId);
        return Task.FromResult(Refuse);
    }
}

/// <summary>Answers every request with what it's given, and keeps the requests (body read as text).</summary>
internal sealed class Responder(Func<HttpRequestMessage, (HttpStatusCode Status, string Body)> answer) : HttpMessageHandler
{
    public List<(HttpMethod Method, string Uri, string? Auth, string Body)> Requests { get; } = [];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Requests.Add((request.Method, request.RequestUri!.ToString(), request.Headers.Authorization?.ToString(),
            request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken)));
        var (status, body) = answer(request);
        return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}

/// <summary>Joining and the member's own account: details, the Terms and a creator's link, the mobile check, business details, closing, deleting, unsubscribing.</summary>
[Collection("api")]
public sealed class AccountApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, bool details = true, string? mobile = null)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        if (details)
            await api.Database.RunAsync("""
                update profiles set details_done = true, first_name = 'Sal', last_name = 'Seller', email = $3, mobile = $2 where id = $1
                """, id, mobile ?? $"0476{Interlocked.Increment(ref mobiles) + 200000:D6}", email);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(new Uri(path, UriKind.Relative), body);

    [Fact]
    public async Task DetailsAreCheckedFieldByField()
    {
        var member = await MemberAsync("details@example.com", details: false);
        var client = api.MemberClient(member, "details@example.com");
        var empty = await Post(client, "/api/profile", new { });
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        var errors = (await Json(empty))["errors"]!.AsObject();
        Assert.Equal(["first_name", "last_name", "dob", "mobile", "street", "suburb", "state", "postcode"], errors.Select((kv) => kv.Key));
        Assert.Equal("Enter your date of birth.", (string?)errors["dob"]);
        Assert.Equal("Enter an Australian mobile, like 0412 345 678.", (string?)errors["mobile"]);
        Assert.Equal("4 digits.", (string?)errors["postcode"]);

        var young = DateTime.UtcNow.AddYears(-17).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var form = new Dictionary<string, object>
        {
            ["first_name"] = " Sal ", ["last_name"] = "Seller", ["dob"] = young, ["mobile"] = "0412 345 678", ["street"] = "12 Mulgoa Road",
            ["suburb"] = "Penrith", ["state"] = "NSW", ["postcode"] = " 2750 ", ["intent"] = "sell",
        };
        var under = await Json(await Post(client, "/api/profile", form));
        Assert.Equal("You must be 18 or over to join.", (string?)under["errors"]!["dob"]);
        Assert.Single(under["errors"]!.AsObject());

        form["dob"] = "1990-05-12";
        Assert.True((bool)(await Json(await Post(client, "/api/profile", form)))["ok"]!);
        // (the date of birth isn't kept: only a mark that says whether the same one's given again, and a code that says whether anybody's
        // been here by that name and birthday before)
        Assert.Equal("Sal|Seller|0412345678|NSW|2750|sell|t", (string?)await api.Database.RunAsync(
            "select concat_ws('|', first_name, last_name, dob, mobile, state, postcode, intent, details_done) from profiles where id = $1", member));
        var vault = api.Services.GetRequiredService<Vault>();
        Assert.Equal(vault.Birthday(member, "1990-05-12"), (string?)await api.Database.RunAsync("select mark from member_ages where user_id = $1", member));
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from identity_keys where user_id = $1 and kind = 'person' and hash ~ '^k[0-9a-f]{64}$'", member))!);

        // an intent that isn't one of the three is "buy", and it isn't asked for again
        form["intent"] = "lurk";
        form.Remove("dob");
        Assert.True((bool)(await Json(await Post(client, "/api/profile", form)))["ok"]!);
        Assert.Equal("buy", (string?)await api.Database.RunAsync("select intent from profiles where id = $1", member));
        // one that's given is held to the first
        form["dob"] = "1990-05-13";
        Assert.Equal("That isn't the date of birth you gave us when you joined. If it was typed wrong then, contact us.", (string?)(await Json(await Post(client, "/api/profile", form)))["errors"]!["dob"]);
    }

    [Fact]
    public async Task AnotherNameOnAnAccountNeedsTheDateOfBirthItWasJoinedWith()
    {
        var member = await MemberAsync("renames@example.com", details: false);
        var client = api.MemberClient(member, "renames@example.com");
        var form = new Dictionary<string, object>
        {
            ["first_name"] = "Nora", ["last_name"] = "O'Brien", ["dob"] = "1985-11-02", ["mobile"] = "0412 345 699", ["street"] = "12 Mulgoa Road",
            ["suburb"] = "Penrith", ["state"] = "NSW", ["postcode"] = "2750", ["intent"] = "buy",
        };
        Assert.True((bool)(await Json(await Post(client, "/api/profile", form)))["ok"]!);
        // the same name however it's written, without it
        form.Remove("dob");
        form["last_name"] = "OBrien";
        Assert.True((bool)(await Json(await Post(client, "/api/profile", form)))["ok"]!);
        // another one: asked for, held to the one they gave, and only so many tries at it
        form["last_name"] = "Thief";
        Assert.Equal("Enter your date of birth: the name on your account is changing.", (string?)(await Json(await Post(client, "/api/profile", form)))["errors"]!["dob"]);
        for (var i = 0; i < 4; i++)
        {
            form["dob"] = $"1985-11-1{i}";
            Assert.StartsWith("That isn't the date of birth", (string?)(await Json(await Post(client, "/api/profile", form)))["errors"]!["dob"], StringComparison.Ordinal);
        }
        form["dob"] = "1985-11-02";
        form["last_name"] = "Married";
        Assert.True((bool)(await Json(await Post(client, "/api/profile", form)))["ok"]!);
        Assert.Equal("Nora Married", (string?)await api.Database.RunAsync("select first_name || ' ' || last_name from profiles where id = $1", member));
        // (both names are hers, for whoever comes looking later)
        Assert.Equal(2L, (long)(await api.Database.RunAsync("select count(*) from identity_keys where user_id = $1 and kind = 'person'", member))!);
        form["last_name"] = "Thief";
        Assert.StartsWith("That's a lot of tries", (string?)(await Json(await Post(client, "/api/profile", form)))["errors"]!["dob"], StringComparison.Ordinal);
        Assert.Equal("Married", (string?)await api.Database.RunAsync("select last_name from profiles where id = $1", member));
    }

    [Fact]
    public async Task TheTermsAndACreatorsLink()
    {
        var code = "rig-" + Guid.NewGuid().ToString("N")[..8];
        await api.Database.RunAsync("insert into creators (code, name, status) values ($1, 'Big Rig Dave', 'active')", code);
        // the link used two minutes before the account was opened
        var links = api.Services.GetRequiredService<SignedLinks>();
        var cookie = links.CreatorRefValue(code, DateTimeOffset.UtcNow.AddMinutes(-2).ToUnixTimeSeconds());
        var member = await MemberAsync("joined@example.com");
        var client = api.MemberClient(member, "joined@example.com");
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/profile", UriKind.Relative)) { Content = JsonContent.Create(new { terms = true }) };
        req.Headers.Add("Cookie", $"st_ref={cookie}");
        var res = await client.SendAsync(req);
        Assert.True((bool)(await Json(res))["ok"]!);
        Assert.Contains(res.Headers.GetValues("Set-Cookie"), (c) => c.StartsWith("st_ref=;", StringComparison.Ordinal) && c.Contains("max-age=0", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(code, (string?)await api.Database.RunAsync(
            "select c.code from creator_referrals r join creators c on c.id = r.creator_id where r.member_id = $1", member));
        Assert.Equal(1L, (long?)await api.Database.RunAsync("""
            select count(*) from profiles where id = $1 and terms_version = (select value->>'buyer_version' from settings where key = 'terms') and terms_accepted_at > now() - interval '1 minute'
            """, member));

        // a made-up cookie counts for nobody, and still goes
        var other = await MemberAsync("forged@example.com");
        using var forged = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/profile", UriKind.Relative)) { Content = JsonContent.Create(new { terms = true }) };
        forged.Headers.Add("Cookie", $"st_ref={code}.{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}.{new string('A', 32)}");
        var answered = await api.MemberClient(other, "forged@example.com").SendAsync(forged);
        Assert.True((bool)(await Json(answered))["ok"]!);
        Assert.Contains(answered.Headers.GetValues("Set-Cookie"), (c) => c.StartsWith("st_ref=;", StringComparison.Ordinal));
        Assert.Equal(0L, (long?)await api.Database.RunAsync("select count(*) from creator_referrals where member_id = $1", other));
        // no cookie, nothing to clear
        Assert.False((await Post(api.MemberClient(other, "forged@example.com"), "/api/profile", new { terms = true })).Headers.Contains("Set-Cookie"));
    }

    [Fact]
    public async Task TheMobileCheck()
    {
        var member = await MemberAsync("mobile@example.com", mobile: "0412 111 222");
        var plain = api.MemberClient(member, "mobile@example.com");
        Assert.Equal("SMS verification isn't set up yet.", await ErrorOf(await Post(plain, "/api/verify/send", new { })));
        var noMobile = api.MemberClient(await MemberAsync("nomobile@example.com", details: false), "nomobile@example.com");
        Assert.Equal("Add your mobile number first.", await ErrorOf(await Post(noMobile, "/api/verify/send", new { })));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(noMobile, "/api/verify/check", new { code = "123456" })).StatusCode);

        using (var testMode = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true")))
        {
            var client = Signed(testMode.CreateClient(), member, "mobile@example.com");
            Assert.True((bool)(await Json(await Post(client, "/api/verify/send", new { })))["test"]!);
            Assert.Equal("Enter all 6 digits.", await ErrorOf(await Post(client, "/api/verify/check", new { code = "12345" })));
            Assert.Equal("That code doesn't match. Check the SMS or send a new code.", await ErrorOf(await Post(client, "/api/verify/check", new { code = "654321" })));
            Assert.True((bool)(await Json(await Post(client, "/api/verify/check", new { code = "123 456" })))["ok"]!);
            Assert.Equal(true, (bool?)await api.Database.RunAsync("select mobile_verified from profiles where id = $1", member));
            // 5 codes an hour to a member (one went above; the plain refusal counted too)
            for (var i = 0; i < 3; i++) await Post(client, "/api/verify/send", new { });
            var flood = await Post(client, "/api/verify/send", new { });
            Assert.Equal(HttpStatusCode.TooManyRequests, flood.StatusCode);
            Assert.Equal("Too many codes requested. Please wait an hour, or call us.", await ErrorOf(flood));
        }

        // Twilio Verify, asked the way the website asks it
        var twilio = new Responder((r) => r.RequestUri!.AbsolutePath.EndsWith("/VerificationCheck", StringComparison.Ordinal)
            ? (HttpStatusCode.OK, """{"status":"approved"}""") : (HttpStatusCode.Created, """{"status":"pending"}"""));
        var options = new MessageOptions { TwilioAccountSid = "AC_test_account", TwilioAuthToken = "token-for-tests", TwilioVerifySid = "VA_test_service" };
        using var withTwilio = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMobileCheck>(new TwilioVerify(new HttpClient(twilio), options))));
        var other = await MemberAsync("twilio@example.com", mobile: "0412 333 444");
        var tc = Signed(withTwilio.CreateClient(), other, "twilio@example.com");
        Assert.False((bool)(await Json(await Post(tc, "/api/verify/send", new { })))["test"]!);
        Assert.True((bool)(await Json(await Post(tc, "/api/verify/check", new { code = "999999" })))["ok"]!);
        Assert.Equal("https://verify.twilio.com/v2/Services/VA_test_service/Verifications", twilio.Requests[0].Uri);
        Assert.Equal("To=%2B61412333444&Channel=sms", twilio.Requests[0].Body);
        Assert.Equal("Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("AC_test_account:token-for-tests")), twilio.Requests[0].Auth);
        Assert.Equal("To=%2B61412333444&Code=999999", twilio.Requests[1].Body);
        Assert.Equal("+61412345678", TwilioVerify.E164("61 412 345 678"));
    }

    [Fact]
    public async Task BusinessDetailsAndClosing()
    {
        var email = new FakeEmail();
        using var withEmail = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email)));
        var member = await MemberAsync("business@example.com");
        var client = Signed(withEmail.CreateClient(), member, "business@example.com");
        // business details belong to a business membership (migration 87): switching to one takes the member's word
        Assert.Equal("Tick the box to switch: a business membership can't be changed back to personal.",
            await ErrorOf(await Post(client, "/api/account/business", new { company = "Tia Trades", abn = "51 824 753 556" })));
        Assert.Equal("That ABN doesn't look right. Check the 11 digits against the ABN Lookup site.",
            await ErrorOf(await Post(client, "/api/account/business", new { company = "Tia Trades", abn = "12 345 678 901", @switch = true })));
        Assert.Equal("That ABN doesn't look right. Check the 11 digits against the ABN Lookup site.",
            await ErrorOf(await Post(client, "/api/account/business", new { company = "Tia Trades", abn = false, @switch = true })));
        Assert.True((bool)(await Json(await Post(client, "/api/account/business", new { company = "  Tia Trades Pty Ltd ", abn = "51 824 753 556", @switch = true })))["ok"]!);
        Assert.Equal("Tia Trades Pty Ltd|51824753556|business", (string?)await api.Database.RunAsync("select concat_ws('|', company_name, abn, membership) from profiles where id = $1", member));
        // and a business keeps its name
        Assert.Equal("Enter your business's name.", await ErrorOf(await Post(client, "/api/account/business", new { company = "", abn = (string?)null })));
        Assert.Equal("Tia Trades Pty Ltd|51824753556|business", (string?)await api.Database.RunAsync("select concat_ws('|', company_name, abn, membership) from profiles where id = $1", member));

        Assert.True((bool)(await Json(await Post(client, "/api/account/close", new { })))["ok"]!);
        Assert.Equal($"Sal Seller|business@example.com|Please close account {member}.", (string?)await api.Database.RunAsync(
            "select concat_ws('|', name, email, message) from contact_messages where user_id = $1 and topic = 'Close account'", member));
        var (to, subject, text) = email.Sent.Single();
        Assert.Equal(("help@tyrebiter.com.au", "Account closure request"), (to, subject));
        Assert.Equal($"business@example.com ({member}) asked to close their account. Check for open invoices, payouts and claims first.", text);
    }

    [Fact]
    public async Task DeletingAnAccount()
    {
        var email = new FakeEmail();
        var auth = new FakeAuthAdmin();
        using var withFakes = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IEmail>(email).AddSingleton<IAuthAdmin>(auth)));
        var member = await MemberAsync("leaving@example.com");
        var client = Signed(withFakes.CreateClient(), member, "leaving@example.com");
        Assert.Equal("Type DELETE to confirm.", await ErrorOf(await Post(client, "/api/account/delete", new { confirm = "delete" })));
        Assert.Equal("Log in first.", await ErrorOf(await Post(withFakes.CreateClient(), "/api/account/delete", new { })));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(withFakes.CreateClient(), "/api/account/delete", new { confirm = "DELETE" })).StatusCode);

        // something still for sale: say what (the marketplace's words, migration 60), and keep the account
        await api.Database.RunAsync("""
            insert into lots (status, title, category, vehicle_type, state, suburb, postcode, start_price, method, seller_id, ends_at)
            values ('live', 'Spare trailer', 'trailers', 'trailer', 'NSW', 'Penrith', '2750', 1, 'auction', $1, now() + interval '7 days')
            """, member);
        var blockers = await Json(await client.GetAsync(new Uri("/api/account/delete", UriKind.Relative)));
        Assert.Equal("You have a listing that's still open.", (string?)blockers["blockers"]![0]);
        var refused = await Post(client, "/api/account/delete", new { confirm = "DELETE" });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        var answer = await Json(refused);
        Assert.False((bool)answer["ok"]!);
        Assert.Single(answer["blockers"]!.AsArray());
        Assert.Empty(auth.Deleted);

        await api.Database.RunAsync("update lots set status = 'cancelled' where seller_id = $1", member);
        // a listing they never finished is no reason to wait: it goes with the account
        var draft = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, vehicle_type, state, suburb, postcode, start_price, method, seller_id)
            values ('draft', 'Roof racks', 'car-parts', 'part', 'NSW', 'Penrith', '2750', 1, 'auction', $1) returning id
            """, member))!;
        Assert.Empty((await Json(await client.GetAsync(new Uri("/api/account/delete", UriKind.Relative))))["blockers"]!.AsArray());
        auth.Refuse = "User not found";
        Assert.True((bool)(await Json(await Post(client, "/api/account/delete", new { confirm = "DELETE" })))["ok"]!);
        Assert.Equal(new[] { member }, auth.Deleted);
        Assert.Equal("cancelled", (string?)await api.Database.RunAsync("select status from lots where id = $1", draft));
        Assert.Equal(("help@tyrebiter.com.au", "Account deleted", $"Member {member} deleted their account (sign-in removal failed: User not found; remove it in Supabase Auth)."),
            email.Sent[0]);
        Assert.Equal("leaving@example.com", email.Sent[1].To);
        Assert.Equal("Your Tyrebiter account has been deleted", email.Sent[1].Subject);
        Assert.StartsWith("Your Tyrebiter account and personal details have been deleted.", email.Sent[1].Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task OneClickUnsubscribe()
    {
        var member = await MemberAsync("unsub@example.com");
        await api.Database.RunAsync("""
            update profiles set notify = '{"marketing": {"email": true, "push": true}, "searches": {"email": true, "sms": true}, "bids": {"email": true}, "ending": "odd"}' where id = $1
            """, member);
        var token = api.Services.GetRequiredService<SignedLinks>().Sign($"u:{member}");
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

        var res = await client.PostAsync(new Uri($"/api/unsubscribe?t={Uri.EscapeDataString(token)}", UriKind.Relative), null);
        Assert.Equal(HttpStatusCode.SeeOther, res.StatusCode);
        Assert.Equal($"https://tyrebiter.com.au/u/{Uri.EscapeDataString(token)}?done=1", res.Headers.Location?.ToString());
        var notify = JsonNode.Parse((string)(await api.Database.RunAsync("select notify::text from profiles where id = $1", member))!)!.AsObject();
        // (jsonb keeps its own key order)
        static void Same(string want, JsonNode? got) => Assert.True(JsonNode.DeepEquals(JsonNode.Parse(want), got), got?.ToJsonString());
        Same("""{"push":true,"sms":false,"email":false}""", notify["marketing"]);
        Same("""{"sms":false,"email":false}""", notify["searches"]);
        Same("""{"sms":false,"email":false}""", notify["ending"]);
        Same("""{"sms":false,"email":false}""", notify["favourites"]);
        Same("""{"email":true}""", notify["bids"]);

        // a mail app's one-click (RFC 8058): the link in the form, a plain 200
        using var form = new FormUrlEncodedContent(new Dictionary<string, string> { ["List-Unsubscribe"] = "One-Click", ["t"] = token });
        var oneClick = await client.PostAsync(new Uri("/api/unsubscribe", UriKind.Relative), form);
        Assert.Equal(HttpStatusCode.OK, oneClick.StatusCode);
        Assert.Equal("Unsubscribed", await oneClick.Content.ReadAsStringAsync());

        var bad = await client.PostAsync(new Uri("/api/unsubscribe?t=u.forged", UriKind.Relative), null);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal("Invalid link", await bad.Content.ReadAsStringAsync());
    }
}
