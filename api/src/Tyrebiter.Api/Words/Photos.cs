using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Photos at the size they're shown, the way the reference site serves its photos (src/lib/photoSizes.ts; Fastly's Image Optimizer,
/// infra/fastly.tf): a listing photo or a store's picture on our media route asked for at the width that covers its space
/// (<see cref="Sized"/> = <c>sizedPhoto()</c>), so an email's card loads a small photo and never the one uploaded. The
/// widths and the pattern come from shared.json "photos" (api/tools/export-shared.mjs) and run with JavaScript's meaning;
/// held to the website's by exported cases.
/// </summary>
public static class Photos
{
    private sealed record Lists(int[] Widths, string Resizable);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();
    private static readonly Regex ResizableRx = JsRegex.Create(Shared.Resizable, ignoreCase: true);

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["photos"] ?? throw new InvalidOperationException("shared.json has no photos: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's photos are empty");
    }

    /// <summary>PHOTO_WIDTHS: the widths a photo can be asked for, smallest first.</summary>
    public static IReadOnlyList<int> Widths => Shared.Widths;

    /// <summary>resizablePhoto(): whether this address can be asked for at a width.</summary>
    public static bool Resizable(string? url) => url is not null && ResizableRx.IsMatch(url);

    /// <summary>photoWidth(): the smallest width that covers this many pixels, else the largest.</summary>
    public static int Width(double pixels)
    {
        var px = double.IsFinite(pixels) ? Math.Ceiling(pixels) : 0;
        foreach (var w in Shared.Widths)
            if (w >= px) return w;
        return Shared.Widths[^1];
    }

    /// <summary>sizedPhoto(): the address at the width that covers this many pixels, or as it is when it can't be
    /// resized or there's no space to fill.</summary>
    public static string? Sized(string? url, double pixels)
    {
        if (string.IsNullOrEmpty(url)) return null;
        if (!Resizable(url) || !(pixels > 0)) return url;
        return url + "?width=" + Width(pixels).ToString(CultureInfo.InvariantCulture);
    }
}
