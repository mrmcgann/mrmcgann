using System.Collections;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Every pattern the API reads words with, given ten thousand characters of whatever it likes least. Each has to be read once through: one that
/// can read the same characters two ways takes the square of what it's given, or far worse, and then a single request with a page of dots in it
/// holds up a server for minutes. One that can't be helped is on the list below, with the most it's ever given and what makes sure of that.
/// </summary>
public sealed class PatternTests
{
    /// <summary>The most each of these is ever given, and why it's never more.</summary>
    private static readonly Dictionary<string, (int Most, string Why)> Short = new(StringComparer.Ordinal)
    {
        ["ErrorTrack.LongToken"] = (3_000, "Scrub() cuts what it's given to three times what it keeps, before anything reads it"),
    };

    private const BindingFlags Ours = BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.DeclaredOnly;

    private static IEnumerable<(string Where, Regex Rx)> All()
    {
        var api = typeof(Services.Limits).Assembly;
        foreach (var t in api.GetTypes().Where((t) => !t.ContainsGenericParameters && t.Namespace != "System.Text.RegularExpressions.Generated"))
        {
            foreach (var m in t.GetMethods(Ours).Where((m) => m.ReturnType == typeof(Regex) && m.GetParameters().Length == 0))
                yield return ($"{t.Name}.{m.Name}()", (Regex)m.Invoke(null, null)!);
            foreach (var f in t.GetFields(Ours).Where((f) => !f.IsLiteral && !f.Name.StartsWith('<')))
            {
                if (!Holds(f.FieldType, api)) continue;
                foreach (var r in In(f.GetValue(null), api, 0)) yield return ($"{t.Name}.{f.Name}", r);
            }
        }
    }

    private static bool Holds(Type t, Assembly api) => t.ToString().Contains("RegularExpressions.Regex", StringComparison.Ordinal) || (t.Assembly == api && !t.IsEnum && !t.IsInterface);

    private static IEnumerable<Regex> In(object? v, Assembly api, int deep)
    {
        if (v is null or string || deep > 5) yield break;
        if (v is Regex r) { yield return r; yield break; }
        if (v is ITuple tuple) { for (var i = 0; i < tuple.Length; i++) foreach (var y in In(tuple[i], api, deep + 1)) yield return y; yield break; }
        if (v is IDictionary both) { foreach (var x in both.Values) foreach (var y in In(x, api, deep + 1)) yield return y; yield break; }
        if (v is IEnumerable many) { foreach (var x in many) foreach (var y in In(x, api, deep + 1)) yield return y; yield break; }
        if (v.GetType().Assembly != api) yield break;
        foreach (var f in v.GetType().GetFields(BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public).Where((f) => Holds(f.FieldType, api)))
            foreach (var y in In(f.GetValue(v), api, deep + 1)) yield return y;
    }

    /// <summary>How long it takes to find everything in it, in milliseconds (half a second's enough to know).</summary>
    private static double Time(Regex rx, string s)
    {
        var from = Stopwatch.GetTimestamp();
        try { _ = rx.Count(s); } catch (RegexMatchTimeoutException) { }
        return Stopwatch.GetElapsedTime(from).TotalMilliseconds;
    }

    private static string Long(string before, string again, string after, int n)
    {
        var b = new StringBuilder(before, n + 100);
        while (b.Length < n) b.Append(again);
        return b.Append(after).ToString();
    }

    /// <summary>What it takes longest over, if that's the square of what it's given or worse; null if it reads everything once through.</summary>
    private static string? Slow(Regex own, int n)
    {
        var rx = new Regex(own.ToString(), own.Options | RegexOptions.Compiled, TimeSpan.FromMilliseconds(500));
        for (var i = 0; i < 3; i++) _ = Time(rx, $"a b 1.2 <x> {i} @");
        var words = Regex.Matches(own.ToString(), "[A-Za-z0-9]{2,}").Select((m) => m.Value).Distinct().Take(8).ToArray();
        string[] again =
        [
            " ", "a", "A", "0", ".", ",", "-", "_", "<", ">", "@", "/", ":", ";", "\"", "'", "(", ")", "[", "]", "{", "}", "=", "&", "?", "#", "$", "+", "*", "\\", "\n", "\t",
            "a ", "a.", "a-", "a@", "1,", "1 ", "1.", "<a", "<a ", "\n ", "a=", "*a ", "**a", "[a](b", "a:", "\"a", "a\"", .. words, .. words.Select((w) => w + " "), .. words.Select((w) => $"<{w}>"),
        ];
        string[] before = ["", "a", "a@", "<", "\"", "(", "1", " ", .. words.Take(3)];
        string[] after = ["", "!", "\n!"];
        foreach (var p in again)
            foreach (var x in before)
                foreach (var y in after)
                {
                    var once = Time(rx, Long(x, p, y, n));
                    if (once < 0.5) continue;
                    once = Math.Min(once, Time(rx, Long(x, p, y, n)));
                    if (once < 0.5) continue;
                    // eight times as much: eight times as long is fine, sixty-four times isn't (the best of three, for a machine that's busy)
                    var more = Enumerable.Range(0, 3).Min((_) => Time(rx, Long(x, p, y, n * 8)));
                    if (once > 250 || (more > 20 && more > once * 24)) return $"{x}{p}{p}{p}…{y}".Replace("\n", "\\n") + string.Create(CultureInfo.InvariantCulture, $" ({n}: {once:0.0} ms, {n * 8}: {more:0} ms)");
                }
        return null;
    }

    [Fact]
    public void EveryPatternReadsWhateverItsGivenOnceThrough()
    {
        var wrong = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var known = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (where, rx) in All())
        {
            if (rx.MatchTimeout == Regex.InfiniteMatchTimeout || rx.MatchTimeout > TimeSpan.FromSeconds(1)) wrong.Add($"{where} has no limit");
            if (!seen.Add($"{rx.Options} {rx}")) continue;
            if (Short.TryGetValue(where, out var most))
            {
                known.Add(where);
                // as much as it's ever given is nothing, whatever it is
                var (again, n) = (new[] { " ", "a", "a-", "[", "*a ", "<", "." }, most.Most);
                var worst = again.Max((p) => Enumerable.Range(0, 3).Min((_) => Time(rx, Long("", p, "", n))));
                if (worst > 60) wrong.Add($"{where}: {worst:0} ms for the most it's given ({most.Why})");
                continue;
            }
            if (Slow(rx, 10_000) is { } what) wrong.Add($"{where} given {what}: {rx.ToString()[..Math.Min(160, rx.ToString().Length)]}");
        }
        Assert.True(seen.Count > 300, $"only {seen.Count} patterns were found");
        Assert.True(wrong.Count == 0, $"These can be made to take for ever:\n{string.Join("\n", wrong)}");
        Assert.Equal(Short.Keys.Order(StringComparer.Ordinal), known.Order(StringComparer.Ordinal));
    }
}
