using System.Text;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A JavaScript regular expression (no u, s or m flag), run in .NET with JavaScript's meaning: \w, \d and \b are ASCII,
/// \s is JavaScript's white space, . stops at JavaScript's line terminators, $ is the very end, and i folds ASCII
/// letters only (JavaScript's i never matches the Kelvin sign for k or the long s for s, as .NET's would). The source
/// is copied from the website as written, so the two can be compared line by line.
/// </summary>
public static class JsRegex
{
    private const string Word = "A-Za-z0-9_";
    private const string Space = "\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff";
    private const string Boundary = "(?:(?<=[" + Word + "])(?![" + Word + "])|(?<![" + Word + "])(?=[" + Word + "]))";
    private const string NotBoundary = "(?:(?<=[" + Word + "])(?=[" + Word + "])|(?<![" + Word + "])(?![" + Word + "]))";

    public static Regex Create(string source, bool ignoreCase = false) =>
        new(Translate(source, ignoreCase), RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromSeconds(1));

    /// <summary>The .NET pattern for a JavaScript one.</summary>
    public static string Translate(string source, bool ignoreCase)
    {
        var sb = new StringBuilder();
        var inClass = false;
        for (var i = 0; i < source.Length; i++)
        {
            var c = source[i];
            if (c == '\\' && i + 1 < source.Length)
            {
                var e = source[++i];
                var inner = e switch { 'w' => Word, 'd' => "0-9", 's' => Space, _ => null };
                var negated = e switch { 'W' => Word, 'D' => "0-9", 'S' => Space, _ => null };
                if (inner is not null) sb.Append(inClass ? inner : $"[{inner}]");
                else if (negated is not null && !inClass) sb.Append($"[^{negated}]");
                else if (negated is not null) throw new NotSupportedException($"\\{e} inside a character class: {source}");
                else if (e == 'b' && !inClass) sb.Append(Boundary);
                else if (e == 'B' && !inClass) sb.Append(NotBoundary);
                else sb.Append('\\').Append(e);
                continue;
            }
            if (inClass)
            {
                if (c == ']') inClass = false;
                sb.Append(c);
                // a letter or letter range inside a class folds too: [a-f] is [a-fA-F]
                if (ignoreCase && char.IsAsciiLetter(c))
                {
                    if (i + 2 < source.Length && source[i + 1] == '-' && char.IsAsciiLetter(source[i + 2]))
                    {
                        sb.Append('-').Append(source[i + 2]).Append(Other(c)).Append('-').Append(Other(source[i + 2]));
                        i += 2;
                    }
                    else sb.Append(Other(c));
                }
                continue;
            }
            switch (c)
            {
                case '[':
                    inClass = true;
                    sb.Append(c);
                    if (i + 1 < source.Length && source[i + 1] == '^') sb.Append(source[++i]);
                    break;
                case '.':
                    sb.Append("[^\\n\\r\\u2028\\u2029]");
                    break;
                case '$':
                    sb.Append("\\z");
                    break;
                default:
                    if (ignoreCase && char.IsAsciiLetter(c) && !QuantifierOrGroup(source, i)) sb.Append('[').Append(c).Append(Other(c)).Append(']');
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static char Other(char c) => char.IsAsciiLetterUpper(c) ? char.ToLowerInvariant(c) : char.ToUpperInvariant(c);

    /// <summary>A letter that's part of the syntax, not text: the "?:", "?=", "?!" and "?&lt;" of a group never hold one, so only lookbehind names would.</summary>
    private static bool QuantifierOrGroup(string source, int i) => i >= 2 && source[i - 1] == '<' && source[i - 2] == '?';
}
