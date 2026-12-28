using System.Globalization;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The marketplace's weekly email (src/lib/newsletterWords.ts, held to it by exported cases): the week it belongs to,
/// its title, and new listings and ones closing soon, each with its price, Buy Now and when it closes on its own clock.
/// The agent model's newsletter stays the website's.
/// </summary>
public static class NewsletterWords
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    /// <summary>weekTag(): the Monday of the week in Brisbane, e.g. "2026-12-14" (one newsletter a week).</summary>
    public static string WeekTag(DateTimeOffset at)
    {
        var day = TimeZoneInfo.ConvertTime(at, Brisbane).Date;
        return day.AddDays(-(((int)day.DayOfWeek + 6) % 7)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    /// <summary>newsletterTitle(): how many listings are new this week, or what's closing soon when none are.</summary>
    public static string Title(int fresh) => fresh > 0 ? $"This week at Tyrebiter: {fresh} new listing{(fresh == 1 ? "" : "s")}" : "Closing soon at Tyrebiter";

    // a value that's there (not null or empty), as text
    private static string? Str(JsonNode? n) => Js.Truthy(n) ? Js.String(n) : null;

    private static double Amount(JsonNode? n) => Js.Truthy(n) ? Js.Number(n) : 0;

    // a listing: where it is, the current bid or the starting price, Buy Now if there is one, and when it closes on its
    // own clock (anything it doesn't have is left out); an asking price (migration 64) as just that
    private static string Line(JsonObject l, string siteUrl) => string.Join(" · ", (Js.Truthy(l["method"]) && Js.String(l["method"]) == "classified" ? new[]
    {
        Str(l["title"]), string.Join(", ", new[] { Str(l["suburb"]), Str(l["state"]) }.Where((x) => x is not null)), PriceWays.Line(l),
    } : new[]
    {
        Str(l["title"]),
        string.Join(", ", new[] { Str(l["suburb"]), Str(l["state"]) }.Where((x) => x is not null)),
        $"{(Js.Truthy(l["bid_count"]) ? "current bid" : "starting price")} {ErrorWords.Money(Math.Max(Amount(l["current_bid"]), Amount(l["start_price"])))}",
        Js.Truthy(l["buy_now_price"]) ? $"Buy Now {ErrorWords.Money(Js.Number(l["buy_now_price"]))}" : null,
        Str(l["ends_at"]) is { } ends ? $"closes {Plans.CloseLabel(DateTimeOffset.Parse(ends, CultureInfo.InvariantCulture), l["state"] is null ? null : Js.String(l["state"]))}" : null,
    }).Where((x) => !string.IsNullOrEmpty(x))) + $"\n{siteUrl}/lot/{Js.String(l["id"])}";

    /// <summary>newsletterBody() in the marketplace: new this week, then closing soon (the sender adds our details and the unsubscribe link).</summary>
    public static string Body(IReadOnlyList<JsonObject> fresh, IReadOnlyList<JsonObject> ending, string siteUrl)
    {
        ArgumentNullException.ThrowIfNull(fresh);
        ArgumentNullException.ThrowIfNull(ending);
        var parts = new List<string>();
        if (fresh.Count > 0) parts.Add($"New this week\n\n{string.Join("\n\n", fresh.Select((l) => Line(l, siteUrl)))}");
        if (ending.Count > 0) parts.Add($"Closing soon\n\n{string.Join("\n\n", ending.Select((l) => Line(l, siteUrl)))}");
        parts.Add("No buyer fees: the price is what you pay. You pay the seller directly, and Tyrebiter never asks you to pay us for someone's item.");
        return string.Join("\n\n", parts);
    }
}
