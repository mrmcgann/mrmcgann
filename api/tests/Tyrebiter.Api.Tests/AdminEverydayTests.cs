using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The staff tools, part 2: balances, members, stores, feedback, sales that fell through, ads, creators, reports, messages, questions, leads and the admin log.</summary>
[Collection("api")]
public sealed class AdminEverydayTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Evie', last_name = $4, mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 900000:D6}", admin, $"Everyday{id.ToString("N")[..6]}");
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email = "member@example.com", string aal = "aal2")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync($"/api/admin/{action}", body);
        return (r.StatusCode, await Json(r));
    }

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    private static string Word(string key) => AdminActions.Word(key);

    [Fact]
    public async Task BalancesAreMatchedPaidAndCorrected()
    {
        var (admin, _) = await MemberAsync("desk.balance.admin", admin: true);
        var (member, email) = await MemberAsync("desk.balance.member");
        using var staff = Client(api, admin);
        using var mine = Client(api, member, email);
        var topup = (await Json(await mine.PostAsJsonAsync("/api/balance", new { op = "topup", amount = "$50", method = "bank" })))["topup"]!;
        var reference = (string)topup["reference"]!;

        Assert.Equal((HttpStatusCode.BadRequest, Word("topupAmount")), Status(await Act(staff, "topup-record", new { reference, received = "", bankRef = "WBC 1" })));
        Assert.Equal(Word("topupBankRef"), Error(await Act(staff, "topup-record", new { reference, received = "$51.25", bankRef = "" })));
        Assert.Equal(Word("topupNotFound"), Error(await Act(staff, "topup-record", new { reference = "TU9999999", received = "51.25", bankRef = "WBC 1" })));
        var (status, body) = await Act(staff, "topup-record", new { reference = reference.ToLowerInvariant(), received = "$51.25", bankRef = "WBC 1" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("Recorded $50.00 on their balance, and they're now authenticated. They've been told.", (string?)body["note"]);
        Assert.Equal("That one was already recorded.", (string?)(await Act(staff, "topup-record", new { reference, received = "51.25", bankRef = "WBC 1" })).Body["note"]);
        Assert.Equal($"topup-record|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));

        // a withdrawal: paid with the bank's reference, never without
        var withdrawal = (await Json(await mine.PostAsJsonAsync("/api/balance", new { op = "withdraw", amount = 20, name = "Evie Everyday", bsb = "123-456", account = "12345678" })))["withdrawal"]!;
        Assert.Equal(Word("withdrawalBankRef"), Error(await Act(staff, "balance-withdrawal", new { id = (long)withdrawal["id"]!, decision = "paid", note = "" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "balance-withdrawal", new { id = (long)withdrawal["id"]!, decision = "paid", note = "WBC 2" })).Status);
        Assert.Equal("paid", await Row("select status from balance_withdrawals where id = $1", (long)withdrawal["id"]!));

        // a correction: the member by their exact email (an underscore is just an underscore), and a reason they see
        Assert.Equal(Word("adjustAmount"), Error(await Act(staff, "balance-adjust", new { member = email, amount = "", reason = "Goodwill" })));
        Assert.Equal(Word("noMember"), Error(await Act(staff, "balance-adjust", new { member = email.Replace('.', '_'), amount = "5", reason = "Goodwill" })));
        Assert.Equal(Word("adjustReason"), Error(await Act(staff, "balance-adjust", new { member = email.ToUpperInvariant(), amount = "5", reason = "" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "balance-adjust", new { member = $" {email.ToUpperInvariant()} ", amount = "$-2.50", reason = "Bank fee we passed on" })).Status);
        Assert.Equal("-2.50|Bank fee we passed on", await Row("select amount || '|' || note from balance_entries where user_id = $1 and kind = 'adjustment' order by id desc limit 1", member));

        var page = await Json(await staff.GetAsync("/api/admin/balances"));
        Assert.True((double)page["totals"]!["held"]! > 0);
        Assert.Contains(page["recent"]!.AsArray(), (e) => (string?)e!["user_id"] == member.ToString() && (string?)e["first_name"] == "Evie");
        Assert.IsType<JsonObject>(page["people"]);
    }

    [Fact]
    public async Task PartnersAreSavedByTheServerAndLeadsDownloaded()
    {
        var (admin, _) = await MemberAsync("desk.partners.admin", admin: true);
        var (member, email) = await MemberAsync("desk.partners.member");
        using var staff = Client(api, admin);
        var slug = $"acme-{Guid.NewGuid().ToString("N")[..8]}";
        object Acme(params (string Key, object? Value)[] more)
        {
            var o = new Dictionary<string, object?>
            {
                ["kind"] = "finance", ["name"] = " Acme Finance ", ["slug"] = slug, ["licence"] = "ACL 123456", ["rate_from"] = "7.49", ["comparison_rate"] = "8.12",
                ["comparison_basis"] = "$30,000 secured loan over 5 years", ["commission_note"] = "We receive up to $1,500 if your loan settles.", ["active"] = true,
                ["lead_email"] = " Leads@Acme.Example ", ["referral_url"] = "https://acme.example/apply?amount={amount}", ["sort"] = "2",
            };
            foreach (var (k, v) in more) o[k] = v;
            return o;
        }

        // the credit and insurance rules, and only secure links
        Assert.Equal(Word("partnerComparison"), Error(await Act(staff, "partner-save", Acme(("comparison_rate", "")))));
        Assert.Equal(Word("partnerLicence"), Error(await Act(staff, "partner-save", Acme(("licence", " ")))));
        Assert.Equal("PDS link must start with https://", Error(await Act(staff, "partner-save", Acme(("pds_url", "javascript:alert(1)")))));
        Assert.Equal("Establishment fee ($) must be a number.", Error(await Act(staff, "partner-save", Acme(("establishment_fee", "$395")))));
        var (status, body) = await Act(staff, "partner-save", Acme());
        Assert.Equal(HttpStatusCode.OK, status);
        var id = (string)body["id"]!;
        Assert.Equal("finance|Acme Finance|7.49|true|2|leads@acme.example", await Row(
            "select concat_ws('|', kind, name, rate_from, active::text, sort, (select lead_email from partner_private where partner_id = p.id)) from partners p where id = $1::uuid", id));
        Assert.Equal($"partner-save|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));

        // edited: its kind stays, only what's sent changes
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "partner-save", Acme(("partnerId", id), ("kind", "insurance"), ("name", "Acme Finance Pty Ltd"), ("active", false)))).Status);
        Assert.Equal("finance|Acme Finance Pty Ltd|false", await Row("select concat_ws('|', kind, name, active::text) from partners where id = $1::uuid", id));
        Assert.Equal(Word("partnerSlugTaken"), Error(await Act(staff, "partner-save", new { kind = "inspection", name = "Other", slug })));
        Assert.Equal(HttpStatusCode.NotFound, (await Act(staff, "partner-save", Acme(("partnerId", Guid.NewGuid().ToString())))).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(Client(api, member, email, aal: "aal1"), "partner-save", Acme())).Status);

        // the partners page: every partner with its private details and its numbers
        var page = await Json(await staff.GetAsync(new Uri("/api/admin/partners", UriKind.Relative)));
        Assert.Contains(page["partners"]!.AsArray(), (p) => (string?)p!["slug"] == slug);
        Assert.Contains(page["private"]!.AsArray(), (p) => (string?)p!["lead_email"] == "leads@acme.example");
        Assert.True(page["last30"] is JsonArray && page["all"] is JsonArray);

        // the leads spreadsheet: formulas never run
        await api.Database.RunAsync("""
            insert into partner_leads (partner_id, kind, name, email, phone, consent_text, details, revenue)
            values ($1::uuid, 'finance', '=HYPERLINK("x")', 'lead@example.com', '+61400000001', 'I agree', '{"amount": 25000}', 150.50)
            """, id);
        var csv = await staff.GetAsync(new Uri("/api/admin-export/leads?kind=finance", UriKind.Relative));
        Assert.Equal("text/csv", csv.Content.Headers.ContentType?.MediaType);
        Assert.StartsWith("tyrebiter-leads-", csv.Content.Headers.ContentDisposition?.FileName?.Trim('"'), StringComparison.Ordinal);
        var bytes = await csv.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes[..3]);
        var text = Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3);
        Assert.StartsWith("ref,created_at,partner,kind,status,name,email,phone,postcode,lot_id,details,price,revenue,sent_at\r\n", text, StringComparison.Ordinal);
        Assert.Contains(",Acme Finance Pty Ltd,finance,new,\"'=HYPERLINK(\"\"x\"\")\",lead@example.com,'+61400000001,,,\"{\"\"amount\"\": 25000}\",,150.5,", text, StringComparison.Ordinal);
        Assert.Equal("export leads|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        Assert.Equal(HttpStatusCode.Forbidden, (await Client(api, member, email, aal: "aal1").GetAsync(new Uri("/api/admin-export/leads", UriKind.Relative))).StatusCode);
    }

    private static (HttpStatusCode, string?) Status((HttpStatusCode Status, JsonObject Body) r) => (r.Status, (string?)r.Body["error"]);

    private static string? Error((HttpStatusCode Status, JsonObject Body) r) => (string?)r.Body["error"];

    [Fact]
    public async Task MembersAreBannedSuspendedAndFound()
    {
        var (admin, _) = await MemberAsync("desk.members.admin", admin: true);
        var (member, email) = await MemberAsync("desk.members.member");
        using var staff = Client(api, admin);

        Assert.Equal(Word("banWhy"), Error(await Act(staff, "ban", new { userId = member, reason = " x " })));
        var (status, body) = await Act(staff, "ban", new { userId = member, reason = "Didn't pay for two sales" });
        Assert.Equal((HttpStatusCode.OK, "Banned."), (status, (string?)body["note"]));
        Assert.Equal("true|true", await Row("select suspended::text || '|' || exists (select 1 from banned_identities where user_id = $1)::text from profiles where id = $1", member));
        Assert.Equal("Your account has been closed for bidding|Reason: Didn't pay for two sales. Call us if you think this is a mistake.",
            await Row("select title || '|' || body from notifications where user_id = $1 order by created_at desc limit 1", member));
        Assert.Equal($"ban|userId:{member}|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));

        // lifting the suspension lifts the ban; suspending again and back, the ID check (only a real state); staff access
        // is given with its roles on the Staff page (migration 128), never here
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "member", new { userId = member, suspended = false })).Status);
        Assert.Equal("false|false", await Row("select suspended::text || '|' || exists (select 1 from banned_identities where user_id = $1)::text from profiles where id = $1", member));
        Assert.Equal(StaffRoles.Word("useStaffPage"), Error(await Act(staff, "member", new { userId = member, suspended = true, role = "admin" })));
        Assert.Equal("false|buyer", await Row("select concat_ws('|', suspended::text, role) from profiles where id = $1", member));
        await Act(staff, "member", new { userId = member, suspended = true, idStatus = "verified" });
        Assert.Equal("true|Suspended by our team|buyer|verified", await Row("select concat_ws('|', suspended::text, suspended_reason, role, id_status) from profiles where id = $1", member));
        await Act(staff, "member", new { userId = member, suspended = "no", idStatus = "approved" });
        Assert.Equal("true|buyer|verified", await Row("select concat_ws('|', suspended::text, role, id_status) from profiles where id = $1", member));
        await Act(staff, "member", new { userId = member, suspended = false });
        Assert.Equal("false|buyer", await Row("select concat_ws('|', suspended::text, role) from profiles where id = $1", member));
        Assert.Equal(HttpStatusCode.BadRequest, (await Act(staff, "member", new { userId = "not-a-member", suspended = true })).Status);

        // found by surname, email or mobile, with their balance and whether they're banned
        var surname = await Row("select last_name from profiles where id = $1", member);
        var page = await Json(await staff.GetAsync($"/api/admin/members?q={Uri.EscapeDataString($" {surname}%_* ")}"));
        Assert.Equal(surname, (string?)page["q"]);
        var row = page["rows"]!.AsArray().Single()!;
        Assert.Equal((member.ToString(), "d•••@example.com", 0.0, false), ((string?)row["id"], (string?)row["email"], (double)row["balance"]!, (bool)row["banned"]!));
        Assert.True((await Json(await staff.GetAsync("/api/admin/members")))["rows"]!.AsArray().Count > 1);
    }

    [Fact]
    public async Task StoresFeedbackAndFailedSalesAreDecidedByTheDatabase()
    {
        var (admin, _) = await MemberAsync("desk.stores.admin", admin: true);
        var (owner, _) = await MemberAsync("desk.stores.owner");
        using var staff = Client(api, admin);
        var slug = $"desk-{Guid.NewGuid().ToString("N")[..10]}";
        var store = (long)(await api.Database.RunAsync("insert into stores (owner_id, slug, name, status) values ($1, $2, 'Desk Test Store', 'active') returning id", owner, slug))!;
        await api.Database.RunAsync("insert into store_private (store_id, dealer_licence, dealer_licence_state) values ($1, 'MD12345', 'NSW')", store);

        // approved before it goes live (migration 66): declined saying why, then approved; the owner is told each time
        Assert.Equal(Words("reason_needed"), Error(await Act(staff, "store", new { id = store, decision = "decline", note = "no" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "store", new { id = store, decision = "decline", note = "The ABN isn't active on ABN Lookup." })).Status);
        Assert.Equal("declined|The ABN isn't active on ABN Lookup.|Your store isn't approved yet", await Row("""
            select s.approval || '|' || p.declined_why || '|' || (select title from notifications where user_id = $2 order by created_at desc limit 1)
            from stores s join store_private p on p.store_id = s.id where s.id = $1
            """, store, owner));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "store", new { id = store, decision = "approve" })).Status);
        Assert.Equal("approved||Your store is approved", await Row("""
            select s.approval || '|' || coalesce(p.declined_why, '') || '|' || (select title from notifications where user_id = $2 order by created_at desc limit 1)
            from stores s join store_private p on p.store_id = s.id where s.id = $1
            """, store, owner));
        Assert.Equal("That store is approved already: suspend it if it breaks the rules.", Error(await Act(staff, "store", new { id = store, decision = "decline", note = "Changed my mind" })));

        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "store", new { id = store, decision = "licence_ok" })).Status);
        Assert.Equal("NSW motor dealer licence MD12345", await Row("select licence from stores where id = $1", store));
        Assert.Equal(Words("reason_needed"), Error(await Act(staff, "store", new { id = store, decision = "suspend", note = "no" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "store", new { id = store, decision = "suspend", note = "Selling things it doesn't own" })).Status);
        Assert.Equal("suspended|Your store is suspended", await Row("select s.status || '|' || (select title from notifications where user_id = $2 order by created_at desc limit 1) from stores s where s.id = $1", store, owner));
        await Act(staff, "store", new { id = store, decision = "reinstate" });
        Assert.Equal("draft", await Row("select status from stores where id = $1", store));
        Assert.Equal(Words("bad_action"), Error(await Act(staff, "store", new { id = store, decision = "explode" })));

        Assert.Equal(Words("not_found"), Error(await Act(staff, "feedback", new { id = 999999999, decision = "remove", note = "Breaks the rules" })));
        Assert.Equal(Words("not_found"), Error(await Act(staff, "failed-sale", new { id = 999999999, approve = true, ban = true, note = "Didn't pay" })));
        Assert.Equal(Words("not_found"), Error(await Act(staff, "failed-sale", new { id = "x", approve = true })));

        var stores = await Json(await staff.GetAsync("/api/admin/stores"));
        var mine = stores["rows"]!.AsArray().Single((s) => (long)s!["id"]! == store)!;
        Assert.Equal(("NSW motor dealer licence MD12345", "MD12345"), ((string?)mine["licence"], (string?)mine["store_private"]!["dealer_licence"]));
        Assert.NotNull(mine["store_private"]!["licence_checked_at"]);
        Assert.Equal("approved", (string?)mine["approval"]);
        Assert.NotNull(mine["decided_at"]);
        Assert.True(mine["store_private"]!.AsObject().ContainsKey("declined_why"));
        var feedback = await Json(await staff.GetAsync("/api/admin/feedback"));
        Assert.IsType<JsonArray>(feedback["reported"]);
        Assert.IsType<JsonObject>(feedback["names"]);
        var problems = await Json(await staff.GetAsync("/api/admin/sales-problems"));
        Assert.IsType<JsonArray>(problems["rows"]);
    }

    private static byte[] Be32(long n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];

    /// <summary>A PNG of the size given, carrying a text chunk (where it was made) that storing it removes, and padding to make it heavy.</summary>
    private static byte[] Png(long width, long height, int padding = 0)
    {
        var b = new List<byte> { 0x89, (byte)'P', (byte)'N', (byte)'G', 13, 10, 26, 10 };
        void Chunk(string type, byte[] data)
        {
            b.AddRange(Be32(data.Length));
            b.AddRange(Encoding.ASCII.GetBytes(type));
            b.AddRange(data);
            b.AddRange(new byte[] { 1, 2, 3, 4 });
        }
        Chunk("IHDR", [.. Be32(width), .. Be32(height), 8, 6, 0, 0, 0]);
        Chunk("tEXt", Encoding.ASCII.GetBytes("Location\0Penrith"));
        Chunk("IDAT", [5, 6, 7, .. new byte[padding]]);
        Chunk("IEND", []);
        return [.. b];
    }

    /// <summary>A GIF of the size given, with a comment that storing it removes.</summary>
    private static byte[] Gif(int width, int height) =>
    [
        .. Encoding.ASCII.GetBytes("GIF89a"), (byte)width, (byte)(width >> 8), (byte)height, (byte)(height >> 8), 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
        0x21, 0xfe, 5, .. Encoding.ASCII.GetBytes("hello"), 0,
        0x2c, 0, 0, 0, 0, (byte)width, (byte)(width >> 8), (byte)height, (byte)(height >> 8), 0, 2, 2, 0x44, 0x01, 0, 0x3b,
    ];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Upload(HttpClient c, string? size, byte[]? file, string name = "banner.png")
    {
        using var form = new MultipartFormDataContent();
        if (size is not null) form.Add(new StringContent(size), "size");
        if (file is not null) form.Add(new ByteArrayContent(file), "file", name);
        var r = await c.PostAsync("/api/admin/ad-image", form);
        return (r.StatusCode, await Json(r));
    }

    [Fact]
    public async Task BannersAreMadeFromCheckedImages()
    {
        var media = new FakeMedia();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IMediaStore>(media)));
        var (admin, _) = await MemberAsync("desk.ads.admin", admin: true);
        using var staff = Client(host, admin);

        Assert.Equal(Word("imageChoose"), Error(await Upload(staff, "moon", Png(300, 250))));
        Assert.Equal(Word("imageChoose"), Error(await Upload(staff, "300x250", null)));
        Assert.Equal("The image must be 300 KB or less (this one is 301 KB). Save it smaller, or as a JPEG or WebP.", Error(await Upload(staff, "300x250", Png(300, 250, 307200 - 69 + 1))));
        Assert.Equal(Word("imageKind"), Error(await Upload(staff, "300x250", Encoding.ASCII.GetBytes("not a picture at all"))));
        Assert.Equal("That image is 301 × 250. This one needs exactly 300 × 250 (or 600 × 500 for sharper screens).", Error(await Upload(staff, "300x250", Png(301, 250))));

        var (status, body) = await Upload(staff, "300x250", Png(600, 500));
        Assert.Equal(HttpStatusCode.OK, status);
        var small = (string)body["path"]!;
        Assert.Matches(@"^banners/[0-9a-f-]{36}\.png$", small);
        var kept = media.Stored[$"ad-banners/{small}"];
        Assert.Equal(("image/png", 31536000), (kept.Type, kept.MaxAge));
        Assert.DoesNotContain("Penrith", Encoding.ASCII.GetString(kept.Bytes), StringComparison.Ordinal);
        Assert.Equal($"ad image|ad-image:{small}|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        var gif = (string)(await Upload(staff, "728x90", Gif(728, 90), "banner.gif")).Body["path"]!;
        Assert.EndsWith(".gif", gif, StringComparison.Ordinal);
        Assert.DoesNotContain("hello", Encoding.ASCII.GetString(media.Stored[$"ad-banners/{gif}"].Bytes), StringComparison.Ordinal);

        // a banner needs an image for every size its spots show, and every check before it runs
        var banner = new { kind = "paid", name = "Boat loans", advertiser = "Acme Finance", link = "https://acme.example/boats", alt = "Boat loans from Acme", spots = new[] { "lot" },
            images = new Dictionary<string, string> { ["300x250"] = small }, starts = "2026-12-20", ends = "2027-01-31", checks = Array.Empty<string>(), deal = "$400 a week" };
        Assert.Equal("Add the 728 × 90 image.", Error(await Act(staff, "ad-save", banner)));
        var images = new Dictionary<string, string> { ["300x250"] = small, ["728x90"] = gif };
        Assert.Equal("Make every check before it runs (or save it switched off).", Error(await Act(staff, "ad-save", banner with { images = images })));
        string[] checks = ["plain", "true", "allowed", "rights", "link", "licensed"];
        (status, body) = await Act(staff, "ad-save", banner with { images = images, checks = checks });
        Assert.Equal(HttpStatusCode.OK, status);
        var id = (long)body["id"]!;
        Assert.Equal("Boat loans from Acme|t|2026-12-19 14:00:00+00|https://acme.example/boats|Acme Finance|$400 a week", await Row("""
            select concat_ws('|', b.alt, b.active, b.starts_at at time zone 'UTC' || '+00', p.link, p.advertiser, p.deal) from ad_banners b join ad_banner_private p on p.banner_id = b.id where b.id = $1
            """, id));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "ad-stop", new { bannerId = id })).Status);
        Assert.Equal("false", await Row("select active::text from ad_banners where id = $1", id));

        var page = await Json(await staff.GetAsync("/api/admin/ads"));
        var saved = page["banners"]!.AsArray().Single((x) => (long)x!["id"]! == id)!;
        Assert.Equal("https://acme.example/boats", (string?)saved["ad_banner_private"]!["link"]);
        Assert.IsType<JsonObject>(page["totals"]);
    }

    [Fact]
    public async Task CreatorsAreAddedCountedAdjustedEndedAndPaid()
    {
        var (admin, _) = await MemberAsync("desk.creators.admin", admin: true);
        using var staff = Client(api, admin);
        var code = $"desk{Guid.NewGuid().ToString("N")[..8]}";

        Assert.Equal(Word("abnBad"), Error(await Act(staff, "creator-save", new { code, name = "Dee Desk", abn = "51 824 753 557" })));
        Assert.Equal(Word("rateBad"), Error(await Act(staff, "creator-save", new { code, name = "Dee Desk", rate = 2 })));
        var (status, body) = await Act(staff, "creator-save", new { code, name = "Dee Desk", handle = " @deedesk ", abn = "51 824 753 556", rate = "0.5", signedOn = "2026-12-02", version = "2 December 2026" });
        Assert.Equal(HttpStatusCode.OK, status);
        var creator = (string)body["id"]!;
        Assert.Equal($"{code}|Dee Desk|@deedesk|51824753556|0.5|2026-12-02", await Row("select concat_ws('|', code, name, handle, abn, commission_rate::float8, signed_on) from creators where id = $1::uuid", creator));
        Assert.Equal(creator, (string?)(await Act(staff, "creator-save", new { creatorId = creator, code, name = "Dee Desk Media" })).Body["id"]);
        Assert.Equal("Dee Desk Media", await Row("select name from creators where id = $1::uuid", creator));

        // a member who joined after the creator was added, counted for them with a reason; and not counted
        var (member, email) = await MemberAsync("desk.creators.member");
        Assert.Equal(Word("memberEmail"), Error(await Act(staff, "creator-attach", new { creatorId = creator, email = "nope", reason = "Used the link on their phone" })));
        Assert.Equal(Word("memberNotFound"), Error(await Act(staff, "creator-attach", new { creatorId = creator, email = "nobody.here@example.com", reason = "Used the link on their phone" })));
        Assert.Equal(Words("creator_reason_needed"), Error(await Act(staff, "creator-attach", new { creatorId = creator, email, reason = "short" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-attach", new { creatorId = creator, email = email.ToUpperInvariant(), reason = "Used the link on their phone the day before" })).Status);
        Assert.Equal(creator, await Row("select creator_id::text from creator_referrals where member_id = $1 and ended_at is null", member));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-detach", new { member = member.ToString(), reason = "Counted by mistake, the other creator" })).Status);
        Assert.Equal("Counted by mistake, the other creator", await Row("select ended_reason from creator_referrals where member_id = $1", member));
        Assert.Equal(Words("creator_not_attached"), Error(await Act(staff, "creator-detach", new { member = member.ToString(), reason = "Counted by mistake, the other creator" })));

        Assert.Equal(Words("creator_amount_bad"), Error(await Act(staff, "creator-adjust", new { creatorId = creator, amount = "lots", reason = "Goodwill" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-adjust", new { creatorId = creator, amount = -25, reason = "Repaid on a cancelled sale" })).Status);
        Assert.Equal(Words("creator_ref_needed"), Error(await Act(staff, "creator-pay", new { creatorId = creator, @ref = "x" })));
        Assert.Equal(Words("creator_nothing_due"), Error(await Act(staff, "creator-pay", new { creatorId = creator, @ref = "WBC 3" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-end", new { creatorId = creator, reason = "Agreement ended" })).Status);
        Assert.Equal("ended", await Row("select status from creators where id = $1::uuid", creator));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-reinstate", new { creatorId = creator })).Status);
        Assert.Equal("active", await Row("select status from creators where id = $1::uuid", creator));

        var page = await Json(await staff.GetAsync("/api/admin/creators"));
        Assert.Contains(page["creators"]!.AsArray(), (c) => (string?)c!["id"] == creator);
        Assert.IsType<JsonArray>(page["due"]);
        Assert.IsType<JsonArray>(page["overview"]);

        // one creator's panel: them, a member counted now with who they are (staff only), the adjustment line; and a
        // creator there isn't
        var (_, email2) = await MemberAsync("desk.creators.member2");
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "creator-attach", new { creatorId = creator, email = email2, reason = "Used the link on their phone the day before" })).Status);
        var one = await Json(await staff.GetAsync($"/api/admin/creators/{creator}"));
        Assert.Equal("Dee Desk Media", (string?)one["creator"]!["name"]);
        var counted = Assert.Single(one["members"]!.AsArray())!;
        // (a member like any other: their email's hidden, and asked for when it's needed)
        Assert.Equal("d•••@example.com", (string?)counted["email"]);
        Assert.Equal("staff", (string?)counted["via"]);
        Assert.Contains(one["lines"]!.AsArray(), (l) => (string?)l!["kind"] == "adjustment" && (string?)l["note"] == "Repaid on a cancelled sale");
        Assert.IsType<JsonArray>(one["payments"]);
        Assert.IsType<JsonArray>(one["months"]);
        Assert.True((int)one["stats"]!["joined"]! >= 1);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync($"/api/admin/creators/{Guid.NewGuid()}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync("/api/admin/creators/nope")).StatusCode);
        using var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync($"/api/admin/creators/{creator}")).StatusCode);
    }

    [Fact]
    public async Task TheNewsletterPageShowsThisWeeksAsItWouldGo()
    {
        var (admin, _) = await MemberAsync("desk.news.admin", admin: true);
        using var staff = Client(api, admin);
        var page = await Json(await staff.GetAsync("/api/admin/newsletter"));
        Assert.IsType<JsonObject>(page["settings"]);
        Assert.True((int)page["members"]! >= 0);
        var (title, body) = await api.Services.GetRequiredService<Newsletter>().DraftAsync(DateTimeOffset.UtcNow);
        Assert.Equal(title, (string?)page["title"]);
        Assert.Equal(body, (string?)page["body"]);
        Assert.True(title.StartsWith("This week at Tyrebiter", StringComparison.Ordinal) || title == "Closing soon at Tyrebiter", title);
        using var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/admin/newsletter")).StatusCode);
        var (member, _) = await MemberAsync("desk.news.member");
        using var plain = Client(api, member);
        Assert.Equal(HttpStatusCode.Forbidden, (await plain.GetAsync("/api/admin/newsletter")).StatusCode);
    }

    [Fact]
    public async Task ReportsMessagesQuestionsLeadsAndTheLog()
    {
        var (admin, adminEmail) = await MemberAsync("desk.desk.admin", admin: true);
        var (member, _) = await MemberAsync("desk.desk.member");
        using var staff = Client(api, admin);
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, start_price, starts_at, ends_at) values ('live', 'Desk Test Tinnie', 'boats', 'QLD', 100, now() - interval '1 hour', now() + interval '1 day') returning id
            """))!;
        var report = (Guid)(await api.Database.RunAsync("insert into reports (lot_id, user_id, type, details) values ($1, $2, 'scam', 'Asked me to pay by gift card') returning id", lot, member))!;
        var message = (Guid)(await api.Database.RunAsync("insert into contact_messages (user_id, name, email, topic, message) values ($1, 'Evie', 'evie@example.com', 'General', 'Where is my refund?') returning id", member))!;
        var question = (Guid)(await api.Database.RunAsync("insert into lot_questions (lot_id, user_id, question) values ($1, $2, 'Call me on 0412 345 678?') returning id", lot, member))!;
        var partner = (Guid)(await api.Database.RunAsync("insert into partners (kind, slug, name, active) values ('inspection', $1, 'Desk Inspections', true) returning id", $"desk-{Guid.NewGuid().ToString("N")[..8]}"))!;
        var lead = (Guid)(await api.Database.RunAsync("""
            insert into partner_leads (partner_id, kind, lot_id, user_id, name, email, phone, consent_text) values ($1, 'inspection', $2, $3, 'Evie', 'evie@example.com', '0412345678', 'I agree') returning id
            """, partner, lot, member))!;

        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "report", new { reportId = report })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "contact-done", new { id = message })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "hide-question", new { questionId = question })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "report", new { reportId = "not-an-id" })).Status);
        Assert.Equal("reviewed|done|hidden|false", await Row("""
            select concat_ws('|', (select status from reports where id = $1), (select status from contact_messages where id = $2), (select status from lot_questions where id = $3),
              (select public::text from lot_questions where id = $3))
            """, report, message, question));

        // a lead: its fee as a number, its report link secure; the member hears the report is ready
        Assert.Equal(Word("leadFee"), Error(await Act(staff, "lead-update", new { leadId = lead, revenue = "abc" })));
        Assert.Equal(Word("leadReport"), Error(await Act(staff, "lead-update", new { leadId = lead, report = "http://x.example/r.pdf" })));
        Assert.Equal((HttpStatusCode.NotFound, Word("notFound")), Status(await Act(staff, "lead-update", new { leadId = "nope", status = "lost" })));
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "lead-update", new { leadId = lead, status = "completed", revenue = "$1,250", note = "Paid by invoice", report = "https://x.example/r.pdf" })).Status);
        Assert.Equal("completed|1250.00|Paid by invoice|https://x.example/r.pdf", await Row("select concat_ws('|', status, revenue, admin_note, report_url) from partner_leads where id = $1", lead));
        Assert.Equal($"Your inspection report is ready|The mobile inspection report for listing #{lot} is ready: https://x.example/r.pdf|/lot/{lot}",
            await Row("select concat_ws('|', title, body, link) from notifications where user_id = $1 order by created_at desc limit 1", member));
        await Act(staff, "lead-update", new { leadId = lead, status = "gone", note = "Called back" });
        Assert.Equal("completed|1250.00|Called back", await Row("select concat_ws('|', status, revenue, admin_note) from partner_leads where id = $1", lead));

        // the pages
        Assert.Contains((await Json(await staff.GetAsync("/api/admin/reports")))["rows"]!.AsArray(), (r) => (string?)r!["id"] == report.ToString() && (string?)r["profiles"]!["first_name"] == "Evie");
        Assert.Contains((await Json(await staff.GetAsync("/api/admin/messages")))["rows"]!.AsArray(), (r) => (string?)r!["id"] == message.ToString());
        var hidden = await Json(await staff.GetAsync("/api/admin/questions?status=hidden"));
        Assert.Equal("hidden", (string?)hidden["status"]);
        Assert.Contains(hidden["rows"]!.AsArray(), (q) => (string?)q!["id"] == question.ToString() && (string?)q["lots"]!["title"] == "Desk Test Tinnie");
        Assert.DoesNotContain((await Json(await staff.GetAsync("/api/admin/questions")))["rows"]!.AsArray(), (q) => (string?)q!["id"] == question.ToString());
        var leads = await Json(await staff.GetAsync("/api/admin/leads?kind=inspection&status=converted"));
        Assert.Contains(leads["rows"]!.AsArray(), (l) => (string?)l!["id"] == lead.ToString() && (string?)l["partners"]!["name"] == "Desk Inspections");
        Assert.DoesNotContain((await Json(await staff.GetAsync("/api/admin/leads?kind=finance&status=all")))["rows"]!.AsArray(), (l) => (string?)l!["id"] == lead.ToString());
        var security = await Json(await staff.GetAsync("/api/admin/security"));
        Assert.Contains(security["security"]!["admins"]!.AsArray(), (a) => (string?)a!["email"] == adminEmail);
        Assert.False((bool)security["own"]!);
        Assert.NotNull(security["looks"]!["people"]);
        Assert.Contains(security["log"]!.AsArray(), (e) => (string?)e!["action"] == "lead-update" && (string?)e["actor_email"] == adminEmail);

        // every page is staff only
        using var plain = Client(api, member);
        foreach (var p in new[] { "balances", "sales-problems", "stores", "feedback", "members", "ads", "creators", "reports", "messages", "questions", "leads", "security" })
            Assert.Equal(HttpStatusCode.Forbidden, (await plain.GetAsync($"/api/admin/{p}")).StatusCode);
    }
}
