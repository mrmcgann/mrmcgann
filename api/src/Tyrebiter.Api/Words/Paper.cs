using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>A colour, each part 0 to 1.</summary>
public readonly record struct Colour(double R, double G, double B);

/// <summary>Something drawn on a page.</summary>
public abstract record PaperOp;

/// <summary>Text, its left end at (X, Y). Its part is what it's read out with by somebody's screen reader (a paragraph, however
/// many lines it's drawn on; 0 if it's only there to be looked at), and its heading how much of a heading that is: 1 the paper's own title, 2 one of its
/// sections', 0 none.</summary>
public sealed record TextOp(string Text, double X, double Y, double Size, bool Bold, Colour Colour, int Part = 0, int Heading = 0) : PaperOp;

/// <summary>A straight line.</summary>
public sealed record LineOp(double X1, double Y1, double X2, double Y2, double Width, Colour Colour) : PaperOp;

/// <summary>Who we are, at the top of every page (from the site's settings).</summary>
public sealed record PaperBusiness(string LegalName, string Abn, string Address, string Phone, string SupportEmail);

/// <summary>
/// The paperwork's pages, drawn as src/lib/paper.ts draws them (exported cases hold the two together line by line):
/// text and lines at their places, top to bottom, measured with the PDF standard fonts' own widths and kerning, the
/// numbers pdf-lib measures with (Search/shared.json, "paper"). <see cref="Services.PdfFile"/> puts them on paper.
/// </summary>
public sealed partial class Paper
{
    public static readonly Colour Ink = new(0.114, 0.114, 0.122);
    public static readonly Colour Muted = new(0.43, 0.43, 0.45);
    public static readonly Colour Blue = new(0.184, 0.357, 1);
    public static readonly Colour RuleColour = new(0.85, 0.85, 0.87);
    // a report's own: what should stop someone, and what to ask about
    public static readonly Colour Bad = new(0.76, 0.12, 0.16);
    public static readonly Colour Note = new(0.6, 0.35, 0);

    /// <summary>A4, in points.</summary>
    public const double PageWidth = 595.28, PageHeight = 841.89;

    private sealed record FontMetrics(Dictionary<char, int> Widths, Dictionary<(char, char), int> Kern);

    private static readonly (Dictionary<char, byte> Codes, FontMetrics Regular, FontMetrics Bold) Fonts = Load();

    private static (Dictionary<char, byte>, FontMetrics, FontMetrics) Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var p = JsonNode.Parse(stream)!["paper"] ?? throw new InvalidOperationException("shared.json has no paper: run api/tools/export-shared.mjs");
        var chars = (string)p["chars"]!;
        var codes = p["codes"]!.AsArray().Select((c) => (byte)(int)c!).ToArray();
        FontMetrics Of(JsonNode f) => new(
            chars.Select((c, k) => (c, w: (int)f["widths"]![k]!)).ToDictionary((x) => x.c, (x) => x.w),
            f["kern"]!.AsObject().ToDictionary((kv) => (kv.Key[0], kv.Key[1]), (kv) => (int)kv.Value!));
        return (chars.Select((c, k) => (c, code: codes[k])).ToDictionary((x) => x.c, (x) => x.code), Of(p["regular"]!), Of(p["bold"]!));
    }

    /// <summary>The byte each character is written as (the standard fonts' encoding, WinAnsi).</summary>
    public static byte CodeOf(char c) => Fonts.Codes.TryGetValue(c, out var b) ? b : throw new ArgumentException($"The standard fonts can't draw U+{(int)c:X4}", nameof(c));

    /// <summary>widthOf(): how wide text is drawn, in points (each character's width plus its kerning with the next).</summary>
    public static double WidthOf(string text, double size, bool bold = false)
    {
        ArgumentNullException.ThrowIfNull(text);
        var m = bold ? Fonts.Bold : Fonts.Regular;
        double total = 0;
        for (var k = 0; k < text.Length; k++)
        {
            if (!m.Widths.TryGetValue(text[k], out var w)) throw new ArgumentException($"The standard fonts can't draw U+{(int)text[k]:X4}", nameof(text));
            total += w + (k + 1 < text.Length && m.Kern.TryGetValue((text[k], text[k + 1]), out var kern) ? kern : 0);
        }
        return total * (size / 1000);
    }

    /// <summary>safe(): what the standard fonts can draw (Windows' Western characters), curly quotes made straight.</summary>
    public static string Safe(string? s)
    {
        var sb = new StringBuilder(s?.Length ?? 0);
        foreach (var c0 in s ?? "")
        {
            var c = c0 == (char)0x2018 || c0 == (char)0x2019 ? '\'' : c0 == (char)0x201C || c0 == (char)0x201D ? '"' : c0;
            if (c is >= (char)0x20 and <= (char)0x7E || c is >= (char)0xA0 and <= (char)0xFF || c == (char)0x2013 || c == (char)0x2014) sb.Append(c);
        }
        return sb.ToString();
    }

    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    /// <summary>paperDay(): "13 December 2026", Brisbane's day ("" for none).</summary>
    public static string Day(string? iso) => string.IsNullOrEmpty(iso) ? ""
        : TimeZoneInfo.ConvertTime(DateTimeOffset.Parse(iso, CultureInfo.InvariantCulture), Brisbane).ToString("d MMMM yyyy", CultureInfo.InvariantCulture);

    /// <summary>aud(): "$1,234.50" (nothing, and anything that isn't a number, is $0.00; text that isn't one is $NaN).</summary>
    public static string Aud(JsonNode? n) => Dollars(Js.Truthy(n) ? Js.Number(n) : 0);

    public static string Aud(double n) => Dollars(double.IsNaN(n) || n == 0 ? 0 : n);

    // toLocaleString("en-AU") with two decimals: both round the shortest decimal form of the number, half away from zero
    private static string Dollars(double v) => "$" + (double.IsNaN(v) ? "NaN" : double.IsInfinity(v) ? (v > 0 ? "∞" : "-∞")
        : v.ToString("#,##0.00", CultureInfo.InvariantCulture));

    // after safe(), the only spaces left are the space and the no-break space (JavaScript's \s among them)
    [GeneratedRegex(@"[\x20\xA0]+")]
    private static partial Regex Spaces();

    /// <summary>columnLines(): each entry (empty ones left out) word-wrapped to the width; a word wider than it stays whole.</summary>
    public static List<string> ColumnLines(IEnumerable<string?> items, double width, double size = 10)
    {
        ArgumentNullException.ThrowIfNull(items);
        var lines = new List<string>();
        foreach (var item in items)
        {
            if (string.IsNullOrEmpty(item)) continue;
            var cur = "";
            foreach (var w in Spaces().Split(Safe(item)))
            {
                if (w.Length == 0) continue;
                var next = cur.Length > 0 ? $"{cur} {w}" : w;
                if (cur.Length > 0 && WidthOf(next, size) > width)
                {
                    lines.Add(cur);
                    cur = w;
                }
                else
                {
                    cur = next;
                }
            }
            if (cur.Length > 0) lines.Add(cur);
        }
        return lines;
    }

    /// <summary>Where the next line goes.</summary>
    public double Y { get; private set; } = 790;

    public List<List<PaperOp>> Pages { get; } = [[]];

    private List<PaperOp> Ops => Pages[^1];

    private int parts, line;

    /// <summary>Something that's read out by itself, whatever's beside it and however many lines it's on: give it to each <see cref="Text"/> of it. What isn't
    /// given one is read out with whatever else is on its line.</summary>
    public int Part() => ++parts;

    public void Text(string? t, double x, double size = 10, bool bold = false, Colour? colour = null, double? right = null, int? part = null, int heading = 0)
    {
        var s = Safe(t);
        Ops.Add(new TextOp(s, right is { } r ? r - WidthOf(s, size, bold) : x, Y, size, bold, colour ?? Ink, part ?? (line == 0 ? line = Part() : line), heading));
    }

    public void Line(double gap = 14)
    {
        Y -= gap;
        line = 0;
    }

    public void Rule()
    {
        Ops.Add(new LineOp(50, Y + 6, 545, Y + 6, 0.6, RuleColour));
        Line(10);
    }

    /// <summary>wrap(): text word-wrapped to the width, a line at a time.</summary>
    public void Wrap(string? t, double x, double width, double size = 9, Colour? colour = null)
    {
        var c = colour ?? Muted;
        var cur = "";
        var part = Part();
        // split as JavaScript splits on /\s+/: empty words at either end are kept
        foreach (var w in Spaces().Split(Safe(t)))
        {
            var next = cur.Length > 0 ? $"{cur} {w}" : w;
            if (WidthOf(next, size) > width)
            {
                Text(cur, x, size, colour: c, part: part);
                Line(size + 3);
                cur = w;
            }
            else
            {
                cur = next;
            }
        }
        if (cur.Length > 0)
        {
            Text(cur, x, size, colour: c, part: part);
            Line(size + 3);
        }
    }

    /// <summary>room(): a new page when the next lines (this many points) won't fit above the foot of this one. True when it started one.</summary>
    public bool Room(double height)
    {
        if (Y - height >= 60) return false;
        Pages.Add([]);
        Y = 790;
        line = 0;
        return true;
    }

    /// <summary>A label on the left and its amount on the right.</summary>
    public void Row(string label, string value, bool bold = false)
    {
        Text(label, 50, 10, bold);
        Text(value, 0, 10, bold, right: 545);
        Line(16);
    }

    /// <summary>letterhead(): who we are, at the top of every page.</summary>
    public void Letterhead(PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(b);
        Text("Tyrebiter", 50, 22, bold: true);
        Text(".", 50 + WidthOf("Tyrebiter", 22, true), 22, bold: true, colour: Blue, part: 0);
        Text($"{b.LegalName}  ·  ABN {b.Abn}", 0, 9, colour: Muted, right: 545);
        Line(12);
        Text(b.Address, 0, 9, colour: Muted, right: 545);
        Line(12);
        Text($"{b.Phone}  ·  {b.SupportEmail}", 0, 9, colour: Muted, right: 545);
        Line(34);
    }
}
