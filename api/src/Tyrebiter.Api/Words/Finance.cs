using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The repayment estimate on a listing (src/lib/finance.ts): the lowest advertised "from" rate among the lenders we
/// compare, without naming or recommending one, on the price the buyer pays. Held to the website's answers by exported
/// cases; the comparison rate always goes with it (the National Credit Code's comparison rate rule).
/// </summary>
public static class Finance
{
    private static readonly Dictionary<string, double> Periods = new(StringComparer.Ordinal) { ["weekly"] = 52, ["fortnightly"] = 26, ["monthly"] = 12 };

    /// <summary>repayment(): each period's repayment on a loan, with any balloon left to pay at the end.</summary>
    public static double Repayment(double amount, double ratePct, double months, string freq = "weekly", double balloon = 0)
    {
        var per = Periods[freq];
        var n = Math.Max(1, Js.Round(months / 12 * per));
        var l = Math.Max(0, amount);
        var b = Math.Min(Math.Max(0, balloon), l);
        if (l == 0) return 0;
        var r = ratePct / 100 / per;
        if (r == 0) return (l - b) / n;
        var f = Math.Pow(1 + r, n);
        return (l - (b / f)) * r / (1 - (1 / f));
    }

    private static bool IsNull(JsonNode? n) => n is null;

    /// <summary>estimatePartner(): the active lender with the lowest advertised rate (and a comparison rate) for this amount.</summary>
    public static JsonObject? EstimatePartner(JsonArray partners, double amount)
    {
        JsonObject? best = null;
        var bestRate = 0d;
        foreach (var node in partners)
        {
            if (node is not JsonObject p) continue;
            if (p["kind"] is not JsonValue k || k.GetValueKind() != JsonValueKind.String || k.GetValue<string>() != "finance") continue;
            if (!Js.Truthy(p["active"]) || IsNull(p["rate_from"]) || IsNull(p["comparison_rate"])) continue;
            if (!IsNull(p["min_amount"]) && !(amount >= Js.Number(p["min_amount"]))) continue;
            if (!IsNull(p["max_amount"]) && !(amount <= Js.Number(p["max_amount"]))) continue;
            var rate = Js.Number(p["rate_from"]);
            if (best is null || rate < bestRate)
            {
                best = p;
                bestRate = rate;
            }
        }
        return best;
    }

    /// <summary>
    /// listingEstimate(), as a listing's answer carries it (the website's /api/lots/[id]): null when it shouldn't show (no
    /// lender, too cheap, switched off in settings 'finance'), else the weekly repayment to the dollar, the amount, the
    /// term, the rate, the comparison rate and its example, and whether the price is the Buy Now.
    /// </summary>
    public static JsonObject? ListingEstimate(double price, JsonArray partners, JsonObject? s, bool buyNow)
    {
        if (s?["show_on_listings"] is JsonValue show && show.GetValueKind() == JsonValueKind.False) return null;
        var min = IsNull(s?["min_price"]) ? 3000 : Js.Number(s!["min_price"]);
        if (price == 0 || double.IsNaN(price) || price < min) return null;
        var deposit = IsNull(s?["deposit_pct"]) ? 0 : Js.Number(s!["deposit_pct"]);
        var amount = Js.Round(price * (1 - (deposit / 100)));
        var p = EstimatePartner(partners, amount);
        if (p is null || !Js.Truthy(p["comparison_basis"])) return null;
        var months = IsNull(s?["term_months"]) ? 60 : Js.Number(s!["term_months"]);
        return new JsonObject
        {
            ["weekly"] = Js.Round(Repayment(amount, Js.Number(p["rate_from"]), months, "weekly")),
            ["amount"] = amount,
            ["months"] = months,
            ["rate"] = p["rate_from"]!.DeepClone(),
            ["comparison_rate"] = p["comparison_rate"]!.DeepClone(),
            ["basis"] = p["comparison_basis"]!.DeepClone(),
            ["buyNow"] = buyNow,
        };
    }
}
