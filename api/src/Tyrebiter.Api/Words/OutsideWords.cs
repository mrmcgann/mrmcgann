using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The companies we ask things of: who each is, what stops without it, and what members are told (src/lib/outside.ts, from
/// shared.json "outside"). Never retyped here.
/// </summary>
public static class OutsideWords
{
    private static readonly JsonObject Shared = Load();

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["outside"] as JsonObject ?? throw new InvalidOperationException("shared.json has no outside: run api/tools/export-shared.mjs");
    }

    private static JsonArray Companies => (JsonArray)Shared["companies"]!;

    private static JsonObject? Company(string key) => Companies.OfType<JsonObject>().FirstOrDefault((c) => (string?)c["key"] == key);

    /// <summary>Every company's key, in order.</summary>
    public static IReadOnlyList<string> Keys { get; } = Companies.OfType<JsonObject>().Select((c) => (string)c["key"]!).ToList();

    /// <summary>The ones members would notice, in order.</summary>
    public static IReadOnlyList<string> ForMembers { get; } = Companies.OfType<JsonObject>().Where((c) => c["members"] is JsonObject).Select((c) => (string)c["key"]!).ToList();

    /// <summary>What a page or an app says when somebody tries what it stops.</summary>
    public static string Line(string key) => (string?)Company(key)?["members"]?["line"] ?? throw new KeyNotFoundException($"shared.json has no line for {key}");

    /// <summary>A company by its key: who it is, what stops without it, and whether members would notice.</summary>
    public static (string Name, string Stops, bool Members)? Of(string? key) =>
        key is not null && Company(key) is { } c ? ((string)c["name"]!, (string)c["stops"]!, c["members"] is JsonObject) : null;

    /// <summary>What the status page says about each, for outside_tell().</summary>
    public static string Posts { get; } = Shared["posts"]!.ToJsonString();

    /// <summary>OUTSIDE_TROUBLE: a card payment nobody knows the end of.</summary>
    public static string Said(string key) => (string?)Shared["trouble"]?[key] ?? throw new KeyNotFoundException($"shared.json has no words for {key}");

    /// <summary>Only for a test that reads the whole list.</summary>
    internal static string Json => JsonSerializer.Serialize(Shared);
}
