using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Maps;

/// <summary>
/// The map on a business's page and its listings (migration 166; src/lib/storeMap.ts): where its pin is and the address of
/// each picture. Nothing's drawn until somebody looks, and nothing's kept but at the edge: a picture's address says which
/// pin, which map and which way of drawing it was made with, so a pin that moves, or a newer map, is a new address and an
/// old picture is never shown in its place.
/// </summary>
public sealed partial class StoreMaps(Atlas atlas, HealthMarks marks)
{
    /// <summary>Changed when the pictures are drawn another way (MapPainter, MapLook, or their size and steps).</summary>
    private const string Drawn = "1";

    [GeneratedRegex(@"^([0-9a-f]{12})-([0-9])-(light|dark)\.webp\z")]
    private static partial Regex PictureName();

    /// <summary>Which pin, map and drawing a picture is.</summary>
    internal static string Mark(double lat, double lng, string day) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Create(CultureInfo.InvariantCulture, $"{Drawn}|{lat:F5}|{lng:F5}|{day}"))))[..12];

    /// <summary>
    /// What a page carries: { lat, lng, steps: [{ light, dark }] }, the closest first, or null without a pin. With no map to
    /// draw from there are no steps, and the address and directions still show.
    /// </summary>
    public async Task<JsonObject?> ShownAsync(string? slug, JsonNode? lat, JsonNode? lng)
    {
        if (string.IsNullOrEmpty(slug) || Pin(lat, lng) is not { } pin) return null;
        var steps = new JsonArray();
        if (await atlas.NewestAsync() is { } map)
        {
            var at = $"/api/stores/{slug}/map/{Mark(pin.Lat, pin.Lng, map.Day)}";
            for (var i = 0; i < StoreMapWords.Steps.Count; i++) steps.Add(new JsonObject { ["light"] = $"{at}-{i}-light.webp", ["dark"] = $"{at}-{i}-dark.webp" });
        }
        return new JsonObject { ["lat"] = pin.Lat, ["lng"] = pin.Lng, ["steps"] = steps };
    }

    /// <summary>A pin as the database gives it, or null.</summary>
    internal static (double Lat, double Lng)? Pin(JsonNode? lat, JsonNode? lng) =>
        lat is JsonValue a && lng is JsonValue b && a.GetValueKind() == JsonValueKind.Number && b.GetValueKind() == JsonValueKind.Number ? (a.GetValue<double>(), b.GetValue<double>()) : null;

    /// <summary>
    /// The picture at one of those addresses, for the business's pin as it is now: null when the address isn't one of its
    /// own (its pin has moved, or it's for another map), or there's no map there. Throws MapBusyException.
    /// </summary>
    public async Task<byte[]?> PictureAsync(string name, double lat, double lng, CancellationToken ct)
    {
        if (PictureName().Match(name) is not { Success: true } m) return null;
        var step = m.Groups[2].Value[0] - '0';
        if (step >= StoreMapWords.Steps.Count) return null;
        // a page made by a server that has found a newer map than this one: look again before saying no
        if (await atlas.NewestAsync() is not { } map || (Mark(lat, lng, map.Day) != m.Groups[1].Value && ((map = await atlas.NewestAsync(now: true)) is null || Mark(lat, lng, map.Day) != m.Groups[1].Value)))
            return null;
        var size = StoreMapWords.Picture;
        return await atlas.PictureAsync(new MapView(lat, lng, StoreMapWords.Steps[step], size.Width, size.Height, size.Scale), m.Groups[3].Value == "dark", pin: true, ct);
    }

    /// <summary>Whether a business can be offered a map: there's one to draw from.</summary>
    public async Task<bool> ReadyAsync() => await atlas.NewestAsync() is not null;

    /// <summary>The clock, every 15 minutes: whether there's a map and how old it is, for Site health (nothing until one's set up).</summary>
    public async Task MarkAsync()
    {
        if (!atlas.SetUp) return;
        var map = await atlas.NewestAsync();
        await marks.MarkAsync("maps", new JsonObject { ["ready"] = map is not null, ["day"] = map?.Day, ["problem"] = atlas.Problem is { } p ? p[..Math.Min(p.Length, 200)] : null });
    }
}
