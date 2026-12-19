using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The monthly stats email to a store (migration 67; src/lib/storeStats.ts): last month's numbers for its listings, in
/// words, counts and shares only. The groups and the state names come from Search/shared.json ("storeStats"), and
/// exported cases hold every answer to the website's.
/// </summary>
public static class StoreStats
{
    private sealed record Lists(double SharesFrom, (string Code, string Name)[] States, (string Label, string[] Keys)[] Sources, (string Label, string[] Keys)[] Devices);

    private static readonly Lists Shared = Load();
    private static readonly CultureInfo Au = CultureInfo.GetCultureInfo("en-AU");
    private static readonly string[] Months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var o = JsonNode.Parse(stream)!["storeStats"] as JsonObject ?? throw new InvalidOperationException("shared.json has no storeStats: run api/tools/export-shared.mjs");
        static (string, string[])[] Groups(JsonNode? n) => [.. n!.AsArray().Select((g) => ((string)g![0]!, g[1]!.AsArray().Select((k) => (string)k!).ToArray()))];
        return new((double)o["sharesFrom"]!, [.. o["stateNames"]!.AsObject().Select((kv) => (kv.Key, (string)kv.Value!))], Groups(o["sources"]), Groups(o["devices"]));
    }

    /// <summary>num(): a count as given, or 0 for anything that isn't a positive number.</summary>
    private static double Num(JsonNode? x)
    {
        var v = Js.Number(x);
        return double.IsFinite(v) && v > 0 ? v : 0;
    }

    private static string Whole(double x) => Math.Round(x, MidpointRounding.AwayFromZero).ToString("N0", Au);

    private static string Plural(double x, string one, string? many = null) => $"{Whole(x)} {(x == 1 ? one : many ?? one + "s")}";

    /// <summary>"a, b and c"</summary>
    private static string And(List<string> parts) =>
        parts.Count < 2 ? string.Concat(parts) : $"{string.Join(", ", parts.Take(parts.Count - 1))} and {parts[^1]}";

    /// <summary>statsMonthFor(): the month a store's email reports, the Brisbane month before ("2026-11" all December).</summary>
    public static string MonthFor(DateTimeOffset now)
    {
        var b = now.ToUniversalTime().AddHours(10);
        return b.Month == 1 ? $"{b.Year - 1}-12" : $"{b.Year}-{b.Month - 1:00}";
    }

    /// <summary>statsMonthName(): "2026-11" as "November 2026".</summary>
    public static string MonthName(string month)
    {
        if (month.Length == 7 && month[4] == '-' && int.TryParse(month.AsSpan(0, 4), NumberStyles.None, CultureInfo.InvariantCulture, out var y)
            && int.TryParse(month.AsSpan(5, 2), NumberStyles.None, CultureInfo.InvariantCulture, out var m) && m is >= 1 and <= 12)
            return $"{Months[m - 1]} {y:0000}";
        return month;
    }

    /// <summary>storeStatsTitle()</summary>
    public static string Title(string month) => $"Your store in {MonthName(month)}";

    /// <summary>
    /// percents(): each count's whole share of their total, adding up to 100: rounded down, then the largest remainders round
    /// up (ties in the list's order).
    /// </summary>
    private static int[] Percents(double[] counts)
    {
        var total = counts.Sum();
        var exact = counts.Select((c) => c * 100 / total).ToArray();
        var output = exact.Select((e) => (int)Math.Floor(e)).ToArray();
        var left = 100 - output.Sum();
        foreach (var i in Enumerable.Range(0, exact.Length).OrderByDescending((i) => exact[i] - output[i]))
        {
            if (left <= 0) break;
            output[i]++;
            left--;
        }
        return output;
    }

    /// <summary>
    /// shares(): "Queensland 46%, New South Wales 28%, Victoria 12% and the rest 14%": shares of the views we could place, the
    /// three biggest (ties in the list's order) that come to 1% or more, then the rest. Nothing under sharesFrom placed.
    /// </summary>
    private static string Shares(IEnumerable<(string Label, double Count)> parts)
    {
        var placed = parts.Where((p) => p.Count > 0).ToArray();
        if (placed.Sum((p) => p.Count) < Shared.SharesFrom) return "";
        var pct = Percents([.. placed.Select((p) => p.Count)]);
        var shown = new List<string>();
        var used = 0;
        foreach (var i in Enumerable.Range(0, placed.Length).OrderByDescending((i) => placed[i].Count))
        {
            if (shown.Count == 3 || pct[i] < 1) break;
            shown.Add($"{placed[i].Label} {pct[i]}%");
            used += pct[i];
        }
        if (shown.Count > 0 && used < 100) shown.Add($"the rest {100 - used}%");
        return And(shown);
    }

    private static IEnumerable<(string, double)> Grouped(JsonObject? bag, (string Label, string[] Keys)[] groups) =>
        groups.Select((g) => (g.Label, g.Keys.Sum((k) => Num(bag?[k]))));

    /// <summary>storeStatsBody(): the email's words, a line each.</summary>
    public static string Body(JsonObject? s, string month)
    {
        double views = Num(s?["views"]), storeViews = Num(s?["store_views"]);
        var lines = new List<string> { $"Here's how your store did in {MonthName(month)}." };
        lines.Add(views != 0 ? $"Your listings were viewed {Plural(views, "time")}{(storeViews != 0 ? $", and your store's page {Plural(storeViews, "time")}" : "")}."
            : storeViews != 0 ? $"Nobody viewed your listings, but your store's page was viewed {Plural(storeViews, "time")}." : "Nobody viewed your listings this month.");
        var busy = new[]
        {
            Num(s?["watchers"]) != 0 ? Plural(Num(s?["watchers"]), "new watcher") : "",
            Num(s?["questions"]) != 0 ? Plural(Num(s?["questions"]), "question") : "",
            Num(s?["enquiries"]) != 0 ? Plural(Num(s?["enquiries"]), "email from a buyer", "emails from buyers") : "",
        }.Where((x) => x.Length > 0).ToList();
        if (busy.Count > 0)
        {
            var line = And(busy) + ".";
            lines.Add(char.ToUpperInvariant(line[0]) + line[1..]);
        }
        if (Num(s?["sold"]) != 0) lines.Add($"You sold {Plural(Num(s?["sold"]), "listing")} for {ErrorWords.Money(Num(s?["sold_value"]))} in all.");
        double listed = Num(s?["listed"]), live = Num(s?["live"]);
        lines.Add(listed != 0 ? $"{Plural(listed, "new listing")} went live, and you have {Whole(live)} live now." : $"You have {Plural(live, "listing")} live now.");
        if (views >= Shared.SharesFrom)
        {
            var regions = s?["regions"] as JsonObject;
            var where = Shares([.. Shared.States.Select((st) => (st.Name, Num(regions?[st.Code]))), ("overseas", Num(regions?["overseas"]))]);
            var on = Shares(Grouped(s?["devices"] as JsonObject, Shared.Devices));
            var how = Shares(Grouped(s?["sources"] as JsonObject, Shared.Sources));
            if (where.Length > 0) lines.Add($"Where they looked from: {where}.");
            if (on.Length > 0) lines.Add($"What they looked on: {on}.");
            if (how.Length > 0) lines.Add($"How they found your listings: {how}.");
        }
        var top = (s?["top"] as JsonArray ?? []).OfType<JsonObject>()
            .Where((t) => t["title"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String && Num(t["views"]) != 0).Take(3).ToList();
        if (top.Count > 0)
        {
            lines.Add(top.Count == 1 ? "Your most viewed listing:" : $"Your {top.Count} most viewed listings:");
            for (var i = 0; i < top.Count; i++)
            {
                var watching = Num(top[i]["watchers"]);
                lines.Add($"{i + 1}. {Js.Trim((string)top[i]["title"]!)}: {Plural(Num(top[i]["views"]), "view")}{(watching != 0 ? $", {Whole(watching)} watching" : "")}");
            }
        }
        lines.Add("A visitor counts once a day, and nothing here says who anyone is. Turn these emails off on Your store.");
        return string.Join("\n", lines);
    }
}
