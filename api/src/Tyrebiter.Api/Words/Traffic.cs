using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Where a visit came from, what kind of device and page it is, and whether it's a robot (src/lib/traffic.ts). The
/// lists and regular expressions are the website's own (Search/shared.json, "traffic"), run with JavaScript's meaning
/// (<see cref="JsRegex"/>); exported cases hold every function to the website's answers.
/// </summary>
public static class Traffic
{
    private static readonly JsonNode Shared = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["traffic"] ?? throw new InvalidOperationException("shared.json has no traffic: run api/tools/export-shared.mjs");
    }

    /// <summary>A regular expression exported from the website ({ source, flags }).</summary>
    internal static Regex Rx(JsonNode? r) => JsRegex.Create((string)r!["source"]!, ((string?)r["flags"] ?? "").Contains('i', StringComparison.Ordinal));

    private static (Regex Re, string Name)[] Pairs(string key) => Shared[key]!.AsArray().Select((p) => (Rx(p![0]), (string)p[1]!)).ToArray();

    public static readonly string[] Sources = Shared["sources"]!.AsArray().Select((x) => (string)x!).ToArray();
    private static readonly (Regex Re, string Name)[] Search = Pairs("search");
    private static readonly (Regex Re, string Name)[] Social = Pairs("social");
    private static readonly (Regex Re, string Name)[] Browsers = Pairs("browsers");
    private static readonly Regex Webmail = Rx(Shared["webmail"]);
    private static readonly Regex Tablet = Rx(Shared["tablet"]);
    private static readonly Regex Mobile = Rx(Shared["mobile"]);
    private static readonly Regex Bot = Rx(Shared["bot"]);
    private static readonly Regex LotPath = Rx(Shared["lotPath"]);
    private static readonly Regex Private = Rx(Shared["private"]);
    private static readonly Regex AppAgent = Rx(Shared["appAgent"]);
    private static readonly Dictionary<string, string> Pages = Shared["pages"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!);
    private static readonly string[] Regions = Shared["regions"]!.AsArray().Select((x) => (string)x!).ToArray();

    private static readonly Regex NotClean = JsRegex.Create("[^a-z0-9._ -]");
    private static readonly Regex NotPath = JsRegex.Create(@"[^\w\-./]");
    private static readonly Regex UuidStart = JsRegex.Create("^[0-9a-f]{8}-[0-9a-f]{4}-", ignoreCase: true);
    private static readonly Regex Spaces = JsRegex.Create(@"\s+");
    private static readonly Regex Www = JsRegex.Create(@"^www\.");

    /// <summary>String(x ?? ""): nothing is "".</summary>
    private static string Str(JsonNode? s) => s is null ? "" : Js.String(s);

    /// <summary>clean(): lower case, only letters, digits, dots, dashes, underscores and spaces, at most max; nothing is null.</summary>
    public static string? Clean(JsonNode? s, int max = 60)
    {
        var v = Js.Trim(NotClean.Replace(Js.Lower(Str(s)), ""));
        if (v.Length > max) v = v[..max];
        return v.Length > 0 ? v : null;
    }

    /// <summary>hostOf(): new URL(url).hostname, lower case, without "www."; null when it isn't a URL.</summary>
    public static string? HostOf(string? url)
    {
        if (string.IsNullOrEmpty(url) || Url.Hostname(url) is not { } host) return null;
        return Www.Replace(Js.Lower(host), "", 1);
    }

    /// <summary>The source of a visit: tagged links (utm_*) first, then the referring site. Own-site referrers are "direct".</summary>
    public sealed record Source(string Name, string? Medium, string? Campaign, string? Referrer);

    public static Source ClassifySource(string? referrer, JsonNode? utmSource, JsonNode? utmMedium, JsonNode? utmCampaign, string? ownHost, bool app)
    {
        var utm = Clean(utmSource, 40);
        var medium = Clean(utmMedium, 40);
        var campaign = Clean(utmCampaign, 80);
        if (app) return new("app", medium ?? "app", campaign, null);
        if (utm is not null)
        {
            var known = Sources.Contains(utm) ? utm : utm == "fb" ? "facebook" : utm == "ig" ? "instagram" : utm;
            return new(known, medium ?? (known is "email" or "newsletter" ? "email" : known == "sms" ? "sms" : "tagged"), campaign, HostOf(referrer));
        }
        var host = HostOf(referrer);
        if (string.IsNullOrEmpty(host) || (!string.IsNullOrEmpty(ownHost) && (host == ownHost || host.EndsWith($".{ownHost}", StringComparison.Ordinal))))
            return new("direct", null, null, null);
        if (Webmail.IsMatch(host)) return new("email", "email", null, host);
        foreach (var (re, s) in Search)
            if (re.IsMatch(host)) return new(s, "organic", null, host);
        foreach (var (re, s) in Social)
            if (re.IsMatch(host)) return new(s, "social", null, host);
        return new("referral", "referral", null, host);
    }

    public static string DeviceOf(string ua, string? app = null) =>
        app == "ios" ? "ios-app" : app == "android" ? "android-app" : Tablet.IsMatch(ua) ? "tablet" : Mobile.IsMatch(ua) ? "mobile" : "desktop";

    public static bool IsBot(string? ua) => string.IsNullOrEmpty(ua) || ua.Length < 12 || Bot.IsMatch(ua);

    /// <summary>pageOf(): the kind of page, for "views by page" (and the listing's number on a listing).</summary>
    public static (string Page, long? LotId) PageOf(string path)
    {
        var p = path.Split('?')[0].Split('#')[0];
        var lot = LotPath.Match(p);
        if (lot.Success) return ("lot", long.Parse(lot.Groups[1].Value, CultureInfo.InvariantCulture));
        if (p is "/" or "") return ("home", null);
        var parts = p.Split('/');
        var first = parts.Length > 1 ? parts[1] : "";
        return (Pages.TryGetValue(first, out var page) ? page : "other", null);
    }

    /// <summary>cleanPath(): a path safe to store: path only, at most 200 characters, no query, fragment or private token.</summary>
    public static string CleanPath(JsonNode? path)
    {
        var p = (path is null ? "/" : Js.String(path)).Split('?')[0].Split('#')[0];
        p = NotPath.Replace(p.StartsWith('/') ? p : "/" + p, "");
        p = Private.Replace(p, (m) => $"{m.Value[..m.Value.LastIndexOf('/')]}/:private", 1);
        p = string.Join('/', p.Split('/').Select((seg) => seg.Length >= 20 || UuidStart.IsMatch(seg) ? ":private" : seg));
        if (p.Length > 200) p = p[..200];
        return p.Length > 0 ? p : "/";
    }

    /// <summary>ipKey(): the IPv4 address, or the /64 network of an IPv6 address (one home or phone).</summary>
    public static string IpKey(string ip) => ip.Contains(':', StringComparison.Ordinal) ? string.Join(':', ip.Split(':').Take(4)) : ip;

    public static bool IsAppAgent(string ua) => AppAgent.IsMatch(ua);

    /// <summary>regionOf(): the Australian state from the edge's location (country and region), "overseas", or null.</summary>
    public static string? RegionOf(string? country, string? region)
    {
        if (string.IsNullOrEmpty(country)) return null;
        if (!string.Equals(country, "AU", StringComparison.OrdinalIgnoreCase)) return "overseas";
        var r = (region ?? "").ToUpperInvariant();
        if (r.StartsWith("AU-", StringComparison.Ordinal)) r = r[3..];
        return Regions.Contains(r) ? r : null;
    }

    /// <summary>cleanQuery(): search text to store: spaces made one, trimmed, at most 120 characters; nothing is null.</summary>
    public static string? CleanQuery(JsonNode? q)
    {
        var v = Js.Trim(Spaces.Replace(Str(q), " "));
        if (v.Length > 120) v = v[..120];
        return v.Length > 0 ? v : null;
    }

    /// <summary>browserOf(): the browser an error came from (or the app's own HTTP client).</summary>
    public static string BrowserOf(string ua)
    {
        foreach (var (re, name) in Browsers)
            if (re.IsMatch(ua)) return name;
        return "Other";
    }
}

/// <summary>
/// new URL(s).hostname, for the addresses a visit or a form brings (the WHATWG URL Standard's host parsing, for the
/// special schemes and others): null where the URL constructor throws.
/// </summary>
public static partial class Url
{
    private static readonly string[] Special = ["http", "https", "ws", "wss", "ftp", "file"];

    public static string? Hostname(string input)
    {
        // leading and trailing C0 controls and spaces go; tabs and newlines go everywhere
        var s = input.Trim(Enumerable.Range(0, 33).Select((c) => (char)c).ToArray()).Replace("\t", "", StringComparison.Ordinal)
            .Replace("\n", "", StringComparison.Ordinal).Replace("\r", "", StringComparison.Ordinal);
        var m = Scheme().Match(s);
        if (!m.Success) return null;
        var scheme = m.Groups[1].Value.ToLowerInvariant();
        var rest = s[m.Length..];
        if (scheme == "file")
        {
            // the file host state: the host sits between the second slash and the next one (file:///x has none), and a
            // drive letter (C: or C|) or localhost is no host either
            if (rest.Length < 2 || rest[0] is not ('/' or '\\') || rest[1] is not ('/' or '\\')) return "";
            var r = rest[2..];
            var end = r.IndexOfAny(['/', '\\', '?', '#']);
            var host = end < 0 ? r : r[..end];
            if (host.Length == 0 || WindowsDrive().IsMatch(host)) return "";
            var parsed = Host(host, special: true);
            return parsed == "localhost" ? "" : parsed;
        }
        if (Special.Contains(scheme))
        {
            var r = rest.TrimStart('/', '\\');
            var end = r.IndexOfAny(['/', '\\', '?', '#']);
            var authority = end < 0 ? r : r[..end];
            var at = authority.LastIndexOf('@');
            if (at >= 0) authority = authority[(at + 1)..];
            var host = StripPort(authority);
            if (host is null || host.Length == 0) return null;
            return Host(host, special: true);
        }
        if (!rest.StartsWith("//", StringComparison.Ordinal)) return "";
        {
            var r = rest[2..];
            var end = r.IndexOfAny(['/', '?', '#']);
            var authority = end < 0 ? r : r[..end];
            var at = authority.LastIndexOf('@');
            if (at >= 0) authority = authority[(at + 1)..];
            var host = StripPort(authority);
            if (host is null) return null;
            return host.Length == 0 ? "" : Host(host, special: false);
        }
    }

    /// <summary>The host without its port (digits only), or null for a port that isn't one.</summary>
    private static string? StripPort(string authority)
    {
        var close = authority.StartsWith('[') ? authority.IndexOf(']', StringComparison.Ordinal) : -1;
        var colon = authority.IndexOf(':', close < 0 ? 0 : close);
        if (colon < 0) return authority;
        var port = authority[(colon + 1)..];
        return port.All(char.IsAsciiDigit) && (port.Length == 0 || long.TryParse(port, out var n) && n <= 65535) ? authority[..colon] : null;
    }

    private static string? Host(string host, bool special)
    {
        if (host.StartsWith('['))
            return host.EndsWith(']') && System.Net.IPAddress.TryParse(host[1..^1], out var v6) && v6.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6
                ? $"[{CompressV6(v6)}]" : null;
        if (!special) return ForbiddenOpaque().IsMatch(host) ? null : host;
        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(host);
        }
        catch (UriFormatException)
        {
            return null;
        }
        string ascii;
        try
        {
            ascii = new IdnMapping { AllowUnassigned = true, UseStd3AsciiRules = false }.GetAscii(decoded).ToLowerInvariant();
        }
        catch (ArgumentException)
        {
            return null;
        }
        if (ascii.Length == 0 || ForbiddenDomain().IsMatch(ascii)) return null;
        // a host ending in a number is an IPv4 address (or nothing)
        var labels = ascii.TrimEnd('.').Split('.');
        if (labels.Length > 0 && NumberLabel().IsMatch(labels[^1])) return Ipv4(ascii);
        return ascii;
    }

    private static string? Ipv4(string host)
    {
        var parts = host.Split('.').ToList();
        if (parts[^1].Length == 0 && parts.Count > 1) parts.RemoveAt(parts.Count - 1);
        if (parts.Count > 4) return null;
        var numbers = new List<long>();
        foreach (var p in parts)
        {
            if (p.Length == 0) return null;
            long n;
            try
            {
                n = p.StartsWith("0x", StringComparison.OrdinalIgnoreCase) ? (p.Length == 2 ? 0 : Convert.ToInt64(p[2..], 16))
                    : p.Length > 1 && p[0] == '0' ? Convert.ToInt64(p[1..], 8) : long.Parse(p, NumberStyles.None, CultureInfo.InvariantCulture);
            }
            catch (Exception e) when (e is FormatException or OverflowException or ArgumentException)
            {
                return null;
            }
            numbers.Add(n);
        }
        if (numbers.Take(numbers.Count - 1).Any((n) => n > 255) || numbers[^1] >= Math.Pow(256, 5 - numbers.Count)) return null;
        var value = numbers[^1];
        for (var i = 0; i < numbers.Count - 1; i++) value += numbers[i] * (long)Math.Pow(256, 3 - i);
        return $"{(value >> 24) & 255}.{(value >> 16) & 255}.{(value >> 8) & 255}.{value & 255}";
    }

    private static string CompressV6(System.Net.IPAddress a) => a.ToString().ToLowerInvariant();

    [GeneratedRegex("^([A-Za-z][A-Za-z0-9+.-]*):")] private static partial Regex Scheme();
    [GeneratedRegex("^[A-Za-z][:|]\\z")] private static partial Regex WindowsDrive();
    [GeneratedRegex(@"^(0[xX][0-9A-Fa-f]*|[0-9]+)\z")] private static partial Regex NumberLabel();
    [GeneratedRegex(@"[\u0000-\u001f #%/:<>?@\[\\\]^|\u007f]")] private static partial Regex ForbiddenDomain();
    [GeneratedRegex(@"[\u0000\t\n\r #/:<>?@\[\\\]^|]")] private static partial Regex ForbiddenOpaque();
}
