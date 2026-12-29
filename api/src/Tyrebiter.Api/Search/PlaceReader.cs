using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Search;

/// <summary>
/// The places in what someone types: "utes in Toowoomba" is Toowoomba's council area, "boats near Dalby" within 50 km of
/// Dalby, "tippers within 100 km of 4350" within 100 km of that postcode, and "hilux Sydney" within 50 km of Sydney,
/// since nobody means only the council area of that name. The API's alone: the list of towns (PlaceBook) never goes to a browser.
/// A name is only read as a place when it can't well be anything else, because a word read wrongly hides listings and one
/// left alone is still searched for (a listing's suburb is in its search text): most need "in", "near" or their state
/// beside them; a name two places share needs its state; and one that's also an everyday word needs "near" or its state.
/// </summary>
public static partial class Reader
{
    /// <summary>The capitals, by the postcode at their middle.</summary>
    private static readonly Dictionary<string, Place> Capitals = new Place[]
    {
        new("Sydney", "NSW", "2000", 0, 0, 0), new("Melbourne", "VIC", "3000", 0, 0, 0), new("Brisbane", "QLD", "4000", 0, 0, 0), new("Perth", "WA", "6000", 0, 0, 0),
        new("Adelaide", "SA", "5000", 0, 0, 0), new("Hobart", "TAS", "7000", 0, 0, 0), new("Darwin", "NT", "0800", 0, 0, 0), new("Canberra", "ACT", "2600", 0, 0, 0),
    }.ToDictionary((p) => p.Name.ToLowerInvariant(), StringComparer.Ordinal);

    /// <summary>Council areas read wherever they're typed ("hilux toowoomba"): nobody types these names for anything else.</summary>
    internal static readonly HashSet<string> SureDistricts = Names("""
        adelaide hills, albany, albury, alice springs, ararat, armidale, aurukun, ballarat, ballina, barcaldine, barossa, bass coast, bega valley, bellingen, benalla,
        blacktown, blayney, blue mountains, boroondara, brewarrina, brimbank, broken hill, broome, bunbury, bundaberg, burdekin, burnie, busselton, cairns, canada bay,
        canterbury bankstown, cardinia, carnarvon, cassowary coast, ceduna, cessnock, charters towers, clarence valley, cloncurry, cobar, coffs harbour, coober pedy,
        coolgardie, coonamble, coorong, copper coast, cowra, darebin, derwent valley, devonport, doomadgee, dubbo, dungog, east arnhem, east gippsland, east pilbara,
        eurobodalla, exmouth, flinders ranges, frankston, fraser coast, fremantle, gawler, georges river, gilgandra, gladstone, gold coast, goondiwindi, gosnells,
        greater bendigo, greater dandenong, greater geelong, greater geraldton, greater shepparton, gunnedah, gympie, hawkesbury, holdfast bay, hornsby, horsham,
        hunters hill, huon valley, inverell, ipswich, joondalup, junee, kalamunda, kalgoorlie boulder, kangaroo island, karratha, katanning, kempsey, kiama, king island,
        kowanyama, ku ring gai, kwinana, kyogle, lake macquarie, lane cove, launceston, leeton, lismore, lithgow, liverpool, lockyer valley, longreach, macedon ranges,
        mackay, maitland, mandurah, manjimup, maranoa, mareeba, maribyrnong, maroondah, meekatharra, melton, merredin, mildura, moreton bay, mornington peninsula,
        mosman, mount gambier, mount isa, mundaring, murray bridge, muswellbrook, nambucca valley, narrabri, narrandera, narrogin, narromine, nedlands, newcastle,
        noosa, north burnett, north sydney, northam, northern beaches, oberon, onkaparinga, parramatta, penrith, port augusta, port hedland, port lincoln,
        port macquarie hastings, port pirie, port stephens, randwick, rockhampton, rockingham, roxby downs, ryde, scenic rim, shellharbour, shoalhaven,
        south burnett, south gippsland, south perth, southern downs, stonnington, strathfield, streaky bay, subiaco, sunshine coast, surf coast, swan hill, tamworth,
        tea tree gully, temora, tenterfield, tiwi islands, toowoomba, townsville, tumby bay, unley, upper hunter, uralla, victor harbor, wagga wagga, walcha, walgett,
        wangaratta, wanneroo, warrnambool, weipa, west arnhem, western downs, whitsunday, whittlesea, whyalla, willoughby, wingecarribee, wodonga, wollondilly,
        wollongong, woollahra, yarra ranges, yarrabah, yass valley, yorke peninsula
        """);

    /// <summary>
    /// Council areas read only with their state beside them ("richmond qld"): another council has the name, or the place most
    /// people mean by it is somewhere else (Glenelg is a shire in Victoria, and the beach in Adelaide).
    /// </summary>
    internal static readonly HashSet<string> StateDistricts = Names("""
        armadale, ashburton, bayside, bayswater, belmont, beverley, brighton, burnside, burwood, cambridge, campbelltown, casey, central highlands, claremont, clarence,
        cook, cranbrook, croydon, douglas, dundas, fairfield, flinders, glenelg, grant, hinchinbrook, hindmarsh, hume, inner west, kent, kingston, latrobe, laverton,
        livingstone, mansfield, menzies, mitcham, mitchell, monash, mornington, mount barker, murchison, murray, prospect, richmond, salisbury, somerset, stirling,
        vincent, wakefield, walkerville, waverley, wellington, west coast, williams, winton, wyndham
        """);

    /// <summary>
    /// Places read only after "near" (a council area with its state too): the name is an everyday word, a colour, or a make or
    /// model. "Utes for sale vic" isn't asking about Sale, "hilux grey wa" about Grey, nor "in orange" about Orange.
    /// </summary>
    internal static readonly HashSet<string> EverydayPlaces = Names("""
        albert, alpine, amber, archer, balaclava, banana, banks, barker, beacon, bell, bland, bogie, bright, broke, buffalo, cargo, catamaran, cherokee, city, collector, cue,
        deauville, delegate, delta, dollar, don, driver, emerald, enfield, falcon, federal, federation, field, fisher, forest, forester, freshwater, gray, grey, haven, holder,
        hunter, indigo, jabiru, kingswood, light, lock, lucas, march, maroon, massey, miles, miller, orange, page, para, penguin, pinnacle, plenty, price, rand, retro,
        robe, ruby, rugby, sale, sandstone, sapphire, sedan, short, snug, speed, springs, success, swan, tapping, tarago, taylor, tivoli, toll, turner, veteran, wall,
        wandering
        """);

    /// <summary>What people call a council area, when it isn't its name: the area it is.</summary>
    internal static readonly Dictionary<string, (string State, string District)> Known = new(StringComparer.Ordinal)
    {
        ["geelong"] = ("VIC", "Greater Geelong"), ["bendigo"] = ("VIC", "Greater Bendigo"), ["shepparton"] = ("VIC", "Greater Shepparton"), ["dandenong"] = ("VIC", "Greater Dandenong"),
        ["latrobe valley"] = ("VIC", "Latrobe"), ["geraldton"] = ("WA", "Greater Geraldton"), ["kalgoorlie"] = ("WA", "Kalgoorlie-Boulder"), ["margaret river"] = ("WA", "Augusta Margaret River"),
        ["wagga"] = ("NSW", "Wagga Wagga"), ["coffs"] = ("NSW", "Coffs Harbour"), ["port macquarie"] = ("NSW", "Port Macquarie-Hastings"), ["sutherland shire"] = ("NSW", "Sutherland"),
        ["lake mac"] = ("NSW", "Lake Macquarie"), ["whitsundays"] = ("QLD", "Whitsunday"), ["redlands"] = ("QLD", "Redland"), ["barossa valley"] = ("SA", "Barossa"),
        // (Tasmania has one too, with its state said)
        ["central coast"] = ("NSW", "Central Coast"),
    };

    // said beside a place without changing it: "western sydney", "greater geelong area", "toowoomba region"
    private static readonly HashSet<string> Before = Names("greater, outer, inner, north, south, east, west, northern, southern, eastern, western, central, metro, metropolitan, regional");
    private static readonly HashSet<string> After = Names("region, area, district, shire, city, council, cbd, metro, metropolitan, suburbs, surrounds");
    // what a number beside them would be of: "near 5000 km" is no postcode
    private static readonly HashSet<string> Units = Names("km, kms, k, kilometres, kilometers, klms, hrs, hr, hours, cc, kg, kgs, dollars");
    private static readonly HashSet<string> Kilometres = Names("km, kms, kilometres, kilometers, klms");
    // a place's name is at most this many words (Norwood, Payneham & St Peters)
    private const int MostWords = 5;
    // a state's council areas that aren't one ("Unincorporated ACT")
    private const string NoCouncil = "unincorporated";

    private static HashSet<string> Names(string list) => [.. list.Split([',', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];

    // the council areas by name (DISTRICTS in src/lib/districts.ts through shared.json), and the states' own names without
    // the cities that stand for them in stateWords
    private static readonly Lazy<Dictionary<string, (string State, string Name)[]>> Districts = new(LoadDistricts);
    private static readonly Lazy<(string[] Words, string State)[]> StateNamed = new(LoadStates);

    private static JsonObject ReaderLists()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["reader"] as JsonObject ?? throw new InvalidOperationException("shared.json has no reader: run api/tools/export-shared.mjs");
    }

    private static Dictionary<string, (string State, string Name)[]> LoadDistricts() =>
        ReaderLists()["districts"]!.AsObject().SelectMany((s) => s.Value!.AsArray().Select((d) => (State: s.Key, Name: (string)d!)))
            .Select((d) => (Key: PlaceKey(d.Name), Area: d)).Where((d) => !d.Key.StartsWith(NoCouncil, StringComparison.Ordinal))
            .GroupBy((d) => d.Key, StringComparer.Ordinal).ToDictionary((g) => g.Key, (g) => g.Select((d) => d.Area).ToArray(), StringComparer.Ordinal);

    private static (string[] Words, string State)[] LoadStates() =>
        [.. ReaderLists()["stateWords"]!.AsObject().Where((kv) => !Capitals.ContainsKey(kv.Key) && !Districts.Value.ContainsKey(kv.Key))
            .Select((kv) => (kv.Key.Split(' '), (string)kv.Value!)).OrderByDescending((x) => x.Item1.Length)];

    // every make, model, kind and option the reader knows by one of these names ("Falcon", "Forbes", "sedan"): "falcon wa" is
    // the car in Western Australia, never the town
    private static readonly Lazy<HashSet<string>> OtherWords = new(LoadOtherWords);

    private static HashSet<string> LoadOtherWords() =>
        [.. L.Phrases.Where((p) => !p.Act.Sets.Any((kv) => kv.Key == "state")).Select((p) => string.Join(' ', p.Words))];

    /// <summary>A place's name as it's looked up: the reader's own tidying, with Mt, St, Nth and Sth in full.</summary>
    public static string PlaceKey(string name) => KeyOf(Norm(name, L.Rx).Split(' ', StringSplitOptions.RemoveEmptyEntries));

    // the same for words tidied already
    private static string KeyOf(ReadOnlySpan<string> tidy)
    {
        var words = new List<string>(tidy.Length);
        foreach (var w in tidy)
            if (w.Trim('.') is { Length: > 0 } plain) words.Add(plain);
        if (words.Count > 1) words[0] = words[0] switch { "mt" => "mount", "st" => "saint", "nth" => "north", "sth" => "south", _ => words[0] };
        return string.Join(' ', words);
    }

    private enum Said { Bare, In, Near }

    // the words that lead to a place, from the first of them; a distance when one's said
    private readonly record struct Lead(Said How, int From, int? Km = null);

    private static string Word(string[] t, int i) => i >= 0 && i < t.Length ? t[i] : "";

    private static int? Whole(string s) => s.Length is > 0 and <= 4 && s.All(char.IsAsciiDigit) ? int.Parse(s, CultureInfo.InvariantCulture) : null;

    // "near", "close to", "within 100 km of", "50km from", "in", "at", "from", "on the": what's just before word i
    private static Lead LeadTo(string[] t, int i)
    {
        var j = Word(t, i - 1) == "the" ? i - 1 : i;
        var w = Word(t, j - 1);
        if (w is "of" or "from" or "around" or "to")
        {
            var k = Word(t, j - 2) == "radius" ? j - 3 : j - 2;
            int? km = null;
            var from = k;
            if (Kilometres.Contains(Word(t, k)) && Whole(Word(t, k - 1)) is { } apart) (km, from) = (apart, k - 1);
            else if (Kilometres.FirstOrDefault((u) => Word(t, k).EndsWith(u, StringComparison.Ordinal) && Whole(Word(t, k)[..^u.Length]) is not null) is { } unit) km = Whole(Word(t, k)[..^unit.Length]);
            if (km is not null)
            {
                if (Word(t, from - 1) is "within" or "inside" or "under") from--;
                else if (Word(t, from - 1) == "to" && Word(t, from - 2) == "up") from -= 2;
                return new(Said.Near, from, km);
            }
        }
        if (w is "near" or "nearby" or "around") return new(Said.Near, j - 1);
        if (w == "to" && Word(t, j - 2) is "close" or "closest" or "nearest" or "next") return new(Said.Near, j - 2);
        if (w == "from" && Word(t, j - 2) == "far" && Word(t, j - 3) == "not") return new(Said.Near, j - 3);
        if (w is "in" or "at" or "from" || (w == "on" && j < i)) return new(Said.In, j - 1);
        return new(Said.Bare, i);
    }

    // a state named from word i, and how many words it took
    private static (string State, int Words)? StateFrom(string[] t, int i)
    {
        foreach (var (words, state) in StateNamed.Value)
            if (i >= 0 && i + words.Length <= t.Length && words.Select((w, k) => t[i + k] == w).All((same) => same)) return (state, words.Length);
        return null;
    }

    private static (string State, int Words)? StateBefore(string[] t, int i)
    {
        foreach (var (words, state) in StateNamed.Value)
            if (i - words.Length >= 0 && words.Select((w, k) => t[i - words.Length + k] == w).All((same) => same)) return (state, words.Length);
        return null;
    }

    private static bool LooksLikePostcode(string[] t, int i) => Word(t, i).Length == 4 && Whole(Word(t, i)) is not null && !Units.Contains(Word(t, i + 1));

    private static string DistanceFor(int km)
    {
        foreach (var k in SearchFilters.NearWithin)
            if (km <= int.Parse(k, CultureInfo.InvariantCulture)) return k;
        return SearchFilters.NearWithin[^1];
    }

    // what a place sets: near a town or postcode (within 50 km unless a distance is said), or a council area
    private static Dictionary<string, string> Near(string label, int? km)
    {
        var f = new Dictionary<string, string>(StringComparer.Ordinal) { ["near"] = label };
        if (km is { } k) f["within"] = DistanceFor(k);
        return f;
    }

    private static Dictionary<string, string> InArea((string State, string Name) a) => new(StringComparer.Ordinal) { ["state"] = a.State, ["district"] = a.Name };

    // the council area a name means here, or null: with its state beside it, that one; without, only a name that's plain enough
    private static (string State, string Name)? Area(string key, string? state, Said how)
    {
        if (Known.TryGetValue(key, out var known) && (state is null || known.State == state)) return known;
        if (!Districts.Value.TryGetValue(key, out var areas)) return null;
        if (state is not null)
            return how == Said.Bare && OtherWords.Value.Contains(key) ? null : areas.Where((a) => a.State == state).Select((a) => ((string State, string Name)?)a).FirstOrDefault();
        if (areas.Length > 1 || StateDistricts.Contains(key)) return null;
        return SureDistricts.Contains(key) || how == Said.Near || (how == Said.In && !EverydayPlaces.Contains(key)) ? areas[0] : null;
    }

    // the town a name means here, or null: only when it's said as a place, and there's one it could be
    private static Place? Town(string key, string? state, Said how, PlaceBook book)
    {
        if (how == Said.Bare && (state is null || OtherWords.Value.Contains(key))) return null;
        if (how != Said.Near && EverydayPlaces.Contains(key)) return null;
        return state is null && StateDistricts.Contains(key) ? null : One(book.Called(key, state));
    }

    private sealed record Found(int From, int To, int Score, int Words, Dictionary<string, string> F);

    // the place named by words i to i+n, with what leads to it and what's beside it
    private static Found? PlaceAt(string[] t, int i, int n, PlaceBook book, string? elsewhere)
    {
        var key = KeyOf(t.AsSpan(i, n));
        if (key.Length < 2) return null;
        var isCapital = Capitals.TryGetValue(key, out var capital);
        var council = Known.ContainsKey(key) || Districts.Value.ContainsKey(key);
        if (!isCapital && !council && book.Called(key).Count == 0) return null;
        // "western sydney": what's said before a big place says nothing more
        var first = i;
        if (isCapital || council)
            while (Before.Contains(Word(t, first - 1))) first--;
        var lead = LeadTo(t, first);
        var end = i + n;
        if ((isCapital || council) && After.Contains(Word(t, end))) end++;
        var after = StateFrom(t, end);
        if (after is { } a) end += a.Words;
        var before = after is null ? StateBefore(t, lead.From) : null;
        var beside = after?.State ?? before?.State;
        Found Is(Dictionary<string, string> f, int to, int score = 0) =>
            new(lead.From - (before?.Words ?? 0), to, score > 0 ? score : lead.How != Said.Bare ? 3 : beside is not null ? 2 : 1, n, f);

        // with its postcode, exactly that one
        if (LooksLikePostcode(t, end) && book.With(key, t[end]) is { } exact && (beside is null || exact.State == beside)) return Is(Near(exact.Label, lead.Km), end + 1, 4);
        if (isCapital && (beside is null || beside == capital!.State)) return Is(Near(capital!.Label, lead.Km), end);
        // a state said somewhere else in the search tells two places apart ("qld utes near richmond"), but never makes a word a place
        string?[] states = beside is not null || lead.How == Said.Bare || elsewhere is null ? [beside] : [elsewhere, null];
        foreach (var state in states)
        {
            if (Area(key, state, lead.How) is { } area)
            {
                // near a council area is near its town, when it's named for one
                var town = lead.How == Said.Near ? One(book.Called(key, area.State)) ?? One(book.Called(PlaceKey(area.Name), area.State)) : null;
                return Is(town is null ? InArea(area) : Near(town.Label, lead.Km), end);
            }
            if (Town(key, state, lead.How, book) is { } one) return Is(Near(one.Label, lead.Km), end);
        }
        return null;
    }

    private static Place? One(IReadOnlyList<Place> towns) => towns.Count == 1 ? towns[0] : null;

    // a postcode on its own: "near 4350", "postcode 4350", "qld 4350"; after "in", never a year ("a ute in 2015")
    private static Found? PostcodeAt(string[] t, int i, PlaceBook book, int thisYear)
    {
        if (!LooksLikePostcode(t, i)) return null;
        var pc = t[i];
        if (Word(t, i - 1) is "postcode" or "pc")
        {
            var led = LeadTo(t, i - 1);
            return book.Has(pc) ? new(led.How == Said.Bare ? i - 1 : led.From, i + 1, 3, 1, Near(pc, led.Km)) : null;
        }
        if (StateBefore(t, i) is { } state && book.Has(pc, state.State))
        {
            var led = LeadTo(t, i - state.Words);
            return new(led.How == Said.Bare ? i - state.Words : led.From, i + 1, 3, 1, Near(pc, led.Km));
        }
        var lead = LeadTo(t, i);
        // ("around 5000" is a price, and "from 5000" too)
        var isYear = Whole(pc) is >= 1950 && Whole(pc) <= thisYear + 1;
        var said = lead.Km is not null || Word(t, i - 1) == "near" || (lead.How == Said.Near && Word(t, i - 1) == "to") || (Word(t, i - 1) == "in" && !isYear);
        return said && book.Has(pc) ? new(lead.From, i + 1, 3, 1, Near(pc, lead.Km)) : null;
    }

    /// <summary>
    /// The place in what's been typed (already tidied: Norm()), and the words left once it's taken out; null when there isn't
    /// one. When more than one is named, the one said as a place ("in", "near") counts, then the first.
    /// </summary>
    private static (string Left, Dictionary<string, string> F)? TakePlace(string text, PlaceBook book, int thisYear)
    {
        var t = text.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select((w) => w.TrimEnd('.')).Where((w) => w.Length > 0).ToArray();
        string? elsewhere = null;
        for (var i = 0; i < t.Length && elsewhere is null; i++) elsewhere = StateFrom(t, i)?.State;
        Found? best = null;
        void Better(Found? x)
        {
            if (x is not null && (best is null || x.Score > best.Score || (x.Score == best.Score && x.From == best.From && x.Words > best.Words))) best = x;
        }
        for (var i = 0; i < t.Length; i++)
        {
            Better(PostcodeAt(t, i, book, thisYear));
            for (var n = Math.Min(MostWords, t.Length - i); n > 0; n--)
            {
                var found = PlaceAt(t, i, n, book, elsewhere);
                if (found is null) continue;
                Better(found);
                break;
            }
        }
        return best is null ? null : ($" {string.Join(' ', [.. t[..best.From], .. t[best.To..]])} ", best.F);
    }

    // at most this many places under the search bar: more once they're being said ("near dal"), a couple when it's only a word
    private const int SaidPlaces = 4;
    private const int LoosePlaces = 2;

    /// <summary>
    /// The places the last words typed could be, as lines under the search bar, each keeping whatever else was typed; whether
    /// they come first, because the words before say it's a place. A person chooses here, so every name counts, "Orange" and
    /// all four Richmonds; never one the whole line has been read as already.
    /// </summary>
    private static (bool First, List<Suggestion> Lines) PlaceLines(string text, PlaceBook book, int? thisYear, IReadOnlyDictionary<string, string> read, int room)
    {
        var t = text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        for (var n = Math.Min(4, t.Length); n > 0; n--)
        {
            // "richmond vic": the state narrows it
            var beside = Enumerable.Range(1, Math.Min(3, n - 1)).Select((k) => (Words: k, State: StateFrom(t, t.Length - k))).FirstOrDefault((x) => x.State is { } st && st.Words == x.Words);
            var letters = KeyOf(t.AsSpan(t.Length - n, n - beside.Words));
            var state = beside.State?.State;
            var lead = LeadTo(t, t.Length - n);
            if (letters.Length < (lead.How == Said.Bare ? 4 : 2)) continue;
            bool Here(string key, string in_) => key.StartsWith(letters, StringComparison.Ordinal) && (state is null || in_ == state);
            var capitals = Capitals.Where((c) => Here(c.Key, c.Value.State)).Select((c) => (Key: c.Key, Kind: "near", Label: $"Near {c.Value.Label}", F: Near(c.Value.Label, lead.Km)));
            var areas = lead.How == Said.Near ? [] : Districts.Value.SelectMany((d) => d.Value.Select((a) => (d.Key, Area: a))).Where((d) => Here(d.Key, d.Area.State) && !Capitals.ContainsKey(d.Key))
                .OrderBy((d) => d.Key.Length).ThenBy((d) => d.Key, StringComparer.Ordinal).ThenBy((d) => d.Area.State, StringComparer.Ordinal)
                .Select((d) => (d.Key, Kind: "district", Label: $"{d.Area.Name}, {StateNames.Value[d.Area.State]}", F: InArea(d.Area)));
            // (a town a council area is named for before its suburbs, and before a bigger place's: Toowoomba, then Toowong)
            var towns = book.Starting(letters, state).Select((p) => (Key: PlaceKey(p.Name), Place: p)).Where((p) => !(Capitals.TryGetValue(p.Key, out var c) && c.State == p.Place.State))
                .OrderByDescending((p) => p.Key == letters).ThenByDescending((p) => !StateDistricts.Contains(p.Key) && Districts.Value.TryGetValue(p.Key, out var d) && d.Any((a) => a.State == p.Place.State)).Take(20)
                .Select((p) => (p.Key, Kind: "near", Label: $"Near {p.Place.Label}", F: Near(p.Place.Label, lead.Km)));
            // a name several places share means the biggest of them more often than the council area
            var found = (StateDistricts.Contains(letters) ? capitals.Concat(towns).Concat(areas) : capitals.Concat(areas).Concat(towns)).ToList();
            if (found.Count == 0) continue;
            // a name spelt in full is that name, not the longer ones it starts
            if (found.Exists((x) => x.Key == letters)) found.RemoveAll((x) => x.Key != letters);
            var start = Parse(string.Join(' ', t[..lead.From]), thisYear, book).F.Where((kv) => !IsLocation(kv.Key))
                .Select((kv) => KeyValuePair.Create(kv.Key, (string?)(kv.Key == "q" ? AsTyped(kv.Value) : kv.Value))).ToList();
            var lines = new List<Suggestion>();
            foreach (var x in found.Where((x) => !x.F.All((kv) => read.GetValueOrDefault(kv.Key) == kv.Value)).Take(Math.Min(room, lead.How == Said.Bare ? LoosePlaces : SaidPlaces)))
            {
                var f = SearchFilters.Clean(start.Concat(x.F.Select((kv) => KeyValuePair.Create(kv.Key, (string?)kv.Value))));
                lines.Add(new(x.Kind, x.Label, "Location", f, null, SearchFilters.Href(f)));
            }
            return (lead.How != Said.Bare && lines.Count > 0, lines);
        }
        return (false, []);
    }

    private static bool IsLocation(string key) => key is "state" or "district" or "near" or "within";

    private static readonly Lazy<Dictionary<string, string>> StateNames = new(() =>
        ReaderLists()["stateNames"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal));
}
