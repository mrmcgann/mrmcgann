using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A request's JSON body, read the way the website's routes read it (await req.json().catch(() => ({}))): anything
/// that isn't a JSON object is an empty one, and values are turned into numbers and text with JavaScript's own rules
/// (Number(), String(), truthiness), so odd input gets the same answer from both.
/// </summary>
public sealed class Body(JsonObject o, bool parsed = true)
{
    public const long MaxBytes = 1 << 20;

    /// <summary>
    /// Whether the body was JSON (and not null). Most routes don't mind (they read an empty body); the ones the website
    /// reads without a fallback (saved searches) refuse it.
    /// </summary>
    public bool Parsed { get; } = parsed;

    public static async Task<Body> ReadAsync(HttpContext ctx)
    {
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = MaxBytes;
        try
        {
            using var doc = await JsonDocument.ParseAsync(ctx.Request.Body, cancellationToken: ctx.RequestAborted);
            return new(Node(doc.RootElement) as JsonObject ?? [], doc.RootElement.ValueKind != JsonValueKind.Null);
        }
        catch (JsonException)
        {
            return new([], parsed: false);
        }
    }

    /// <summary>A JSON value as a node; a key given twice keeps its last value, as JSON.parse() does.</summary>
    internal static JsonNode? Node(JsonElement e)
    {
        switch (e.ValueKind)
        {
            case JsonValueKind.Object:
                var o = new JsonObject();
                foreach (var p in e.EnumerateObject()) o[p.Name] = Node(p.Value);
                return o;
            case JsonValueKind.Array:
                return new JsonArray(e.EnumerateArray().Select(Node).ToArray());
            case JsonValueKind.Null or JsonValueKind.Undefined:
                return null;
            default:
                return JsonValue.Create(e.Clone());
        }
    }

    /// <summary>Whether the key is there at all (JavaScript's undefined is "not there"; null is there).</summary>
    public bool Has(string key) => o.ContainsKey(key);

    public JsonNode? this[string key] => o.TryGetPropertyValue(key, out var v) ? v : null;

    public JsonObject? Object(string key) => this[key] as JsonObject;

    /// <summary>if (b.key): false for absent, null, false, 0, NaN and "".</summary>
    public bool Truthy(string key) => Has(key) && Js.Truthy(this[key]);

    /// <summary>typeof b.key === "string".</summary>
    public string? Text(string key) => this[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;

    /// <summary>String(b.key || ""): the value as text, or "" when it's falsy.</summary>
    public string TextOrEmpty(string key) => Truthy(key) ? Js.String(this[key]) : "";

    /// <summary>Number(b.key): NaN when absent.</summary>
    public double Number(string key) => Has(key) ? Js.Number(this[key]) : double.NaN;
}

/// <summary>The lists the API shares with the website (Search/shared.json, exported from src/lib).</summary>
public static class SharedLists
{
    private sealed record Lists(string[] AlertKinds, int[] RemindHours);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Loaded = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonSerializer.Deserialize<Lists>(stream, ReadOptions) ?? throw new InvalidOperationException("shared.json is empty");
    }

    /// <summary>ALERT_KINDS in src/lib/alerts.ts: the alerts a member chooses how to get.</summary>
    public static IReadOnlyList<string> AlertKinds => Loaded.AlertKinds;

    /// <summary>REMIND_HOURS in src/lib/reminders.ts.</summary>
    public static IReadOnlyList<int> RemindHours => Loaded.RemindHours;
}
