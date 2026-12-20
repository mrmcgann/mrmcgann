using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// 360° spins (migration 88; src/lib/spins.ts): how many pictures a spin is, how big they can be, and what the API says,
/// from shared.json "spins" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class Spins
{
    public sealed record Limit(int MinFrames, int MaxFrames, int MinWidth, int MaxWidth, int MinHeight, int MaxHeight, int KeepDays,
        int VideoFrames, int LongSide, double Quality, long FrameBytes, long TotalBytes);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["spins"] ?? throw new InvalidOperationException("shared.json has no spins: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's spins are empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>SPIN_WORDS: a word by its key ("notJpeg").</summary>
    public static string Words(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;
}
