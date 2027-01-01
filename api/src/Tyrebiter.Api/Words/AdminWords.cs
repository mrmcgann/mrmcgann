using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Admin's words and rules (src/lib/adminWords.ts, redact.ts): the door, Site health's messages, the settings staff can
/// change with the checks each must pass, and what goes in the admin log. The words come from Search/shared.json
/// ("admin"); exported cases hold every rule here to the website's (api/tools/admin-cases.mjs).
/// </summary>
public static class AdminWords
{
    internal static readonly JsonObject Shared = Load("admin");
    private static readonly JsonObject Ads = Load("ads");
    private static readonly Regex Secret = Rx(Shared["secret"]!);
    private static readonly Regex AdContact = Rx(Ads["contact"]!);
    private static readonly Regex IsoDay = JsRegex.Create(@"^\d{4}-\d{2}-\d{2}$");
    private static readonly string[] AdSpots = [.. Ads["spots"]!.AsArray().Select((x) => (string)x!)];
    private static readonly string[] PayModes = ["hold", "transfer", "deposit"];
    private static readonly string[] Formats = ["weekly", "live"];
    private static readonly string[] AfterStates = ["QLD", "NSW", "WA", "SA", "TAS", "ACT", "NT"];

    /// <summary>SETTING_KEYS: the settings staff can change from Admin → Settings.</summary>
    public static readonly IReadOnlyList<string> SettingKeys = [.. Shared["settingKeys"]!.AsArray().Select((x) => (string)x!)];

    /// <summary>QUICK_FIXES: the one-press fixes, with their button and what each does.</summary>
    public static readonly IReadOnlyDictionary<string, (string Label, string Does)> QuickFixes = Shared["quickFixes"]!.AsObject()
        .ToDictionary((kv) => kv.Key, (kv) => ((string)kv.Value!["label"]!, (string)kv.Value!["does"]!), StringComparer.Ordinal);

    /// <summary>INSIGHT_SERIES: the daily lines Admin → Insights charts.</summary>
    public static readonly IReadOnlyList<string> InsightSeries = [.. Shared["insights"]!["series"]!.AsArray().Select((x) => (string)x!)];

    /// <summary>INSIGHT_PERIODS: the periods Admin → Insights compares, in days.</summary>
    public static readonly IReadOnlyList<int> InsightPeriods = [.. Shared["insights"]!["periods"]!.AsArray().Select((x) => (int)x!)];

    private static readonly string[] AuditTargets = [.. Shared["auditTargets"]!.AsArray().Select((x) => (string)x!)];

    /// <summary>auditTarget(): what an admin action was about, for the admin log (the first of AUDIT_TARGETS the request names).</summary>
    public static string? AuditTarget(JsonNode? body)
    {
        if (body is not JsonObject t) return null;
        foreach (var k in AuditTargets)
            if (t.TryGetPropertyValue(k, out var v) && v is not null) return $"{k}:{AskWords.CutText(Js.String(v), 80)}";
        return null;
    }

    private static JsonObject Load(string section)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)![section] as JsonObject ?? throw new InvalidOperationException($"shared.json has no {section}: run api/tools/export-shared.mjs");
    }

    private static Regex Rx(JsonNode rx) => JsRegex.Create((string)rx["source"]!, ((string?)rx["flags"] ?? "").Contains('i', StringComparison.Ordinal));

    /// <summary>One of ADMIN_WORDS.</summary>
    public static string Word(string key) => (string)Shared["words"]![key]!;

    /// <summary>One of FIX_WORDS (src/lib/claudeBrief.ts).</summary>
    public static string FixWord(string key) => (string)Shared["fix"]![key]!;

    private static string Plural(double n, string one) => $"{Js.NumberToString(n)} {(n == 1 ? one : one + "s")}";

    private static bool Truthy(double n) => n != 0 && !double.IsNaN(n);

    /// <summary>runMessage(): what "Run the checks" says.</summary>
    public static string RunMessage(double bad, double watch) =>
        Truthy(bad) ? $"Checked. {Plural(bad, "problem")} to fix." : Truthy(watch) ? $"Checked. {Plural(watch, "thing")} to keep an eye on." : "Checked. Everything's running normally.";

    /// <summary>errorStatusMessage(): what marking an error says.</summary>
    public static string ErrorStatusMessage(string? status) => status switch
    {
        "fixed" => "Marked fixed. If it happens again it reopens here.",
        "ignored" => "Ignored. It's still counted, but it won't count towards the checks.",
        _ => "Reopened.",
    };

    /// <summary>clockRunMessage(): what "Run the clock now" did.</summary>
    public static string ClockRunMessage(double closed, double finished, double sent, double failed) =>
        $"Done. Closed {Plural(closed, "listing")}, finished {Plural(finished, "sale")} and sent {Plural(sent, "message")}{(Truthy(failed) ? $" ({Js.NumberToString(failed)} failed)" : "")}.";

    /// <summary>retryMessage(): how many failed messages went back in the queue.</summary>
    public static string RetryMessage(double n) => Truthy(n) ? $"{Plural(n, "message")} put back in the queue. They go out within a minute." : Word("noRetries");

    /// <summary>letGoMessage(): how many of what was holding the database up were ended.</summary>
    public static string LetGoMessage(double n) => Truthy(n)
        ? $"{(n == 1 ? "It's" : $"{Js.NumberToString(n)} of them are")} ended, and what {(n == 1 ? "it" : "they")} had begun is undone. Everything behind {(n == 1 ? "it" : "them")} goes on."
        : Word("nothingHeld");

    /// <summary>healthSettings(): Site health's own settings as saved (alerts and texts on unless switched off; the size limit 0.5 GB to 4 TB).</summary>
    public static JsonObject HealthSettings(JsonNode? current, JsonObject b)
    {
        ArgumentNullException.ThrowIfNull(b);
        var v = new JsonObject();
        if (current is JsonObject o) foreach (var (k, x) in Js.Entries(o)) v[k] = x?.DeepClone();
        var limit = b.ContainsKey("db_limit_gb") ? Js.Number(b["db_limit_gb"]) : double.NaN;
        var kept = v["db_limit_gb"]?.DeepClone() ?? JsonValue.Create(8);
        v["alerts"] = !(b["alerts"] is JsonValue a && a.GetValueKind() == JsonValueKind.False);
        v["sms"] = !(b["sms"] is JsonValue s && s.GetValueKind() == JsonValueKind.False);
        v["db_limit_gb"] = limit >= 0.5 && limit <= 4096 ? JsonValue.Create(limit) : kept;
        return v;
    }

    /// <summary>cleanSetting(): a setting as staff send it, and the value to save, or what's wrong with it.</summary>
    public static (JsonNode? Value, string? Error) CleanSetting(JsonNode? key, JsonNode? value)
    {
        if (key is not JsonValue kv || kv.GetValueKind() != JsonValueKind.String || !SettingKeys.Contains((string)kv!)) return (null, Word("unknownSetting"));
        var name = (string)kv!;
        // our ad spots: which are on, which show the "Ad space" card, and the email for advertising enquiries
        if (name == "ads") return CleanAdSettings(value);
        // the settings table needs a value (a setting can't be emptied, only changed)
        if (value is null) return (null, Word("noValue"));
        var v = value as JsonObject;
        bool Has(string k) => v is not null && v.ContainsKey(k);
        double Num(string k) => Has(k) ? Js.Number(v![k]) : double.NaN;
        string Str(string k) => Js.String(v![k]);
        static (JsonNode?, string?) No(string words) => (null, words);
        if (name == "security" && (value is not JsonObject o || o["admin_mfa"] is not JsonValue mfa || mfa.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False) || o.Count != 1))
            return No("Choose whether admins need two-step sign-in.");
        if (name == "fees")
        {
            if (Num("surcharge_rate") > 0) return No("Card surcharges on Visa, Mastercard and eftpos are banned from 1 October 2026. Keep it at 0.");
            if (Num("late_interest_rate") < 0 || Num("late_interest_rate") > 20) return No("Keep interest on overdue balances between 0 and 20% a year. A higher rate risks being an unfair term.");
            if (Has("pay_mode") && !PayModes.Contains(Str("pay_mode"))) return No("Choose the card hold, no deposit or bidding deposit.");
            // the tiered premium and the card hold (migration 40)
            if (Has("premium_rate_high") && !(Num("premium_rate_high") >= 0 && Num("premium_rate_high") <= 0.3)) return No("Keep the premium rate above the tier between 0 and 0.3 (30%).");
            if (Has("premium_rate_high") != Has("premium_tier")) return No("A tiered premium needs both the rate above the tier and the tier itself (or neither).");
            if (Has("premium_tier") && !(Num("premium_tier") >= 1000)) return No("The tier must be at least $1,000.");
            if (v?["pay_mode"] is JsonValue pm && pm.GetValueKind() == JsonValueKind.String && (string)pm! == "hold"
                && !(Num("hold_amount") >= 100 && Num("hold_high") >= Num("hold_amount") && Num("hold_high_from") > 0))
                return No("Set the card hold: at least $100, the bigger hold no less than it, and the price the bigger hold starts from.");
            if (Has("hold_high") && Num("hold_high") > 10000) return No("Keep the card hold at $10,000 or less: a bigger hold risks being an unfair deposit.");
        }
        if (name == "auction" && Has("format") && !Formats.Contains(Str("format"))) return No("Choose the weekly or the live auction.");
        if (name == "fees")
        {
            if (Has("deposit_rate") && !(Num("deposit_rate") >= 0.02 && Num("deposit_rate") <= 0.5)) return No("Keep the bidding deposit between 0.02 (2%) and 0.5 (50%) of the bid limit.");
            if (Has("deposit_min") && !(Num("deposit_min") >= 50)) return No("The minimum bidding deposit must be at least $50.");
            var min = v?["deposit_min"] is { } m ? Js.Number(m) : 0;
            if (Has("deposit_cap") && Num("deposit_cap") != 0 && !(Num("deposit_cap") >= min)) return No("The no-limit deposit must be 0 (no cap) or at least the minimum deposit.");
        }
        // selling after the auction: never Victoria (a consigned vehicle can only be sold there at auction)
        if (name == "selling" && Has("after_auction_states") && (v!["after_auction_states"] is not JsonArray states || states.Any((x) => !AfterStates.Contains(x is null ? "null" : Js.String(x)))))
            return No("Choose from QLD, NSW, WA, SA, TAS, ACT and NT. Victoria can't be switched on: a consigned vehicle can only be sold there at auction.");
        // the licence Queensland's appointment form prints (Form 9, Part 2)
        if (name == "business" && Js.Truthy(v?["qld_licence_expiry"]) && !IsoDay.IsMatch(Str("qld_licence_expiry"))) return No("Enter the licence's expiry date.");
        if (name == "business" && (v?["qld_licence_no"] is { } no ? Js.String(no) : "").Length > 40) return No("Check the licence number.");
        return (value, null);
    }

    /// <summary>cleanAdSettings() in src/lib/ads.ts: the ad spots' settings tidied, or what's wrong with them.</summary>
    public static (JsonNode? Value, string? Error) CleanAdSettings(JsonNode? raw)
    {
        var v = raw as JsonObject ?? [];
        foreach (var key in new[] { "spots", "placeholder" })
        {
            if (v[key] is not JsonObject o) return (null, "Choose which spots are on.");
            foreach (var (k, x) in Js.Entries(o))
                if (!AdSpots.Contains(k) || x is not JsonValue b || b.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return (null, "Choose which spots are on.");
        }
        var contact = Js.Trim(v["contact"] is { } c ? Js.String(c) : "");
        if (contact.Length > 0 && (!AdContact.IsMatch(contact) || contact.Length > 120)) return (null, "Check the email address for advertising enquiries.");
        JsonObject Flags(string key)
        {
            var o = v[key] as JsonObject;
            var d = Ads["defaults"]![key]!.AsObject();
            var f = new JsonObject();
            foreach (var spot in AdSpots) f[spot] = o?[spot] is JsonValue x && x.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? x.DeepClone() : d[spot]?.DeepClone();
            return f;
        }
        return (new JsonObject { ["spots"] = Flags("spots"), ["placeholder"] = Flags("placeholder"), ["contact"] = contact.Length > 0 && AdContact.IsMatch(contact) ? contact : "" }, null);
    }

    /// <summary>
    /// auditDetail(): what goes in the admin log from a request: field names and short values (cut without splitting a
    /// character), never bank details, passwords, secrets, codes, card numbers or dates of birth.
    /// </summary>
    public static JsonObject AuditDetail(JsonNode? body, int depth = 0)
    {
        var o = new JsonObject();
        if (body is not JsonObject b) return o;
        foreach (var (k, v) in Js.Entries(b).Take(30))
        {
            if (Secret.IsMatch(k)) o[k] = "•••";
            else if (v is JsonValue s && s.GetValueKind() == JsonValueKind.String)
            {
                var t = (string)s!;
                o[k] = t.Length > 200 ? AskWords.CutText(t, 200) + "…" : AskWords.CutText(t, 200);
            }
            else if (v is null) o[k] = null;
            else if (v is JsonValue x) o[k] = x.DeepClone();
            else if (v is JsonArray a) o[k] = $"[{a.Count} items]";
            else o[k] = depth < 1 ? AuditDetail(v, depth + 1) : "{…}";
        }
        return o;
    }
}
