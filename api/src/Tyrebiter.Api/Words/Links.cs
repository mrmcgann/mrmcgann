using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Our outbound links (src/lib/ads.ts and src/lib/finance.ts): where a click on a banner goes (/go/ad/[id]) and what a
/// partner's link is filled with (/go/[slug]); and the way in, a creator's link (/c/[code], src/lib/creators.ts). Held
/// to the website's answers by exported cases; the banner spots and the link check are the website's own
/// (Search/shared.json, "ads").
/// </summary>
public static class Links
{
    private static readonly JsonNode Shared = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["ads"] ?? throw new InvalidOperationException("shared.json has no ads: run api/tools/export-shared.mjs");
    }

    public static readonly string[] Spots = Shared["spots"]!.AsArray().Select((x) => (string)x!).ToArray();
    private static readonly Regex AdLink = Traffic.Rx(Shared["link"]);
    private static readonly Regex Placeholder = JsRegex.Create(@"\{(\w+)\}");
    private static readonly Regex NotSimple = JsRegex.Create(@"[^\w .-]");
    private static readonly Regex NotDigit = JsRegex.Create(@"\D");

    /// <summary>isSpot(): one of the five banner spots.</summary>
    public static bool IsSpot(string? spot) => spot is not null && Spots.Contains(spot);

    /// <summary>adLinkOk(): one of our own pages ("/…") or another site over https, at most 500 characters.</summary>
    public static bool AdLinkOk(string link) => link.Length <= 500 && AdLink.IsMatch(link);

    /// <summary>withUtm(): another site's link tagged with where the visit came from (unless it's tagged already).</summary>
    public static string WithUtm(string link, string spot)
    {
        if (!link.StartsWith("https://", StringComparison.Ordinal) || WebUrl.Parse(link) is not { } u || u.Has("utm_source")) return link;
        u.Set("utm_source", "tyrebiter");
        u.Set("utm_medium", spot == "native" ? "native" : "display");
        u.Set("utm_campaign", spot);
        return u.Href;
    }

    /// <summary>adTarget(): where a click on a banner goes, or null when the link can't be read as an address.</summary>
    public static string? AdTarget(string link, string? spot, string siteUrl) =>
        (link.StartsWith('/') ? WebUrl.Resolve(link, siteUrl) : WebUrl.Parse(IsSpot(spot) ? WithUtm(link, spot!) : link))?.Href;

    /// <summary>fillReferral(): {name} in a partner's link replaced by the value (encodeURIComponent), or nothing.</summary>
    public static string FillReferral(string template, IReadOnlyDictionary<string, string?> values) =>
        Placeholder.Replace(template, (m) => Js.EncodeUriComponent(values.TryGetValue(m.Groups[1].Value, out var v) && v is not null ? v : ""));

    /// <summary>
    /// referralTarget(): the listing's and loan's details from a /go link's query (each checked and trimmed), filled into
    /// the partner's link, with the listing and the page the click came from. From a listing (migration 160: someone booking an
    /// inspection of it), what it shows of itself fills what the query leaves out, never anything about who's looking.
    /// </summary>
    public static (double? Lot, string? Source, string Target) ReferralTarget(string template, Func<string, string?> get, JsonObject? listing = null)
    {
        double? N(string k, double max)
        {
            var raw = get(k);
            var v = raw is null ? 0 : Js.StringToNumber(raw);
            return double.IsFinite(v) && v > 0 && v <= max ? Js.Round(v) : null;
        }
        static string? Tidy(string? raw)
        {
            var v = NotSimple.Replace(raw ?? "", "");
            if (v.Length > 40) v = v[..40];
            return v.Length > 0 ? v : null;
        }
        string? S(string k) => Tidy(get(k));
        string? L(string k) => listing?[k] is { } v ? Js.String(v) : null;
        static string? Text(double? d) => d is { } x ? Js.NumberToString(x) : null;
        var lot = N("lot", 1e9);
        var postcode = NotDigit.Replace(get("postcode") is { Length: > 0 } given ? given : L("postcode") ?? "", "");
        if (postcode.Length > 4) postcode = postcode[..4];
        var target = FillReferral(template, new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["amount"] = Text(N("amount", 5e6)), ["term"] = Text(N("term", 120)), ["lot"] = Text(lot), ["make"] = S("make") ?? Tidy(L("make")), ["model"] = S("model") ?? Tidy(L("model")),
            ["year"] = Text(N("year", 2100)) ?? L("year"), ["postcode"] = postcode, ["ref"] = "tyrebiter",
            ["suburb"] = Tidy(L("suburb")), ["state"] = Tidy(L("state")), ["plate"] = Tidy(L("rego_plate")), ["listing"] = L("address"),
        });
        return (lot, S("src"), target);
    }

    // ---- A creator's link (/c/[code]; src/lib/creators.ts) ----

    private static readonly Regex CodeShape = JsRegex.Create("^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$");

    /// <summary>cleanCode(): String(v ?? "").trim().toLowerCase() without a leading "@".</summary>
    public static string CleanCode(string? v)
    {
        var s = Js.Lower(Js.Trim(v ?? ""));
        return s.StartsWith('@') ? s[1..] : s;
    }

    /// <summary>isCode(): the creators.code check in the database, word for word (CODE_RE).</summary>
    public static bool IsCode(string? v) => CodeShape.IsMatch(CleanCode(v));

    /// <summary>
    /// landingPath(): the page a creator's link lands on, tagged so Insights counts the visit as the creator's (unless the
    /// page is tagged already). The way the website splits it: what's after the first "?" up to the next is the query.
    /// </summary>
    public static string LandingPath(string to, string code)
    {
        var parts = to.Split('?');
        var path = parts[0];
        var pairs = WebUrl.FormParse(parts.Length > 1 ? parts[1] : "");
        if (!pairs.Any((x) => x.Name == "utm_source"))
        {
            Set(pairs, "utm_source", "creator");
            Set(pairs, "utm_medium", "creator");
            Set(pairs, "utm_campaign", CleanCode(code));
        }
        return $"{path}?{WebUrl.FormSerialize(pairs)}";
    }

    /// <summary>URLSearchParams.set(): the first pair with the name takes the value and later ones go; else it's added.</summary>
    private static void Set(List<(string Name, string Value)> pairs, string name, string value)
    {
        var at = pairs.FindIndex((x) => x.Name == name);
        if (at < 0)
        {
            pairs.Add((name, value));
            return;
        }
        pairs[at] = (name, value);
        for (var i = pairs.Count - 1; i > at; i--)
            if (pairs[i].Name == name) pairs.RemoveAt(i);
    }
}
