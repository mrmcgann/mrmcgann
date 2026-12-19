using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Services;

/// <summary>A line of a bank statement: its day, its amount (in positive, out negative), what the bank says, and the balance after it where the bank shows one.</summary>
public sealed record BankLine(DateOnly Day, decimal Amount, string Description, decimal? Balance);

/// <summary>
/// A bank statement as Australian internet banking exports it (CSV), read for matching the bank (migration 73). Banks lay
/// their files out differently: CommBank and ANZ write no header (the day, the amount, the description, and CommBank's
/// balance), NAB and Westpac name their columns, some with debit and credit columns in place of one signed amount, and a
/// few put account details above the header. Days are read day first, the way Australian banks write them. When a file
/// isn't a statement it can read, the key of the staff words that say so (<c>ACTION_WORDS</c>).
/// </summary>
public static partial class BankStatement
{
    /// <summary>The most lines one upload takes (bank_statement() holds to it too).</summary>
    public const int MaxLines = 5000;

    private static readonly string[] DayFormats =
    [
        "d/M/yyyy", "d/M/yy", "d-M-yyyy", "d-M-yy", "d.M.yyyy", "yyyy-MM-dd", "yyyy/MM/dd",
        "d MMM yyyy", "d MMM yy", "d-MMM-yyyy", "d-MMM-yy", "d MMMM yyyy", "ddd d MMM yyyy", "ddd, d MMM yyyy",
    ];
    private static readonly CultureInfo[] Cultures = [CultureInfo.InvariantCulture, CultureInfo.GetCultureInfo("en-AU")];
    private static readonly char[] Splits = [',', '\t', ';'];
    private static readonly string[] Say = ["narrative", "description", "details", "particulars", "type", "memo", "payee", "merchant"];

    /// <summary>Its lines in the file's order, or the words' key for why it can't be read.</summary>
    public static (List<BankLine>? Lines, string? Problem) Read(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return (null, "bankEmpty");
        var rows = Rows(text.TrimStart('\uFEFF')).Where((r) => r.Any((c) => c.Trim().Length > 0)).ToList();
        if (rows.Count == 0) return (null, "bankEmpty");
        var lines = new List<BankLine>();
        var dated = 0;
        var head = rows.Take(15).Select((r, i) => (Cols: Header(r), At: i)).FirstOrDefault((x) => x.Cols is not null);
        if (head.Cols is { } cols)
        {
            foreach (var r in rows.Skip(head.At + 1))
            {
                if (Day(Cell(r, cols.Date)) is not { } day) continue;
                dated++;
                var amount = cols.Amount >= 0 ? Money(Cell(r, cols.Amount)) : Both(Money(Cell(r, cols.Credit)), Money(Cell(r, cols.Debit)));
                if (amount is not { } a || a == 0) continue;
                var words = cols.Words.Count > 0
                    ? cols.Words.Select((i) => Cell(r, i)?.Trim() ?? "")
                    : r.Select((c, i) => (c, i)).Where((x) => x.i != cols.Date && x.i != cols.Amount && x.i != cols.Debit && x.i != cols.Credit && x.i != cols.Balance && Money(x.c) is null).Select((x) => x.c.Trim());
                lines.Add(new(day, a, Describe(words), cols.Balance >= 0 ? Money(Cell(r, cols.Balance)) : null));
            }
        }
        else
        {
            // no header: the first cell that's a day, then the first amount after it, the last amount as the balance (when
            // there are two), and the rest as what the bank says
            foreach (var r in rows)
            {
                var at = r.FindIndex((c) => Day(c) is not null);
                if (at < 0) continue;
                dated++;
                var money = r.Select((c, i) => (c, i)).Where((x) => x.i > at && MoneyLike(x.c)).Select((x) => x.i).ToList();
                if (money.Count == 0 || Money(r[money[0]]) is not { } a || a == 0) continue;
                int? balanceAt = money.Count >= 2 ? money[^1] : null;
                var words = r.Select((c, i) => (c, i)).Where((x) => x.i > at && x.i != money[0] && x.i != balanceAt).Select((x) => x.c.Trim());
                lines.Add(new(Day(r[at])!.Value, a, Describe(words), balanceAt is { } b ? Money(r[b]) : null));
            }
        }
        if (lines.Count == 0 || lines.Count * 2 < dated) return (null, "bankUnreadable");
        if (lines.Count > MaxLines) return (null, "bankTooMany");
        return (lines, null);
    }

    /// <summary>The columns a header row names (null: it isn't one): a day, and an amount or debit and credit.</summary>
    private sealed record Columns(int Date, int Amount, int Debit, int Credit, int Balance, List<int> Words);

    private static Columns? Header(List<string> row)
    {
        if (row.Any((c) => Day(c) is not null || MoneyLike(c))) return null;
        var names = row.Select((c) => NotLetter().Replace(c.ToLowerInvariant(), " ").Trim()).ToList();
        int Find(Func<string, bool> fits) => names.FindIndex((n) => n.Length > 0 && fits(n));
        var date = Find((n) => n.Contains("date", StringComparison.Ordinal));
        var debit = Find((n) => n.Contains("debit", StringComparison.Ordinal) || n.Contains("withdrawal", StringComparison.Ordinal) || n is "money out" or "paid out");
        var credit = Find((n) => n.Contains("credit", StringComparison.Ordinal) || n.Contains("deposit", StringComparison.Ordinal) || n is "money in" or "paid in");
        var amount = Find((n) => n.Contains("amount", StringComparison.Ordinal) && !n.Contains("debit", StringComparison.Ordinal) && !n.Contains("credit", StringComparison.Ordinal));
        var balance = Find((n) => n.Contains("balance", StringComparison.Ordinal));
        if (date < 0 || (amount < 0 && (debit < 0 || credit < 0))) return null;
        var words = names.Select((n, i) => (n, i))
            .Where((x) => x.i != date && x.i != amount && x.i != debit && x.i != credit && x.i != balance && Say.Any((w) => x.n.Contains(w, StringComparison.Ordinal)))
            .Select((x) => x.i).ToList();
        return new(date, amount, debit, credit, balance, words);
    }

    private static string? Cell(List<string> row, int i) => i >= 0 && i < row.Count ? row[i] : null;

    /// <summary>A credit column less a debit column (a bank shows debits with or without their minus).</summary>
    private static decimal? Both(decimal? credit, decimal? debit) => credit is null && debit is null ? null : (credit ?? 0) - Math.Abs(debit ?? 0);

    /// <summary>What the bank says, its parts once each, its spaces tidied, at most 500 characters.</summary>
    private static string Describe(IEnumerable<string> words)
    {
        var parts = words.Where((w) => w.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase);
        var text = Spaces().Replace(string.Join(' ', parts), " ").Trim();
        return text.Length <= 500 ? text : text[..500];
    }

    /// <summary>A day the way a bank writes it (day first), or null.</summary>
    public static DateOnly? Day(string? cell)
    {
        var s = (cell ?? "").Trim();
        if (s.Length < 6 || s.Length > 40) return null;
        // a time after the day: "18/12/2026 10:30" or "2026-12-18T10:30:00"
        if (IsoTime().Match(s) is { Success: true } iso) s = iso.Groups[1].Value;
        else if (s.Contains(':', StringComparison.Ordinal))
        {
            var space = s.LastIndexOf(' ');
            if (space <= 0) return null;
            s = s[..space].Trim();
        }
        foreach (var culture in Cultures)
        {
            if (DateOnly.TryParseExact(s, DayFormats, culture, DateTimeStyles.AllowWhiteSpaces, out var day) && day.Year is >= 2000 and <= 2100) return day;
        }
        return null;
    }

    /// <summary>An amount the way a bank writes it ("-12.50", "+1,234.56", "$12.50", "(12.50)", "12.50 DR"), or null.</summary>
    public static decimal? Money(string? cell)
    {
        var s = (cell ?? "").Trim();
        if (s.Length == 0 || s.Length > 30) return null;
        var negative = false;
        if (s.StartsWith('(') && s.EndsWith(')')) { negative = true; s = s[1..^1].Trim(); }
        if (s.EndsWith("DR", StringComparison.OrdinalIgnoreCase)) { negative = !negative; s = s[..^2].Trim(); }
        else if (s.EndsWith("CR", StringComparison.OrdinalIgnoreCase)) s = s[..^2].Trim();
        s = s.Replace("$", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal).Replace(" ", "", StringComparison.Ordinal);
        if (s.StartsWith('+')) s = s[1..];
        else if (s.StartsWith('-')) { negative = !negative; s = s[1..]; }
        if (!Amount().IsMatch(s)) return null;
        var v = decimal.Parse(s, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture);
        return negative ? -v : v;
    }

    /// <summary>An amount, and not a long number that's a reference or an account (no cents and over five digits).</summary>
    private static bool MoneyLike(string? cell) =>
        Money(cell) is not null && ((cell ?? "").Contains('.', StringComparison.Ordinal) || (cell ?? "").Count(char.IsAsciiDigit) <= 5);

    /// <summary>The file's rows and cells (RFC 4180: quoted cells, doubled quotes, line breaks inside quotes), split on commas, tabs or semicolons, whichever the file uses.</summary>
    private static List<List<string>> Rows(string text)
    {
        var sample = text.Length > 4000 ? text[..4000] : text;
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

    [GeneratedRegex("[^a-z]+")] private static partial Regex NotLetter();
    [GeneratedRegex("\\s+")] private static partial Regex Spaces();
    [GeneratedRegex("^[0-9]+(\\.[0-9]{1,2})?\\z")] private static partial Regex Amount();
    [GeneratedRegex("^([0-9]{4}-[0-9]{2}-[0-9]{2})T")] private static partial Regex IsoTime();
}
