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

    private static readonly char[] Splits = [',', '\t', ';'];

    /// <summary>
    /// A CSV file's rows and cells: commas, tabs or semicolons (whichever its first 4,000 characters have most of, or with
    /// <paramref name="byHead"/> its first line outside quotes: a file whose first row names its columns), quotes around a
    /// cell (two quotes inside one are a quote, and a quoted cell can hold new lines), any line ending. The bank statement
    /// (Services/BankStatement.cs) and a dealer's stock file (Words/Stock.cs) are read with it.
    /// </summary>
    public static List<List<string>> Read(string text, bool byHead = false)
    {
        var sample = text.Length > 4000 ? text[..4000] : text;
        if (byHead)
        {
            var line = new StringBuilder();
            var inQuotes = false;
            foreach (var ch in sample)
            {
                if (ch == '"') inQuotes = !inQuotes;
                else if (!inQuotes && ch is '\n' or '\r') break;
                else if (!inQuotes) line.Append(ch);
            }
            sample = line.ToString();
        }
        var split = Splits.OrderByDescending((c) => sample.Count((x) => x == c)).First();
        var rows = new List<List<string>>();
        var row = new List<string>();
        var cell = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (quoted)
            {
                if (c != '"') cell.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { cell.Append('"'); i++; }
                else quoted = false;
            }
            else if (c == '"') quoted = true;
            else if (c == split) { row.Add(cell.ToString()); cell.Clear(); }
            else if (c is '\n' or '\r')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                row.Add(cell.ToString());
                cell.Clear();
                rows.Add(row);
                row = [];
            }
            else cell.Append(c);
        }
        if (cell.Length > 0 || row.Count > 0)
        {
            row.Add(cell.ToString());
            rows.Add(row);
        }
        return rows;
    }
}
