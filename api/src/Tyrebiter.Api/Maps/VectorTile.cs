using System.Buffers.Binary;
using System.Text;

namespace Tyrebiter.Api.Maps;

/// <summary>Reading a protocol buffer's bytes: varints, fixed numbers and lengths, never past its end.</summary>
public ref struct Wire(ReadOnlySpan<byte> bytes)
{
    private readonly ReadOnlySpan<byte> bytes = bytes;
    private int at;

    public readonly bool More => at < bytes.Length;

    public ulong Varint()
    {
        ulong v = 0;
        for (var shift = 0; shift < 64; shift += 7)
        {
            if (at >= bytes.Length) break;
            var b = bytes[at++];
            v |= (ulong)(b & 0x7F) << shift;
            if (b < 0x80) return v;
        }
        throw new InvalidDataException("A number in the map is broken");
    }

    /// <summary>A length and that many bytes.</summary>
    public ReadOnlySpan<byte> Bytes()
    {
        var n = Varint();
        if (n > (ulong)(bytes.Length - at)) throw new InvalidDataException("A piece of the map is cut short");
        var span = bytes.Slice(at, (int)n);
        at += (int)n;
        return span;
    }

    public ReadOnlySpan<byte> Fixed(int n)
    {
        if (n > bytes.Length - at) throw new InvalidDataException("A piece of the map is cut short");
        var span = bytes.Slice(at, n);
        at += n;
        return span;
    }

    /// <summary>Past a field we don't read.</summary>
    public void Skip(int type)
    {
        switch (type)
        {
            case 0: Varint(); break;
            case 1: Fixed(8); break;
            case 2: Bytes(); break;
            case 5: Fixed(4); break;
            default: throw new InvalidDataException("A piece of the map is of a kind we don't read");
        }
    }
}

public enum MapShape { None = 0, Point = 1, Line = 2, Area = 3 }

/// <summary>One thing on the map: a road, a park, a suburb's name. Its parts are runs of x and y in its tile's own units.</summary>
public sealed class MapThing(MapShape shape, float[][] parts, IReadOnlyList<KeyValuePair<string, object>> facts)
{
    public MapShape Shape => shape;
    public float[][] Parts => parts;

    private object? Fact(string key)
    {
        foreach (var f in facts)
            if (f.Key == key) return f.Value;
        return null;
    }

    public string Text(string key) => Fact(key) as string ?? "";
    public bool Flag(string key) => Fact(key) is true;
    public double? Number(string key) => Fact(key) is double d ? d : null;

    /// <summary>What it is ("major_road"), and more exactly ("primary").</summary>
    public string Kind { get; } = facts.FirstOrDefault((f) => f.Key == "kind").Value as string ?? "";
    public string Detail { get; } = facts.FirstOrDefault((f) => f.Key == "kind_detail").Value as string ?? "";
}

public sealed record MapLayer(string Name, float Extent, IReadOnlyList<MapThing> Things);

/// <summary>
/// A tile's layers (the Mapbox Vector Tile format, version 2: github.com/mapbox/vector-tile-spec), only the layers a
/// picture draws.
/// </summary>
public static class VectorTile
{
    public static Dictionary<string, MapLayer> Read(byte[] bytes, IReadOnlySet<string> wanted)
    {
        var layers = new Dictionary<string, MapLayer>(StringComparer.Ordinal);
        var r = new Wire(bytes);
        while (r.More)
        {
            var key = r.Varint();
            if (key != ((3 << 3) | 2))
            {
                r.Skip((int)(key & 7));
                continue;
            }
            if (Layer(r.Bytes(), wanted) is { } layer) layers[layer.Name] = layer;
        }
        return layers;
    }

    private static MapLayer? Layer(ReadOnlySpan<byte> bytes, IReadOnlySet<string> wanted)
    {
        // its name first, so one we don't draw is passed over unread
        var name = "";
        var extent = 4096f;
        var keys = new List<string>();
        var values = new List<object>();
        var r = new Wire(bytes);
        while (r.More)
        {
            var key = r.Varint();
            switch (key)
            {
                case (1 << 3) | 2: name = Encoding.UTF8.GetString(r.Bytes()); break;
                case (3 << 3) | 2: keys.Add(Encoding.UTF8.GetString(r.Bytes())); break;
                case (4 << 3) | 2: values.Add(Value(r.Bytes())); break;
                case 5 << 3: extent = r.Varint(); break;
                default: r.Skip((int)(key & 7)); break;
            }
        }
        if (!wanted.Contains(name) || extent <= 0) return null;
        var things = new List<MapThing>();
        r = new Wire(bytes);
        while (r.More)
        {
            var key = r.Varint();
            if (key == ((2 << 3) | 2)) things.Add(Thing(r.Bytes(), keys, values));
            else r.Skip((int)(key & 7));
        }
        return new MapLayer(name, extent, things);
    }

    private static object Value(ReadOnlySpan<byte> bytes)
    {
        object v = "";
        var r = new Wire(bytes);
        while (r.More)
        {
            var key = r.Varint();
            switch (key)
            {
                case (1 << 3) | 2: v = Encoding.UTF8.GetString(r.Bytes()); break;
                case (2 << 3) | 5: v = (double)BinaryPrimitives.ReadSingleLittleEndian(r.Fixed(4)); break;
                case (3 << 3) | 1: v = BinaryPrimitives.ReadDoubleLittleEndian(r.Fixed(8)); break;
                case 4 << 3: v = (double)(long)r.Varint(); break;
                case 5 << 3: v = (double)r.Varint(); break;
                case 6 << 3: v = (double)ZigZag(r.Varint()); break;
                case 7 << 3: v = r.Varint() != 0; break;
                default: r.Skip((int)(key & 7)); break;
            }
        }
        return v;
    }

    private static long ZigZag(ulong v) => (long)(v >> 1) ^ -(long)(v & 1);

    private static MapThing Thing(ReadOnlySpan<byte> bytes, List<string> keys, List<object> values)
    {
        var shape = MapShape.None;
        var facts = new List<KeyValuePair<string, object>>();
        float[][] parts = [];
        ReadOnlySpan<byte> geometry = default;
        var r = new Wire(bytes);
        while (r.More)
        {
            var key = r.Varint();
            switch (key)
            {
                case (2 << 3) | 2:
                    var t = new Wire(r.Bytes());
                    while (t.More)
                    {
                        ulong k = t.Varint(), v = t.Varint();
                        if (k < (ulong)keys.Count && v < (ulong)values.Count) facts.Add(new(keys[(int)k], values[(int)v]));
                    }
                    break;
                case 3 << 3:
                    var s = r.Varint();
                    shape = s is 1 or 2 or 3 ? (MapShape)s : MapShape.None;
                    break;
                case (4 << 3) | 2: geometry = r.Bytes(); break;
                default: r.Skip((int)(key & 7)); break;
            }
        }
        if (shape != MapShape.None) parts = Geometry(geometry, shape);
        return new MapThing(shape, parts, facts);
    }

    /// <summary>A thing's points: move, line and close, each point told by how far it is from the one before.</summary>
    private static float[][] Geometry(ReadOnlySpan<byte> bytes, MapShape shape)
    {
        var parts = new List<float[]>();
        var run = new List<float>();
        long x = 0, y = 0;
        var r = new Wire(bytes);
        while (r.More)
        {
            var command = r.Varint();
            var count = command >> 3;
            switch (command & 7)
            {
                case 1:
                case 2:
                    for (ulong i = 0; i < count; i++)
                    {
                        x += ZigZag(r.Varint());
                        y += ZigZag(r.Varint());
                        if ((command & 7) == 1 && (shape != MapShape.Point || run.Count == 0)) End();
                        run.Add(x);
                        run.Add(y);
                    }
                    break;
                case 7: End(); break;
                default: throw new InvalidDataException("A shape in the map is broken");
            }
        }
        End();
        return [.. parts];

        void End()
        {
            if (run.Count >= (shape switch { MapShape.Point => 2, MapShape.Line => 4, _ => 6 })) parts.Add([.. run]);
            run.Clear();
        }
    }
}
