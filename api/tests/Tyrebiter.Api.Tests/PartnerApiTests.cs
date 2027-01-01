using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The partner API (migration 81): a business connects its dealer software on the dealer dashboard (its owner and
/// managers only); the software trades its client ID and secret for a token (OAuth 2.0's client credentials), then lists,
/// changes and takes down the business's stock by its stock numbers, with a stock file's own rules, and collects its
/// leads and answers its questions, the activity list saying it was the software. Switched off, it stops at once.
/// </summary>
[Collection("api")]
public sealed class PartnerApiTests(ApiFactory api)
{
    private static int mobiles;

    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAQEAAAEBCAIAAAABAgMEAAAACXBIWXMCAgICAgICAgIBAgMEAAAAA0lEQVQFBgcBAgMEAAAAAElFTkQBAgME");

    private static readonly string[] AllAcks = ["stock", "price", "duties", "true", "handover"];
    private static readonly string[] Both = ["stock", "leads"];
    private static readonly string[] StockOnly = ["stock"];
    private static readonly string[] LeadsOnly = ["leads"];
    private static readonly string[] PickT1 = ["T1"];
    private static readonly string[] PickT9 = ["T9"];
    private static readonly long[] PickMissing = [999999999L];
    private static readonly double[] PickHalf = [1.5];
    private static readonly string[] PickBlank = [" "];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Partner', mobile = $2, mobile_verified = true,
              company_name = $3 || ' Motors Pty Ltd', abn = '51824753556', id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 800000:D6}", first);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    /// <summary>A business's store, approved, its licence checked, on a Lite package of 10 listings, its first month paid (test mode).</summary>
    private async Task<long> PackageAsync(HttpClient client, string name)
    {
        var slug = "partner-" + Guid.NewGuid().ToString("N")[..10];
        var id = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name, dealer_licence = "3402222", dealer_licence_state = "QLD" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", id);
        await api.Database.RunAsync("update store_private set licence_checked_at = now() where store_id = $1", id);
        Assert.Equal("set", (string?)(await Json(await client.PostAsJsonAsync(At("/api/stores/plan"), new { plan = "lite", limit = 10 })))["when"]);
        Assert.True((bool)(await Json(await client.PostAsJsonAsync(At("/api/stores/subscribe"), new { })))["live"]!);
        return id;
    }

    private static Task<HttpResponseMessage> Software(HttpClient client, object body) => client.PostAsJsonAsync(At("/api/dealer/software"), body);

    /// <summary>The client ID and secret traded for a token, by HTTP Basic (RFC 6749 section 2.3.1).</summary>
    private static async Task<HttpResponseMessage> TokenAsync(HttpClient anon, string clientId, string secret, string? scope = null)
    {
        var form = new Dictionary<string, string> { ["grant_type"] = "client_credentials" };
        if (scope is not null) form["scope"] = scope;
        using var req = new HttpRequestMessage(HttpMethod.Post, At("/api/partner/token")) { Content = new FormUrlEncodedContent(form) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{clientId}:{secret}")));
        return await anon.SendAsync(req);
    }

    private static HttpClient Bearer(HttpClient client, string token)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private static Task<HttpResponseMessage> Put(HttpClient client, string reference, object body) =>
        client.PutAsJsonAsync(At($"/api/partner/v1/stock/{Uri.EscapeDataString(reference)}"), body);

    // -----------------------------------------------------------------------------------------------------------------
    // Connecting software, and its tokens
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task ABusinessConnectsItsSoftwareWhichTradesItsSecretForATokenAndCanBeSwitchedOff()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var anon = host.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/software"))).StatusCode);
        var owner = await MemberAsync("partner-owner@example.com", "Pia");
        var client = Signed(host.CreateClient(), owner, "partner-owner@example.com");
        // no store, nothing to connect
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(At("/api/dealer/software"))).StatusCode);
        var store = await PackageAsync(client, "Pia Motors");

        var list = await Json(await client.GetAsync(At("/api/dealer/software")));
        Assert.Equal((0, Partner.Limits.Connections), (list["connections"]!.AsArray().Count, (int)list["max"]!));
        var res = await Software(client, new { op = "connect", name = "x", scopes = Both });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("Give it the name of the software, 2 to 60 characters.", await Error(res));
        Assert.Equal("Choose what it can do: your stock, your leads, or both.", await Error(await Software(client, new { op = "connect", name = "DealerSoft", scopes = Array.Empty<string>() })));
        Assert.Equal(Partner.Words("unknown"), await Error(await Software(client, new { op = "nothing" })));

        // connected: its client ID and secret, the secret shown once (kept as a hash), and in the activity list
        res = await Software(client, new { op = "connect", name = "  DealerSoft   DMS ", scopes = Both });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore);
        var made = await Json(res);
        var clientId = (string)made["made"]!["client_id"]!;
        var secret = (string)made["made"]!["secret"]!;
        Assert.StartsWith("tbc_", clientId, StringComparison.Ordinal);
        Assert.StartsWith("tbs_", secret, StringComparison.Ordinal);
        var connection = made["connections"]!.AsArray().Single()!;
        Assert.Equal(("DealerSoft DMS", clientId, secret[^4..], "leads,stock", "Pia Partner"), ((string?)connection["name"], (string?)connection["client_id"], (string?)connection["hint"],
            string.Join(',', connection["scopes"]!.AsArray().Select((s) => (string)s!)), (string?)connection["made_by"]));
        Assert.Null(connection["secret"]);
        Assert.Equal(StockImport.KeyHash(secret), (string?)await api.Database.RunAsync("select secret_hash from partner_clients where client_id = $1", clientId));
        Assert.DoesNotContain(secret, (await client.GetStringAsync(At("/api/dealer/software"))), StringComparison.Ordinal);
        Assert.Equal("api_connect|DealerSoft DMS", (string?)await api.Database.RunAsync(
            "select action || '|' || (detail->>'name') from store_activity where store_id = $1 order by id desc limit 1", store));

        // a team member whose role doesn't include the settings can't
        var sellerId = await MemberAsync("partner-sales@example.com", "Sol");
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, invited_by, joined_at) values ($1, 'partner-sales@example.com', $2, 'sales', 'active', $3, now())",
            store, sellerId, owner);
        var sales = Signed(host.CreateClient(), sellerId, "partner-sales@example.com");
        res = await sales.GetAsync(At("/api/dealer/software"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("Only the business's owner or a manager can change its settings.", await Error(res));
        Assert.Equal(HttpStatusCode.Forbidden, (await Software(sales, new { op = "connect", name = "Sneaky", scopes = Both })).StatusCode);

        // the token: OAuth 2.0's client credentials, by HTTP Basic or in the form; never kept by a cache
        res = await TokenAsync(anon, clientId, secret);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore);
        var token = await Json(res);
        Assert.StartsWith("tbt_", (string?)token["access_token"], StringComparison.Ordinal);
        Assert.Equal(("Bearer", 3600, "leads stock"), ((string?)token["token_type"], (int)token["expires_in"]!, (string?)token["scope"]));
        Assert.Equal(StockImport.KeyHash((string)token["access_token"]!), (string?)await api.Database.RunAsync(
            "select t.hash from partner_tokens t join partner_clients c on c.id = t.client where c.client_id = $1 order by t.made_at desc limit 1", clientId));
        var form = await anon.PostAsync(At("/api/partner/token"), new FormUrlEncodedContent(new Dictionary<string, string>
            { ["grant_type"] = "client_credentials", ["client_id"] = clientId, ["client_secret"] = secret, ["scope"] = "stock" }));
        Assert.Equal("stock", (string?)(await Json(form))["scope"]);

        // asked for the wrong way, each in OAuth 2.0's own words
        res = await TokenAsync(anon, clientId, secret + "x");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Equal("Basic", res.Headers.WwwAuthenticate.Single().Scheme);
        var oauth = await Json(res);
        Assert.Equal(("invalid_client", Partner.Words("oauth.invalid_client")), ((string?)oauth["error"], (string?)oauth["error_description"]));
        Assert.Equal("invalid_scope", (string?)(await Json(await TokenAsync(anon, clientId, secret, "stock admin")))["error"]);
        var wrong = await anon.PostAsync(At("/api/partner/token"), new FormUrlEncodedContent(new Dictionary<string, string> { ["grant_type"] = "password", ["username"] = "a", ["password"] = "b" }));
        Assert.Equal((HttpStatusCode.BadRequest, "unsupported_grant_type"), (wrong.StatusCode, (string?)(await Json(wrong))["error"]));
        var json = await anon.PostAsJsonAsync(At("/api/partner/token"), new { grant_type = "client_credentials", client_id = clientId, client_secret = secret });
        Assert.Equal((HttpStatusCode.BadRequest, "invalid_request"), (json.StatusCode, (string?)(await Json(json))["error"]));

        // a connection that can only see its leads asks for its stock in vain
        res = await Software(client, new { op = "connect", name = "LeadDesk", scopes = LeadsOnly });
        var leadsOnly = (await Json(res))["made"]!;
        Assert.Equal("invalid_scope", (string?)(await Json(await TokenAsync(anon, (string)leadsOnly["client_id"]!, (string)leadsOnly["secret"]!, "stock")))["error"]);

        // calls: without a token, with one that isn't ours, and with one that's good
        var plain = host.CreateClient();
        res = await plain.GetAsync(At("/api/partner/v1/account"));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Equal("Bearer realm=\"Tyrebiter\"", res.Headers.WwwAuthenticate.ToString());
        Assert.Equal(("invalid_token", Partner.Words("noToken")), ((string?)(await Json(res))["code"], await Error(res)));
        res = await Bearer(host.CreateClient(), "tbt_" + new string('x', 43)).GetAsync(At("/api/partner/v1/account"));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Contains("error=\"invalid_token\"", res.Headers.WwwAuthenticate.ToString(), StringComparison.Ordinal);
        // a member's own session is never a software token
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(At("/api/partner/v1/account"))).StatusCode);
        var software = Bearer(host.CreateClient(), (string)token["access_token"]!);
        res = await software.GetAsync(At("/api/partner/v1/account"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var account = await Json(res);
        Assert.Equal(("Pia Motors", "DealerSoft DMS", false, "gst", Stock.Words("cant.gst")), ((string?)account["business"]!["name"], (string?)account["connection"]!["name"],
            (bool)account["ready"]!, (string?)account["reason"], (string?)account["reason_words"]));
        Assert.Equal(("lite", 10, 0, 10), ((string?)account["package"]!["level"], (int)account["package"]!["limit"]!, (int)account["package"]!["used"]!, (int)account["package"]!["room"]!));
        Assert.EndsWith("/stores/" + (string?)account["business"]!["store"], (string?)account["business"]!["url"], StringComparison.Ordinal);
        Assert.Equal(true, await api.Database.RunAsync("select used_at is not null from partner_clients where client_id = $1", clientId));

        // the metadata needs no token, and is kept at the edge
        res = await plain.GetAsync(At("/api/partner/v1/metadata"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("s-maxage", res.Headers.CacheControl!.ToString(), StringComparison.Ordinal);
        var meta = await Json(res);
        Assert.Contains(meta["fields"]!.AsArray(), (f) => (string?)f!["key"] == "asking_price" && (bool)f["need"]!);
        Assert.DoesNotContain(meta["fields"]!.AsArray(), (f) => (string?)f!["key"] is "stock_ref" or "status");
        Assert.Contains(meta["categories"]!.AsArray(), (c) => (string?)c!["key"] == "cars");
        // car parts and car stereos too, Buy Now only (migration 91)
        Assert.Contains(meta["categories"]!.AsArray(), (c) => (string?)c!["key"] == "car-parts");
        Assert.Contains(meta["fields"]!.AsArray(), (f) => (string?)f!["key"] == "quantity");

        // switched off: its tokens stop at once, and its secret gets no more
        var id = (long)connection["id"]!;
        res = await Software(client, new { op = "switch-off", id });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.DoesNotContain((await Json(res))["connections"]!.AsArray(), (c) => (long)c!["id"]! == id);
        Assert.Equal("That connection has already been switched off.", await Error(await Software(client, new { op = "switch-off", id })));
        Assert.Equal(HttpStatusCode.Unauthorized, (await software.GetAsync(At("/api/partner/v1/account"))).StatusCode);
        Assert.Equal("invalid_client", (string?)(await Json(await TokenAsync(anon, clientId, secret)))["error"]);
        Assert.Equal("api_disconnect|DealerSoft DMS", (string?)await api.Database.RunAsync(
            "select action || '|' || (detail->>'name') from store_activity where store_id = $1 order by id desc limit 1", store));
    }

    [Fact]
    public async Task OurTeamSwitchesOffOneConnectionWithoutSuspendingTheBusiness()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var anon = host.CreateClient();
        var owner = await MemberAsync("partner-off-owner@example.com", "Pam");
        var client = Signed(host.CreateClient(), owner, "partner-off-owner@example.com");
        var store = await PackageAsync(client, "Pam Motors");
        var dms = (await Json(await Software(client, new { op = "connect", name = "DealerSoft DMS", scopes = Both })))["made"]!;
        var desk = (await Json(await Software(client, new { op = "connect", name = "LeadDesk", scopes = LeadsOnly })))["made"]!;
        var (dmsId, dmsSecret) = ((string)dms["client_id"]!, (string)dms["secret"]!);
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, dmsId, dmsSecret)))["access_token"]!);
        Assert.Equal(HttpStatusCode.OK, (await software.GetAsync(At("/api/partner/v1/account"))).StatusCode);
        var id = (long)(await api.Database.RunAsync("select id from partner_clients where client_id = $1", dmsId))!;

        // staff: an admin past two-step sign-in, taken off the team again at the end (staff alerts reach the first 20 only)
        var staffId = await MemberAsync("partner-off-staff@example.com", "Sam");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        using var staff = host.CreateClient();
        staff.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(staffId, "partner-off-staff@example.com", aal: "aal2"));
        const string why = "Its secret was posted in a public forum";
        try
        {
            // only our team, and switching it off says why
            var res = await client.PostAsJsonAsync(At("/api/admin/software-off"), new { id, note = why });
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/software-off"), new { id, note = "no" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, await Error(res));

            // switched off: its token and secret are no good at once, the other connection works on
            res = await staff.PostAsJsonAsync(At("/api/admin/software-off"), new { id, note = why });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(AdminActions.Word("softwareOff"), (string?)(await Json(res))["note"]);
            Assert.Equal(HttpStatusCode.Unauthorized, (await software.GetAsync(At("/api/partner/v1/account"))).StatusCode);
            Assert.Equal("invalid_client", (string?)(await Json(await TokenAsync(anon, dmsId, dmsSecret)))["error"]);
            Assert.Equal(HttpStatusCode.OK, (await TokenAsync(anon, (string)desk["client_id"]!, (string)desk["secret"]!)).StatusCode);
            Assert.Equal("That connection has already been switched off.", await Error(await staff.PostAsJsonAsync(At("/api/admin/software-off"), new { id, note = why })));

            // the owner is told why; the Software page says so; nothing else is suspended
            Assert.Equal("seller|/dealer/software", (string?)await api.Database.RunAsync(
                "select kind || '|' || link from notifications where user_id = $1 and title = 'We''ve switched off one of your software connections'", owner));
            var page = await Json(await client.GetAsync(At("/api/dealer/software")));
            Assert.Equal("LeadDesk", (string?)page["connections"]!.AsArray().Single()!["name"]);
            var stopped = page["stopped"]!.AsArray().Single()!;
            Assert.Equal(("DealerSoft DMS", why, dmsSecret[^4..]), ((string?)stopped["name"], (string?)stopped["why"], (string?)stopped["hint"]));
            Assert.Equal("active|false", (string?)await api.Database.RunAsync("select s.status || '|' || p.suspended from stores s join profiles p on p.id = s.owner_id where s.id = $1", store));

            // staff see both on Admin -> Stores, and it's in the admin log
            var row = (await Json(await staff.GetAsync(At("/api/admin/stores"))))["rows"]!.AsArray().Single((x) => (long)x!["id"]! == store)!;
            var connections = row["software"]!.AsArray();
            Assert.Equal(("LeadDesk", null), ((string?)connections[0]!["name"], (string?)connections[0]!["revoked_at"]));
            Assert.Equal(("DealerSoft DMS", why), ((string?)connections[1]!["name"], (string?)connections[1]!["revoked_why"]));
            Assert.Null(connections[1]!["secret_hash"]);
            Assert.Equal($"software-off|id:{id}|ok", (string?)await api.Database.RunAsync(
                "select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 and outcome = 'ok' order by id desc limit 1", staffId));
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("""
                delete from outbox where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, "partner-off-staff@example.com", staffId.ToString());
            await api.Database.RunAsync("""
                delete from notifications where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, "partner-off-staff@example.com", staffId.ToString());
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Stock
    // -----------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task SoftwareListsChangesAndTakesDownStockByItsStockNumbers()
    {
        var web = new FakeWeb();
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:TestMode", "true");
            b.ConfigureTestServices((s) =>
            {
                s.AddSingleton<IWebFetch>(web);
                s.AddSingleton<IMediaStore>(media);
            });
        });
        var stock = host.Services.GetRequiredService<StockImport>();
        var owner = await MemberAsync("partner-stock@example.com", "Ross");
        var client = Signed(host.CreateClient(), owner, "partner-stock@example.com");
        var store = await PackageAsync(client, "Ross Motors");
        var made = (await Json(await Software(client, new { op = "connect", name = "StockMaster", scopes = Both })))["made"]!;
        var anon = host.CreateClient();
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)made["client_id"]!, (string)made["secret"]!)))["access_token"]!);
        var hilux = new
        {
            make = "Toyota", model = "HiLux", variant = "SR5", year = 2019, kind = "Dual cab utility", odometer = "84,500 km", transmission = "Automatic", fuel = "Diesel",
            asking_price = 52990, description = "One owner, full service history, new tyres and a tow bar.", registered = false,
        };

        // not ready until the business has finished its stock settings
        var res = await Put(software, "A1", hilux);
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        var refused = await Json(res);
        Assert.Equal(("not_ready", "gst", Stock.Words("cant.gst")), ((string?)refused["code"], (string?)refused["reason"], (string?)refused["error"]));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/dealer/stock-upload"),
            new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);
        Assert.True((bool)(await Json(await software.GetAsync(At("/api/partner/v1/account"))))["ready"]!);

        // listed: an asking price, live at once without photos, covered by the package
        res = await Put(software, "A1", hilux);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        Assert.Equal("/api/partner/v1/stock/A1", res.Headers.Location!.OriginalString);
        var put = await Json(res);
        var a1 = put["listing"]!;
        Assert.Equal(("added", "A1", "live", "2019 Toyota HiLux SR5", "cars", "ute"), ((string?)put["result"], (string?)a1["stock_number"], (string?)a1["status"],
            (string?)a1["title"], (string?)a1["category"], (string?)a1["kind"]));
        Assert.Equal((52990m, "Eagle Farm", "QLD", true), ((decimal)a1["price"]!, (string?)a1["suburb"], (string?)a1["state"], (bool)a1["covered"]!));
        var a1Id = (long)a1["listing_id"]!;
        Assert.EndsWith($"/lot/{a1Id}", (string?)a1["url"], StringComparison.Ordinal);
        Assert.Equal("live|classified|lite|stock-" + ListItem.TermsVersion, (string?)await api.Database.RunAsync(
            "select concat_ws('|', l.status, l.method, l.dealer_tier, a.version) from lots l join seller_agreements a on a.lot_id = l.id where l.id = $1", a1Id));
        // brought in as its own (api) import, never in the latest files
        Assert.Equal("api|StockMaster|done", (string?)await api.Database.RunAsync(
            "select concat_ws('|', source, file_name, status) from stock_imports where seller_id = $1 order by id desc limit 1", owner));
        Assert.DoesNotContain((await Json(await client.GetAsync(At("/api/dealer/stock-upload"))))["imports"]!.AsArray(), (i) => (string?)i!["source"] == "api");

        // the same again changes nothing; a new price changes it; what it can't be is said in List an item's words
        Assert.Equal("unchanged", (string?)(await Json(await Put(software, "A1", hilux)))["result"]);
        res = await Put(software, "a1", new { asking_price = "$51,990" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        put = await Json(res);
        Assert.Equal(("changed", 51990m), ((string?)put["result"], (decimal)put["listing"]!["price"]!));
        res = await Put(software, "A1", new { description = "Ring Sam on 0400 000 000 any time" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, res.StatusCode);
        Assert.Equal(("problem", "Leave phone numbers, emails and websites out of the description: buyers ask through Tyrebiter."),
            ((string?)(await Json(res))["code"], await Error(res)));
        res = await Put(software, "A1", new { colour_code = "040" });
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("badField", ("field", "colour_code"))), (res.StatusCode, await Error(res)));
        res = await Put(software, "A1", new { make = new { name = "Toyota" } });
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("badValue", ("field", "make"))), (res.StatusCode, await Error(res)));
        res = await Put(software, "A1", new { stock_number = "B9", asking_price = 1 });
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("refMismatch")), (res.StatusCode, await Error(res)));
        res = await Put(software, "A1", new { photos = "https://img.example/a.jpg" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        res = await software.PutAsync(At("/api/partner/v1/stock/A1"), new StringContent("[1, 2]", Encoding.UTF8, "application/json"));
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("badBody")), (res.StatusCode, await Error(res)));
        res = await Put(software, new string('Z', Stock.Limits.RefChars + 1), hilux);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(51990m, (decimal)(await Json(await software.GetAsync(At("/api/partner/v1/stock/A1"))))["price"]!);

        // one with photos (and a "/" in its stock number) waits for them, then goes live
        const string P1 = "https://photos.ross.example/b2-1.jpg";
        web.Files[P1] = new WebFile(Png, "image/png", null);
        res = await Put(software, "B/2", new { make = "Toyota", model = "Corolla", year = 2020, kind = "Hatchback", asking_price = 23990,
            description = "Tidy little hatch, serviced by us, ready to go.", registered = false, photos = new[] { P1 } });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        Assert.Equal("/api/partner/v1/stock/B%2F2", res.Headers.Location!.OriginalString);
        var b2 = (await Json(res))["listing"]!;
        Assert.Equal(("B/2", "waiting", 1), ((string?)b2["stock_number"], (string?)b2["status"], (int)b2["photos"]!["waiting"]!));
        var b2Id = (long)b2["listing_id"]!;
        for (var attempt = 0; attempt < 30 && (string?)await api.Database.RunAsync("select status from lots where id = $1", b2Id) != "live"; attempt++)
        {
            await api.Database.RunAsync("update stock_photos set lease_until = null where lot_id = $1 and status = 'waiting'", b2Id);
            await stock.PhotosAsync(TimeSpan.FromSeconds(20));
            await Task.Delay(100);
        }
        b2 = await Json(await software.GetAsync(At("/api/partner/v1/stock/B%2F2")));
        Assert.Equal(("live", 1, 0), ((string?)b2["status"], (int)b2["photos"]!["count"]!, (int)b2["photos"]!["waiting"]!));

        // the business's stock, a page at a time
        var page = await Json(await software.GetAsync(At("/api/partner/v1/stock?page_size=1")));
        Assert.Equal((1, 1, 2), ((int)page["page"]!, (int)page["page_size"]!, (int)page["total"]!));
        Assert.Equal("B/2", (string?)page["listings"]![0]!["stock_number"]);
        Assert.Equal("A1", (string?)(await Json(await software.GetAsync(At("/api/partner/v1/stock?page=2&page_size=1"))))["listings"]![0]!["stock_number"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await software.GetAsync(At("/api/partner/v1/stock?status=gone"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await software.GetAsync(At("/api/partner/v1/stock?page_size=500"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await software.GetAsync(At("/api/partner/v1/stock/NOPE"))).StatusCode);

        // while a stock file comes in, the API waits its turn
        var running = (long)(await api.Database.RunAsync("insert into stock_imports (store_id, seller_id, source, status) values ($1, $2, 'upload', 'running') returning id", store, owner))!;
        res = await Put(software, "C3", hilux);
        Assert.Equal((HttpStatusCode.Conflict, "running", "60"), (res.StatusCode, (string?)(await Json(res))["code"], res.Headers.RetryAfter!.ToString()));
        await api.Database.RunAsync("update stock_imports set status = 'stopped' where id = $1", running);

        // a package with no room left
        await api.Database.RunAsync("update store_private set listing_limit = 2 where store_id = $1", store);
        res = await Put(software, "C3", hilux);
        Assert.Equal((HttpStatusCode.Conflict, "full", Stock.Words("full")), (res.StatusCode, (string?)(await Json(res))["code"], await Error(res)));
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from lots where seller_id = $1 and stock_ref = 'C3'", owner));
        await api.Database.RunAsync("update store_private set listing_limit = 10 where store_id = $1", store);

        // taken down: sold, or no longer for sale (by the software, as the business sees it)
        res = await software.DeleteAsync(At("/api/partner/v1/stock/A1?sold=true"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        put = await Json(res);
        Assert.Equal(("sold", "sold", "sold"), ((string?)put["result"], (string?)put["listing"]!["status"], (string?)put["listing"]!["ended_by"]));
        put = await Json(await software.DeleteAsync(At("/api/partner/v1/stock/B%2F2")));
        Assert.Equal(("down", "ended", "software"), ((string?)put["result"], (string?)put["listing"]!["status"], (string?)put["listing"]!["ended_by"]));
        Assert.Equal("Taken down by your software", (string?)await api.Database.RunAsync("select withdrawn_reason from lot_private where lot_id = $1", b2Id));
        res = await software.DeleteAsync(At("/api/partner/v1/stock/A1"));
        Assert.Equal((HttpStatusCode.NotFound, Partner.Words("notFound")), (res.StatusCode, await Error(res)));
        var ended = await Json(await software.GetAsync(At("/api/partner/v1/stock?status=ended")));
        Assert.Equal(2, (int)ended["total"]!);
        Assert.Equal(0, (int)(await Json(await software.GetAsync(At("/api/partner/v1/stock"))))["total"]!);
        // a stock number the software took down can be listed again straight away (one the business takes down itself waits)
        Assert.Equal(HttpStatusCode.Created, (await Put(software, "B/2", new { make = "Toyota", model = "Corolla", year = 2020, kind = "Hatchback", asking_price = 22990,
            description = "Tidy little hatch, serviced by us, ready to go.", registered = false })).StatusCode);

        // a connection for leads only can't touch the stock
        var leadsOnly = (await Json(await Software(client, new { op = "connect", name = "LeadDesk", scopes = LeadsOnly })))["made"]!;
        var desk = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)leadsOnly["client_id"]!, (string)leadsOnly["secret"]!)))["access_token"]!);
        res = await desk.GetAsync(At("/api/partner/v1/stock"));
        Assert.Equal((HttpStatusCode.Forbidden, "insufficient_scope", Partner.Words("scope.stock")), (res.StatusCode, (string?)(await Json(res))["code"], await Error(res)));
        Assert.Contains("scope=\"stock\"", res.Headers.WwwAuthenticate.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task SoftwareListsAPartsBusinesssPartsBuyNowOnlyWithoutAPackage()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await MemberAsync("partner-parts@example.com", "Pia");
        var client = Signed(host.CreateClient(), owner, "partner-parts@example.com");
        // a store on show on its own, with no dealer package
        var slug = "parts-" + Guid.NewGuid().ToString("N")[..10];
        var store = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Pia Parts" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        Assert.True((bool)(await Json(await client.PostAsJsonAsync(At("/api/stores/subscribe"), new { })))["live"]!);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/dealer/stock-upload"),
            new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);
        var made = (await Json(await Software(client, new { op = "connect", name = "PartsBase", scopes = Both })))["made"]!;
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(host.CreateClient(), (string)made["client_id"]!, (string)made["secret"]!)))["access_token"]!);
        Assert.Contains((await Json(await software.GetAsync(At("/api/partner/v1/metadata"))))["categories"]!.AsArray(), (c) => (string?)c!["key"] == "car-parts");

        // a part: Buy Now only, its price for one, how many, its condition, pick-up and shipping
        var alternator = new
        {
            category = "Car parts", kind = "Engine", title = "Bosch alternator 12V 90A", description = "Tested and working, with a three month warranty from us.",
            make = "Toyota", model = "HiLux", condition = "Used", asking_price = 35, quantity = 5, pickup = "Yes", shipping = "15=Courier Australia-wide; 8=Brisbane metro",
            ship_per = false,
        };
        var res = await Put(software, "P1", alternator);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var listing = (await Json(res))["listing"]!;
        Assert.Equal(("live", "buy_now", 35d, 5, 0, "used"), ((string?)listing["status"], (string?)listing["how"], (double)listing["price"]!, (int)listing["quantity"]!,
            (int)listing["sold_count"]!, (string?)listing["condition"]));
        Assert.Equal("order|2", (string?)await api.Database.RunAsync(
            "select ship_per || '|' || jsonb_array_length(shipping) from lots where seller_id = $1 and stock_ref = 'P1'", owner));
        // anything else needs a dealer package
        res = await Put(software, "C1", new { make = "Toyota", model = "HiLux", year = 2019, kind = "Ute", asking_price = 52990, registered = false,
            description = "One owner, full service history, new tyres and a tow bar." });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, Stock.Words("needPackage")), (res.StatusCode, await Error(res)));

        // two sold: its quantity is how many are left, and only that changes (said in a note)
        await api.Database.RunAsync("update lots set quantity_sold = 2 where seller_id = $1 and stock_ref = 'P1'", owner);
        res = await Put(software, "P1", new { quantity = 4, asking_price = 30 });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var put = await Json(res);
        Assert.Equal(("changed", Stock.Words("soldStays"), 4, 35d), ((string?)put["result"], (string?)put["note"], (int)put["listing"]!["quantity"]!, (double)put["listing"]!["price"]!));
        res = await Put(software, "P1", new { asking_price = 30 });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, Stock.Words("soldLocked")), (res.StatusCode, await Error(res)));
        // none left: down, as out of stock
        put = await Json(await Put(software, "P1", new { quantity = 0 }));
        Assert.Equal(("down", "ended", "stock"), ((string?)put["result"], (string?)put["listing"]!["status"], (string?)put["listing"]!["ended_by"]));
    }

    [Fact]
    public async Task SoftwareGivesAListingItsYouTubeVideoAndTakesItOff()
    {
        // a listing's video (migration 126): its link or key, checked with YouTube as one added by hand is
        var youtube = new FakeVideoCheck();
        youtube.Says["PrivateVid2"] = VideoState.Not;
        using var host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:TestMode", "true");
            b.ConfigureTestServices((s) => s.AddSingleton<IVideoCheck>(youtube));
        });
        var owner = await MemberAsync("partner-video@example.com", "Vic");
        var client = Signed(host.CreateClient(), owner, "partner-video@example.com");
        var slug = "video-" + Guid.NewGuid().ToString("N")[..10];
        var store = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Vic Parts" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", store);
        Assert.True((bool)(await Json(await client.PostAsJsonAsync(At("/api/stores/subscribe"), new { })))["live"]!);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(At("/api/dealer/stock-upload"),
            new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);
        var made = (await Json(await Software(client, new { op = "connect", name = "PartsBase", scopes = StockOnly })))["made"]!;
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(host.CreateClient(), (string)made["client_id"]!, (string)made["secret"]!)))["access_token"]!);
        Assert.Contains((await Json(await software.GetAsync(At("/api/partner/v1/metadata"))))["fields"]!.AsArray(), (f) => (string?)f!["key"] == "video");

        // listed with its Share link: kept as the listing's own video, its page on YouTube in the answer
        var res = await Put(software, "V1", new
        {
            category = "Car parts", kind = "Engine", title = "Bosch starter motor 12V", description = "Tested and working, with a three month warranty from us.",
            condition = "Used", asking_price = 120, quantity = 2, pickup = "Yes", shipping = "Free", video = "https://youtu.be/dQw4w9WgXcQ?si=Kq2",
        });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var put = await Json(res);
        Assert.Equal(("added", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), ((string?)put["result"], (string?)put["listing"]!["video"]));
        Assert.Null(put["note"]);
        Assert.Contains("dQw4w9WgXcQ", youtube.Asked);

        // changed by its key (the reference site's "v=" too); one YouTube won't play on other sites isn't put on, nor one that isn't
        // YouTube's, and the note says why
        put = await Json(await Put(software, "V1", new { video = "v=aBcDeFgHiJ_" }));
        Assert.Equal(("changed", "https://www.youtube.com/watch?v=aBcDeFgHiJ_"), ((string?)put["result"], (string?)put["listing"]!["video"]));
        put = await Json(await Put(software, "V1", new { video = "PrivateVid2" }));
        Assert.Equal(("unchanged", Stock.Words("video.cantPlay"), "https://www.youtube.com/watch?v=aBcDeFgHiJ_"),
            ((string?)put["result"], (string?)put["note"], (string?)put["listing"]!["video"]));
        put = await Json(await Put(software, "V1", new { video = "https://vimeo.com/123456789", asking_price = 110 }));
        Assert.Equal(("changed", Stock.Words("video.bad"), 110d), ((string?)put["result"], (string?)put["note"], (double)put["listing"]!["price"]!));

        // left out, it stays; sent empty, the one the software put on comes off (and once it's off, there's nothing to do)
        put = await Json(await Put(software, "V1", new { asking_price = 100 }));
        Assert.Equal(("changed", "https://www.youtube.com/watch?v=aBcDeFgHiJ_"), ((string?)put["result"], (string?)put["listing"]!["video"]));
        put = await Json(await Put(software, "V1", new { video = "" }));
        Assert.Equal("changed", (string?)put["result"]);
        Assert.Null(put["listing"]!["video"]);
        Assert.Equal("", await api.Database.RunAsync("select coalesce(youtube, '') || coalesce(stock_youtube, '') from lots where seller_id = $1 and stock_ref = 'V1'", owner));
        Assert.Equal("unchanged", (string?)(await Json(await Put(software, "V1", new { video = "" })))["result"]);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Leads and questions
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>A live asking-price listing of the seller's, with a stock number.</summary>
    private async Task<long> LiveAsync(Guid seller, string reference)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, show_phone, take, registration, collect_from, stock_ref)
            values ({{id}}, 'live', '2017 Jayco Starcraft', 'caravans', 'caravan', 2017, 'Jayco', 'Starcraft', 'QLD', 'Rocklea', '4106', 42000, 42000,
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', true,
              'Tidy van, one owner, always kept under cover.', 'unregistered', 'seller', '{{reference}}');
            set session_replication_role = origin;
            """);
        return id;
    }

    [Fact]
    public async Task SoftwareCollectsTheLeadsAndAnswersTheQuestions()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await MemberAsync("partner-leads@example.com", "Lena");
        var client = Signed(host.CreateClient(), owner, "partner-leads@example.com");
        var slug = "partner-leads-" + Guid.NewGuid().ToString("N")[..8];
        var store = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Lena Vans" })))["id"]!;
        var lot = await LiveAsync(owner, "V7");
        var buyerId = await MemberAsync("partner-buyer@example.com", "Bo");
        var buyer = Signed(host.CreateClient(), buyerId, "partner-buyer@example.com");
        Assert.Equal(HttpStatusCode.OK, (await buyer.PostAsJsonAsync(At($"/api/lots/{lot}/enquiry"), new { message = "Is the van still for sale? Could I see it on Saturday?" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await buyer.PostAsJsonAsync(At("/api/questions"), new { lotId = lot, question = "Has it had its bearings done lately?" })).StatusCode);

        var anon = host.CreateClient();
        var stockOnly = (await Json(await Software(client, new { op = "connect", name = "VanStock", scopes = StockOnly })))["made"]!;
        var noLeads = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)stockOnly["client_id"]!, (string)stockOnly["secret"]!)))["access_token"]!);
        Assert.Equal(HttpStatusCode.Forbidden, (await noLeads.GetAsync(At("/api/partner/v1/leads"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await noLeads.GetAsync(At("/api/partner/v1/questions"))).StatusCode);
        var made = (await Json(await Software(client, new { op = "connect", name = "LeadDesk", scopes = LeadsOnly })))["made"]!;
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)made["client_id"]!, (string)made["secret"]!)))["access_token"]!);

        // the leads, oldest first, as the business's email had them, and the id to ask after next
        var res = await software.GetAsync(At("/api/partner/v1/leads"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore);
        var leads = await Json(res);
        var lead = leads["leads"]!.AsArray().Single()!;
        var id = (long)lead["id"]!;
        Assert.Equal((id, "general", "new", "Bo", "partner-buyer@example.com", "V7", lot), ((long)leads["next"]!, (string?)lead["kind"], (string?)lead["status"],
            (string?)lead["buyer"]!["first_name"], (string?)lead["buyer"]!["email"], (string?)lead["listing"]!["stock_number"], (long)lead["listing"]!["listing_id"]!));
        Assert.Equal("Is the van still for sale? Could I see it on Saturday?", (string?)lead["message"]);
        Assert.Empty((await Json(await software.GetAsync(At($"/api/partner/v1/leads?after={id}"))))["leads"]!.AsArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await software.GetAsync(At("/api/partner/v1/leads?after=soon"))).StatusCode);

        // where it's up to and a note, as the business would mark it; the activity list says it was the software
        res = await software.PostAsJsonAsync(At($"/api/partner/v1/leads/{id}"), new { status = "contacted", note = "Rang Bo, viewing booked for Saturday." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        lead = await Json(res);
        Assert.Equal(("contacted", "Rang Bo, viewing booked for Saturday."), ((string?)lead["status"], (string?)lead["note"]));
        Assert.NotNull(lead["contacted_at"]);
        Assert.Equal("LeadDesk", (string?)await api.Database.RunAsync(
            "select detail->>'via' from store_activity where store_id = $1 and detail ? 'via' order by id desc limit 1", store));
        res = await software.PostAsJsonAsync(At($"/api/partner/v1/leads/{id}"), new { status = "maybe" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("badLead")), await Pair(await software.PostAsJsonAsync(At($"/api/partner/v1/leads/{id}"), new { })));
        Assert.Equal((HttpStatusCode.NotFound, Partner.Words("noLead")), await Pair(await software.PostAsJsonAsync(At($"/api/partner/v1/leads/{id + 100000}"), new { status = "lost" })));

        // the questions: waiting for an answer, answered on the listing for everyone
        var questions = (await Json(await software.GetAsync(At("/api/partner/v1/questions"))))["questions"]!.AsArray();
        var question = questions.Single()!;
        Assert.Equal(("open", lot, "Has it had its bearings done lately?"), ((string?)question["status"], (long)question["listing_id"]!, (string?)question["question"]));
        var q = (string)question["id"]!;
        res = await software.PostAsJsonAsync(At($"/api/partner/v1/questions/{q}/answer"), new { answer = "Call 0400 000 000 and ask" });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "problem"), (res.StatusCode, (string?)(await Json(res))["code"]));
        // nor anything saying its buyers have no refunds or warranty, or that it's sold as is (migration 113)
        res = await software.PostAsJsonAsync(At($"/api/partner/v1/questions/{q}/answer"), new { answer = "Sold as is, where is. No refunds." });
        var refused = await Json(res);
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "problem", ListItem.ListingWord("rights", "answer")), (res.StatusCode, (string?)refused["code"], (string?)refused["error"]));
        Assert.Equal((HttpStatusCode.BadRequest, Partner.Words("badAnswer")), await Pair(await software.PostAsJsonAsync(At($"/api/partner/v1/questions/{q}/answer"), new { answer = 5 })));
        res = await software.PostAsJsonAsync(At($"/api/partner/v1/questions/{q}/answer"), new { answer = "Yes, new bearings in March." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("answered|Yes, new bearings in March.", (string?)await api.Database.RunAsync("select status || '|' || answer from lot_questions where id = $1::uuid", q));
        Assert.Equal("answered", (string?)(await Json(await software.GetAsync(At("/api/partner/v1/questions"))))["questions"]![0]!["status"]);
        Assert.Equal((HttpStatusCode.NotFound, Partner.Words("noQuestion")),
            await Pair(await software.PostAsJsonAsync(At($"/api/partner/v1/questions/{Guid.NewGuid()}/answer"), new { answer = "Yes, it has." })));

        // a buyer who deletes their account comes as deleted, without their details or words
        await api.Database.RunAsync("update profiles set deleted_at = now() where id = $1", buyerId);
        lead = (await Json(await software.GetAsync(At("/api/partner/v1/leads"))))["leads"]![0]!;
        Assert.True((bool)lead["deleted"]!);
        Assert.Null(lead["buyer"]);
        Assert.Equal("", (string?)lead["message"]);
    }

    /// <summary>
    /// Top picks (migration 108), chosen by the business's software the way dealer software chooses a dealer's Top Picks on
    /// the reference site: by stock number (or listing number, for one listed by hand), in order, as the dashboard saves them.
    /// </summary>
    [Fact]
    public async Task SoftwareChoosesTheBusinesssTopPicksByTheirStockNumbers()
    {
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Site:TestMode", "true"));
        var owner = await MemberAsync("partner-picks@example.com", "Pia");
        var client = Signed(host.CreateClient(), owner, "partner-picks@example.com");
        var slug = "partner-picks-" + Guid.NewGuid().ToString("N")[..8];
        var store = (long)(await Json(await client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Pia Vans" })))["id"]!;
        var (t1, t2, byHand) = (await LiveAsync(owner, "T1"), await LiveAsync(owner, "T2"), await LiveAsync(owner, "T3"));
        await api.Database.RunAsync("update lots set stock_ref = null where id = $1", byHand);

        var anon = host.CreateClient();
        var leadsOnly = (await Json(await Software(client, new { op = "connect", name = "PickLeads", scopes = LeadsOnly })))["made"]!;
        var noStock = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)leadsOnly["client_id"]!, (string)leadsOnly["secret"]!)))["access_token"]!);
        Assert.Equal(HttpStatusCode.Forbidden, (await noStock.GetAsync(At("/api/partner/v1/top-picks"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await noStock.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickT1 })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/partner/v1/top-picks"))).StatusCode);
        var made = (await Json(await Software(client, new { op = "connect", name = "PickStock", scopes = StockOnly })))["made"]!;
        var software = Bearer(host.CreateClient(), (string)(await Json(await TokenAsync(anon, (string)made["client_id"]!, (string)made["secret"]!)))["access_token"]!);

        // none to start with, and how many there can be
        var res = await software.GetAsync(At("/api/partner/v1/top-picks"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore);
        var doc = await Json(res);
        Assert.Equal((10, 0), ((int)doc["max"]!, doc["top_picks"]!.AsArray().Count));

        // chosen in order: by stock number (in any case), and one listed by hand by its listing number
        res = await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = new object[] { "t2", "T1", byHand } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var picks = (await Json(res))["top_picks"]!.AsArray();
        Assert.Equal([(1, "T2", t2), (2, "T1", t1), (3, (string?)null, byHand)], picks.Select((p) => ((int)p!["position"]!, (string?)p["stock_number"], (long)p["listing_id"]!)).ToList());
        Assert.EndsWith($"/lot/{t2}", (string?)picks[0]!["url"], StringComparison.Ordinal);
        Assert.Equal("2017 Jayco Starcraft", (string?)picks[0]!["title"]);
        // the dashboard's own, and the team's activity says the software chose them
        var dashboard = await Json(await client.GetAsync(At("/api/dealer/top-picks")));
        Assert.Equal([t2, t1, byHand], dashboard["picks"]!.AsArray().Select((x) => (long)x!).ToList());
        Assert.Equal("top_picks|PickStock|3", (string?)await api.Database.RunAsync(
            "select action || '|' || (detail->>'via') || '|' || (detail->>'count') from store_activity where store_id = $1 order by id desc limit 1", store));

        // what it can't choose, in words
        res = await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickT9 });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "problem", "Stock number T9 isn't one of the business's live listings."),
            (res.StatusCode, (string?)(await Json(res))["code"], await Error(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickT9 }))));
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "Listing 999999999 isn't one of the business's live listings."),
            await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickMissing })));
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "Each listing is picked once."),
            await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = new object[] { "T1", t1 } })));
        var badPicks = Partner.Words("badPicks", ("n", "10"));
        Assert.Equal((HttpStatusCode.BadRequest, badPicks), await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = "T1" })));
        Assert.Equal((HttpStatusCode.BadRequest, badPicks), await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickHalf })));
        Assert.Equal((HttpStatusCode.BadRequest, badPicks), await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = PickBlank })));
        Assert.Equal((HttpStatusCode.BadRequest, badPicks),
            await Pair(await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = Enumerable.Range(1, 11).Select((n) => $"T{n}").ToArray() })));
        Assert.Equal(3, (await Json(await software.GetAsync(At("/api/partner/v1/top-picks"))))["top_picks"]!.AsArray().Count);

        // one that ends drops off by itself; an empty list takes them all away
        await api.Database.RunAsync("update lots set status = 'sold', sold_price = asking_price, notified_status = 'sold' where id = $1", t2);
        picks = (await Json(await software.GetAsync(At("/api/partner/v1/top-picks"))))["top_picks"]!.AsArray();
        Assert.Equal([(1, "T1"), (2, (string?)null)], picks.Select((p) => ((int)p!["position"]!, (string?)p["stock_number"])).ToList());
        res = await software.PutAsJsonAsync(At("/api/partner/v1/top-picks"), new { top_picks = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty((await Json(res))["top_picks"]!.AsArray());
        Assert.Empty((await Json(await client.GetAsync(At("/api/dealer/top-picks"))))["picks"]!.AsArray());
    }

    private static async Task<(HttpStatusCode, string?)> Pair(HttpResponseMessage res) => (res.StatusCode, await Error(res));
}
