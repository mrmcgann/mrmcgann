using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The API for businesses (migration 140; src/lib/publicApi.ts): its limits (api_limits(), key for key), what it says, a
/// listing's fields, the declarations a member agrees to for the listings an application makes, and the catalogue, from
/// shared.json "publicApi" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class PublicApi
{
    private sealed record Lists(JsonObject Limits, JsonObject Words, string[] Fields, string[] Acks, JsonObject Catalogue, string TermsVersion);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["publicApi"] ?? throw new InvalidOperationException("shared.json has no publicApi: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's publicApi is empty");
    }

    /// <summary>A limit by its key in api_limits() ("per_hour", "access_seconds", "max_page_size", …).</summary>
    public static int Limit(string key) => (int)Js.Number(Shared.Limits[key]);

    /// <summary>The fields a listing takes (API_FIELDS' keys: List an item's form).</summary>
    public static readonly HashSet<string> Fields = new(Shared.Fields, StringComparer.Ordinal);

    /// <summary>The declarations a member agrees to for each listing an application makes (MARKET_SELLER_ACKS' keys).</summary>
    public static IReadOnlyList<string> Acks => Shared.Acks;

    /// <summary>The API terms' version (MARKET_API_TERMS_VERSION): agreed for each application, and each change our team checks.</summary>
    public static string TermsVersion => Shared.TermsVersion;

    /// <summary>GET /api/v1/catalogue's answer (apiCatalogue()).</summary>
    public static JsonObject Catalogue => (JsonObject)Shared.Catalogue.DeepClone();

    /// <summary>API_WORDS: a word by its path ("badToken", "oauth.invalid_client"), with {field}, {n}, {due} and {list} filled in.</summary>
    public static string Words(string path, params (string Name, string Value)[] fill)
    {
        JsonNode? n = Shared.Words;
        foreach (var part in path.Split('.')) n = n?[part];
        var text = n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : path;
        foreach (var (name, value) in fill) text = text.Replace("{" + name + "}", value, StringComparison.Ordinal);
        return text;
    }

    /// <summary>Whether a path has words (an OAuth error, a reason the member's page gives).</summary>
    public static bool Has(string path)
    {
        JsonNode? n = Shared.Words;
        foreach (var part in path.Split('.')) n = n?[part];
        return n is JsonValue v && v.GetValueKind() == JsonValueKind.String;
    }
}
