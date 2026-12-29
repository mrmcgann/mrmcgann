using System.Text.Json.Nodes;
using SkiaSharp;

namespace Tyrebiter.Api.Services;

/// <summary>
/// An article's pictures (migration 168), kept here whoever made them: our pages and apps never load one from another site.
/// Each is drawn afresh as a JPEG, 1,920 pixels across at most (the edge serves it at the size it's shown), so nothing
/// that was hidden in the file comes with it.
/// </summary>
public sealed class ArticlePictures(IMediaStore media, ILogger<ArticlePictures> log)
{
    public const string Folder = "articles";

    /// <summary>The most a file weighs, the widest one's kept, and the least it can be: anything smaller is a logo or a counter.</summary>
    public const long BytesMax = 12_000_000;

    private const int Across = 1920, LeastWidth = 300, LeastHeight = 160, Quality = 84;

    /// <summary>The biggest picture we take (a 60-megapixel photo), and the most of one that's ever opened at once: each pixel is four bytes.</summary>
    private const long PixelsMax = 60_000_000, OpenedMax = 30_000_000;

    /// <summary>One kept: its name in the folder and its size, or null when it isn't a picture we can use.</summary>
    public async Task<JsonObject?> KeepAsync(byte[] raw)
    {
        if (raw.Length > BytesMax || Draw(raw) is not { } drawn) return null;
        var path = $"{Guid.NewGuid():D}-{drawn.Width}x{drawn.Height}.jpg";
        return await media.PutAsync(Folder, path, drawn.Bytes, "image/jpeg", 31_536_000) ? new JsonObject { ["path"] = path, ["w"] = drawn.Width, ["h"] = drawn.Height } : null;
    }

    /// <summary>Whether it's a picture we can draw: one that wasn't kept is either not one of these, or storage didn't take it.</summary>
    public bool Usable(byte[] raw) => raw.Length <= BytesMax && Draw(raw) is not null;

    public async Task RemoveAsync(IReadOnlyCollection<string> paths)
    {
        if (paths.Count > 0) await media.DeleteAsync(Folder, paths);
    }

    private (byte[] Bytes, int Width, int Height)? Draw(byte[] raw)
    {
        try
        {
            using var data = SKData.CreateCopy(raw);
            using var codec = SKCodec.Create(data);
            if (codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Jpeg or SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp)) return null;
            var (w, h) = (codec.Info.Width, codec.Info.Height);
            if (w < 1 || h < 1 || (long)w * h > PixelsMax) return null;
            // a phone's photo says which way up it is
            var turn = codec.EncodedOrigin switch { SKEncodedOrigin.RightTop => 90, SKEncodedOrigin.BottomRight => 180, SKEncodedOrigin.LeftBottom => 270, _ => 0 };
            var (tw, th) = turn is 90 or 270 ? (h, w) : (w, h);
            if (tw < LeastWidth || th < LeastHeight) return null;
            var scale = Math.Min(1.0, (double)Across / tw);
            // opened no bigger than it's needed (a JPEG can be read at so many eighths of its size), or a big photo takes a quarter
            // of a gigabyte that everyone else's requests are using
            var open = codec.GetScaledDimensions((float)(Math.Ceiling(scale * 8) / 8));
            if ((long)open.Width * open.Height > OpenedMax) return null;
            using var full = SKBitmap.Decode(codec, new SKImageInfo(open.Width, open.Height, SKColorType.Rgba8888, SKAlphaType.Premul));
            if (full is null) return null;
            full.SetImmutable(); // drawn from as it is, not from a copy
            var (cw, ch) = (Math.Max(1, (int)Math.Round(tw * scale)), Math.Max(1, (int)Math.Round(th * scale)));
            using var surface = SKSurface.Create(new SKImageInfo(cw, ch, SKColorType.Rgba8888, SKAlphaType.Opaque)) ?? throw new InvalidOperationException("A picture couldn't be drawn.");
            var canvas = surface.Canvas;
            canvas.Clear(SKColors.White);
            canvas.Translate(cw / 2f, ch / 2f);
            canvas.RotateDegrees(turn);
            canvas.Scale((float)(scale * w / open.Width), (float)(scale * h / open.Height));
            using var image = SKImage.FromBitmap(full);
            canvas.DrawImage(image, -open.Width / 2f, -open.Height / 2f, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear), null);
            using var snapshot = surface.Snapshot();
            using var encoded = snapshot.Encode(SKEncodedImageFormat.Jpeg, Quality);
            return encoded is null ? null : (encoded.ToArray(), cw, ch);
        }
        catch (Exception e) when (e is InvalidOperationException or ArgumentException)
        {
            log.LogWarning(e, "An article's picture couldn't be drawn");
            return null;
        }
    }
}
