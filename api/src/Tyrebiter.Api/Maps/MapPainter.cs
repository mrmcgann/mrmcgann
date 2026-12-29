using System.Reflection;
using SkiaSharp;

namespace Tyrebiter.Api.Maps;

/// <summary>A picture of the map: what's in its middle, how close (a map's usual zoom, where each step is twice as close), its size in
/// points and how many pixels to a point.</summary>
public sealed record MapView(double Lat, double Lng, double Zoom, int Width, int Height, float Scale);

/// <summary>A tile of the map and where it is.</summary>
public sealed record MapTile(int X, int Y, IReadOnlyDictionary<string, MapLayer> Layers);

/// <summary>Where a place is on the flat map every web map uses (Web Mercator), as shares of the whole world.</summary>
public static class Flat
{
    public static double X(double lng) => (lng + 180) / 360;
    public static double Y(double lat) => (1 - (Math.Asinh(Math.Tan(lat * Math.PI / 180)) / Math.PI)) / 2;
    public static double Lng(double x) => (x * 360) - 180;
    public static double Lat(double y) => Math.Atan(Math.Sinh(Math.PI * (1 - (2 * y)))) * 180 / Math.PI;

    /// <summary>The whole world's width at a zoom, in points.</summary>
    public static double World(double zoom) => 256 * Math.Pow(2, zoom);
}

/// <summary>
/// Draws our own map: roads, water, parks and names from OpenStreetMap's data, in our colours, so a page never loads
/// anything from a map company and nobody's told who's looking. Each picture is drawn once, here, for the website and both
/// apps; the pin, when it has one, points at its exact middle.
/// </summary>
public static class MapPainter
{
    /// <summary>How closely a picture's packed: at three pixels to a point its lettering stays crisp, at about half the weight.</summary>
    private const float Quality = 78;

    /// <summary>What a picture draws from a tile.</summary>
    public static readonly IReadOnlySet<string> Layers = new HashSet<string>(StringComparer.Ordinal) { "landuse", "water", "roads", "buildings", "boundaries", "places", "pois" };

    /// <summary>The tiles' own zoom for a picture's: a tile is drawn 512 points across, up to the deepest there is.</summary>
    public static int TileZoom(double zoom, int most) => Math.Clamp((int)Math.Floor(zoom) - 1, 0, most);

    /// <summary>The tiles a picture is made of.</summary>
    public static IEnumerable<(int X, int Y)> Covering(MapView view, int z)
    {
        var world = Flat.World(view.Zoom);
        var size = world / (1 << z);
        double cx = Flat.X(view.Lng) * world, cy = Flat.Y(view.Lat) * world;
        int x0 = (int)Math.Floor((cx - (view.Width / 2.0)) / size), x1 = (int)Math.Floor((cx + (view.Width / 2.0)) / size);
        int y0 = (int)Math.Floor((cy - (view.Height / 2.0)) / size), y1 = (int)Math.Floor((cy + (view.Height / 2.0)) / size);
        for (var y = y0; y <= y1; y++)
            for (var x = x0; x <= x1; x++)
                if (x >= 0 && y >= 0 && x < 1 << z && y < 1 << z) yield return (x, y);
    }

    /// <summary>The picture, as a WebP.</summary>
    public static byte[] Paint(MapView view, int z, IReadOnlyList<MapTile> tiles, MapLook look, bool pin)
    {
        var info = new SKImageInfo((int)Math.Round(view.Width * view.Scale), (int)Math.Round(view.Height * view.Scale), SKColorType.Bgra8888, SKAlphaType.Opaque);
        using var surface = SKSurface.Create(info) ?? throw new InvalidOperationException("A map picture couldn't be started");
        var canvas = surface.Canvas;
        canvas.Scale(view.Scale);
        new Sheet(view, z, tiles, look, canvas, pin).Draw();
        canvas.Flush();
        using var image = surface.Snapshot();
        using var pixels = image.PeekPixels();
        using var data = pixels.Encode(new SKWebpEncoderOptions(SKWebpEncoderCompression.Lossy, Quality)) ?? throw new InvalidOperationException("A map picture couldn't be finished");
        return data.ToArray();
    }

    /// <summary>The pin: a drop in our berry with a white edge, its point on the place itself.</summary>
    public static void Pin(SKCanvas canvas, float x, float y)
    {
        using var shade = new SKPaint { IsAntialias = true, Color = new SKColor(0, 0, 0, 70), ImageFilter = SKImageFilter.CreateBlur(2.2f, 1.2f) };
        canvas.DrawOval(x, y + 0.5f, 8.5f, 3.2f, shade);
        using var drop = SKPath.ParseSvgPathData("M0 0C-1.6 -7.4 -15 -13.6 -15 -26.6A15 15 0 0 1 15 -26.6C15 -13.6 1.6 -7.4 0 0Z");
        canvas.Save();
        canvas.Translate(x, y);
        using var edge = new SKPaint { IsAntialias = true, Color = SKColors.White, Style = SKPaintStyle.Stroke, StrokeWidth = 5, StrokeJoin = SKStrokeJoin.Round };
        using var fill = new SKPaint { IsAntialias = true, Color = new SKColor(0xFF, 0x4F, 0x79) };
        using var dot = new SKPaint { IsAntialias = true, Color = SKColors.White };
        canvas.DrawPath(drop, edge);
        canvas.DrawPath(drop, fill);
        canvas.DrawCircle(0, -26.6f, 5.6f, dot);
        canvas.Restore();
    }

    /// <summary>
    /// Whether this machine can draw at all: a small picture with each weight of the lettering and the pin on it, as how many
    /// bytes it came to. Throws when Skia's own library or the lettering isn't there. CI asks each image before it's used
    /// (draw-check), and each server before it offers anyone a map (Atlas).
    /// </summary>
    public static int Check()
    {
        using var surface = SKSurface.Create(new SKImageInfo(120, 120, SKColorType.Bgra8888, SKAlphaType.Opaque)) ?? throw new InvalidOperationException("A picture couldn't be started");
        surface.Canvas.Clear(SKColors.White);
        using var ink = new SKPaint { IsAntialias = true };
        var y = 20f;
        foreach (var face in (SKTypeface[])[Medium, Semibold, Bold])
        {
            using var font = new SKFont(face, 14);
            if (font.MeasureText("Tyrebiter") < 20) throw new InvalidOperationException("The map's lettering can't be drawn");
            surface.Canvas.DrawText("Tyrebiter", 8, y, SKTextAlign.Left, font, ink);
            y += 16;
        }
        Pin(surface.Canvas, 60, 112);
        using var image = surface.Snapshot();
        using var pixels = image.PeekPixels();
        using var data = pixels.Encode(new SKWebpEncoderOptions(SKWebpEncoderCompression.Lossy, Quality)) ?? throw new InvalidOperationException("A picture couldn't be finished");
        return (int)data.Size;
    }

    private static readonly Assembly Here = Assembly.GetExecutingAssembly();
    private static readonly SKTypeface Medium = Face("medium"), Semibold = Face("semibold"), Bold = Face("bold");

    private static SKTypeface Face(string weight)
    {
        using var stream = Here.GetManifestResourceStream($"maps/jakarta-{weight}.ttf") ?? throw new InvalidOperationException($"The map's {weight} lettering is missing");
        return SKTypeface.FromStream(stream) ?? throw new InvalidOperationException($"The map's {weight} lettering can't be read");
    }

    /// <summary>One picture as it's drawn: the ground first, then water, buildings, roads and what's written on them.</summary>
    private sealed class Sheet(MapView view, int z, IReadOnlyList<MapTile> tiles, MapLook look, SKCanvas canvas, bool pin)
    {
        private readonly double world = Flat.World(view.Zoom);
        private readonly float width = view.Width, height = view.Height;
        private readonly double zoom = view.Zoom;
        /// <summary>what's been written on already, so no two names touch</summary>
        private readonly List<SKRect> taken = [];

        public void Draw()
        {
            canvas.Clear(look.Land);
            Ground();
            Water();
            Buildings();
            Borders();
            Roads();
            if (pin) taken.Add(new SKRect((width / 2) - 22, (height / 2) - 48, (width / 2) + 22, (height / 2) + 7));
            Names();
            if (pin) Pin(canvas, width / 2, height / 2);
        }

        // ---------- where things are ----------

        private IEnumerable<(MapThing Thing, float Left, float Top, float Unit)> Things(string layer)
        {
            var size = world / (1 << z);
            double cx = Flat.X(view.Lng) * world, cy = Flat.Y(view.Lat) * world;
            foreach (var t in tiles)
            {
                if (!t.Layers.TryGetValue(layer, out var l)) continue;
                float left = (float)((t.X * size) - cx + (width / 2)), top = (float)((t.Y * size) - cy + (height / 2)), unit = (float)(size / l.Extent);
                foreach (var thing in l.Things) yield return (thing, left, top, unit);
            }
        }

        private static void Add(SKPathBuilder path, float[] part, float left, float top, float unit, bool close)
        {
            path.MoveTo(left + (part[0] * unit), top + (part[1] * unit));
            for (var i = 2; i < part.Length; i += 2) path.LineTo(left + (part[i] * unit), top + (part[i + 1] * unit));
            if (close) path.Close();
        }

        // ---------- the ground ----------

        private void Ground()
        {
            using SKPathBuilder built = new(), park = new(), wood = new(), sand = new(), paved = new();
            foreach (var (t, left, top, unit) in Things("landuse"))
            {
                if (t.Shape != MapShape.Area) continue;
                var path = t.Kind switch
                {
                    "industrial" or "commercial" or "retail" or "railway" or "military" or "aerodrome" or "naval_base" or "airfield" or "hospital" or "school" or "university" or "college"
                        or "depot" or "quarry" or "construction" => built,
                    "park" or "garden" or "grass" or "golf_course" or "recreation_ground" or "village_green" or "cemetery" or "pitch" or "playground" or "stadium" or "sports_centre"
                        or "allotments" or "zoo" or "dog_park" or "meadow" or "grassland" or "nature_reserve" or "protected_area" or "national_park" => park,
                    "wood" or "forest" or "scrub" or "wetland" => wood,
                    "beach" or "sand" => sand,
                    "pedestrian" or "platform" or "pier" => zoom >= 15 ? paved : null,
                    _ => null,
                };
                if (path is null) continue;
                foreach (var part in t.Parts) Add(path, part, left, top, unit, close: true);
            }
            Fill(built, look.Built);
            Fill(park, look.Park);
            Fill(wood, look.Wood);
            Fill(sand, look.Sand);
            Fill(paved, look.Paved);
        }

        private void Water()
        {
            using SKPathBuilder areas = new(), rivers = new(), creeks = new();
            foreach (var (t, left, top, unit) in Things("water"))
            {
                if (t.Shape == MapShape.Area && t.Kind != "swimming_pool")
                    foreach (var part in t.Parts) Add(areas, part, left, top, unit, close: true);
                else if (t.Shape == MapShape.Line && !(t.Number("layer") < 0) && !t.Flag("tunnel"))
                    foreach (var part in t.Parts) Add(t.Kind is "river" or "canal" ? rivers : creeks, part, left, top, unit, close: false);
            }
            Fill(areas, look.Water);
            Stroke(rivers, look.Water, zoom >= 14 ? 3 : zoom >= 11 ? 1.6f : 1);
            if (zoom >= 13) Stroke(creeks, look.Water, zoom >= 16 ? 1.8f : 1);
        }

        private void Buildings()
        {
            if (zoom < 15.5) return;
            using var built = new SKPathBuilder();
            foreach (var (t, left, top, unit) in Things("buildings"))
                if (t.Shape == MapShape.Area && t.Kind == "building")
                    foreach (var part in t.Parts) Add(built, part, left, top, unit, close: true);
            using var path = built.Detach();
            Fill(path, look.Building);
            Stroke(path, look.BuildingEdge, 0.6f);
        }

        private void Borders()
        {
            if (zoom > 13) return;
            using var path = new SKPathBuilder();
            foreach (var (t, left, top, unit) in Things("boundaries"))
                if (t.Shape == MapShape.Line && t.Kind is "country" or "region")
                    foreach (var part in t.Parts) Add(path, part, left, top, unit, close: false);
            using var dash = SKPathEffect.CreateDash([5, 4], 0);
            Stroke(path, look.Border, 1.2f, dash);
        }

        private void Fill(SKPathBuilder built, SKColor colour)
        {
            using var path = built.Detach();
            Fill(path, colour);
        }

        private void Stroke(SKPathBuilder built, SKColor colour, float wide, SKPathEffect? dash = null, SKStrokeCap cap = SKStrokeCap.Round)
        {
            using var path = built.Detach();
            Stroke(path, colour, wide, dash, cap);
        }

        private void Fill(SKPath path, SKColor colour)
        {
            if (path.IsEmpty) return;
            using var paint = new SKPaint { IsAntialias = true, Color = colour };
            canvas.DrawPath(path, paint);
        }

        private void Stroke(SKPath path, SKColor colour, float wide, SKPathEffect? dash = null, SKStrokeCap cap = SKStrokeCap.Round)
        {
            if (path.IsEmpty || wide <= 0) return;
            using var paint = new SKPaint
            {
                IsAntialias = true, Color = colour, Style = SKPaintStyle.Stroke, StrokeWidth = wide, StrokeJoin = SKStrokeJoin.Round, StrokeCap = cap, PathEffect = dash,
            };
            canvas.DrawPath(path, paint);
        }

        // ---------- roads ----------

        private static Road? RoadOf(MapThing t) => t.Kind switch
        {
            "highway" => Road.Motorway,
            "major_road" => t.Detail switch
            {
                "trunk" or "trunk_link" => Road.Trunk,
                "primary" or "primary_link" => Road.Primary,
                "secondary" or "secondary_link" => Road.Secondary,
                _ => Road.Tertiary,
            },
            "minor_road" => t.Detail is "service" ? Road.Service : Road.Minor,
            "other" => t.Detail is "living_street" ? Road.Minor : t.Detail is "busway" ? Road.Service : null,
            // never the inside of a building, nor every footpath beside a street
            "path" => t.Detail is "corridor" or "sidewalk" or "crossing" ? null : Road.Path,
            _ => null,
        };

        private const float LinkShare = 0.62f;

        private void Roads()
        {
            var kinds = Enum.GetValues<Road>().Length;
            // each kind of road apart, a slip road narrower than the road it leaves; under the ground, on it, and over it
            var built = new SKPathBuilder[3, kinds, 2];
            for (var i = 0; i < 3; i++)
                for (var k = 0; k < kinds; k++)
                    for (var l = 0; l < 2; l++) built[i, k, l] = new SKPathBuilder();
            using SKPathBuilder rail = new(), runway = new(), taxiway = new();
            foreach (var (t, left, top, unit) in Things("roads"))
            {
                if (t.Shape != MapShape.Line) continue;
                if (RoadOf(t) is { } road)
                {
                    var level = t.Flag("is_tunnel") ? 0 : t.Flag("is_bridge") ? 2 : 1;
                    if (road == Road.Path && level == 0) continue;
                    foreach (var part in t.Parts) Add(built[level, (int)road, t.Flag("is_link") ? 1 : 0], part, left, top, unit, close: false);
                }
                else if (t.Kind == "rail" && t.Detail is not ("station" or "disused" or "abandoned" or "construction") && !t.Flag("is_tunnel") && t.Text("service").Length == 0)
                    foreach (var part in t.Parts) Add(rail, part, left, top, unit, close: false);
                else if (t.Kind == "aeroway")
                    foreach (var part in t.Parts) Add(t.Detail == "runway" ? runway : taxiway, part, left, top, unit, close: false);
            }

            var paths = new SKPath[3, kinds, 2];
            for (var i = 0; i < 3; i++)
                for (var k = 0; k < kinds; k++)
                    for (var l = 0; l < 2; l++)
                    {
                        paths[i, k, l] = built[i, k, l].Detach();
                        built[i, k, l].Dispose();
                    }

            Stroke(runway, look.Paved, (float)Math.Pow(2, zoom - 12.4), cap: SKStrokeCap.Butt);
            Stroke(taxiway, look.Paved, (float)Math.Pow(2, zoom - 14), cap: SKStrokeCap.Butt);

            // tunnels, thinner and paler than what's over them
            for (var k = 1; k < kinds; k++)
                for (var l = 1; l >= 0; l--)
                {
                    using var dash = SKPathEffect.CreateDash([3, 3], 0);
                    var w = MapLook.Width((Road)k, zoom) * (l == 1 ? LinkShare : 1);
                    if (w >= 2) Stroke(paths[0, k, l], look.RoadEdge.WithAlpha(150), w, null, SKStrokeCap.Butt);
                    if (w >= 2) Stroke(paths[0, k, l], look.Land, w - 1.4f, null, SKStrokeCap.Butt);
                }

            using (var steps = SKPathEffect.CreateDash([2.5f, 2.5f], 0)) Stroke(paths[1, (int)Road.Path, 0], look.Path, MapLook.Width(Road.Path, zoom), steps);
            using (var lines = rail.Detach()) Rails(lines);
            for (var level = 1; level < 3; level++)
            {
                // on the ground every edge first, so roads run into each other; a bridge's edge shows over what it crosses
                for (var k = 1; k < kinds; k++)
                    for (var l = 1; l >= 0; l--) Edge(paths[level, k, l], (Road)k, l == 1, l == 1 || level == 2);
                for (var k = 1; k < kinds; k++)
                    for (var l = 1; l >= 0; l--) Surface(paths[level, k, l], (Road)k, l == 1, l == 1 || level == 2);
            }
            foreach (var p in paths) p.Dispose();
        }

        private void Edge(SKPath path, Road road, bool link, bool square)
        {
            var w = MapLook.Width(road, zoom) * (link ? LinkShare : 1);
            if (w < 1.6f) return;
            var edge = road == Road.Motorway ? look.MotorwayEdge : road >= Road.Secondary ? look.MainEdge : look.RoadEdge;
            Stroke(path, edge, w + (zoom >= 15 ? 1.8f : 1.2f), cap: square ? SKStrokeCap.Butt : SKStrokeCap.Round);
        }

        private void Surface(SKPath path, Road road, bool link, bool square)
        {
            var w = MapLook.Width(road, zoom) * (link ? LinkShare : 1);
            // one too thin for an edge has a colour of its own, or it couldn't be seen
            var colour = w < 1.6f
                ? road == Road.Motorway ? look.ThinMotorway : road >= Road.Secondary ? look.ThinMain : look.ThinRoad
                : road == Road.Motorway ? look.Motorway : road >= Road.Secondary ? look.MainRoad : look.Road;
            // a slip road or a bridge stops square where it meets the road it joins
            Stroke(path, colour, w, cap: square ? SKStrokeCap.Butt : SKStrokeCap.Round);
        }

        private void Rails(SKPath rail)
        {
            if (zoom < 11) return;
            Stroke(rail, look.Rail, zoom >= 15 ? 1.6f : 1);
            if (zoom < 14) return;
            using var sleepers = SKPathEffect.CreateDash([1.4f, 8], 0);
            Stroke(rail, look.Rail, zoom >= 16 ? 6 : 4.5f, sleepers, SKStrokeCap.Butt);
        }

        // ---------- names ----------

        private void Names()
        {
            Places();
            Shields();
            Stations();
            RoadNames();
            if (zoom >= 14) Spots();
            if (zoom >= 17) Numbers();
        }

        private bool Free(SKRect box)
        {
            if (box.Left < 4 || box.Top < 4 || box.Right > width - 4 || box.Bottom > height - 4) return false;
            foreach (var t in taken)
                if (t.IntersectsWith(box)) return false;
            return true;
        }

        private void Write(string text, float x, float y, SKFont font, SKColor colour, SKTextAlign align = SKTextAlign.Center, float halo = 3.2f)
        {
            using var edge = new SKPaint { IsAntialias = true, Color = look.Land.WithAlpha(235), Style = SKPaintStyle.Stroke, StrokeWidth = halo, StrokeJoin = SKStrokeJoin.Round };
            using var fill = new SKPaint { IsAntialias = true, Color = colour };
            canvas.DrawText(text, x, y, align, font, edge);
            canvas.DrawText(text, x, y, align, font, fill);
        }

        private static SKFont Font(SKTypeface face, float size) => new(face, size) { Edging = SKFontEdging.Antialias, Subpixel = true, Hinting = SKFontHinting.None };

        /// <summary>Cities, towns and suburbs: the biggest first, each name once.</summary>
        private void Places()
        {
            var places = new List<(string Name, int Rank, double People, SKPoint At)>();
            foreach (var (t, left, top, unit) in Things("places").Concat(Things("pois").Where((p) => p.Thing.Kind == "administrative")))
            {
                var name = t.Text("name:en") is { Length: > 0 } en ? en : t.Text("name");
                if (t.Shape != MapShape.Point || name.Length is 0 or > 40 || t.Number("min_zoom") > zoom + 0.5) continue;
                var rank = (t.Kind, t.Detail) switch
                {
                    ("locality", "city") => 0,
                    ("locality", "town") => 1,
                    (_, "suburb") or ("locality", "village") or ("administrative", _) => 2,
                    ("neighbourhood", _) or ("locality", _) => 3,
                    _ => 9,
                };
                // the smallest places only up close
                if (rank == 9 || (rank == 3 && zoom < 15)) continue;
                places.Add((name, rank, t.Number("population_rank") ?? 0, new SKPoint(left + (t.Parts[0][0] * unit), top + (t.Parts[0][1] * unit))));
            }
            var said = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in places.OrderBy((p) => p.Rank).ThenByDescending((p) => p.People).ThenBy((p) => p.Name, StringComparer.Ordinal))
            {
                if (said.Contains(p.Name)) continue;
                using var font = Font(p.Rank <= 1 ? Bold : Semibold, p.Rank switch { 0 => 17, 1 => 14.5f, 2 => zoom >= 13 ? 13 : 11.5f, _ => 11 });
                var lines = Lines(p.Name, font, 96);
                var line = font.Size * 1.16f;
                var w = lines.Max((l) => font.MeasureText(l));
                var tall = line * lines.Count;
                // a name the pin or another name is on moves down or up a little: it names an area, not a spot
                foreach (var shift in (float[])[0, 40, -56, 70, -84])
                {
                    var box = SKRect.Create(p.At.X - (w / 2) - 5, p.At.Y + shift - (tall / 2) - 3, w + 10, tall + 6);
                    if (!Free(box)) continue;
                    taken.Add(box);
                    said.Add(p.Name);
                    for (var i = 0; i < lines.Count; i++) Write(lines[i], p.At.X, box.Top + 3 + (line * i) + (font.Size * 0.93f), font, p.Rank <= 2 ? look.Words : look.QuietWords, halo: 3.6f);
                    break;
                }
            }
        }

        private static List<string> Lines(string text, SKFont font, float wide)
        {
            var lines = new List<string>();
            foreach (var word in text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                if (lines.Count > 0 && font.MeasureText(lines[^1] + " " + word) <= wide) lines[^1] += " " + word;
                else lines.Add(word);
            }
            return lines;
        }

        /// <summary>The big roads' numbers, as their signs show them: M1 in gold on green, a state route's in a white box.</summary>
        private void Shields()
        {
            var put = new List<(string Text, SKPoint At)>();
            using var font = Font(Bold, 10);
            foreach (var (line, t) in LinesOf((t) => t.Kind is "highway" or "major_road" && t.Text("shield_text").Length > 0 && !t.Flag("is_link"))
                .OrderByDescending((l) => RoadOf(l.Thing)).ThenByDescending((l) => Length(l.Line)))
            {
                var road = RoadOf(t)!.Value;
                if (zoom < 12 && road < Road.Trunk) continue;
                var text = t.Text("shield_text");
                if (text.Length > 4) continue;
                var w = Math.Max(18, font.MeasureText(text) + 9);
                using var path = Path(line);
                using var measure = new SKPathMeasure(path);
                for (var d = Math.Min(60, measure.Length / 2); d <= measure.Length; d += 24)
                {
                    if (!measure.GetPosition(d, out var at) || put.Any((p) => p.Text == text && SKPoint.Distance(p.At, at) < 230)) continue;
                    var box = SKRect.Create(at.X - (w / 2), at.Y - 8, w, 16);
                    var room = box;
                    room.Inflate(3, 3);
                    if (!Free(room)) continue;
                    taken.Add(room);
                    put.Add((text, at));
                    var lettered = char.IsAsciiLetter(text[0]);
                    using var back = new SKPaint { IsAntialias = true, Color = lettered ? new SKColor(0x0B, 0x6B, 0x43) : SKColors.White };
                    using var edge = new SKPaint { IsAntialias = true, Color = lettered ? SKColors.White : new SKColor(0x42, 0x42, 0x45), Style = SKPaintStyle.Stroke, StrokeWidth = 1.2f };
                    using var ink = new SKPaint { IsAntialias = true, Color = lettered ? new SKColor(0xFF, 0xD8, 0x4A) : new SKColor(0x1D, 0x1D, 0x1F) };
                    canvas.DrawRoundRect(box, 4, 4, back);
                    canvas.DrawRoundRect(box, 4, 4, edge);
                    canvas.DrawText(text, at.X, at.Y + 3.6f, SKTextAlign.Center, font, ink);
                }
            }
        }

        private void Stations()
        {
            if (zoom < 13) return;
            using var font = Font(Semibold, 11);
            var said = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (t, left, top, unit) in Things("pois"))
            {
                if (t.Shape != MapShape.Point || t.Kind != "station" || t.Text("name").Length is 0 or > 40) continue;
                var name = t.Text("name");
                if (said.Contains(name)) continue;
                var at = new SKPoint(left + (t.Parts[0][0] * unit), top + (t.Parts[0][1] * unit));
                var w = font.MeasureText(name);
                foreach (var right in (bool[])[true, false])
                {
                    var box = SKRect.Create(right ? at.X - 7 : at.X - 12 - w, at.Y - 8, w + 19, 16);
                    if (!Free(box)) continue;
                    taken.Add(box);
                    said.Add(name);
                    using var ring = new SKPaint { IsAntialias = true, Color = look.Land };
                    using var dot = new SKPaint { IsAntialias = true, Color = look.StationWords };
                    canvas.DrawCircle(at, 5.6f, ring);
                    canvas.DrawCircle(at, 4, dot);
                    Write(name, right ? at.X + 9 : at.X - 9, at.Y + 4, font, look.StationWords, right ? SKTextAlign.Left : SKTextAlign.Right);
                    break;
                }
            }
        }

        // ---------- names along roads ----------

        private IEnumerable<(SKPoint[] Line, MapThing Thing)> LinesOf(Func<MapThing, bool> which, string layer = "roads")
        {
            foreach (var (t, left, top, unit) in Things(layer))
            {
                if (t.Shape != MapShape.Line || !which(t)) continue;
                foreach (var part in t.Parts)
                {
                    var line = new SKPoint[part.Length / 2];
                    for (var i = 0; i < line.Length; i++) line[i] = new SKPoint(left + (part[i * 2] * unit), top + (part[(i * 2) + 1] * unit));
                    yield return (line, t);
                }
            }
        }

        private static float Length(SKPoint[] line)
        {
            var n = 0f;
            for (var i = 1; i < line.Length; i++) n += SKPoint.Distance(line[i - 1], line[i]);
            return n;
        }

        private static SKPath Path(SKPoint[] line)
        {
            using var built = new SKPathBuilder();
            built.AddPoly(line, close: false);
            return built.Detach();
        }

        /// <summary>Runs of the same road joined end to end, so a name has the whole road to go along.</summary>
        private static List<SKPoint[]> Joined(IEnumerable<SKPoint[]> lines)
        {
            var left = lines.Where((l) => l.Length > 1).ToList();
            var whole = new List<SKPoint[]>();
            while (left.Count > 0)
            {
                var run = left[^1].ToList();
                left.RemoveAt(left.Count - 1);
                for (var grew = true; grew;)
                {
                    grew = false;
                    for (var i = left.Count - 1; i >= 0; i--)
                    {
                        var l = left[i];
                        if (Near(run[^1], l[0])) run.AddRange(l.Skip(1));
                        else if (Near(run[^1], l[^1])) run.AddRange(l.Reverse().Skip(1));
                        else if (Near(run[0], l[^1])) run.InsertRange(0, l.SkipLast(1));
                        else if (Near(run[0], l[0])) run.InsertRange(0, l.Reverse().SkipLast(1));
                        else continue;
                        left.RemoveAt(i);
                        grew = true;
                    }
                }
                whole.Add([.. run]);
            }
            return whole;

            static bool Near(SKPoint a, SKPoint b) => SKPoint.DistanceSquared(a, b) < 1.5f;
        }

        private void RoadNames()
        {
            var roads = LinesOf((t) => t.Text("name").Length is > 0 and <= 48 && RoadOf(t) is { } r && Named(r) && !t.Flag("is_link") && !t.Flag("is_tunnel") && t.Detail != "sidewalk")
                .GroupBy((l) => (Name: Short(l.Thing.Text("name")), Road: RoadOf(l.Thing)!.Value))
                .Select((g) => (g.Key.Name, g.Key.Road, Lines: Joined(g.Select((l) => l.Line))))
                .OrderByDescending((g) => g.Road).ThenByDescending((g) => g.Lines.Max(Length)).ThenBy((g) => g.Name, StringComparer.Ordinal);
            var put = new List<(string Name, SKPoint At)>();
            foreach (var (name, road, lines) in roads)
            {
                using var font = Font(Semibold, road >= Road.Secondary ? 12 : road >= Road.Tertiary ? 11.5f : road >= Road.Minor ? 11 : 10);
                foreach (var line in lines.OrderByDescending(Length)) Along(name, line, font, road >= Road.Tertiary ? look.Words : look.RoadWords, put);
            }
        }

        private bool Named(Road r) => r switch
        {
            Road.Motorway or Road.Trunk or Road.Primary => zoom >= 13.5,
            Road.Secondary => zoom >= 13.5,
            Road.Tertiary => zoom >= 14,
            Road.Minor => zoom >= 15,
            _ => zoom >= 16,
        };

        /// <summary>A name along its road, the right way up, where the road's straightest and nearest the middle; again further
        /// on along a long one.</summary>
        private void Along(string name, SKPoint[] line, SKFont font, SKColor colour, List<(string Name, SKPoint At)> put)
        {
            var w = font.MeasureText(name);
            using var path = Path(line);
            using var measure = new SKPathMeasure(path);
            var spare = measure.Length - w - 10;
            if (spare < 0) return;
            var best = new List<(float Score, float Start)>();
            for (var start = 5f; start <= spare + 5; start += 9)
            {
                if (Bend(measure, start, w) is not { } bend) continue;
                measure.GetPosition(start + (w / 2), out var middle);
                if (middle.X < 0 || middle.Y < 0 || middle.X > width || middle.Y > height) continue;
                best.Add((bend + (SKPoint.Distance(middle, new SKPoint(width / 2, height / 2)) * 0.12f), start));
            }
            foreach (var (_, start) in best.OrderBy((b) => b.Score))
            {
                measure.GetPosition(start + (w / 2), out var middle);
                if (put.Any((p) => p.Name == name && SKPoint.Distance(p.At, middle) < 240)) continue;
                var boxes = new List<SKRect>();
                var free = true;
                for (var d = 0f; d <= w && free; d += font.Size * 0.8f)
                {
                    measure.GetPosition(start + d, out var at);
                    var box = SKRect.Create(at.X - (font.Size * 0.66f), at.Y - (font.Size * 0.66f), font.Size * 1.32f, font.Size * 1.32f);
                    free = Free(box);
                    boxes.Add(box);
                }
                if (!free) continue;
                taken.AddRange(boxes);
                put.Add((name, middle));
                measure.GetPosition(start, out var from);
                measure.GetPosition(start + w, out var to);
                using var stretch = measure.GetSegment(start, start + w + 1, true);
                if (stretch is null) continue;
                // the other way round when it would read upside down
                var points = stretch.Points;
                if (to.X < from.X) Array.Reverse(points);
                using var piece = Path(points);
                using var blob = SKTextBlob.CreatePathPositioned(name, font, piece, SKTextAlign.Left, new SKPoint(0.5f, font.Size * 0.35f));
                if (blob is null) continue;
                using var edge = new SKPaint { IsAntialias = true, Color = look.Land.WithAlpha(235), Style = SKPaintStyle.Stroke, StrokeWidth = 3, StrokeJoin = SKStrokeJoin.Round };
                using var fill = new SKPaint { IsAntialias = true, Color = colour };
                canvas.DrawText(blob, 0, 0, edge);
                canvas.DrawText(blob, 0, 0, fill);
            }
        }

        /// <summary>How much a stretch of road turns, in degrees; null when it turns too sharply to write along.</summary>
        private static float? Bend(SKPathMeasure measure, float start, float length)
        {
            float total = 0;
            SKPoint? before = null;
            for (var d = 0f; d <= length; d += 6)
            {
                if (!measure.GetTangent(start + d, out var t)) return null;
                if (before is { } b)
                {
                    var turn = Math.Abs(MathF.Atan2((b.X * t.Y) - (b.Y * t.X), (b.X * t.X) + (b.Y * t.Y))) * 180 / MathF.PI;
                    if (turn > 22) return null;
                    total += turn;
                }
                before = t;
            }
            return total <= 70 ? total : null;
        }

        private static readonly Dictionary<string, string> Shorter = new(StringComparer.Ordinal)
        {
            ["Road"] = "Rd", ["Street"] = "St", ["Avenue"] = "Ave", ["Drive"] = "Dr", ["Court"] = "Ct", ["Place"] = "Pl", ["Crescent"] = "Cres", ["Highway"] = "Hwy", ["Parade"] = "Pde",
            ["Terrace"] = "Tce", ["Circuit"] = "Cct", ["Boulevard"] = "Blvd", ["Lane"] = "Ln", ["Motorway"] = "Mwy", ["Freeway"] = "Fwy", ["Close"] = "Cl", ["Esplanade"] = "Esp",
        };

        /// <summary>A road's name as its sign says it: "Peachey Rd".</summary>
        private static string Short(string name)
        {
            var at = name.LastIndexOf(' ');
            return at > 0 && Shorter.TryGetValue(name[(at + 1)..], out var s) ? name[..(at + 1)] + s : name;
        }

        /// <summary>Parks and water, where there's room left.</summary>
        private void Spots()
        {
            using var font = Font(Medium, 10.5f);
            var said = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (t, left, top, unit) in Things("pois").Concat(Things("water")))
            {
                var park = t.Kind is "park" or "golf_course" or "recreation_ground" or "nature_reserve" or "garden";
                var water = t.Kind is "water" or "bay" or "lake" or "reservoir" or "strait" or "ocean" or "sea";
                var name = t.Text("name");
                if (t.Shape != MapShape.Point || (!park && !water) || name.Length is 0 or > 36 || t.Number("min_zoom") > zoom || said.Contains(name)) continue;
                var at = new SKPoint(left + (t.Parts[0][0] * unit), top + (t.Parts[0][1] * unit));
                var lines = Lines(name, font, 84);
                var line = font.Size * 1.18f;
                var w = lines.Max((l) => font.MeasureText(l));
                var box = SKRect.Create(at.X - (w / 2) - 5, at.Y - (line * lines.Count / 2) - 3, w + 10, (line * lines.Count) + 6);
                if (!Free(box)) continue;
                taken.Add(box);
                said.Add(name);
                for (var i = 0; i < lines.Count; i++) Write(lines[i], at.X, box.Top + 3 + (line * i) + (font.Size * 0.93f), font, park ? look.ParkWords : look.WaterWords);
            }
        }

        /// <summary>House numbers, up close: how a business finds its own gate.</summary>
        private void Numbers()
        {
            using var font = Font(Medium, 9.5f);
            foreach (var (t, left, top, unit) in Things("buildings"))
            {
                var number = t.Text("addr_housenumber").Replace(";", ", ", StringComparison.Ordinal);
                if (t.Shape != MapShape.Point || number.Length is 0 or > 9) continue;
                foreach (var part in t.Parts)
                {
                    var at = new SKPoint(left + (part[0] * unit), top + (part[1] * unit));
                    var w = font.MeasureText(number);
                    var box = SKRect.Create(at.X - (w / 2) - 2, at.Y - 7, w + 4, 14);
                    if (!Free(box)) continue;
                    taken.Add(box);
                    Write(number, at.X, at.Y + 3.4f, font, look.QuietWords, halo: 2.4f);
                }
            }
        }
    }
}
