using System.Text;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Reviews and advice (migration 168): what our own team types and what a publisher's feed sends both become the same safe
/// blocks, with nothing left that could run on a page or in an app; a feed is read whichever way it's written; and every
/// guide we start with reads.
/// </summary>
public sealed class ArticleTextTests
{
    private static readonly Uri Page = new("https://www.sample-motoring.example.com/reviews/bilby-outback");

    private static string Kinds(ArticleText.Reading r) => string.Join(' ', r.Blocks.Select((b) => (string)b!["t"]!));

    private static JsonObject Block(ArticleText.Reading r, int i) => r.Blocks[i]!.AsObject();

    [Fact]
    public void WhatOurTeamTypesIsReadAsBlocks()
    {
        var r = ArticleText.Typed("""
            Buying a car is **easy** when you *know* [what to ask](/help#h-buying), or
            read [the rules](https://www.accc.gov.au/consumers).

            ## Before you go
            ### Before you go
            - Its VIN
            - Its **service history**

            1. Look
            2) Drive

            > It was never
            > the car.

            Good to know: take a friend.

            | Version | Price |
            | --- | ---: |
            | GX | $42,990 |
            | GXL |

            ![The front corner of a red ute](articles/0f0e0d0c-0b0a-4908-8706-050403020100.jpg "Jo Marsh")
            https://youtu.be/dQw4w9WgXcQ A walk round it
            """);
        Assert.Empty(r.Problems);
        Assert.Equal("p h2 h3 ul ol quote note table img video", Kinds(r));
        Assert.Equal("""[{"text":"Buying a car is "},{"text":"easy","bold":true},{"text":" when you "},{"text":"know","italic":true},{"text":" "},{"text":"what to ask","href":"/help#h-buying"},{"text":", or read "},{"text":"the rules","href":"https://www.accc.gov.au/consumers"},{"text":"."}]""",
            Block(r, 0)["runs"]!.ToJsonString());
        // two headings the same each have an address of their own
        Assert.Equal(("before-you-go", "before-you-go-2"), ((string?)Block(r, 1)["id"], (string?)Block(r, 2)["id"]));
        Assert.Equal(2, Block(r, 3)["items"]!.AsArray().Count);
        Assert.Equal("""[{"text":"It was never the car."}]""", Block(r, 5)["runs"]!.ToJsonString());
        Assert.Equal("""[{"text":"Take a friend."}]""", Block(r, 6)["runs"]!.ToJsonString());
        Assert.Equal("""{"t":"table","head":["Version","Price"],"rows":[["GX","$42,990"],["GXL",""]]}""", Block(r, 7).ToJsonString());
        Assert.Equal(("0f0e0d0c-0b0a-4908-8706-050403020100.jpg", "The front corner of a red ute", "Jo Marsh"), ((string?)Block(r, 8)["path"], (string?)Block(r, 8)["alt"], (string?)Block(r, 8)["credit"]));
        Assert.Equal(("dQw4w9WgXcQ", "A walk round it"), ((string?)Block(r, 9)["id"], (string?)Block(r, 9)["title"]));
    }

    [Fact]
    public void WhatCantGoOnAPageIsSaidInWords()
    {
        // markup is only ever words
        var markup = ArticleText.Typed("<script>alert(1)</script> and <b>bold</b>");
        Assert.Equal("""[{"text":"<script>alert(1)</script> and <b>bold</b>"}]""", Block(markup, 0)["runs"]!.ToJsonString().Replace("\\u003C", "<").Replace("\\u003E", ">"));
        foreach (var bad in new[] { "javascript:alert(1)", "http://example.com/x", "data:text/html,x", "//example.com/x", "https://user:pass@example.com/", "help", "https://localhost/" })
        {
            var r = ArticleText.Typed($"See [this]({bad}) first.");
            Assert.Contains("A link goes to", Assert.Single(r.Problems), StringComparison.Ordinal);
            Assert.DoesNotContain("href", r.Blocks.ToJsonString(), StringComparison.Ordinal);
        }
        Assert.Contains("Add this picture with the button", Assert.Single(ArticleText.Typed("![A car](https://example.com/car.jpg)").Problems), StringComparison.Ordinal);
        // a picture's name says how big it is, so its place is kept while it loads
        var sized = ArticleText.Typed("![A car](articles/0f0e0d0c-0b0a-4908-8706-050403020100-1600x1000.jpg)").Blocks[0]!;
        Assert.Equal((1600, 1000), ((int)sized["w"]!, (int)sized["h"]!));
        Assert.Contains("Say what each picture shows", Assert.Single(ArticleText.Typed("![](0f0e0d0c-0b0a-4908-8706-050403020100.jpg)").Problems), StringComparison.Ordinal);
        Assert.Contains("too long", Assert.Single(ArticleText.Typed(string.Join("\n\n", Enumerable.Repeat("Words.", ArticleText.BlocksMax + 1))).Problems), StringComparison.Ordinal);
        Assert.Empty(ArticleText.Typed(null).Blocks);
        Assert.Empty(ArticleText.Typed(" \n\r\n ").Blocks);
    }

    [Fact]
    public void APublishersPageLeavesNothingThatCouldRun()
    {
        var r = ArticleText.Html("""
            <style>p{color:red}</style><script>steal()</script>
            <h1>The drive</h1><p onclick="steal()">It's <strong>quick</strong>, and <a href="javascript:steal()">cheap</a>.<br>And <a href="/news/2027" onmouseover="x()">new</a>.</p>
            <div><div>Loose words <em>inside</em> boxes<p>A paragraph</p>and after.</div></div>
            <form action="https://evil.example.com"><input name="card"><button>Go</button></form>
            <iframe src="https://evil.example.com/frame"></iframe>
            <figure><iframe title="On the road" src="https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0"></iframe></figure>
            <figure><img src="data:image/gif;base64,R0lGOD" data-src="/img/front.jpg?w=2000" alt="The front" onerror="steal()"><figcaption>From the front</figcaption></figure>
            <ul><li>One</li><li><p>Two</p><ul><li>Two and a half</li></ul></li><li> </li></ul>
            <blockquote><p>It&rsquo;s good.</p></blockquote>
            <table><thead><tr><th>Version</th><th>Price</th></tr></thead><tbody><tr><td>GX</td><td>$42,990</td></tr></tbody></table>
            <table><tr><td>One cell</td></tr></table>
            <p>&nbsp;</p><hr><video src="https://x.example.com/a.mp4"></video>
            """, Page);
        var all = r.Blocks.ToJsonString();
        Assert.Equal("h2 p p p p video img ul quote table", Kinds(r));
        foreach (var never in new[] { "steal", "script", "evil", "onerror", "color:red", "a.mp4", "data:image", "card" }) Assert.DoesNotContain(never, all, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("""[{"text":"It\u0027s "},{"text":"quick","bold":true},{"text":", and cheap. And "},{"text":"new","href":"https://www.sample-motoring.example.com/news/2027"},{"text":"."}]""", Block(r, 1)["runs"]!.ToJsonString());
        Assert.Equal("""{"src":"https://www.sample-motoring.example.com/img/front.jpg?w=2000","t":"img","alt":"The front","caption":"From the front"}""", Block(r, 6).ToJsonString());
        Assert.Equal(3, Block(r, 7)["items"]!.AsArray().Count);
        Assert.True(r.Words > 20);
        // boxes inside boxes, without end
        Assert.True(ArticleText.Html(string.Concat(Enumerable.Repeat("<div>", 3000)) + "deep", Page).Blocks.Count <= 1);
        // and words inside fifty thousand tags: the parser stops at 512, or going down into each would end the whole server
        foreach (var tag in new[] { "<b>", "<span>", "<i><u>", "<a href=/x>" })
            Assert.Equal("p", Kinds(ArticleText.Html("<p>" + string.Concat(Enumerable.Repeat(tag, 50_000)) + "Very deep.", Page)));
        foreach (var box in new[] { "<div>", "<blockquote>", "<ul><li>", "<table><tr><td>", "<figure>" })
            Assert.InRange(ArticleText.Html(string.Concat(Enumerable.Repeat(box, 20_000)) + "Very deep.", Page).Blocks.Count, 0, 40);
        // one far longer than anyone writes isn't read at all
        Assert.Empty(ArticleText.Html("<p>" + new string('x', ArticleText.HtmlMax) + "</p>", Page).Blocks);
        Assert.Equal(ArticleText.BlocksMax, ArticleText.Html(string.Concat(Enumerable.Repeat("<p>Words.</p>", ArticleText.BlocksMax + 50)), Page).Blocks.Count);
    }

    private const string Rss = """
        <?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Sample Motoring</title>
        <item><title>2027 Bilby Outback review: worth it?</title><link>https://www.sample-motoring.example.com/a</link><guid isPermaLink="false">sm-1</guid><dc:creator><![CDATA[Jo Marsh]]></dc:creator>
          <pubDate>Tue, 29 Dec 2026 14:00:00 +1100</pubDate><category>Car Reviews</category><description><![CDATA[<p>It&#8217;s good. The post It&#8217;s good appeared first on Sample Motoring.</p>]]></description>
          <content:encoded><![CDATA[<p>Whole.</p>]]></content:encoded><media:content url="https://img.example.com/a.jpg" medium="image"/></item>
        <item><title>Partner content: tyres &amp;amp; you</title><link>http://insecure.example.com/b</link><guid>sm-2</guid><author>desk@example.com (Desk)</author><pubDate>Mon, 28 Dec 2026 09:00:00 AEDT</pubDate></item>
        <item><title></title><guid>sm-3</guid></item><item><title>No name for it</title></item>
        </channel></rss>
        """;

    [Fact]
    public void AFeedIsReadWhicheverWayItsWritten()
    {
        var rss = FeedText.Read(Encoding.UTF8.GetBytes("\uFEFF" + Rss));
        Assert.Equal(2, rss.Count);
        var (a, b) = (rss[0], rss[1]);
        Assert.Equal(("sm-1", "2027 Bilby Outback review: worth it?", "https://www.sample-motoring.example.com/a", "Jo Marsh", "https://img.example.com/a.jpg", "<p>Whole.</p>"), (a.Guid, a.Title, a.Link, a.Author, a.Picture, a.Html));
        Assert.Equal(new DateTimeOffset(2026, 12, 29, 3, 0, 0, TimeSpan.Zero), a.At);
        Assert.Equal("It\u2019s good.", a.Summary);
        Assert.Equal(("reviews", false), (FeedText.Section("auto", a), FeedText.Paid(a)));
        // never an address that isn't secure, nor an email as who wrote it; and one that says it was paid for
        Assert.Equal(("Partner content: tyres & you", null, null, true), (b.Title, b.Link, b.Author, FeedText.Paid(b)));
        Assert.Equal(new DateTimeOffset(2026, 12, 27, 22, 0, 0, TimeSpan.Zero), b.At);
        Assert.Equal(("news", "features"), (FeedText.Section("auto", b), FeedText.Section("features", a)));

        var atom = Assert.Single(FeedText.Read(Encoding.UTF8.GetBytes("""
            <feed xmlns="http://www.w3.org/2005/Atom"><title>S</title><entry><id>tag:s,1</id><title type="html">Wombat v Bilby &lt;b&gt;compared&lt;/b&gt;</title><link rel="alternate" href="https://s.example.com/1"/><author><name>Al</name></author>
            <published>2026-12-29T03:00:00Z</published><updated>2026-12-29T05:00:00Z</updated><category term="Comparison"/><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Both.</p></div></content></entry></feed>
            """)));
        Assert.Equal(("tag:s,1", "Wombat v Bilby compared", "Al", "features"), (atom.Guid, atom.Title, atom.Author, FeedText.Section("auto", atom)));
        Assert.True(atom.Changed > atom.At);
        Assert.Equal("p", Kinds(ArticleText.Html(atom.Html, Page)));

        var json = Assert.Single(FeedText.Read(Encoding.UTF8.GetBytes("""{"version":"https://jsonfeed.org/version/1.1","items":[{"id":7,"title":"New Wombat","url":"https://s.example.com/2","content_text":"One <two>\n\nthree","date_published":"2026-12-29T03:00:00+11:00","image":"https://s.example.com/2.png","authors":[{"name":"Bo"}],"tags":["News"]},{"title":""}]}""")));
        Assert.Equal(("7", "Bo", "https://s.example.com/2.png", "news"), (json.Guid, json.Author, json.Picture, FeedText.Section("auto", json)));
        Assert.Equal("One <two>", (string?)ArticleText.Html(json.Html, Page).Blocks[0]!["runs"]![0]!["text"]);

        foreach (var not in new[] { "", "  \n", "<html><body>Not found</body></html>", "{\"a\":1}", "{", "<rss", "<!DOCTYPE rss [<!ENTITY a \"b\">]><rss><channel/></rss>" })
            Assert.Throws<FeedText.NotAFeedException>(() => FeedText.Read(Encoding.UTF8.GetBytes(not)));
    }

    [Fact]
    public void EveryGuideWeStartWithReads()
    {
        Assert.True(AdminEndpoints.Starters.Count >= 18);
        foreach (var g in AdminEndpoints.Starters)
        {
            Assert.True((int)g["words"]! > 200, (string)g["slug"]!);
            Assert.Contains(g["body"]!.AsArray(), (b) => (string)b!["t"]! == "note");
            Assert.Equal(("none", "The Tyrebiter team"), ((string)g["money"]!, (string)g["author"]!));
            Assert.Matches(@"\A\d{4}-\d{2}-\d{2}\z", (string)g["checked_on"]!);
        }
        Assert.Equal(AdminEndpoints.Starters.Count, AdminEndpoints.Starters.Select((g) => (string)g["slug"]!).Distinct().Count());
    }
}
