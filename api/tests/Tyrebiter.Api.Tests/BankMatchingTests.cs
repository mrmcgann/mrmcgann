using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Matching the bank statement (migration 73): the statement read as each Australian bank exports it, uploaded on Admin →
/// Money, a PayID top-up recorded from its deposit, the rest matched or left for a person.
/// </summary>
[Collection("api")]
public sealed class BankMatchingTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Bea', last_name = 'Bank', mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 820000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email = "member@example.com")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: "aal2"));
        return c;
    }

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? []);
    }

    private static List<BankLine> Read(string text)
    {
        var (lines, problem) = BankStatement.Read(text);
        Assert.Null(problem);
        return lines!;
    }

    [Fact]
    public void EachBanksStatementIsRead()
    {
        // CommBank: no header; the day, the amount, what the bank says, the balance
        var cba = Read("18/12/2026,\"-12.50\",\"EFTPOS SHOP X BRISBANE\",\"+1234.56\"\r\n19/12/2026,\"+26.00\",\"Fast Transfer From L Ledger TU0000021\",\"+1260.56\"\r\n");
        Assert.Equal([new(new(2026, 12, 18), -12.50m, "EFTPOS SHOP X BRISBANE", 1234.56m), new(new(2026, 12, 19), 26m, "Fast Transfer From L Ledger TU0000021", 1260.56m)], cba);
        // ANZ: no header and no balance
        Assert.Equal(new BankLine(new(2026, 12, 18), -4.5m, "PAYMENT TO CAFE", null), Assert.Single(Read("18/12/2026,\"-4.50\",\"PAYMENT TO CAFE\"\n")));
        // Westpac: named columns, debit and credit apart, account details above
        var wbc = Read("""
            Account Name:,Tyrebiter Pty Ltd
            Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial
            032000 123456,18/12/2026,DEPOSIT ONLINE TU0000022 L LEDGER,,41.00,1301.56,OTHER,
            032000 123456,19/12/2026,WITHDRAWAL ONLINE 1234 TO LEO,18.90,,1282.66,OTHER,
            """);
        Assert.Equal([new(new(2026, 12, 18), 41m, "DEPOSIT ONLINE TU0000022 L LEDGER", 1301.56m), new(new(2026, 12, 19), -18.90m, "WITHDRAWAL ONLINE 1234 TO LEO", 1282.66m)], wbc);
        // NAB: its own names, two-digit years, the type and details together (once each), the account number left out
        var nab = Read("""
            Date,Amount,Account Number,,Transaction Type,Transaction Details,Balance,Category,Merchant Name
            18 Dec 26,-12.50,083-123 12345678,,EFTPOS,SHOP X,1234.56,Shopping,Shop X
            19 Sep 26,"1,250.00",083-123 12345678,,DIRECT CREDIT,STRIPE PAYOUT,"2,484.56",Income,
            """);
        Assert.Equal([new(new(2026, 12, 18), -12.50m, "EFTPOS SHOP X", 1234.56m), new(new(2026, 9, 19), 1250m, "DIRECT CREDIT STRIPE PAYOUT", 2484.56m)], nab);
        // amounts as banks write them, and days with a time
        Assert.Equal((decimal?)-12.5m, BankStatement.Money("(12.50)"));
        Assert.Equal((decimal?)-12.5m, BankStatement.Money("12.50 DR"));
        Assert.Equal((decimal?)12.5m, BankStatement.Money("$12.50 CR"));
        Assert.Equal((decimal?)-1234.5m, BankStatement.Money("-$1,234.50"));
        Assert.Null(BankStatement.Money("12.505"));
        Assert.Null(BankStatement.Money("TU0000021"));
        Assert.Equal(new DateOnly(2026, 12, 18), BankStatement.Day("18/12/2026 10:30"));
        Assert.Equal(new DateOnly(2026, 12, 18), BankStatement.Day("2026-12-18T10:30:00"));
        Assert.Equal(new DateOnly(2026, 9, 1), BankStatement.Day("1 Sep 2026"));
        Assert.Null(BankStatement.Day("12:30"));
        Assert.Null(BankStatement.Day("Date"));
        // tabs or semicolons, and quotes around commas
        Assert.Equal("PAY, THANKS", Assert.Single(Read("18/12/2026\t-1.00\tPAY, THANKS\n")).Description);
        Assert.Equal("A \"QUOTED\" ONE", Assert.Single(Read("18/12/2026;-1,00;\"A \"\"QUOTED\"\" ONE\"\n".Replace("-1,00", "-1.00", StringComparison.Ordinal))).Description);
        // what isn't a statement
        Assert.Equal((null, "bankEmpty"), (BankStatement.Read("  \n ").Lines, BankStatement.Read("  \n ").Problem));
        Assert.Equal("bankUnreadable", BankStatement.Read("name,email\nLena,lena@example.com\n").Problem);
        Assert.Equal("bankUnreadable", BankStatement.Read("18/12/2026,hello\n19/12/2026,there\n20/12/2026,-1.00,x\n").Problem);
        var many = string.Concat(Enumerable.Range(0, BankStatement.MaxLines + 1).Select((i) => $"18/12/2026,-1.00,LINE {i}\n"));
        Assert.Equal("bankTooMany", BankStatement.Read(many).Problem);
    }

    [Fact]
    public async Task AStatementIsUploadedAndMatched()
    {
        var (admin, _) = await MemberAsync("bank.admin", admin: true);
        var (member, email) = await MemberAsync("bank.member");
        using var staff = Client(api, admin);
        using var mine = Client(api, member, email);
        var topup = (await (await mine.PostAsJsonAsync(new Uri("/api/balance", UriKind.Relative), new { op = "topup", amount = 25, method = "bank" })).Content.ReadFromJsonAsync<JsonObject>())!["topup"]!;
        var reference = (string)topup["reference"]!;
        var today = (await Row("select (now() at time zone 'Australia/Brisbane')::date::text"))!;
        var day = $"{today[8..10]}/{today[5..7]}/{today[..4]}";
        var statement = $"{day},\"+26.00\",\"FAST TRANSFER FROM BEA BANK {reference}\",\"+1026.00\"\r\n{day},\"-3.00\",\"ACCOUNT FEE\",\"+1023.00\"\r\n";

        // only staff, and a file that isn't a statement is refused in words
        Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "bank-statement", new { name = "CSVData.csv", statementText = statement })).Status);
        var (status, body) = await Act(staff, "bank-statement", new { name = "notes.csv", statementText = "name,email\nBea,bea@example.com\n" });
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("bankUnreadable")), (status, (string?)body["error"]));

        // the deposit records the top-up (the member is told), the fee waits for a person
        (status, body) = await Act(staff, "bank-statement", new { name = "CSVData.csv", statementText = statement });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal((2, 2, 1, 1), ((int)body["bank"]!["read"]!, (int)body["bank"]!["added"]!, (int)body["bank"]!["recorded"]!, (int)body["bank"]!["problems"]!));
        Assert.Equal("paid", await Row("select status from balance_topups where reference = $1", reference));
        Assert.Equal("25.00", await Row("select balance_of($1)::numeric(14,2)::text", member));
        (_, body) = await Act(staff, "bank-statement", new { name = "CSVData (1).csv", statementText = statement });
        Assert.Equal((0, 0), ((int)body["bank"]!["added"]!, (int)body["bank"]!["recorded"]!));

        // staff see it on Money and deal with it, saying how; the statement itself never goes in the admin log
        var money = JsonNode.Parse(await staff.GetStringAsync(new Uri("/api/admin/money", UriKind.Relative)))!;
        var open = Assert.Single(money["bank"]!["open"]!.AsArray());
        Assert.Equal(("ACCOUNT FEE", "A payment out we can't match to a cash-out"), ((string?)open!["description"], (string?)open["problem"]));
        var id = (long)open["id"]!;
        Assert.Equal((HttpStatusCode.BadRequest, ErrorWords.Friendly("bank_note").Text), await ErrorOf(staff, "bank-resolve", new { id, note = "fee" }));
        (status, body) = await Act(staff, "bank-resolve", new { id, note = "The bank's account fee" });
        Assert.Equal((HttpStatusCode.OK, id), (status, (long)body["line"]!["id"]!));
        Assert.Equal((HttpStatusCode.BadRequest, ErrorWords.Friendly("bank_line_closed").Text), await ErrorOf(staff, "bank-resolve", new { id, note = "The bank's account fee" }));
        Assert.Equal((HttpStatusCode.BadRequest, ErrorWords.Friendly("bank_line_closed").Text), await ErrorOf(staff, "bank-resolve", new { id = "not a line", note = "Nothing to see here" }));
        var logged = await Row("select string_agg(detail->>'statementText', '|') from admin_audit where action like '%bank-statement%'");
        Assert.NotNull(logged);
        Assert.DoesNotContain(reference, logged, StringComparison.Ordinal);
        Assert.Equal("0", await Row("select value->>'problems' from health_marks where key = 'bank'"));
        await api.Database.RunAsync("delete from health_marks where key = 'bank'");
    }

    private static async Task<(HttpStatusCode, string?)> ErrorOf(HttpClient c, string action, object body)
    {
        var (status, answer) = await Act(c, action, body);
        return (status, (string?)answer["error"]);
    }
}
