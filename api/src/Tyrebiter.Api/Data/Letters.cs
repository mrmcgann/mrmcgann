using System.Buffers;
using System.Globalization;
using System.Text;
using Npgsql;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Data;

/// <summary>
/// Takes out of what's sent to the database the letters it can't keep: nothing at all (NUL), and half a letter (one of a pair of
/// surrogates on its own). Nobody can type either; somebody trying to break the site sends them, and each was a fault of ours, in Site health
/// and against whichever version was going up (build 29). Everything goes to the database through <see cref="Db"/>, so once here is enough.
/// </summary>
internal static class Letters
{
    private static readonly SearchValues<char> Suspect = SearchValues.Create([.. Enumerable.Range(0xD800, 0x800).Select((c) => (char)c), '\0']);

    /// <param name="given">What's sent.</param>
    /// <param name="sql">The statement it's for.</param>
    /// <param name="place">Which of its blanks it goes in ($1 is 1).</param>
    public static object? Clean(object? given, string sql, int place) => given switch
    {
        // (JSON sent as text, and read as JSON once it's there)
        string json when Escaped(json) && sql.Contains(string.Create(CultureInfo.InvariantCulture, $"${place}::json"), StringComparison.Ordinal) => CleanJson(Clean(json)),
        string s => Clean(s),
        string[] all when Array.Exists(all, (s) => s is not null && Needs(s)) => Array.ConvertAll(all, (s) => s is null ? null! : Clean(s)),
        NpgsqlParameter { Value: string json } p when Escaped(json) || Needs(json) => With(p, CleanJson(Clean(json))),
        _ => given,
    };

    private static NpgsqlParameter With(NpgsqlParameter p, string value)
    {
        p.Value = value;
        return p;
    }

    private static bool Needs(string s) => s.AsSpan().IndexOfAny(Suspect) >= 0;

    private static string Clean(string s) => Needs(s) ? Js.WellFormed(s.Contains('\0') ? s.Replace("\0", "", StringComparison.Ordinal) : s) : s;

    private static bool Escaped(string json) => json.Contains("\\u0000", StringComparison.Ordinal) || json.Contains("\\ud", StringComparison.OrdinalIgnoreCase);

    /// <summary>The same for letters written as escapes in JSON ("\u0000", "\ud800"), leaving a whole pair, and a backslash that's only a backslash, as they are.</summary>
    internal static string CleanJson(string json)
    {
        if (!Escaped(json)) return json;
        var said = new StringBuilder(json.Length);
        for (var i = 0; i < json.Length; i++)
        {
            if (json[i] != '\\' || i + 1 >= json.Length)
            {
                said.Append(json[i]);
                continue;
            }
            if (Code(json, i) is not { } code)
            {
                said.Append(json[i]).Append(json[++i]);
                continue;
            }
            var pair = char.IsHighSurrogate((char)code) && Code(json, i + 6) is { } low && char.IsLowSurrogate((char)low);
            if (pair) said.Append(json, i, 12);
            else if (char.IsSurrogate((char)code)) said.Append("\\ufffd");
            else if (code != 0) said.Append(json, i, 6);
            i += pair ? 11 : 5;
        }
        return said.ToString();
    }

    /// <summary>The letter an escape at this place stands for ("\u0041"), or null when it's another kind of escape.</summary>
    private static int? Code(string json, int at) =>
        at + 5 < json.Length && json[at] == '\\' && json[at + 1] == 'u' && int.TryParse(json.AsSpan(at + 2, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var code) ? code : null;
}
