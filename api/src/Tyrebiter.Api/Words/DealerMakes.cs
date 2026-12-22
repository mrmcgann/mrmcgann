using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Dealers by make (migration 111; src/lib/dealerMakes.ts): the makes a business can ask us to check, by what each is for
/// (our makes list's, MAKES in src/lib/vehicles.ts, as the makes pages group them: a ute's or van's make is a car's), and
/// the database's refusals the API gives first, word for word. From Search/shared.json ("stores"); makeFor() is held to
/// the website's answers by exported cases (api/tools/export-words.mjs).
/// </summary>
public static partial class DealerMakes
{
    private sealed record Lists(Dictionary<string, string[]> Makes, Dictionary<string, string> MakeKinds, int MakesMax, Dictionary<string, string> MakeErrors);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["stores"] ?? throw new InvalidOperationException("shared.json has no stores: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's stores is empty");
    }

    /// <summary>MAKE_ERRORS: "category", "make" or "link", as the database says them.</summary>
    public static string Word(string key) => Shared.MakeErrors[key];

    /// <summary>MAKE_CATEGORIES: whether a make can be for this (cars, motorbikes, boats, buses, caravans, trailers, trucks).</summary>
    public static bool IsCategory(string category) => Shared.Makes.ContainsKey(category);

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>makeFor(): the make as our list writes it, for what it's for ("toyota" for cars is Toyota), or null.</summary>
    public static string? For(string category, string make)
    {
        if (!Shared.Makes.TryGetValue(category, out var list)) return null;
        var t = Js.Lower(Js.Trim(Spaces().Replace(make, " ")));
        return list.FirstOrDefault((m) => Js.Lower(m) == t);
    }
}
