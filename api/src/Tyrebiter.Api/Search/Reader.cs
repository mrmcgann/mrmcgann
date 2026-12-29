using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Search;

/// <summary>
/// The plain-English search reader (parseQuery() in src/lib/search.ts): what someone types ("hilux under 30k in qld
/// diesel") made into filters, with the words it doesn't know kept as keywords. Its patterns and word lists are the
/// website's as written (Search/shared.json, "reader"), run with JavaScript's meaning, and exported cases hold every
/// answer to the website's, so the apps get the same reading from GET /api/lots/search/read as the search bar gives.
/// </summary>
public static partial class Reader
{
    /// <summary>What a phrase does: filters it sets, or a make (and model) it names, ranked by how popular the make is.</summary>
    private sealed record Act(KeyValuePair<string, string>[] Sets, string? Make, string? Model, int? Rank, bool Keep)
    {
        public bool Cat => Sets.Any((kv) => kv.Key == "cat" && kv.Value.Length > 0);
    }

    private sealed record Phrase(string[] Words, Act Act);

    private sealed record Lists(
        Dictionary<string, Regex> Rx, HashSet<string> Stop, HashSet<string> GenericModels, HashSet<string> GenericMakes,
        Dictionary<string, (string Cat, string[] Models)[]> Makes, List<Phrase> Phrases,
        Dictionary<string, (string Cat, Dictionary<string, string> Kinds)> PartsFor);

    private static readonly Lists L = Load();

    private static Regex R(string name) => L.Rx[name];

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var r = JsonNode.Parse(stream)!["reader"] as JsonObject ?? throw new InvalidOperationException("shared.json has no reader: run api/tools/export-shared.mjs");
        var rx = r["rx"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => JsRegex.Create((string)kv.Value!["source"]!, ((string)kv.Value!["flags"]!).Contains('i', StringComparison.Ordinal)), StringComparer.Ordinal);
        static string[] Strings(JsonNode? a) => [.. a!.AsArray().Select((x) => (string)x!)];
        var makes = r["makes"]!.AsObject().Select((kv) => (Make: kv.Key, Cats: kv.Value!.AsObject().Select((c) => (c.Key, Strings(c.Value))).ToArray())).ToList();
        var lists = new Lists(rx, [.. Strings(r["stop"])], [.. Strings(r["genericModels"])], [.. Strings(r["genericMakes"])],
            makes.ToDictionary((m) => m.Make, (m) => m.Cats, StringComparer.Ordinal), [],
            // where a motorbike's and a boat's parts are (PARTS_FOR)
            r["partsFor"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => ((string)kv.Value!["cat"]!,
                kv.Value!["kinds"]!.AsObject().ToDictionary((k) => k.Key, (k) => (string)k.Value!, StringComparer.Ordinal)), StringComparer.Ordinal));

        // phrases(): every word and phrase the reader knows, longest first; among equal lengths, the states, kinds and
        // options before any make, and popular makes first
        var list = new List<Phrase>();
        void Add(string text, Act act)
        {
            var words = Norm(text, rx).Split(' ').Where((w) => w.Length > 0).ToArray();
            if (words.Length > 0) list.Add(new(words, act));
        }
        static KeyValuePair<string, string> Set(string k, string v) => new(k, v);
        foreach (var (word, state) in r["stateWords"]!.AsObject()) Add(word, new([Set("state", (string)state!)], null, null, null, false));
        // (and more than one of them: "tippers", "tinnies")
        var kinds = r["kindWords"]!.AsArray().Select((k) => k!.AsArray()).ToArray();
        var listed = kinds.Select((a) => (string)a[0]!).ToHashSet(StringComparer.Ordinal);
        foreach (var a in kinds)
        {
            var act = new Act(a.Count > 2 && a[2] is not null ? [Set("cat", (string)a[1]!), Set("type", (string)a[2]!)] : [Set("cat", (string)a[1]!)], null, null, null, false);
            Add((string)a[0]!, act);
            var many = Many((string)a[0]!);
            if (!listed.Contains(many)) Add(many, act);
        }
        foreach (var k in r["flagWords"]!.AsArray())
            Add((string)k![0]!, new([.. k[1]!.AsObject().Select((kv) => Set(kv.Key, (string)kv.Value!))], null, null, null, false));
        for (var i = 0; i < makes.Count; i++)
        {
            Add(makes[i].Make, new([], makes[i].Make, null, i, false));
            if (rx["spaceOrDash"].IsMatch(makes[i].Make)) Add(Compress(makes[i].Make, rx), new([], makes[i].Make, null, i, false));
        }
        foreach (var (word, make) in r["makeAliases"]!.AsObject()) Add(word, new([], (string)make!, null, 50, false));
        for (var i = 0; i < makes.Count; i++)
            foreach (var (_, models) in makes[i].Cats)
                foreach (var model in models)
                {
                    var act = new Act([], makes[i].Make, model, i, false);
                    var seen = new List<string>();
                    foreach (var v in new[] { Norm(model, rx), Compress(model, rx), Spaced(model, rx) })
                        if (!seen.Contains(v)) seen.Add(v);
                    foreach (var v in seen) Add(v, act);
                }
        foreach (var n in r["nicknames"]!.AsArray())
        {
            var a = n!.AsArray();
            Add((string)a[0]!, new([], (string)a[1]!, (string)a[2]!, 0, a.Count > 3 && Js.Truthy(a[3])));
        }
        lists.Phrases.AddRange(list.OrderByDescending((p) => p.Words.Length).ThenBy((p) => p.Act.Rank ?? -1));
        return lists;
    }

    // manyOf(): more than one of a kind, as people type it
    private static string Many(string one) =>
        one.EndsWith('s') ? one
        : one.Length > 1 && one[^1] == 'y' && one[^2] is not ('a' or 'e' or 'i' or 'o' or 'u') ? $"{one[..^1]}ies"
        : one.EndsWith('x') || one.EndsWith("ch", StringComparison.Ordinal) || one.EndsWith("sh", StringComparison.Ordinal) ? $"{one}es" : $"{one}s";

    // norm(): lower case, quotes and thousands commas out, "f-150" and "4-door" spaced, "4 x 4" as 4x4, anything else
    // a space, and the spaces made one
    private static string Norm(string s, Dictionary<string, Regex> rx)
    {
        s = Js.Lower(s);
        s = rx["quotes"].Replace(s, "");
        s = rx["thousands"].Replace(s, "$1");
        s = rx["joined"].Replace(s, (m) => m.Groups[1].Value.Length > 0 ? m.Value : $"{m.Groups[2].Value} ");
        s = rx["numberDash"].Replace(s, "$1 ");
        s = rx["fourByFour"].Replace(s, "4x4");
        s = rx["junk"].Replace(s, " ");
        return Js.Trim(rx["spaces"].Replace(s, " "));
    }

    private static string Compress(string s, Dictionary<string, Regex> rx) => rx["compress"].Replace(Js.Lower(s), "");

    private static string Spaced(string s, Dictionary<string, Regex> rx) => Norm(rx["camel"].Replace(s, "$1 $2"), rx);

    private static IEnumerable<string> ModelsOf(string make) => L.Makes.TryGetValue(make, out var cats) ? cats.SelectMany((c) => c.Models) : [];

    // categoryOf(): the category a make's model is listed in (or the make's only one)
    private static string? CategoryOf(string make, string? model)
    {
        if (!L.Makes.TryGetValue(make, out var cats)) return null;
        if (!string.IsNullOrEmpty(model))
        {
            var lower = Js.Lower(model);
            foreach (var (cat, models) in cats)
                if (models.Any((m) => Js.Lower(m) == lower)) return cat;
        }
        return cats.Length == 1 ? cats[0].Cat : null;
    }

    // whether a make has anything in a category (a ute or a van is a car there)
    private static bool MadeFor(string make, string category) =>
        L.Makes.TryGetValue(make, out var cats) && cats.Any((c) => (c.Cat is "utes" or "vans" ? "cars" : c.Cat) == category);

    /// <summary>What parseQuery() answers: the filters, each in words, and the words it didn't know.</summary>
    public sealed record Parsed(SortedDictionary<string, string> F, List<string> Parts, string Rest);

    // Math.round() for the reader's numbers, which are never negative: halves go up
    private static double Round(double x) => Math.Round(x, MidpointRounding.AwayFromZero);

    private static string N(double x) => Js.NumberToString(x);

    private static bool Quote(char c) => c is '"' or '“' or '”';

    /// <summary>isAsTyped(): words in quotes, with something in them, are searched for just as they're written, never read into filters.</summary>
    public static bool IsAsTyped(string q)
    {
        var t = Js.Trim(q);
        return t.Length > 2 && Quote(t[0]) && Quote(t[^1]);
    }

    /// <summary>plainWords(): the words without their quotes, as they're said back.</summary>
    public static string PlainWords(string q) => IsAsTyped(q) ? Js.Trim(Js.Trim(q)[1..^1]) : q;

    /// <summary>asTyped(): the words in quotes, as an address keeps them.</summary>
    public static string AsTyped(string words)
    {
        var plain = Js.Trim(R("spaces").Replace(words.Replace('"', ' ').Replace('“', ' ').Replace('”', ' '), " "));
        return $"\"{Js.Trim(plain.Length > 78 ? plain[..78] : plain)}\"";
    }

    /// <summary>
    /// parseQuery(): what someone types made into filters (the year is this one, Brisbane's, unless given), and words in
    /// quotes left as they are. With the list of places (<paramref name="book"/>, the API's own searches: PlaceReader.cs), a
    /// town, a council area or a postcode too: "utes in Toowoomba", "boats within 100 km of Dalby". <paramref name="inside"/>
    /// is the category they're searching in already ("Search within Cars"), when there is one: it's never worked out from the
    /// make then, and a make with an everyday name ("mini", "case") is only one where that category has it.
    /// </summary>
    public static Parsed Parse(string? input, int? thisYear = null, PlaceBook? book = null, string? inside = null)
    {
        var rx = L.Rx;
        var now = thisYear ?? TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).Year;
        var f = new Dictionary<string, string>(StringComparer.Ordinal);
        bool Has(string k) => f.TryGetValue(k, out var v) && v.Length > 0;
        if (IsAsTyped(input ?? "") && PlainWords(input!) is { Length: > 0 } quoted)
        {
            var q = new SortedDictionary<string, string>(StringComparer.Ordinal) { ["q"] = AsTyped(quoted) };
            return new(q, Words.DescribeParts(q), quoted);
        }
        var s = " " + Norm(input ?? "", rx) + " ";
        static string? G(Match m, int i) => m.Groups[i].Success ? m.Groups[i].Value : null;
        static double Num(string v, string? unit) => double.Parse(v, CultureInfo.InvariantCulture) * (unit == "k" ? 1000 : unit == "m" ? 1000000 : 1);
        bool Year(string? v) => v is not null && int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out var y) && y >= 1950 && y <= now + 1;
        static double Price(string v, string? unit)
        {
            var n = Num(v, unit);
            if (unit is null && n < 1000) n *= 1000;
            return Round(n);
        }
        // take(): each match the step keeps is taken out of the text (made a space); one it refuses stays
        void Take(string name, Func<Match, bool> step) => s = R(name).Replace(s, (m) => step(m) ? " " : m.Value);
        string? catHint = null;

        // a lot number
        Take("lotNumber", (m) => { f["q"] = G(m, 1)!; return true; });
        if (R("onlyLotNumber").IsMatch(s))
        {
            f["q"] = Js.Trim(s);
            s = " ";
        }
        // a place (before the distances: "within 100 km of Dalby" isn't about how far it's been driven)
        if (book is not null && TakePlace(s, book, now) is { } place)
        {
            s = place.Left;
            foreach (var (k, v) in place.F) f[k] = v;
        }
        // kilometres and hours
        Take("lowKm", (_) => { f["km"] = "100000"; return true; });
        Take("km", (m) => { f["km"] = N(Round(Num(G(m, 1)!, G(m, 2)))); return true; });
        Take("hours", (m) => { f["hrs"] = G(m, 1)!; return true; });
        // engine size
        Take("cc", (m) =>
        {
            var (cmp, v) = (G(m, 1), G(m, 2)!);
            var n = double.Parse(v, CultureInfo.InvariantCulture);
            if (cmp is not null && R("ccMost").IsMatch(cmp)) f["ccmax"] = v;
            else if (cmp is not null) f["ccmin"] = v;
            else
            {
                f["ccmin"] = N(Math.Floor(n * 0.9));
                f["ccmax"] = N(Math.Ceiling(n * 1.1));
            }
            catHint = "motorbikes";
            return true;
        });
        // berths and length
        Take("berths", (m) => { f["berths"] = G(m, 1) ?? G(m, 2)!; catHint = "caravans"; return true; });
        Take("length", (m) =>
        {
            var (cmp, v, unit) = (G(m, 1), double.Parse(G(m, 2)!, CultureInfo.InvariantCulture), G(m, 3)!);
            var metres = R("feet").IsMatch(unit) ? v * 0.3048 : v;
            static string Tenths(double x) => N(Round(x * 10) / 10);
            if (cmp is not null) f["lenmax"] = Tenths(metres);
            else
            {
                f["lenmin"] = Tenths(metres * 0.85);
                f["lenmax"] = Tenths(metres * 1.15);
            }
            return true;
        });
        // years
        Take("yearRange", (m) =>
        {
            var (a, b) = (G(m, 1), G(m, 2));
            if (!Year(a) || !Year(b)) return false;
            var (x, y) = (int.Parse(a!, CultureInfo.InvariantCulture), int.Parse(b!, CultureInfo.InvariantCulture));
            f["ymin"] = N(Math.Min(x, y));
            f["ymax"] = N(Math.Max(x, y));
            return true;
        });
        Take("yearFrom", (m) => { if (!Year(G(m, 1))) return false; f["ymin"] = G(m, 1)!; return true; });
        Take("yearOnwards", (m) => { if (!Year(G(m, 1))) return false; f["ymin"] = G(m, 1)!; return true; });
        Take("yearBefore", (m) => { if (!Year(G(m, 1))) return false; f["ymax"] = G(m, 1)!; return true; });
        // prices
        Take("priceRange", (m) =>
        {
            var (lo, hi) = (Price(G(m, 1)!, G(m, 2) ?? G(m, 4)), Price(G(m, 3)!, G(m, 4)));
            if (!(hi > lo)) return false;
            f["min"] = N(lo);
            f["max"] = N(hi);
            return true;
        });
        Take("priceUnder", (m) => { f["max"] = N(Price(G(m, 1)!, G(m, 2))); return true; });
        Take("priceOver", (m) => { f["min"] = N(Price(G(m, 1)!, G(m, 2))); return true; });
        // "around 15k": a fifth either side ("around 2015" is a year, and "about 6 tonne" says nothing about its price)
        Take("priceAround", (m) =>
        {
            var (v, unit) = (G(m, 2)!, G(m, 3));
            if (G(m, 1) is null && unit is null && (double.Parse(v, CultureInfo.InvariantCulture) < 500 || Year(v))) return false;
            var about = Price(v, unit);
            f["min"] = N(Round(about * 0.8));
            f["max"] = N(Round(about * 1.2));
            return true;
        });
        Take("priceDollars", (m) => { f["max"] = N(Price(G(m, 1)!, G(m, 2))); return true; });
        Take("priceThousands", (m) => { f["max"] = N(Price(G(m, 1)!, G(m, 2))); return true; });
        // a single year
        Take("year", (m) =>
        {
            if (!Year(G(m, 1))) return false;
            f["ymin"] = G(m, 1)!;
            f["ymax"] = G(m, 1)!;
            return true;
        });

        // words and phrases (longest first)
        var tokens = Js.Trim(s).Split(' ').Where((t) => t.Length > 0).ToArray();
        var used = new bool[tokens.Length];
        var pending = new List<(int I, int Len, Act Act)>();
        var kindFound = false;
        for (var i = 0; i < tokens.Length; i++)
        {
            if (used[i]) continue;
            foreach (var p in L.Phrases)
            {
                var n = p.Words.Length;
                if (i + n > tokens.Length) continue;
                var hit = true;
                for (var j = 0; j < n; j++)
                    if (used[i + j] || tokens[i + j] != p.Words[j])
                    {
                        hit = false;
                        break;
                    }
                if (!hit) continue;
                pending.Add((i, n, p.Act));
                for (var j = 0; j < n; j++) used[i + j] = true;
                if (p.Act.Cat) kindFound = true;
                break;
            }
        }
        void Mark((int I, int Len, Act Act) p, bool to)
        {
            for (var j = 0; j < p.Len; j++) used[p.I + j] = to;
        }
        // makes and models: an explicit make first, then models (kept to that make)
        bool Everyday(string m) => L.GenericMakes.Contains(m) && (kindFound || (inside is not null && !MadeFor(m, inside)));
        string? make = pending.Where((p) => p.Act.Make is not null && p.Act.Model is null && !Everyday(p.Act.Make)).Select((p) => p.Act.Make).FirstOrDefault();
        string? model = null;
        foreach (var p in pending)
        {
            var a = p.Act;
            if (a.Make is not null && a.Model is null)
            {
                if (a.Make != make) Mark(p, false); // left as a keyword
                continue;
            }
            if (a.Model is not null)
            {
                var generic = L.GenericModels.Contains(Js.Lower(a.Model)) || R("digits").IsMatch(a.Model) || R("shortName").IsMatch(a.Model);
                void Keep()
                {
                    if (a.Keep) Mark(p, false);
                }
                // a more specific model of the same make wins ("land cruiser 79 series")
                if (model is not null && a.Make == make && a.Model != model && Js.Lower(a.Model).StartsWith(Js.Lower(model), StringComparison.Ordinal))
                {
                    model = a.Model;
                    Keep();
                    continue;
                }
                if (model is not null && a.Make == make && a.Model == model)
                {
                    Mark(p, !a.Keep);
                    continue;
                }
                if ((make is not null && a.Make != make) || (make is null && generic) || model is not null)
                {
                    // a model of another make: the same words may be a model of the make that was named
                    var words = tokens.Skip(p.I).Take(p.Len).ToArray();
                    var alt = make is not null && model is null
                        ? ModelsOf(make).FirstOrDefault((m) => Norm(m, rx) == string.Join(' ', words) || Compress(m, rx) == string.Concat(words))
                        : null;
                    if (alt is not null)
                    {
                        model = alt;
                        continue;
                    }
                    Mark(p, false);
                    continue;
                }
                make = a.Make;
                model = a.Model;
                Keep();
                continue;
            }
            foreach (var (k, v) in a.Sets)
                if (!Has(k)) f[k] = v;
        }
        // numeric or short models need their make: "toyota 86", "porsche 911", "lexus is"
        if (make is not null && model is null)
            for (var i = 0; i < tokens.Length; i++)
            {
                if (used[i]) continue;
                var hit = ModelsOf(make).FirstOrDefault((m) => Compress(m, rx) == tokens[i] || Norm(m, rx) == tokens[i]);
                if (hit is null) continue;
                model = hit;
                used[i] = true;
                break;
            }
        if (make is not null) f["make"] = make;
        if (model is not null) f["model"] = model;
        // utes and vans are kinds of car on the marketplace (not with the write-off filter: a written-off HiLux may be
        // listed in Cars or in Wrecked cars)
        if (inside is null && !Has("cat") && make is not null && (f.TryGetValue("wo", out var wo) ? wo : null) != "writeoff" && CategoryOf(make, model) is { } c)
            f["cat"] = c is "utes" or "vans" ? "cars" : c;
        // a part for a motorbike or a boat is in its own category ("Harley parts", "MT-07 tyres"), its kind there when it
        // has one
        if (f.TryGetValue("cat", out var parts) && parts == "car-parts" && make is not null && L.PartsFor.TryGetValue(CategoryOf(make, model) ?? "", out var theirs))
        {
            f["cat"] = theirs.Cat;
            if (f.TryGetValue("type", out var type))
            {
                if (theirs.Kinds.TryGetValue(type, out var there)) f["type"] = there;
                else f.Remove("type");
            }
        }
        if (inside is null && !Has("cat") && catHint is not null) f["cat"] = catHint;
        // near a place is wherever that is, on both sides of a state's border
        if (Has("near")) f.Remove("state");
        if (Has("type") && !Has("cat")) f.Remove("type");

        var rest = string.Join(' ', tokens.Where((t, i) => !used[i] && !L.Stop.Contains(t) && !R("symbols").IsMatch(t)));
        if (rest.Length > 0) f["q"] = Has("q") ? $"{f["q"]} {rest}" : rest;
        var clean = SearchFilters.Clean(f.Select((kv) => new KeyValuePair<string, string?>(kv.Key, kv.Value)));
        return new(clean, Wording.Words.DescribeParts(clean), rest);
    }
}
