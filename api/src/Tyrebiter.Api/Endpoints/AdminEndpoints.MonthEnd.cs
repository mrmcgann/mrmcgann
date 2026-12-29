using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Month-end (migration 172), finance's: a month with what's left to do, its figures beside the month before's, the GST for
/// the BAS and what's been closed (GET /api/admin/month-end?m=YYYY-MM: admin_month_end(); without one, the earliest that's
/// ended and isn't closed); its report as a PDF for the accountant and its spreadsheets (GET /api/admin-export/month-end
/// ?m=&amp;what=report | accounts | journals | balances | businesses | hand&amp;part=: MonthEnd.Draw(), admin_month_sheet()), each
/// written to the admin log; closing it ('month-close' { month, note, anyway }: admin_month_close()), how GST is reported
/// ('month-settings' { every, basis }) and, for an owner, opening the last one closed again ('month-reopen' { month, why }).
/// All as the admin, so the database checks them too.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapMonthEnd(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/month-end", MonthEndPage);
        app.MapGet("/api/admin-export/month-end", MonthEndExport);
    }

    private static string? MonthOf(string? text) => text is not null && LedgerMonth().IsMatch(text) ? text : null;

    /// <summary>GET /api/admin/month-end?m=YYYY-MM.</summary>
    internal static Task<IResult> MonthEndPage(HttpContext ctx, Db db) =>
        AsAdminAsync(ctx, db, "month-end", "select admin_month_end($1::text)::text", [MonthOf(ctx.Request.Query["m"].ToString())]);

    /// <summary>GET /api/admin-export/month-end?m=YYYY-MM&amp;what=&amp;part=: the report (a PDF) or a spreadsheet.</summary>
    internal static async Task<IResult> MonthEndExport(HttpContext ctx, Db db, IOptions<SiteOptions> site, ILoggerFactory loggers)
    {
        var (who, refused) = await GateAsync(ctx, db, "month-end");
        if (refused is not null) return refused;
        var detail = new JsonObject();
        foreach (var (k, v) in ctx.Request.Query) detail[k] = v.ToString();
        var month = MonthOf(ctx.Request.Query["m"].ToString());
        var what = ctx.Request.Query["what"].ToString();
        var part = int.TryParse(ctx.Request.Query["part"].ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0 ? n : 1;
        string? refusal = null;
        JsonObject? answer = null;
        try
        {
            answer = JsonNode.Parse((what == "report" && month is not null
                ? await db.ScalarAsync(who!.Value, "select admin_month_end($1::text)::text", [month], ctx.RequestAborted)
                : await db.ScalarAsync(who!.Value, "select admin_month_sheet($1::text, $2::text, $3)::text", [month, what, part], ctx.RequestAborted)) ?? "null") as JsonObject;
        }
        catch (PostgresException e)
        {
            refusal = Members.Friendly(e, loggers.CreateLogger("Tyrebiter.Api.Endpoints.AdminEndpoints"));
        }
        await AuditAsync(ctx, db, who!.Value.UserId, "export month-end", null, detail, refusal is null ? "ok" : "400");
        ctx.Response.Headers.CacheControl = "private, no-store";
        if (refusal is not null) return Results.Text(refusal, "text/plain; charset=utf-8", statusCode: 400);
        if (what != "report") return Sheets.File(ctx, answer);
        var o = site.Value;
        var (paper, filename) = MonthEnd.Draw(answer!, new PaperBusiness(o.LegalName, o.Abn, o.Address, o.Phone, o.SupportEmail), DateTimeOffset.UtcNow);
        ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"{filename}\"";
        return Results.Bytes(PdfFile.Write(paper, Path.GetFileNameWithoutExtension(filename)), "application/pdf");
    }

    private static async Task<(int Status, JsonObject Answer)> MonthEndActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        string? r;
        if (action == "month-settings")
        {
            var p = new JsonObject();
            foreach (var key in (string[])["every", "basis"]) if (b.Has(key)) p[key] = b.Text(key);
            r = await db.ScalarAsync(who, "select admin_month_settings($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted);
            ctx.RequestServices.GetRequiredService<Settings>().Forget("month_end");
            return Done(new JsonObject { ["settings"] = JsonNode.Parse(r ?? "null") });
        }
        r = action == "month-close"
            ? await db.ScalarAsync(who, "select admin_month_close($1::text, $2::text, $3)::text", [MonthOf(b.Text("month")), b.Text("note"), b["anyway"] is JsonValue v && v.TryGetValue<bool>(out var anyway) && anyway], ctx.RequestAborted)
            : await db.ScalarAsync(who, "select admin_month_reopen($1::text, $2::text)::text", [MonthOf(b.Text("month")), b.Text("why")], ctx.RequestAborted);
        return Done(new JsonObject { ["month"] = JsonNode.Parse(r ?? "null") });
    }
}
