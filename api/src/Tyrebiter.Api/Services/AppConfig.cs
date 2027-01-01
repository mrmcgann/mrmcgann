using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>The site's own details for the apps (configuration, not settings). Status: the status page kept apart from the
/// site, once it's set up (docs/legal-basis.md sections 56 and 59: the apps keep it, for when they can't reach us).</summary>
public sealed record AppEnv(string SiteUrl, string Phone, string SupportEmail, string LegalName, string Abn, bool TestMode, bool Stripe, bool Sms,
    string? IosStore, string? AndroidStore, string? Status = null, bool Photo = false, bool Describe = false, bool Background = false, bool Owing = false,
    double? Check = null, double? Report = null, bool Inspections = false, bool Mechanics = false, bool Value = false, bool ValueShown = false, bool ValuePlates = false, bool Couriers = false,
    bool Reading = false, JsonObject? Showroom = null);

/// <summary>
/// What the apps read at start-up (/api/app/config): appConfig() in src/lib/appConfig.ts, worked out the same way from the
/// same public settings, with the marketplace's overlay (marketplaceSettings()). The lists come from the website's own
/// (Search/shared.json, "appConfig"), and exported cases hold the two together, JavaScript's ways with odd values
/// included.
/// </summary>
public static partial class AppConfig
{
    private sealed record Lists(JsonObject DefaultFees, JsonObject MarketFees, string[] MarketCategories, string[] MarketStates, int LateBidMinutes,
        int MechanicFeeDefault, string[] Categories, string[] States, string Busy, string TooFast, string Moving, JsonObject Held, JsonObject Once);

    private static readonly string[] Days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    private static readonly string[] PriceKeys = ["packages", "package_bands", "extras", "parts", "free_relist_days", "private_limit", "store_price", "store_setup",
        "classified_packages", "classified_days", "renew_days", "renew_window_days", "dealer_packages", "dealer_limits", "services"];
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var root = JsonNode.Parse(stream)!;
        var a = root["appConfig"] ?? throw new InvalidOperationException("shared.json has no appConfig: run api/tools/export-shared.mjs");
        static string[] Strings(JsonNode? n) => n!.AsArray().Select((x) => (string)x!).ToArray();
        return new(a["defaultFees"]!.AsObject(), a["marketFees"]!.AsObject(), Strings(a["marketCategories"]), Strings(a["marketStates"]),
            (int)a["lateBidMinutes"]!, (int)a["mechanicFeeDefault"]!, Strings(root["categories"]), Strings(root["states"]), (string)a["busy"]!, (string)a["tooFast"]!, (string)a["moving"]!, a["held"]!.AsObject(), a["once"]!.AsObject());
    }

    /// <summary>ONCE (src/lib/errorWords.ts): what's said of a press sent again (Endpoints/Once.cs).</summary>
    public static string Once(string key) => (string?)Shared.Once[key] ?? throw new KeyNotFoundException($"shared.json has no words for {key}");

    /// <summary>BUSY (src/lib/errorWords.ts): what someone's told when the database is too busy or can't be reached.</summary>
    public static string Busy => Shared.Busy;

    /// <summary>TOO_FAST (src/lib/errorWords.ts): and when one machine's asking faster than anybody reads (Security/Floods.cs).</summary>
    public static string TooFast => Shared.TooFast;

    /// <summary>MOVING (src/lib/errorWords.ts): and while everyone's being moved to the other city.</summary>
    public static string Moving => Shared.Moving;

    /// <summary>HELD (src/lib/errorWords.ts): and while our team's shut something to look into it (Security/EndedSessions.cs).</summary>
    public static string Held(string door) => (string?)Shared.Held[door] ?? throw new KeyNotFoundException($"shared.json has no words for {door}");

    private static JsonObject ObjectOrEmpty(JsonNode? n) => n as JsonObject ?? [];

    private static JsonObject Copy(JsonNode? n) => (JsonObject?)(n as JsonObject)?.DeepClone() ?? [];

    /// <summary>isMarketplace(): selling.model is exactly "platform".</summary>
    public static bool IsMarketplace(JsonNode? selling) =>
        selling is JsonObject s && s["model"] is JsonValue m && m.GetValueKind() == JsonValueKind.String && m.GetValue<string>() == "platform";

    /// <summary>marketplaceSettings(): the public settings as the marketplace means them (applying it twice changes nothing).</summary>
    public static JsonObject Overlay(JsonObject raw)
    {
        var s = (JsonObject)raw.DeepClone();
        if (!IsMarketplace(s["selling"])) return s;
        var fees = Copy(s["fees"]);
        foreach (var (k, v) in Shared.MarketFees) fees[k] = v?.DeepClone();
        var auction = Copy(s["auction"]);
        auction["live_only"] = false;
        auction["format"] = "own";
        auction["extend_minutes"] = Shared.LateBidMinutes;
        var selling = Copy(s["selling"]);
        selling["categories"] = new JsonArray(Shared.MarketCategories.Select((c) => (JsonNode)c).ToArray());
        selling["states"] = new JsonArray(Shared.MarketStates.Select((c) => (JsonNode)c).ToArray());
        selling["unregistered_only"] = false;
        selling["after_auction_states"] = new JsonArray();
        s["fees"] = fees;
        s["auction"] = auction;
        s["selling"] = selling;
        return s;
    }

    private static bool IsTrue(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.True;

    private static bool IsFalse(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.False;

    private static bool IsString(JsonNode? n, string s) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == s;

    /// <summary>Number(x) for a value that may be missing (undefined: NaN).</summary>
    private static double Num(JsonObject o, string key) => o.TryGetPropertyValue(key, out var v) ? Js.Number(v) : double.NaN;

    /// <summary>A number as JSON.stringify writes it (Infinity and NaN as null).</summary>
    private static JsonValue? Number(double d) => double.IsFinite(d) ? (d == Math.Floor(d) && Math.Abs(d) < 1e15 ? JsonValue.Create((long)d) : JsonValue.Create(d)) : null;

    /// <summary>The fees as the website reads them ({ ...DEFAULT_FEES, ...settings.fees }, with the marketplace's overlay).</summary>
    public static JsonObject Fees(JsonObject raw)
    {
        var fees = (JsonObject)Shared.DefaultFees.DeepClone();
        foreach (var (k, v) in ObjectOrEmpty(Overlay(raw)["fees"])) fees[k] = v?.DeepClone();
        return fees;
    }

    /// <summary>payMode(): how winners pay, from the fees ("direct" in the marketplace; an unknown one is "transfer").</summary>
    public static string PayMode(JsonObject fees) =>
        fees["pay_mode"] is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() is "card" or "deposit" or "hold" or "direct" ? v.GetValue<string>() : "transfer";

    public static JsonObject Build(JsonObject raw, AppEnv env)
    {
        var settings = Overlay(raw);
        var app = ObjectOrEmpty(settings["app"]);
        var auction = ObjectOrEmpty(settings["auction"]);
        var selling = ObjectOrEmpty(settings["selling"]);

        var fees = (JsonObject)Shared.DefaultFees.DeepClone();
        foreach (var (k, v) in ObjectOrEmpty(settings["fees"])) fees[k] = v?.DeepClone();

        JsonNode? Or(JsonNode? v, string fallback) => Js.Truthy(v) ? v!.DeepClone() : JsonValue.Create(fallback);
        var payDays = Num(auction, "payment_days");
        var mechanicFee = Num(selling, "mechanic_fee");

        var prices = new JsonObject();
        foreach (var k in PriceKeys)
            if (selling.TryGetPropertyValue(k, out var v)) prices[k] = v?.DeepClone();

        return new JsonObject
        {
            ["fees"] = fees,
            ["minVersion"] = new JsonObject { ["ios"] = Or(app["min_ios"], "1.0.0"), ["android"] = Or(app["min_android"], "1.0.0") },
            ["notice"] = Js.Truthy(app["notice"]) ? app["notice"]!.DeepClone() : null,
            ["siteUrl"] = env.SiteUrl,
            ["phone"] = env.Phone,
            ["supportEmail"] = env.SupportEmail,
            ["legalName"] = env.LegalName,
            ["abn"] = env.Abn,
            ["testMode"] = env.TestMode,
            ["stripe"] = env.Stripe,
            ["sms"] = env.Sms,
            ["stores"] = new JsonObject { ["ios"] = string.IsNullOrEmpty(env.IosStore) ? null : env.IosStore, ["android"] = string.IsNullOrEmpty(env.AndroidStore) ? null : env.AndroidStore },
            ["status"] = string.IsNullOrEmpty(env.Status) ? null : env.Status,
            ["photoSearch"] = env.Photo,
            ["describe"] = env.Describe,
            // background checks on vehicles (migration 157), and whether money owing can be read too
            ["background"] = new JsonObject { ["on"] = env.Background, ["owing"] = env.Background && env.Owing },
            // what can be bought or booked before you buy, or for a listing of your own (migrations 159 and 160)
            ["vehicle"] = new JsonObject { ["check"] = env.Check, ["report"] = env.Report, ["inspections"] = env.Inspections, ["mechanics"] = env.Mechanics },
            // Value my car (migration 161): the page, its place in the menus, and by number plate too
            ["value"] = new JsonObject { ["on"] = env.Value, ["shown"] = env.Value && env.ValueShown, ["plates"] = env.Value && env.ValuePlates },
            // couriers (migration 162): estimates in Start a listing and on shipping templates, and booking one
            ["couriers"] = env.Couriers,
            // Reviews & advice, once there's something in it, and the New Car Showroom: ours, or a partner's own (migration 168)
            ["reading"] = env.Reading, ["showroom"] = env.Showroom?.DeepClone(),
            ["liveOnly"] = IsTrue(auction["live_only"]),
            ["auctionFormat"] = IsString(auction["format"], "live") ? "live" : IsString(auction["format"], "own") ? "own" : "weekly",
            ["weeklyLine"] = WeeklyLine(auction),
            ["payDays"] = Number(double.IsNaN(payDays) || payDays == 0 ? 3 : payDays),
            ["mechanic"] = new JsonObject
            {
                ["on"] = !IsFalse(selling["mechanic"]),
                ["fee"] = double.IsFinite(mechanicFee) && mechanicFee >= 0 ? Number(Js.Round(mechanicFee)) : Shared.MechanicFeeDefault,
            },
            ["sell"] = new JsonObject
            {
                ["categories"] = new JsonArray(SellCategories(selling).Select((c) => (JsonNode)c).ToArray()),
                ["states"] = new JsonArray(SellStates(selling).Select((c) => (JsonNode)c).ToArray()),
                ["unregisteredOnly"] = IsTrue(selling["unregistered_only"]),
            },
            ["marketplace"] = IsMarketplace(settings["selling"]),
            ["balance"] = BalanceRules(ObjectOrEmpty(settings["balance"])),
            ["prices"] = prices,
        };
    }

    /// <summary>sellCategories(): the known categories in the list (as text), else trucks.</summary>
    private static List<string> SellCategories(JsonObject selling)
    {
        var ok = selling["categories"] is JsonArray a ? a.Select((x) => Js.String(x)).Where((k) => Shared.Categories.Contains(k)).ToList() : [];
        return ok.Count > 0 ? ok : ["trucks"];
    }

    /// <summary>sellStates(): the state codes in the list (upper case, once each), else Queensland.</summary>
    private static List<string> SellStates(JsonObject selling)
    {
        var ok = selling["states"] is JsonArray a ? a.Select((x) => Js.String(x).ToUpperInvariant()).Where((k) => Shared.States.Contains(k)).Distinct().ToList() : [];
        return ok.Count > 0 ? ok : ["QLD"];
    }

    /// <summary>balanceRules(): each value as a number, or its default when it's missing, empty or not a number.</summary>
    private static JsonObject BalanceRules(JsonObject b)
    {
        JsonNode? N(string key, double d)
        {
            if (!b.TryGetPropertyValue(key, out var v) || v is null || (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0)) return Number(d);
            var n = Js.Number(v);
            return Number(double.IsFinite(n) ? n : d);
        }
        return new JsonObject
        {
            ["minTopup"] = N("min_topup", 10),
            ["maxTopup"] = N("max_topup", 10000),
            ["feeRate"] = N("topup_fee_rate", 0.025),
            ["feeMin"] = N("topup_fee_min", 1),
            ["withdrawalFee"] = N("withdrawal_fee", 4.1),
            ["minWithdrawal"] = N("min_withdrawal", 10),
        };
    }

    /// <summary>weeklyLine(): "Bidding opens Monday 11am and closes Thursday from 8pm (Brisbane time)".</summary>
    private static string WeeklyLine(JsonObject auction)
    {
        var w = ObjectOrEmpty(auction["weekly"]);
        static string Day(JsonObject w, string key, int dflt, string name)
        {
            var n = Num(w, key);
            if (double.IsNaN(n) || n == 0) n = dflt;
            var i = n - 1;
            return i >= 0 && i < 7 && i == Math.Floor(i) ? Days[(int)i] : name;
        }
        return $"Bidding opens {Day(w, "open_day", 1, "Monday")} {ClockText(w["open_time"], "11:00")} and closes {Day(w, "close_day", 4, "Thursday")} from {ClockText(w["close_time"], "20:00")} (Brisbane time)";
    }

    /// <summary>clockText(): "11am", "8pm", "8:30pm" from "20:30".</summary>
    private static string ClockText(JsonNode? hhmm, string fallback)
    {
        var m = Clock().Match(Js.Truthy(hhmm) ? Js.String(hhmm) : "");
        if (!m.Success) m = Clock().Match(fallback);
        if (!m.Success) return fallback;
        var h = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
        var min = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
        var h12 = ((h + 11) % 12) + 1;
        return $"{h12}{(min != 0 ? $":{min:D2}" : "")}{(h < 12 ? "am" : "pm")}";
    }

    [GeneratedRegex("^([0-9]{1,2}):([0-9]{2})")] private static partial Regex Clock();
}
