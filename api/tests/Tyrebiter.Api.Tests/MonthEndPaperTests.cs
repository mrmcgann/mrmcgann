using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The month-end report on paper (migration 172; MonthEnd.Draw()): every one of the months the website's report is held to,
/// drawn, with nothing off the page and nothing over anything else, however long the words are.
/// </summary>
public sealed class MonthEndPaperTests
{
    private static readonly PaperBusiness Us = new("Tyrebiter Pty Ltd", "51 824 753 556", "1 Example Street, Brisbane QLD 4000", "07 5550 1234", "help@tyrebiter.example");

    private static List<JsonObject> Months() => JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "words.cases.json")))!["cases"]!.AsArray()
        .Where((c) => (string)c!["fn"]! == "monthReport").Select((c) => c!["input"]!.AsObject()).ToList();

    /// <summary>What's wrong with a page: text past its edges, or on top of other text (the logo's own full stop aside).</summary>
    private static List<string> Wrong(Paper paper)
    {
        var wrong = new List<string>();
        foreach (var (page, n) in paper.Pages.Select((p, n) => (p, n + 1)))
        {
            var texts = page.OfType<TextOp>().Where((t) => t.Text.Length > 0 && t.Text != ".").Select((t) => (T: t, End: t.X + Paper.WidthOf(t.Text, t.Size, t.Bold))).ToList();
            wrong.AddRange(texts.Where((t) => t.T.X < 49.5 || t.End > 545.5 || t.T.Y < 40 || t.T.Y > 800).Select((t) => $"page {n}: \"{t.T.Text}\" at {t.T.X:0},{t.T.Y:0} to {t.End:0}"));
            foreach (var line in texts.GroupBy((t) => Math.Round(t.T.Y)))
            {
                var across = line.OrderBy((t) => t.T.X).ToList();
                for (var k = 1; k < across.Count; k++)
                    if (across[k].T.X < across[k - 1].End + 1.5) wrong.Add($"page {n}: \"{across[k - 1].T.Text}\" runs into \"{across[k].T.Text}\"");
            }
        }
        return wrong;
    }

    [Fact]
    public void EveryMonthFitsOnThePage()
    {
        var months = Months();
        Assert.True(months.Count >= 4);
        // and one with long words everywhere, big amounts, and a page and more of changes by hand
        var big = months[0].DeepClone().AsObject();
        foreach (var a in big["figures"]!["accounts"]!.AsArray()) foreach (var k in (string[])["opening", "debit", "credit", "closing"]) a![k] = (double)a[k]! * 1000;
        foreach (var a in big["before"]!["accounts"]!.AsArray()) foreach (var k in (string[])["debit", "credit"]) a![k] = (double)a[k]! * 900;
        big["closed"]!["note"] = string.Join(' ', Enumerable.Repeat("Waiting on the bank about a deposit nobody can place", 9));
        big["hand"] = new JsonArray([.. Enumerable.Range(0, 40).Select((k) => (JsonNode)new JsonObject
        {
            ["at"] = "2026-11-20T01:00:00Z", ["kind"] = k % 2 == 0 ? "adjustment" : "refund", ["what"] = "a listing fee and its promotions", ["amount"] = -12345.67 * k,
            ["why"] = string.Join(' ', Enumerable.Repeat("because it was charged twice", k % 6)), ["name"] = "averylongmembername_ofthirtychars", ["by"] = "Bartholomew Featherstonehaugh",
        })]);
        foreach (var d in months.Append(big))
        {
            var (paper, filename) = MonthEnd.Draw(d, Us, new DateTimeOffset(2026, 12, 4, 2, 0, 0, TimeSpan.Zero));
            Assert.Equal($"Tyrebiter-month-end-{(string)d["month"]!}.pdf", filename);
            var wrong = Wrong(paper);
            Assert.True(wrong.Count == 0, string.Join("\n", wrong.Take(12)));
        }
        Assert.True(MonthEnd.Draw(big, Us, DateTimeOffset.UnixEpoch).Paper.Pages.Count >= 3);
    }

    [Fact]
    public void AClosedMonthSaysWhoClosedItAndAnOpenOneThatItCanChange()
    {
        var d = Months()[0];
        string Words(JsonObject x) => string.Join(' ', MonthEnd.Draw(x, Us, new DateTimeOffset(2026, 12, 4, 2, 0, 0, TimeSpan.Zero)).Paper.Pages[0].OfType<TextOp>().Select((t) => t.Text));
        var said = Words(d);
        Assert.Contains("Month-end report November 2026 Closed on 4 December 2026 by Olive Books. Made on 4 December 2026.", said, StringComparison.Ordinal);
        Assert.Contains("Closed with this left to do: the bank statement.", said, StringComparison.Ordinal);
        Assert.Contains("Why: The bank is still looking for one deposit", said, StringComparison.Ordinal);
        d["closed"] = null;
        Assert.Contains("Not closed yet, so these can still change.", Words(d), StringComparison.Ordinal);
        d["ended"] = false;
        Assert.Contains("It hasn't ended yet, so these figures are only so far.", Words(d), StringComparison.Ordinal);
    }
}
