using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Search;

/// <summary>
/// A search as the engine asks it: search_pred(), search_lots() and lot_facets() (migrations 6, 47 and 68) written as
/// the Elasticsearch/OpenSearch query language, so the engine finds the same listings, in the same order, with the same
/// counts, from the documents search_doc() writes (migration 69). Its input is the search as search_prep() leaves it
/// (the filters, plus the words to look for in <c>_w</c> or a listing number in <c>_lot</c>). Pure: no engine, no database.
/// </summary>
public static partial class EngineQuery
{
    /// <summary>The groups that have counts beside them (lot_facets()): each counts with every other group's filters applied.</summary>
    private static readonly string[] Groups = ["cat", "make", "state", "fuel", "trans", "drive"];
    private static readonly string[] Licences = ["C", "LR", "MR", "HR", "HC", "MC"];
    /// <summary>search_where()'s groups, in its order.</summary>
    private static readonly string[] Parts = ["view", "cat", "make", "state", "fuel", "trans", "drive", "rest"];

    /// <summary>f_num(): a plain number with at most two decimals, else nothing (the filter is then left out).</summary>
    [GeneratedRegex(@"^\s*[0-9]{1,9}(\.[0-9]{1,2})?\s*$")] private static partial Regex NumberText();

    private static decimal? Num(JsonObject g, string key) =>
        Str(g, key) is { } v && NumberText().IsMatch(v) && decimal.TryParse(v.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var n) ? n : null;

    private static string? Str(JsonObject g, string key) => g[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static bool Has(JsonObject g, string key) => !string.IsNullOrEmpty(Str(g, key));
    /// <summary>Postgres' trim(): spaces only.</summary>
    private static string PgTrim(string s) => s.Trim(' ');

    private static JsonObject Term(string field, JsonNode? value) => new() { ["term"] = new JsonObject { [field] = value } };
    private static JsonObject Terms(string field, params string[] values) => new() { ["terms"] = new JsonObject { [field] = new JsonArray([.. values.Select((v) => (JsonNode?)v)]) } };
    private static JsonObject Range(string field, string op, JsonNode value) => new() { ["range"] = new JsonObject { [field] = new JsonObject { [op] = value } } };
    private static JsonObject Exists(string field) => new() { ["exists"] = new JsonObject { ["field"] = field } };
    private static JsonObject Not(JsonObject clause) => new() { ["bool"] = new JsonObject { ["must_not"] = new JsonArray(clause) } };
    private static JsonObject Either(params JsonObject[] clauses) => new() { ["bool"] = new JsonObject { ["should"] = new JsonArray([.. clauses]), ["minimum_should_match"] = 1 } };
    private static JsonObject Nothing() => Not(new JsonObject { ["match_all"] = new JsonObject() });
    /// <summary>All of these (or everything, when there are none).</summary>
    public static JsonObject All(IEnumerable<JsonObject> clauses)
    {
        var list = clauses.ToList();
        return list.Count == 0 ? new JsonObject { ["match_all"] = new JsonObject() } : new JsonObject { ["bool"] = new JsonObject { ["filter"] = new JsonArray([.. list]) } };
    }

    private static bool Closed(JsonObject g) => Str(g, "view") == "closed";
    /// <summary>search_price(): the price people see, the bid or start price while it's live, the sale price after.</summary>
    private static string PriceField(JsonObject g) => (Str(g, "view") is null or "" or "live") ? "price_live" : "price_shown";
    private static JsonValue Number(decimal n) => JsonValue.Create(n);

    /// <summary>One group of conditions (search_pred(g, part)): none when none of its filters are set.</summary>
    public static List<JsonObject> Part(JsonObject g, string part)
    {
        var w = new List<JsonObject>();
        var price = PriceField(g);
        switch (part)
        {
            case "view":
                w.Add(Str(g, "view") switch
                {
                    "offers" => Term("status", "offers"),
                    "closed" => All([Terms("status", "sold", "passed", "offers", "referred"), Range("ends_at", "gt", "now-60d")]),
                    _ => Term("status", "live"),
                });
                break;
            case "cat":
                if (Str(g, "cat") == "cheap") w.Add(Range(price, "lt", 5000));
                else if (Has(g, "cat")) w.Add(Term("category", Str(g, "cat")));
                if (Has(g, "type")) w.Add(Term("kind", Str(g, "type")));
                break;
            case "make":
                if (Str(g, "make") is { } make && PgTrim(make).Length > 0) w.Add(Term("make_lc", PgTrim(make).ToLowerInvariant()));
                if (Str(g, "model") is { } model && PgTrim(model).Length > 0)
                {
                    // lower(model) like what was typed + '%', with the pattern's own characters taken out
                    var start = PgTrim(model).ToLowerInvariant().Replace("\\", "", StringComparison.Ordinal).Replace("%", "", StringComparison.Ordinal).Replace("_", "", StringComparison.Ordinal);
                    w.Add(start.Length == 0 ? Exists("model_lc") : new JsonObject { ["prefix"] = new JsonObject { ["model_lc"] = new JsonObject { ["value"] = start } } });
                }
                break;
            case "state":
                if (Has(g, "state")) w.Add(Term("state", Str(g, "state")!.ToUpperInvariant()));
                // a district inside it (migration 127): one of its council areas, as the database has it
                if (Has(g, "district")) w.Add(Term("district", Str(g, "district")));
                // within a distance of a suburb or postcode (migration 123): where search_prep() found it to be (_o), or
                // nothing for a place there isn't
                if (Has(g, "near")) w.Add(Origin(g) is { } o ? GeoDistance(o) : Nothing());
                break;
            case "fuel":
                if (Has(g, "fuel")) w.Add(Term("fuel_group", Str(g, "fuel")!.ToLowerInvariant()));
                break;
            case "trans":
                if (Has(g, "trans")) w.Add(Term("trans_group", Str(g, "trans")!.ToLowerInvariant()));
                break;
            case "drive":
                if (Has(g, "drive")) w.Add(Term("drive", Str(g, "drive")!.ToUpperInvariant()));
                break;
            case "rest":
                Rest(g, price, w);
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(part), part, "Not a group of conditions");
        }
        return w;
    }

    /// <summary>Where a search near a place is, as search_prep() found it: _o, [lat, lng, km]; null without one.</summary>
    public static (double Lat, double Lng, double Km)? Origin(JsonObject g)
    {
        if (g["_o"] is not JsonArray { Count: 3 } o) return null;
        static double? N(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d) ? d : null;
        return N(o[0]) is { } lat && N(o[1]) is { } lng && N(o[2]) is { } km ? (lat, lng, km) : null;
    }

    private static JsonObject Point((double Lat, double Lng, double Km) o) => new() { ["lat"] = o.Lat, ["lon"] = o.Lng };
    /// <summary>The listings within the distance: the engine's own "arc" distance, the database's earth_km().</summary>
    private static JsonObject GeoDistance((double Lat, double Lng, double Km) o) =>
        new() { ["geo_distance"] = new JsonObject { ["distance"] = o.Km.ToString(CultureInfo.InvariantCulture) + "km", ["distance_type"] = "arc", ["location"] = Point(o) } };

    private static void Rest(JsonObject g, string price, List<JsonObject> w)
    {
        if (g.ContainsKey("_lot"))
            w.Add(long.TryParse(Str(g, "_lot") ?? g["_lot"]?.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var lot) ? Term("id", lot) : Nothing());
        // each word somewhere in the listing's search text (search_words(): at most 6, lower case, no pattern characters)
        if (g["_w"] is JsonArray words)
            foreach (var word in words.Take(6).Select((x) => x is JsonValue v && v.TryGetValue<string>(out var s) ? s : null).Where((s) => s is not null))
                w.Add(new JsonObject { ["wildcard"] = new JsonObject { ["search"] = new JsonObject { ["value"] = "*" + Wild(word!) + "*" } } });
        void Min(string key, string field) { if (Num(g, key) is { } n) w.Add(Range(field, "gte", Number(n))); }
        void Max(string key, string field) { if (Num(g, key) is { } n) w.Add(Range(field, "lte", Number(n))); }
        Min("min", price);
        Max("max", price);
        Min("ymin", "year");
        Max("ymax", "year");
        Max("km", "odometer");
        Max("hrs", "hours");
        Min("ccmin", "engine_cc");
        Max("ccmax", "engine_cc");
        Min("berths", "berths");
        Min("lenmin", "length_m");
        Max("lenmax", "length_m");
        if (Num(g, "sale") is { } sale) w.Add(sale == decimal.Truncate(sale) ? Term("sale_id", (long)sale) : Nothing());
        if (Str(g, "lic") is { } lic && Array.IndexOf(Licences, lic.ToUpperInvariant()) is var at and >= 0) w.Add(Range("licence_rank", "lte", at + 1));
        if (Str(g, "lams") == "1") w.Add(Term("lams", true));
        if (Str(g, "nores") == "1") w.Add(Either(Term("has_reserve", false), Term("reserve_met", true)));
        if (Str(g, "buynow") == "1") w.Add(Term("buy_now_open", true));
        if (Str(g, "free") == "1") w.Add(Term("ship_free", true));
        if (Str(g, "pickup") == "1") w.Add(Term("pickup_ok", true));
        if (Str(g, "rego") is "registered" or "unregistered") w.Add(Term("registration", Str(g, "rego")));
        if (Str(g, "runs") == "drives") w.Add(Term("runs", "drives"));
        if (Str(g, "inspected") == "1") w.Add(Term("inspected", true));
        if (Str(g, "wo") == "clear") w.Add(Term("write_off_status", "none"));
        if (Str(g, "wo") == "writeoff") w.Add(Terms("write_off_status", "repairable", "inspected", "statutory"));
        // a car with a safety rating of this many stars or more (migration 158)
        if (Str(g, "safety") is "3" or "4" or "5") w.Add(Range("safety", "gte", Number(Num(g, "safety")!.Value)));
        // new, a demonstrator or used (migration 168): one that doesn't say counts as used, as search_doc() sends it
        if (Str(g, "cond") is "new" or "demo" or "used") w.Add(Term("cond", Str(g, "cond")));
        switch (Str(g, "how"))
        {
            case "timed": w.Add(Term("method", "auction")); w.Add(Not(Exists("live_state"))); break;
            case "live": w.Add(Exists("live_state")); break;
            case "tender": w.Add(Term("method", "tender")); break;
            case "auction": w.Add(Term("method", "auction")); break;
            case "classified": w.Add(Term("method", "classified")); break;
        }
        if (Str(g, "seller") is "private" or "business") w.Add(Term("seller_type", Str(g, "seller")));
        if (Str(g, "grade") is { } grade && grade.ToUpperInvariant() is "A" or "B" or "C" or "D" or "E") w.Add(Range("visual_grade", "lte", grade.ToUpperInvariant()));
        switch (Str(g, "ending"))
        {
            case "1h": w.Add(Range("ends_at", "lte", "now+1h")); break;
            case "today": w.Add(Range("ends_at", "lte", "now+24h")); break;
            case "3d": w.Add(Range("ends_at", "lte", "now+3d")); break;
        }
    }

    /// <summary>A word taken literally by the engine's wildcard query (its own * and ? escaped).</summary>
    public static string Wild(string word)
    {
        var b = new StringBuilder(word.Length + 4);
        foreach (var c in word)
        {
            if (c is '*' or '?' or '\\') b.Append('\\');
            b.Append(c);
        }
        return b.ToString();
    }

    /// <summary>search_where(): every group's conditions but the ones skipped.</summary>
    public static List<JsonObject> Where(JsonObject g, params string[] skip) =>
        [.. Parts.Where((p) => !skip.Contains(p)).SelectMany((p) => Part(g, p))];

    private static JsonObject By(string field, string order, string missing) =>
        new() { [field] = new JsonObject { ["order"] = order, ["missing"] = missing } };
    /// <summary>Postgres' order: ascending puts nothing last, descending first, unless the order says "nulls last".</summary>
    private static JsonObject Asc(string field) => By(field, "asc", "_last");
    private static JsonObject Desc(string field, bool nullsLast = false) => By(field, "desc", nullsLast ? "_last" : "_first");

    /// <summary>search_lots()' orders (the reference site's list), each with the listing number last so a page never shifts.</summary>
    public static JsonArray Sort(JsonObject g)
    {
        var price = PriceField(g);
        var closed = Closed(g);
        JsonObject[] order = Str(g, "sort") switch
        {
            "price" => [Asc(price)],
            // one with its price on application (migration 164) has none, so it comes last either way
            "price_desc" => [Desc(price, nullsLast: true)],
            "newest" => [Desc("published_at", nullsLast: true)],
            "buynow" => [Asc("buy_now_price")],
            "buynow_desc" => [Desc("buy_now_price", nullsLast: true)],
            "km" => [Asc("usage")],
            "km_desc" => [Desc("usage", nullsLast: true)],
            "year" => [Desc("year", nullsLast: true)],
            "year_asc" => [Asc("year")],
            "bids" => [Desc("bid_count")],
            "ending" => closed ? [Desc("ends_at")] : [Asc("ends_at")],
            // nearest first (migration 123): only with a place to be near, then the soonest to close for the same distance
            "near" when Origin(g) is { } o => [new JsonObject { ["_geo_distance"] = new JsonObject {
                ["location"] = Point(o), ["order"] = "asc", ["unit"] = "km", ["distance_type"] = "arc", ["mode"] = "min" } }, Asc("ends_at")],
            // featured first (migration 165): boosted, then by level, the last put at the top of it first; Basic by which closes soonest
            // (a listing sent before the engine kept those two is never first for want of them)
            _ => closed ? [Desc("ends_at")] : [Desc("boosted", nullsLast: true), Desc("promo_rank"), Desc("top_at", nullsLast: true), Asc("ends_at")],
        };
        return new JsonArray([.. order, Asc("id")]);
    }

    /// <summary>A page of results: which listings, in order (search_lots(): at most 100 at a time, from at most 5,000 in).</summary>
    public static JsonObject Search(JsonObject g, int size, int from) => new()
    {
        ["from"] = Math.Clamp(from, 0, 5000),
        ["size"] = Math.Clamp(size, 1, 100),
        ["track_total_hits"] = true,
        ["_source"] = false,
        ["query"] = All(Where(g)),
        ["sort"] = Sort(g),
    };

    /// <summary>The listing numbers the engine found, in its order, and how many match in all.</summary>
    public static (long[] Ids, long Total) Hits(JsonObject answer)
    {
        var hits = answer["hits"] as JsonObject;
        var ids = (hits?["hits"] as JsonArray ?? []).Select((h) => long.TryParse((string?)h?["_id"], NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : 0)
            .Where((id) => id > 0).ToArray();
        var total = hits?["total"] switch
        {
            JsonObject t => t["value"]?.GetValue<long>() ?? ids.Length,
            JsonValue v => v.GetValue<long>(),
            _ => ids.Length,
        };
        return (ids, total);
    }

    /// <summary>How many match and went live after a time, counting no further than <paramref name="most"/>: search_count_since()
    /// (migration 153), a saved search's new listings. The time as Postgres writes it, to the microsecond.</summary>
    public static JsonObject CountSince(JsonObject g, string since, int most) => new()
    {
        ["size"] = 0,
        ["track_total_hits"] = Math.Max(most, 1),
        ["query"] = All([.. Where(g), Range("published_at", "gt", since)]),
    };

    /// <summary>CountSince()'s answer: at most <paramref name="most"/>.</summary>
    public static int Counted(JsonObject answer, int most) => (int)Math.Min(Hits(answer).Total, most);

    private static JsonObject Count(string field, int size) => new() { ["terms"] = new JsonObject { ["field"] = field, ["size"] = size } };
    private static JsonObject Filtered(JsonObject filter, JsonObject? terms = null)
    {
        var agg = new JsonObject { ["filter"] = filter };
        if (terms is not null) agg["aggs"] = new JsonObject { ["k"] = terms };
        return agg;
    }

    /// <summary>
    /// lot_facets(): the counts beside the filters. Every count has the view and the other filters applied; each group's
    /// counts have every group's filters but its own (so the makes list every make, not just the one chosen).
    /// </summary>
    public static JsonObject Facets(JsonObject g)
    {
        // each count builds its own conditions: a part of a request can't sit in two places in it
        JsonObject But(params string[] skip) => All(Groups.Where((p) => !skip.Contains(p)).SelectMany((p) => Part(g, p)));
        JsonObject With(JsonObject extra, params string[] skip) => All([extra, .. Groups.Where((p) => !skip.Contains(p)).SelectMany((p) => Part(g, p))]);
        var cat = Str(g, "cat");
        var state = Str(g, "state") is { Length: > 0 } st ? st.ToUpperInvariant() : null;
        var make = Str(g, "make") is { } m && PgTrim(m).Length > 0 ? PgTrim(m).ToLowerInvariant() : null;
        return new JsonObject
        {
            ["size"] = 0,
            ["track_total_hits"] = false,
            ["query"] = All(Where(g, Groups)),
            ["aggs"] = new JsonObject
            {
                ["total"] = Filtered(But()),
                ["cats"] = Filtered(But("cat"), Count("category", 200)),
                ["cheap"] = Filtered(With(Range(PriceField(g), "lt", 5000), "cat")),
                ["types"] = Filtered(string.IsNullOrEmpty(cat) ? Nothing() : With(Term("category", cat), "cat"), Count("kind", 500)),
                ["makes"] = Filtered(But("make"), Count("make", 120)),
                ["models"] = Filtered(make is null ? But("make") : With(Term("make_lc", make), "make"), Count("make_model", 400)),
                ["states"] = Filtered(But("state"), Count("state", 50)),
                // the chosen state's districts (migration 127): every other group's filters, in that state, whichever district is chosen
                ["districts"] = Filtered(state is null ? Nothing() : With(Term("state", state), "state"), Count("district", 200)),
                ["fuels"] = Filtered(But("fuel"), Count("fuel_group", 50)),
                ["trans"] = Filtered(But("trans"), Count("trans_group", 50)),
                ["drives"] = Filtered(But("drive"), Count("drive", 50)),
            },
        };
    }

    /// <summary>The engine's counts in lot_facets()' shape: total, cats, cheap, types, makes, models, states, districts, fuels, trans, drives.</summary>
    public static JsonObject FacetsAnswer(JsonObject answer)
    {
        var aggs = answer["aggregations"] as JsonObject ?? [];
        long Docs(string name) => aggs[name]?["doc_count"]?.GetValue<long>() ?? 0;
        JsonObject Keys(string name)
        {
            var o = new JsonObject();
            foreach (var b in aggs[name]?["k"]?["buckets"] as JsonArray ?? [])
                if (b?["key"]?.ToString() is { } key) o[key] = b["doc_count"]?.GetValue<long>() ?? 0;
            return o;
        }
        return new JsonObject
        {
            ["total"] = Docs("total"),
            ["cats"] = Keys("cats"),
            ["cheap"] = Docs("cheap"),
            ["types"] = Keys("types"),
            ["makes"] = Keys("makes"),
            ["models"] = Keys("models"),
            ["states"] = Keys("states"),
            ["districts"] = Keys("districts"),
            ["fuels"] = Keys("fuels"),
            ["trans"] = Keys("trans"),
            ["drives"] = Keys("drives"),
        };
    }

    /// <summary>
    /// The index: each field search_doc() writes, as the engine keeps it (exact values, numbers and dates; the search text
    /// as a wildcard field, so a word is found anywhere in it, as Postgres' LIKE finds it). Fields it doesn't know are kept
    /// but not searched.
    /// </summary>
    /// <summary>The index's fields' version, kept in its mapping's _meta: raised when a field is added (2: ship_free, migration
    /// 93; 3: location, migration 123; 4: pickup_ok, migration 125; 5: district, migration 127; 6: safety, migration 158; 7: boosted and top_at,
    /// migration 165; 8: cond, migration 168), so an index made before is given the new fields and every
    /// listing sent again (SearchEngine.EnsureIndexAsync).</summary>
    public const int IndexVersion = 8;

    public static JsonObject IndexDefinition(int replicas)
    {
        static JsonObject T(string type) => new() { ["type"] = type };
        var keyword = new[] { "status", "category", "kind", "make", "make_lc", "model_lc", "make_model", "state", "district", "fuel_group", "trans_group", "drive",
            "registration", "runs", "write_off_status", "method", "live_state", "seller_type", "visual_grade", "cond" };
        var props = new JsonObject
        {
            ["id"] = T("long"), ["search"] = T("wildcard"),
            ["price_live"] = T("double"), ["price_shown"] = T("double"), ["buy_now_price"] = T("double"), ["length_m"] = T("double"),
            ["year"] = T("integer"), ["engine_cc"] = T("integer"), ["berths"] = T("integer"), ["licence_rank"] = T("integer"),
            ["promo_rank"] = T("integer"), ["bid_count"] = T("integer"), ["safety"] = T("integer"),
            ["odometer"] = T("long"), ["hours"] = T("long"), ["usage"] = T("long"), ["sale_id"] = T("long"),
            ["lams"] = T("boolean"), ["has_reserve"] = T("boolean"), ["reserve_met"] = T("boolean"), ["buy_now_open"] = T("boolean"), ["inspected"] = T("boolean"), ["ship_free"] = T("boolean"),
            ["pickup_ok"] = T("boolean"), ["boosted"] = T("boolean"),
            // to the microsecond, as Postgres keeps them: two closes a fraction of a millisecond apart still sort apart
            ["ends_at"] = T("date_nanos"), ["published_at"] = T("date_nanos"),
            // microseconds, as search_doc() sends it (migration 165): Basic listings have none, and OpenSearch refuses to sort a date_nanos with some
            // missing, last
            ["top_at"] = T("long"),
            // each listing's point (migration 123): its suburb's, else its postcode's middle
            ["location"] = T("geo_point"),
        };
        foreach (var k in keyword) props[k] = T("keyword");
        return new JsonObject
        {
            ["settings"] = new JsonObject { ["number_of_shards"] = 1, ["number_of_replicas"] = Math.Max(0, replicas), ["refresh_interval"] = "1s" },
            ["mappings"] = new JsonObject { ["dynamic"] = false, ["_meta"] = new JsonObject { ["version"] = IndexVersion }, ["properties"] = props },
        };
    }
}
