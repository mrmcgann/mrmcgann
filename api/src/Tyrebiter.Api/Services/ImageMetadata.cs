using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>An image's kind, by its first bytes (never its file name).</summary>
public enum ImageKind { Jpeg, Png, Webp }

/// <summary>
/// Everything but the picture removed from a photo before it's published (stripImageMetadata() in src/lib/mediaPrivacy.ts,
/// byte for byte: exported cases hold the two together). The browser redraws photos before they're sent, but the server
/// doesn't rely on that. JPEG: APP1 to APP15 (EXIF with GPS, XMP, IPTC and the rest) and comments go, except ICC colour
/// profiles and Adobe colour information; JFIF stays; nothing after the first image is kept. PNG: text, EXIF and time
/// chunks go. WebP: EXIF and XMP go, and the header stops saying they're there. Anything else is refused (null) rather
/// than published with its metadata.
/// </summary>
public static class ImageMetadata
{
    private static readonly HashSet<string> PngKeep = ["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "hIST",
        "acTL", "fcTL", "fdAT", "cICP", "mDCv", "cLLi"];

    public static string ContentType(ImageKind k) => k switch { ImageKind.Png => "image/png", ImageKind.Webp => "image/webp", _ => "image/jpeg" };

    public static string Extension(ImageKind k) => k switch { ImageKind.Png => "png", ImageKind.Webp => "webp", _ => "jpg" };

    private static string FourCc(byte[] b, int at) =>
        new([(char)(at < b.Length ? b[at] : 0), (char)(at + 1 < b.Length ? b[at + 1] : 0), (char)(at + 2 < b.Length ? b[at + 2] : 0), (char)(at + 3 < b.Length ? b[at + 3] : 0)]);

    private static bool AsciiAt(byte[] b, int at, string s)
    {
        for (var i = 0; i < s.Length; i++)
            if (at + i >= b.Length || b[at + i] != s[i]) return false;
        return true;
    }

    public static ImageKind? KindOf(byte[] b)
    {
        if (b.Length >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) return ImageKind.Jpeg;
        if (b.Length >= 8 && b[0] == 0x89 && FourCc(b, 1)[..3] == "PNG" && b[4] == 0x0d && b[5] == 0x0a && b[6] == 0x1a && b[7] == 0x0a) return ImageKind.Png;
        if (b.Length >= 12 && FourCc(b, 0) == "RIFF" && FourCc(b, 8) == "WEBP") return ImageKind.Webp;
        return null;
    }

    /// <summary>The most a picture may be across or down, and in all: a little more than the biggest a phone's camera makes as it comes.</summary>
    public const int SideMax = 10_000;
    public const long PixelsMax = 65_000_000;

    /// <summary>
    /// A picture that's next to nothing as a file and enormous once it's opened stops whatever opens it: somebody's browser, their phone, or us.
    /// It says how big it is at its start, so it's never opened to find out.
    /// </summary>
    public static bool TooBig(byte[] b) => Stores.ImageInfo(b) is { } p && (p.Width > SideMax || p.Height > SideMax || p.Width * p.Height > PixelsMax);

    /// <summary>The photo with only the picture kept, and its kind; null when it isn't a JPEG, PNG or WebP we can read, or is far too big across (TooBig).</summary>
    public static (byte[] Bytes, ImageKind Kind)? Strip(byte[] b)
    {
        if (KindOf(b) is not { } kind || TooBig(b)) return null;
        var bytes = kind switch { ImageKind.Jpeg => StripJpeg(b), ImageKind.Png => StripPng(b), _ => StripWebp(b) };
        return bytes is null ? null : (bytes, kind);
    }

    private static byte[] Concat(List<ArraySegment<byte>> parts)
    {
        var out_ = new byte[parts.Sum((p) => p.Count)];
        var o = 0;
        foreach (var p in parts)
        {
            p.CopyTo(out_, o);
            o += p.Count;
        }
        return out_;
    }

    private static ArraySegment<byte> Sub(byte[] b, int start, int end) => new(b, start, Math.Min(end, b.Length) - start);

    private static byte[]? StripJpeg(byte[] b)
    {
        var parts = new List<ArraySegment<byte>> { Sub(b, 0, 2) };
        var at = 2;
        var inScan = false;
        while (at < b.Length)
        {
            if (inScan)
            {
                // the picture data up to the next marker (stuffed FF00 bytes and restart markers are part of it)
                var start = at;
                while (at + 1 < b.Length && !(b[at] == 0xff && b[at + 1] != 0x00 && b[at + 1] != 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at++;
                if (at + 1 >= b.Length) return null;
                parts.Add(Sub(b, start, at));
                inScan = false;
                continue;
            }
            if (b[at] != 0xff || at + 1 >= b.Length) return null; // not where a segment should start: refuse rather than guess
            var marker = b[at + 1];
            if (marker == 0xff) { at++; continue; } // a fill byte
            if (marker == 0xd9) { parts.Add(Sub(b, at, at + 2)); return Concat(parts); }
            if (marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { parts.Add(Sub(b, at, at + 2)); at += 2; continue; }
            if (at + 4 > b.Length) return null;
            var len = (b[at + 2] << 8) + b[at + 3];
            if (len < 2 || at + 2 + len > b.Length) return null;
            var body = at + 4;
            var keep = marker switch
            {
                0xe0 => AsciiAt(b, body, "JFIF") || AsciiAt(b, body, "JFXX"),
                0xe2 => AsciiAt(b, body, "ICC_PROFILE"),
                0xee => AsciiAt(b, body, "Adobe"),
                _ => !(marker >= 0xe1 && marker <= 0xef) && marker != 0xfe,
            };
            if (keep) parts.Add(Sub(b, at, at + 2 + len));
            at += 2 + len;
            if (marker == 0xda) inScan = true;
        }
        return null;
    }

    private static byte[]? StripPng(byte[] b)
    {
        var parts = new List<ArraySegment<byte>> { Sub(b, 0, 8) };
        long at = 8;
        var sawEnd = false;
        while (at + 12 <= b.Length)
        {
            var i = (int)at;
            long len = ((long)b[i] << 24) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
            var type = FourCc(b, i + 4);
            var end = at + 12 + len;
            if (end > b.Length) return null;
            if (PngKeep.Contains(type)) parts.Add(Sub(b, i, (int)end));
            at = end;
            if (type == "IEND") { sawEnd = true; break; }
        }
        return sawEnd ? Concat(parts) : null;
    }

    private static byte[]? StripWebp(byte[] b)
    {
        long Le32(long at) => b[at] + ((long)b[at + 1] << 8) + ((long)b[at + 2] << 16) + ((long)b[at + 3] << 24);
        var parts = new List<byte[]>();
        long at = 12, size = 4;
        while (at + 8 <= b.Length)
        {
            var type = FourCc(b, (int)at);
            var len = Le32(at + 4);
            var end = at + 8 + len + (len % 2);
            if (at + 8 + len > b.Length) return null;
            if (type != "EXIF" && type != "XMP ")
            {
                var chunk = b[(int)at..(int)Math.Min(end, b.Length)];
                if (type == "VP8X" && chunk.Length > 8) chunk[8] &= unchecked((byte)~(0x08 | 0x04)); // the header no longer says there's EXIF or XMP
                parts.Add(chunk);
                size += chunk.Length;
            }
            at = end;
        }
        if (parts.Count == 0) return null;
        var out_ = new byte[12 + size - 4];
        Array.Copy(b, out_, 12);
        var total = out_.Length - 8;
        out_[4] = (byte)(total & 255);
        out_[5] = (byte)((total >> 8) & 255);
        out_[6] = (byte)((total >> 16) & 255);
        out_[7] = (byte)((total >> 24) & 255);
        var o = 12;
        foreach (var p in parts)
        {
            p.CopyTo(out_, o);
            o += p.Length;
        }
        return out_;
    }
}
