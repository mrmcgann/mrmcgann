using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Value my car (migration 161; src/lib/carValue.ts): the kinds it prices, its limits, and what the API says when a number
/// plate can't be valued (Search/shared.json, "carValue"). What it's worth is said by the website and both apps, from the
/// same words.
/// </summary>
public static class CarValue
{
    public sealed record Limit(int Plates, int PlateDays, int WaitSeconds);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly JsonObject Shared = Load();

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["carValue"] as JsonObject ?? throw new InvalidOperationException("shared.json has no carValue: run api/tools/export-shared.mjs");
    }

    public static Limit Limits { get; } = Shared["limits"].Deserialize<Limit>(ReadOptions)!;

    /// <summary>VALUE_CATEGORIES: cars (utes and vans among them), motorbikes, trucks, caravans and boats.</summary>
    public static IReadOnlyList<string> Categories { get; } = [.. Shared["categories"]!.AsArray().Select((x) => (string)x!)];

    /// <summary>VALUE_SAID, and why the page can't answer (off, failed).</summary>
    public static string Said(string key) => (string)Shared["said"]![key]!;
}
