using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Search;

/// <summary>
/// What someone typed, made into the search they meant. Every screen sends the words as they're typed (<c>/auctions?q=hilux
/// under 30k in Toowoomba</c>, on the website and in both apps) and shows the filters that come back, so they're read here,
/// once: "HiLux", "Under $30,000" and "Toowoomba, Queensland", each its own chip to take off. The words the reader couldn't place come
/// back in quotes, so the search they become is never read again as something else.
/// </summary>
public static partial class TypedSearch
{
    [GeneratedRegex(@"^#?\d{5,7}$")]
    private static partial Regex ListingNumber();

    private static readonly string[] Location = ["state", "district", "near", "within"];

    /// <summary>
    /// The search with its words read, or null when there's nothing to read: no words, words in quotes, a listing's number,
    /// or words that say nothing the filters can. A filter chosen already always wins, and words that say another category, make or
    /// model than the one chosen are left as words ("bull bar" within Cars is cars that say so, not car parts).
    /// </summary>
    public static SortedDictionary<string, string>? Read(IReadOnlyDictionary<string, string> filters, PlaceBook? book, int? thisYear = null)
    {
        if (!filters.TryGetValue("q", out var typed) || Reader.IsAsTyped(typed) || ListingNumber().IsMatch(typed)) return null;
        string? Chosen(string key) => filters.TryGetValue(key, out var v) && v.Length > 0 ? v : null;
        var read = Reader.Parse(typed, thisYear, book, Chosen("cat") is "cheap" ? null : Chosen("cat")).F;
        if (read.Keys.All((k) => k == "q")) return null;
        foreach (var key in new[] { "cat", "type", "make", "model" })
            if (Chosen(key) is { } mine && read.TryGetValue(key, out var said) && said != mine) return null;
        var merged = new Dictionary<string, string?>(StringComparer.Ordinal);
        var placed = Location.Any((k) => Chosen(k) is not null);
        foreach (var (k, v) in read)
            if (!(placed && Location.Contains(k))) merged[k] = k == "q" ? Reader.AsTyped(v) : v;
        foreach (var (k, v) in filters)
            if (k != "q") merged[k] = v;
        return SearchFilters.Clean(merged);
    }
}
