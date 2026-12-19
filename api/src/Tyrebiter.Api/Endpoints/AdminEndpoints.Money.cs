using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Money (migration 71, the money engine's ledger: every dollar posted twice as it moves). A month of the books
/// (GET /api/admin/money?m=YYYY-MM: ledger_month()), the file for Xero's manual journal import
/// (GET /api/admin-export/ledger?from=&amp;to=: ledger_xero(), up to 31 days), each account's code in Xero
/// ('ledger-account': admin_ledger_account()) and the check run now ('ledger-check': ledger_check_mark(), which Site
/// health shows; the clock runs it once a day). The books and the codes are read and changed as the admin, so the
/// database checks them too; the check runs as the server, after the staff door.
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
        return AsAdminAsync(ctx, db, "select ledger_month($1::text)::text", [LedgerMonth().IsMatch(m) ? m : null]);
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
        var (who, refused) = await GateAsync(ctx, db);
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

    /// <summary>Money's two actions: an account's Xero code, and the check run now. (status, answer).</summary>
    private static async Task<(int Status, JsonObject Answer)> MoneyActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (action == "ledger-account")
        {
            var r = await db.ScalarAsync(who, "select admin_ledger_account($1::text, $2::text)::text",
                [Js.String(b["account"]), b.Truthy("xero") ? Js.String(b["xero"]) : ""], cancel);
            return Done(new JsonObject { ["account"] = JsonNode.Parse(r ?? "null") });
        }
        var check = await db.ScalarAsync(Caller.Service, "select ledger_check_mark()::text", [], cancel);
        return Done(new JsonObject { ["check"] = JsonNode.Parse(check ?? "null") });
    }
}
