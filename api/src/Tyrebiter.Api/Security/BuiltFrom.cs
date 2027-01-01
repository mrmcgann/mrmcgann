using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Security;

/// <summary>Something somebody else made that we're built from. Ships: it runs in front of people; the rest only builds or tests.</summary>
public sealed record Part(string Kind, string Name, string Version, string In, bool Ships);

/// <summary>Something known against one. Bad: trap (it's been taken over to do harm), critical, high, moderate, low, or unsaid.</summary>
public sealed record Hole(Part Part, string Id, string Bad, string What, IReadOnlyList<string> Fixed);

/// <summary>
/// What this version's built from, and what the world knows against any of it by now (build 29; CLAUDE.md, "Security"). Nothing goes in with a
/// known hole (scripts/parts.mjs, on every change), but holes are found in what's already in: so each version carries the record of its
/// parts, and each morning the list everyone reports to (OSV: GitHub's, each language's own, and packages found to be traps) is asked about
/// every one of them. It costs nothing, and is told nothing but the names.
/// </summary>
public static class BuiltFrom
{
    private const string Record = "parts.json";
    private static readonly Dictionary<string, string> ListedAs = new(StringComparer.Ordinal) { ["npm"] = "npm", ["NuGet"] = "NuGet", ["Maven"] = "Maven", ["Swift"] = "SwiftURL" };

    /// <summary>This version's own record; none where it wasn't put together by GitHub (somebody's own machine, the tests).</summary>
    public static IReadOnlyList<Part> Here { get; } = Read(Assembly.GetExecutingAssembly().GetManifestResourceStream(Record));

    internal static IReadOnlyList<Part> Read(Stream? record)
    {
        if (record is null) return [];
        using var _ = record;
        return [.. (JsonNode.Parse(record)?["parts"] as JsonArray ?? []).OfType<JsonObject>()
            .Select((p) => new Part($"{p["kind"]}", $"{p["name"]}", $"{p["version"]}", $"{p["in"]}", p["ships"]?.GetValueKind() == JsonValueKind.True))];
    }

    private static string Listed(Part p) => p.Kind == "Swift" ? $"github.com/{p.Name}" : p.Name;

    public static async Task<IReadOnlyList<Hole>> KnownAsync(IReadOnlyList<Part> parts, HttpClient http, CancellationToken ct)
    {
        var asked = parts.Where((p) => ListedAs.ContainsKey(p.Kind)).ToList();
        var found = new List<(Part Part, string Id)>();
        foreach (var some in asked.Chunk(500))
        {
            var ask = new JsonObject
            {
                ["queries"] = new JsonArray([.. some.Select((p) => (JsonNode)new JsonObject
                {
                    ["version"] = p.Version.TrimStart('v'), ["package"] = new JsonObject { ["ecosystem"] = ListedAs[p.Kind], ["name"] = Listed(p) },
                })]),
            };
            using var r = await http.PostAsJsonAsync("https://api.osv.dev/v1/querybatch", ask, ct);
            r.EnsureSuccessStatusCode();
            var said = (JsonNode.Parse(await r.Content.ReadAsStringAsync(ct))?["results"] as JsonArray)!;
            for (var i = 0; i < some.Length; i++) found.AddRange((said[i]?["vulns"] as JsonArray ?? []).Select((v) => (some[i], $"{v!["id"]}")));
        }
        // (the same hole in two places is asked about once; and past this many there's no reading them all on a page anyway)
        var known = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var id in found.Select((f) => f.Id).Distinct(StringComparer.Ordinal).OrderByDescending((id) => id.StartsWith("MAL-", StringComparison.Ordinal)).Take(200))
        {
            using var r = await http.GetAsync(new Uri($"https://api.osv.dev/v1/vulns/{Uri.EscapeDataString(id)}"), ct);
            r.EnsureSuccessStatusCode();
            known[id] = JsonNode.Parse(await r.Content.ReadAsStringAsync(ct)) as JsonObject ?? [];
        }
        return [.. found.Where((f) => known.ContainsKey(f.Id)).Select((f) => Of(f.Part, f.Id, known[f.Id]))];
    }

    internal static Hole Of(Part part, string id, JsonObject hole)
    {
        var fixes = (hole["affected"] as JsonArray ?? []).OfType<JsonObject>().Where((a) => $"{a["package"]?["name"]}" == Listed(part))
            .SelectMany((a) => (a["ranges"] as JsonArray ?? []).OfType<JsonObject>()).SelectMany((x) => (x["events"] as JsonArray ?? []).OfType<JsonObject>())
            .Select((e) => e["fixed"]?.ToString()).OfType<string>().Distinct(StringComparer.Ordinal);
        return new(part, id, HowBad(id, hole), $"{hole["summary"]}", [.. fixes]);
    }

    private static string HowBad(string id, JsonObject hole)
    {
        if (id.StartsWith("MAL-", StringComparison.Ordinal) || (hole["aliases"] as JsonArray ?? []).Any((a) => $"{a}".StartsWith("MAL-", StringComparison.Ordinal))) return "trap";
        return $"{hole["database_specific"]?["severity"]}".ToUpperInvariant() switch { "CRITICAL" => "critical", "HIGH" => "high", "MODERATE" or "MEDIUM" => "moderate", "LOW" => "low", _ => "unsaid" };
    }

    /// <summary>Whether one needs somebody: a trap anywhere, and a bad hole in what runs in front of people.</summary>
    public static bool Matters(Hole h) => h.Bad == "trap" || (h.Part.Ships && h.Bad is ("critical" or "high" or "unsaid"));
}
