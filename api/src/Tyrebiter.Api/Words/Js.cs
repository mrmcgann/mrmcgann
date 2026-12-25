using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>JavaScript's conversions, for values from a JSON body.</summary>
public static partial class Js
{
    // String.prototype.trim(): JavaScript's white space and line terminators (not .NET's, which differ at the edges)
    private static readonly char[] Space = ['\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004',
        '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];

    public static string Trim(string s) => s.Trim(Space);

    /// <summary>s.replace(/\s*$/, ""): JavaScript's spaces gone from the end.</summary>
    public static string TrimEnd(string s) => s.TrimEnd(Space);

    /// <summary>s.trimStart(): JavaScript's spaces gone from the start.</summary>
    public static string TrimStart(string s) => s.TrimStart(Space);

    /// <summary>A JSON number's value, whatever holds it (a parsed element, or a long or double the API made).</summary>
    public static double Double(JsonValue v) => double.Parse(v.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture);

    public static bool Truthy(JsonNode? n) => n switch
    {
        null => false,
        JsonValue v => v.GetValueKind() switch
        {
            JsonValueKind.String => v.GetValue<string>().Length > 0,
            JsonValueKind.Number => Double(v) is var d && d != 0 && !double.IsNaN(d),
            JsonValueKind.True => true,
            _ => false,
        },
        _ => true,
    };

    /// <summary>Number(x), for a value that's present (null is 0).</summary>
    public static double Number(JsonNode? n) => n switch
    {
        null => 0,
        JsonValue v => v.GetValueKind() switch
        {
            JsonValueKind.Number => Double(v),
            JsonValueKind.String => StringToNumber(v.GetValue<string>()),
            JsonValueKind.True => 1,
            JsonValueKind.False => 0,
            _ => double.NaN,
        },
        JsonArray a => a.Count switch { 0 => 0, 1 => a[0] is JsonArray or JsonObject ? Number(a[0]) : a[0] is null ? 0 : StringToNumber(String(a[0])), _ => double.NaN },
        _ => double.NaN,
    };

    /// <summary>Number("…"): blank is 0; decimal, Infinity, 0x/0o/0b; anything else NaN.</summary>
    public static double StringToNumber(string s)
    {
        var t = Trim(s);
        if (t.Length == 0) return 0;
        switch (t)
        {
            case "Infinity" or "+Infinity": return double.PositiveInfinity;
            case "-Infinity": return double.NegativeInfinity;
        }
        if (t.Length > 2 && t[0] == '0' && (t[1] | 0x20) is 'x' or 'o' or 'b')
        {
            var radix = (t[1] | 0x20) switch { 'x' => 16, 'o' => 8, _ => 2 };
            double v = 0;
            foreach (var c in t[2..])
            {
                var d = char.IsAsciiDigit(c) ? c - '0' : char.IsAsciiLetter(c) ? (c | 0x20) - 'a' + 10 : 99;
                if (d >= radix) return double.NaN;
                v = v * radix + d;
            }
            return v;
        }
        foreach (var c in t) if (!(char.IsAsciiDigit(c) || c is '.' or 'e' or 'E' or '+' or '-')) return double.NaN;
        return double.TryParse(t, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint | NumberStyles.AllowExponent, CultureInfo.InvariantCulture, out var r)
            && System.Text.RegularExpressions.Regex.IsMatch(t, @"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$") ? r : double.NaN;
    }

    /// <summary>String(x), for a value that's present.</summary>
    public static string String(JsonNode? n) => n switch
    {
        null => "null",
        JsonValue v => v.GetValueKind() switch
        {
            JsonValueKind.String => v.GetValue<string>(),
            JsonValueKind.Number => NumberToString(Double(v)),
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            _ => "",
        },
        JsonArray a => string.Join(',', a.Select((x) => x is null ? "" : String(x))),
        _ => "[object Object]",
    };

    /// <summary>A number as JavaScript writes it (1, 1.5, 1e+21, -0 as 0).</summary>
    public static string NumberToString(double d)
    {
        if (double.IsNaN(d)) return "NaN";
        if (double.IsInfinity(d)) return d > 0 ? "Infinity" : "-Infinity";
        if (d == 0) return "0";
        var r = d.ToString("R", CultureInfo.InvariantCulture);
        var e = r.IndexOf('E');
        if (e < 0) return r;
        // .NET writes 1E+21 and 1E-07; JavaScript 1e+21 and 1e-7, and plain digits between 1e-7 and 1e21
        var exp = int.Parse(r[(e + 1)..], CultureInfo.InvariantCulture);
        var mant = r[..e];
        if (exp is >= -6 and < 21) return decimal.TryParse(r, NumberStyles.Float, CultureInfo.InvariantCulture, out var m) ? m.ToString(CultureInfo.InvariantCulture) : r;
        return $"{mant}e{(exp > 0 ? "+" : "-")}{Math.Abs(exp)}";
    }

    /// <summary>A whole-number id from Number(x): the id, or null (NaN, fractions and out-of-range numbers).</summary>
    public static long? Id(double d) => double.IsFinite(d) && d == Math.Floor(d) && Math.Abs(d) <= 9007199254740991 ? (long)d : null;

    /// <summary>
    /// encodeURIComponent(s): everything but letters, digits and - _ . ! ~ * ' ( ) percent-encoded as UTF-8 (upper-case
    /// hex). A lone surrogate throws, as JavaScript's URIError.
    /// </summary>
    public static string EncodeUriComponent(string s)
    {
        var o = new System.Text.StringBuilder(s.Length);
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' or '!' or '~' or '*' or '\'' or '(' or ')') { o.Append(c); continue; }
            string text;
            if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) text = s.Substring(i++, 2);
            else if (char.IsSurrogate(c)) throw new ArgumentException("URI malformed", nameof(s));
            else text = c.ToString();
            foreach (var b in System.Text.Encoding.UTF8.GetBytes(text)) o.Append('%').Append(b.ToString("X2", CultureInfo.InvariantCulture));
        }
        return o.ToString();
    }

    /// <summary>Math.round(x): halves go up (towards +∞), as JavaScript rounds.</summary>
    public static double Round(double d) => double.IsFinite(d) ? Math.Floor(d + 0.5) : d;

    /// <summary>
    /// toLowerCase(), as JavaScript lowers: the dotted capital I is "i" and a combining dot, and a capital sigma ending a
    /// word is the final sigma (anything else as .NET's invariant lowering, which agrees).
    /// </summary>
    public static string Lower(string s)
    {
        if (!s.Contains('\u0130', StringComparison.Ordinal) && !s.Contains('\u03a3', StringComparison.Ordinal)) return s.ToLowerInvariant();
        var sb = new System.Text.StringBuilder(s.Length + 4);
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (c == '\u0130') sb.Append("i\u0307");
            else if (c == '\u03a3')
                sb.Append(i > 0 && char.IsLetter(s[i - 1]) && !(i + 1 < s.Length && char.IsLetter(s[i + 1])) ? '\u03c2' : '\u03c3');
            else sb.Append(char.ToLowerInvariant(c));
        }
        return sb.ToString();
    }

    /// <summary>
    /// new Date(s).getTime(): the ECMAScript date forms exactly as V8 reads them (a date alone is UTC, a time with no zone
    /// is the server's own, which is UTC; months 1 to 12, days up to 31, an overflowing day running into the next month);
    /// anything else as .NET reads it leniently (JavaScript's own fallback is the engine's). NaN when it isn't a date.
    /// </summary>
    public static double DateMs(string s)
    {
        var m = IsoDate().Match(s);
        if (!m.Success)
            return DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AllowWhiteSpaces, out var parsed)
                ? parsed.ToUnixTimeMilliseconds() : double.NaN;
        var g = m.Groups;
        if (g["y"].Value == "-000000") return double.NaN;
        long y = long.Parse(g["y"].Value, CultureInfo.InvariantCulture);
        int Num(string name, int none) => g[name].Success ? int.Parse(g[name].Value, CultureInfo.InvariantCulture) : none;
        int mo = Num("mo", 1), d = Num("d", 1), h = Num("h", 0), mi = Num("mi", 0), sec = Num("s", 0);
        var ms = g["f"].Success ? int.Parse((g["f"].Value + "00")[..3], CultureInfo.InvariantCulture) : 0;
        if (mo is < 1 or > 12 || d is < 1 or > 31 || h > 24 || mi > 59 || sec > 59 || (h == 24 && (mi > 0 || sec > 0 || ms > 0))) return double.NaN;
        var offset = 0;
        if (g["z"].Success && g["z"].Value != "Z")
        {
            var z = g["z"].Value;
            offset = (z[0] == '-' ? -1 : 1) * ((int.Parse(z[1..3], CultureInfo.InvariantCulture) * 60) + int.Parse(z[4..6], CultureInfo.InvariantCulture));
        }
        // days from 1 January 1970 (proleptic Gregorian, the day running on into the next month as JavaScript's does)
        var yy = y - (mo <= 2 ? 1 : 0);
        var era = (yy >= 0 ? yy : yy - 399) / 400;
        var yoe = yy - (era * 400);
        var doy = ((153 * (mo + (mo > 2 ? -3 : 9))) + 2) / 5;
        var days = (era * 146097) + (yoe * 365) + (yoe / 4) - (yoe / 100) + doy - 719468 + (d - 1);
        var t = (days * 86_400_000.0) + (h * 3_600_000.0) + (mi * 60_000.0) + (sec * 1000.0) + ms - (offset * 60_000.0);
        return Math.Abs(t) > 8.64e15 ? double.NaN : t;
    }

    [GeneratedRegex(@"^(?<y>[+-][0-9]{6}|[0-9]{4})(?:-(?<mo>[0-9]{2})(?:-(?<d>[0-9]{2}))?)?(?:T(?<h>[0-9]{2}):(?<mi>[0-9]{2})(?::(?<s>[0-9]{2})(?:\.(?<f>[0-9]+))?)?(?<z>Z|[+-][0-9]{2}:[0-9]{2})?)?\z")]
    private static partial Regex IsoDate();
}
