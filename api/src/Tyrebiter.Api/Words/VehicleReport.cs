using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A vehicle history report in words (migration 160; reportSections() in src/lib/vehicleReport.ts): the website, both apps and
/// the PDF all show these sections, and nothing else reads what the records said. The sentences come from the website
/// (Search/shared.json, "vehicleReport"), and exported cases hold every section to its answers.
/// </summary>
public static partial class VehicleReport
{
    public sealed record Limit(int Tries, int WaitSeconds, int KeepYears, int Listings);
    public sealed record Row(string Label, string Value);

    /// <summary>A part of a report: what it says in a line and how it looks (ok, bad, note or none), its details, and what to do about it.</summary>
    public sealed record Section(string Key, string Title, string Look, string Says, IReadOnlyList<Row> Rows, IReadOnlyList<string> Notes);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly JsonObject Shared = Load();
    private static readonly JsonObject T = (JsonObject)Shared["words"]!;
    private static readonly JsonObject Records = (JsonObject)Shared["records"]!;
    private static readonly string[] Months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["vehicleReport"] as JsonObject ?? throw new InvalidOperationException("shared.json has no vehicleReport: run api/tools/export-shared.mjs");
    }

    public static Limit Limits { get; } = Shared["limits"].Deserialize<Limit>(ReadOptions)!;

    /// <summary>"Vehicle history report".</summary>
    public static string Title => (string)Shared["title"]!;

    /// <summary>REPORT_SAID: what the API says of a report that isn't there.</summary>
    public static string Said(string key) => (string)Shared["said"]![key]!;

    private static string W(string key) => (string)T[key]!;
    private static string W(string part, string key) => (string)T[part]![key]!;
    private static string R(string key) => (string)Records[key]!;

    private static string Fill(string s, params (string Key, string Value)[] blanks) => blanks.Aggregate(s, (t, b) => t.Replace($"{{{b.Key}}}", b.Value, StringComparison.Ordinal));

    /// <summary>String(v ?? "") with its spaces tidied.</summary>
    private static string Text(JsonNode? v) => v is null ? "" : Js.Trim(Words.JsSpaces(Js.String(v)));

    /// <summary>moneyAuto(): cents only when there are some.</summary>
    private static string MoneyAuto(double n) => ErrorWords.Money(n, Js.Round(n * 100) % 100 != 0);

    /// <summary>recordPlace(): "New South Wales", or nothing for a state there isn't.</summary>
    private static string Place(string state) => Stores.StatePlace(state.ToUpperInvariant()) ?? "";

    /// <summary>recordDay(): "20 December 2026" from a date as it's written, or a moment on Brisbane's day; nothing for one that can't be read.</summary>
    internal static string Day(string? v)
    {
        var s = v ?? "";
        if (s.Length == 0) return "";
        if (!PlainDay().IsMatch(s))
        {
            var ms = Js.DateMs(s);
            if (double.IsNaN(ms)) return "";
            s = DateTimeOffset.FromUnixTimeMilliseconds((long)ms).ToOffset(TimeSpan.FromHours(10)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }
        int m = int.Parse(s.AsSpan(5, 2), CultureInfo.InvariantCulture), d = int.Parse(s.AsSpan(8, 2), CultureInfo.InvariantCulture);
        return m is >= 1 and <= 12 ? $"{d} {Months[m - 1]} {s[..4]}" : "";
    }

    /// <summary>"March 2015" from "2015-03" or a whole date; anything else as it's written.</summary>
    private static string Month(JsonNode? v)
    {
        var s = Text(v);
        return YearMonth().Match(s) is { Success: true } m && int.Parse(m.Groups[2].ValueSpan, CultureInfo.InvariantCulture) is >= 1 and <= 12 and var n ? $"{Months[n - 1]} {m.Groups[1].Value}" : s;
    }

    private static string Kms(double n) => Fill(W("km"), ("km", Js.Locale(Math.Floor(n + 0.5))));
    private static string PlaceAndDay(JsonNode? state, JsonNode? day) => string.Join(", ", new[] { Place(Text(state)), Day(Text(day)) }.Where((x) => x.Length > 0));

    private static List<(double Km, string On, string From)> Readings(JsonNode? list) =>
        (list as JsonArray ?? []).OfType<JsonObject>().Select((r) => (Km: Text(r["km"]).Length == 0 ? double.NaN : Js.Number(r["km"]), On: Text(r["on"]), From: Text(r["from"])))
            .Where((r) => double.IsFinite(r.Km) && r.Km >= 0 && Day(r.On).Length > 0).Select((r) => (r.Km, On: r.On.Length > 10 ? r.On[..10] : r.On, r.From))
            .OrderBy((r) => r.On, StringComparer.Ordinal).ToList();

    /// <summary>reportSections(): the report in words, in the order a buyer needs it. <paramref name="at"/> is when it was read;
    /// <paramref name="said"/> what the listing it was bought for said it was.</summary>
    public static IReadOnlyList<Section> Sections(JsonObject? r, string? at, JsonObject? said = null)
    {
        if (r is null) return [];
        var outOf = new List<Section>();
        string Title(string key) => W("titles", key);
        void Add(string key, string look, string says, IEnumerable<Row>? rows = null, params string[] notes) => outOf.Add(new(key, Title(key), look, says, rows?.ToList() ?? [], notes));

        var st = r["stolen"] as JsonObject;
        if (st?["now"] is null) Add("stolen", "none", W("unknown"));
        else if (Js.Truthy(st["now"]))
        {
            var where = PlaceAndDay(st["state"], st["on"]);
            Add("stolen", "bad", where.Length > 0 ? Fill(W("stolenWhere"), ("what", R("stolenYes")), ("where", where)) : R("stolenYes"), null, W("stolenHelp"));
        }
        else Add("stolen", "ok", R("stolenNo"));

        // each time it was written off, oldest first: one that was repaired and passed its inspection is one write-off, not two
        if (r["written_off"] is not JsonArray wo) Add("written", "none", W("unknown"));
        else if (wo.Count == 0) Add("written", "ok", R("writtenNo"));
        else
        {
            var words = (JsonObject)Records["written"]!;
            var list = wo.Select((n) => n as JsonObject).Select((w) => (W: w, Kind: Text(w?["kind"]) is { } k && words.ContainsKey(k) ? k : "other", On: Text(w?["on"]) is { Length: > 10 } long10 ? long10[..10] : Text(w?["on"])))
                .OrderBy((x) => x.On, StringComparer.Ordinal).ToList();
            var times = Math.Max(1, list.Count((x) => x.Kind != "inspected"));
            var now = list.Any((x) => x.Kind == "statutory") ? "statutory" : list[^1].Kind;
            var rows = new List<Row>();
            foreach (var (w, kind, _) in list)
            {
                string on = PlaceAndDay(w?["state"], w?["on"]), why = Text(w?["why"]);
                if (list.Count > 1 || on.Length > 0) rows.Add(new(list.Count > 1 ? (string)words[kind]! : W("recorded"), on.Length > 0 ? on : W("unknown")));
                if (why.Length > 0) rows.Add(new(W("why"), why));
            }
            Add("written", now == "statutory" ? "bad" : "note", times > 1 ? Fill(W("writtenMany"), ("n", times.ToString(CultureInfo.InvariantCulture))) : (string)words[now]!, rows,
                (string)Records["writtenHelp"]![now]!);
        }

        var ow = r["owing"] as JsonObject;
        var cert = Text(ow?["certificate"]);
        IEnumerable<Row> certRow = cert.Length > 0 ? [new(W("certificate"), cert)] : [];
        if (ow?["any"] is null) Add("owing", "none", W("unknown"), null, R("owingNotHelp"));
        else if (Js.Truthy(ow["any"]))
        {
            var rows = (ow["items"] as JsonArray ?? []).OfType<JsonObject>().Where((i) => Text(i["holder"]).Length > 0).Select((i) =>
            {
                string day = Day(Text(i["since"])), who = string.Join(", ", new[] { Text(i["holder"]), Text(i["what"]) }.Where((x) => x.Length > 0));
                return new Row(W("owingWho"), day.Length > 0 ? Fill(W("owingSince"), ("who", who), ("day", day)) : who);
            });
            Add("owing", "note", R("owingYes"), rows.Concat(certRow), R("owingHelp"));
        }
        else Add("owing", "ok", R("owingNo"), certRow, Day(at) is { Length: > 0 } readOn ? [Fill(W("owingNoHelp"), ("day", readOn))] : []);

        var rg = r["registration"] as JsonObject;
        string status = Text(rg?["status"]), until = Day(Text(rg?["until"])), inPlace = Place(Text(rg?["state"])), says = W("unknown");
        if (status == "registered")
        {
            says = R("registered");
            if (inPlace.Length > 0) says = Fill(R("registeredIn"), ("what", says), ("place", inPlace));
            if (until.Length > 0) says = Fill(R("registeredUntil"), ("what", says), ("day", until));
        }
        else if (status == "unregistered") says = R("registeredNo");
        else if (status == "suspended") says = R("suspended");
        Add("registered", status == "registered" ? "ok" : status is "unregistered" or "suspended" ? "note" : "none", says, null,
            status == "unregistered" ? [W("registeredHelp")] : status == "suspended" ? [R("suspendedHelp")] : []);

        var read = Readings(r["odometer"]);
        // where the readings go down: the first pair, more than 100 km apart (a reading rounded off isn't one)
        var down = Enumerable.Range(1, Math.Max(0, read.Count - 1)).FirstOrDefault((i) => read[i].Km < read[i - 1].Km - 100);
        Add("km", read.Count == 0 ? "none" : down > 0 ? "note" : "ok",
            read.Count == 0 ? W("kmNone") : down > 0 ? W("kmDrop") : read.Count == 1 ? W("kmOne") : Fill(W("kmMany"), ("n", read.Count.ToString(CultureInfo.InvariantCulture))),
            read.Select((x) => new Row(Day(x.On), string.Join(", ", new[] { Kms(x.Km), x.From }.Where((y) => y.Length > 0)))),
            down > 0 ? [Fill(W("kmDropHelp"), ("a", Kms(read[down - 1].Km)), ("aday", Day(read[down - 1].On)), ("bday", Day(read[down].On)), ("b", Kms(read[down].Km)))] : []);

        var ls = (r["listings"] as JsonArray ?? []).OfType<JsonObject>().Where((l) => Day(Text(l["on"])).Length > 0).ToList();
        var states = (JsonObject)T["listedState"]!;
        Add("listings", "none", ls.Count == 0 ? W("listedNever") : ls.Count == 1 && Text(ls[0]["state"]) == "now" ? W("listedOnce")
                : ls.Count == 1 ? Once().Replace(Fill(W("listed"), ("n", "1")), " once") : Fill(W("listed"), ("n", ls.Count.ToString(CultureInfo.InvariantCulture))),
            ls.Select((l) => new Row(Day(Text(l["on"])), string.Join(", ", new[]
            {
                (string?)states[Text(l["state"])] ?? "", Js.Number(l["price"]) > 0 ? MoneyAuto(Js.Number(l["price"])) : "",
                l["km"] is not null && Js.Number(l["km"]) >= 0 ? Kms(Js.Number(l["km"])) : "", Text(l["where"]),
            }.Where((x) => x.Length > 0)))));

        var v = r["vehicle"] as JsonObject;
        var year = v?["year"] is { } vy && Js.Number(vy) > 1900 ? Js.String(vy) : "";
        string plate = Text(v?["plate"]), plateIn = Place(Text(v?["plate_state"]));
        var what = new (string Key, string Value)[]
        {
            ("year", year), ("make", Text(v?["make"])), ("model", Text(v?["model"])), ("body", Text(v?["body"])), ("colour", Text(v?["colour"])), ("engine", Text(v?["engine"])), ("vin", Text(v?["vin"])),
            ("plate", plate.Length > 0 ? plate + (plateIn.Length > 0 ? $" ({plateIn})" : "") : ""), ("built", Month(v?["built"])), ("complied", Month(v?["complied"])),
        };
        var name = string.Join(' ', new[] { year, Text(v?["make"]), Text(v?["model"]) }.Where((x) => x.Length > 0));
        // what the listing said it was, when the records say it's something else (sameVehicle(), as a background check's told apart)
        var other = said is not null && !Background.SameVehicle(Text(said["category"]), Text(said["make"]), said["year"], Text(v?["make"]), v?["year"])
            ? Background.RecordIs(said["year"], Text(said["make"]), Text(said["model"])) : null;
        List<string> notes = [];
        if (other is not null) notes.Add(Fill(W("vehicleOther"), ("it", other)));
        if (Text(v?["vin"]).Length > 0) notes.Add(W("vehicleHelp"));
        Add("vehicle", other is null ? "none" : "bad", name.Length > 0 ? name : W("unknown"), what.Where((x) => x.Value.Length > 0).Select((x) => new Row(W("vehicle", x.Key), x.Value)), [.. notes]);
        // then it comes first: nothing else in the report is about what's for sale
        if (other is not null)
        {
            outOf.Insert(0, outOf[^1]);
            outOf.RemoveAt(outOf.Count - 1);
        }
        return outOf;
    }

    /// <summary>reportFoot(): under the sections, when it was read and what it isn't.</summary>
    public static string Foot(string? at) => Day(at) is { Length: > 0 } day ? Fill(W("foot"), ("day", day)) : "";

    /// <summary>The sections as the website and the apps read them.</summary>
    public static JsonArray Json(IReadOnlyList<Section> sections) => new([.. sections.Select((s) => (JsonNode)new JsonObject
    {
        ["key"] = s.Key, ["title"] = s.Title, ["look"] = s.Look, ["says"] = s.Says,
        ["rows"] = new JsonArray([.. s.Rows.Select((x) => (JsonNode)new JsonObject { ["label"] = x.Label, ["value"] = x.Value })]),
        ["notes"] = new JsonArray([.. s.Notes.Select((x) => (JsonNode)x)]),
    })]);

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")] private static partial Regex PlainDay();
    [GeneratedRegex(@"^(\d{4})-(\d{2})(-\d{2})?$")] private static partial Regex YearMonth();
    [GeneratedRegex(" 1 times$")] private static partial Regex Once();
}
