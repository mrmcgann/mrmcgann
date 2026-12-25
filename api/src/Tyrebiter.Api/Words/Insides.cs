using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// 360° spins of the inside (migration 136; src/lib/insides.ts): the sizes of the two pictures a 360° photo of the inside
/// is kept as, how big each can be, and what the API says, from shared.json "insides" (api/tools/export-shared.mjs).
/// Never retyped here.
/// </summary>
public static class Insides
{
    public sealed record Limit(int Width, int Height, int SmallWidth, int SmallHeight, long LargeBytes, long SmallBytes, int KeepDays);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["insides"] ?? throw new InvalidOperationException("shared.json has no insides: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's insides are empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>INSIDE_WORDS: a word by its key ("notJpeg").</summary>
    public static string Words(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;
}
