using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>An SEO finding (a row of seo_issues): what, where, how bad, and what to do.</summary>
public sealed record SeoIssue(string Key, string Kind, string Target, long? LotId, string Severity, string Message, string? Fix)
{
    public JsonObject ToJson()
    {
        var o = new JsonObject { ["key"] = Key, ["kind"] = Kind, ["target"] = Target };
        if (LotId is { } id) o["lot_id"] = id;
        o["severity"] = Severity;
        o["message"] = Message;
        if (Fix is not null) o["fix"] = Fix;
        return o;
    }
}

/// <summary>A page as the audit fetched it.</summary>
public sealed record PageFetch(int Status, double Ms, string Html, int Bytes);

/// <summary>A Search Console row in our table's shape (seo_search_daily).</summary>
public sealed record GscRow(string Day, string Query, string Page, double Clicks, double Impressions, double Position)
{
    public JsonObject ToJson() => new() { ["day"] = Day, ["query"] = Query, ["page"] = Page, ["clicks"] = Clicks, ["impressions"] = Impressions, ["position"] = Position };
}

/// <summary>
/// The SEO checks (src/lib/seoChecks.ts), word for word: what a live listing lacks to rank (photos, facts, a
/// description), what a page of ours gets wrong the way a search engine reads it, and Search Console's rows in our
/// table's shape. Exported cases hold each to the website's answers.
/// </summary>
public static partial class SeoChecks
{
    // what each category's meter measures (km, hours or none), from the website's own list (Search/shared.json)
    private static readonly Dictionary<string, string> Usage = LoadUsage();

    private static Dictionary<string, string> LoadUsage()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var cats = JsonNode.Parse(stream)!["listItem"]?["categories"]?.AsObject() ?? throw new InvalidOperationException("shared.json has no listItem categories: run api/tools/export-shared.mjs");
        return cats.ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!["usage"]!, StringComparer.Ordinal);
    }

    private static readonly Regex TitleTag = JsRegex.Create(@"<title[^>]*>([^<]*)<\/title>", ignoreCase: true);
    private static readonly Regex DescriptionFirst = JsRegex.Create(@"<meta[^>]+name=""description""[^>]+content=""([^""]*)""", ignoreCase: true);
    private static readonly Regex DescriptionLast = JsRegex.Create(@"<meta[^>]+content=""([^""]*)""[^>]+name=""description""", ignoreCase: true);
    private static readonly Regex Canonical = JsRegex.Create(@"<link[^>]+rel=""canonical""", ignoreCase: true);
    private static readonly Regex NoIndex = JsRegex.Create(@"<meta[^>]+name=""robots""[^>]+content=""[^""]*noindex", ignoreCase: true);
    private static readonly Regex JsonLd = JsRegex.Create(@"application\/ld\+json", ignoreCase: true);
    private static readonly Regex H1 = JsRegex.Create(@"<h1[\s>]", ignoreCase: true);

    /// <summary>lotIssues(): what a live listing lacks, from seo_lot_audit()'s row. In the marketplace the listing is its
    /// seller's, so each fix says what the seller can do from My listings; parts and gear have no year, and there's no
    /// video to add.</summary>
    public static List<SeoIssue> LotIssues(JsonObject l, bool market = false)
    {
        ArgumentNullException.ThrowIfNull(l);
        var id = (long)Js.Number(l["id"]);
        var target = $"lot:{id}";
        var output = new List<SeoIssue>();
        void Add(string kind, string severity, string message, string fix) => output.Add(new($"{kind}:{target}", kind, target, id, severity, message, fix));
        var photos = Js.Number(l["photos"]);
        if (!Js.Truthy(l["cover_path"])) Add("lot_no_photo", "act", "No main photo. It shows as a blank card in search results and Google Images.", market ? "The seller can add photos from My listings." : "Add photos in the vehicle editor.");
        else if (photos < 8) Add("lot_few_photos", "watch", $"Only {Js.NumberToString(photos)} photo{(photos == 1 ? "" : "s")}. Listings with 8 or more get more clicks and more bids.", market ? "The seller can add more from My listings: every side, close-ups and any damage." : "Add photos of every side, the interior, the dash and any damage.");
        var make = Js.Truthy(l["make"]) ? Js.String(l["make"]) : null;
        var model = Js.Truthy(l["model"]) ? Js.String(l["model"]) : null;
        var category = Js.Truthy(l["category"]) ? Js.String(l["category"]) : null;
        var parts = market && category is not null && ListItem.IsParts(category);
        if (!parts && (!Js.Truthy(l["year"]) || make is null || model is null))
        {
            var missing = new List<string>();
            if (!Js.Truthy(l["year"])) missing.Add("year");
            if (make is null) missing.Add("make");
            if (model is null) missing.Add("model");
            Add("lot_missing_facts", "watch", $"Missing {string.Join(", ", missing)}. Search engines can't match it to searches like \"{make ?? "Toyota"} {model ?? "HiLux"}\".", market ? "The seller can fill in the year, make and model from My listings, until the first bid." : "Fill in year, make and model.");
        }
        var take = Js.Number(l["take_len"]);
        if (take < 200) Add("lot_short_description", "watch", $"Description is {(Js.Truthy(l["take_len"]) ? $"only {Js.NumberToString(take)} characters" : "empty")}. Pages with a real description rank better and convert better.", market ? "The seller can add 2 to 4 sentences from My listings, until the first bid: history, condition, what it's good for." : "Write 2 to 4 sentences: history, condition, what it's good for.");
        var usage = category is not null && Usage.TryGetValue(category, out var u) ? u : null;
        if (usage == "km" && l["odometer"] is null) Add("lot_no_odometer", "info", "No odometer reading, so it can't appear in kilometre searches or in Google's vehicle details.", market ? "The seller can add the odometer reading from My listings, until the first bid." : "Add the odometer reading.");
        if (make is not null && !Js.Lower(Js.String(l["title"])).Contains(Js.Lower(make), StringComparison.Ordinal)) Add("lot_title_no_make", "info", $"The title doesn't mention {make}. People search by make and model.", market ? "The seller can start the title with the year, make and model, from My listings until the first bid." : "Start the title with the year, make and model.");
        if (!market && !Js.Truthy(l["videos"])) Add("lot_no_video", "info", "No walkaround video. Videos keep buyers on the page longer.", "Add a short walkaround video.");
        return output;
    }

    /// <summary>pageIssues(): a page of ours as a search engine reads it (status, speed, title, description, canonical, robots, structured data, headings, size).</summary>
    public static List<SeoIssue> PageIssues(string path, PageFetch res, bool indexable, bool structured)
    {
        ArgumentNullException.ThrowIfNull(res);
        var output = new List<SeoIssue>();
        void Add(string kind, string severity, string message, string fix) => output.Add(new($"{kind}:{path}", kind, path, null, severity, message, fix));
        if (res.Status != 200)
        {
            Add("page_status", "act", $"Returned {(res.Status != 0 ? res.Status.ToString(System.Globalization.CultureInfo.InvariantCulture) : "no response")}.", "Open the page and check it works; check the deploy and the logs.");
            return output;
        }
        var h = res.Html;
        var titleMatch = TitleTag.Match(h);
        var title = titleMatch.Success ? Js.Trim(titleMatch.Groups[1].Value) : "";
        var descMatch = DescriptionFirst.Match(h);
        var desc = descMatch.Success && descMatch.Groups[1].Value.Length > 0 ? descMatch.Groups[1].Value : DescriptionLast.Match(h) is { Success: true } d ? d.Groups[1].Value : "";
        var canonical = Canonical.IsMatch(h);
        var noindex = NoIndex.IsMatch(h);
        var ld = JsonLd.Count(h);
        var h1 = H1.Count(h);
        if (res.Ms > 2500) Add("page_slow", "watch", $"Took {Js.ToFixed(res.Ms / 1000, 1)} s to load. Google ranks slow pages lower, and people leave.", "Check the hosting region and the database; look for slow queries on this page.");
        if (title.Length == 0) Add("page_no_title", "act", "No page title.", "Give the page a title.");
        else if (title.Length > 75 || title.Length < 15) Add("page_title_length", "info", $"Title is {title.Length} characters (\"{Js.Cut(title, 80)}\"). Google shows about 60.", "Keep titles between 30 and 65 characters, most important words first.");
        if (desc.Length == 0) Add("page_no_description", "watch", "No meta description, so Google picks any text from the page.", "Add a description.");
        else if (desc.Length > 170 || desc.Length < 60) Add("page_description_length", "info", $"Description is {desc.Length} characters. Google shows about 155.", "Keep descriptions between 70 and 160 characters.");
        if (indexable && !canonical) Add("page_no_canonical", "watch", "No canonical link, so copies with tracking codes can split the page's ranking.", "Give the page its canonical address: its own address, without tracking codes.");
        if (indexable && noindex) Add("page_noindex", "act", "Tells search engines not to index it.", "Remove the noindex unless the page is meant to be hidden.");
        if (structured && ld == 0) Add("page_no_structured_data", "watch", "No structured data, so it can't show rich results.", "Add the structured data (JSON-LD) for this kind of page.");
        if (h1 != 1) Add("page_h1", "info", $"Has {h1} main headings (h1). One is best.", "Use one h1 per page.");
        if (res.Bytes > 600_000) Add("page_heavy", "info", $"The HTML is {Js.NumberToString(Js.Round(res.Bytes / 1024.0))} KB.", "Load less on the first render (lazy-load lists and images).");
        return output;
    }

    /// <summary>
    /// gscRows(): Search Console's [date, query, page] rows in our table's shape. Two that come out the same (a long query
    /// or page cut to 300 characters, one page on http and https) become one: clicks and views added, the position of the
    /// one seen more.
    /// </summary>
    public static List<GscRow> GscRows(JsonArray? rows)
    {
        var output = new List<GscRow>();
        var at = new Dictionary<(string, string, string), int>();
        foreach (var r in rows ?? [])
        {
            if (r is not JsonObject o || o["keys"] is not JsonArray keys || keys.Count != 3) continue;
            var day = Js.String(keys[0]);
            var query = Js.Cut(Js.String(keys[1]), 300);
            var page = Js.Cut(HostPart().Replace(Js.String(keys[2]), "", 1), 300);
            if (page.Length == 0) page = "/";
            double Num(string k) => o[k] is { } v && Js.Truthy(v) ? Js.Number(v) : 0;
            var row = new GscRow(day, query, page, Js.Round(Num("clicks")), Js.Round(Num("impressions")), Js.Round(Num("position") * 100) / 100);
            if (!at.TryGetValue((day, query, page), out var i))
            {
                at[(day, query, page)] = output.Count;
                output.Add(row);
                continue;
            }
            var was = output[i];
            output[i] = was with
            {
                Clicks = was.Clicks + row.Clicks, Impressions = was.Impressions + row.Impressions,
                Position = row.Impressions > was.Impressions ? row.Position : was.Position,
            };
        }
        return output;
    }

    /// <summary>expectedCtr() (src/lib/seo.ts): the share of people who usually click a result at a position on Google.</summary>
    public static double ExpectedCtr(double position)
    {
        double[] curve = [0.28, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.035, 0.03, 0.025];
        if (position < 1) return curve[0];
        if (position <= 10) return curve[(int)Js.Round(position) - 1];
        return 0.01;
    }

    [GeneratedRegex(@"^https?://[^/]+")]
    private static partial Regex HostPart();
}
