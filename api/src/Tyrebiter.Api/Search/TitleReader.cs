using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Search;

/// <summary>
/// A category from a listing's title (readTitle() in src/lib/titleCategory.ts; register section 105): up to three
/// categories for what the title names, the likeliest first, with its year, make and model. It reads with the search
/// reader's own words and the lists in Search/shared.json ("titles": "tail lights", "bow rider", "wrecking"), and exported
/// cases hold every answer to the website's rules. The seller always chooses: nothing here picks a category for them.
/// </summary>
public static partial class Reader
{
    /// <summary>A category the title could go in, with its kind when the title says ("" when the seller has to choose it).</summary>
    public sealed record TitleIdea(string Category, string Kind);

    /// <summary>What a title says: up to three categories, and its year, make and model ("" when it doesn't say).</summary>
    public sealed record TitleReading(List<TitleIdea> Ideas, string Year, string Make, string Model);

    /// <summary>What a word or phrase in a title is.</summary>
    private enum What { Noun, Vehicle, Make, Wreck, Whole, Gear, Fuel, Elsewhere, Feature, Other }

    private sealed record Say(What What, string Words, string Cat = "", string Kind = "", string Make = "");

    private sealed record TitlePhrase(string[] Words, Say Say, bool Plural);

    private sealed record Hit(int I, int Len, Say Say);

    private sealed record Segment(string[] Tokens, List<Hit> Hits, bool[] Used);

    /// <summary>The make and model a title names, and the category that model (or make) sells in.</summary>
    private sealed record Named(string Make, string Model, string[] Cats, string Kind);

    private sealed record TitleLists(
        int Ideas, int Chars, int MaybeClassic, int Classic, int Vintage, Dictionary<string, Regex> Rx,
        Dictionary<string, (Regex Code, string Category, string Kind)[]> Codes, HashSet<string> Weak, HashSet<string> Faint, HashSet<string> Extras,
        Dictionary<string, string> TruckKinds, HashSet<string> Describes, HashSet<string> Loose, HashSet<string> Consoles, List<string[]> Models,
        Dictionary<string, (string Kind, string[] Models)[]> Kinds, HashSet<string> Market, Dictionary<string, HashSet<string>> CategoryKinds, List<TitlePhrase> Phrases,
        HashSet<string> Motors, Dictionary<string, Dictionary<string, string>> PartWords, Dictionary<string, Dictionary<string, Dictionary<string, string>>> PartKinds,
        Dictionary<string, string[]> Brands, HashSet<string> Parts);

    /// <summary>The lists, read the first time a title is (the search reader's own are read before them).</summary>
    private static class Titles
    {
        internal static readonly TitleLists T = LoadTitles();
    }

    /// <summary>FITTED: the categories a part is fitted from (which of them it goes in is what it's for; gear and stereos
    /// are only what they are).</summary>
    private static readonly string[] Fitted = ["car-parts", "motorbike-parts", "boat-parts"];
    private static readonly string[] CarCategories = ["cars", "specialist-cars", "wrecked-cars"];

    private static TitleLists LoadTitles()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var shared = JsonNode.Parse(stream)!;
        var t = shared["titles"] as JsonObject ?? throw new InvalidOperationException("shared.json has no titles: run api/tools/export-shared.mjs");
        var reader = shared["reader"]!;
        static string[] Strings(JsonNode? a) => [.. a!.AsArray().Select((x) => (string)x!)];
        static Regex Pattern(JsonNode? r) => JsRegex.Create((string)r!["source"]!, ((string)r["flags"]!).Contains('i', StringComparison.Ordinal));
        static HashSet<string> Set(JsonNode? a) => new(Strings(a), StringComparer.Ordinal);

        // titlePhrases(): everything a title is read with, longest first: the lists here, then the search reader's words
        var list = new List<TitlePhrase>();
        void Add(string text, What what, string cat = "", string kind = "", string make = "")
        {
            var words = Norm(text, L.Rx).Split(' ').Where((w) => w.Length > 0).ToArray();
            if (words.Length > 0) list.Add(new(words, new(what, string.Join(' ', words), cat, kind, make), true));
        }
        foreach (var w in Strings(t["elsewhere"])) Add(w, What.Elsewhere);
        foreach (var w in Strings(t["features"])) Add(w, What.Feature);
        foreach (var w in Strings(t["whole"])) Add(w, What.Whole);
        foreach (var (kind, words) in t["wreck"]!.AsObject())
            foreach (var w in Strings(words)) Add(w, What.Wreck, kind: kind);
        foreach (var (cat, kinds) in t["words"]!.AsObject())
            foreach (var (kind, words) in kinds!.AsObject())
                foreach (var w in Strings(words)) Add(w, What.Noun, cat, kind);
        foreach (var (cat, makes) in t["makes"]!.AsObject())
            foreach (var m in Strings(makes)) Add(m, What.Make, cat, make: m);
        foreach (var p in L.Phrases)
        {
            string? Value(string key) => p.Act.Sets.FirstOrDefault((kv) => kv.Key == key).Value is { Length: > 0 } v ? v : null;
            var words = string.Join(' ', p.Words);
            var say = p.Act.Make is { } make ? new Say(What.Vehicle, words, Make: p.Act.Model is null ? make : "")
                : Value("cat") is { } cat && Value("lams") is null ? new Say(What.Noun, words, cat, Value("type") ?? "")
                : Value("rego") is not null || Value("runs") is not null ? new Say(What.Whole, words)
                : Value("trans") is not null ? new Say(What.Gear, words)
                : Value("fuel") is not null ? new Say(What.Fuel, words) : new Say(What.Other, words);
            list.Add(new(p.Words, say, false));
        }
        // each part's kind by its words, in the categories a part is fitted from (partWords(): the last kind a word is in)
        var partWords = Fitted.ToDictionary((cat) => cat, (cat) =>
        {
            var kinds = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (kind, words) in t["words"]![cat]!.AsObject())
                foreach (var w in Strings(words)) kinds[Js.Trim(Norm(w, L.Rx))] = kind;
            return kinds;
        }, StringComparer.Ordinal);
        static Dictionary<string, string> Pairs(JsonNode? o) => o!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal);
        var limits = t["limits"]!;
        return new(
            (int)limits["ideas"]!, (int)limits["chars"]!, (int)limits["maybeClassic"]!, (int)limits["classic"]!, (int)limits["vintage"]!,
            t["rx"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Pattern(kv.Value), StringComparer.Ordinal),
            t["codes"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => kv.Value!.AsArray().Select((c) => (Pattern(c!["code"]), (string)c["category"]!, (string)c["kind"]!)).ToArray(), StringComparer.Ordinal),
            Set(t["weak"]), Set(t["faint"]), Set(t["extras"]),
            t["truckKinds"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal),
            Set(t["describes"]), Set(t["loose"]), Set(t["consoles"]), [.. t["models"]!.AsArray().Select((m) => Strings(m))],
            t["kinds"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => kv.Value!.AsObject().Select((k) => (k.Key, Strings(k.Value))).ToArray(), StringComparer.Ordinal),
            Set(reader["sold"]),
            reader["categories"]!.AsArray().ToDictionary((c) => (string)c!["key"]!, (c) => c!["kinds"]!.AsArray().Select((k) => (string)k![0]!).ToHashSet(StringComparer.Ordinal), StringComparer.Ordinal),
            [.. list.OrderByDescending((p) => p.Words.Length)],
            Set(t["motors"]), partWords,
            t["partKinds"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => kv.Value!.AsObject().ToDictionary((k) => k.Key, (k) => Pairs(k.Value), StringComparer.Ordinal), StringComparer.Ordinal),
            t["brands"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Strings(kv.Value), StringComparer.Ordinal), Set(t["partsCategories"]));
    }

    private static Regex Tx(string name) => Titles.T.Rx[name];

    /// <summary>segment(): one part of a title, its words and what they say.</summary>
    private static Segment ReadSegment(string text)
    {
        var tokens = Norm(text, L.Rx).Split(' ').Where((w) => w.Length > 0).ToArray();
        var used = new bool[tokens.Length];
        var hits = new List<Hit>();
        for (var i = 0; i < tokens.Length; i++)
        {
            if (used[i]) continue;
            var at = i;
            var p = Titles.T.Phrases.Find((x) =>
            {
                var n = x.Words.Length;
                if (at + n > tokens.Length) return false;
                for (var j = 0; j < n; j++)
                {
                    var token = tokens[at + j];
                    var word = x.Words[j];
                    // a word also counts with an "s" on its end
                    if (token != word && !(x.Plural && j == n - 1 && token.Length == word.Length + 1 && token[^1] == 's' && token.StartsWith(word, StringComparison.Ordinal))) return false;
                }
                return true;
            });
            if (p is null) continue;
            // "4 door" and "7 seats" describe a vehicle; a door or a seat on its own is a part
            if (i > 0 && p.Words.Length == 1 && Tx("count").IsMatch(tokens[i - 1]) && Tx("counted").IsMatch(tokens[i]))
            {
                used[i] = true;
                continue;
            }
            hits.Add(new(i, p.Words.Length, p.Say));
            for (var j = 0; j < p.Words.Length; j++) used[i + j] = true;
        }
        return new(tokens, hits, used);
    }

    private static bool Naming(Hit h) => h.Say.What is What.Noun or What.Elsewhere or What.Vehicle or What.Make;

    private static bool IsPart(Hit h) => h.Say.What == What.Noun && Titles.T.Parts.Contains(h.Say.Cat);

    /// <summary>vehicleOf(): the make and model these words name.</summary>
    private static Named? VehicleOf(List<string> words, List<Hit> hits, int now)
    {
        var t = Titles.T;
        // short names that need their make said: a "GS" is a BMW's but not only, and "wheels x5" is five of them
        var tokens = words.Where((w) => !(Tx("short").IsMatch(w) && !words.Contains("bmw") && !words.Contains("yamaha"))).ToList();
        var text = $" {string.Join(' ', tokens)} ";
        // (without its years: "D-Max 2021" is a D-Max, not a price of at most 2021)
        var f = Parse(string.Join(' ', tokens.Where((w) => !Tx("year").IsMatch(w))), now).F;
        var make = f.GetValueOrDefault("make") ?? "";
        var model = f.GetValueOrDefault("model") ?? "";
        if (make.Length == 0 && t.Models.Find((m) => tokens.Contains(m[0])) is { } usual) (make, model) = (usual[1], usual[2]);
        // a make the search menus don't list, unless one they do is named too ("Dodge Challenger" isn't a Mitsubishi); a
        // boat's before its outboard's
        var own = hits.Find((h) => h.Say.What == What.Make && h.Say.Cat != "boat-parts") ?? hits.Find((h) => h.Say.What == What.Make);
        if (own is not null && !hits.Exists((h) => h.Say.What == What.Vehicle && h.Say.Make.Length > 0 && h.Say.Make == make))
            return new(own.Say.Make, "", [own.Say.Cat], own.Say.Cat switch { "specialist-cars" => "classic", "aircraft" => "aeroplane", "boat-parts" => "outboards", _ => "" });
        if (make.Length == 0) return null;
        // a model that reads like a year, straight after its make ("Peugeot 2008")
        var next = tokens.ElementAtOrDefault(tokens.IndexOf(Norm(make, L.Rx)) + 1) ?? "";
        if (model.Length == 0 && Tx("year").IsMatch(next) && ModelsOf(make).Contains(next)) model = next;
        static string Market(string c) => c is "utes" or "vans" ? "cars" : c;
        var kind = t.Kinds.TryGetValue(make, out var kinds) ? kinds.FirstOrDefault((k) => k.Models.Contains(model)).Kind ?? "" : "";
        if (model.Length > 0 && CategoryOf(make, model) is { } known) return new(make, model, [Market(known)], kind);
        // a make on its own: what it mostly sells, or what its code says ("CBR600RR", "NPR 45-155")
        var sells = (L.Makes.TryGetValue(make, out var cats) ? cats : []).Select((c) => Market(c.Cat)).Distinct().Where((c, i) => i == 0 || c is not ("buses" or "machinery")).ToList();
        if (t.Codes.TryGetValue(make, out var codes))
            foreach (var (code, category, codeKind) in codes)
            {
                if (!code.IsMatch(text)) continue;
                // (an outboard named with the boat it's on is the boat: "Yamaha 60hp Stacer 449")
                if (category == "boat-parts" && hits.Find((h) => h.Say.What == What.Vehicle && h.Say.Make.Length > 0
                    && L.Makes.TryGetValue(h.Say.Make, out var sold) && sold.Length == 1 && sold[0].Cat == "boats") is { } hull) return new(hull.Say.Make, "", ["boats"], "");
                return new(make, "", [category], codeKind);
            }
        // an engine size in cc is a motorbike's before it's a car's; a make's second category is only offered when it's
        // motorbikes, or when the title says nothing but the make so far
        if (Tx("cc").IsMatch(text)) sells = [.. sells.OrderByDescending((c) => c == "motorbikes")];
        var alone = string.Join(' ', tokens.Where((w) => !Tx("quiet").IsMatch(w))) == Norm(make, L.Rx);
        var both = alone || sells.IndexOf("motorbikes") > 0 || Tx("cc").IsMatch(text);
        return new(make, "", [.. sells.Take(both ? 2 : 1)], "");
    }

    /// <summary>carKind(): the kind of car a title says; a body the model never comes in doesn't change what it is.</summary>
    private static string CarKind(string said, string usual)
    {
        if (said.Length == 0) return usual;
        if (usual is "suv" or "ute" or "van" && said is "wagon" or "coupe" or "hatch" or "people-mover" or "sedan") return usual;
        return usual == "suv" && said == "convertible" ? usual : said;
    }

    /// <summary>readTitle(): what a listing's title says (the year is this one, Brisbane's, unless given).</summary>
    public static TitleReading ReadTitle(string? title, int? thisYear = null)
    {
        var t = Titles.T;
        var now = thisYear ?? TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).Year;
        var s = title ?? "";
        s = Js.Lower(s.Length > t.Chars ? s[..t.Chars] : s);
        s = Tx("sale").Replace(Tx("joins").Replace(Tx("withs").Replace(s, " with "), " and "), " ");
        s = Js.Trim(R("spaces").Replace(s, " "));
        if (s.Length == 0) return new([], "", "", "");
        var pieces = Tx("comes").Split($" {s} ");
        static List<Segment> Cut(string text) => [.. Tx("parts").Split(text).Select(ReadSegment).Where((x) => x.Tokens.Length > 0)];
        var segments = Cut(pieces[0]);
        var rest = pieces.Skip(1).SelectMany(Cut).ToList();
        // a title that opens with "with …": everything in it counts
        if (!segments.Exists((x) => x.Hits.Exists(Naming)))
        {
            segments = [.. segments, .. rest];
            rest = [];
        }
        List<Segment> all = [.. segments, .. rest];
        var whole = $" {string.Join(' ', all.Select((x) => string.Join(' ', x.Tokens)))} ";

        // the make and model: what the title names once its parts, features and the rest are taken out of it
        static List<string> Bare(List<Segment> ss) => [.. ss.SelectMany((x) => x.Tokens.Where((_, i) => !x.Hits.Exists((h) => i >= h.I && i < h.I + h.Len
            && (IsPart(h) || h.Say.What is What.Feature or What.Whole or What.Elsewhere))))];
        static List<Hit> HitsOf(List<Segment> ss) => [.. ss.SelectMany((x) => x.Hits)];
        var vehicle = VehicleOf(Bare(segments), HitsOf(segments), now) ?? VehicleOf(Bare(all), HitsOf(all), now);
        var year = all.SelectMany((x) => x.Tokens).FirstOrDefault((w) => Tx("year").IsMatch(w) && int.Parse(w, CultureInfo.InvariantCulture) <= now + 1 && w != vehicle?.Model) ?? "";
        // a model's number is only its own when the title says it ("BMW 1200 GS" isn't an R 1250 GS)
        var number = vehicle is null ? null : Digits().Match(vehicle.Model) is { Success: true } m ? m.Value : null;
        var model = vehicle is not null && !(number is not null && vehicle.Make != "Toyota" && !whole.Contains(number, StringComparison.Ordinal)) ? vehicle.Model : "";

        var ideas = new List<TitleIdea>();
        foreach (var x in CategoriesOf(segments, rest, vehicle, year, whole, now))
        {
            if (!t.Market.Contains(x.Category) || ideas.Exists((k) => k.Category == x.Category)) continue;
            ideas.Add(new(x.Category, t.CategoryKinds[x.Category].Contains(x.Kind) ? x.Kind : ""));
        }
        ideas = [.. ideas.Take(t.Ideas)];
        var theirs = vehicle is not null && ideas.Count > 0 && Belongs(vehicle, ideas[0], HitsOf(all));
        if (ideas.Count == 0 || !t.Brands.TryGetValue(ideas[0].Category, out var brands)) return new(ideas, year, theirs ? vehicle!.Make : "", theirs ? model : "");
        // gear, stereos and boat parts have a brand of their own ("Shoei NXR2 helmet", "Lowrance Hook fish finder"), said
        // before what it suits ("Solas propeller to suit Yamaha"); a make can be the brand too ("Honda jacket")
        List<string> tokens = [.. all.SelectMany((x) => x.Tokens)];
        var fits = tokens.FindIndex(Math.Min(1, tokens.Count), (w) => Tx("suits").IsMatch(w) || Tx("goes").IsMatch(w));
        var said = fits > 0 ? tokens.GetRange(0, fits) : tokens;
        var make = BrandIn(brands, said);
        if (make.Length == 0 && theirs && (fits < 0 || Parse(string.Join(' ', said), now).F.GetValueOrDefault("make") == vehicle!.Make)) make = vehicle!.Make;
        return new(ideas, year, make, theirs && fits < 0 && make == vehicle!.Make ? model : "");
    }

    /// <summary>brandIn(): the first of these brands a title names, as we write it ("" when it names none).</summary>
    private static string BrandIn(string[] brands, List<string> tokens)
    {
        var (found, at) = ("", int.MaxValue);
        foreach (var b in brands)
        {
            var words = Norm(b, L.Rx).Split(' ').Where((w) => w.Length > 0).ToArray();
            for (var i = 0; i + words.Length <= tokens.Count && i < at; i++)
                if (tokens.Skip(i).Take(words.Length).SequenceEqual(words)) (found, at) = (b, i);
        }
        return found;
    }

    [GeneratedRegex("[0-9]+", RegexOptions.CultureInvariant)]
    private static partial Regex Digits();

    /// <summary>belongs(): whether the make and model are the listing's own ("Golf Savannah caravan" isn't a Volkswagen).</summary>
    private static bool Belongs(Named vehicle, TitleIdea top, List<Hit> hits)
    {
        var parts = Titles.T.Parts;
        if (parts.Contains(top.Category) && vehicle.Cats.All((c) => c == "machinery")) return false;
        // a boat isn't its outboard's make
        if (vehicle.Cats[0] == "boat-parts" && top.Category != "boat-parts") return false;
        var named = hits.Where((h) => h.Say.What is What.Vehicle or What.Make && h.Say.Make.Length > 0).Select((h) => h.Say.Make).ToList();
        if (named.Count > 0) return named.Contains(vehicle.Make);
        if (parts.Contains(top.Category) || CarCategories.Contains(top.Category)) return true;
        return vehicle.Cats.Contains(top.Category) || top.Category == "buses" || top.Kind is "motorhome" or "campervan" or "horse-truck";
    }

    /// <summary>categoriesOf(): the categories for what the title is about, the likeliest first.</summary>
    private static List<TitleIdea> CategoriesOf(List<Segment> segments, List<Segment> rest, Named? vehicle, string year, string whole, int now)
    {
        var t = Titles.T;
        List<Hit> everything = [.. segments.Concat(rest).SelectMany((x) => x.Hits)];
        var head = segments.Find((x) => x.Hits.Exists((h) => Naming(h) || h.Say.What == What.Wreck));
        bool Wreck(string kind) => everything.Exists((h) => h.Say.What == What.Wreck && h.Say.Kind == kind);

        // what the title is about, in its first part that names something: what comes before "to suit", and the first of
        // two things joined by "and"
        Hit? part = null;
        List<Hit> item = [];
        var (suits, forIt) = (false, false);
        if (head is not null)
        {
            var (tokens, hits, used) = head;
            bool Loud(int from, int to)
            {
                for (var i = from; i < Math.Min(to, tokens.Length); i++)
                    if (!Tx("quiet").IsMatch(tokens[i])) return true;
                return false;
            }
            var (start, end) = (0, tokens.Length);
            for (var i = 0; i < tokens.Length; i++)
            {
                if (used[i]) continue;
                var before = i > 0 ? tokens[i - 1] : "";
                var fits = Tx("suits").IsMatch(tokens[i]) || (tokens[i] == "fit" && before == "to") || (tokens[i] == "for" && before == "suitable");
                if (!fits && !Tx("goes").IsMatch(tokens[i])) continue;
                if (fits) suits = true;
                if (Loud(0, i)) (end, forIt) = (i, true);
                break;
            }
            item = hits.FindAll((h) => h.I < end);
            var and = Array.FindIndex(tokens, (w) => Tx("and").IsMatch(w));
            while (and >= 0 && !(and < end && !used[and] && item.Exists((h) => h.I < and && Naming(h))))
                and = Array.FindIndex(tokens, and + 1, (w) => Tx("and").IsMatch(w));
            if (and > 0)
            {
                var (first, second) = (item.FindAll((h) => h.I < and), item.FindAll((h) => h.I > and));
                // "HiLux and trailer" is the HiLux; "Falcon and Territory parts" are parts
                if (first.Exists((h) => h.Say.What == What.Noun) || !second.Exists(IsPart)) (item, end) = (first, and);
                else (item, start) = (second, and + 1);
            }
            // the part: the last one it names, a weak one only when the title starts or ends with it; a boat's motor comes
            // with it
            var boat = !forIt && !suits && (vehicle?.Cats.FirstOrDefault() == "boats" || item.Exists((h) => h.Say.What == What.Noun && h.Say.Cat == "boats"));
            var sold = item.FindAll((h) => IsPart(h) && !(boat && (t.Motors.Contains(h.Say.Words) || h.Say.Words == "motor")));
            part = sold.FindLast((h) => !t.Weak.Contains(h.Say.Words) && !t.Faint.Contains(h.Say.Words))
                ?? sold.FindLast((h) => t.Weak.Contains(h.Say.Words) && (forIt || suits || !Loud(h.I + h.Len, end) || !Loud(start, h.I)));
            // a car's centre console is a part, a boat with one is a boat
            if (part is null && item.Find((h) => t.Consoles.Contains(h.Say.Words)) is { } console && vehicle?.Cats.FirstOrDefault() == "cars")
            {
                part = console with { Say = new(What.Noun, console.Say.Words, "car-parts", "interior") };
                item = item.FindAll((h) => h != console);
            }
        }

        // what else it names: "4wd" says nothing once there's a model, and "farm" or "marine" only describes something
        var others = item.FindAll((h) => h.Say.What == What.Noun && !IsPart(h) && !t.Describes.Contains(h.Say.Words) && !(t.Faint.Contains(h.Say.Words) && (vehicle is not null || part is not null)));
        var nouns = others.Exists((h) => !t.Loose.Contains(h.Say.Words)) ? others.FindAll((h) => !t.Loose.Contains(h.Say.Words)) : others;
        // (nobody's bicycle helmet or work boots either)
        if (item.Exists((h) => h.Say.What == What.Elsewhere) && nouns.Count == 0 && (part is null || part.Say.Cat == "motorbike-gear")) return [];
        var thing = ThingOf(nouns, vehicle);
        var things = thing == "none" ? [] : VehicleIdeas(thing, nouns, vehicle, item, year, whole, now);
        var isCar = things.Count > 0 ? CarCategories.Contains(things[0].Category) : thing != "none" && part is null;

        // written off, wrecked or being taken apart (cars only: a wrecked boat is a boat)
        List<TitleIdea> Wrecked(List<TitleIdea> list)
        {
            var cars = list.FindAll((x) => x.Category != "wrecked-cars");
            // (a motorbike being wrecked is a motorbike part of its own kind)
            var first = cars.Count > 0 ? cars[0].Category : "";
            if (!isCar) return !Wreck("parts") ? cars : first == "motorbikes" ? [new("motorbike-parts", "wrecking"), .. cars]
                : [.. cars, new(first is "boats" or "boat-parts" ? "boat-parts" : "car-parts", "other")];
            if (Wreck("parts")) return [new("wrecked-cars", "parts"), new("car-parts", "other"), .. cars];
            if (Wreck("statutory")) return [new("wrecked-cars", "statutory")];
            if (Wreck("repairable")) return [new("wrecked-cars", "repairable"), .. cars];
            return Wreck("damaged") ? [.. cars, new("wrecked-cars", "repairable")] : list;
        }
        if (part is null)
        {
            // something that suits a vehicle, whatever it is, is a part
            // ("suits HiLux" on its own says what it suits, not what it is)
            var itself = !(suits && !forIt) && item.Exists((h) => h.Say.What is What.Vehicle or What.Make or What.Wreck);
            if ((suits || (forIt && vehicle is not null)) && nouns.Count == 0 && !itself) return PartIdeas(new(What.Noun, "", "car-parts", "other"), vehicle, everything);
            return things.Count > 0 || everything.Exists((h) => h.Say.What == What.Wreck) ? Wrecked(things) : Hinted(everything, whole);
        }
        // (nothing here takes a plane's parts but the planes)
        if (things.Count > 0 && things[0].Category == "aircraft") return things;
        var parts = PartIdeas(part.Say, vehicle, everything);
        // "Isuzu NPR tray" is as likely the truck
        if (things.Count > 0 && things[0].Category == "trucks" && t.TruckKinds.TryGetValue(part.Say.Words, out var body)) return [new("trucks", body), .. parts];
        if (suits || things.Count == 0) return Wreck("parts") && things.Count > 0 ? [.. parts, new("wrecked-cars", "parts")] : parts;
        // how much of the title is about a whole vehicle: what's been added to it, its year before the part, its
        // kilometres, plates, gearbox and body (a gearbox or fuel right before the part is the part's: "diesel injectors")
        int Touching(What what) => everything.Exists((h) => h.Say.What == what && !(item.Contains(h) && h.I + h.Len == part.I)) ? 1 : 0;
        var extras = everything.Count((h) => t.Extras.Contains(h.Say.Words));
        var evidence = (extras > 1 && vehicle is not null ? extras - 1 + (year.Length > 0 ? 1 : 0) : 0)
            + (head!.Tokens.Take(part.I).Any((w) => Tx("year").IsMatch(w)) ? 1 : 0)
            + (Tx("km").IsMatch(whole) ? 2 : 0) + (everything.Exists((h) => h.Say.What == What.Whole) ? 2 : 0)
            + Touching(What.Gear) + Touching(What.Fuel)
            + (nouns.Count > 0 && (vehicle is not null || nouns.Exists((h) => h.I > part.I)) ? 1 : 0);
        if (forIt || evidence == 0) return Wreck("parts") ? [.. parts, .. Wrecked(things)] : parts;
        return evidence >= 3 ? Wrecked(things) : evidence == 2 ? [.. Wrecked(things), .. parts] : [.. parts, .. Wrecked(things)];
    }

    /// <summary>
    /// partIdeas(): where a part goes, with what it's for: the make the title names, or the thing ("boat seat", "motorbike
    /// ramp"); a make that sells both ("Honda exhaust") offers each the part's words are in; and a title that doesn't say
    /// keeps the part where those words are first ("exhaust" is a car's, "fairing" a motorbike's).
    /// </summary>
    private static List<TitleIdea> PartIdeas(Say say, Named? vehicle, List<Hit> everything)
    {
        var t = Titles.T;
        // gear, stereos and what only a boat has ("Honda outboard") are what they are
        if (!Fitted.Contains(say.Cat) || say.Cat == "boat-parts") return [new(say.Cat, say.Kind)];
        static string Goes(string c) => c is "motorbikes" or "motorbike-parts" ? "motorbike-parts" : c is "boats" or "boat-parts" ? "boat-parts" : "car-parts";
        var nouns = everything.FindAll((h) => h.Say.What == What.Noun && !IsPart(h));
        static bool Tows(Hit h) => h.Say.Cat == "trailers" && h.Say.Kind == "boat";
        // (an outboard's tank or cover is a boat part too)
        var motor = everything.Exists((h) => h.Say.What == What.Noun && h.Say.Words != say.Words && t.Motors.Contains(h.Say.Words));
        var said = nouns.Select((h) => Tows(h) ? "boat-parts" : Goes(h.Say.Cat));
        string[] named = [.. (motor ? said.Prepend("boat-parts") : said).Distinct()];
        string[] makes = [.. (vehicle?.Cats ?? []).Select(Goes).Distinct()];
        string[] both = [.. makes.Where((c) => named.Contains(c))];
        string[] fits = both.Length > 0 ? both : makes.Length > 0 ? makes : named.Length > 0 ? [named[0]] : [say.Cat];
        string[] has = [.. fits.Where((c) => t.PartWords[c].ContainsKey(say.Words))];
        string[] where = has.Length > 0 ? has : fits.Contains(say.Cat) ? [say.Cat] : [fits[0]];
        string Kind(string c)
        {
            if (c == "boat-parts" && nouns.Exists((h) => h.Say.Kind == "jet-ski")) return "jet-ski";
            if (c == "boat-parts" && nouns.Exists(Tows)) return "trailer";
            if (t.PartWords[c].TryGetValue(say.Words, out var kind)) return kind;
            if (c == say.Cat) return say.Kind;
            return t.PartKinds.TryGetValue(c, out var from) && from.TryGetValue(say.Cat, out var kinds) && kinds.TryGetValue(say.Kind, out var there) ? there : "other";
        }
        return [.. where.Select((c) => new TitleIdea(c, Kind(c)))];
    }

    /// <summary>thingOf(): the category of the thing a title names ("none": nothing listed here; null: it names none).</summary>
    private static string? ThingOf(List<Hit> nouns, Named? vehicle)
    {
        if (nouns.Count == 0) return vehicle is not null && vehicle.Cats.All((c) => c == "machinery") ? "none" : null;
        // a motorhome or campervan is one whatever it's built on
        var end = nouns[^1];
        var last = end.Say.Cat;
        if (nouns.FindLast((h) => h.Say.Cat == "caravans") is { } home && (last != "trailers" || home.I + home.Len == end.I)) return "caravans";
        if (last == "machinery") return "none";
        // a boat on its trailer is the boat ("tinny 15hp outboard trailer"); "boat trailer" is a trailer
        if (last == "trailers" && end.Say.Words is "trailer" or "trailers"
            && (nouns.Exists((h) => h.I < end.I && h.Say.Cat == "boats") || (vehicle?.Cats.FirstOrDefault() == "boats" && end.I > 2))) return "boats";
        // a truck's cab is a ute's anywhere else ("Hino 300 dual cab")
        var make = vehicle?.Cats.FirstOrDefault();
        var car = make is null || CarCategories.Contains(make);
        if (last == "cars" && end.Say.Kind != "van" && !car && make != "machinery" && vehicle!.Cats.Length == 1) return make;
        // a classic, vintage or replica anything but a car is that thing
        if (last == "specialist-cars" && !car) return make;
        var other = nouns.FindLast((h) => h.Say.Cat is not ("specialist-cars" or "machinery"));
        return last == "specialist-cars" && other is not null && !CarCategories.Contains(other.Say.Cat) ? other.Say.Cat : last;
    }

    /// <summary>vehicleIdeas(): the ideas for a whole vehicle, its category and kind from its words, else its make and model.</summary>
    private static List<TitleIdea> VehicleIdeas(string? thing, List<Hit> nouns, Named? vehicle, List<Hit> item, string year, string whole, int now)
    {
        var t = Titles.T;
        // (an Iveco Daily van is a van first, and may be listed with the trucks)
        string[] cats = thing is null ? vehicle?.Cats ?? [] : thing == "cars" && vehicle?.Cats.FirstOrDefault() == "trucks" ? ["cars", "trucks"] : [thing];
        var ideas = new List<TitleIdea>();
        foreach (var cat in cats)
        {
            var own = nouns.FindAll((h) => h.Say.Cat == cat);
            var usual = vehicle is not null && vehicle.Cats.Contains(cat) ? vehicle.Kind : "";
            if (cat is "cars" or "specialist-cars")
            {
                var body = CarKind(nouns.FindLast((h) => h.Say.Cat == "cars" && h.Say.Kind.Length > 0)?.Say.Kind ?? "", cat == "cars" ? usual : "");
                var special = nouns.FindLast((h) => h.Say.Cat == "specialist-cars")?.Say.Kind ?? (cat == "specialist-cars" ? usual.Length > 0 ? usual : "classic" : "");
                var made = year.Length > 0 ? int.Parse(year, CultureInfo.InvariantCulture) : now;
                var old = made <= t.Vintage ? "vintage" : "classic";
                var car = new TitleIdea("cars", body);
                if (special.Length > 0) ideas.AddRange([new("specialist-cars", special == "classic" ? old : special), car]);
                else if (now - made >= t.Classic) ideas.AddRange([new("specialist-cars", old), car]);
                else if (now - made >= t.MaybeClassic) ideas.AddRange([car, new("specialist-cars", old)]);
                else ideas.Add(car);
                continue;
            }
            var kind = own.FindLast((h) => h.Say.Kind.Length > 0)?.Say.Kind ?? usual;
            if (kind.Length == 0 && cat == "trucks" && item.FindLast((h) => t.TruckKinds.ContainsKey(h.Say.Words)) is { } truck) kind = t.TruckKinds[truck.Say.Words];
            if (kind.Length == 0 && cat == "trailers" && Tx("size").IsMatch(whole)) kind = "box";
            if (kind.Length == 0 && cat == "buses") kind = Seated(whole);
            if (kind.Length == 0 && cat == "caravans" && own.Exists((h) => h.Say.Words is "caravan" or "caravans")) kind = "caravan";
            ideas.Add(new(cat, kind));
        }
        return ideas;
    }

    /// <summary>seated(): a bus by how many it seats ("22 seater"), or "" when the title doesn't say.</summary>
    private static string Seated(string whole) =>
        Tx("seats").Match(whole) is { Success: true } m && int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) is var seats && seats >= 10 ? seats < 30 ? "minibus" : "bus" : "";

    /// <summary>hinted(): a title that names nothing it knows, but says it another way: an engine size, berths, seats.</summary>
    private static List<TitleIdea> Hinted(List<Hit> hits, string whole)
    {
        if (hits.Exists((h) => h.Say.What == What.Elsewhere)) return [];
        if (Tx("bike").IsMatch(whole) || Tx("cc").IsMatch(whole)) return [new("motorbikes", "")];
        if (Tx("berths").IsMatch(whole)) return [new("caravans", "")];
        if (Seated(whole) is { Length: > 0 } bus) return [new("buses", bus)];
        // a turbo or a replica with nothing else beside it
        return hits.FindLast((h) => h.Say.What == What.Noun && Titles.T.Faint.Contains(h.Say.Words)) is { } faint ? [new(faint.Say.Cat, faint.Say.Kind)] : [];
    }
}
