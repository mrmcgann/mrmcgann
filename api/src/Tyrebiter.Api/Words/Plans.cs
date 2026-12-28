using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>A listing's package and the extras it pays for (ListingPlan in src/lib/listingPlans.ts).</summary>
public sealed record Plan(string Package, IReadOnlyList<string> Extras)
{
    public JsonObject ToJson() => new() { ["package"] = Package, ["extras"] = new JsonArray(Extras.Select((e) => (JsonNode)e).ToArray()) };
}

/// <summary>
/// The listing plan words and checks (cleanPlan, planName, optionsProblem, bandLabel, planFromMeta in
/// src/lib/listingPlans.ts), with the website's own lists (Search/shared.json, "plans") and exported cases holding them
/// to the website's answers.
/// </summary>
public static class Plans
{
    private sealed record Lists(string[] PackageKeys, string[] ExtraKeys, Dictionary<string, string[]> Included, Dictionary<string, string> PackageNames,
        Dictionary<string, string> ExtraNames, int RunDaysMin, int RunDaysMax, int SubtitleMax, int PartsBand, double[] DefaultBands);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var p = JsonNode.Parse(stream)!["plans"] ?? throw new InvalidOperationException("shared.json has no plans: run api/tools/export-shared.mjs");
        return p.Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's plans are empty");
    }

    public static int PartsBand => Shared.PartsBand;

    /// <summary>PLAN_EXTRAS: every extra a listing can have on top of its package, the money owing check (migration 157) with them.</summary>
    public static IReadOnlyList<string> AllExtras => Shared.ExtraKeys;

    /// <summary>RUN_DAYS_MAX: the longest a listing runs (a part from a stock file runs this long, then a file lists it again).</summary>
    public static int RunDaysMax => Shared.RunDaysMax;

    // each state's clock and the name its time goes by (TZ and ZONE in src/lib/listingPlans.ts; shared.json "zones")
    private static readonly Dictionary<string, (TimeZoneInfo Clock, string Name)> Zones = LoadZones();

    private static Dictionary<string, (TimeZoneInfo, string)> LoadZones()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var z = JsonNode.Parse(stream)!["zones"] as JsonObject ?? throw new InvalidOperationException("shared.json has no zones: run api/tools/export-shared.mjs");
        return z.ToDictionary((kv) => kv.Key, (kv) => (TimeZoneInfo.FindSystemTimeZoneById((string)kv.Value!["tz"]!), (string)kv.Value!["name"]!), StringComparer.Ordinal);
    }

    /// <summary>zoneCity(): a state's clock by its city ("Melbourne"; Brisbane when the state isn't known).</summary>
    public static string ZoneCity(string? state) => (Zones.TryGetValue((state ?? "").ToUpperInvariant(), out var z) ? z : Zones["QLD"]).Name;

    /// <summary>closeLabel(): when a listing closes, on its own state's clock ("Friday 18 December at 7pm Perth time"; Brisbane's when the state isn't known).</summary>
    public static string CloseLabel(DateTimeOffset when, string? state)
    {
        var (clock, name) = Zones.TryGetValue((state ?? "").ToUpperInvariant(), out var z) ? z : Zones["QLD"];
        var t = TimeZoneInfo.ConvertTime(when, clock);
        var hour = t.Hour % 12 == 0 ? 12 : t.Hour % 12;
        var time = (t.Minute == 0 ? $"{hour}" : $"{hour}:{t.Minute:D2}") + (t.Hour < 12 ? "am" : "pm");
        return $"{t.ToString("dddd d MMMM", CultureInfo.InvariantCulture)} at {time} {name} time";
    }

    /// <summary>cleanPlan(): a known package (else Basic) and the known extras it doesn't already include, once each, in order.</summary>
    public static Plan Clean(JsonNode? p)
    {
        var o = p as JsonObject;
        var pkg = o is not null && o.TryGetPropertyValue("package", out var pv) ? Js.String(pv) : "undefined";
        if (!Shared.PackageKeys.Contains(pkg)) pkg = "basic";
        var want = o?["extras"] is JsonArray a ? a.Select((x) => Js.String(x)).Distinct().ToList() : [];
        var extras = want.Where((e) => Shared.ExtraKeys.Contains(e) && !Shared.Included[pkg].Contains(e)).Order(StringComparer.Ordinal).ToList();
        return new(pkg, extras);
    }

    /// <summary>planName(): "Standard + Highlight".</summary>
    public static string Name(JsonNode? plan) => Name(Clean(plan));

    public static string Name(Plan plan) =>
        string.Join(" + ", new[] { Shared.PackageNames[plan.Package] }.Concat(plan.Extras.Select((e) => Shared.ExtraNames[e])));

    /// <summary>planFromMeta(): the plan a payment was for, from its metadata (null when there's none or it isn't JSON).</summary>
    public static Plan? FromMeta(string? raw)
    {
        if (string.IsNullOrEmpty(raw)) return null;
        try
        {
            using var doc = JsonDocument.Parse(raw);
            return Clean(Endpoints.Body.Node(doc.RootElement));
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>optionsProblem(): how long it runs, the hour it closes and the subtitle, checked before they're sent.</summary>
    public static string? OptionsProblem(JsonObject o)
    {
        static double? Opt(JsonObject o, string key) =>
            !o.TryGetPropertyValue(key, out var v) || v is null || (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0) ? null : Js.Number(v);
        static bool Whole(double d) => double.IsFinite(d) && d == Math.Floor(d);
        if (Opt(o, "run_days") is { } days && (!Whole(days) || days < Shared.RunDaysMin || days > Shared.RunDaysMax))
            return $"An auction runs from {Shared.RunDaysMin} to {Shared.RunDaysMax} days.";
        if (Opt(o, "end_hour") is { } hour && (!Whole(hour) || hour < 0 || hour > 23)) return "Choose the hour it closes.";
        var sub = o.TryGetPropertyValue("subtitle", out var sv) && sv is not null ? Js.String(sv) : "";
        sub = Js.Trim(Words.JsSpaces(sub));
        if (sub.Length > Shared.SubtitleMax) return $"A subtitle is up to {Shared.SubtitleMax} characters.";
        if (Words.HasContactDetails(sub)) return "A subtitle can't include a phone number, email or website. Buyers contact you through Tyrebiter.";
        // the reference site's word rules (migration 112): no word over 20 characters, no "<" or ">"
        if (ListItem.HasLongWord(sub)) return ListItem.ListingWord("subtitleWord");
        if (ListItem.HasSubtitleMarks(sub)) return ListItem.ListingWord("subtitleMarks");
        return null;
    }

    /// <summary>bands(): the price band boundaries, [5000, 20000] unless the settings say otherwise.</summary>
    public static (double Low, double High) Bands(JsonNode? selling)
    {
        var b = (selling as JsonObject)?["package_bands"] as JsonArray;
        double Num(int i, double d)
        {
            if (b is null || i >= b.Count || b[i] is null) return d;
            if (b[i] is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0) return d;
            var n = Js.Number(b[i]);
            return double.IsFinite(n) ? n : d;
        }
        return (Num(0, Shared.DefaultBands[0]), Num(1, Shared.DefaultBands[1]));
    }

    /// <summary>CLASSIFIED_BAND: an asking price's bands are 4 to 6 (migration 64), the same price bands as an auction's 0 to 2.</summary>
    public const int ClassifiedBand = 4;

    /// <summary>bandLabel(): "Under $5,000", "$5,000 to $19,999", "$20,000 and over", "Parts and gear" (an asking
    /// price's bands say the same).</summary>
    public static string BandLabel(int band, JsonNode? selling)
    {
        var (lo, hi) = Bands(selling);
        if (band == Shared.PartsBand) return "Parts and gear";
        var b = band >= ClassifiedBand && band <= ClassifiedBand + 2 ? band - ClassifiedBand : band;
        return b >= 2 ? $"{ErrorWords.Money(hi)} and over" : b == 1 ? $"{ErrorWords.Money(lo)} to {ErrorWords.Money(hi - 1)}" : $"Under {ErrorWords.Money(lo)}";
    }
}
