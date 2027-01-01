using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Maps;

/// <summary>Where a street address was found, and how closely: its own number, only its street, or only its suburb.</summary>
public sealed record Found(double Lat, double Lng, string How);

/// <summary>
/// Finds a street on our own map, so a business starts putting its pin in place from its own street rather than the middle of
/// its suburb. It's only where the pin starts: the business says where it goes (the reference site's dealers drop theirs
/// themselves). Nothing's asked of anyone else, and nothing's kept.
/// </summary>
public static partial class Streets
{
    private const int StreetZoom = 14, NumberZoom = 15;
    private const double Around = 40_075_016.7;
    private static readonly HashSet<string> Roads = new(StringComparer.Ordinal) { "roads" }, Both = new(StringComparer.Ordinal) { "roads", "buildings" };

    /// <summary>One street an address names, with its number: "Unit 4/12-14 O'Brien Rd" is 12 to 14, "obrien road".</summary>
    public sealed record Street(int? From, int? To, string Name);

    [GeneratedRegex(@"\b(?:cnr|corner)\b(?:\s+of\b)?|[&,]|\band\b", RegexOptions.IgnoreCase)] private static partial Regex Between();
    [GeneratedRegex(@"^(?:(?:unit|units|shop|shops|suite|lot|level|factory|shed|building|bldg|warehouse|bay|office|site|yard|stage|flat) ?[a-z]?[0-9]*[a-z]?(?: ?- ?[0-9]+[a-z]?)?(?: ?/ ?| ))+(?=\S)", RegexOptions.IgnoreCase)]
    private static partial Regex Inside();
    [GeneratedRegex(@"^(?:[a-z]?[0-9]+[a-z]?\s*/\s*)*([0-9]{1,5})[a-z]?(?:\s*-\s*([0-9]{1,5})[a-z]?)?\s+(\S.*)$", RegexOptions.IgnoreCase)] private static partial Regex Numbered();
    [GeneratedRegex(@"^\s*([0-9]{1,5})[a-z]?(?:\s*[-–,;/]\s*([0-9]{1,5})[a-z]?)?", RegexOptions.IgnoreCase)] private static partial Regex HouseNumber();
    [GeneratedRegex(@"['’.]")] private static partial Regex Marks();
    [GeneratedRegex(@"[^a-z0-9]+")] private static partial Regex Spaces();

    /// <summary>The ends of street names as people write them, in full: Australia Post's short forms and the usual ones.</summary>
    private static readonly Dictionary<string, string> Ends = new(StringComparer.Ordinal)
    {
        ["rd"] = "road", ["st"] = "street", ["ave"] = "avenue", ["av"] = "avenue", ["dr"] = "drive", ["drv"] = "drive", ["ct"] = "court", ["crt"] = "court", ["pl"] = "place",
        ["cres"] = "crescent", ["cr"] = "crescent", ["pde"] = "parade", ["tce"] = "terrace", ["ter"] = "terrace", ["hwy"] = "highway", ["bvd"] = "boulevard", ["blvd"] = "boulevard",
        ["cl"] = "close", ["cct"] = "circuit", ["cir"] = "circle", ["gr"] = "grove", ["gve"] = "grove", ["esp"] = "esplanade", ["sq"] = "square", ["ln"] = "lane", ["la"] = "lane",
        ["mwy"] = "motorway", ["fwy"] = "freeway", ["wy"] = "way", ["pkwy"] = "parkway", ["pwy"] = "parkway", ["qy"] = "quay", ["gdns"] = "gardens", ["byp"] = "bypass", ["trk"] = "track",
    };

    /// <summary>A street's name as both sides are compared: "Mt. Lindesay Hwy" is "mount lindesay highway".</summary>
    public static string Key(string name)
    {
        var words = Spaces().Split(Marks().Replace(name.ToLowerInvariant(), "")).Where((w) => w.Length > 0).ToArray();
        for (var i = 0; i < words.Length; i++)
        {
            if (i > 0 && Ends.TryGetValue(words[i], out var full) && (i == words.Length - 1 || words[i + 1] is "north" or "south" or "east" or "west")) words[i] = full;
            else if (i == 0 && words.Length > 1) words[i] = words[i] switch { "mt" => "mount", "st" => "saint", var w => w };
        }
        return string.Join(' ', words);
    }

    /// <summary>The streets an address names, the first first.</summary>
    public static IReadOnlyList<Street> Parse(string? address)
    {
        var streets = new List<Street>();
        foreach (var piece in Between().Split(address ?? ""))
        {
            // (one space between words, so each space can only be read one way)
            var text = string.Join(' ', piece.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            if (Inside().Match(text) is { Success: true } inside && inside.Length < text.Length) text = text[inside.Length..].Trim();
            int? from = null, to = null;
            if (Numbered().Match(text) is { Success: true } m)
            {
                from = int.Parse(m.Groups[1].Value);
                to = m.Groups[2].Success ? int.Parse(m.Groups[2].Value) : from;
                if (to < from) to = from;
                text = m.Groups[3].Value;
            }
            var name = Key(text);
            if (name.Length >= 3 && !int.TryParse(name, out _)) streets.Add(new Street(from, to, name));
        }
        return streets;
    }

    /// <summary>
    /// Where to start: the address's own number on its street when the map has it, else the street where it's nearest the
    /// middle of the suburb, else the middle itself.
    /// </summary>
    public static async Task<Found> FindAsync(PmTiles map, string? address, double lat, double lng)
    {
        var middle = (X: Flat.X(lng), Y: Flat.Y(lat));
        var metres = Around * Math.Cos(lat * Math.PI / 180);
        foreach (var street in Parse(address))
        {
            // about 5 km each way first, then about 10
            foreach (var (near, far) in ((int, int)[])[(0, 2), (3, 4)])
            {
                var lines = new List<(double X, double Y)[]>();
                foreach (var tile in await Atlas.TilesAsync(map, Math.Min(StreetZoom, map.MaxZoom), Ring(middle, Math.Min(StreetZoom, map.MaxZoom), near, far), Roads))
                    lines.AddRange(Lines(tile, Math.Min(StreetZoom, map.MaxZoom)).Where((l) => l.Name == street.Name).Select((l) => l.Line));
                if (lines.Count == 0) continue;
                var spots = lines.Select((l) => Nearest(l, middle)).OrderBy((s) => s.Distance).ToList();
                if (street.From is { } from && await NumberAsync(map, street.Name, from, street.To ?? from, spots.Select((s) => (s.X, s.Y)).Concat(lines.SelectMany((l) => l)), metres) is { } at)
                    return new Found(Flat.Lat(at.Y), Flat.Lng(at.X), "number");
                return new Found(Flat.Lat(spots[0].Y), Flat.Lng(spots[0].X), "street");
            }
        }
        return new Found(lat, lng, "suburb");
    }

    /// <summary>The tiles from so many away to so many away around a place.</summary>
    private static IEnumerable<(int X, int Y)> Ring((double X, double Y) middle, int z, int near, int far)
    {
        int cx = (int)(middle.X * (1 << z)), cy = (int)(middle.Y * (1 << z));
        for (var y = cy - far; y <= cy + far; y++)
            for (var x = cx - far; x <= cx + far; x++)
                if (Math.Max(Math.Abs(x - cx), Math.Abs(y - cy)) >= near) yield return (x, y);
    }

    /// <summary>A tile's named roads, as shares of the whole world.</summary>
    private static IEnumerable<(string Name, (double X, double Y)[] Line)> Lines(MapTile tile, int z)
    {
        if (!tile.Layers.TryGetValue("roads", out var roads)) yield break;
        double size = 1.0 / (1 << z), unit = size / roads.Extent;
        foreach (var road in roads.Things)
        {
            if (road.Shape != MapShape.Line || road.Kind == "rail" || road.Text("name").Length == 0) continue;
            var name = Key(road.Text("name"));
            foreach (var part in road.Parts)
            {
                var line = new (double, double)[part.Length / 2];
                for (var i = 0; i < line.Length; i++) line[i] = ((tile.X * size) + (part[i * 2] * unit), (tile.Y * size) + (part[(i * 2) + 1] * unit));
                yield return (name, line);
            }
        }
    }

    private static (double X, double Y, double Distance) Nearest((double X, double Y)[] line, (double X, double Y) to)
    {
        var best = (X: line[0].X, Y: line[0].Y, Distance: double.MaxValue);
        for (var i = 1; i < line.Length; i++)
        {
            var (a, b) = (line[i - 1], line[i]);
            double dx = b.X - a.X, dy = b.Y - a.Y, l = (dx * dx) + (dy * dy);
            var t = l == 0 ? 0 : Math.Clamp((((to.X - a.X) * dx) + ((to.Y - a.Y) * dy)) / l, 0, 1);
            double x = a.X + (t * dx), y = a.Y + (t * dy), d = Math.Sqrt(((x - to.X) * (x - to.X)) + ((y - to.Y) * (y - to.Y)));
            if (d < best.Distance) best = (x, y, d);
        }
        return best;
    }

    /// <summary>A house number on this street: one within 90 metres of it, and nearer to it than to any other street with a
    /// name (the map has the number, not whose street it's on).</summary>
    private static async Task<(double X, double Y)?> NumberAsync(PmTiles map, string street, int from, int to, IEnumerable<(double X, double Y)> along, double metres)
    {
        var z = Math.Min(NumberZoom, map.MaxZoom);
        double size = 1.0 / (1 << z);
        var which = along.Select((p) => (X: (int)(p.X / size), Y: (int)(p.Y / size))).Distinct().Take(24).ToList();
        (double X, double Y)? best = null;
        var closest = 90 / metres;
        foreach (var tile in await Atlas.TilesAsync(map, z, which, Both))
        {
            if (!tile.Layers.TryGetValue("buildings", out var buildings)) continue;
            var lines = Lines(tile, z).ToList();
            var unit = size / buildings.Extent;
            foreach (var b in buildings.Things)
            {
                if (b.Shape != MapShape.Point || HouseNumber().Match(b.Text("addr_housenumber")) is not { Success: true } m) continue;
                int first = int.Parse(m.Groups[1].Value), last = m.Groups[2].Success ? Math.Max(first, int.Parse(m.Groups[2].Value)) : first;
                if (last < from || first > to) continue;
                var at = (X: (tile.X * size) + (b.Parts[0][0] * unit), Y: (tile.Y * size) + (b.Parts[0][1] * unit));
                double ours = double.MaxValue, others = double.MaxValue;
                foreach (var (name, line) in lines)
                {
                    var d = Nearest(line, at).Distance;
                    if (name == street) ours = Math.Min(ours, d);
                    else others = Math.Min(others, d);
                }
                if (ours >= closest || ours > others) continue;
                closest = ours;
                best = at;
            }
        }
        return best;
    }
}
