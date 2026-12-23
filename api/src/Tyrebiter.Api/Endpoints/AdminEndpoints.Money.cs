using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Money (migrations 71 to 73, the money engine's ledger: every dollar posted twice as it moves, matched with Stripe
/// and with the bank's statement). The bank's statement is uploaded as staff download it ('bank-statement':
/// <see cref="BankStatement"/> reads it, bank_statement() keeps and matches each line once) and a line that needed a
/// person is dealt with ('bank-resolve': admin_bank_resolve()). A month of the books (GET /api/admin/money?m=YYYY-MM: ledger_month(), with what Stripe left for a person),
/// the file for Xero's manual journal import (GET /api/admin-export/ledger?from=&amp;to=: ledger_xero(), up to 31
/// days), each account's code in Xero ('ledger-account': admin_ledger_account()), the check run now ('ledger-check':
/// ledger_check_mark(), which Site health shows; the clock runs it once a day), matching with Stripe now
/// ('stripe-match': <see cref="StripeMatching"/>; the clock runs it hourly) and a line from Stripe dealt with
/// ('stripe-resolve': admin_stripe_resolve()). The books, the codes and dealing with a line are as the admin, so the
/// database checks them too; the check and the match run as the server, after the staff door.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapMoney(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/money", MoneyPage);
        app.MapGet("/api/admin-export/ledger", LedgerExport);
    }

    [GeneratedRegex("^20[0-9]{2}-(0[1-9]|1[0-2])$")]
    private static partial Regex LedgerMonth();

    /// <summary>GET /api/admin/money?m=YYYY-MM: the month's books (this month when it isn't one).</summary>
    internal static Task<IResult> MoneyPage(HttpContext ctx, Db db)
    {
        var m = ctx.Request.Query["m"].ToString();
        return AsAdminAsync(ctx, db, "money", "select ledger_month($1::text)::text", [LedgerMonth().IsMatch(m) ? m : null]);
    }

    /// <summary>A day as the address gives it (YYYY-MM-DD), or null.</summary>
    private static DateOnly? LedgerDay(string text) =>
        DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>
    /// GET /api/admin-export/ledger?from=YYYY-MM-DD&amp;to=YYYY-MM-DD: the days' journals as Xero's manual journal import
    /// (ledger_xero()), a journal a day, written to the admin log. A refusal is said in plain words.
    /// </summary>
    internal static async Task<IResult> LedgerExport(HttpContext ctx, Db db, ILoggerFactory loggers)
    {
        var (who, refused) = await GateAsync(ctx, db, "money");
        if (refused is not null) return refused;
        var detail = new JsonObject();
        foreach (var (k, v) in ctx.Request.Query) detail[k] = v.ToString();
        var from = LedgerDay(ctx.Request.Query["from"].ToString());
        var to = LedgerDay(ctx.Request.Query["to"].ToString());
        string? refusal = null;
        JsonObject? sheet = null;
        if (from is null || to is null) refusal = ErrorWords.Friendly("ledger_range").Text;
        else
        {
            try
            {
                sheet = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select ledger_xero($1, $2)::text", [from.Value, to.Value], ctx.RequestAborted) ?? "null") as JsonObject;
            }
            catch (PostgresException e)
            {
                refusal = Members.Friendly(e, loggers.CreateLogger("Tyrebiter.Api.Endpoints.AdminEndpoints"));
            }
        }
        await AuditAsync(ctx, db, who!.Value.UserId, "export ledger", null, detail, refusal is null ? "ok" : "400");
        if (refusal is not null)
        {
            ctx.Response.Headers.CacheControl = "private, no-store";
            return Results.Text(refusal, "text/plain; charset=utf-8", statusCode: 400);
        }
        return Sheets.File(ctx, sheet);
    }

    /// <summary>
    /// Money's actions: an account's Xero code, the ledger's check run now, matching with Stripe now (as the clock does
    /// hourly), and a line from Stripe that needed a person dealt with, saying how. (status, answer).
    /// </summary>
    private static async Task<(int Status, JsonObject Answer)> MoneyActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        switch (action)
        {
            case "ledger-account":
            {
                var r = await db.ScalarAsync(who, "select admin_ledger_account($1::text, $2::text)::text",
                    [Js.String(b["account"]), b.Truthy("xero") ? Js.String(b["xero"]) : ""], cancel);
                return Done(new JsonObject { ["account"] = JsonNode.Parse(r ?? "null") });
            }
            case "stripe-match":
            {
                var mark = await ctx.RequestServices.GetRequiredService<StripeMatching>().RunAsync(DateTimeOffset.UtcNow, cancel);
                return mark is null ? Refuse(AdminActions.Word("stripeNoAnswer"), 503) : Done(new JsonObject { ["stripe"] = mark });
            }
            case "stripe-resolve":
            {
                var r = await db.ScalarAsync(who, "select admin_stripe_resolve($1::text, $2::text)::text",
                    [Js.String(b["id"]), b.Truthy("note") ? Js.String(b["note"]) : ""], cancel);
                return Done(new JsonObject { ["line"] = JsonNode.Parse(r ?? "null") });
            }
            case "bank-statement":
            {
                // the bank's statement as internet banking exports it: read here, kept and matched by the database as the admin
                var (lines, problem) = BankStatement.Read(b.Text("statementText"));
                if (lines is null) return Refuse(AdminActions.Word(problem ?? "bankUnreadable"));
                var rows = new JsonArray([.. lines.Select((l) => (JsonNode)new JsonObject
                {
                    ["day"] = l.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), ["amount"] = l.Amount, ["description"] = l.Description, ["balance"] = l.Balance,
                })]);
                var r = await db.ScalarAsync(who, "select bank_statement($1::text, $2::jsonb)::text",
                    [b.Truthy("name") ? Js.String(b["name"]) : "", Db.Json(rows.ToJsonString())], cancel);
                return Done(new JsonObject { ["bank"] = JsonNode.Parse(r ?? "null") });
            }
            case "bank-resolve":
            {
                if (Js.Id(Js.StringToNumber(Js.String(b["id"]))) is not { } id) return Refuse(ErrorWords.Friendly("bank_line_closed").Text);
                var r = await db.ScalarAsync(who, "select admin_bank_resolve($1::bigint, $2::text)::text", [id, b.Truthy("note") ? Js.String(b["note"]) : ""], cancel);
                return Done(new JsonObject { ["line"] = JsonNode.Parse(r ?? "null") });
            }
        }
        var check = await db.ScalarAsync(Caller.Service, "select ledger_check_mark()::text", [], cancel);
        return Done(new JsonObject { ["check"] = JsonNode.Parse(check ?? "null") });
    }
}
