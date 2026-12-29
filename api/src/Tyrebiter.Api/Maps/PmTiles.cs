using System.Buffers.Binary;
using System.IO.Compression;

namespace Tyrebiter.Api.Maps;

/// <summary>
/// The map's one file, read a tile at a time (PMTiles version 3, github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md:
/// a header, a directory saying where each tile is, more directories it points to, then the tiles). Only what a picture
/// needs is ever read: a few kilobytes of a 2.2 GB file. The directories and tiles used last are kept in memory.
/// </summary>
public sealed class PmTiles
{
    private const int HeaderLength = 127;
    /// <summary>Nothing in a map of ours is bigger than this; anything that says so is a broken file.</summary>
    private const int MostBytes = 16_000_000;

    private readonly record struct Entry(ulong Tile, long Offset, int Length, uint Run);

    private readonly IMapFile file;
    private readonly Entry[] root;
    private readonly long leavesAt, tilesAt;
    private readonly bool dirGzip, tileGzip;
    private readonly Kept<Entry[]> leaves = new(32);
    private readonly Kept<byte[]> tiles = new(96);

    /// <summary>The deepest zoom it has tiles for.</summary>
    public int MaxZoom { get; }

    /// <summary>The day its data is from.</summary>
    public string Day => file.Day;

    private PmTiles(IMapFile file, Entry[] root, long leavesAt, long tilesAt, bool dirGzip, bool tileGzip, int maxZoom)
    {
        this.file = file;
        this.root = root;
        this.leavesAt = leavesAt;
        this.tilesAt = tilesAt;
        this.dirGzip = dirGzip;
        this.tileGzip = tileGzip;
        MaxZoom = maxZoom;
    }

    /// <summary>Opens a map: its header and first directory. Throws InvalidDataException for anything that isn't one of
    /// ours: vector tiles in a version 3 file, gzipped or as they are.</summary>
    public static async Task<PmTiles> OpenAsync(IMapFile file, CancellationToken ct = default)
    {
        var h = await file.ReadAsync(0, HeaderLength, ct);
        if (h.Length < HeaderLength || !h.AsSpan(0, 7).SequenceEqual("PMTiles"u8) || h[7] != 3) throw new InvalidDataException("That isn't a version 3 PMTiles file");
        if (h[99] != 1) throw new InvalidDataException("That map isn't vector tiles");
        var dirGzip = Gzipped(h[97]);
        var tileGzip = Gzipped(h[98]);
        var root = Directory(await PieceAsync(file, Long(h, 8), Long(h, 16), ct), dirGzip);
        return new PmTiles(file, root, Long(h, 40), Long(h, 56), dirGzip, tileGzip, h[101]);
    }

    private static bool Gzipped(byte how) => how switch
    {
        1 => false,
        2 => true,
        _ => throw new InvalidDataException("That map is packed in a way we don't read"),
    };

    private static long Long(byte[] h, int at)
    {
        var v = BinaryPrimitives.ReadUInt64LittleEndian(h.AsSpan(at));
        return v <= long.MaxValue ? (long)v : throw new InvalidDataException("That map's header is broken");
    }

    private static async Task<byte[]> PieceAsync(IMapFile file, long offset, long length, CancellationToken ct)
    {
        if (length is <= 0 or > MostBytes) throw new InvalidDataException("That map has a piece of an impossible size");
        var bytes = await file.ReadAsync(offset, (int)length, ct);
        return bytes.Length == length ? bytes : throw new InvalidDataException("That map ends too soon");
    }

    /// <summary>A tile's bytes, unpacked; null when the map has nothing there.</summary>
    public async Task<byte[]?> TileAsync(int z, int x, int y)
    {
        if (z < 0 || z > MaxZoom || x < 0 || y < 0 || x >= 1 << z || y >= 1 << z) return null;
        var id = TileId(z, x, y);
        var dir = root;
        // the first directory, then at most three more (the format's own limit)
        for (var depth = 0; depth < 4; depth++)
        {
            if (Find(dir, id) is not { } e) return null;
            if (e.Run > 0)
            {
                return await tiles.GetAsync(tilesAt + e.Offset, async () =>
                {
                    var bytes = await PieceAsync(file, tilesAt + e.Offset, e.Length, CancellationToken.None);
                    return tileGzip ? Unzip(bytes) : bytes;
                });
            }
            dir = await leaves.GetAsync(e.Offset, async () => Directory(await PieceAsync(file, leavesAt + e.Offset, e.Length, CancellationToken.None), dirGzip));
        }
        return null;
    }

    private static byte[] Unzip(byte[] bytes)
    {
        using var from = new GZipStream(new MemoryStream(bytes, writable: false), CompressionMode.Decompress);
        using var to = new MemoryStream(bytes.Length * 4);
        var buffer = new byte[65536];
        int n;
        while ((n = from.Read(buffer, 0, buffer.Length)) > 0)
        {
            if (to.Length + n > MostBytes) throw new InvalidDataException("That map has a tile of an impossible size");
            to.Write(buffer, 0, n);
        }
        return to.ToArray();
    }

    private static Entry[] Directory(byte[] packed, bool gzip)
    {
        var r = new Wire(gzip ? Unzip(packed) : packed);
        var count = checked((int)r.Varint());
        if (count is 0 or > MostBytes) throw new InvalidDataException("That map's directory is broken");
        var tiles = new ulong[count];
        var runs = new uint[count];
        var lengths = new int[count];
        ulong last = 0;
        for (var i = 0; i < count; i++) tiles[i] = last += r.Varint();
        for (var i = 0; i < count; i++) runs[i] = checked((uint)r.Varint());
        for (var i = 0; i < count; i++) lengths[i] = checked((int)r.Varint());
        var entries = new Entry[count];
        for (var i = 0; i < count; i++)
        {
            var v = checked((long)r.Varint());
            // nought means straight after the one before
            var offset = v == 0 && i > 0 ? entries[i - 1].Offset + entries[i - 1].Length : v - 1;
            entries[i] = new Entry(tiles[i], offset, lengths[i], runs[i]);
        }
        return entries;
    }

    /// <summary>The entry a tile's under: the last one starting at or before it, if it reaches that far.</summary>
    private static Entry? Find(Entry[] dir, ulong id)
    {
        int lo = 0, hi = dir.Length - 1;
        while (lo <= hi)
        {
            var mid = (lo + hi) / 2;
            if (dir[mid].Tile <= id) lo = mid + 1;
            else hi = mid - 1;
        }
        if (hi < 0) return null;
        var e = dir[hi];
        return e.Run == 0 || id - e.Tile < e.Run ? e : null;
    }

    /// <summary>A tile's number: every zoom's tiles in turn, each zoom's along a Hilbert curve, so tiles beside each other
    /// are mostly beside each other in the file.</summary>
    public static ulong TileId(int z, int x, int y)
    {
        ulong id = ((1UL << (2 * z)) - 1) / 3;
        for (var s = z > 0 ? 1 << (z - 1) : 0; s > 0; s >>= 1)
        {
            var rx = (x & s) > 0 ? 1 : 0;
            var ry = (y & s) > 0 ? 1 : 0;
            id += (ulong)s * (ulong)s * (ulong)((3 * rx) ^ ry);
            if (ry != 0) continue;
            if (rx == 1)
            {
                x = s - 1 - (x & (s - 1));
                y = s - 1 - (y & (s - 1));
            }
            (x, y) = (y, x);
        }
        return id;
    }
}
