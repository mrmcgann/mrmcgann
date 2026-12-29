using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>Money (migration 71): the books posted as money moves, a month of them for staff, the file for Xero, each account's Xero code and the check.</summary>
[Collection("api")]
public sealed class MoneyApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Mona', last_name = 'Money', mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 800000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email = "member@example.com")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: "aal2"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, await Json(r));
    }

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    private async Task<string> CsvAsync(HttpClient c, string from, string to)
    {
        var r = await c.GetAsync(new Uri($"/api/admin-export/ledger?from={from}&to={to}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("text/csv", r.Content.Headers.ContentType?.MediaType);
        Assert.Equal($"tyrebiter-xero-{from}-to-{to}.csv", r.Content.Headers.ContentDisposition?.FileName?.Trim('"'));
        var bytes = await r.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes[..3]);
        return Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3);
    }

    [Fact]
    public async Task TheBooksAreKeptCheckedAndSentToXero()
    {
        var (admin, _) = await MemberAsync("money.admin", admin: true);
        var (member, email) = await MemberAsync("money.member");
        using var staff = Client(api, admin);
        using var mine = Client(api, member, email);

        // a $50 bank top-up, matched by our team: posted as it's recorded
        var topup = (await Json(await mine.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount = "$50", method = "bank" })))["topup"]!;
        Assert.Equal(HttpStatusCode.OK, (await Act(staff, "topup-record", new { reference = (string)topup["reference"]!, received = "$51.25", bankRef = "WBC 9" })).Status);
        Assert.Equal("1120:51.25|2110:-50.00|2200:-0.11|4140:-1.14", await Row("""
            select string_agg(l.account || ':' || l.amount, '|' order by l.account) from ledger_journals j join ledger_lines l on l.journal_id = j.id
             where j.source = 'topup' and j.ref = $1 and j.event = 'paid'
            """, ((long)topup["id"]!).ToString(System.Globalization.CultureInfo.InvariantCulture)));

        // a month of the books, for staff only (this month when the address doesn't give one)
        Assert.Equal(HttpStatusCode.Forbidden, (await mine.GetAsync(new Uri("/api/admin/money", UriKind.Relative))).StatusCode);
        var thisMonth = await Row("select to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM')");
        var month = await Json(await staff.GetAsync(new Uri("/api/admin/money?m=13", UriKind.Relative)));
        Assert.Equal(thisMonth, (string?)month["month"]);
        var accounts = month["accounts"]!.AsArray();
        // 20 with Business accounts (1130: monthly invoicing, migration 82), Vehicle checks and reports (4170: migration 159), Couriers (4180: migration 162) and Dealer boosts (4190: migration 165)
        Assert.Equal(20, accounts.Count);
        Assert.Contains(accounts, (a) => (string?)a!["code"] == "1130" && (string?)a["name"] == "Business accounts");
        Assert.Contains(accounts, (a) => (string?)a!["code"] == "2110" && (double)a["credit"]! >= 50 && (string?)a["name"] == "Members' balances");
        Assert.True((long)month["journals"]! > 0 && (long)month["xero_lines"]! > 0);
        var before = await Json(await staff.GetAsync(new Uri("/api/admin/money?m=2020-01", UriKind.Relative)));
        Assert.Equal(("2020-01", 0L, true), ((string?)before["month"], (long)before["journals"]!, (bool)before["ended"]!));

        // the file for Xero's manual journal import: a journal a day, our fees without their GST
        var today = (await Row("select (now() at time zone 'Australia/Brisbane')::date::text"))!;
        var day = (await Row("select to_char(now() at time zone 'Australia/Brisbane', 'DD/MM/YYYY')"))!;
        var csv = await CsvAsync(staff, today, today);
        Assert.StartsWith("*Narration,*Date,Description,*AccountCode,*TaxRate,*Amount,TrackingName1,TrackingOption1,TrackingName2,TrackingOption2\r\n", csv, StringComparison.Ordinal);
        Assert.Contains($",{day},Top-up fees,4140,GST on Income,-", csv, StringComparison.Ordinal);
        Assert.Contains($",{day},PayID and bank transfers,1120,BAS Excluded,", csv, StringComparison.Ordinal);
        Assert.DoesNotContain(",GST,", csv, StringComparison.Ordinal);
        Assert.Equal("export ledger|ok", await Row("select concat_ws('|', action, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        foreach (var (from, to) in new[] { ("2026-01-01", "2026-03-01"), ("yesterday", today), (today, "") })
        {
            var refused = await staff.GetAsync(new Uri($"/api/admin-export/ledger?from={from}&to={to}", UriKind.Relative));
            Assert.Equal((HttpStatusCode.BadRequest, Words("ledger_range")), (refused.StatusCode, await refused.Content.ReadAsStringAsync()));
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await mine.GetAsync(new Uri($"/api/admin-export/ledger?from={today}&to={today}", UriKind.Relative))).StatusCode);

        // each account's code in Xero, in the admin log
        Assert.Equal(Words("xero_code"), (string?)(await Act(staff, "ledger-account", new { account = "4140", xero = "not a code!" })).Body["error"]);
        Assert.Equal(Words("no_ledger_account"), (string?)(await Act(staff, "ledger-account", new { account = "9999", xero = "200" })).Body["error"]);
        var (status, body) = await Act(staff, "ledger-account", new { account = "4140", xero = " 260 " });
        Assert.Equal((HttpStatusCode.OK, "260"), (status, (string?)body["account"]?["xero"]));
        Assert.Equal("ledger-account|account:4140|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
        Assert.Contains($",{day},Top-up fees,260,GST on Income,-", await CsvAsync(staff, today, today), StringComparison.Ordinal);
        Assert.Equal("4140", (string?)(await Act(staff, "ledger-account", new { account = "4140", xero = "" })).Body["account"]?["xero"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "ledger-account", new { account = "4140", xero = "260" })).Status);

        // the check, run now and kept for Site health
        var (checkStatus, checkBody) = await Act(staff, "ledger-check", new { });
        Assert.Equal(HttpStatusCode.OK, checkStatus);
        Assert.True((long)checkBody["check"]!["journals"]! > 0);
        Assert.Equal(((long)checkBody["check"]!["journals"]!).ToString(System.Globalization.CultureInfo.InvariantCulture),
            await Row("select value->>'journals' from health_marks where key = 'ledger'"));
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "ledger-check", new { })).Status);
        var page = await Json(await staff.GetAsync(new Uri("/api/admin/money", UriKind.Relative)));
        Assert.Equal((long)checkBody["check"]!["journals"]!, (long)page["check"]!["value"]!["journals"]!);
    }
}
