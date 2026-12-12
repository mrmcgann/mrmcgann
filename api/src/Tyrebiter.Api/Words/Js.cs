using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>JavaScript's conversions, for values from a JSON body.</summary>
public static class Js
{
    // String.prototype.trim(): JavaScript's white space and line terminators (not .NET's, which differ at the edges)
    private static readonly char[] Space = ['\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004',
        '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];

    public static string Trim(string s) => s.Trim(Space);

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

    /// <summary>Math.round(x): halves go up (towards +∞), as JavaScript rounds.</summary>
    public static double Round(double d) => double.IsFinite(d) ? Math.Floor(d + 0.5) : d;
}
