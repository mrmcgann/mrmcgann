using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A business's pin on the map (migration 166; src/lib/storeMap.ts): how close each picture of it is and its size, the
/// picture its owner puts the pin on over and how close that opens, and what the API says, from shared.json "storeMap"
/// (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class StoreMapWords
{
    /// <summary>A picture's size in points, and how many pixels to a point.</summary>
    public sealed record Size(int Width, int Height, float Scale);

    /// <summary>How far out and how close a pin's map goes, and how close it opens on a number, a street or a suburb.</summary>
    public sealed record Zooms(double Min, double Max, double Number, double Street, double Suburb);

    private sealed record Lists(double[] Steps, Size Picture, Size PinPicture, Zooms PinZoom, Dictionary<string, string> Said);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["storeMap"] ?? throw new InvalidOperationException("shared.json has no storeMap: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's storeMap is empty");
    }

    /// <summary>MAP_STEPS: the zoom of each picture of a business's map, the closest first.</summary>
    public static IReadOnlyList<double> Steps => Shared.Steps;
    /// <summary>MAP_PICTURE.</summary>
    public static Size Picture => Shared.Picture;
    /// <summary>PIN_PICTURE.</summary>
    public static Size PinPicture => Shared.PinPicture;
    /// <summary>PIN_ZOOM.</summary>
    public static Zooms PinZoom => Shared.PinZoom;

    /// <summary>PIN_SAID: a sentence by its key ("off").</summary>
    public static string Said(string key) => Shared.Said.TryGetValue(key, out var w) ? w : key;
}
