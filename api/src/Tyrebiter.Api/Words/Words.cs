using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The website's other words the API says (src/lib/feedback.ts, search.ts, format.ts, marketplace.ts), word for word:
/// the cases in words.cases.json, made from the website's own functions by api/tools/export-words.mjs, check every one.
/// The lists they name things with come from the shared rules too (Search/shared.json, "labels").
/// </summary>
public static partial class Words
{
    public const int CommentMax = 280;

    /// <summary>The longest private note on a watched listing (WATCH_NOTE_MAX).</summary>
    public const int WatchNoteMax = 500;

    /// <summary>
    /// A watched listing's private note as it's kept (watchNote()): trimmed, half a character replaced, cut to 500 without
    /// splitting one, trimmed again, and nothing at all for none.
    /// </summary>
    public static string? WatchNote(string raw)
    {
        var t = Js.Trim(Js.Cut(Js.WellFormed(Js.Trim(raw)), WatchNoteMax));
        return t.Length == 0 ? null : t;
    }

    /// <summary>What the feedback form asks for when something's missing (FEEDBACK_ASK): "rating", "reply" or "report".</summary>
    public static string FeedbackAsk(string key) => key switch
    {
        "rating" => "Choose positive, neutral or negative.",
        "reply" => "Write a short reply.",
        "report" => "Tell us which rule it breaks, and why.",
        _ => throw new ArgumentOutOfRangeException(nameof(key), key, "Not one of FEEDBACK_ASK's"),
    };
    private static readonly CultureInfo Au = CultureInfo.GetCultureInfo("en-AU");
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");
    private static readonly Labels Named = Labels.Load();

    private sealed record Labels(Dictionary<string, string> Categories, Dictionary<string, Dictionary<string, string>> Kinds,
        Dictionary<string, string> Fuels, Dictionary<string, string> Trans, Dictionary<string, string> WriteOffs, Dictionary<string, string> Conditions, Dictionary<string, string> ConditionWords,
        Dictionary<string, string> SafetyRatings, Dictionary<string, string> HowSold, Dictionary<string, string> Endings)
    {
        public static Labels Load()
        {
            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
            var l = JsonNode.Parse(stream)!["labels"] ?? throw new InvalidOperationException("shared.json has no labels: run api/tools/export-shared.mjs");
            static Dictionary<string, string> Map(JsonNode? n) => n!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!);
            // kinds keep the categories' order: an unknown category's kind is looked for in each in turn (kindLabel())
            var kinds = l["kinds"]!.AsArray().ToDictionary((k) => (string)k!["cat"]!, (k) => Map(k!["kinds"]));
            return new(Map(l["categories"]), kinds, Map(l["fuels"]), Map(l["trans"]), Map(l["writeOffs"]), Map(l["conditions"]), Map(l["conditionWords"]), Map(l["safetyRatings"]), Map(l["howSold"]), Map(l["endings"]));
        }
    }

    /// <summary>memberNameProblem(): what's wrong with a member name, or null.</summary>
    public static string? MemberNameProblem(string? raw)
    {
        var v = Js.Trim(raw ?? "");
        if (!MemberName().IsMatch(v) || OnlyMarks().IsMatch(v)) return "A member name is 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number.";
        if (Reserved().IsMatch(v)) return "That name is kept for Tyrebiter's own team.";
        if (SixDigits().IsMatch(NotDigits().Replace(v, ""))) return "A member name can't include a phone number.";
        return null;
    }

    /// <summary>commentProblem(): what's wrong with a feedback comment or reply, or null.</summary>
    public static string? CommentProblem(string? raw, int max = CommentMax)
    {
        var v = Js.Trim(Spaces().Replace(raw ?? "", " "));
        if (v.Length < 3) return "Say a few words about the trade.";
        if (v.Length > max) return $"Up to {max} characters.";
        if (HasContactDetails(v)) return "No phone numbers, emails or websites.";
        return null;
    }

    /// <summary>Runs of JavaScript's white space made one space (.replace(/\s+/g, " ")).</summary>
    public static string JsSpaces(string s) => Spaces().Replace(s, " ");

    /// <summary>A phone number, email or website in the text (the website's check, and has_contact_details() in the database).</summary>
    public static bool HasContactDetails(string s) => Contact().IsMatch(s) || EightDigits().IsMatch(PhoneMarks().Replace(s, ""));

    /// <summary>phoneShown() in buyWords.ts: a seller's number as an asking-price listing shows it ("0477 000 013" for a
    /// mobile, else as it was given).</summary>
    public static string PhoneShown(string raw)
    {
        var d = NotDigits().Replace(raw, "");
        var local = d.StartsWith("61", StringComparison.Ordinal) && d.Length == 11 ? "0" + d[2..] : d;
        return local.Length == 10 && local.StartsWith("04", StringComparison.Ordinal) ? $"{local[..4]} {local[4..7]} {local[7..]}" : Js.Trim(raw);
    }

    /// <summary>phoneTel() in buyWords.ts: the number to ring, "+61477000013".</summary>
    public static string PhoneTel(string raw)
    {
        var d = NotDigits().Replace(raw, "");
        return d.StartsWith("61", StringComparison.Ordinal) ? "+" + d : d.StartsWith('0') ? "+61" + d[1..] : d.Length > 0 ? "+" + d : "";
    }

    /// <summary>describe(): a search's name ("Toyota HiLux · Under $30,000"), from its filters.</summary>
    public static string Describe(IReadOnlyDictionary<string, string> f) => string.Join(" · ", DescribeParts(f));

    /// <summary>describeParts(): a search's filters in words, one part each.</summary>
    public static List<string> DescribeParts(IReadOnlyDictionary<string, string> f)
    {
        string? G(string k) => f.TryGetValue(k, out var v) && v.Length > 0 ? v : null;
        static string N(string v) => double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? Grouped(d) : "NaN";
        static string M(string v) => double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? ErrorWords.Money(d) : "$NaN";
        var p = new List<string>();
        var (cat, make, model) = (G("cat"), G("make"), G("model"));
        if (make is not null || model is not null) p.Add(string.Join(' ', new[] { make, model }.Where((x) => x is not null)));
        if (cat == "cheap") p.Add("Under $5,000");
        else if (G("type") is { } type) p.Add(KindLabel(cat, type) ?? type);
        else if (cat is not null && !(make is not null && model is not null)) p.Add(Named.Categories.GetValueOrDefault(cat) ?? cat);
        var (ymin, ymax) = (G("ymin"), G("ymax"));
        if (ymin is not null && ymin == ymax) p.Add(ymin);
        else if (ymin is not null && ymax is not null) p.Add($"{ymin}–{ymax}");
        else if (ymin is not null) p.Add($"{ymin} or newer");
        else if (ymax is not null) p.Add($"{ymax} or older");
        var (min, max) = (G("min"), G("max"));
        if (min is not null && max is not null) p.Add($"{M(min)}–{M(max)}");
        else if (max is not null) p.Add($"Under {M(max)}");
        else if (min is not null) p.Add($"Over {M(min)}");
        if (G("km") is { } km) p.Add($"Under {N(km)} km");
        if (G("hrs") is { } hrs) p.Add($"Under {N(hrs)} hours");
        var (ccmin, ccmax) = (G("ccmin"), G("ccmax"));
        if (ccmin is not null && ccmax is not null) p.Add($"{ccmin}–{ccmax} cc"); else if (ccmax is not null) p.Add($"Up to {ccmax} cc"); else if (ccmin is not null) p.Add($"{ccmin} cc+");
        if (G("lams") is not null) p.Add("LAMS approved");
        if (G("lic") is { } lic) p.Add(lic == "C" ? "Car licence" : $"{lic} licence or below");
        if (G("berths") is { } berths) p.Add($"Sleeps {berths}+");
        var (lenmin, lenmax) = (G("lenmin"), G("lenmax"));
        if (lenmin is not null && lenmax is not null) p.Add($"{lenmin}–{lenmax} m"); else if (lenmax is not null) p.Add($"Up to {lenmax} m"); else if (lenmin is not null) p.Add($"{lenmin} m+");
        if (G("fuel") is { } fuel) p.Add(Named.Fuels.GetValueOrDefault(fuel) ?? fuel);
        if (G("trans") is { } trans) p.Add(Named.Trans.GetValueOrDefault(trans) ?? trans);
        if (G("drive") is { } drive) p.Add(drive);
        if (G("state") is { } state) p.Add(state);
        if (G("district") is { } district) p.Add(district);
        if (G("near") is { } near) p.Add(NearLine(near, G("within")));
        if (G("pickup") is not null) p.Add("Pick-up available");
        if (G("seller") is { } seller) p.Add(seller == "private" ? "Private sellers" : "Business sellers");
        if (G("cond") is { } cond) p.Add(Named.Conditions.GetValueOrDefault(cond) ?? cond);
        if (G("rego") is { } rego) p.Add(rego == "registered" ? "Registered" : "Unregistered");
        if (G("runs") is not null) p.Add("Starts and drives");
        if (G("inspected") is not null) p.Add("Inspected by a mechanic");
        if (G("wo") is { } wo) p.Add(Named.WriteOffs.GetValueOrDefault(wo) ?? "");
        if (G("safety") is { } safety) p.Add($"Safety rating: {Named.SafetyRatings.GetValueOrDefault(safety) ?? safety}");
        if (G("how") is { } how) p.Add(Named.HowSold.GetValueOrDefault(how) ?? "");
        if (G("sale") is not null) p.Add("In one sale");
        if (G("nores") is not null) p.Add("No reserve");
        if (G("buynow") is not null) p.Add("Buy Now");
        if (G("free") is not null) p.Add("Free shipping");
        if (G("ending") is { } ending) p.Add(Named.Endings.GetValueOrDefault(ending) ?? "Ending soon");
        if (G("grade") is { } grade) p.Add(grade == "A" ? "Grade A" : $"Grade {grade} or better");
        if (G("q") is { } q) p.Add($"“{Search.Reader.PlainWords(q)}”");
        return p;
    }

    /// <summary>
    /// searchHeading() in src/lib/search.ts: the results page's heading, the reference site's way ("Toyota Hilux for sale",
    /// "Trucks for sale"): the make and model, else the words searched for, else the category, else what the order shows.
    /// </summary>
    public static string SearchHeading(IReadOnlyDictionary<string, string> f)
    {
        string? G(string k) => f.TryGetValue(k, out var v) && v.Length > 0 ? v : null;
        var mm = string.Join(' ', new[] { G("make"), G("model") }.Where((x) => x is not null));
        // only new, demonstrators or used says so first (migration 168)
        var cond = G("cond") is { } c && Named.ConditionWords.TryGetValue(c, out var named) ? named : null;
        if (mm.Length > 0) return $"{(cond is null ? "" : cond + " ")}{mm} for sale";
        if (G("q") is { } q) return $"Results for “{Search.Reader.PlainWords(q)}”";
        if (G("cat") is { } cat && Named.Categories.TryGetValue(cat, out var label)) return $"{(cond is null ? label : $"{cond} {char.ToLowerInvariant(label[0])}{label[1..]}")} for sale";
        return G("sort") switch { "ending" => "Closing soon", "newest" => "Just listed", _ => "Everything for sale" };
    }

    /// <summary>
    /// searchChips() in src/lib/search.ts: the filters chosen, as chips to take off one at a time ([key, words]), in the
    /// filters' own order: never the category, the order, what's shown or the words typed.
    /// </summary>
    public static List<(string Key, string Label)> SearchChips(IReadOnlyDictionary<string, string> f) =>
        [.. Search.SearchFilters.Keys.Where((k) => f.TryGetValue(k, out var v) && v.Length > 0 && k is not ("cat" or "sort" or "view" or "q" or "within"))
            .Select((k) => (k, DescribeParts(Chip(f, k)).FirstOrDefault() is { Length: > 0 } words ? words : f[k]))];

    /// <summary>A chip's own filters: itself, and a place to be near with its distance (migration 123).</summary>
    private static Dictionary<string, string> Chip(IReadOnlyDictionary<string, string> f, string k)
    {
        var one = new Dictionary<string, string> { [k] = f[k] };
        if (k == "near" && f.TryGetValue("within", out var within)) one["within"] = within;
        return one;
    }

    /// <summary>nearLine() in src/lib/places.ts: "Within 50 km of Toowoomba, QLD 4350" (50 km when no distance is chosen).</summary>
    public static string NearLine(string near, string? within) =>
        $"Within {(within is not null && Search.SearchFilters.NearWithin.Contains(within) ? within : Search.SearchFilters.NearDefault)} km of {near}";

    /// <summary>kindLabel(): the category's own kinds, else every category's in turn, else the kind as it is.</summary>
    public static string? KindLabel(string? cat, string? kind)
    {
        if (string.IsNullOrEmpty(kind)) return null;
        if (cat is not null && Named.Kinds.TryGetValue(cat, out var own)) return own.GetValueOrDefault(kind) ?? kind;
        foreach (var kinds in Named.Kinds.Values) if (kinds.TryGetValue(kind, out var label)) return label;
        return kind;
    }

    /// <summary>dateLong(): "Friday 18 December", in Brisbane.</summary>
    public static string DateLong(DateTimeOffset? at) =>
        at is { } d ? TimeZoneInfo.ConvertTime(d, Brisbane).ToString("dddd d MMMM", Au) : "–";

    /// <summary>buyerBoughtDirectLine(): what a buyer is told of a purchase from a Buy Now only listing (migration 89), and
    /// how they pay the seller and get it (migration 90: the shipping they chose, if any).</summary>
    public static string BuyerBoughtDirectLine(string title, int quantity, double price, DateTimeOffset? dueAt, string? delivery = null, double? shipping = null, bool arrange = false) =>
        $"You've bought {(quantity > 1 ? $"{quantity} × {title}" : $"the {title}")}. {DirectPayLine(price, dueAt, delivery, shipping, arrange)}";

    /// <summary>buyerWonDirectLine(): the won message for a marketplace sale (the buyer pays the seller): an auction's
    /// winner, its Buy Now or an accepted offer.</summary>
    public static string BuyerWonDirectLine(string title, double price, DateTimeOffset? dueAt, string? delivery = null, double? shipping = null, bool arrange = false) =>
        $"You've won the {title}. {DirectPayLine(price, dueAt, delivery, shipping, arrange)}";

    private static string MoneyAuto(double n) => ErrorWords.Money(n, Js.Round(n * 100) % 100 != 0);

    /// <summary>
    /// directPayLine() in src/lib/shipping.ts (migration 90): how the buyer pays the seller and gets it, by the kind of
    /// delivery they chose (pickup, free, ship, combine, later), or choosing first when they haven't; <paramref name="arrange"/>
    /// for a sale the two arrange between them, with no account to pay into (migration 150).
    /// </summary>
    public static string DirectPayLine(double price, DateTimeOffset? dueAt, string? delivery, double? shipping, bool arrange = false)
    {
        var day = dueAt is null ? " within 3 business days" : $" by {DateLong(dueAt)}";
        var by = arrange ? $", the way you agree with them,{day}" : $" by bank transfer{day}";
        var safe = arrange
            ? "Their name and number are on your purchase page, and only there: get in touch to arrange it. Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else."
            : "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, "
              + "and never asks you to pay anyone else. Check the account name matches the seller's name before you pay.";
        const string sends = "Once the seller confirms the money has arrived, they send it to the address you gave.";
        var p = ErrorWords.Money(price);
        switch (delivery)
        {
            case "pickup":
                return $"Pay the seller {p} directly{by}. {safe} "
                    + (arrange ? "Look it over before you pay: if you can, pay as you pick it up." : "Once the seller confirms the money has arrived, you get the pick-up address.");
            case "free":
                return $"Pay the seller {p} directly{by}: shipping is free. {safe} {sends}";
            case "ship":
                var ship = shipping is { } s && !double.IsNaN(s) ? s : 0;
                return ship != 0
                    ? $"Pay the seller {MoneyAuto(price + ship)} ({p} plus {MoneyAuto(ship)} shipping) directly{by}. {safe} {sends}"
                    : $"Pay the seller {p} directly{by}: shipping is free. {safe} {sends}";
            case "combine":
                // combined shipping (migration 92): sent with their other purchase from the seller
                var combined = shipping is { } cs && !double.IsNaN(cs) ? cs : 0;
                const string sendsWith = "Once the seller confirms the money has arrived, they send it with your other purchase, to the address you gave.";
                return combined != 0
                    ? $"Pay the seller {MoneyAuto(price + combined)} ({p} plus {MoneyAuto(combined)} combined shipping) directly{by}. {safe} {sendsWith}"
                    : $"Pay the seller {p} directly{by}: it's sent with your other purchase, at no extra shipping. {safe} {sendsWith}";
            case "later":
                return $"Pay the seller {p} directly{by}, and the shipping once they send you the cost. {safe} {sends}";
            default:
                return $"First, choose on your purchase page how you'll get it: pick-up, or the seller's shipping. Then pay the seller {p}, plus any shipping, "
                    + $"directly{by}. {safe} "
                    + (arrange ? "If you're picking it up, look it over before you pay." : "Once the seller confirms the money has arrived, you get the pick-up address, or they send it.");
        }
    }

    /// <summary>
    /// safePath() in src/lib/safePath.ts: a path on our own site (a redirect after paying, say), or the fallback. The path
    /// comes back the way browsers read it (new URL(path, our origin), the WHATWG URL standard): dot segments worked out,
    /// and the characters a URL can't hold percent-encoded, as UTF-8.
    /// </summary>
    public static string SafePath(string? next, string fallback = "/account")
    {
        var s = Js.Trim(next ?? "");
        if (!s.StartsWith('/') || s.StartsWith("//", StringComparison.Ordinal) || s.StartsWith("/\\", StringComparison.Ordinal)) return fallback;
        foreach (var ch in s) if (ch < 0x20 || ch == '\\') return fallback;
        var hash = s.IndexOf('#', StringComparison.Ordinal);
        var beforeHash = hash < 0 ? s : s[..hash];
        var q = beforeHash.IndexOf('?', StringComparison.Ordinal);
        var path = q < 0 ? beforeHash : beforeHash[..q];
        var segments = new List<string>();
        var parts = path[1..].Split('/');
        for (var i = 0; i < parts.Length; i++)
        {
            var seg = UrlEncode(parts[i], UrlSet.Path);
            var last = i == parts.Length - 1;
            if (seg is ".." or ".%2e" or ".%2E" or "%2e." or "%2E." || (seg.Length == 6 && seg.Equals("%2e%2e", StringComparison.OrdinalIgnoreCase)))
            {
                if (segments.Count > 0) segments.RemoveAt(segments.Count - 1);
                if (last) segments.Add("");
            }
            else if (seg is "." or "%2e" or "%2E")
            {
                if (last) segments.Add("");
            }
            else segments.Add(seg);
        }
        var query = q < 0 ? "" : beforeHash[(q + 1)..];
        var fragment = hash < 0 ? "" : s[(hash + 1)..];
        return "/" + string.Join('/', segments)
            + (query.Length == 0 ? "" : "?" + UrlEncode(query, UrlSet.SpecialQuery))
            + (fragment.Length == 0 ? "" : "#" + UrlEncode(fragment, UrlSet.Fragment));
    }

    private enum UrlSet { Path, SpecialQuery, Fragment }

    /// <summary>UTF-8 percent-encodes what the set holds (the URL standard's path, special-query and fragment sets).</summary>
    private static string UrlEncode(string s, UrlSet set)
    {
        var sb = new System.Text.StringBuilder(s.Length);
        Span<byte> bytes = stackalloc byte[4];
        foreach (var rune in s.EnumerateRunes())
        {
            var c = rune.Value;
            var encode = c < 0x20 || c > 0x7E || set switch
            {
                UrlSet.Path => c is ' ' or '"' or '#' or '<' or '>' or '?' or '`' or '{' or '}',
                UrlSet.SpecialQuery => c is ' ' or '"' or '#' or '<' or '>' or '\'',
                _ => c is ' ' or '"' or '<' or '>' or '`',
            };
            if (!encode) { sb.Append((char)c); continue; }
            var n = rune.EncodeToUtf8(bytes);
            for (var i = 0; i < n; i++) sb.Append('%').Append(bytes[i].ToString("X2", CultureInfo.InvariantCulture));
        }
        return sb.ToString();
    }

    private static string Grouped(double d) =>
        d == Math.Floor(d) ? d.ToString("#,0", Au) : d.ToString("#,0.###", Au);

    // JavaScript's regular expressions, exactly: \s is JavaScript's white space, \d is 0-9, \b is ASCII, $ is the very end,
    // and the case-blind parts are ASCII only (only ASCII reaches them, or they're written out)
    /// <summary>JavaScript's white space and line terminators (its \s), for a regex character class.</summary>
    internal const string JsSpace = @"\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{2,19}\z")] private static partial Regex MemberName();
    [GeneratedRegex(@"^[0-9._-]+\z")] private static partial Regex OnlyMarks();
    [GeneratedRegex(@"(tyrebiter|admin|staff|support|official|moderator|help)", RegexOptions.IgnoreCase)] private static partial Regex Reserved();
    [GeneratedRegex(@"[^0-9]")] private static partial Regex NotDigits();
    [GeneratedRegex(@"[0-9]{6,}")] private static partial Regex SixDigits();
    [GeneratedRegex("[" + JsSpace + "]+")] private static partial Regex Spaces();
    [GeneratedRegex(@"(@|[Hh][Tt][Tt][Pp][Ss]?://|[Ww][Ww][Ww]\.|\.[Cc][Oo][Mm](?![A-Za-z0-9_])|\.[Aa][Uu](?![A-Za-z0-9_]))")] private static partial Regex Contact();
    [GeneratedRegex("[" + JsSpace + @"().+-]")] private static partial Regex PhoneMarks();
    [GeneratedRegex(@"[0-9]{8,}")] private static partial Regex EightDigits();
}
