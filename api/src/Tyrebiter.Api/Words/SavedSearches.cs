using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Saved searches that say how many listings are new (migration 153; src/lib/savedSearches.ts): the most a count shows, and
/// what the API says itself, from shared.json "saved" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class SavedSearches
{
    private sealed record Lists(int Most, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["saved"] ?? throw new InvalidOperationException("shared.json has no saved searches: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's saved searches are empty");
    }

    /// <summary>SAVED_SEARCH_LIMITS.most: the most a count shows ("99+" past it), so counting stops one past it.</summary>
    public static int Most => Shared.Most;

    /// <summary>SAVED_SEARCHES: a sentence by its key ("gone", "login").</summary>
    public static string Word(string key) => Shared.Words.TryGetValue(key, out var w) ? w : throw new KeyNotFoundException($"saved search word {key}");
}
