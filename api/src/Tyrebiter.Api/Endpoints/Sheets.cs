using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>A spreadsheet download: the database writes every cell ({ name, head, rows }), toCsv() the file (Csv.cs).</summary>
public static class Sheets
{
    /// <summary>The sheet as a CSV file to save (or a plain refusal when the database gave nothing).</summary>
    public static IResult File(HttpContext ctx, JsonObject? sheet)
    {
        ctx.Response.Headers.CacheControl = "private, no-store";
        if (sheet?["head"] is not JsonArray head || sheet["rows"] is not JsonArray rows || sheet["name"] is not JsonValue name)
            return Results.Text("Couldn't make the spreadsheet. Please try again.", "text/plain; charset=utf-8", statusCode: 500);
        ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"{(string)name!}\"";
        return Results.Text(Csv.ToCsv(head, rows.Select((r) => (IEnumerable<JsonNode?>)(r as JsonArray ?? []))), "text/csv; charset=utf-8");
    }
}
