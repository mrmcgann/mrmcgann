using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using Tyrebiter.Api.Maps;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A map of a town that doesn't exist, written the way Protomaps writes Australia (PMTiles version 3, gzipped vector tiles,
/// directories that point to directories, one tile standing for a run of the same): so the tests draw and find streets
/// without the internet or anyone's real map. It's put around Yatala, whose middle the database's own places list has.
/// </summary>
internal static class SoftMap
{
    /// <summary>The middle of Yatala, QLD 4207 (place_point()).</summary>
    public const double Lat = -27.7508, Lng = 153.2198;

    private const int Extent = 4096, FirstZoom = 8, LastZoom = 15;
    private const double Reach = 0.05;

    /// <summary>One thing on it: where it goes, its layer, its shape (1 a point, 2 a line, 3 an area) and what's said of it.</summary>
    private sealed record Thing(string Layer, int Shape, (double Lat, double Lng)[] At, Dictionary<string, object> Said);

    private static Dictionary<string, object> Said(string kind, params (string Key, object Value)[] more)
    {
        var d = new Dictionary<string, object> { ["kind"] = kind };
        foreach (var (k, v) in more) d[k] = v;
        return d;
    }

    /// <summary>Quarry Road runs east and west 500 metres south of the middle, its numbers from 1 to 41 on its north side;
    /// Weighbridge Street crosses it; Lantern Court is near neither, and there's a second Quarry Road 7 km away.</summary>
    private static List<Thing> Town()
    {
        var things = new List<Thing>
        {
            new("roads", 2, [(Lat - 0.0045, Lng - 0.012), (Lat - 0.0045, Lng), (Lat - 0.0045, Lng + 0.012)], Said("minor_road", ("name", "Quarry Road"), ("kind_detail", "residential"))),
            new("roads", 2, [(Lat + 0.02, Lng + 0.003), (Lat - 0.02, Lng + 0.003)], Said("major_road", ("name", "Weighbridge Street"), ("kind_detail", "secondary"))),
            new("roads", 2, [(Lat + 0.009, Lng - 0.009), (Lat + 0.011, Lng - 0.009)], Said("minor_road", ("name", "Lantern Court"), ("kind_detail", "residential"))),
            new("roads", 2, [(Lat + 0.045, Lng - 0.045), (Lat + 0.045, Lng - 0.03)], Said("minor_road", ("name", "Quarry Road"), ("kind_detail", "residential"))),
            new("roads", 2, [(Lat + 0.05, Lng - 0.02), (Lat - 0.05, Lng - 0.02)], Said("highway", ("name", "Gumtree Motorway"), ("kind_detail", "motorway"), ("shield_text", "M9"), ("is_bridge", true))),
            new("water", 3, [(Lat + 0.03, Lng + 0.02), (Lat + 0.03, Lng + 0.04), (Lat - 0.03, Lng + 0.04), (Lat - 0.03, Lng + 0.02), (Lat + 0.03, Lng + 0.02)], Said("lake")),
            new("landuse", 3, [(Lat + 0.006, Lng + 0.006), (Lat + 0.006, Lng + 0.012), (Lat + 0.002, Lng + 0.012), (Lat + 0.002, Lng + 0.006), (Lat + 0.006, Lng + 0.006)], Said("park")),
            new("places", 1, [(Lat + 0.001, Lng - 0.004)], Said("locality", ("name", "Tyreton"), ("kind_detail", "suburb"), ("min_zoom", 9L), ("population_rank", 7L))),
        };
        // the streets around its middle, so a picture of it reads as a town's (the apps' saved pictures: tests/fixtures/api)
        void Street(string name, string detail, params (double Lat, double Lng)[] at) =>
            things.Add(new("roads", 2, [.. at.Select((p) => (Lat + p.Lat, Lng + p.Lng))], Said(detail is "secondary" or "tertiary" ? "major_road" : "minor_road", ("name", name), ("kind_detail", detail))));
        void Area(string layer, string kind, params (double Lat, double Lng)[] at) =>
            things.Add(new(layer, 3, [.. at.Append(at[0]).Select((p) => (Lat + p.Lat, Lng + p.Lng))], Said(kind)));
        Street("Example Road", "secondary", (0.0012, -0.021), (0.0006, -0.009), (0, 0), (-0.0002, 0.006), (0.0004, 0.021));
        Street("Foundry Street", "residential", (-0.0045, -0.0075), (0.0065, -0.0069));
        Street("Kingpin Street", "residential", (-0.0045, -0.0028), (0.0065, -0.0022));
        Street("Depot Road", "tertiary", (0.0065, -0.016), (0.0065, 0.003));
        Street("Cartage Court", "residential", (0.0032, -0.0071), (0.0034, -0.0042));
        Street("Turntable Drive", "residential", (-0.0022, 0.003), (-0.0025, 0.0075), (-0.0019, 0.0112), (-0.0001, 0.0118));
        Street("Flatbed Lane", "residential", (-0.0045, 0.0076), (-0.0025, 0.0075));
        Street("Bluegum Crescent", "residential", (0.0006, -0.0112), (0.0035, -0.0118), (0.0038, -0.0142), (0.0008, -0.0146));
        Area("water", "lake", (0.0052, 0.0082), (0.0055, 0.0095), (0.0047, 0.0104), (0.0037, 0.0098), (0.0036, 0.0086), (0.0044, 0.0079));
        Area("landuse", "industrial", (-0.0005, -0.0024), (-0.0005, 0.0026), (-0.0042, 0.0026), (-0.0042, -0.0026));
        for (var i = 0; i < 6; i++)
        {
            var at = -0.0068 + (i * 0.00155);
            Area("buildings", "building", (0.0010, at), (0.0010, at + 0.0009), (0.0005, at + 0.0009), (0.0005, at));
            things.Add(new("buildings", 1, [(Lat + 0.0007, Lng + at + 0.0004)], Said("address", ("addr_housenumber", $"{20 + (i * 2)}"))));
        }
        for (var n = 1; n <= 41; n += 2)
            things.Add(new("buildings", 1, [(Lat - 0.0043, Lng - 0.0105 + (n * 0.0005))], Said("address", ("addr_housenumber", n == 21 ? "19-21" : $"{n}"))));
        // number 9 on Weighbridge Street, right by Quarry Road's corner: never taken for Quarry Road's
        things.Add(new("buildings", 1, [(Lat - 0.0038, Lng + 0.0031)], Said("address", ("addr_housenumber", "9"))));
        return things;
    }

    /// <summary>Writes it to a file of its own and says where.</summary>
    public static string Write()
    {
        var path = Path.Combine(Path.GetTempPath(), $"tyrebiter-map-{Guid.NewGuid():N}.pmtiles");
        File.WriteAllBytes(path, Bytes());
        return path;
    }

    private static byte[] Bytes()
    {
        var town = Town();
        var tiles = new SortedDictionary<ulong, byte[]>();
        for (var z = FirstZoom; z <= LastZoom; z++)
        {
            int side = 1 << z;
            int X(double lng) => (int)(Flat.X(lng) * side);
            int Y(double lat) => (int)(Flat.Y(lat) * side);
            for (var x = X(Lng - Reach); x <= X(Lng + Reach); x++)
                for (var y = Y(Lat + Reach); y <= Y(Lat - Reach); y++)
                    tiles[PmTiles.TileId(z, x, y)] = Zip(Tile(town, z, x, y));
        }
        // the same tile many times over is kept once, and one entry says how many in a row it stands for
        using var data = new MemoryStream();
        var kept = new Dictionary<string, long>();
        var entries = new List<(ulong Tile, long Offset, int Length, uint Run)>();
        foreach (var (id, tile) in tiles)
        {
            var key = Convert.ToBase64String(tile);
            if (!kept.TryGetValue(key, out var at))
            {
                kept[key] = at = data.Position;
                data.Write(tile);
            }
            if (entries.Count > 0 && entries[^1] is var last && last.Offset == at && last.Tile + last.Run == id) entries[^1] = last with { Run = last.Run + 1 };
            else entries.Add((id, at, tile.Length, 1));
        }
        // the first directory points to smaller ones, forty tiles in each, as a big map's does
        using var leaves = new MemoryStream();
        var root = new List<(ulong Tile, long Offset, int Length, uint Run)>();
        foreach (var chunk in entries.Chunk(40))
        {
            var leaf = Zip(Directory(chunk));
            root.Add((chunk[0].Tile, leaves.Position, leaf.Length, 0));
            leaves.Write(leaf);
        }
        var first = Zip(Directory(root));
        var about = Zip("{}"u8.ToArray());
        var header = new byte[127];
        "PMTiles"u8.CopyTo(header);
        header[7] = 3;
        void Put(int at, long v) => BinaryPrimitives.WriteUInt64LittleEndian(header.AsSpan(at), (ulong)v);
        long rootAt = header.Length, aboutAt = rootAt + first.Length, leavesAt = aboutAt + about.Length, dataAt = leavesAt + leaves.Length;
        (long At, long V)[] fields = [(8, rootAt), (16, first.Length), (24, aboutAt), (32, about.Length), (40, leavesAt), (48, leaves.Length), (56, dataAt), (64, data.Length),
            (72, tiles.Count), (80, entries.Count), (88, kept.Count)];
        foreach (var (at, v) in fields) Put((int)at, v);
        (header[96], header[97], header[98], header[99], header[100], header[101]) = (1, 2, 2, 1, FirstZoom, LastZoom);
        return [.. header, .. first, .. about, .. leaves.ToArray(), .. data.ToArray()];
    }

    private static byte[] Directory(IReadOnlyList<(ulong Tile, long Offset, int Length, uint Run)> entries)
    {
        using var s = new MemoryStream();
        Varint(s, (ulong)entries.Count);
        ulong last = 0;
        foreach (var e in entries)
        {
            Varint(s, e.Tile - last);
            last = e.Tile;
        }
        foreach (var e in entries) Varint(s, e.Run);
        foreach (var e in entries) Varint(s, (ulong)e.Length);
        for (var i = 0; i < entries.Count; i++)
            Varint(s, i > 0 && entries[i].Offset == entries[i - 1].Offset + entries[i - 1].Length ? 0 : (ulong)entries[i].Offset + 1);
        return s.ToArray();
    }

    /// <summary>One tile: each layer with the things on it, their corners counted from the tile's own corner.</summary>
    private static byte[] Tile(List<Thing> town, int z, int x, int y)
    {
        using var tile = new MemoryStream();
        // the ground, the same in every tile, so a place with nothing on it is the same tile as the next one
        using var ground = new MemoryStream();
        Text(ground, 1, "earth");
        Tag(ground, 15, 0);
        Varint(ground, 2);
        Bytes(tile, 3, ground.ToArray());
        foreach (var layer in town.GroupBy((t) => t.Layer))
        {
            using var body = new MemoryStream();
            Text(body, 1, layer.Key);
            var keys = new List<string>();
            var values = new List<object>();
            var any = false;
            foreach (var t in layer)
            {
                var at = t.At.Select((p) => (X: (int)Math.Round(((Flat.X(p.Lng) * (1 << z)) - x) * Extent), Y: (int)Math.Round(((Flat.Y(p.Lat) * (1 << z)) - y) * Extent))).ToArray();
                // near enough to show at its edge
                if (at.Max((p) => p.X) < -200 || at.Min((p) => p.X) > Extent + 200 || at.Max((p) => p.Y) < -200 || at.Min((p) => p.Y) > Extent + 200) continue;
                any = true;
                using var feature = new MemoryStream();
                using var tags = new MemoryStream();
                foreach (var (k, v) in t.Said)
                {
                    Varint(tags, (ulong)Index(keys, k));
                    Varint(tags, (ulong)Index(values, v));
                }
                Bytes(feature, 2, tags.ToArray());
                Tag(feature, 3, 0);
                Varint(feature, (ulong)t.Shape);
                Bytes(feature, 4, Geometry(t.Shape, at));
                Bytes(body, 2, feature.ToArray());
            }
            if (!any) continue;
            foreach (var k in keys) Text(body, 3, k);
            foreach (var v in values)
            {
                using var value = new MemoryStream();
                if (v is string text) Text(value, 1, text);
                else
                {
                    Tag(value, v is bool ? 7 : 5, 0);
                    Varint(value, v is bool b ? b ? 1UL : 0 : (ulong)(long)v);
                }
                Bytes(body, 4, value.ToArray());
            }
            Tag(body, 5, 0);
            Varint(body, Extent);
            Tag(body, 15, 0);
            Varint(body, 2);
            Bytes(tile, 3, body.ToArray());
        }
        return tile.ToArray();
    }

    private static byte[] Geometry(int shape, (int X, int Y)[] at)
    {
        using var s = new MemoryStream();
        int px = 0, py = 0;
        void Move((int X, int Y) p)
        {
            Varint(s, Zig(p.X - px));
            Varint(s, Zig(p.Y - py));
            (px, py) = p;
        }
        Varint(s, (1 << 3) | 1);
        Move(at[0]);
        if (shape > 1)
        {
            var rest = shape == 3 ? at[1..^1] : at[1..];
            Varint(s, ((ulong)rest.Length << 3) | 2);
            foreach (var p in rest) Move(p);
        }
        if (shape == 3) Varint(s, (1 << 3) | 7);
        return s.ToArray();
    }

    private static int Index<T>(List<T> list, T value)
    {
        var i = list.IndexOf(value);
        if (i >= 0) return i;
        list.Add(value);
        return list.Count - 1;
    }

    private static ulong Zig(int n) => (ulong)(uint)((n << 1) ^ (n >> 31));

    private static void Varint(Stream s, ulong v)
    {
        while (v >= 0x80)
        {
            s.WriteByte((byte)(v | 0x80));
            v >>= 7;
        }
        s.WriteByte((byte)v);
    }

    private static void Tag(Stream s, int field, int type) => Varint(s, (ulong)((field << 3) | type));

    private static void Bytes(Stream s, int field, byte[] bytes)
    {
        Tag(s, field, 2);
        Varint(s, (ulong)bytes.Length);
        s.Write(bytes);
    }

    private static void Text(Stream s, int field, string text) => Bytes(s, field, Encoding.UTF8.GetBytes(text));

    private static byte[] Zip(byte[] bytes)
    {
        using var to = new MemoryStream();
        using (var gzip = new GZipStream(to, CompressionLevel.Fastest, leaveOpen: true)) gzip.Write(bytes);
        return to.ToArray();
    }
}
