using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>Totals over a period: "metric" or "metric|dim" summed, and the latest value of each stock level.</summary>
public sealed class Totals
{
    public Dictionary<string, double> Sum { get; } = new(StringComparer.Ordinal);

    public Dictionary<string, double> Latest { get; } = new(StringComparer.Ordinal);

    /// <summary>metrics_totals()'s answer (or a case's): { sum: {…}, latest: {…} }, each value as Number(v) || 0.</summary>
    public static Totals From(JsonNode? n)
    {
        var t = new Totals();
        static void Fill(Dictionary<string, double> d, JsonNode? o)
        {
            if (o is not JsonObject obj) return;
            foreach (var (k, v) in obj)
            {
                var x = Js.Number(v);
                d[k] = double.IsNaN(x) ? 0 : x;
            }
        }
        Fill(t.Sum, n?["sum"]);
        Fill(t.Latest, n?["latest"]);
        return t;
    }

    public double G(string metric) => Sum.TryGetValue(metric, out var v) ? v : 0;

    public double L(string metric) => Latest.TryGetValue(metric, out var v) ? v : 0;
}

/// <summary>A KPI: its name, its group, how it reads, and which way is good (src/lib/metrics.ts, shared).</summary>
public sealed record Kpi(string Key, string Label, string Group, string Fmt, string Good);

/// <summary>
/// The business numbers (src/lib/metrics.ts): each KPI worked out from the daily metric store's totals, a change between
/// two values, a number as the dashboard writes it, and a breakdown. The KPIs' names come from the website's own list
/// (Search/shared.json, "clock"); how each is worked out is here, and exported cases hold every one to the website's.
/// </summary>
public static class Metrics
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    /// <summary>The clock's shared words (Search/shared.json, "clock"): the KPIs, the sources, the insights' lists, the hosts' fixes.</summary>
    internal static readonly JsonObject Shared = Load();

    public static readonly IReadOnlyDictionary<string, Kpi> Kpis = KpisOf("kpis");

    /// <summary>The marketplace's KPIs (MARKET_KPIS): its own names and hints, and Tyrebiter's own fees.</summary>
    public static readonly IReadOnlyDictionary<string, Kpi> MarketKpis = KpisOf("marketKpis");

    private static Dictionary<string, Kpi> KpisOf(string list) => Shared[list]!.AsArray()
        .Select((k) => new Kpi((string)k!["key"]!, (string)k["label"]!, (string)k["group"]!, (string)k["fmt"]!, (string)k["good"]!))
        .ToDictionary((k) => k.Key, StringComparer.Ordinal);

    /// <summary>A KPI in the marketplace's words (where it has its own), else the agent model's.</summary>
    public static Kpi KpiOf(string key, bool market) => market && MarketKpis.TryGetValue(key, out var k) ? k : Kpis[key];

    public static readonly IReadOnlyDictionary<string, string> SourceLabels = Shared["sources"]!.AsObject()
        .ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal);

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["clock"] as JsonObject ?? throw new InvalidOperationException("shared.json has no clock words: run api/tools/export-shared.mjs");
    }

    private static double? Div(double a, double b) => b > 0 ? a / b : null;

    private static double? Capped(double? r) => r is null ? null : Math.Min(r.Value, 1);

    // how each KPI is worked out: g() sums over the period, l() the latest value (the calc in KPIS, word for word)
    private static readonly Dictionary<string, Func<Totals, double?>> Calcs = new(StringComparer.Ordinal)
    {
        ["gmv"] = (t) => t.G("gmv"),
        ["sales"] = (t) => t.G("sales"),
        ["avg_sale"] = (t) => Div(t.G("gmv"), t.G("sales")),
        ["sell_through"] = (t) => Capped(Div(t.G("sales"), t.G("lots_closed"))),
        ["bids_per_lot"] = (t) => Div(t.G("bids_on_closed"), t.G("lots_closed")),
        ["no_bid_rate"] = (t) => Div(t.G("lots_closed_no_bids"), t.G("lots_closed")),
        ["reserve_met_rate"] = (t) => Div(t.G("lots_closed_reserve_met"), t.G("lots_closed") - t.G("lots_closed_no_bids")),
        ["lots_published"] = (t) => t.G("lots_published"),
        ["live_lots"] = (t) => t.L("live_lots"),
        ["revenue"] = (t) => t.G("revenue"),
        ["take_rate"] = (t) => Div(t.G("revenue"), t.G("gmv")),
        ["premium"] = (t) => t.G("premium"),
        ["admin_fees"] = (t) => t.G("admin_fees"),
        ["seller_fees"] = (t) => t.G("seller_fees"),
        ["refunds_amount"] = (t) => t.G("refunds_amount"),
        ["visitors"] = (t) => t.G("visitors"),
        ["views"] = (t) => t.G("views"),
        ["signups"] = (t) => t.G("signups"),
        ["signup_rate"] = (t) => Capped(Div(t.G("signups"), t.G("visitors"))),
        ["id_verified"] = (t) => t.G("id_verified"),
        ["bidders"] = (t) => t.G("bidders"),
        ["first_time_bidders"] = (t) => t.G("first_time_bidders"),
        ["members_total"] = (t) => t.L("members_total"),
        ["members_verified"] = (t) => t.L("members_verified"),
        ["avg_pay_hours"] = (t) => Div(t.G("pay_hours_sum"), t.G("paid_in_full")),
        ["default_rate"] = (t) => Div(t.G("defaults"), t.G("sales")),
        ["card_failures"] = (t) => t.G("card_failures"),
        ["avg_transfer_days"] = (t) => Div(t.G("transfer_hours_sum"), t.G("transfers_done")) is { } r ? r / 24 : null,
        ["collections"] = (t) => t.G("collections"),
        ["claim_rate"] = (t) => Div(t.G("claims"), t.G("collections")),
        ["claims_upheld"] = (t) => t.G("claims_upheld"),
        ["payouts_paid_amount"] = (t) => t.G("payouts_paid_amount"),
        ["balances_due_amount"] = (t) => t.L("balances_due_amount"),
        ["appraisals"] = (t) => t.G("appraisals"),
        ["agreements_signed"] = (t) => t.G("agreements_signed"),
        ["appraisal_conversion"] = (t) => Capped(Div(t.G("agreements_signed"), t.G("appraisals"))),
        ["searches"] = (t) => t.G("searches"),
        ["zero_result_rate"] = (t) => Div(t.G("searches_zero"), t.G("searches")),
        ["watch_adds"] = (t) => t.G("watch_adds"),
        ["partner_clicks"] = (t) => t.G("partner_clicks"),
        ["partner_leads"] = (t) => t.G("partner_leads"),
        ["message_failure_rate"] = (t) => Div(t.G("messages_failed"), t.G("messages_sent") + t.G("messages_failed")),
        // the marketplace's own fees (migration 61)
        ["listing_fees"] = (t) => t.G("listing_fees"),
        ["service_fees"] = (t) => t.G("service_fees"),
        ["success_fees"] = (t) => t.G("success_fees"),
        ["store_fees"] = (t) => t.G("store_fees"),
        ["balance_fees"] = (t) => t.G("balance_fees"),
    };

    /// <summary>kpiValue(): the KPI over the totals, or null (an unknown KPI, nothing to divide by, or not a finite number).</summary>
    public static double? KpiValue(string key, Totals t)
    {
        ArgumentNullException.ThrowIfNull(t);
        if (!(Kpis.ContainsKey(key) || MarketKpis.ContainsKey(key)) || !Calcs.TryGetValue(key, out var calc)) return null;
        var v = calc(t);
        return v is { } x && double.IsFinite(x) ? x : null;
    }

    /// <summary>change(): the change as a fraction (0.25 is up 25%), or null when there's no fair comparison.</summary>
    public static double? Change(double? now, double? before)
    {
        if (now is null || before is null) return null;
        if (before == 0) return now == 0 ? 0 : null;
        return (now - before) / Math.Abs(before.Value);
    }

    /// <summary>fmtValue(): a number as the dashboard writes it ("–" for none).</summary>
    public static string FmtValue(double? value, string fmt)
    {
        if (value is not { } v || !double.IsFinite(v)) return "–";
        return fmt switch
        {
            "money" => $"${Js.LocaleRound(v)}",
            "pct" => $"{Js.ToFixed(v * 100, v is < 0.1 and > 0 ? 1 : 0)}%",
            "hours" => v < 48 ? $"{Js.ToFixed(v, v < 10 ? 1 : 0)} hrs" : $"{Js.ToFixed(v / 24, 1)} days",
            "days" => $"{Js.ToFixed(v, 1)} days",
            "ratio" => Js.ToFixed(v, 1),
            _ => Js.LocaleRound(v),
        };
    }

    /// <summary>breakdown(): one dimension of a metric (visitors by source, say) as [label, value], biggest first, zeros left out.</summary>
    public static List<(string Label, double Value)> Breakdown(Totals t, string metric, string prefix, bool latest = false)
    {
        ArgumentNullException.ThrowIfNull(t);
        var head = $"{metric}|{prefix}:";
        return (latest ? t.Latest : t.Sum).Where((kv) => kv.Key.StartsWith(head, StringComparison.Ordinal))
            .Select((kv) => (Label: kv.Key[head.Length..], kv.Value)).Where((x) => x.Value > 0)
            .OrderByDescending((x) => x.Value).ToList();
    }

    /// <summary>brisbaneDay(): Brisbane's calendar day (YYYY-MM-DD), shifted by a number of days.</summary>
    public static string BrisbaneDay(int offset, DateTimeOffset from) =>
        TimeZoneInfo.ConvertTime(from.AddDays(offset), Brisbane).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
