using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The API for businesses (migration 140), the way the reference site's API is for in-trade sellers: a business member registers an
/// application, our team approves it (until then only its own business can allow it), business members allow it through
/// OAuth 2.0 with PKCE, and it lists (an auction included), changes, photographs and takes down their own listings, reads
/// their questions, sales and updates, as them; tokens are traded each time and stop when a member stops them.
/// </summary>
[Collection("api")]
public sealed class BusinessApiTests(ApiFactory api)
{
    private static int mobiles;

    private static readonly byte[] Jpeg = Convert.FromBase64String(
        "/9j/4AAJSkZJRgABAv/iABVJQ0NfUFJPRklMRQBjb2xvdXJz/+4ACUFkb2JlAGT/2wAGAAECA//AAAgIAAEAAQH/2gAFAQIDEv8ANP/TVnj/2Q==");

    private const string Back = "https://app.adasoft.example/back";

    // the site with somewhere to keep photos
    private WebApplicationFactory<Program>? site;

    private HttpClient New() => (site ?? api).CreateClient();

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<string?> CodeOf(Task<HttpResponseMessage> res) => (string?)(await Json(await res))["code"];

    private async Task<(Guid Id, HttpClient Client)> MemberAsync(string who, bool business = true)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email, encrypted_password) values ($1, $2, 'old')", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Api', mobile = $2, mobile_verified = true, authenticated_at = now(),
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0479{Interlocked.Increment(ref mobiles) + 400000:D6}", char.ToUpperInvariant(who[0]) + who[1..]);
        if (business) await api.Database.RunAsync("update profiles set company_name = $2, membership = 'business' where id = $1", id, $"{char.ToUpperInvariant(who[0])}{who[1..]} Pty Ltd");
        var c = New();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (id, c);
    }

    private async Task<HttpClient> StaffAsync(string who, string role)
    {
        var (id, _) = await MemberAsync(who, business: false);
        await api.Database.RunAsync("update profiles set role = 'admin', mobile_verified = false where id = $1", id);
        await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, new[] { role });
        var c = New();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, $"{who}@example.com", aal: "aal2"));
        return c;
    }

    private static string Verifier() => Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(48));

    private static string Challenge(string verifier) => Base64UrlEncoder.Encode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    private static string Query(string clientId, string scope, string challenge, string state = "s1", string redirect = Back) =>
        $"/api/oauth/authorise?response_type=code&client_id={clientId}&redirect_uri={Uri.EscapeDataString(redirect)}&scope={Uri.EscapeDataString(scope)}&state={state}&code_challenge={challenge}&code_challenge_method=S256";

    /// <summary>The member allows it: the code from where we send them back.</summary>
    private static async Task<string> AllowAsync(HttpClient member, string clientId, string scope, string challenge)
    {
        var go = await Json(await member.PostAsJsonAsync(At("/api/oauth/authorise"), new
        {
            response_type = "code", client_id = clientId, redirect_uri = Back, scope, state = "s1", code_challenge = challenge, code_challenge_method = "S256",
            allow = true, agree = true, version = ListItem.TermsVersion,
        }));
        var url = (string?)go["go"] ?? throw new InvalidOperationException(go.ToJsonString());
        Assert.StartsWith(Back + "?code=", url, StringComparison.Ordinal);
        Assert.EndsWith("&state=s1", url, StringComparison.Ordinal);
        return Uri.UnescapeDataString(url[(Back.Length + "?code=".Length)..url.IndexOf("&state=", StringComparison.Ordinal)]);
    }

    private static async Task<HttpResponseMessage> TokenAsync(HttpClient anon, string clientId, string secret, Dictionary<string, string> form)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, At("/api/oauth/token")) { Content = new FormUrlEncodedContent(form) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{clientId}:{secret}")));
        return await anon.SendAsync(req);
    }

    private HttpClient App(string access)
    {
        var c = New();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", access);
        return c;
    }

    private static object Part(string title = "Hilux bull bar, black") => new
    {
        listing = new Dictionary<string, object>
        {
            ["category"] = "car-parts", ["kind"] = "accessories", ["title"] = title, ["condition"] = "used", ["make"] = "Toyota", ["model"] = "HiLux",
            ["description"] = "Steel bull bar off a 2019 Hilux, black powder coat, light scratches on the left wing.",
            ["suburb"] = "Eagle Farm", ["state"] = "QLD", ["postcode"] = "4009", ["sale"] = "auction", ["start_price"] = 150, ["buy_now"] = 400,
            ["pickup"] = "allowed", ["pay_methods"] = new[] { "bank" },
        },
    };

    [Fact]
    public async Task ABusinessRegistersAnApplicationMembersAllowItAndItListsAnAuctionForThem()
    {
        var media = new FakeMedia();
        using var withMedia = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        site = withMedia;
        using var anon = New();
        var (ada, adaClient) = await MemberAsync("ada");
        var (_, pip) = await MemberAsync("pip", business: false);

        // registering: business members only, the API terms agreed, each part checked in words
        var app = new { name = "Ada Lister", purpose = "Lists our customers' car parts on Tyrebiter from their stock systems, and keeps them in step.",
            website = "https://adasoft.example", contact = "api@adasoft.example", access = "write", callbacks = new[] { Back } };
        var res = await pip.PostAsJsonAsync(At("/api/account/api"), new { op = "register", app, agree = true, version = PublicApi.TermsVersion });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.StartsWith("Only business members can register an application", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        res = await adaClient.PostAsJsonAsync(At("/api/account/api"), new { op = "register", app, agree = false, version = PublicApi.TermsVersion });
        Assert.Equal("Agree to the API terms.", (string?)(await Json(res))["error"]);
        var made = await Json(await adaClient.PostAsJsonAsync(At("/api/account/api"), new { op = "register", app, agree = true, version = PublicApi.TermsVersion }));
        var clientId = (string)made["made"]!["client_id"]!;
        var secret = (string)made["made"]!["secret"]!;
        var appId = (long)made["made"]!["id"]!;
        Assert.StartsWith("tba_", clientId, StringComparison.Ordinal);
        Assert.StartsWith("tbs_", secret, StringComparison.Ordinal);
        Assert.Equal(("waiting", secret[^4..]), ((string?)made["apps"]![0]!["status"], (string?)made["apps"]![0]!["secret_hint"]));
        Assert.DoesNotContain(secret, (await Json(await adaClient.GetAsync(At("/api/account/api")))).ToJsonString(), StringComparison.Ordinal);

        // a wrong application or address is never sent anywhere; a missing challenge goes back as OAuth says it
        var v = Verifier();
        Assert.Equal("bad_client", await CodeOf(adaClient.GetAsync(At(Query("tba_nobody_at_all_here_1234", "read write", Challenge(v))))));
        Assert.Equal("bad_redirect", await CodeOf(adaClient.GetAsync(At(Query(clientId, "read write", Challenge(v), redirect: "https://evil.example/back")))));
        var noPkce = await Json(await adaClient.GetAsync(At(Query(clientId, "read write", "short"))));
        Assert.StartsWith(Back + "?error=invalid_request", (string?)noPkce["redirect"], StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At(Query(clientId, "read write", Challenge(v))))).StatusCode);

        // its own business can allow it while it waits (to build and test it), agreeing to the seller terms for its listings
        var view = await Json(await adaClient.GetAsync(At(Query(clientId, "read write", Challenge(v)))));
        Assert.Equal((true, "write", "Ada Pty Ltd"), ((bool)view["can"]!, (string?)view["access"], (string?)view["app"]!["business"]));
        Assert.Equal(ListItem.TermsVersion, (string?)view["terms"]);
        Assert.Equal(Back + "?error=access_denied&state=s1", (string?)view["deny"]);
        res = await adaClient.PostAsJsonAsync(At("/api/oauth/authorise"), new
        {
            response_type = "code", client_id = clientId, redirect_uri = Back, scope = "read write", state = "s1", code_challenge = Challenge(v), code_challenge_method = "S256", allow = true,
        });
        Assert.Equal("terms", (string?)(await Json(res))["code"]);
        var code = await AllowAsync(adaClient, clientId, "read write", Challenge(v));

        // the code for tokens: with its verifier, once
        var wrong = await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = Verifier() });
        Assert.Equal("invalid_grant", (string?)(await Json(wrong))["error"]);
        code = await AllowAsync(adaClient, clientId, "read write", Challenge(v));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TokenAsync(anon, clientId, "tbs_wrong", new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = v })).StatusCode);
        var tokens = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = v }));
        var access = (string)tokens["access_token"]!;
        var refresh = (string)tokens["refresh_token"]!;
        Assert.Equal(("Bearer", 3600, "read write"), ((string?)tokens["token_type"], (int)tokens["expires_in"]!, (string?)tokens["scope"]));
        Assert.StartsWith("tbx_", access, StringComparison.Ordinal);

        // the catalogue needs no token; everything else does
        var catalogue = await Json(await anon.GetAsync(At("/api/v1/catalogue")));
        Assert.Equal(13, catalogue["categories"]!.AsArray().Count);
        res = await anon.GetAsync(At("/api/v1/me"));
        Assert.Equal((HttpStatusCode.Unauthorized, "invalid_token"), (res.StatusCode, (string?)(await Json(res))["code"]));
        var ada1 = App(access);
        res = await ada1.GetAsync(At("/api/v1/me"));
        var me = await Json(res);
        Assert.Equal(("Ada Lister", "write"), ((string?)me["application"]!["name"], (string?)me["application"]!["access"]));
        Assert.Equal(("1000", "999"), (res.Headers.GetValues("X-RateLimit-Limit").Single(), res.Headers.GetValues("X-RateLimit-Remaining").Single()));
        Assert.True(res.Headers.CacheControl is { NoStore: true, Private: true });

        // an auction, as List an item checks it: a draft, changed, a photo, then listed (car parts list free)
        var invalid = await Json(await ada1.PostAsJsonAsync(At("/api/v1/listings/validate"), new { listing = new { category = "car-parts", kind = "accessories", title = "Bar" } }));
        Assert.Equal(("bad_request", "details"), ((string?)invalid["code"], (string?)invalid["step"]));
        res = await ada1.PostAsJsonAsync(At("/api/v1/listings"), new { listing = new { colour_of_car = "red" } });
        Assert.Equal("bad_request", (string?)(await Json(res))["code"]);
        Assert.Equal(HttpStatusCode.OK, (await ada1.PostAsJsonAsync(At("/api/v1/listings/validate"), Part())).StatusCode);
        res = await ada1.PostAsJsonAsync(At("/api/v1/listings"), Part());
        Assert.True(res.StatusCode == HttpStatusCode.Created, await res.Content.ReadAsStringAsync());
        var draft = await Json(res);
        var id = (long)draft["id"]!;
        Assert.Equal(("draft", "auction", 150.0, 400.0), ((string?)draft["status"], (string?)draft["how"], (double)draft["start_price"]!, (double)draft["buy_now"]!));
        Assert.Equal($"/api/v1/listings/{id}", res.Headers.Location?.ToString());
        Assert.Equal("Hilux bull bar, black", (string?)draft["form"]!["title"]);
        var changed = await Json(await ada1.PutAsJsonAsync(At($"/api/v1/listings/{id}"), new { listing = new { title = "Hilux bull bar, black steel" } }));
        Assert.Equal(("Hilux bull bar, black steel", 150.0), ((string?)changed["title"], (double)changed["start_price"]!));
        using (var form = new MultipartFormDataContent())
        {
            form.Add(new ByteArrayContent(Jpeg), "photo", "bar.jpg");
            res = await ada1.PostAsync(At($"/api/v1/listings/{id}/photos"), form);
        }
        Assert.True(res.StatusCode == HttpStatusCode.Created, await res.Content.ReadAsStringAsync());
        Assert.NotNull((string?)(await Json(res))["id"]);
        var fees = await Json(await ada1.GetAsync(At($"/api/v1/listings/{id}/fees?package=basic")));
        Assert.Equal(0.0, (double)fees["due"]!);
        res = await ada1.PostAsJsonAsync(At($"/api/v1/listings/{id}/list"), new
        {
            package = "basic", run_days = 7, end_hour = 19, pay = "balance", address = "12 Lavarack Ave, Eagle Farm QLD 4009",
            bank = new { name = "Ada Pty Ltd", bsb = "064000", account = "12345678" }, member_name = "adaparts" + string.Concat(Guid.NewGuid().ToString("N")[..4].Select((c) => (char)('a' + (c % 26)))),
        });
        var live = await Json(res);
        Assert.True(res.StatusCode == HttpStatusCode.OK, live.ToJsonString());
        Assert.Equal(("live", 1), ((string?)live["status"], live["photos"]!.AsArray().Count));
        Assert.Equal("market-" + ListItem.TermsVersion, (string?)await api.Database.RunAsync("select version from seller_agreements where lot_id = $1 and status = 'signed'", id));
        var selling = await Json(await ada1.GetAsync(At("/api/v1/listings?status=selling")));
        Assert.Contains(selling["listings"]!.AsArray(), (l) => (long)l!["id"]! == id && ((string?)l["url"])!.EndsWith($"/lot/{id}", StringComparison.Ordinal));
        Assert.Equal("bad_request", (string?)(await Json(await ada1.GetAsync(At("/api/v1/listings?status=everything"))))["code"]);
        Assert.True((await Json(await ada1.GetAsync(At("/api/v1/questions")))).ContainsKey("questions"));
        Assert.True((await Json(await ada1.GetAsync(At("/api/v1/sales")))).ContainsKey("sales"));

        // a sale that falls through, told to us through the API (migration 142): what it can say now, the buyer asked to
        // confirm, then withdrawn when it's going ahead after all; nothing open to withdraw is a conflict
        var (bea, _) = await MemberAsync("bea", business: false);
        var soldLot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, kind, state, suburb, postcode, method, start_price, starts_at, ends_at, seller_id, run_days, end_hour,
              fees, registration, collect_from, package)
            values ('sold', 'Hilux tow bar', 'car-parts', 'accessories', 'QLD', 'Eagle Farm', '4009', 'auction', 50, now() - interval '8 days', now() - interval '1 day', $1, 7, 19,
              '{"pay_mode": "direct"}', 'unregistered', 'seller', 'basic')
            returning id
            """, ada))!;
        var sold = (string)(await api.Database.RunAsync("select create_invoice($1, $2, 120::numeric, 'auction', 1)::text", soldLot, bea))!;
        await api.Database.RunAsync("update invoices set status = 'deposit_paid', due_at = now() + interval '2 days' where id = $1::uuid", sold);
        var sale = (await Json(await ada1.GetAsync(At("/api/v1/sales"))))["sales"]!.AsArray().OfType<JsonObject>().Single((x) => (string?)x["id"] == sold);
        Assert.Null(sale["problem"]);
        Assert.Equal("no_contact|no_pay|pulled_out|agreed|other", string.Join('|', sale["fall_through"]!["reasons"]!.AsArray().Select((r) => (string?)r!["reason"])));
        Assert.NotNull(sale["fall_through"]!["reasons"]![0]!["from"]);
        Assert.Null(sale["fall_through"]!["reasons"]![2]!["from"]);
        res = await ada1.PostAsJsonAsync(At($"/api/v1/sales/{sold}/problem"), new { reason = "no_contact", note = "" });
        Assert.Equal((HttpStatusCode.BadRequest, "bad_request"), (res.StatusCode, (string?)(await Json(res))["code"]));
        var told = await Json(await ada1.PostAsJsonAsync(At($"/api/v1/sales/{sold}/problem"), new { reason = "pulled_out", note = "They found another one" }));
        Assert.Equal(("open", "pulled_out", "They found another one"), ((string?)told["problem"]!["status"], (string?)told["problem"]!["reason"], (string?)told["problem"]!["note"]));
        Assert.Null(told["fall_through"]);
        Assert.Equal(1L, (long)(await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and link = $2", bea, $"/account/invoices/{sold}"))!);
        var back = await Json(await ada1.PostAsync(At($"/api/v1/sales/{sold}/problem/withdraw"), null));
        Assert.Equal("withdrawn", (string?)back["problem"]!["status"]);
        res = await ada1.PostAsync(At($"/api/v1/sales/{sold}/problem/withdraw"), null);
        var nothing = await Json(res);
        Assert.Equal((HttpStatusCode.Conflict, "conflict", PublicApi.Words("noProblem")), (res.StatusCode, (string?)nothing["code"], (string?)nothing["error"]));
        Assert.True((await Json(await ada1.GetAsync(At("/api/v1/updates")))).ContainsKey("next"));

        // a refresh token traded, asking for less; traded twice, the whole chain stops
        var reading = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "refresh_token", ["refresh_token"] = refresh, ["scope"] = "read" }));
        Assert.Equal("read", (string?)reading["scope"]);
        var readOnly = App((string)reading["access_token"]!);
        res = await readOnly.PostAsJsonAsync(At("/api/v1/listings"), Part());
        Assert.Equal((HttpStatusCode.Forbidden, "insufficient_scope"), (res.StatusCode, (string?)(await Json(res))["code"]));
        await api.Database.RunAsync("update api_tokens set replaced_at = now() - interval '1 minute' where hash = $1", Services.StockImport.KeyHash(refresh));
        var reused = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "refresh_token", ["refresh_token"] = refresh }));
        Assert.Equal("invalid_grant", (string?)reused["error"]);
        Assert.Equal(HttpStatusCode.Unauthorized, (await readOnly.GetAsync(At("/api/v1/me"))).StatusCode);

        // another business can't allow it until our team approves it (tech's to decide, saying how it was checked)
        var (sam, samClient) = await MemberAsync("sam");
        var v2 = Verifier();
        var samView = await Json(await samClient.GetAsync(At(Query(clientId, "read", Challenge(v2)))));
        Assert.Equal((false, "not_approved"), ((bool)samView["can"]!, (string?)samView["why"]));
        var sales = await StaffAsync("saul", "sales");
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.PostAsJsonAsync(At("/api/admin/api-app"), new { appId, @do = "approve", note = "Looked fine to me" })).StatusCode);
        var tech = await StaffAsync("tia", "tech");
        var waiting = await Json(await tech.GetAsync(At("/api/admin/queue?kind=apiapp")));
        Assert.Contains(waiting["items"]!.AsArray(), (q) => (string?)q!["id"] == appId.ToString(CultureInfo.InvariantCulture) && (string?)q["facts"]!["name"] == "Ada Lister");
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.GetAsync(At("/api/admin/api-apps"))).StatusCode);
        var listed = await Json(await tech.GetAsync(At("/api/admin/api-apps?status=waiting")));
        Assert.Contains(listed["apps"]!.AsArray(), (a) => (long)a!["id"]! == appId && (string?)a["owner"]!["company"] == "Ada Pty Ltd");
        Assert.Equal(HttpStatusCode.NotFound, (await tech.GetAsync(At("/api/admin/api-apps/999999999"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await tech.PostAsJsonAsync(At("/api/admin/api-app"), new { appId, @do = "approve", note = "ok" })).StatusCode);
        res = await tech.PostAsJsonAsync(At("/api/admin/api-app"), new { appId, @do = "approve", note = "Checked its purpose, site and contact" });
        Assert.Equal("approved", (string?)(await Json(res))["app"]!["status"]);
        Assert.Equal("Checked its purpose, site and contact", (string?)(await Json(await tech.GetAsync(At($"/api/admin/api-apps/{appId}"))))["decided_note"]);
        Assert.Equal("/account/api", (string?)await api.Database.RunAsync("select link from notifications where user_id = $1 and title like 'Your API application is approved%'", ada));
        // a personal member can't allow it, approved or not (the reference site's API is for in-trade sellers)
        Assert.Equal("personal", (string?)(await Json(await pip.GetAsync(At(Query(clientId, "read", Challenge(v2))))))["why"]);
        var samCode = await AllowAsync(samClient, clientId, "read", Challenge(v2));
        var samTokens = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "authorization_code", ["code"] = samCode, ["redirect_uri"] = Back, ["code_verifier"] = v2 }));
        Assert.Equal("read", (string?)samTokens["scope"]);
        var sam1 = App((string)samTokens["access_token"]!);
        Assert.Equal(0, (await Json(await sam1.GetAsync(At("/api/v1/listings?status=all"))))["total"]!.GetValue<int>());
        res = await sam1.GetAsync(At($"/api/v1/listings/{id}"));
        Assert.Equal((HttpStatusCode.NotFound, "not_found"), (res.StatusCode, (string?)(await Json(res))["code"]));

        // 1,000 calls an hour through each application, then until the next hour
        await api.Database.RunAsync("update api_grants set hour_calls = 1000, hour_start = date_trunc('hour', now()) where user_id = $1", sam);
        res = await sam1.GetAsync(At("/api/v1/me"));
        Assert.Equal((HttpStatusCode.TooManyRequests, "rate_limited"), (res.StatusCode, (string?)(await Json(res))["code"]));
        Assert.True(res.Headers.RetryAfter is not null);
        await api.Database.RunAsync("update api_grants set hour_calls = 0 where user_id = $1", sam);

        // Sam stops it on their own page: at once
        var page = await Json(await samClient.GetAsync(At("/api/account/api")));
        var grant = (long)page["grants"]![0]!["id"]!;
        Assert.Equal(("Ada Lister", "read"), ((string?)page["grants"]![0]!["app"], (string?)page["grants"]![0]!["access"]));
        await samClient.PostAsJsonAsync(At("/api/account/api"), new { op = "stop", id = grant });
        Assert.Equal(HttpStatusCode.Unauthorized, (await sam1.GetAsync(At("/api/v1/me"))).StatusCode);

        // a new secret: the old one stops at once
        var renewed = await Json(await adaClient.PostAsJsonAsync(At("/api/account/api"), new { op = "secret", id = appId }));
        var oldSecret = secret;
        secret = (string)renewed["made"]!["secret"]!;
        Assert.Equal(clientId, (string?)renewed["made"]!["client_id"]);
        code = await AllowAsync(adaClient, clientId, "read write", Challenge(v));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TokenAsync(anon, clientId, oldSecret, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = v })).StatusCode);

        // the application gives a token back; a new password stops every application (the reference site's rule)
        code = await AllowAsync(adaClient, clientId, "read write", Challenge(v));
        tokens = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = v }));
        var ada2 = App((string)tokens["access_token"]!);
        Assert.Equal(HttpStatusCode.OK, (await ada2.GetAsync(At("/api/v1/me"))).StatusCode);
        using (var req = new HttpRequestMessage(HttpMethod.Post, At("/api/oauth/revoke")) { Content = new FormUrlEncodedContent(new Dictionary<string, string> { ["token"] = (string)tokens["refresh_token"]! }) })
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{clientId}:{secret}")));
            Assert.Equal(HttpStatusCode.OK, (await anon.SendAsync(req)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await ada2.GetAsync(At("/api/v1/me"))).StatusCode);
        code = await AllowAsync(adaClient, clientId, "read write", Challenge(v));
        tokens = await Json(await TokenAsync(anon, clientId, secret, new() { ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = Back, ["code_verifier"] = v }));
        var ada3 = App((string)tokens["access_token"]!);
        res = await ada3.PostAsJsonAsync(At($"/api/v1/listings/{id}/withdraw"), new { reason = "not_selling" });
        Assert.Equal("withdrawn", (string?)(await Json(res))["status"]);
        await api.Database.RunAsync("update auth.users set encrypted_password = 'new' where id = $1", ada);
        Assert.Equal(HttpStatusCode.Unauthorized, (await ada3.GetAsync(At("/api/v1/me"))).StatusCode);

        // the admin log names the application
        Assert.Equal("ok", (string?)await api.Database.RunAsync("select outcome from admin_audit where action = 'api-app' and target = $1 order by id desc limit 1", $"appId:{appId}"));
    }
}
