using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// What an article is made of (migration 168; src/lib/articles.ts, ArticleBlock): headings, paragraphs, lists, quotes, notes,
/// pictures, tables and YouTube videos, each a small piece of JSON. Our own team types a light kind of Markdown
/// (<see cref="Typed"/>); a publisher's feed sends HTML (<see cref="Html"/>). Either way what's kept is words and addresses,
/// never markup, so nothing anyone sends us can run on our pages or in the apps: anything that isn't one of these is left out.
/// </summary>
public static partial class ArticleText
{
    /// <summary>The blocks, how many words are in them, and what's wrong in our own team's words (nothing for a feed's).</summary>
    public sealed record Reading(JsonArray Blocks, int Words, List<string> Problems);

    /// <summary>The most a piece holds, and a table in it.</summary>
    public const int BlocksMax = 400, ColumnsMax = 8, RowsMax = 60;

    /// <summary>A picture of ours: the folder's own name for it, which says how big it is, so its place is kept while it loads.</summary>
    [GeneratedRegex(@"\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-([1-9]\d{1,3})x([1-9]\d{1,3}))?\.jpg\z")]
    public static partial Regex PicturePath();

    // ---------------------------------------------------------------------------------------------------------------
    // Our own team's: ## and ### headings, - and 1. lists, > quotes, "Good to know:" notes, | tables |, a picture or a
    // YouTube link on a line of its own, and in the words **bold**, *leaning* and [a link](/help or https://…)
    // ---------------------------------------------------------------------------------------------------------------
    [GeneratedRegex(@"\A!\[([^\]]*)\]\((?:articles/)?([^)\s]+)(?:\s+""([^""]*)"")?\)\z")]
    private static partial Regex PictureLine();

    [GeneratedRegex(@"\A(https?://\S+)(?:\s+(.+))?\z")]
    private static partial Regex LinkLine();

    [GeneratedRegex(@"\A(\d{1,2})[.)]\s+(.+)\z")]
    private static partial Regex Numbered();

    [GeneratedRegex(@"\A\|?[\s:|-]+\|?\z")]
    private static partial Regex TableRule();

    [GeneratedRegex(@"\*\*(.+?)\*\*|\*([^\s*](?:[^*]*[^\s*])?)\*|\[([^\[\]]+)\]\(([^)\s\[\]]+)\)")]
    private static partial Regex Inline();

    /// <summary>What our team typed, as blocks. A problem is a sentence they can act on; what's readable is still read.</summary>
    public static Reading Typed(string? source)
    {
        var b = new Builder();
        var problems = new List<string>();
        var lines = (source ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var words = new List<string>();
        void Paragraph()
        {
            if (words.Count == 0) return;
            var text = string.Join(' ', words);
            words.Clear();
            const string note = "Good to know:";
            if (text.StartsWith(note, StringComparison.OrdinalIgnoreCase)) b.Runs("note", Runs(Sentence(text[note.Length..].Trim()), problems));
            else b.Runs("p", Runs(text, problems));
        }
        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i].Trim();
            if (line.Length == 0) { Paragraph(); continue; }
            if (line.StartsWith('#'))
            {
                Paragraph();
                var level = line.TakeWhile((c) => c == '#').Count();
                b.Heading(level <= 2 ? "h2" : "h3", Plain(Runs(line[level..].Trim(), problems)));
                continue;
            }
            if (PictureLine().Match(line) is { Success: true } picture)
            {
                Paragraph();
                var path = picture.Groups[2].Value;
                var ours = PicturePath().Match(path);
                if (!ours.Success) problems.Add($"Add this picture with the button, so it's kept here: {Short(path)}");
                else if (picture.Groups[1].Value.Trim().Length == 0) problems.Add("Say what each picture shows, in the square brackets: it's read out to people who can't see it.");
                else b.Picture(Named(path, ours), picture.Groups[1].Value, null, picture.Groups[3].Value);
                continue;
            }
            if (LinkLine().Match(line) is { Success: true } link && ListingVideo.YouTubeId(link.Groups[1].Value) is { } video)
            {
                Paragraph();
                b.Video(video, link.Groups[2].Value);
                continue;
            }
            if (line.StartsWith("- ", StringComparison.Ordinal) || line.StartsWith("* ", StringComparison.Ordinal) || Numbered().IsMatch(line))
            {
                Paragraph();
                var numbered = Numbered().IsMatch(line);
                var items = new List<JsonArray>();
                for (; i < lines.Length; i++)
                {
                    var item = lines[i].Trim();
                    var own = numbered ? Numbered().Match(item) is { Success: true } m ? m.Groups[2].Value : null
                        : item.StartsWith("- ", StringComparison.Ordinal) || item.StartsWith("* ", StringComparison.Ordinal) ? item[2..] : null;
                    if (own is null) { i--; break; }
                    items.Add(Runs(own.Trim(), problems));
                }
                b.List(numbered ? "ol" : "ul", items);
                continue;
            }
            if (line.StartsWith('>'))
            {
                Paragraph();
                var quote = new List<string>();
                for (; i < lines.Length && lines[i].Trim().StartsWith('>'); i++) quote.Add(lines[i].Trim()[1..].Trim());
                i--;
                b.Runs("quote", Runs(string.Join(' ', quote.Where((q) => q.Length > 0)), problems));
                continue;
            }
            if (line.StartsWith('|'))
            {
                Paragraph();
                var rows = new List<List<string>>();
                for (; i < lines.Length && lines[i].Trim().StartsWith('|'); i++)
                {
                    var row = lines[i].Trim();
                    if (rows.Count == 1 && TableRule().IsMatch(row)) continue;
                    rows.Add([.. row.Trim('|').Split('|').Select((c) => Plain(Runs(c.Trim(), problems)))]);
                }
                i--;
                b.Table(rows);
                continue;
            }
            words.Add(line);
        }
        Paragraph();
        if (b.Blocks.Count > BlocksMax) problems.Add($"It's too long: up to {BlocksMax} headings, paragraphs, lists and pictures.");
        return new(b.Blocks, b.Words, problems);
    }

    private static string Short(string s) => s.Length > 60 ? s[..60] + "…" : s;

    /// <summary>A line's words, in stretches: plain, bold, leaning, or a link.</summary>
    private static JsonArray Runs(string text, List<string> problems)
    {
        var runs = new JsonArray();
        var at = 0;
        foreach (Match m in Inline().Matches(text))
        {
            Add(runs, text[at..m.Index]);
            at = m.Index + m.Length;
            if (m.Groups[1].Success) Add(runs, m.Groups[1].Value, bold: true);
            else if (m.Groups[2].Success) Add(runs, m.Groups[2].Value, italic: true);
            else if (Link(m.Groups[4].Value, null) is { } href) Add(runs, m.Groups[3].Value, href: href);
            else { problems.Add($"A link goes to one of our own pages (/help) or an address starting with https://, not {Short(m.Groups[4].Value)}"); Add(runs, m.Groups[3].Value); }
        }
        Add(runs, text[at..]);
        return runs;
    }

    // ---------------------------------------------------------------------------------------------------------------
    // A publisher's HTML
    // ---------------------------------------------------------------------------------------------------------------
    private static readonly HashSet<string> Left = new(StringComparer.OrdinalIgnoreCase)
    {
        "script", "style", "noscript", "template", "form", "input", "button", "select", "textarea", "svg", "canvas", "object", "embed", "audio", "nav", "footer", "head", "title", "link", "meta", "hr",
    };
    private static readonly HashSet<string> Boxes = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "div", "section", "article", "main", "aside", "header", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "figure", "table", "img", "picture", "iframe", "video", "pre", "dl", "dt", "dd", "center",
        "details", "summary", "address",
    };

    /// <summary>The longest a piece's HTML can be: a long one is a fifth of it.</summary>
    public const int HtmlMax = 1_000_000;

    /// <summary>
    /// A piece as blocks, its own addresses made whole from <paramref name="page"/>. A picture keeps its address in "src",
    /// for whoever reads the feed to fetch (ArticleFeeds): it's never shown from there. One that's far too long isn't read.
    /// </summary>
    public static Reading Html(string? html, Uri page)
    {
        var b = new Builder();
        if (html?.Length > HtmlMax) return new(b.Blocks, 0, []);
        var doc = new HtmlParser().ParseDocument(html ?? "");
        if (doc.Body is { } body) Walk(body, b, page, 0);
        while (b.Blocks.Count > BlocksMax) b.Blocks.RemoveAt(b.Blocks.Count - 1);
        return new(b.Blocks, b.Words, []);
    }

    private static void Walk(IElement box, Builder b, Uri page, int depth)
    {
        if (depth > 40) return;
        var words = new JsonArray();
        void Paragraph(string kind = "p") { b.Runs(kind, words); words = []; }
        foreach (var node in box.ChildNodes)
        {
            if (node is IText t) { Add(words, t.Data); continue; }
            if (node is not IElement e || Left.Contains(e.LocalName)) continue;
            if (e.LocalName is "br") { Add(words, " "); continue; }
            if (!Boxes.Contains(e.LocalName) && !e.QuerySelectorAll("*").Any((x) => Boxes.Contains(x.LocalName))) { Collect(e, words, page, false, false, null); continue; }
            Paragraph();
            switch (e.LocalName)
            {
                case "h1" or "h2": b.Heading("h2", e.TextContent); break;
                case "h3" or "h4" or "h5" or "h6": b.Heading("h3", e.TextContent); break;
                case "ul" or "ol":
                    var items = new List<JsonArray>();
                    Items(e, items, page, 0);
                    b.List(e.LocalName, items);
                    foreach (var img in e.QuerySelectorAll("img")) Picture(img, null, b, page);
                    break;
                case "blockquote":
                    var quote = new JsonArray();
                    Collect(e, quote, page, false, false, null);
                    b.Runs("quote", quote);
                    break;
                case "figure":
                    if (e.QuerySelector("table") is { } inside) Table(inside, b);
                    else if (e.QuerySelector("iframe") is { } frame) Frame(frame, b);
                    else foreach (var img in e.QuerySelectorAll("img")) Picture(img, e.QuerySelector("figcaption")?.TextContent, b, page);
                    break;
                case "table": Table(e, b); break;
                case "img": Picture(e, null, b, page); break;
                case "iframe": Frame(e, b); break;
                case "video": break;
                default: Walk(e, b, page, depth + 1); break;
            }
        }
        Paragraph();
    }

    /// <summary>A list's items, one after another: one inside another's comes after it.</summary>
    private static void Items(IElement list, List<JsonArray> items, Uri page, int depth)
    {
        foreach (var li in list.Children.Where((x) => x.LocalName == "li"))
        {
            var words = new JsonArray();
            foreach (var node in li.ChildNodes)
            {
                if (node is IText t) Add(words, t.Data);
                else if (node is IElement e && e.LocalName is not ("ul" or "ol") && !Left.Contains(e.LocalName)) { Collect(e, words, page, false, false, null); if (Boxes.Contains(e.LocalName)) Add(words, " "); }
            }
            items.Add(words);
            if (depth < 4) foreach (var inner in li.Children.Where((x) => x.LocalName is "ul" or "ol")) Items(inner, items, page, depth + 1);
        }
    }

    /// <summary>The words inside something, with what's bold, leaning or a link (the parser never puts more than 512 tags inside each other).</summary>
    private static void Collect(INode node, JsonArray runs, Uri page, bool bold, bool italic, string? href)
    {
        if (node is IText t) { Add(runs, t.Data, bold, italic, href); return; }
        if (node is not IElement e || Left.Contains(e.LocalName)) return;
        if (e.LocalName == "br") { Add(runs, " ", bold, italic, href); return; }
        bold |= e.LocalName is "b" or "strong";
        italic |= e.LocalName is "i" or "em" or "cite";
        if (e.LocalName == "a") href = Link(e.GetAttribute("href"), page) ?? href;
        foreach (var child in e.ChildNodes) Collect(child, runs, page, bold, italic, href);
        if (e.LocalName is "p" or "div" or "li") Add(runs, " ", bold, italic, null);
    }

    private static void Table(IElement table, Builder b) =>
        b.Table([.. table.QuerySelectorAll("tr").Take(RowsMax + 1).Select((r) => r.Children.Where((c) => c.LocalName is "td" or "th").Select((c) => c.TextContent).ToList())]);

    private static void Frame(IElement frame, Builder b)
    {
        if (ListingVideo.YouTubeId(frame.GetAttribute("src") ?? frame.GetAttribute("data-src") ?? "") is { } id) b.Video(id, frame.GetAttribute("title") ?? "");
    }

    private static readonly string[] Addresses = ["data-src", "data-lazy-src", "data-original", "src"];

    private static void Picture(IElement img, string? caption, Builder b, Uri page)
    {
        // a picture that loads late keeps its real address beside a blank one
        var src = Addresses.Select(img.GetAttribute).FirstOrDefault((x) => Link(x, page) is not null);
        if (Link(src, page) is { } address) b.Picture(new JsonObject { ["src"] = address }, img.GetAttribute("alt") ?? "", caption, null);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Both
    // ---------------------------------------------------------------------------------------------------------------
    /// <summary>
    /// Where a link goes: one of our own pages ("/help#h-buying"), or an https:// address on another site; null for
    /// anything else (javascript:, data:, http://). A publisher's own is made whole from its page.
    /// </summary>
    public static string? Link(string? href, Uri? page)
    {
        var h = (href ?? "").Trim();
        if (h.Length is 0 or > 1000) return null;
        if (page is null)
        {
            if (h.StartsWith('/') && !h.StartsWith("//", StringComparison.Ordinal) && !h.Contains('\\')) return h;
            return Uri.TryCreate(h, UriKind.Absolute, out var a) && a.Scheme == Uri.UriSchemeHttps && a.Host.Contains('.') && a.UserInfo.Length == 0 ? a.AbsoluteUri : null;
        }
        if (h.StartsWith('#') || !Uri.TryCreate(page, h, out var u) || u.Host.Length == 0 || !u.Host.Contains('.') || u.UserInfo.Length > 0) return null;
        return u.Scheme == Uri.UriSchemeHttps ? u.AbsoluteUri : null;
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"[\p{Cc}\p{Cf}\p{Co}\p{Cs}]")]
    private static partial Regex Hidden();

    private static string Tidy(string s) => Spaces().Replace(Hidden().Replace(Spaces().Replace(s, " "), ""), " ");

    /// <summary>A stretch added: joined to the one before when it's the same kind, one space between, never two.</summary>
    private static void Add(JsonArray runs, string text, bool bold = false, bool italic = false, string? href = null)
    {
        text = Tidy(text);
        if (text.Length == 0) return;
        var last = runs.Count > 0 ? runs[^1]!.AsObject() : null;
        if (text.StartsWith(' ') && (last is null || ((string)last["text"]!).EndsWith(' '))) text = text.TrimStart();
        if (text.Length == 0) return;
        if (last is not null && ((bool?)last["bold"] ?? false) == bold && ((bool?)last["italic"] ?? false) == italic && (string?)last["href"] == href) { last["text"] = (string)last["text"]! + text; return; }
        var run = new JsonObject { ["text"] = text };
        if (bold) run["bold"] = true;
        if (italic) run["italic"] = true;
        if (href is not null) run["href"] = href;
        runs.Add((JsonNode)run);
    }

    private static JsonObject Named(string path, Match ours)
    {
        var p = new JsonObject { ["path"] = path };
        if (ours.Groups[1].Success)
        {
            p["w"] = int.Parse(ours.Groups[1].Value, CultureInfo.InvariantCulture);
            p["h"] = int.Parse(ours.Groups[2].Value, CultureInfo.InvariantCulture);
        }
        return p;
    }

    /// <summary>A note reads as a sentence of its own once its label's gone.</summary>
    private static string Sentence(string s)
    {
        var i = s.AsSpan().IndexOfAnyExcept("*[ ");
        return i < 0 ? s : $"{s[..i]}{char.ToUpperInvariant(s[i])}{s[(i + 1)..]}";
    }

    /// <summary>The words alone.</summary>
    public static string Plain(JsonArray runs) => string.Concat(runs.Select((r) => (string)r!["text"]!)).Trim();

    private static int Count(string s) => s.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;

    /// <summary>The blocks as they're made, each heading with a name of its own to link to, and the words counted.</summary>
    private sealed class Builder
    {
        private readonly HashSet<string> ids = new(StringComparer.Ordinal);

        public JsonArray Blocks { get; } = [];

        public int Words { get; private set; }

        public void Heading(string kind, string text)
        {
            text = Tidy(text).Trim();
            if (text.Length == 0) return;
            var id = Id(text);
            for (var (n, name) = (2, id); !ids.Add(id); n++) id = $"{name}-{n}";
            Words += Count(text);
            Blocks.Add((JsonNode)new JsonObject { ["t"] = kind, ["text"] = text, ["id"] = id });
        }

        public void Runs(string kind, JsonArray runs)
        {
            if (runs.Count > 0 && runs[^1] is JsonObject last)
            {
                last["text"] = ((string)last["text"]!).TrimEnd();
                if (((string)last["text"]!).Length == 0) runs.RemoveAt(runs.Count - 1);
            }
            var text = Plain(runs);
            if (text.Length == 0) return;
            Words += Count(text);
            Blocks.Add((JsonNode)new JsonObject { ["t"] = kind, ["runs"] = runs });
        }

        public void List(string kind, List<JsonArray> items)
        {
            var kept = new JsonArray();
            foreach (var item in items)
            {
                var text = Plain(item);
                if (text.Length == 0) continue;
                if (item[^1] is JsonObject last) last["text"] = ((string)last["text"]!).TrimEnd();
                Words += Count(text);
                kept.Add((JsonNode)item);
            }
            if (kept.Count > 0) Blocks.Add((JsonNode)new JsonObject { ["t"] = kind, ["items"] = kept });
        }

        public void Table(List<List<string>> rows)
        {
            rows = [.. rows.Select((r) => r.Take(ColumnsMax).Select((c) => Tidy(c).Trim()).ToList()).Where((r) => r.Any((c) => c.Length > 0)).Take(RowsMax + 1)];
            if (rows.Count < 2 || rows.Max((r) => r.Count) < 2) return;
            var wide = rows.Max((r) => r.Count);
            JsonArray Row(List<string> r) => new([.. Enumerable.Range(0, wide).Select((i) => (JsonNode)JsonValue.Create(i < r.Count ? r[i] : ""))]);
            Words += rows.Sum((r) => r.Sum(Count));
            Blocks.Add((JsonNode)new JsonObject { ["t"] = "table", ["head"] = Row(rows[0]), ["rows"] = new JsonArray([.. rows.Skip(1).Select((r) => (JsonNode)Row(r))]) });
        }

        public void Video(string id, string title) => Blocks.Add((JsonNode)new JsonObject { ["t"] = "video", ["id"] = id, ["title"] = Cut(Tidy(title).Trim(), 140) });

        public void Picture(JsonObject from, string alt, string? caption, string? credit)
        {
            from["t"] = "img";
            from["alt"] = Cut(Tidy(alt).Trim(), 300);
            if (Cut(Tidy(caption ?? "").Trim(), 300) is { Length: > 0 } c) from["caption"] = c;
            if (Cut(Tidy(credit ?? "").Trim(), 120) is { Length: > 0 } by) from["credit"] = by;
            Blocks.Add((JsonNode)from);
        }

        private static string Id(string text)
        {
            var s = new StringBuilder();
            foreach (var ch in text.ToLowerInvariant())
            {
                if (ch is (>= 'a' and <= 'z') or (>= '0' and <= '9')) s.Append(ch);
                else if (s.Length > 0 && s[^1] != '-' && ch is not ('\'' or '\u2019')) s.Append('-');
                if (s.Length >= 60) break;
            }
            var id = s.ToString().Trim('-');
            return id.Length == 0 ? "part" : id;
        }
    }

    internal static string Cut(string s, int max) => s.Length > max ? s[..max].TrimEnd() : s;
}
