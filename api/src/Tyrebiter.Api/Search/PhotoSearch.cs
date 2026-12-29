using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Search;

/// <summary>
/// Search by photo's rules (src/lib/photoSearch.ts, register section 82): what Claude is told and the tool it answers
/// with, and what its answer becomes (photoSearch()): a search in the site's own filters, read through the plain-English
/// reader (Reader.Parse) so its words mean what they'd mean typed, with the wider searches to try when it finds nothing.
/// Everything comes from Search/shared.json ("photo"), and exported cases hold Find() to the website's photoSearch().
/// </summary>
public static partial class PhotoSearch
{
    /// <summary>How big a photo is and how often (PHOTO_LIMITS).</summary>
    public sealed record Rules(int Side, int Bytes, int Upload, int Hour, int Day, int Site, int Seconds, int Words, int Chars);

    private sealed record Lists(string System, JsonObject Tool, string ToolName, string Ask, Rules Limits, HashSet<string> Market,
        Dictionary<string, string[]> Kinds, HashSet<string> Parts, Dictionary<string, string> Words, Dictionary<string, string> Said);

    private static readonly Lists L = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var p = JsonNode.Parse(stream)!["photo"] as JsonObject ?? throw new InvalidOperationException("shared.json has no photo: run api/tools/export-shared.mjs");
        static string[] Strings(JsonNode? a) => [.. a!.AsArray().Select((x) => (string)x!)];
        static Dictionary<string, string> Texts(JsonNode? o) => o!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal);
        var l = p["limits"]!;
        return new((string)p["system"]!, p["tool"]!.AsObject(), (string)p["toolName"]!, (string)p["ask"]!,
            new((int)l["side"]!, (int)l["bytes"]!, (int)l["upload"]!, (int)l["hour"]!, (int)l["day"]!, (int)l["site"]!, (int)l["seconds"]!, (int)l["words"]!, (int)l["chars"]!),
            [.. Strings(p["categories"])], p["kinds"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Strings(kv.Value), StringComparer.Ordinal),
            [.. Strings(p["parts"])], Texts(p["words"]), Texts(p["said"]));
    }

    public static Rules Limits => L.Limits;

    /// <summary>The system prompt: the rules, then the categories and their kinds (photoSystem()).</summary>
    public static string System => L.System;

    /// <summary>The tool Claude answers with (photoTool()), a copy each time.</summary>
    public static JsonObject Tool => (JsonObject)L.Tool.DeepClone();

    public static string ToolName => L.ToolName;

    /// <summary>What's asked after the photo (PHOTO_ASK).</summary>
    public static string Ask => L.Ask;

    /// <summary>What the API says when a photo search doesn't work (PHOTO_SAID).</summary>
    public static string Said(string key) => L.Said.TryGetValue(key, out var s) ? s : key;

    /// <summary>photoWidenedLine(): the line when the search had to be wider to find anything.</summary>
    public static string WidenedLine(IEnumerable<string> parts) => L.Words["widened"].Replace("{now}", string.Join(", ", parts), StringComparison.Ordinal);

    [GeneratedRegex(@"[^\p{L}\p{N}&'./+-]+", RegexOptions.CultureInvariant)]
    private static partial Regex NotWord();

    /// <summary>photoWords(): Claude's words for the search, tidied: letters, numbers and a few marks, at most six words.</summary>
    public static string Words(JsonNode? s)
    {
        if (s is not JsonValue v || !v.TryGetValue<string>(out var text)) return "";
        var words = NotWord().Replace(text, " ").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(L.Limits.Words);
        var joined = string.Join(' ', words);
        return (joined.Length > L.Limits.Chars ? joined[..L.Limits.Chars] : joined).Trim();
    }

    /// <summary>What a photo can set: the category, its kind, the make and model, and words.</summary>
    private static readonly string[] Keys = ["cat", "type", "make", "model", "q"];

    /// <summary>The search a photo became, and the wider ones to try in turn when it finds nothing.</summary>
    public sealed record Found(SortedDictionary<string, string> F, List<SortedDictionary<string, string>> Wider);

    private static SortedDictionary<string, string> Without(SortedDictionary<string, string> f, string key)
    {
        var o = new SortedDictionary<string, string>(f, StringComparer.Ordinal);
        o.Remove(key);
        return o;
    }

    private static bool Same(IReadOnlyDictionary<string, string> a, IReadOnlyDictionary<string, string> b) =>
        Keys.All((k) => (a.GetValueOrDefault(k) ?? "") == (b.GetValueOrDefault(k) ?? ""));

    private static string? Text(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    /// <summary>
    /// photoSearch(): what Claude's answer becomes (null: the photo isn't of something sold here, or says nothing to
    /// search for). A vehicle whose model is known is searched by its make and model alone; a part keeps its kind and
    /// words. The wider searches leave one more part out each time, never the category: a vehicle's words, then its model
    /// (the kind back in), make and kind; a part's model, make and kind, then its words.
    /// </summary>
    public static Found? Find(JsonNode? answer)
    {
        var a = answer as JsonObject;
        if (a?["found"] is not JsonValue found || !found.TryGetValue<bool>(out var yes) || !yes) return null;
        var said = Text(a["category"]) is { } c && L.Market.Contains(c) ? c : null;
        var text = Words(a["search"]);
        var read = text.Length > 0 ? Reader.Parse(text).F : new SortedDictionary<string, string>(StringComparer.Ordinal);
        var cat = said ?? (read.TryGetValue("cat", out var rc) && L.Market.Contains(rc) ? rc : null);
        var kinds = cat is not null && L.Kinds.TryGetValue(cat, out var k) ? k : [];
        var kind = read.TryGetValue("type", out var rt) && kinds.Contains(rt) ? rt : Text(a["kind"]) is { } ak && kinds.Contains(ak) ? ak : null;
        var part = cat is not null && L.Parts.Contains(cat);
        var raw = new List<KeyValuePair<string, string?>>();
        if (cat is not null) raw.Add(new("cat", cat));
        if (kind is not null) raw.Add(new("type", kind));
        if (read.TryGetValue("make", out var make)) raw.Add(new("make", make));
        if (read.TryGetValue("model", out var model)) raw.Add(new("model", model));
        // (read once already, so they're searched for as they are: in quotes)
        if (read.TryGetValue("q", out var q) && (part || !read.ContainsKey("model"))) raw.Add(new("q", Reader.AsTyped(q)));
        var clean = SearchFilters.Clean(raw);
        var full = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var key in Keys)
            if (clean.TryGetValue(key, out var v) && v.Length > 0) full[key] = v;
        if (full.Count == 0) return null;
        var f = !part && full.ContainsKey("model") ? Without(full, "type") : full;
        string[] order = part ? ["model", "make", "type", "q"] : ["q", "model", "make", "type"];
        var wider = new List<SortedDictionary<string, string>>();
        var now = full;
        foreach (var key in order)
        {
            if (!now.ContainsKey(key)) continue;
            now = Without(now, key);
            if (now.Count == 0) break;
            if (!Same(now, f) && !wider.Any((w) => Same(w, now))) wider.Add(now);
        }
        return new(f, wider);
    }
}
