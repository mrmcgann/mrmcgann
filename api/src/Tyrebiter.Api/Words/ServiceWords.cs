using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// What a member buys on its own (migration 159; src/lib/services.ts): another background check, a vehicle history report, a courier or a dealer's boost.
/// Their names, what the API says about paying for one, and the launch prices (Search/shared.json, "services").
/// </summary>
public static class ServiceWords
{
    private sealed record Lists(Dictionary<string, string> Names, Dictionary<string, string> Said, Dictionary<string, double> Prices);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["services"] ?? throw new InvalidOperationException("shared.json has no services: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's services are empty");
    }

    /// <summary>SERVICE_NAMES: "Background check" or "Vehicle history report".</summary>
    public static string Name(string kind) => Shared.Names[kind];

    /// <summary>SERVICE_SAID: what the API says about paying for one, by its key.</summary>
    public static string Said(string key) => Shared.Said[key];

    /// <summary>servicePrice(): what one costs, GST included, from the settings ("selling"), or the launch price.</summary>
    public static double Price(string kind, JsonNode? selling) =>
        ((selling as JsonObject)?["services"] as JsonObject)?[kind] is { } v && Js.Number(v) is var n && n > 0 ? n : Shared.Prices[kind];
}
