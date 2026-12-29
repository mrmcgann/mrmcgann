using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Search;

/// <summary>
/// Search filters from an address, kept to known keys with sane values: the C# side of cleanFilters() in
/// src/lib/search.ts, checked against the same lists (Search/shared.json, exported from src/lib). The database's
/// search_lots() and lot_facets() take the result as JSON.
/// </summary>
public static partial class SearchFilters
{
    private sealed record Shared(string[] FilterKeys, string[] Sorts, string[] HowSold, string[] Categories, string[] States, string[] Fuels, string[] Licences, string[] NearWithin, string NearDefault,
        Dictionary<string, string> NearMe);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Shared Lists = Load();

    private static Shared Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonSerializer.Deserialize<Shared>(stream, ReadOptions) ?? throw new InvalidOperationException("shared.json is empty");
    }

    public static IReadOnlyList<string> Keys => Lists.FilterKeys;
    /// <summary>The distances a search near a place can reach, and the one used when none is chosen (places.ts).</summary>
    public static IReadOnlyList<string> NearWithin => Lists.NearWithin;
    public static string NearDefault => Lists.NearDefault;
    /// <summary>Pick-up near me's words (NEAR_ME in places.ts, migration 125): the apps' answers from POST /api/places/nearest.</summary>
    public static string NearMe(string key) => Lists.NearMe.GetValueOrDefault(key) ?? "";

    /// <summary>searchHref(): the search page's address for these filters, in the order the website writes them.</summary>
    public static string Href(IReadOnlyDictionary<string, string> f)
    {
        var query = Wording.WebUrl.FormSerialize(Lists.FilterKeys.Where((k) => f.TryGetValue(k, out var v) && v.Length > 0).Select((k) => (k, f[k])));
        return query.Length > 0 ? $"/auctions?{query}" : "/auctions";
    }

    [GeneratedRegex(@"^\d{1,9}$")] private static partial Regex Digits();
    [GeneratedRegex(@"^\d{1,2}(\.\d)?$")] private static partial Regex Length();
    [GeneratedRegex(@"^[a-z0-9-]{1,30}$")] private static partial Regex Type();
    [GeneratedRegex(@"^(2WD|4WD|AWD)$", RegexOptions.IgnoreCase)] private static partial Regex Drive();
    [GeneratedRegex(@"^[A-E]$", RegexOptions.IgnoreCase)] private static partial Regex Grade();
    [GeneratedRegex(@"\s+")] private static partial Regex Spaces();
    [GeneratedRegex(@"^(?:([A-Za-z][A-Za-z0-9 '’.()-]{1,59}), (QLD|NSW|VIC|WA|SA|TAS|ACT|NT) )?([0-9]{4})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Near();
    [GeneratedRegex(@"^[A-Za-z][A-Za-z ',&-]{0,58}[A-Za-z]$", RegexOptions.CultureInvariant)] private static partial Regex District();

    /// <summary>
    /// cleanNear() in src/lib/places.ts (migration 123): a place to search near as the address writes it, a suburb, its
    /// state and postcode ("Toowoomba, QLD 4350") or a postcode alone ("4350"); anything else is nothing.
    /// </summary>
    public static string? CleanNear(string v)
    {
        var m = Near().Match(Spaces().Replace(v, " ").Trim());
        if (!m.Success) return null;
        return m.Groups[1].Success ? $"{m.Groups[1].Value.Trim(' ')}, {m.Groups[2].Value.ToUpperInvariant()} {m.Groups[3].Value}" : m.Groups[3].Value;
    }

    /// <summary>
    /// cleanDistrict() in src/lib/places.ts (migration 127): one of a state's districts (its council areas) as the address
    /// writes it, its spaces tidied; anything else is nothing (one there isn't matches nothing).
    /// </summary>
    public static string? CleanDistrict(string v)
    {
        var d = Spaces().Replace(v, " ").Trim();
        return District().IsMatch(d) ? d : null;
    }

    private static string? Check(string key, string v) => key switch
    {
        "cat" => v == "cheap" || Lists.Categories.Contains(v) ? v : null,
        "type" => Type().IsMatch(v) ? v : null,
        "state" => Lists.States.Contains(v.ToUpperInvariant()) ? v.ToUpperInvariant() : null,
        "district" => CleanDistrict(v),
        "near" => CleanNear(v),
        "within" => Lists.NearWithin.Contains(v) ? v : null,
        "fuel" => Lists.Fuels.Contains(v.ToLowerInvariant()) ? v.ToLowerInvariant() : null,
        "trans" => v.StartsWith("auto", StringComparison.OrdinalIgnoreCase) ? "auto" : v.StartsWith("manual", StringComparison.OrdinalIgnoreCase) ? "manual" : null,
        "drive" => Drive().IsMatch(v) ? v.ToUpperInvariant() : null,
        "lic" => Lists.Licences.Contains(v.ToUpperInvariant()) ? v.ToUpperInvariant() : null,
        "seller" => v is "private" or "business" ? v : null,
        "rego" => v is "registered" or "unregistered" ? v : null,
        "runs" => v == "drives" ? v : null,
        "wo" => v is "clear" or "writeoff" ? v : null,
        // SAFETY_RATINGS in src/lib/search.ts (migration 158): the fewest safety stars to show
        "safety" => v is "3" or "4" or "5" ? v : null,
        // CONDITION_FILTERS (migration 168): new, a demonstrator or used
        "cond" => v is "new" or "demo" or "used" ? v : null,
        "how" => Lists.HowSold.Contains(v) ? v : null,
        "ending" => v is "1h" or "today" or "3d" ? v : null,
        "grade" => Grade().IsMatch(v) ? v.ToUpperInvariant() : null,
        "sort" => Lists.Sorts.Contains(v) ? v : null,
        "view" => v is "offers" or "closed" ? v : null,
        "lams" or "nores" or "buynow" or "inspected" or "free" or "pickup" => v == "1" ? v : null,
        "make" or "model" => Cut(v.Trim(), 40),
        "q" => Cut(Spaces().Replace(v, " ").Trim(), 80),
        "ymin" or "ymax" or "min" or "max" or "km" or "hrs" or "ccmin" or "ccmax" or "berths" or "sale" => Digits().IsMatch(v) ? v : null,
        "lenmin" or "lenmax" => Length().IsMatch(v) ? v : null,
        _ => null,
    };

    private static string? Cut(string v, int max) => v.Length == 0 ? null : v.Length > max ? v[..max] : v;

    /// <summary>Only known filters with sane values ("featured", the default order, is left out).</summary>
    public static SortedDictionary<string, string> Clean(IEnumerable<KeyValuePair<string, string?>> input)
    {
        var given = input.Where((kv) => !string.IsNullOrEmpty(kv.Value)).GroupBy((kv) => kv.Key).ToDictionary((g) => g.Key, (g) => g.First().Value!);
        var output = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var key in Lists.FilterKeys)
            if (given.TryGetValue(key, out var raw) && Check(key, raw) is { } v) output[key] = v;
        // older links: ?body=Tipper still works
        if (!output.ContainsKey("q") && given.TryGetValue("body", out var body)) output["q"] = body.Length > 40 ? body[..40] : body;
        if (output.TryGetValue("sort", out var s) && s == "featured") output.Remove("sort");
        // a distance means nothing without a place to be near, nor a district without its state (migration 127)
        if (!output.ContainsKey("near")) output.Remove("within");
        if (!output.ContainsKey("state")) output.Remove("district");
        return output;
    }
}
