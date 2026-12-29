using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Wording;

/// <summary>A box as shares of a picture: from its left and top, its width and height.</summary>
public sealed record BlurBox(double X, double Y, double W, double H);

/// <summary>
/// The background blur for 360° spins (migration 144; src/lib/spinBlur.ts): which of a spin's pictures are looked at to find
/// what's listed, the box round it in each, every picture's box between them, and what stays sharp round it. How many a member
/// and the site can blur, and what the API says, are shared.json's "spinBlur" (api/tools/export-shared.mjs). Never retyped
/// here. Drawn by <see cref="SpinBlurer"/>.
/// </summary>
public static class SpinBlur
{
    public sealed record Room(double Side, double Top, double Ground);

    public sealed record Limit(int Pictures, int Side, double Score, double Found, Room Around, double Blur, double Soft, double Corner, int Hour, int Day, int Site);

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

    /// <summary>What Google Cloud Vision calls what's for sale on Tyrebiter (the names it gives what it finds, in English): the
    /// box over the middle of the picture with one of these is it.</summary>
    private static readonly HashSet<string> Listed = new(StringComparer.Ordinal)
    {
        "Car", "Truck", "Van", "Bus", "Motorcycle", "Moped", "Scooter", "Boat", "Watercraft", "Personal watercraft", "Jet ski", "Barge", "Canoe", "Kayak",
        "Land vehicle", "Vehicle", "Motor vehicle", "Airplane", "Aircraft", "Helicopter", "Tractor", "Ambulance", "Limousine", "Taxi", "Golf cart",
        "Snowmobile", "Train", "Caravan", "Trailer",
    };

    /// <summary>What's never it: people, parts of it, and what's round it.</summary>
    private static readonly HashSet<string> NeverIt = new(StringComparer.Ordinal)
    {
        "Person", "Man", "Woman", "Boy", "Girl", "Human face", "Wheel", "Tire", "Bicycle wheel", "Vehicle registration plate", "License plate",
        "Window", "Door", "Mirror", "Clothing", "Footwear", "Tree", "Building", "House", "Street light", "Traffic sign", "Traffic light",
    };

    /// <summary>The box round what's listed in one picture, or null: what Google found over the middle of the picture (a walk
    /// round it keeps it there), preferring what it calls something that's sold here, the biggest, with anything else of the kind
    /// over the middle that overlaps it (a truck and its trailer found apart).</summary>
    public static BlurBox? BoxOf(IReadOnlyList<FoundObject> found)
    {
        var usable = found.Where((f) => f.Score >= Limits.Score && f.W > 0 && f.H > 0 && !NeverIt.Contains(f.Name)).ToList();
        var listed = usable.Where((f) => Listed.Contains(f.Name)).ToList();
        const double slack = 0.1;
        var over = (listed.Count > 0 ? listed : usable)
            .Where((f) => f.X <= 0.5 + slack && f.X + f.W >= 0.5 - slack && f.Y <= 0.5 + slack && f.Y + f.H >= 0.5 - slack).ToList();
        if (over.Count == 0) return null;
        var main = over.MaxBy((f) => f.W * f.H)!;
        double x0 = main.X, y0 = main.Y, x1 = main.X + main.W, y1 = main.Y + main.H;
        foreach (var f in over)
        {
            var across = Math.Max(0, Math.Min(f.X + f.W, main.X + main.W) - Math.Max(f.X, main.X));
            var down = Math.Max(0, Math.Min(f.Y + f.H, main.Y + main.H) - Math.Max(f.Y, main.Y));
            if (across * down / (f.W * f.H) < 0.3) continue;
            (x0, y0, x1, y1) = (Math.Min(x0, f.X), Math.Min(y0, f.Y), Math.Max(x1, f.X + f.W), Math.Max(y1, f.Y + f.H));
        }
        return Within(x0, y0, x1, y1);
    }

    /// <summary>Which of a spin's pictures are looked at to find it: all of them up to the limit, else that many evenly round it.</summary>
    public static int[] Picks(int frames)
    {
        var n = Math.Min(frames, Limits.Pictures);
        return [.. Enumerable.Range(0, Math.Max(0, n)).Select((i) => i * frames / n).Distinct()];
    }

    /// <summary>Every picture's box from those found (boxes[i] is picks[i]'s), or null when it was found in fewer than half of
    /// them: one between two found is worked out in a straight line from one to the other round the spin, then each is evened out
    /// with the ones either side (a walk round it turns smoothly).</summary>
    public static BlurBox[]? Boxes(IReadOnlyList<BlurBox?> boxes, IReadOnlyList<int> picks, int frames)
    {
        var known = picks.Select((p, i) => (At: p, Box: boxes[i])).Where((k) => k.Box is not null).Select((k) => (k.At, Box: k.Box!)).OrderBy((k) => k.At).ToList();
        if (frames <= 0 || picks.Count == 0 || known.Count < Math.Ceiling(picks.Count * Limits.Found)) return null;
        BlurBox At(int f)
        {
            var i = known.FindIndex((k) => k.At >= f);
            if (i >= 0 && known[i].At == f) return known[i].Box;
            var (from, a) = known[i > 0 ? i - 1 : ^1];
            var (to, b) = known[Math.Max(i, 0)];
            var gap = ((to - from) % frames + frames) % frames;
            var t = (double)(((f - from) % frames + frames) % frames) / (gap == 0 ? frames : gap);
            double Mix(double p, double q) => p + ((q - p) * t);
            return new BlurBox(Mix(a.X, b.X), Mix(a.Y, b.Y), Mix(a.W, b.W), Mix(a.H, b.H));
        }
        var raw = Enumerable.Range(0, frames).Select(At).ToArray();
        if (frames < 3) return raw;
        return [.. raw.Select((b, f) =>
        {
            BlurBox before = raw[(f - 1 + frames) % frames], after = raw[(f + 1) % frames];
            double Even(Func<BlurBox, double> side) => (side(before) + (2 * side(b)) + side(after)) / 4;
            return new BlurBox(Even((x) => x.X), Even((x) => x.Y), Even((x) => x.W), Even((x) => x.H));
        })];
    }

    /// <summary>What stays sharp round a picture's box: room either side and above, and the ground under it, within the picture.</summary>
    public static BlurBox Sharp(BlurBox b) =>
        Within(b.X - Limits.Around.Side, b.Y - Limits.Around.Top, b.X + b.W + Limits.Around.Side, b.Y + b.H + Limits.Around.Ground);

    private static BlurBox Within(double x0, double y0, double x1, double y1)
    {
        double left = Math.Max(0, x0), top = Math.Max(0, y0);
        return new BlurBox(left, top, Math.Max(0, Math.Min(1, x1) - left), Math.Max(0, Math.Min(1, y1) - top));
    }
}
