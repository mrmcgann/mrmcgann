using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Shipping estimates and Book a courier (migration 162; src/lib/courier.ts, through Search/shared.json, "courier"): its limits, the
/// places an estimate's worked out to, the ways an estimate can go on a listing (<see cref="Choices"/> = estimateChoices()), a courier's
/// price in words (<see cref="Option"/> = courierOption()), and what the API says. The website and both apps show what this gives them.
/// </summary>
public static class CourierWords
{
    public sealed record Limit(int EstimatesHour, int QuotesHour, int QuotesDay, int SiteDay);
    public sealed record Spot(string Suburb, string Postcode);
    public sealed record Place(string State, Spot City, Spot? Region);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly JsonObject Shared = Load();

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["courier"] as JsonObject ?? throw new InvalidOperationException("shared.json has no courier: run api/tools/export-shared.mjs");
    }

    public static Limit Limits { get; } = Shared["limits"].Deserialize<Limit>(ReadOptions)!;

    /// <summary>COURIER_PLACES: each state's main city, and a regional one.</summary>
    public static IReadOnlyList<Place> Places { get; } = Shared["places"].Deserialize<List<Place>>(ReadOptions)!;

    private static readonly (string Key, int From, int To)[] Times = [.. Shared["times"]!.AsArray().Select((t) =>
    {
        var key = (string)t!;
        var ends = key.Split('-').Select((x) => int.Parse(x, CultureInfo.InvariantCulture)).ToArray();
        return (key, ends[0], ends[^1]);
    })];

    /// <summary>COURIER_SAID.</summary>
    public static string Said(string key) => (string)Shared["said"]![key]!;

    private static string Words(string key) => (string)Shared["estimate"]![key]!;

    /// <summary>estimateTime(): the delivery time a template gives a price that takes this many business days, the first that covers it.</summary>
    public static string EstimateTime(int? from, int? to)
    {
        var a = Math.Max(1, from ?? 1);
        var b = Math.Max(a, to is null or 0 ? a : to.Value);
        foreach (var t in Times) if (t.From <= a && t.To >= b) return t.Key;
        foreach (var t in Times) if (t.To >= b) return t.Key;
        return Times[^1].Key;
    }

    private static (int, int)? Days(JsonNode? place) => place?["days"] is JsonArray { Count: > 1 } d ? ((int)Js.Number(d[0]), (int)Js.Number(d[1])) : null;

    private static JsonObject Option(string label, double cost, string to, (int From, int To)? days) =>
        new() { ["label"] = label, ["cost"] = cost, ["to"] = to, ["time"] = EstimateTime(days?.From, days?.To) };

    /// <summary>estimateChoices(): a price for each state that covers its regional areas, one for each main city (when that's any cheaper), and
    /// the dearest of them Australia-wide (when a courier goes to every state).</summary>
    public static JsonArray Choices(JsonArray states)
    {
        ArgumentNullException.ThrowIfNull(states);
        static (int, int)? Span(IReadOnlyList<(int From, int To)> days) => days.Count == 0 ? null : (days.Min((d) => d.From), days.Max((d) => d.To));
        var all = states.OfType<JsonObject>().Select((s) =>
        {
            var spots = new[] { s["city"], s["region"] }.OfType<JsonObject>().ToList();
            var days = spots.Select((x) => Days(x)).Where((d) => d is not null).Select((d) => d!.Value).ToList();
            return (State: (string)s["state"]!, Price: spots.Count == 0 ? (double?)null : spots.Max((x) => Js.Number(x["price"])), Days: Span(days), City: s["city"] as JsonObject);
        }).Where((s) => s.Price is not null).ToList();
        var ways = new JsonArray();
        if (all.Count == 0) return ways;
        string Name(string state) => (string?)Shared["states"]![state] ?? state;
        ways.Add(new JsonObject
        {
            ["key"] = "region", ["title"] = Words("region"), ["note"] = Words("regionNote"),
            ["options"] = new JsonArray([.. all.Select((s) => (JsonNode)Option(Words("toState").Replace("{place}", Name(s.State), StringComparison.Ordinal), s.Price!.Value, s.State, s.Days))]),
        });
        if (all.Any((s) => s.City is not null && Js.Number(s.City["price"]) < s.Price))
        {
            ways.Add(new JsonObject
            {
                ["key"] = "city", ["title"] = Words("city"), ["note"] = Words("cityNote"),
                ["options"] = new JsonArray([.. all.Where((s) => s.City is not null).Select((s) => (JsonNode)Option(
                    Words("toCity").Replace("{place}", Places.FirstOrDefault((p) => p.State == s.State)?.City.Suburb ?? Name(s.State), StringComparison.Ordinal), Js.Number(s.City!["price"]), s.State, Days(s.City)))]),
            });
        }
        if (all.Count == Places.Count)
        {
            ways.Add(new JsonObject
            {
                ["key"] = "wide", ["title"] = Words("wide"), ["note"] = Words("wideNote"),
                ["options"] = new JsonArray(Option(Words("toWide"), all.Max((s) => s.Price!.Value), "AU", Span([.. all.Where((s) => s.Days is not null).Select((s) => s.Days!.Value)]))),
            });
        }
        return ways;
    }

    /// <summary>courierEta(): "1 business day", "1–2 business days", "The same day".</summary>
    public static string? Eta(JsonNode? days)
    {
        if (days is not JsonArray { Count: > 1 } d) return null;
        int a = (int)Js.Number(d[0]), b = (int)Js.Number(d[1]);
        return b <= 0 ? "The same day" : a == b ? $"{a} business day{(a == 1 ? "" : "s")}" : $"{Math.Max(a, 0)}–{b} business days";
    }

    /// <summary>"9am", "5:30pm"; empty for anything else (cutoffLabel()).</summary>
    private static string Hour(string? hhmm)
    {
        if (!TimeOnly.TryParseExact(hhmm, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var t)) return "";
        return $"{(t.Hour % 12 == 0 ? 12 : t.Hour % 12)}{(t.Minute == 0 ? "" : t.ToString(":mm", CultureInfo.InvariantCulture))}{(t.Hour < 12 ? "am" : "pm")}";
    }

    /// <summary>courierWhen(): "between 9am and 5pm".</summary>
    public static string? When(string? from, string? to) => (Hour(from), Hour(to)) is var (a, b) && a.Length > 0 && b.Length > 0 ? $"between {a} and {b}" : null;

    /// <summary>"Tuesday 5 January"; empty for one that isn't a day (enquiryDay()).</summary>
    public static string Day(string? day) => DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.ToString("dddd d MMMM", CultureInfo.InvariantCulture) : "";

    /// <summary>courierOption(): a courier's price, as the website and both apps show it.</summary>
    public static JsonObject Option(JsonObject o)
    {
        ArgumentNullException.ThrowIfNull(o);
        var signed = Js.Truthy(o["signed"]);
        return new JsonObject
        {
            ["key"] = o["key"]?.DeepClone(), ["carrier"] = o["carrier"]?.DeepClone(), ["service"] = o["service"]?.DeepClone(), ["price"] = o["price"]?.DeepClone(), ["days"] = o["days"]?.DeepClone(),
            ["signed"] = signed, ["print"] = o["print"] is not JsonValue v || v.GetValueKind() != JsonValueKind.False, ["eta"] = Eta(o["days"]), ["door"] = (string)Shared[signed ? "signed" : "left"]!,
            ["pickup"] = new JsonArray([.. (o["pickup"] as JsonArray ?? []).Select((d) => (JsonNode)new JsonObject { ["day"] = (string)d!, ["label"] = Day((string)d!) })]),
            ["when"] = When((string?)o["from"], (string?)o["to"]),
        };
    }
}
