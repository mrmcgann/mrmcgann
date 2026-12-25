using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The background blur for 360° spins (migration 144; src/lib/spinBlur.ts): how many of a spin's pictures are sent to
/// find what's listed, how big each can be, how many a member and the site can blur, and what the API says, from
/// shared.json "spinBlur" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class SpinBlur
{
    public sealed record Limit(int Pictures, int Side, long PictureBytes, long TotalBytes, double Score, int Hour, int Day, int Site);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["spinBlur"] ?? throw new InvalidOperationException("shared.json has no spinBlur: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's spinBlur is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>BLUR_WORDS: a word by its key ("notReady").</summary>
    public static string Words(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;
}
