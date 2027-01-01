using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Error reports, cleaned and grouped (src/lib/errorTrack.ts): emails, phone and card numbers, tokens, ids and query
/// strings replaced before anything is kept; the "same error" fingerprint the website makes, so a report from either
/// stack lands on the same row in Site health. The regular expressions are the website's (Search/shared.json,
/// "errorTrack"); exported cases hold every function to the website's answers.
/// </summary>
public static class ErrorTrack
{
    private static readonly JsonNode Shared = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["errorTrack"] ?? throw new InvalidOperationException("shared.json has no errorTrack: run api/tools/export-shared.mjs");
    }

    private static Regex Rx(string key) => Traffic.Rx(Shared[key]);

    private static readonly Regex UrlQuery = Rx("urlQuery");
    private static readonly Regex OwnAssets = Rx("ownAssets");
    private static readonly Regex Email = Rx("email");
    private static readonly Regex Jwt = Rx("jwt");
    private static readonly Regex Bearer = Rx("bearer");
    private static readonly Regex Secret = Rx("secret");
    private static readonly Regex Uuid = Rx("uuid");
    private static readonly Regex IsUuid = Rx("isUuid");
    private static readonly Regex LongToken = Rx("longToken");
    private static readonly Regex Number = Rx("number");
    private static readonly Regex Digits = Rx("digits");
    private static readonly (Regex Re, string To)[] Normalising = Shared["normalise"]!.AsArray().Select((p) => (Traffic.Rx(p![0]), (string)p[1]!)).ToArray();
    private static readonly Dictionary<string, Regex> Noise = Shared["noise"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Traffic.Rx(kv.Value));
    private static readonly Regex NotDigit = JsRegex.Create(@"\D");
    private static readonly Regex RouteSplit = JsRegex.Create("[?#]");

    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;

    /// <summary>scrub(): personal details and secrets removed from any text that might end up in an error report.</summary>
    public static string Scrub(string? text, int max = 1000)
    {
        var s = Cut(text ?? "", max * 3);
        s = UrlQuery.Replace(s, "$1");
        s = OwnAssets.Replace(s, "$1");
        s = Email.Replace(s, "[email]");
        s = Jwt.Replace(s, "[token]");
        s = Bearer.Replace(s, "Bearer [hidden]");
        s = Secret.Replace(s, "$1$2[hidden]");
        s = Uuid.Replace(s, "[id]");
        s = LongToken.Replace(s, "[token]");
        s = Number.Replace(s, (m) => NotDigit.Replace(m.Value, "").Length >= 7 ? "[number]" : m.Value);
        return Js.Trim(Cut(s, max));
    }

    private static readonly Regex QuotedSql = JsRegex.Create("'[^']*(?:'|$)");

    /// <summary>scrubSql(): something asked of the database, with nothing that was between quotes (it could be anybody's name or words).</summary>
    public static string ScrubSql(string? query, int max = 300) => Scrub(QuotedSql.Replace(query ?? "", "'…'"), max);

    /// <summary>scrubStack(): a stack trace, cleaned and cut to its first 25 lines.</summary>
    public static string ScrubStack(string? stack) =>
        string.Join('\n', (stack ?? "").Split('\n').Take(25).Select((l) => Scrub(l, 300)).Where((l) => l.Length > 0));

    /// <summary>routeOf(): the page or API path as a pattern (/lot/123 is /lot/:id), so one bug on many listings is one error.</summary>
    public static string RouteOf(string? path)
    {
        var p = RouteSplit.Split(path ?? "/")[0];
        if (p.Length == 0) p = "/";
        var r = Cut(string.Join('/', p.Split('/').Select((s) => Digits.IsMatch(s) ? ":id" : s.Length >= 20 || IsUuid.IsMatch(s) ? ":private" : s)), 200);
        return r.Length > 0 ? r : "/";
    }

    /// <summary>normalise(): the message with numbers, ids and long quotes taken out.</summary>
    public static string Normalise(string message)
    {
        var m = Js.Lower(Scrub(message, 400));
        foreach (var (re, to) in Normalising) m = re.Replace(m, to);
        return Cut(Js.Trim(m), 300);
    }

    /// <summary>hash(): cyrb53, the same in browsers, Node, the app and here.</summary>
    public static string Hash(string text)
    {
        unchecked
        {
            uint h1 = 0xdeadbeef, h2 = 0x41c6ce57;
            foreach (var c in text)
            {
                h1 = (h1 ^ c) * 2654435761u;
                h2 = (h2 ^ c) * 1597334677u;
            }
            h1 = ((h1 ^ (h1 >> 16)) * 2246822507u) ^ ((h2 ^ (h2 >> 13)) * 3266489909u);
            h2 = ((h2 ^ (h2 >> 16)) * 2246822507u) ^ ((h1 ^ (h1 >> 13)) * 3266489909u);
            var n = ((ulong)(h2 & 2097151u) * 4294967296UL) + h1;
            return n.ToString("x", CultureInfo.InvariantCulture).PadLeft(14, '0');
        }
    }

    /// <summary>fingerprint(): where, what type, and the message with numbers and ids taken out.</summary>
    public static string Fingerprint(string source, string? name, string message, string? route) =>
        $"{source}:{Hash($"{source}|{Cut(string.IsNullOrEmpty(name) ? "Error" : name, 60)}|{Normalise(message)}|{RouteOf(route)}")}";

    /// <summary>isNoise(): redirects, and from browsers and the app, extensions, flaky connections and old tabs after a deploy.</summary>
    public static bool IsNoise(string? name, string? message, string? stack, string source = "web")
    {
        var m = $"{name ?? ""}: {message ?? ""}";
        if (Noise["framework"].IsMatch(m)) return true;
        if (source is "server" or "clock") return false;
        if (Noise["script"].IsMatch(Js.Trim(m)) && string.IsNullOrEmpty(stack)) return true;
        return Noise["resize"].IsMatch(m) || Noise["abort"].IsMatch(m) || Noise["network"].IsMatch(m) || Noise["chunk"].IsMatch(m)
            || Noise["extension"].IsMatch(stack ?? "");
    }
}
