using System.Buffers.Binary;
using System.Text;

namespace Tyrebiter.Api.Services;

/// <summary>
/// A video ad's MP4 (migration 146; register section 95), read from its bytes and never its name, the way the reference site asks
/// for its own ("Video in-search": 640 x 360, 16:9, 30 seconds or less): one H.264 picture, with AAC sound or none, 16:9
/// from 640 x 360 to 1920 x 1080, 1 to 30 seconds (to the nearest second), and 4,000 kbps at most (we play it as it was
/// sent). What comes back is made to start playing at once (its index, moov, before the picture, mdat: "fast start", with
/// every chunk's place in the file moved to match) and has everything but its picture and sound taken out: the movie's
/// and each track's user data and metadata (where a phone recorded it, the camera, the software), XMP, padding and any
/// track that isn't the picture or the sound. A file made to stream in pieces (fragmented MP4), a QuickTime movie, one
/// turned on its side or upside down, or anything this can't read is refused, never published as it came.
/// </summary>
public static class Mp4
{
    /// <summary>A video that passed: its clean bytes, and what the database keeps (ad_videos).</summary>
    public sealed record Video(byte[] Bytes, double Seconds, int Width, int Height, int Kbps, bool Audio);

    /// <summary>The limits (VIDEO_LIMITS in src/lib/ads.ts, through shared.json "ads").</summary>
    public sealed record Limits(double SecondsMin, double SecondsMax, int MinWidth, int MinHeight, int MaxWidth, int MaxHeight, int Kbps, long Bytes);

    private static readonly HashSet<string> Brands = ["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "iso7", "iso8", "iso9", "mp41", "mp42", "avc1", "M4V ", "M4VH", "M4VP", "MSNV", "f4v "];
    // the movie's children kept (everything else, like udta, meta and uuid, goes); a fragmented file's mvex is refused
    private static readonly HashSet<string> MoovKeep = ["mvhd", "trak", "iods"];
    private static readonly HashSet<string> TrakKeep = ["tkhd", "edts", "mdia", "tref"];

    private sealed record Box(string Type, int Start, int Head, int End)
    {
        public int Body => Start + Head;
    }

    private static string FourCc(byte[] b, int at) => Encoding.Latin1.GetString(b, at, 4);

    /// <summary>The boxes from one place to another, each whole; null when one runs past the end or is too small.</summary>
    private static List<Box>? Boxes(byte[] b, int from, int to, bool top = false)
    {
        var list = new List<Box>();
        var at = from;
        while (at < to)
        {
            if (to - at < 8) return null;
            long size = BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(at));
            var type = FourCc(b, at + 4);
            var head = 8;
            if (size == 1)
            {
                if (to - at < 16) return null;
                var large = BinaryPrimitives.ReadUInt64BigEndian(b.AsSpan(at + 8));
                if (large > (ulong)(to - at)) return null;
                size = (long)large;
                head = 16;
            }
            else if (size == 0)
            {
                // to the end of the file: only a top-level box can
                if (!top) return null;
                size = to - at;
            }
            if (type == "uuid") head += 16;
            if (size < head || size > to - at) return null;
            list.Add(new Box(type, at, head, at + (int)size));
            at += (int)size;
        }
        return list;
    }

    private static Box? Child(byte[] b, Box parent, string type, int skip = 0) =>
        Boxes(b, parent.Body + skip, parent.End)?.FirstOrDefault((x) => x.Type == type);

    /// <summary>Read an MP4 and clean it: the video, or the key of what's wrong (AD_VIDEO_ERRORS: notMp4, pieces, codec,
    /// long, short, shape, turned, bitrate, unreadable).</summary>
    public static (Video? Video, string? Problem) Check(byte[] file, Limits max)
    {
        try
        {
            return CheckCore(file, max);
        }
        catch (Exception e) when (e is ArgumentOutOfRangeException or IndexOutOfRangeException or ArgumentException or OverflowException)
        {
            return (null, "unreadable");
        }
    }

    private static (Video? Video, string? Problem) CheckCore(byte[] b, Limits max)
    {
        if (b.Length < 16 || FourCc(b, 4) != "ftyp") return (null, "notMp4");
        var top = Boxes(b, 0, b.Length, top: true);
        if (top is null || top.Count == 0 || top[0].Type != "ftyp") return (null, "unreadable");
        var ftyp = top[0];
        if (ftyp.End - ftyp.Body < 8) return (null, "notMp4");
        var brands = new List<string> { FourCc(b, ftyp.Body) };
        for (var brand = ftyp.Body + 8; brand + 4 <= ftyp.End; brand += 4) brands.Add(FourCc(b, brand));
        if (!brands.Any(Brands.Contains)) return (null, "notMp4");
        if (top.Any((x) => x.Type is "moof" or "mfra" or "styp" or "sidx")) return (null, "pieces");
        var moovs = top.Where((x) => x.Type == "moov").ToList();
        var mdats = top.Where((x) => x.Type == "mdat").ToList();
        if (moovs.Count != 1 || mdats.Count == 0) return (null, "unreadable");
        var moov = moovs[0];
        var parts = Boxes(b, moov.Body, moov.End);
        if (parts is null) return (null, "unreadable");
        if (parts.Any((x) => x.Type == "mvex")) return (null, "pieces");
        if (parts.Any((x) => x.Type == "cmov")) return (null, "unreadable");

        // the movie's length
        var mvhd = parts.FirstOrDefault((x) => x.Type == "mvhd");
        if (mvhd is null) return (null, "unreadable");
        var v1 = b[mvhd.Body] == 1;
        var scale = BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(mvhd.Body + (v1 ? 20 : 12)));
        var length = v1 ? (double)BinaryPrimitives.ReadUInt64BigEndian(b.AsSpan(mvhd.Body + 24)) : BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(mvhd.Body + 16));
        if (scale == 0) return (null, "unreadable");
        if (length == 0) return (null, "pieces");
        var seconds = length / scale;

        // its tracks: the picture (one, H.264) and any sound (AAC); anything else is left out
        var keep = new List<Box>();
        int width = 0, height = 0, pictures = 0;
        var audio = false;
        var turned = false;
        foreach (var trak in parts.Where((x) => x.Type == "trak"))
        {
            var mdia = Child(b, trak, "mdia");
            var hdlr = mdia is null ? null : Child(b, mdia, "hdlr");
            if (mdia is null || hdlr is null || hdlr.End - hdlr.Body < 12) return (null, "unreadable");
            var handler = FourCc(b, hdlr.Body + 8);
            if (handler is not ("vide" or "soun")) continue;
            var stsd = Child(b, mdia, "minf") is { } minf && Child(b, minf, "stbl") is { } stbl ? Child(b, stbl, "stsd") : null;
            if (stsd is null || stsd.End - stsd.Body < 16) return (null, "unreadable");
            var entries = Boxes(b, stsd.Body + 8, stsd.End);
            if (entries is null || entries.Count == 0) return (null, "unreadable");
            if (handler == "vide")
            {
                pictures++;
                if (entries.Any((e) => e.Type is not ("avc1" or "avc3"))) return (null, "codec");
                var tkhd = Child(b, trak, "tkhd");
                if (tkhd is null) return (null, "unreadable");
                // after its version and flags, its times, number and length, then its layer, group and volume: the matrix
                var t = tkhd.Body + 4 + (b[tkhd.Body] == 1 ? 32 : 20) + 16;
                if (t + 44 > tkhd.End) return (null, "unreadable");
                int M(int i) => BinaryPrimitives.ReadInt32BigEndian(b.AsSpan(t + (i * 4)));
                // the picture as it's shown: never turned on its side or upside down
                if (M(0) != 0x10000 || M(1) != 0 || M(3) != 0 || M(4) != 0x10000) turned = true;
                width = (int)(BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(t + 36)) >> 16);
                height = (int)(BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(t + 40)) >> 16);
                var entry = entries[0];
                if ((width == 0 || height == 0) && entry.End - entry.Start >= 36)
                {
                    width = BinaryPrimitives.ReadUInt16BigEndian(b.AsSpan(entry.Start + 32));
                    height = BinaryPrimitives.ReadUInt16BigEndian(b.AsSpan(entry.Start + 34));
                }
            }
            else
            {
                if (entries.Any((e) => e.Type != "mp4a")) return (null, "codec");
                audio = true;
            }
            keep.Add(trak);
        }
        if (pictures != 1) return (null, pictures == 0 ? "unreadable" : "codec");

        // what it is
        if (Math.Round(seconds, MidpointRounding.AwayFromZero) > max.SecondsMax) return (null, "long");
        if (seconds < max.SecondsMin) return (null, "short");
        if (turned) return (null, "turned");
        if (width <= 0 || height <= 0 || Math.Abs((width * 9) - (height * 16)) > width * 9 / 100.0
            || width < max.MinWidth || height < max.MinHeight || width > max.MaxWidth || height > max.MaxHeight) return (null, "shape");

        // the clean file: ftyp, the movie's index, then the picture and sound as they were
        var index = new List<byte[]>();
        foreach (var part in parts)
        {
            if (part.Type == "trak")
            {
                if (!keep.Contains(part)) continue;
                var kids = Boxes(b, part.Body, part.End);
                if (kids is null) return (null, "unreadable");
                index.Add(Wrap("trak", [.. kids.Where((k) => TrakKeep.Contains(k.Type)).Select((k) => b[k.Start..k.End])]));
            }
            else if (MoovKeep.Contains(part.Type)) index.Add(b[part.Start..part.End]);
        }
        var newMoov = Wrap("moov", index);
        var head = b[ftyp.Start..ftyp.End];
        // where each part of the picture and sound starts now: after ftyp and the index, in the order they came
        var moved = new List<(Box From, long To)>();
        long at = head.Length + newMoov.Length;
        foreach (var m in mdats)
        {
            moved.Add((m, at));
            at += m.End - m.Start;
        }
        if (!MoveChunks(newMoov, moved)) return (null, "unreadable");

        var clean = new byte[at];
        head.CopyTo(clean, 0);
        newMoov.CopyTo(clean, head.Length);
        foreach (var (m, to) in moved)
        {
            b.AsSpan(m.Start, m.End - m.Start).CopyTo(clean.AsSpan((int)to));
            // a box that ran to the end of the file says its size now that it might not
            if (BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(m.Start)) == 0) BinaryPrimitives.WriteUInt32BigEndian(clean.AsSpan((int)to), (uint)(m.End - m.Start));
        }
        var kbps = (int)Math.Round(clean.Length * 8.0 / seconds / 1000, MidpointRounding.AwayFromZero);
        if (kbps > max.Kbps) return (null, "bitrate");
        return (new Video(clean, seconds, width, height, Math.Max(kbps, 1), audio), null);
    }

    /// <summary>A box of this type around these.</summary>
    private static byte[] Wrap(string type, List<byte[]> kids)
    {
        var size = 8 + kids.Sum((k) => k.Length);
        var box = new byte[size];
        BinaryPrimitives.WriteUInt32BigEndian(box, (uint)size);
        Encoding.Latin1.GetBytes(type, box.AsSpan(4));
        var o = 8;
        foreach (var k in kids)
        {
            k.CopyTo(box, o);
            o += k.Length;
        }
        return box;
    }

    /// <summary>Every chunk's place in the file (stco, co64) moved to where its part of the picture or sound is now; false
    /// when one points outside them.</summary>
    private static bool MoveChunks(byte[] moov, List<(Box From, long To)> moved)
    {
        var traks = Boxes(moov, 8, moov.Length);
        if (traks is null) return false;
        foreach (var trak in traks.Where((x) => x.Type == "trak"))
        {
            var stbl = Child(moov, trak, "mdia") is { } mdia && Child(moov, mdia, "minf") is { } minf ? Child(moov, minf, "stbl") : null;
            if (stbl is null) return false;
            foreach (var table in Boxes(moov, stbl.Body, stbl.End) ?? [])
            {
                if (table.Type is not ("stco" or "co64")) continue;
                var wide = table.Type == "co64";
                if (table.End - table.Body < 8) return false;
                var n = BinaryPrimitives.ReadUInt32BigEndian(moov.AsSpan(table.Body + 4));
                if ((long)n * (wide ? 8 : 4) > table.End - table.Body - 8) return false;
                for (var i = 0; i < n; i++)
                {
                    var p = table.Body + 8 + (i * (wide ? 8 : 4));
                    var o = wide ? (long)BinaryPrimitives.ReadUInt64BigEndian(moov.AsSpan(p)) : BinaryPrimitives.ReadUInt32BigEndian(moov.AsSpan(p));
                    var hit = moved.FirstOrDefault((m) => o >= m.From.Body && o < m.From.End);
                    if (hit.From is null) return false;
                    var now = o - hit.From.Start + hit.To;
                    if (wide) BinaryPrimitives.WriteUInt64BigEndian(moov.AsSpan(p), (ulong)now);
                    else if (now > uint.MaxValue) return false;
                    else BinaryPrimitives.WriteUInt32BigEndian(moov.AsSpan(p), (uint)now);
                }
            }
        }
        return true;
    }
}
