using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Month-end in words (migration 172; src/lib/monthEnd.ts): the report the staff page shows and the PDF prints
/// (monthReport()), and where the month's up to. The sentences come from the website (Search/shared.json, "monthEnd"), and
/// exported cases hold every table to its answers. The figures are admin_month_end()'s.
/// </summary>
public static partial class MonthEnd
{
    /// <summary>A row of a table; its total stands out.</summary>
    public sealed record Row(IReadOnlyList<string> Cells, bool Total = false);

    /// <summary>A part of the report: what Tyrebiter earned, what it held at the end, the GST for the BAS, what was changed by hand.</summary>
    public sealed record Table(string Key, string Title, IReadOnlyList<string> Columns, IReadOnlyList<Row> Rows, IReadOnlyList<string> Notes);

    private static readonly JsonObject Shared = Load();
    private static readonly JsonObject T = (JsonObject)Shared["report"]!;
    private static readonly string[] Months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["monthEnd"] as JsonObject ?? throw new InvalidOperationException("shared.json has no monthEnd: run api/tools/export-shared.mjs");
    }

    private static string W(string key) => (string)T[key]!;

    /// <summary>One of the page's own sentences ("closedBy", "undone", …), or the paper's ("paper.title").</summary>
    public static string Say(string key)
    {
        JsonNode? at = Shared;
        foreach (var part in key.Split('.')) at = at?[part];
        return (string)at!;
    }

    /// <summary>A step's name, for what was left when a month was closed anyway.</summary>
    public static string StepName(string key) => (string?)Shared["names"]?[key] ?? key;

    public static string Fill(string s, params (string Key, string Value)[] blanks) => blanks.Aggregate(s, (t, b) => t.Replace($"{{{b.Key}}}", b.Value, StringComparison.Ordinal));

    /// <summary>bookMoney(): "$1,234.50", "-$5.00".</summary>
    public static string Money(double n)
    {
        var v = Js.Round(Math.Abs(n) * 100);
        return $"{(v != 0 && n < 0 ? "-" : "")}${Js.Locale(Math.Floor(v / 100))}.{((long)(v % 100)).ToString("00", CultureInfo.InvariantCulture)}";
    }

    /// <summary>bookChange(): "+$120.50", "-$3.00", "no change".</summary>
    public static string Change(double now, double before)
    {
        var d = Cents(now - before);
        return d == 0 ? W("same") : d > 0 ? $"+{Money(d)}" : Money(d);
    }

    private static double Cents(double n) => Js.Round(n * 100) / 100;

    /// <summary>bookSide(): a balance as an accountant reads it, "$43.00 Cr" or "$123.50 Dr".</summary>
    public static string Side(double n) => Cents(n) == 0 ? Money(0) : $"{Money(Math.Abs(n))} {(n < 0 ? "Cr" : "Dr")}";

    /// <summary>bookDay(): "2026-11-30" as "30 November 2026".</summary>
    public static string Day(string? day)
    {
        var m = PlainDay().Match(day ?? "");
        return m.Success && int.Parse(m.Groups[2].ValueSpan, CultureInfo.InvariantCulture) is >= 1 and <= 12 and var n
            ? $"{int.Parse(m.Groups[3].ValueSpan, CultureInfo.InvariantCulture)} {Months[n - 1]} {m.Groups[1].Value}" : day ?? "";
    }

    /// <summary>gstMonthName(): "2026-12" as "December 2026".</summary>
    public static string Month(string month)
    {
        var m = PlainMonth().Match(month);
        return m.Success && int.Parse(m.Groups[2].ValueSpan, CultureInfo.InvariantCulture) is >= 1 and <= 12 and var n ? $"{Months[n - 1]} {m.Groups[1].Value}" : month;
    }

    /// <summary>basPeriod(): "October to December 2026", "November 2026".</summary>
    public static string Period(string from, string to)
    {
        string a = Month(from[..7]), b = Month(to[..7]);
        return a == b ? a : $"{a.Split(' ')[0]} to {b}";
    }

    /// <summary>monthStep(): the month before or after.</summary>
    public static string Step(string month, int by)
    {
        var n = int.Parse(month.AsSpan(0, 4), CultureInfo.InvariantCulture) * 12 + int.Parse(month.AsSpan(5, 2), CultureInfo.InvariantCulture) - 1 + by;
        return $"{n / 12}-{(n % 12 + 1).ToString("00", CultureInfo.InvariantCulture)}";
    }

    /// <summary>brisbaneDay(): Brisbane's day of a moment.</summary>
    public static string BrisbaneDay(string iso) =>
        Js.DateMs(iso) is var ms && !double.IsNaN(ms) ? DateTimeOffset.FromUnixTimeMilliseconds((long)ms).ToOffset(TimeSpan.FromHours(10)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "";

    private static double N(JsonNode? v) => v is null ? 0 : Js.Number(v);
    private static JsonObject? AccountOf(JsonObject? figures, string code) =>
        (figures?["accounts"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((a) => (string?)a["code"] == code);

    /// <summary>What went through an account in the month, its credits less its debits.</summary>
    private static double Moved(JsonObject? figures, string code) => AccountOf(figures, code) is { } a ? Cents(N(a["credit"]) - N(a["debit"])) : 0;

    /// <summary>monthReport(): the report's tables, from admin_month_end()'s answer.</summary>
    public static IReadOnlyList<Table> Report(JsonObject d)
    {
        ArgumentNullException.ThrowIfNull(d);
        var figures = d["figures"] as JsonObject;
        var before = d["before"] as JsonObject;
        var month = (string)d["month"]!;
        var names = (d["names"] as JsonArray ?? []).OfType<JsonObject>().Select((a) => (Code: (string)a["code"]!, Name: (string)a["name"]!, Kind: (string)a["kind"]!)).ToList();
        var income = names.Where((a) => a.Kind == "income").ToList();
        var costs = names.Where((a) => a.Kind == "expense" && a.Code != "6190").ToList();

        // what it earned, beside the month before
        Row Line(string label, double now, double was, bool total = false) => new(before is null ? [label, Money(now)] : [label, Money(now), Money(was), Change(now, was)], total);
        double Sum(JsonObject? f, List<(string Code, string Name, string Kind)> list) => Cents(list.Sum((a) => Moved(f, a.Code)));
        IEnumerable<Row> Some(List<(string Code, string Name, string Kind)> list, int sign) =>
            list.Select((a) => (a.Name, Now: sign * Moved(figures, a.Code), Was: sign * Moved(before, a.Code))).Where((x) => x.Now != 0 || x.Was != 0).Select((x) => Line(x.Name, x.Now, x.Was));
        List<string> earnedNotes = [W("earnedNote")];
        if (N(figures?["late"]?["n"]) is var late && late != 0)
            earnedNotes.Add(Fill(W(late == 1 ? "lateOne" : "late"), ("n", Js.Locale(late)), ("from", Day((string?)figures!["late"]!["from"]))));
        var earned = new Table("earned", W("earned"), before is null ? ["", Month(month)] : ["", Month(month), Month(Step(month, -1)), W("change")],
        [
            .. Some(income, 1), Line(W("fees"), Sum(figures, income), Sum(before, income), true),
            .. Some(costs, -1), Line(W("left"), Cents(Sum(figures, income) + Sum(figures, costs)), Cents(Sum(before, income) + Sum(before, costs)), true),
        ], earnedNotes);

        // what it held, and what it was owed, at the end
        double End(string code) => N(AccountOf(figures, code)?["closing"]);
        JsonObject? m = figures?["members"] as JsonObject, b = figures?["businesses"] as JsonObject;
        Row People(string none, string one, string many, JsonNode? n, JsonNode? amount) => new([Fill(W(N(n) == 0 ? none : N(n) == 1 ? one : many), ("n", Js.Locale(N(n)))), Money(N(amount))]);
        var held = new Table("held", Fill(W("held"), ("day", Day((string?)d["to"]))), ["", W("amount")],
        [
            People("membersNone", "membersOne", "members", m?["holding"], m?["held"]), People("oweNone", "oweOne", "owe", m?["owing"], m?["owed"]), People("businessNone", "businessOne", "businesses", b?["owing"], b?["owed"]),
            new([W("cashouts"), Money(-End("2120"))]), new([W("stripe"), Money(End("1110"))]), new([W("bank"), Money(End("1120"))]), new([W("gst"), Money(-Cents(End("2200") + End("2210")))]),
        ], []);

        // the GST, on the basis they report on, with the other beside it in words
        var x = (JsonObject)d["bas"]!;
        var cash = (string?)x["basis"] == "cash";
        JsonObject on = cash ? (JsonObject)x["cash"]! : x, other = cash ? x : (JsonObject)x["cash"]!;
        var bas = new Table("bas", Fill(W("bas"), ("period", Period((string)x["from"]!, (string)x["to"]!))), ["", W("amount")],
        [
            new([W("g1"), Money(N(on["sales"]))]), new([W("a1"), Money(N(on["gst_sales"]))]), new([W("b1"), Money(N(x["gst_purchases"]))]),
            new([W(N(on["net"]) < 0 ? "back" : "pay"), Money(Math.Abs(N(on["net"])))], true),
        ],
        [
            Fill(W(cash ? "onCash" : "onAccruals"), ("sales", Money(N(other["sales"]))), ("gst", Money(N(other["gst_sales"]))), ("net", Money(Math.Abs(N(other["net"])))), ("way", W(N(other["net"]) < 0 ? "wayBack" : "wayPay"))),
            Fill(W(Js.Truthy(x["ended"]) ? "due" : "dueSoFar"), ("day", Day((string?)x["due"]))), W("basNote"),
        ]);

        // what our team changed by hand
        var list = (d["hand"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var hand = new Table("hand", W("hand"), [W("when"), W("what"), W("amount"), W("why")], [.. list.Select((h) =>
        {
            var who = (string?)h["name"] ?? W("aMember");
            var by = (string?)h["by"] is { Length: > 0 } name ? $" ({name})" : "";
            return new Row([Day(BrisbaneDay((string)h["at"]!)), (string?)h["kind"] == "adjustment" ? Fill(W("adjusted"), ("member", who)) : Fill(W("refunded"), ("what", (string?)h["what"] ?? W("aFee")), ("member", who)),
                Money(N(h["amount"])), $"{(string?)h["why"] ?? ""}{by}".Trim()]);
        })], list.Count > 0 ? [] : [W("handNone")]);

        // every account, from the month's start to its end
        var all = names.Select((a) => (a.Name, X: AccountOf(figures, a.Code))).Where((a) => a.X is { } q && (N(q["opening"]) != 0 || N(q["debit"]) != 0 || N(q["credit"]) != 0)).ToList();
        var accounts = new Table("accounts", W("accounts"), ["", W("start"), W("debits"), W("credits"), W("end")],
        [
            .. all.Select((a) => new Row([a.Name, Side(N(a.X!["opening"])), Money(N(a.X["debit"])), Money(N(a.X["credit"])), Side(N(a.X["closing"]))])),
            new([W("total"), "", Money(Cents(all.Sum((a) => N(a.X!["debit"])))), Money(Cents(all.Sum((a) => N(a.X!["credit"])))), ""], true),
        ], [W("accountsNote")]);
        return [earned, held, bas, hand, accounts];
    }

    /// <summary>
    /// The month's report as a PDF for the accountant (GET /api/admin-export/month-end): who we are, the month and where it's
    /// up to (closed when and by whom, what was left and why; or not closed yet, so it can still change), then each table.
    /// </summary>
    public static (Paper Paper, string Filename) Draw(JsonObject d, PaperBusiness b, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(d);
        ArgumentNullException.ThrowIfNull(b);
        var month = (string)d["month"]!;
        var p = new Paper();
        p.Letterhead(b);
        p.Text(Say("paper.title"), 50, 24, bold: true, heading: 1);
        p.Line(24);
        p.Text(Month(month), 50, 14, bold: true);
        p.Line(18);
        var made = Fill(Say("paper.made"), ("day", Day(BrisbaneDay(now.ToString("O", CultureInfo.InvariantCulture)))));
        if (d["closed"] is JsonObject c)
        {
            var by = (string?)c["by"];
            p.Text($"{Fill(Say(by is null ? "closedOn" : "closedBy"), ("day", Day(BrisbaneDay((string)c["at"]!))), ("by", by ?? ""))} {made}", 50, 9, colour: Paper.Muted);
            p.Line(14);
            var left = (c["undone"] as JsonArray ?? []).Select((x) => StepName((string)x!)).ToList();
            if (left.Count > 0) p.Wrap(Fill(Say("undone"), ("list", string.Join(", ", left).ToLowerInvariant())), 50, 495, colour: Paper.Note);
            if ((string?)c["note"] is { Length: > 0 } why) p.Wrap(left.Count > 0 ? Fill(Say("undoneWhy"), ("why", why)) : why, 50, 495);
        }
        else
        {
            p.Text($"{Say(Js.Truthy(d["ended"]) ? "paper.open" : "notEnded")} {made}", 50, 9, colour: Paper.Note);
            p.Line(14);
        }
        p.Line(4);
        p.Rule();
        var more = Fill(Say("paper.more"), ("month", Month(month)));
        foreach (var t in Report(d)) DrawTable(p, t, more);
        return (p, Fill(Say("paper.file"), ("month", month)));
    }

    /// <summary>
    /// A table: its words on the left, its amounts lined up on their right edges. One that fits on a page is never split over
    /// two; a longer one carries on, with what the page is at its top.
    /// </summary>
    private static void DrawTable(Paper p, Table t, string more)
    {
        const double size = 9;
        // where each column's words start (and how wide), or where its amounts end
        (double X, double Width, bool Right)[] at = t.Key switch
        {
            "hand" => [(50, 84, false), (138, 168, false), (376, 0, true), (388, 157, false)],
            "accounts" => [(50, 190, false), (322, 0, true), (393, 0, true), (464, 0, true), (545, 0, true)],
            _ when t.Columns.Count == 4 => [(50, 210, false), (352, 0, true), (448, 0, true), (545, 0, true)],
            _ => [(50, 380, false), (545, 0, true)],
        };
        List<List<string>> Lines(IReadOnlyList<string> cells) => cells.Select((c, k) => at[k].Right ? [c] : Paper.ColumnLines([c], at[k].Width, size)).ToList();
        static double High(List<List<string>> lines) => (Math.Max(1, lines.Max((l) => l.Count)) * 12) + 2;
        static double NoteHigh(string n) => Paper.ColumnLines([n], 495, size).Count * 12;
        void Room(double height)
        {
            if (!p.Room(height)) return;
            p.Text(more, 50, size, colour: Paper.Muted);
            p.Line(24);
        }
        void Cells(IReadOnlyList<string> cells, bool bold, Colour? colour = null)
        {
            var lines = Lines(cells);
            Room(High(lines));
            var said = cells.Select((_) => p.Part()).ToList();
            for (var n = 0; n < Math.Max(1, lines.Max((l) => l.Count)); n++)
            {
                if (n > 0) p.Line(12);
                for (var k = 0; k < cells.Count; k++)
                {
                    if (n < lines[k].Count && lines[k][n].Length > 0) p.Text(lines[k][n], at[k].X, size, bold, colour, at[k].Right ? at[k].X : null, said[k]);
                }
            }
            p.Line(14);
        }
        var headed = t.Columns.Count > 2 && t.Rows.Count > 0;
        var whole = 24 + (headed ? 14 : 0) + t.Rows.Sum((r) => High(Lines(r.Cells))) + t.Notes.Sum(NoteHigh);
        Room(whole <= 640 ? whole : 90);
        p.Line(8);
        p.Text(t.Title, 50, 12, bold: true, heading: 2);
        p.Line(16);
        if (headed) Cells(t.Columns, false, Paper.Muted);
        foreach (var r in t.Rows) Cells(r.Cells, r.Total);
        foreach (var n in t.Notes)
        {
            Room(NoteHigh(n));
            p.Wrap(n, 50, 495, size);
        }
        p.Line(6);
    }

    /// <summary>The tables as the website has them, for the exported cases.</summary>
    public static JsonArray Json(IReadOnlyList<Table> tables) => new([.. tables.Select((t) => (JsonNode)new JsonObject
    {
        ["key"] = t.Key, ["title"] = t.Title, ["columns"] = new JsonArray([.. t.Columns.Select((c) => (JsonNode)c)]),
        ["rows"] = new JsonArray([.. t.Rows.Select((r) =>
        {
            var row = new JsonObject { ["cells"] = new JsonArray([.. r.Cells.Select((c) => (JsonNode)c)]) };
            if (r.Total) row["total"] = true;
            return (JsonNode)row;
        })]),
        ["notes"] = new JsonArray([.. t.Notes.Select((n) => (JsonNode)n)]),
    })]);

    [GeneratedRegex(@"^(\d{4})-(\d{2})-(\d{2})")] private static partial Regex PlainDay();
    [GeneratedRegex(@"^(\d{4})-(\d{2})$")] private static partial Regex PlainMonth();
}
