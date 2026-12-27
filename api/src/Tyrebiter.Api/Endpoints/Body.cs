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

    /// <summary>
    /// Where a body made for a route is handed to it (ctx.Items): the API for businesses (PublicApiEndpoints) reads its own
    /// request, then calls the website's own route with the body that route reads, once.
    /// </summary>
    public const string Preset = "tyrebiter.body";

    /// <summary>The body, at most <paramref name="max"/> bytes (1 MB, unless a route takes a file as text: a stock file's 8).</summary>
    public static async Task<Body> ReadAsync(HttpContext ctx, long max = MaxBytes)
    {
        if (ctx.Items.Remove(Preset, out var given) && given is Body preset) return preset;
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = max;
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

    /// <summary>JSON.parse(text): the value (null for JSON's null), or false when it isn't JSON.</summary>
    public static bool TryParse(string text, out JsonNode? value)
    {
        try
        {
            using var doc = JsonDocument.Parse(text);
            value = Node(doc.RootElement);
            return true;
        }
        catch (JsonException)
        {
            value = null;
            return false;
        }
    }

    /// <summary>
    /// A JSON value as a node, as JSON.parse() reads it: a key given twice keeps its last value, and text keeps a lone
    /// surrogate (which System.Text.Json refuses to read; a key holding one is left out, as no route reads such a key).
    /// </summary>
    public static JsonNode? Node(JsonElement e)
    {
        switch (e.ValueKind)
        {
            case JsonValueKind.Object:
                var o = new JsonObject();
                foreach (var p in e.EnumerateObject())
                {
                    string name;
                    try { name = p.Name; }
                    catch (InvalidOperationException) { continue; }
                    o[name] = Node(p.Value);
                }
                return o;
            case JsonValueKind.Array:
                return new JsonArray(e.EnumerateArray().Select(Node).ToArray());
            case JsonValueKind.Null or JsonValueKind.Undefined:
                return null;
            case JsonValueKind.String:
                return JsonValue.Create(StringOf(e));
            default:
                return JsonValue.Create(e.Clone());
        }
    }

    /// <summary>A JSON string's text, a lone surrogate included.</summary>
    public static string StringOf(JsonElement e)
    {
        try
        {
            return e.GetString()!;
        }
        catch (InvalidOperationException)
        {
            var raw = e.GetRawText();
            var sb = new System.Text.StringBuilder(raw.Length);
            for (var i = 1; i < raw.Length - 1; i++)
            {
                if (raw[i] != '\\') { sb.Append(raw[i]); continue; }
                var n = raw[++i];
                switch (n)
                {
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u': sb.Append((char)Convert.ToUInt16(raw.Substring(i + 1, 4), 16)); i += 4; break;
                    default: sb.Append(n); break;
                }
            }
            return sb.ToString();
        }
    }

    /// <summary>Whether the key is there at all (JavaScript's undefined is "not there"; null is there).</summary>
    public bool Has(string key) => o.ContainsKey(key);

    public JsonNode? this[string key] => o.TryGetPropertyValue(key, out var v) ? v : null;

    public JsonObject? Object(string key) => this[key] as JsonObject;

    /// <summary>The whole body (an empty object when it wasn't one).</summary>
    public JsonObject Root => o;

    /// <summary>if (b.key): false for absent, null, false, 0, NaN and "".</summary>
    public bool Truthy(string key) => Has(key) && Js.Truthy(this[key]);

    /// <summary>b.key === false: exactly the value false (not null, not missing, not "false").</summary>
    public bool IsFalse(string key) => this[key] is JsonValue v && v.GetValueKind() == JsonValueKind.False;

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
