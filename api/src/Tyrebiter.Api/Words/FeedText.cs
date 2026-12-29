using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A publisher's feed, read (migration 168; register section 122): RSS 2.0, Atom or JSON Feed, whichever they have, as the
/// pieces in it. Only what's there: its name for each piece (so one we have isn't added twice), its title, where it is on
/// their site, who wrote it, when, what they file it under, a picture and the piece itself.
/// </summary>
public static partial class FeedText
{
    public sealed record Item(string Guid, string Title, string? Link, string? Author, DateTimeOffset? At, DateTimeOffset? Changed, string[] Filed, string Summary, string Html, string? Picture);

    /// <summary>What went wrong, in words for our own team.</summary>
    public sealed class NotAFeedException(string message) : Exception(message);

    /// <summary>The most pieces taken from one reading.</summary>
    public const int ItemsMax = 60;

    public static List<Item> Read(byte[] bytes)
    {
        ReadOnlySpan<byte> all = bytes;
        var start = all.TrimStart<byte>([0xEF, 0xBB, 0xBF, (byte)' ', (byte)'\n', (byte)'\r', (byte)'\t']);
        if (start.Length == 0) throw new NotAFeedException("Their feed came back empty.");
        try
        {
            return start[0] == (byte)'{' ? Json(JsonNode.Parse(start) as JsonObject) : Xml(bytes);
        }
        catch (Exception e) when (e is XmlException or JsonException)
        {
            throw new NotAFeedException("What's at that address isn't a feed we can read (RSS, Atom or JSON Feed).");
        }
    }

    private static readonly XNamespace Content = "http://purl.org/rss/1.0/modules/content/", Dc = "http://purl.org/dc/elements/1.1/", Media = "http://search.yahoo.com/mrss/", Atom = "http://www.w3.org/2005/Atom";

    private static List<Item> Xml(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes, writable: false);
        // never what's outside it (an address or a file it names), and never one that swells as it's read
        using var reader = XmlReader.Create(stream, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 20_000_000, IgnoreComments = true });
        var root = XDocument.Load(reader).Root!;
        if (root.Name == Atom + "feed") return [.. root.Elements(Atom + "entry").Take(ItemsMax).Select(Entry).OfType<Item>()];
        if (root.Name.LocalName == "rss" && root.Element("channel") is { } channel) return [.. channel.Elements("item").Take(ItemsMax).Select(Rss).OfType<Item>()];
        throw new NotAFeedException("What's at that address isn't a feed we can read (RSS, Atom or JSON Feed).");
    }

    private static Item? Rss(XElement x)
    {
        string? T(XName name) => x.Element(name)?.Value.Trim() is { Length: > 0 } v ? v : null;
        var link = Https(T("link"));
        var guid = T("guid") ?? T("link");
        var title = Title(T("title"));
        if (guid is null || title.Length == 0) return null;
        var html = T(Content + "encoded") ?? T("description") ?? "";
        var pictures = x.Elements(Media + "content").Concat(x.Elements(Media + "group").Elements(Media + "content"))
            .Where((m) => (string?)m.Attribute("medium") == "image" || ((string?)m.Attribute("type"))?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true || Picture().IsMatch((string?)m.Attribute("url") ?? ""))
            .Concat(x.Elements("enclosure").Where((m) => ((string?)m.Attribute("type"))?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true))
            .Concat(x.Elements(Media + "thumbnail")).Select((m) => Https((string?)m.Attribute("url")));
        return new(guid, title, link, Words(T(Dc + "creator") ?? T("author")) is { Length: > 0 } by && !by.Contains('@') ? by : null, When(T("pubDate") ?? T(Dc + "date")), When(T(Atom + "updated")),
            [.. x.Elements("category").Select((c) => Words(c.Value)).Where((c) => c.Length > 0)], Summary(T("description")), html, pictures.FirstOrDefault((p) => p is not null));
    }

    private static Item? Entry(XElement x)
    {
        string? T(string name) => x.Element(Atom + name)?.Value.Trim() is { Length: > 0 } v ? v : null;
        var link = Https((string?)(x.Elements(Atom + "link").FirstOrDefault((l) => (string?)l.Attribute("rel") is null or "alternate"))?.Attribute("href"));
        var guid = T("id") ?? link;
        var title = Title(T("title"));
        if (guid is null || title.Length == 0) return null;
        var content = x.Element(Atom + "content");
        var html = content is null ? T("summary") ?? "" : (string?)content.Attribute("type") == "xhtml" ? string.Concat(content.Nodes()) : content.Value;
        var picture = x.Elements(Atom + "link").Where((l) => (string?)l.Attribute("rel") == "enclosure" && ((string?)l.Attribute("type"))?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true)
            .Select((l) => Https((string?)l.Attribute("href"))).Concat(x.Descendants(Media + "thumbnail").Concat(x.Descendants(Media + "content")).Select((m) => Https((string?)m.Attribute("url")))).FirstOrDefault((p) => p is not null);
        return new(guid, title, link, Words(x.Element(Atom + "author")?.Element(Atom + "name")?.Value) is { Length: > 0 } by ? by : null, When(T("published") ?? T("updated")), When(T("updated")),
            [.. x.Elements(Atom + "category").Select((c) => Words((string?)c.Attribute("label") ?? (string?)c.Attribute("term"))).Where((c) => c.Length > 0)], Summary(T("summary")), html, picture);
    }

    private static List<Item> Json(JsonObject? feed)
    {
        if (feed?["items"] is not JsonArray items) throw new NotAFeedException("What's at that address isn't a feed we can read (RSS, Atom or JSON Feed).");
        static string? S(JsonNode? n) => n is JsonValue v && v.GetValueKind() is JsonValueKind.String or JsonValueKind.Number ? n!.ToString().Trim() is { Length: > 0 } s ? s : null : null;
        var out_ = new List<Item>();
        foreach (var x in items.OfType<JsonObject>().Take(ItemsMax))
        {
            var link = Https(S(x["url"]));
            var title = Title(S(x["title"]));
            if ((S(x["id"]) ?? link) is not { } guid || title.Length == 0) continue;
            var by = S((x["authors"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault()?["name"]) ?? S((x["author"] as JsonObject)?["name"]);
            out_.Add(new(guid, title, link, by, When(S(x["date_published"])), When(S(x["date_modified"])), [.. (x["tags"] as JsonArray ?? []).Select(S).OfType<string>()], Summary(S(x["summary"])),
                S(x["content_html"]) ?? WebUtility.HtmlEncode(S(x["content_text"]) ?? "").Replace("\n\n", "<p>"), Https(S(x["image"])) ?? Https(S(x["banner_image"]))));
        }
        return out_;
    }

    private static string? Https(string? url) => url?.Length <= 1000 && Uri.TryCreate(url.Trim(), UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps && u.Host.Contains('.') ? u.AbsoluteUri : null;

    /// <summary>What a piece is called: longer than any title is, and it isn't one.</summary>
    private static string Title(string? s) => Words(s) is { Length: <= 300 } t ? t : "";

    [GeneratedRegex(@"\.(?:jpe?g|png|webp)(?:\?|\z)", RegexOptions.IgnoreCase)]
    private static partial Regex Picture();

    [GeneratedRegex(@"<[^<>]*>")]
    private static partial Regex Tag();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>A name or a title as words: a feed can write its marks twice over ("&amp;amp;#8217;").</summary>
    private static string Words(string? s) => Spaces().Replace(WebUtility.HtmlDecode(WebUtility.HtmlDecode(Tag().Replace(s ?? "", " "))), " ").Trim();

    [GeneratedRegex(@"\s*(?:The post .{1,300} (?:appeared first|first appeared) on .{1,120}|(?:Continue reading|Read more).{0,200})\z", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex Trailer();

    /// <summary>What it's about in a line or two: up to 300 characters, cut between words.</summary>
    private static string Summary(string? s)
    {
        var words = Trailer().Replace(Words(s), "").Replace("[…]", "…").Replace("[...]", "…").Trim();
        if (words.Length <= 300) return words;
        var cut = words[..299];
        return cut[..Math.Max(cut.LastIndexOf(' '), 200)].TrimEnd(' ', ',', ';', ':', '.') + "…";
    }

    /// <summary>When, as a feed writes it: an ISO date, or "Tue, 29 Dec 2026 03:00:00 +1100" (or GMT, or our own zones' names).</summary>
    public static DateTimeOffset? When(string? s)
    {
        var t = (s ?? "").Trim();
        if (t.Length == 0) return null;
        t = Zone().Replace(t, (m) => " " + m.Groups[1].Value.ToUpperInvariant() switch { "AEDT" => "+11:00", "ACDT" => "+10:30", "AEST" => "+10:00", "ACST" => "+09:30", "AWST" => "+08:00", "NZDT" => "+13:00", "NZST" => "+12:00", _ => "+00:00" });
        t = Offset().Replace(t, " $1:$2");
        return DateTimeOffset.TryParse(t, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at.ToUniversalTime() : null;
    }

    [GeneratedRegex(@"\s+(AEDT|ACDT|AEST|ACST|AWST|NZDT|NZST|GMT|UTC?|Z)\z", RegexOptions.IgnoreCase)]
    private static partial Regex Zone();

    [GeneratedRegex(@"\s*([+-]\d{2})(\d{2})\z")]
    private static partial Regex Offset();

    /// <summary>
    /// Which section it goes in: where our team said this publisher's go, or by what the publisher files it under and calls
    /// it: a review, a feature (a comparison, a road trip), else news.
    /// </summary>
    public static string Section(string choice, Item x)
    {
        if (choice is "reviews" or "news" or "features") return choice;
        var filed = string.Join(" | ", x.Filed);
        if (Review().IsMatch(filed) || Review().IsMatch(x.Title)) return "reviews";
        return Feature().IsMatch(filed) || Feature().IsMatch(x.Title) ? "features" : "news";
    }

    [GeneratedRegex(@"\b(?:reviews?|road tests?|first drives?|launch reviews?)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Review();

    [GeneratedRegex(@"\b(?:features?|comparisons?|compared|opinion|road trips?|long-term|buyer'?s guide)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Feature();

    /// <summary>Whether it says somebody paid for it: one of us reads it first, whatever was agreed.</summary>
    public static bool Paid(Item x) => x.Filed.Append(x.Title).Append(x.Author ?? "").Any((s) => Sponsored().IsMatch(s));

    [GeneratedRegex(@"\b(?:sponsored|advertorial|advertisement|promoted|partner content|paid (?:content|post|partnership)|brand(?:ed)? content|in partnership with|presented by|brought to you by)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Sponsored();
}
