using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The API says exactly what the website says for every refusal: every code in the migrations and the word functions,
/// with four kinds of detail after it (error-words.cases.json, made by api/tools/export-error-words.mjs from the
/// website's own functions).
/// </summary>
public sealed class ErrorWordsTests
{
    private static readonly JsonArray Cases = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "error-words.cases.json")))!.AsArray();

    [Fact]
    public void EveryCaseMatchesTheWebsite()
    {
        var wrong = new List<string>();
        foreach (var c in Cases)
        {
            var fn = (string)c!["fn"]!;
            var input = (string)c["input"]!;
            var expect = (string?)c["expect"];
            string? got = fn switch
            {
                "friendly" => ErrorWords.Friendly(input).Text,
                "marketplace" => ErrorWords.Marketplace(input),
                "feedback" => ErrorWords.Feedback(input),
                "balance" => ErrorWords.Balance(input, c["rules"] is { } r ? BalanceRules.From(r) : null),
                _ => throw new InvalidOperationException(fn),
            };
            if (got != expect) wrong.Add($"{fn}({input}) = {got ?? "null"}, website: {expect ?? "null"}");
            if (fn == "friendly" && c["unexpected"] is { } u && ErrorWords.Friendly(input).Unexpected != (bool)u)
                wrong.Add($"friendly({input}) unexpected = {!(bool)u}, website: {(bool)u}");
        }
        Assert.True(wrong.Count == 0, $"{wrong.Count} of {Cases.Count} differ:\n" + string.Join("\n", wrong.Take(40)));
        Assert.True(Cases.Count > 4000);
    }

    [Theory]
    [InlineData(5000, false, "$5,000")]
    [InlineData(12500.5, false, "$12,501")]
    [InlineData(4.1, true, "$4.10")]
    [InlineData(1234567.891, true, "$1,234,567.89")]
    public void MoneyIsSaidTheWebsitesWay(double n, bool cents, string expect) => Assert.Equal(expect, ErrorWords.Money(n, cents));

    [Fact]
    public void BalanceRulesFromSettings()
    {
        var r = BalanceRules.From(JsonNode.Parse("""{"min_topup": "20", "withdrawal_fee": 5.5, "min_withdrawal": null, "max_topup": ""}"""));
        Assert.Equal(20, r.MinTopup);
        Assert.Equal(5.5, r.WithdrawalFee);
        Assert.Equal(10, r.MinWithdrawal);
        Assert.Equal(10000, r.MaxTopup);
        Assert.Equal(10, BalanceRules.Defaults.MinTopup);
    }
}
