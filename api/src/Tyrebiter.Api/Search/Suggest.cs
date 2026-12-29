using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Search;

/// <summary>
/// The search bar's suggestions as someone types (suggest() in src/lib/search.ts): categories, kinds, makes, models and
/// states that match the last words typed, the live count beside each, what the reader makes of the whole line, and a
/// keyword search. Built from the website's own lists (Search/shared.json, "reader") and held to its answers by exported
/// cases, so the apps' search bar suggests what the website's does.
/// </summary>
public static partial class Reader
{
    /// <summary>One thing the search bar can suggest, the words that find it, and how much it counts for.</summary>
    private sealed record Candidate(string Label, string Sub, string[] Keys, KeyValuePair<string, string>[] F, string Kind, double Weight)
    {
        public string? Get(string key)
        {
            foreach (var (k, v) in F)
                if (k == key) return v;
            return null;
        }
    }

    /// <summary>A line under the search bar: what it is, its words, the filters it searches with, the live count and where it goes.</summary>
    public sealed record Suggestion(string Kind, string Label, string? Sub, IReadOnlyDictionary<string, string> F, double? Count, string Href)
    {
        public JsonObject ToJson()
        {
            var o = new JsonObject { ["kind"] = Kind, ["label"] = Label };
            if (Sub is not null) o["sub"] = Sub;
            o["f"] = new JsonObject(F.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value)));
            if (Count is { } n) o["count"] = n;
            o["href"] = Href;
            return o;
        }
    }

    /// <summary>STORE_SUGGESTIONS: at most this many stores among the suggestions (the reference site: "your Store name appears in autosuggest").</summary>
    public const int StoreSuggestions = 2;

    // read once, after the reader's own lists (a Lazy, so the order of the two files' fields never matters)
    private static readonly Lazy<Candidate[]> Candidates = new(LoadCandidates);

    // candidates(): every category the marketplace sells with its kinds, every make (popular first) with its models, and
    // every state; utes and vans are kinds of car, as the reader reads them, and a make with nothing for sale here isn't
    // suggested at all
    private static Candidate[] LoadCandidates()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var r = JsonNode.Parse(stream)!["reader"] as JsonObject ?? throw new InvalidOperationException("shared.json has no reader: run api/tools/export-shared.mjs");
        var rx = L.Rx;
        string N(string s) => Norm(s, rx);
        var kindWords = r["kindWords"]!.AsArray().Select((k) => k!.AsArray())
            .Select((a) => (Word: (string)a[0]!, Cat: (string)a[1]!, Type: a.Count > 2 ? (string?)a[2] : null)).ToArray();
        var shortOf = new Dictionary<string, string>(StringComparer.Ordinal);
        var list = new List<Candidate>();
        static KeyValuePair<string, string> Set(string k, string v) => new(k, v);
        var sold = (r["sold"] as JsonArray ?? throw new InvalidOperationException("shared.json has no reader categories: run api/tools/export-shared.mjs"))
            .Select((x) => (string)x!).ToHashSet(StringComparer.Ordinal);
        static string SoldAs(string cat) => cat is "utes" or "vans" ? "cars" : cat;

        foreach (var c in r["categories"]!.AsArray())
        {
            var key = (string)c!["key"]!;
            var label = (string)c["label"]!;
            var shortName = (string)c["short"]!;
            shortOf[key] = shortName;
            if (!sold.Contains(key)) continue;
            list.Add(new(label, "Category", [N(label), N(shortName), .. kindWords.Where((k) => k.Cat == key && string.IsNullOrEmpty(k.Type)).Select((k) => N(k.Word))],
                [Set("cat", key)], "category", 40));
            foreach (var kind in c["kinds"]!.AsArray())
            {
                var type = (string)kind![0]!;
                var kindLabel = (string)kind[1]!;
                list.Add(new(kindLabel, shortName, [N(kindLabel), .. kindWords.Where((w) => w.Cat == key && w.Type == type).Select((w) => N(w.Word))],
                    [Set("cat", key), Set("type", type)], "type", 30));
            }
        }
        var makes = r["makes"]!.AsObject().ToList();
        for (var i = 0; i < makes.Count; i++)
        {
            var make = makes[i].Key;
            var cats = makes[i].Value!.AsObject();
            var catKeys = cats.Select((kv) => SoldAs(kv.Key)).Distinct().Where(sold.Contains).ToArray();
            if (catKeys.Length == 0) continue;
            list.Add(new(make, catKeys.Length == 1 ? shortOf[catKeys[0]] : "All models", [N(make), Compress(make, rx)], [Set("make", make)], "make", 35 - Math.Min(i, 30) * 0.3));
            foreach (var (listed, models) in cats)
            {
                var cat = SoldAs(listed);
                if (!sold.Contains(cat)) continue;
                foreach (var model in models!.AsArray().Select((m) => (string)m!))
                    list.Add(new($"{make} {model}", shortOf[cat],
                        [N(model), Compress(model, rx), Spaced(model, rx), N($"{make} {model}"), Compress(make + model, rx)],
                        [Set("make", make), Set("model", model), Set("cat", cat)], "model", 25 - Math.Min(i, 30) * 0.3));
            }
        }
        foreach (var (state, name) in r["stateNames"]!.AsObject())
            list.Add(new((string)name!, "Location", [N((string)name!), Js.Lower(state)], [Set("state", state)], "state", 20));
        return [.. list];
    }

    // countOf(): the live count for a category, make, model or state, when the counts are known
    private static double? CountOf(Candidate c, JsonObject? facets)
    {
        if (facets is null) return null;
        static double Of(JsonNode? bag, string? key) =>
            key is not null && bag is JsonObject o && o[key] is JsonValue v && v.GetValueKind() == JsonValueKind.Number ? Js.Double(v) : 0;
        return c.Kind switch
        {
            "category" => Of(facets["cats"], c.Get("cat")),
            "make" => Of(facets["makes"], c.Get("make")),
            "model" => Of(facets["models"], $"{c.Get("make")}|{c.Get("model")}"),
            "state" => Of(facets["states"], c.Get("state")),
            _ => null,
        };
    }

    /// <summary>
    /// suggest(): the lines under the search bar for what's been typed, with the live counts when they're given and, with the
    /// list of places, the towns and council areas it could be ("utes in dal": near Dalby).
    /// </summary>
    public static List<Suggestion> Suggest(string? input, JsonObject? facets, int limit = 8, int? thisYear = null, PlaceBook? book = null)
    {
        var rx = L.Rx;
        var text = Norm(input ?? "", rx);
        var output = new List<Suggestion>();
        if (text.Length == 0) return output;
        if (R("typedListing").IsMatch(text))
        {
            var at = text.IndexOf('#', StringComparison.Ordinal);
            var id = at < 0 ? text : text.Remove(at, 1);
            output.Add(new("lot", $"Go to listing #{id}", "Listing number", new SortedDictionary<string, string>(StringComparer.Ordinal), null, $"/lot/{id}"));
        }
        var parsed = Parse(input, thisYear, book);
        var structured = parsed.F.Keys.Any((k) => k != "q");
        // the words before the one being typed
        var tokens = text.Split(' ');
        var frags = new List<string>();
        for (var n = 3; n >= 1; n--)
        {
            var x = string.Join(' ', tokens.Skip(Math.Max(0, tokens.Length - n)));
            if (x.Length > 0 && !frags.Contains(x)) frags.Add(x);
        }
        var chosenMake = parsed.F.TryGetValue("make", out var m) && m.Length > 0 ? m : null;
        var scored = new List<(Candidate C, double Score, string Frag)>();
        foreach (var c in Candidates.Value)
        {
            double best = 0;
            var bestFrag = "";
            foreach (var frag in frags)
            {
                if (frag.Length < 2 && !R("oneDigit").IsMatch(frag)) continue;
                foreach (var k in c.Keys)
                {
                    double sc = 0;
                    if (k == frag) sc = 100;
                    else if (k.StartsWith(frag, StringComparison.Ordinal)) sc = 70 - Math.Min(k.Length - frag.Length, 20);
                    else if (frag.Length >= 3 && k.Split(' ').Any((w) => w.StartsWith(frag, StringComparison.Ordinal))) sc = 45;
                    if (sc == 0) continue;
                    sc += frag.Split(' ').Length * 8;
                    if (sc > best)
                    {
                        best = sc;
                        bestFrag = frag;
                    }
                }
            }
            if (best == 0) continue;
            // the make already chosen narrows model suggestions
            if (chosenMake is not null && c.Kind == "model" && c.Get("make") != chosenMake && !bestFrag.Contains(' ', StringComparison.Ordinal)) continue;
            var cnt = CountOf(c, facets);
            scored.Add((c, best + c.Weight + (cnt is { } count && count != 0 && !double.IsNaN(count) ? Math.Min(Math.Log2(count + 1) * 4, 20) : 0), bestFrag));
        }
        // stores by name (migration 66), scored the same way: the best that match go after the rest, before the keyword search
        var shops = new List<(string Slug, string Name, double N, double Score)>();
        if (facets?["stores"] is JsonArray stores)
        {
            foreach (var st in stores)
            {
                if (st is not JsonObject o || o["name"] is not JsonValue nv || nv.GetValueKind() != JsonValueKind.String
                    || o["slug"] is not JsonValue sv || sv.GetValueKind() != JsonValueKind.String) continue;
                var name = nv.GetValue<string>();
                string[] keys = [Norm(name, rx), Compress(name, rx)];
                double best = 0;
                foreach (var frag in frags)
                {
                    if (frag.Length < 2) continue;
                    foreach (var k in keys)
                    {
                        double sc = 0;
                        if (k == frag) sc = 100;
                        else if (k.StartsWith(frag, StringComparison.Ordinal)) sc = 70 - Math.Min(k.Length - frag.Length, 20);
                        else if (frag.Length >= 3 && k.Split(' ').Any((w) => w.StartsWith(frag, StringComparison.Ordinal))) sc = 45;
                        if (sc == 0) continue;
                        sc += frag.Split(' ').Length * 8;
                        if (sc > best) best = sc;
                    }
                }
                var count = Js.Number(o["n"]);
                if (best != 0) shops.Add((sv.GetValue<string>(), name, double.IsNaN(count) || count == 0 ? 0 : count, best));
            }
        }
        // (a short list keeps a place for the rest: no store under a list of 3)
        var storeLines = shops.OrderByDescending((x) => x.Score).Take(Math.Min(StoreSuggestions, Math.Max(0, limit - 2))).ToList();
        // the places it could be: first when they're said as one ("in", "near"), else after the rest
        var (placesFirst, placeLines) = book is null ? (false, []) : PlaceLines(text, book, thisYear, parsed.F, Math.Max(0, limit - 2 - storeLines.Count));
        if (placesFirst) output.AddRange(placeLines);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        // highest first, ties in the candidates' order (the website's sort is stable, and so is this one)
        foreach (var (c, _, frag) in scored.OrderByDescending((s) => s.Score))
        {
            if (output.Count >= limit - 1 - storeLines.Count - (placesFirst ? 0 : placeLines.Count)) break;
            if (!seen.Add(c.Label)) continue;
            // keep whatever else was typed ("under 30k qld ...") and add this choice
            var before = text.EndsWith(frag, StringComparison.Ordinal) ? text[..^frag.Length] : text;
            var start = Parse(before, thisYear, book).F;
            var merged = start.ToDictionary((kv) => kv.Key, (kv) => (string?)kv.Value, StringComparer.Ordinal);
            foreach (var (k, v) in c.F) merged[k] = v;
            var make = c.Get("make");
            if (!string.IsNullOrEmpty(make) && start.TryGetValue("make", out var startMake) && startMake.Length > 0 && startMake != make) merged["model"] = c.Get("model");
            var f = SearchFilters.Clean(merged);
            if (c.Kind == "make" && string.IsNullOrEmpty(c.Get("model"))) f.Remove("model");
            if (f.TryGetValue("q", out var left)) f["q"] = AsTyped(left);
            output.Add(new(c.Kind, c.Label, c.Sub, f, CountOf(c, facets), SearchFilters.Href(f)));
        }
        if (!placesFirst) output.AddRange(placeLines);
        foreach (var st in storeLines)
            output.Add(new("store", st.Name, "Store", new SortedDictionary<string, string>(StringComparer.Ordinal), st.N, $"/stores/{st.Slug}"));
        if (structured)
        {
            var label = string.Join(" · ", parsed.Parts);
            var f = new SortedDictionary<string, string>(parsed.F, StringComparer.Ordinal);
            if (f.TryGetValue("q", out var left)) f["q"] = AsTyped(left);
            // (not while the place itself is still being typed: "utes in toow" is about to be Toowoomba)
            if (!(placesFirst && parsed.Rest.Length > 0) && !output.Any((o) => o.Label == label)) output.Insert(0, new("smart", label, "Search", f, null, SearchFilters.Href(f)));
        }
        // the words just as they're typed, when they could be a title's: "supreme" is a caravan's make, and a polish (never with a
        // place in them: no title says "utes in Sydney")
        var placed = placesFirst || parsed.F.Keys.Any((k) => k is "near" or "district");
        if (!structured || (!placed && !R("anyDigit").IsMatch(text)) || (!placesFirst && parsed.Rest.Length > 0))
        {
            var said = PlainWords(Js.Trim(input ?? ""));
            var f = structured ? new SortedDictionary<string, string>(StringComparer.Ordinal) { ["q"] = AsTyped(said) } : parsed.F;
            output.Add(new("keyword", $"Search all listings for “{said}”", null, f, null, SearchFilters.Href(f)));
        }
        return [.. output.Take(Math.Max(0, limit + 1))];
    }
}
