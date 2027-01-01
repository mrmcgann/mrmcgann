using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Early;

/// <summary>
/// Whether the pages people are given are the ones we built. Shops are mostly robbed through their own website: a few lines somebody added
/// to a page send what's typed on it somewhere else, and the shop hears of it weeks later, from a bank. Ours could only be changed by
/// whoever had got into the edge, the bucket the files are kept in or a server; so each version says what it's made of as it starts
/// (web/src/built.ts; site_built, migration 184), and every few minutes our own robot asks for a page as anybody would, and holds it, the
/// rules that came with it and its files to that (Rounds.cs, "ours").
/// </summary>
public static partial class OurPages
{
    /// <summary>What a version's made of: its files ("/main-ABCD1234.js" and its SHA-256, base64), the scripts written into every page (by theirs), and its rules for a page with no script in it.</summary>
    public sealed record Built(string Release, IReadOnlyDictionary<string, string> Files, IReadOnlySet<string> Scripts, string Policy);

    private const int MostFiles = 5_000;

    /// <summary>What one of the website's servers said it's made of, or null when it isn't that.</summary>
    public static Built? Read(JsonNode? given)
    {
        if (given is not JsonObject o || o["release"]?.ToString() is not { } release || !Release().IsMatch(release)) return null;
        if (o["files"] is not JsonObject { Count: > 0 and <= MostFiles } files || o["scripts"] is not JsonArray { Count: > 0 and <= 20 } scripts) return null;
        if (o["policy"]?.ToString() is not { Length: > 40 and < 4_000 } policy) return null;
        var all = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (path, hash) in files)
        {
            if (!SiteFile().IsMatch(path) || hash?.ToString() is not { } h || !Hash().IsMatch(h)) return null;
            all[path] = h;
        }
        var own = scripts.Select((x) => x?.ToString() ?? "").ToHashSet(StringComparer.Ordinal);
        return own.All((h) => Hash().IsMatch(h)) ? new Built(release, all, own, policy) : null;
    }

    /// <summary>Kept with the version the first time it's said. False when the same version said something else before: then one of them isn't ours.</summary>
    public static async Task<bool> SaveAsync(Db db, Built b, CancellationToken ct = default) =>
        await db.ScalarAsync(Caller.Service, "select site_built_save($1, $2, $3, $4)", [b.Release, Db.Json(JsonSerializer.Serialize(b.Files)), Db.Json(JsonSerializer.Serialize(b.Scripts)), b.Policy], ct) != "other";

    public static async Task<Built?> OfAsync(Db db, string release, CancellationToken ct = default) =>
        Release().IsMatch(release) && await db.ScalarAsync(Caller.Service, "select site_built_of($1)::text", [release], ct) is { } json ? Read(JsonNode.Parse(json)) : null;

    public static string Fingerprint(ReadOnlySpan<byte> body) => Convert.ToBase64String(SHA256.HashData(body));

    /// <summary>Which version drew a page, as it says itself.</summary>
    public static string? ReleaseOf(string html) => Drawn().Match(html) is { Success: true } m ? m.Groups[1].Value : null;

    /// <summary>The files a page asks for.</summary>
    public static IReadOnlyList<string> Files(string html) => [.. Tags(html).Select((t) => t.Name switch
    {
        "script" => Path(t["src"]),
        "link" when Loads(t["rel"]) => Path(t["href"]),
        _ => null,
    }).OfType<string>().Where((p) => SiteFile().IsMatch(p)).Distinct(StringComparer.Ordinal)];

    /// <summary>
    /// What's in a page, or in the rules that came with it, that we didn't put there: for our team to read, and none when it's all ours.
    /// </summary>
    public static IReadOnlyList<string> Strange(string html, string? policy, Built built)
    {
        var odd = new List<string>();
        var ours = new HashSet<string>(StringComparer.Ordinal);
        foreach (var t in Tags(html))
        {
            // (an event's own script, written on a tag: no browser would run it here, and nothing we write starts that way, whatever it's for:
            // tests/unit/security.test.mjs. One that did would wake whoever's on call every five minutes)
            if (t.Attributes.Keys.FirstOrDefault((k) => k.StartsWith("on", StringComparison.Ordinal)) is { } on) odd.Add($"a {t.Name} with a script of its own ({on})");
            switch (t.Name)
            {
                case "script" when t["src"] is { } src:
                    if (Path(src) is not { } path || !built.Files.ContainsKey(path)) odd.Add($"a script from somewhere else ({Short(src)})");
                    break;
                case "script":
                    if (t["type"] is "application/json" or "application/ld+json") break;
                    var hash = Fingerprint(Encoding.UTF8.GetBytes(t.Text));
                    if (built.Scripts.Contains(hash) || KeepsPresses().IsMatch(t.Text.Trim())) ours.Add(hash);
                    else odd.Add($"a script we didn't write (\"{Short(t.Text.Trim())}\")");
                    break;
                case "link" when Loads(t["rel"]):
                    if (Path(t["href"]) is not { } file || !built.Files.ContainsKey(file)) odd.Add($"a file from somewhere else ({Short(t["href"])})");
                    break;
                case "iframe" or "frame" or "object" or "embed" or "applet" or "portal" or "fencedframe":
                    odd.Add($"another page inside it ({Short(t["src"] ?? t["data"])})");
                    break;
                case "base" when t["href"] != "/":
                    odd.Add($"somewhere else as its address ({Short(t["href"])})");
                    break;
                case "meta" when string.Equals(t["http-equiv"], "refresh", StringComparison.OrdinalIgnoreCase):
                    odd.Add("a line that sends people somewhere else");
                    break;
                case "form" when t["action"] is { Length: > 0 } to && (to[0] != '/' || to.StartsWith("//", StringComparison.Ordinal)):
                    odd.Add($"a form that goes somewhere else ({Short(to)})");
                    break;
            }
        }
        if (RulesChanged(policy, built.Policy, ours) is { } rules) odd.Add(rules);
        return odd;
    }

    /// <summary>The rules a page comes with are the ones we send, and the only scripts they let in are the ones above.</summary>
    private static string? RulesChanged(string? given, string expected, HashSet<string> ours)
    {
        if (string.IsNullOrWhiteSpace(given)) return "no rules about what may run on it";
        var (got, want) = (Rules(given), Rules(expected));
        foreach (var (name, value) in want)
        {
            if (!got.TryGetValue(name, out var v)) return $"its rules without {name}";
            var left = name == "script-src" ? v.Where((x) => !(x.StartsWith("'sha256-", StringComparison.Ordinal) && ours.Contains(x[8..^1]))) : v;
            if (!left.SequenceEqual(value, StringComparer.Ordinal)) return $"different rules ({name}: {Short(string.Join(' ', v))})";
        }
        return got.Count == want.Count ? null : $"rules that aren't ours ({string.Join(", ", got.Keys.Except(want.Keys))})";
    }

    private static Dictionary<string, string[]> Rules(string policy) => policy.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select((d) => d.Split(' ', StringSplitOptions.RemoveEmptyEntries)).GroupBy((d) => d[0], StringComparer.Ordinal).ToDictionary((g) => g.Key, (g) => g.First()[1..], StringComparer.Ordinal);

    /// <summary>The kinds of link a browser fetches something for and uses (a page's own address, or its icon, does nothing).</summary>
    private static bool Loads(string? rel) => (rel ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries)
        .Any((r) => r.ToLowerInvariant() is "stylesheet" or "preload" or "modulepreload" or "prefetch" or "prerender" or "import" or "manifest" or "preconnect" or "dns-prefetch");

    /// <summary>Where an address is on our own site, or null for anywhere else. (The page's own address is "/", as it says itself.)</summary>
    private static string? Path(string? address)
    {
        if (string.IsNullOrEmpty(address) || !Uri.TryCreate(new Uri("https://ours.invalid/"), address, out var u) || u.Host != "ours.invalid" || u.Scheme != "https") return null;
        return u.Query.Length > 0 ? null : u.AbsolutePath;
    }

    private static string Short(string? s) => (s ?? "") is var t && t.Length > 80 ? $"{t[..80]}…" : t;

    // ---- a page's tags, as a browser reads them

    internal sealed record Tag(string Name, Dictionary<string, string> Attributes, string Text)
    {
        public string? this[string name] => Attributes.GetValueOrDefault(name);
    }

    /// <summary>Every tag in a page, with what's in it for the ones a browser doesn't look for tags in.</summary>
    internal static IEnumerable<Tag> Tags(string html)
    {
        var i = 0;
        while ((i = html.IndexOf('<', i)) >= 0)
        {
            if (string.CompareOrdinal(html, i, "<!--", 0, 4) == 0)
            {
                // (as a browser ends one: "<!-->" and "<!--->" are whole ones)
                var from = i + 4;
                if (string.CompareOrdinal(html, from, ">", 0, 1) == 0) { i = from + 1; continue; }
                if (string.CompareOrdinal(html, from, "->", 0, 2) == 0) { i = from + 2; continue; }
                var ends = new[] { html.IndexOf("-->", from, StringComparison.Ordinal), html.IndexOf("--!>", from, StringComparison.Ordinal) }.Where((x) => x >= 0).DefaultIfEmpty(-1).Min();
                if (ends < 0) yield break;
                i = html.IndexOf('>', ends) + 1;
                continue;
            }
            if (i + 1 >= html.Length || !char.IsAsciiLetter(html[i + 1])) { i++; continue; }
            var at = i + 1;
            while (at < html.Length && !IsSpace(html[at]) && html[at] is not ('/' or '>')) at++;
            var name = html[(i + 1)..at].ToLowerInvariant();
            var attributes = new Dictionary<string, string>(StringComparer.Ordinal);
            while (at < html.Length && html[at] != '>')
            {
                if (IsSpace(html[at]) || html[at] == '/') { at++; continue; }
                var start = at++;
                while (at < html.Length && !IsSpace(html[at]) && html[at] is not ('/' or '>' or '=')) at++;
                var key = html[start..at].ToLowerInvariant();
                while (at < html.Length && IsSpace(html[at])) at++;
                var value = "";
                if (at < html.Length && html[at] == '=')
                {
                    at++;
                    while (at < html.Length && IsSpace(html[at])) at++;
                    if (at < html.Length && html[at] is '"' or '\'')
                    {
                        var quote = html[at++];
                        var end = html.IndexOf(quote, at);
                        if (end < 0) end = html.Length;
                        value = html[at..end];
                        at = Math.Min(end + 1, html.Length);
                    }
                    else
                    {
                        var begin = at;
                        while (at < html.Length && !IsSpace(html[at]) && html[at] != '>') at++;
                        value = html[begin..at];
                    }
                }
                attributes.TryAdd(key, WebUtility.HtmlDecode(value).Trim());
            }
            at = Math.Min(at + 1, html.Length);
            var text = "";
            if (name is "script" or "style" or "textarea" or "title" or "noscript" or "xmp" or "iframe" or "noembed" or "noframes")
            {
                var close = Ends(html, name, at);
                text = html[at..close];
                at = close;
            }
            yield return new Tag(name, attributes, text);
            i = at;
        }

        static bool IsSpace(char c) => c is ' ' or '\t' or '\n' or '\r' or '\f';

        // where "</name" comes next, followed by a space, "/" or ">"
        static int Ends(string html, string name, int from)
        {
            for (var at = from; (at = html.IndexOf("</", at, StringComparison.Ordinal)) >= 0; at += 2)
            {
                var after = at + 2 + name.Length;
                if (string.Compare(html, at + 2, name, 0, name.Length, StringComparison.OrdinalIgnoreCase) == 0 && (after >= html.Length || IsSpace(html[after]) || html[after] is '/' or '>')) return at;
            }
            return html.Length;
        }
    }

    [GeneratedRegex("^[0-9a-f]{7}$")] private static partial Regex Release();
    [GeneratedRegex(@"^/(?:fonts/)?[a-z0-9-]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?)$")] private static partial Regex SiteFile();
    [GeneratedRegex("^[A-Za-z0-9+/]{43}=$")] private static partial Regex Hash();
    [GeneratedRegex("<html\\b[^>]*\\sdata-release=\"([0-9a-z]{3,40})\"")] private static partial Regex Drawn();
    [GeneratedRegex("^window\\.__jsaction_bootstrap\\(document\\.body,\"ng\",\\[(?:\"[a-z]+\"(?:,\"[a-z]+\")*)?\\],\\[(?:\"[a-z]+\"(?:,\"[a-z]+\")*)?\\]\\);?$")] private static partial Regex KeepsPresses();
}
