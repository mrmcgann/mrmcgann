using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The words for the database's refusals ("auction_closed", "too_low:500"), exactly as the website says them. The fixed
/// words come from the website's own functions through api/tools/export-error-words.mjs (error-words.json); only the
/// few whose words carry amounts or a reason are written here, and the tests check every code against the website.
/// </summary>
public static partial class ErrorWords
{
    public const string Default = "Something went wrong. Please try again.";
    private static readonly CultureInfo Au = CultureInfo.GetCultureInfo("en-AU");
    private static readonly Data Exported = Data.Load();

    private sealed record Pass(string Bare, string Empty, bool Punct, bool Trim);

    private sealed record Data(
        Dictionary<string, string> FriendlyStatic, Dictionary<string, Pass> Passthrough, Dictionary<string, string> Prefixes,
        Dictionary<string, string> MarketplaceStatic, Dictionary<string, string> FeedbackStatic)
    {
        public static Data Load()
        {
            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Tyrebiter.Api.Words.error-words.json")
                ?? throw new InvalidOperationException("error-words.json is missing: run api/tools/export-error-words.mjs");
            var root = JsonNode.Parse(stream)!.AsObject();
            Dictionary<string, string> Map(JsonNode? n) => n!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!);
            var friendly = root["friendly"]!;
            var pass = friendly["passthrough"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => new Pass(
                (string)kv.Value!["bare"]!, (string)kv.Value!["empty"]!, (bool)kv.Value!["punct"]!, (bool)kv.Value!["trim"]!));
            return new Data(Map(friendly["static"]), pass, Map(friendly["prefixes"]), Map(root["marketplace"]!["static"]), Map(root["feedback"]!["static"]));
        }
    }

    /// <summary>
    /// What the website's friendly() says, and whether the refusal was unexpected (not one of the engine's own codes,
    /// and not bad input), which is worth recording for Site health.
    /// </summary>
    public static (string Text, bool Unexpected) Friendly(string? message)
    {
        var m = message ?? "";
        var code = CodeOf(m);
        var text = Special(m, code)
            ?? (Exported.Passthrough.TryGetValue(code, out var pass) ? PassThrough(m, code, pass)
            : Exported.FriendlyStatic.TryGetValue(code, out var fixedWords) ? fixedWords
            : Exported.Prefixes.FirstOrDefault((p) => code.StartsWith(p.Key, StringComparison.Ordinal)).Value);
        if (text is not null) return (text, false);
        var unexpected = m.Length > 0 && !EngineCode().IsMatch(m.Trim()) && !Benign().IsMatch(m);
        return (Default, unexpected);
    }

    /// <summary>The words that carry an amount or a reason (written here; the export lists them).</summary>
    private static string? Special(string m, string code)
    {
        switch (code)
        {
            case "not_authenticated" or "topup_min" or "topup_max" or "withdrawal_min" or "withdrawal_over" or "withdrawal_waiting" or "balance_short" or "autopay_owe" or "autopay_over":
                return Balance(m);
            case "deposit_short":
                var d = DepositShort(m);
                if (d is null) return null;
                return d.Value.Have > 0
                    ? $"To bid this much you need {Money(d.Value.Need)} of bidding deposit free. You have {Money(d.Value.Have)} free, so add {Money(d.Value.Need - d.Value.Have)}."
                    : $"To bid this much you need a {Money(d.Value.Need)} bidding deposit free. Your deposit is holding other vehicles you're winning, so add {Money(d.Value.Need)}.";
            case "withdraw_too_much":
                var w = JsNumber(After(m, "withdraw_too_much:"));
                return w > 0
                    ? $"You can withdraw up to {Money(w)} right now. The rest is holding vehicles you're winning."
                    : "Your whole deposit is holding vehicles you're winning. You can withdraw it once you're not winning anything.";
            case "too_low":
                var low = JsNumber(After(m, "too_low:"));
                return Truthy(low) ? $"Enter {Money(low)} or more." : "Your bid is too low.";
            case "offer_not_higher":
                var last = JsNumber(After(m, "offer_not_higher:"));
                return Truthy(last) ? $"Offer more than your last offer of {Money(last)}." : "Offer more than your last offer.";
            case "not_ready":
                return m.Contains("not_ready:", StringComparison.Ordinal) ? $"Not ready to publish: {FirstLine(After(m, "not_ready:"))}." : null;
            case "edit_fee":
                // a live listing's reserve or Buy Now price raised into a higher price band (migration 57)
                var fee = EditFee().Match(m);
                return fee.Success ? $"That puts it in a higher price band, so it costs {Cents(JsNumber(fee.Groups[1].Value))} more to list. It comes off your balance." : null;
            default:
                return null;
        }
    }

    /// <summary>"code:the reason" says the reason, capitalised, with a full stop; "code:" and the bare code have their own.</summary>
    private static string PassThrough(string m, string code, Pass pass)
    {
        var marker = code + ":";
        if (!m.Contains(marker, StringComparison.Ordinal)) return pass.Bare;
        var reason = FirstLine(After(m, marker));
        if (pass.Trim) reason = reason.Trim();
        if (reason.Length == 0) return pass.Empty;
        var said = char.ToUpperInvariant(reason[0]) + reason[1..];
        return pass.Punct && said[^1] is '.' or '!' or '?' ? said : said + ".";
    }

    /// <summary>What the website's marketplaceError() says for a whole code, or null.</summary>
    public static string? Marketplace(string? code)
    {
        var c = code ?? "";
        if (c.StartsWith("not_due", StringComparison.Ordinal))
        {
            var rest = c.Contains(':', StringComparison.Ordinal) ? c[(c.IndexOf(':', StringComparison.Ordinal) + 1)..] : "";
            if (rest.StartsWith("the", StringComparison.Ordinal)) rest = "The" + rest[3..];
            return rest + ". Tell us after that.";
        }
        return Exported.MarketplaceStatic.GetValueOrDefault(c);
    }

    /// <summary>What the website's feedbackError() says: fixed words, or the reason passed through.</summary>
    public static string Feedback(string? message)
    {
        var m = message ?? "";
        var parts = m.Split(':');
        if (Exported.FeedbackStatic.TryGetValue(parts[0].Trim(), out var words)) return words;
        var rest = string.Join(':', parts.Skip(1)).Trim();
        return rest.Length > 0 ? char.ToUpperInvariant(rest[0]) + rest[1..] + "." : "That didn't work. Try again.";
    }

    /// <summary>What the website's balanceError() says (with the balance settings' own amounts), or null.</summary>
    public static string? Balance(string? message, BalanceRules? rules = null)
    {
        var m = message ?? "";
        var r = rules ?? BalanceRules.Defaults;
        double N(Regex re) { var g = re.Match(m); return g.Success ? JsNumber(g.Groups[1].Value) : double.NaN; }
        double Or(double v, double fallback) => Truthy(v) ? v : fallback;
        if (m.Contains("not_authenticated", StringComparison.Ordinal)) return $"You need to be authenticated first: top up your balance with at least {Cents(r.MinTopup)}.";
        if (m.Contains("topup_min", StringComparison.Ordinal)) return $"Top up at least {Cents(Or(N(TopupMin()), r.MinTopup))}.";
        if (m.Contains("topup_max", StringComparison.Ordinal)) return $"Top up at most {Cents(Or(N(TopupMax()), r.MaxTopup))} at a time.";
        if (m.Contains("topup_busy", StringComparison.Ordinal)) return "You have several top-ups waiting. Finish or cancel one first.";
        if (m.Contains("bad_method", StringComparison.Ordinal)) return "Choose card, PayID or bank transfer.";
        if (m.Contains("balance_short", StringComparison.Ordinal))
        {
            var g = BalanceShort().Match(m);
            var due = g.Success ? JsNumber(g.Groups[1].Value) : double.NaN;
            var bal = g.Success ? JsNumber(g.Groups[2].Value) : double.NaN;
            return $"This needs {Cents(due)} and your balance has {Cents(Math.Max(Or(bal, 0), 0))}. Top up first.";
        }
        // AutoPay (migration 133): turning it on with something owed, and a fee past what it covers
        if (m.Contains("autopay_owe", StringComparison.Ordinal))
            return $"You owe {Money(Truthy(N(AutoPayOwe())) ? N(AutoPayOwe()) : 0, true)} in fees. Pay it first, then turn AutoPay on.";
        if (m.Contains("autopay_over", StringComparison.Ordinal))
        {
            var g = AutoPayOver().Match(m);
            var due = g.Success ? JsNumber(g.Groups[1].Value) : double.NaN;
            var room = g.Success ? JsNumber(g.Groups[3].Value) : double.NaN;
            return $"This needs {Cents(Truthy(due) ? due : 0)}. AutoPay lets your fees take your balance below zero by up to {Money(Truthy(room) ? room : 0)} between its Thursday charges, and this would take you past that. Pay it by card, or top up first.";
        }
        if (m.Contains("withdrawal_min", StringComparison.Ordinal)) return $"Withdraw at least {Cents(Or(N(WithdrawalMin()), r.SmallestWithdrawal))}.";
        if (m.Contains("withdrawal_over", StringComparison.Ordinal)) return $"Your balance is {Cents(Math.Max(Or(N(WithdrawalOver()), 0), 0))}, so you can't withdraw more than that.";
        if (m.Contains("withdrawal_open", StringComparison.Ordinal)) return "You already have a withdrawal on its way. Wait for it, or cancel it first.";
        if (m.IndexOf("withdrawal_waiting:", StringComparison.Ordinal) is var at and >= 0 && m[(at + 19)..].Split('\n')[0].Trim() is { Length: > 0 } until)
            return $"That cash-out can't be paid before {until}, Brisbane time. How they log in has just been changed, so it waits three days in case it wasn't them.";
        if (m.Contains("withdrawal_closed", StringComparison.Ordinal)) return "That withdrawal has already been paid or cancelled.";
        return null;
    }

    /// <summary>"deposit_short:&lt;needed&gt;:&lt;free&gt;" from the engine: the bidding deposit doesn't cover this amount.</summary>
    public static (double Need, double Have)? DepositShort(string? message)
    {
        var g = DepositShortRe().Match(message ?? "");
        return g.Success ? (JsNumber(g.Groups[1].Value), JsNumber(g.Groups[2].Value)) : null;
    }

    /// <summary>"$5,000", or "$4.10" with cents (the website's money()).</summary>
    public static string Money(double n, bool cents = false)
    {
        if (double.IsNaN(n)) return "$NaN";
        var digits = cents ? 2 : 0;
        var s = Math.Round(Math.Abs(n), digits, MidpointRounding.AwayFromZero).ToString(cents ? "N2" : "N0", Au);
        // "−$5" for less than nothing, like a balance that's owed
        return $"{(n < 0 && s.Any((c) => c is >= '1' and <= '9') ? "−" : "")}${s}";
    }

    /// <summary>Whole dollars, or dollars and cents when there are cents (the balance's cents()).</summary>
    public static string Cents(double n) => Money(n, double.IsNaN(n) || Math.Round(n * 100, MidpointRounding.AwayFromZero) % 100 != 0);

    /// <summary>The code a refusal starts with ("too_low" in "too_low:500").</summary>
    internal static string CodeOf(string m)
    {
        var i = m.IndexOf(':', StringComparison.Ordinal);
        return (i < 0 ? m : m[..i]).Trim();
    }

    /// <summary>The text after the first marker, up to the next one (JavaScript's split(marker)[1]); empty when absent.</summary>
    private static string After(string m, string marker)
    {
        var i = m.IndexOf(marker, StringComparison.Ordinal);
        if (i < 0) return "\u0000"; // absent: JavaScript reads undefined, which is no number
        var rest = m[(i + marker.Length)..];
        var next = rest.IndexOf(marker, StringComparison.Ordinal);
        return next < 0 ? rest : rest[..next];
    }

    private static string FirstLine(string s) => s.Split('\n')[0];

    /// <summary>JavaScript's Number(): blank is 0, a number is itself, anything else isn't a number.</summary>
    internal static double JsNumber(string? s)
    {
        if (s is null || s == "\u0000") return double.NaN;
        var t = s.Trim();
        if (t.Length == 0) return 0;
        return JsNumeric().IsMatch(t) && double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : double.NaN;
    }

    private static bool Truthy(double v) => !double.IsNaN(v) && v != 0;

    [GeneratedRegex(@"^[a-z][a-z_]+(:|\z)")] private static partial Regex EngineCode();
    [GeneratedRegex(@"invalid input syntax|invalid input value|out of range|value too long|violates check constraint|malformed|unsupported Unicode escape sequence|invalid byte sequence|JSON object requested, multiple \(or no\) rows|Results contain 0 rows", RegexOptions.IgnoreCase)] private static partial Regex Benign();
    [GeneratedRegex(@"deposit_short:(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)")] private static partial Regex DepositShortRe();
    [GeneratedRegex(@"topup_min:([\d.]+)")] private static partial Regex TopupMin();
    [GeneratedRegex(@"topup_max:([\d.]+)")] private static partial Regex TopupMax();
    [GeneratedRegex(@"balance_short:([\d.]+):(-?[\d.]+)")] private static partial Regex BalanceShort();
    [GeneratedRegex(@"autopay_owe:([\d.]+)")] private static partial Regex AutoPayOwe();
    [GeneratedRegex(@"autopay_over:([\d.]+):(-?[\d.]+):([\d.]+)")] private static partial Regex AutoPayOver();
    // JavaScript's /\bedit_fee:([\d.]+)/: its \b and \d are ASCII only
    [GeneratedRegex(@"(?<![A-Za-z0-9_])edit_fee:([0-9.]+)")] internal static partial Regex EditFee();
    [GeneratedRegex(@"withdrawal_min:([\d.]+)")] private static partial Regex WithdrawalMin();
    [GeneratedRegex(@"withdrawal_over:(-?[\d.]+)")] private static partial Regex WithdrawalOver();
    [GeneratedRegex(@"^[+-]?(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?$")] private static partial Regex JsNumeric();
}

/// <summary>The balance settings (settings key "balance"), with the defaults migration 50 stores (balanceRules()).</summary>
public sealed record BalanceRules(double MinTopup, double MaxTopup, double FeeRate, double FeeMin, double WithdrawalFee, double MinWithdrawal)
{
    public static readonly BalanceRules Defaults = new(10, 10000, 0.025, 1, 4.1, 10);

    /// <summary>The smallest withdrawal (request_withdrawal()): the minimum, and always more than the fee.</summary>
    public double SmallestWithdrawal => Math.Max(MinWithdrawal, WithdrawalFee + 1);

    public static BalanceRules From(JsonNode? s)
    {
        static double Num(JsonNode? v, double d)
        {
            if (v is null) return d;
            if (v.GetValueKind() == JsonValueKind.Number) return v.GetValue<double>();
            if (v.GetValueKind() == JsonValueKind.String) { var t = v.GetValue<string>(); return t.Length > 0 && double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out var x) ? x : d; }
            return d;
        }
        return new(Num(s?["min_topup"], 10), Num(s?["max_topup"], 10000), Num(s?["topup_fee_rate"], 0.025), Num(s?["topup_fee_min"], 1),
            Num(s?["withdrawal_fee"], 4.1), Num(s?["min_withdrawal"], 10));
    }
}
