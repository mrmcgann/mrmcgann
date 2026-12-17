using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>JavaScript's ways with numbers written as text, and with text that's cut or decoded.</summary>
public static partial class Js
{
    /// <summary>
    /// x.toFixed(digits), exactly as JavaScript works it out: the double's exact value times 10^digits, to the nearest whole
    /// number (a tie goes up: JavaScript "picks the larger n"), then the point put back. .NET's "F" format rounds a tie to
    /// even (0.125 to two places is 0.12 there, 0.13 here). -0 is "0"; from 1e21 up, the number as String() writes it.
    /// </summary>
    public static string ToFixed(double v, int digits)
    {
        if (!double.IsFinite(v) || Math.Abs(v) >= 1e21) return NumberToString(v);
        var negative = v < 0;
        var x = Math.Abs(v);
        // x = mantissa × 2^exponent, exactly
        var bits = BitConverter.DoubleToInt64Bits(x);
        var exponent = (int)((bits >> 52) & 0x7FF);
        var mantissa = bits & 0xFFFFFFFFFFFFFL;
        if (exponent == 0) exponent++; else mantissa |= 1L << 52;
        exponent -= 1075;
        var scaled = new BigInteger(mantissa) * BigInteger.Pow(10, digits);
        BigInteger n;
        if (exponent >= 0) n = scaled << exponent;
        else
        {
            var denominator = BigInteger.One << -exponent;
            n = BigInteger.DivRem(scaled, denominator, out var remainder);
            if (remainder * 2 >= denominator) n += 1;
        }
        var text = n.ToString(CultureInfo.InvariantCulture);
        if (digits > 0)
        {
            text = text.PadLeft(digits + 1, '0');
            text = text[..^digits] + "." + text[^digits..];
        }
        return negative ? "-" + text : text;
    }

    /// <summary>x.toLocaleString("en-AU") for a whole number or anything else: grouped in thousands, up to 3 places, -0 as "-0".</summary>
    public static string Locale(double v)
    {
        if (double.IsNaN(v)) return "NaN";
        if (double.IsInfinity(v)) return v > 0 ? "∞" : "-∞";
        if (v == 0) return double.IsNegative(v) ? "-0" : "0";
        return v == Math.Floor(v) ? v.ToString("#,0", CultureInfo.InvariantCulture) : v.ToString("#,0.###", CultureInfo.InvariantCulture);
    }

    /// <summary>Math.round(v).toLocaleString("en-AU"): the rounded number, grouped (Math.round() keeps a negative zero).</summary>
    public static string LocaleRound(double v)
    {
        var r = Round(v);
        if (r == 0 && (v < 0 || double.IsNegative(v))) r = -0.0;
        return Locale(r);
    }

    /// <summary>Whether a character is in JavaScript's \s (its white space and line terminators).</summary>
    public static bool IsSpace(char c) => Array.IndexOf(Space, c) >= 0;

    /// <summary>s.slice(0, n): the first n UTF-16 code units (an emoji is two).</summary>
    public static string Slice(string s, int n) => s.Length <= n ? s : s[..Math.Max(0, n)];

    /// <summary>
    /// Object.entries(o): an object's keys in JavaScript's order, those that are array indexes (0 to 2^32 - 2, written
    /// plainly) first in numeric order, then the rest in the order they came.
    /// </summary>
    public static List<KeyValuePair<string, JsonNode?>> Entries(JsonObject o)
    {
        ArgumentNullException.ThrowIfNull(o);
        var index = new List<(uint N, KeyValuePair<string, JsonNode?> E)>();
        var rest = new List<KeyValuePair<string, JsonNode?>>();
        foreach (var e in o)
        {
            if (IsArrayIndex(e.Key, out var n)) index.Add((n, e));
            else rest.Add(e);
        }
        return [.. index.OrderBy((x) => x.N).Select((x) => x.E), .. rest];
    }

    private static bool IsArrayIndex(string k, out uint n)
    {
        n = 0;
        if (k.Length is 0 or > 10 || (k.Length > 1 && k[0] == '0')) return false;
        foreach (var c in k) if (c is < '0' or > '9') return false;
        var v = ulong.Parse(k, NumberStyles.None, CultureInfo.InvariantCulture);
        if (v > 4294967294) return false;
        n = (uint)v;
        return true;
    }

    /// <summary>The first n UTF-16 code units, never half a character (text with half of one can't be saved).</summary>
    public static string Cut(string s, int n)
    {
        var t = Slice(s, n);
        return t.Length > 0 && char.IsHighSurrogate(t[^1]) ? t[..^1] : t;
    }

    /// <summary>s.toWellFormed(): a lone surrogate (half a character) becomes U+FFFD, as JavaScript sends it on as UTF-8.</summary>
    public static string WellFormed(string s)
    {
        StringBuilder? sb = null;
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { sb?.Append(c).Append(s[i + 1]); i++; continue; }
            if (char.IsSurrogate(c))
            {
                sb ??= new StringBuilder(s, 0, i, s.Length);
                sb.Append('\uFFFD');
                continue;
            }
            sb?.Append(c);
        }
        return sb?.ToString() ?? s;
    }

    /// <summary>
    /// decodeURIComponent(s): every %XX decoded as UTF-8. A % without two hex digits after it, or bytes that aren't UTF-8,
    /// throw (JavaScript's URIError).
    /// </summary>
    public static string DecodeUriComponent(string s)
    {
        if (!s.Contains('%', StringComparison.Ordinal)) return s;
        var sb = new StringBuilder(s.Length);
        var bytes = new List<byte>();
        var strict = new UTF8Encoding(false, true);
        for (var i = 0; i < s.Length;)
        {
            if (s[i] != '%') { sb.Append(s[i++]); continue; }
            bytes.Clear();
            while (i < s.Length && s[i] == '%')
            {
                if (i + 2 >= s.Length || !char.IsAsciiHexDigit(s[i + 1]) || !char.IsAsciiHexDigit(s[i + 2])) throw new FormatException("URI malformed");
                bytes.Add(byte.Parse(s.AsSpan(i + 1, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                i += 3;
                // one character's bytes at a time: a lead byte says how many follow
                if (bytes[0] < 0x80 || bytes.Count == Expected(bytes[0])) break;
            }
            if (bytes[0] >= 0x80 && bytes.Count != Expected(bytes[0])) throw new FormatException("URI malformed");
            try
            {
                sb.Append(strict.GetString(bytes.ToArray()));
            }
            catch (DecoderFallbackException e)
            {
                throw new FormatException("URI malformed", e);
            }
        }
        return sb.ToString();

        static int Expected(byte lead) => lead switch { < 0xC0 => 0, < 0xE0 => 2, < 0xF0 => 3, < 0xF8 => 4, _ => 0 };
    }
}
