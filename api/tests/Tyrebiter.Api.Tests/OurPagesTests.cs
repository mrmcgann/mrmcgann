using System.Text;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Early;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Our own pages told apart from ones somebody's changed (Early/OurPages.cs; build 29): whatever a thief would add to send what's typed somewhere
/// else is seen, in the page, its rules or its files, and nothing we write ourselves ever is.
/// </summary>
public sealed class OurPagesTests
{
    internal const string Theme = "document.documentElement.classList.add('tb-in')";
    internal const string Code = "console.log('ours')";
    private static readonly string Ld = "{\"@type\":\"WebSite\"}";

    private static string Hash(string s) => OurPages.Fingerprint(Encoding.UTF8.GetBytes(s));

    internal static string Policy(params string[] scripts) =>
        $"default-src 'none'; script-src 'self'{string.Concat(scripts.Select((s) => $" 'sha256-{Hash(s)}'"))}; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-src https://www.youtube-nocookie.com; require-trusted-types-for 'script'";

    internal static JsonObject Given(string release = "abc1234") => new()
    {
        ["release"] = release, ["files"] = new JsonObject { ["/main-ABCD1234.js"] = Hash(Code), ["/styles-ABCD1234.css"] = Hash("a{}"), ["/chunk-WXYZ5678.js"] = Hash("lazy()") },
        ["scripts"] = new JsonArray(Hash(Theme)), ["policy"] = Policy(),
    };

    internal static string Page(string release = "abc1234", string more = "", string head = "") =>
        $"""
        <!doctype html><html lang="en-AU" data-release="{release}" data-drawn="2027-01-02T00:00:00Z"><head><base href="/"><script>{Theme}</script>
        <link rel="stylesheet" href="styles-ABCD1234.css" media="print"><link rel="modulepreload" href="/chunk-WXYZ5678.js"><link rel="icon" href="https://elsewhere.example/i.png">{head}
        <script type="application/ld+json">{Ld}</script></head><body><!-- <script src="https://old.example/x.js"></script> -->
        <form action="/auctions" method="get"><input name="q"></form><a href="https://www.facebook.com/tyrebiter">Us</a>
        <title>a <script>not one</title><script src="main-ABCD1234.js" type="module"></script>{more}</body></html>
        """;

    private static OurPages.Built Built => OurPages.Read(Given())!;

    [Fact]
    public void WhatAServerSaysItsMadeOfIsReadOnlyWhenItsThat()
    {
        Assert.Equal(3, Built.Files.Count);
        Assert.Null(OurPages.Read(null));
        Assert.Null(OurPages.Read(Given("local")));
        foreach (var wrong in new Action<JsonObject>[]
        {
            (o) => o["files"] = new JsonObject(), (o) => o["files"]!["/evil.js"] = Hash("x"), (o) => o["files"]!["/../main-ABCD1234.js"] = Hash("x"), (o) => o["files"]!["/main-ABCD1234.js"] = "short",
            (o) => o["scripts"] = new JsonArray(), (o) => o["scripts"] = new JsonArray("not a hash"), (o) => o["policy"] = "script-src *", (o) => o["release"] = "abc1234; drop",
        })
        {
            var o = Given();
            wrong(o);
            Assert.Null(OurPages.Read(o));
        }
    }

    [Fact]
    public void OurOwnPagesAreOurs()
    {
        Assert.Empty(OurPages.Strange(Page(), Policy(Theme), Built));
        // (a page with nothing of its own to run, and one Angular's told which presses to keep)
        Assert.Empty(OurPages.Strange(Page().Replace($"<script>{Theme}</script>", "", StringComparison.Ordinal), Policy(), Built));
        const string presses = "window.__jsaction_bootstrap(document.body,\"ng\",[\"click\",\"input\"],[\"blur\"]);";
        Assert.Empty(OurPages.Strange(Page(more: $"<script>{presses}</script>"), Policy(Theme, presses), Built));
        Assert.Equal("abc1234", OurPages.ReleaseOf(Page()));
        Assert.Equal(["/styles-ABCD1234.css", "/chunk-WXYZ5678.js", "/main-ABCD1234.js"], OurPages.Files(Page()));
    }

    [Theory]
    [InlineData("<script src=\"https://cdn.example/a.js\"></script>", "a script from somewhere else (https://cdn.example/a.js)")]
    [InlineData("<SCRIPT SRC=//cdn.example/a.js></SCRIPT>", "a script from somewhere else (//cdn.example/a.js)")]
    [InlineData("<script\nsrc='main-ABCD1234.js?x=1'></script>", "a script from somewhere else (main-ABCD1234.js?x=1)")]
    [InlineData("<script src=\"/media/lot-photos/a.js\"></script>", "a script from somewhere else (/media/lot-photos/a.js)")]
    [InlineData("<script src=\"data:text/javascript,alert(1)\"></script>", "a script from somewhere else (data:text/javascript,alert(1))")]
    [InlineData("<script>fetch('https://x.example?'+document.cookie)</script>", "a script we didn't write")]
    [InlineData("<script type=\"text/plain\">x()</script>", "a script we didn't write")]
    [InlineData("<!--><script>x()</script>-->", "a script we didn't write")]
    [InlineData("<svg/onload=alert(1)>", "a svg with a script of its own (onload)")]
    [InlineData("<img src=x OnError='x()'>", "a img with a script of its own (onerror)")]
    [InlineData("<iframe src=\"https://pay.example/\"></iframe>", "another page inside it (https://pay.example/)")]
    [InlineData("<object data=\"https://pay.example/\"></object>", "another page inside it (https://pay.example/)")]
    [InlineData("<form action=\"https://pay.example/take\" method=\"post\">", "a form that goes somewhere else (https://pay.example/take)")]
    [InlineData("<form action=\"//pay.example/take\">", "a form that goes somewhere else (//pay.example/take)")]
    [InlineData("<base href=\"https://pay.example/\">", "somewhere else as its address (https://pay.example/)")]
    [InlineData("<meta http-equiv=\"Refresh\" content=\"0;url=https://pay.example\">", "a line that sends people somewhere else")]
    [InlineData("<link rel=\"stylesheet\" href=\"https://fonts.example/a.css\">", "a file from somewhere else (https://fonts.example/a.css)")]
    [InlineData("<link rel=\"preconnect\" href=\"https://pay.example\">", "a file from somewhere else (https://pay.example)")]
    public void WhateverAThiefWouldAddIsSeen(string added, string said)
    {
        // wherever it's put
        foreach (var page in new[] { Page(more: added), Page(head: added) }) Assert.StartsWith(said, Assert.Single(OurPages.Strange(page, Policy(Theme), Built)), StringComparison.Ordinal);
    }

    [Fact]
    public void SoAreRulesThatLetMoreIn()
    {
        string One(string? policy) => Assert.Single(OurPages.Strange(Page(), policy, Built));
        Assert.Equal("no rules about what may run on it", One(null));
        Assert.Equal("no rules about what may run on it", One(" "));
        Assert.StartsWith("different rules (script-src: 'self' https://cdn.example", One(Policy(Theme).Replace("script-src 'self'", "script-src 'self' https://cdn.example", StringComparison.Ordinal)), StringComparison.Ordinal);
        Assert.StartsWith("different rules (connect-src", One(Policy(Theme).Replace("connect-src 'self'", "connect-src 'self' https://x.example", StringComparison.Ordinal)), StringComparison.Ordinal);
        Assert.Equal("its rules without require-trusted-types-for", One(Policy(Theme).Replace("; require-trusted-types-for 'script'", "", StringComparison.Ordinal)));
        Assert.Equal("rules that aren't ours (script-src-elem)", One(Policy(Theme) + "; script-src-elem *"));
        // (the first of two is the one that counts, for a browser and here)
        Assert.Empty(OurPages.Strange(Page(), Policy(Theme) + "; connect-src *", Built));
        // a script let in by its fingerprint that isn't on the page, or isn't ours
        Assert.StartsWith("different rules (script-src", One(Policy(Theme, "x()")), StringComparison.Ordinal);
        // a page that isn't drawn by us at all
        Assert.Null(OurPages.ReleaseOf("<html><body>data-release=\"abc1234\"</body></html>"));
    }
}
