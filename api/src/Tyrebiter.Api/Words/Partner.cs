using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The partner API (migration 81; src/lib/partnerApi.ts): its limits, its scopes, what it says, and what it answers at
/// /api/partner/v1/metadata, from shared.json "partner" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class Partner
{
    public sealed record Limit(int Connections, int TokenSeconds, int PerMinute, int TokensPerHour, int PageSize, int MaxPageSize, int Leads, int NameChars);

    private sealed record Lists(Limit Limits, string[] Scopes, JsonObject Words, JsonObject Metadata);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["partner"] ?? throw new InvalidOperationException("shared.json has no partner: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's partner is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>PARTNER_SCOPES' keys: what a connection can do ("stock", "leads").</summary>
    public static IReadOnlyList<string> Scopes => Shared.Scopes;

    /// <summary>A listing's fields a PUT takes (partnerFields()' keys).</summary>
    public static readonly HashSet<string> Fields = new(
        (Shared.Metadata["fields"] as JsonArray ?? []).Select((f) => (string?)f?["key"] ?? "").Where((k) => k.Length > 0), StringComparer.Ordinal);

    /// <summary>What GET /api/partner/v1/metadata answers (partnerMetadata()).</summary>
    public static JsonObject Metadata => (JsonObject)Shared.Metadata.DeepClone();

    /// <summary>PARTNER_WORDS: a word by its path ("badToken", "oauth.invalid_client"), with {field} and {n} filled in.</summary>
    public static string Words(string path, params (string Name, string Value)[] fill)
    {
        JsonNode? n = Shared.Words;
        foreach (var part in path.Split('.')) n = n?[part];
        var text = n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : path;
        foreach (var (name, value) in fill) text = text.Replace("{" + name + "}", value, StringComparison.Ordinal);
        return text;
    }
}
