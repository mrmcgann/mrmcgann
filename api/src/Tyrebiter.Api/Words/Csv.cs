using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The spreadsheets (src/lib/csv.ts toCsv()): Excel-friendly, quoted where needed, CRLF line ends and a BOM so Excel reads
/// UTF-8; a cell starting with = + - @ (or a tab or carriage return) is prefixed with ' so a spreadsheet never runs it as
/// a formula, unless it's a plain number. Held to the website's by exported cases (api/tools/admin-cases.mjs).
/// </summary>
public static class Csv
{
    /// <summary>toCsv(header, rows): every cell as String(v) would write it (null is blank).</summary>
    public static string ToCsv(IEnumerable<JsonNode?> header, IEnumerable<IEnumerable<JsonNode?>> rows)
    {
        var sb = new StringBuilder("\uFEFF");
        foreach (var row in new[] { header }.Concat(rows))
        {
            var first = true;
            foreach (var v in row)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append(Cell(v));
            }
            sb.Append("\r\n");
        }
        return sb.ToString();
    }

    private static string Cell(JsonNode? v)
    {
        var t = v switch
        {
            null => "",
            JsonValue j when j.GetValueKind() == JsonValueKind.String => j.GetValue<string>(),
            _ => Js.String(v),
        };
        if (t.Length > 0 && (t[0] is '=' or '+' or '-' or '@' or '\t' or '\r') && !PlainNumber(t)) t = "'" + t;
        return t.AsSpan().IndexOfAny("\",\r\n") >= 0 ? "\"" + t.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"" : t;
    }

    /// <summary>/^-?\d+(\.\d+)?$/: digits, with a minus and a decimal part if any.</summary>
    private static bool PlainNumber(string t)
    {
        var i = t.StartsWith('-') ? 1 : 0;
        var start = i;
        while (i < t.Length && char.IsAsciiDigit(t[i])) i++;
        if (i == start) return false;
        if (i == t.Length) return true;
        if (t[i] != '.') return false;
        var frac = ++i;
        while (i < t.Length && char.IsAsciiDigit(t[i])) i++;
        return i > frac && i == t.Length;
    }
}
