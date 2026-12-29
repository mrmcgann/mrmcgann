using System.Text.Json;
using System.Text.Json.Nodes;
using SkiaSharp;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Draws a spin's pictures for its background blur: a small copy to find what's listed in, and the picture with
/// everything but that blurred.</summary>
public static class SpinPainter
{
    private static readonly SKSamplingOptions Smooth = new(SKFilterMode.Linear, SKMipmapMode.Linear);

    /// <summary>The picture, or null when it can't be read.</summary>
    private static SKImage? Read(byte[] picture)
    {
        using var data = SKData.CreateCopy(picture);
        using var coded = SKImage.FromEncodedData(data);
        // drawn from several times: its pixels once
        return coded?.ToRasterImage(true);
    }

    private static byte[] Jpeg(SKSurface surface, int quality)
    {
        surface.Canvas.Flush();
        using var image = surface.Snapshot();
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, quality) ?? throw new InvalidOperationException("A spin's picture couldn't be finished");
        return data.ToArray();
    }

    private static SKSurface Sheet(int width, int height) =>
        SKSurface.Create(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque)) ?? throw new InvalidOperationException("A spin's picture couldn't be started");

    /// <summary>A copy at most `side` pixels on its longer side, or null for a picture that can't be read.</summary>
    public static byte[]? Small(byte[] picture, int side)
    {
        using var image = Read(picture);
        if (image is null) return null;
        var scale = Math.Min(1.0, (double)side / Math.Max(image.Width, image.Height));
        using var sheet = Sheet(Math.Max(1, (int)Math.Round(image.Width * scale)), Math.Max(1, (int)Math.Round(image.Height * scale)));
        sheet.Canvas.DrawImage(image, sheet.Canvas.LocalClipBounds, Smooth);
        return Jpeg(sheet, 70);
    }

    /// <summary>The picture at its own size with everything outside `sharp` blurred, the edge between them soft; null for one
    /// that can't be read.</summary>
    public static byte[]? Blurred(byte[] picture, BlurBox sharp, long most)
    {
        using var image = Read(picture);
        if (image is null) return null;
        float w = image.Width, h = image.Height;
        var limits = SpinBlur.Limits;
        using var sheet = Sheet(image.Width, image.Height);
        using (var spread = SKImageFilter.CreateBlur((float)(w * limits.Blur), (float)(w * limits.Blur), SKShaderTileMode.Mirror, null, new SKRect(0, 0, w, h)))
        using (var background = new SKPaint { ImageFilter = spread })
        {
            sheet.Canvas.DrawImage(image, 0, 0, SKSamplingOptions.Default, background);
        }
        // the picture itself over it, through a hole with soft edges: set in by half the softness, so it fades inside its own room
        var soft = (float)(w * limits.Soft);
        var corner = (float)(w * limits.Corner);
        var hole = new SKRect((float)(sharp.X * w), (float)(sharp.Y * h), (float)((sharp.X + sharp.W) * w), (float)((sharp.Y + sharp.H) * h));
        // a side at the picture's own edge has nothing to fade into: it carries on past it
        hole.Left = hole.Left <= 0 ? -corner - soft : hole.Left + (soft / 2);
        hole.Top = hole.Top <= 0 ? -corner - soft : hole.Top + (soft / 2);
        hole.Right = hole.Right >= w ? w + corner + soft : hole.Right - (soft / 2);
        hole.Bottom = hole.Bottom >= h ? h + corner + soft : hole.Bottom - (soft / 2);
        if (hole.Width > 0 && hole.Height > 0)
        {
            using var edge = SKMaskFilter.CreateBlur(SKBlurStyle.Normal, soft / 2);
            using var self = image.ToShader(SKShaderTileMode.Clamp, SKShaderTileMode.Clamp);
            using var through = new SKPaint { Shader = self, MaskFilter = edge, IsAntialias = true };
            sheet.Canvas.DrawRoundRect(hole, corner, corner, through);
        }
        var jpeg = Jpeg(sheet, 80);
        return jpeg.Length <= most ? jpeg : Jpeg(sheet, 60);
    }
}

/// <summary>
/// A spin's pictures with the background blurred (migration 144; register sections 93 and 121): Google Cloud Vision looks at
/// small copies of a few of them (<see cref="IVehicleFinder"/>, nothing kept), and each is drawn again here with everything
/// but what's listed blurred. Two spins at once at most on each server: drawing them is the most work the API does.
/// </summary>
public sealed class SpinBlurer(IVehicleFinder finder, Settings settings)
{
    private static readonly SemaphoreSlim Drawing = new(2);

    /// <summary>Whether a background can be blurred here: Cloud Vision set up, and settings "spin_blur" not { on: false }.</summary>
    public async Task<bool> ReadyAsync() =>
        finder.Ready && ((await settings.GetAsync("spin_blur"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False);

    /// <summary>The spin's pictures blurred, in order; null when what's listed wasn't found in enough of them.</summary>
    public async Task<List<byte[]>?> BlurAsync(IReadOnlyList<byte[]> pictures, CancellationToken cancel = default)
    {
        await Drawing.WaitAsync(cancel);
        try
        {
            var picks = SpinBlur.Picks(pictures.Count);
            var copies = await Task.Run(() => picks.Select((p) => SpinPainter.Small(pictures[p], SpinBlur.Limits.Side) ?? throw new InvalidOperationException("A spin's picture couldn't be read")).ToList(), cancel);
            var found = await finder.FindAsync(copies, cancel);
            var boxes = SpinBlur.Boxes([.. picks.Select((_, i) => i < found.Count ? SpinBlur.BoxOf(found[i]) : null)], picks, pictures.Count);
            if (boxes is null) return null;
            var most = Spins.Limits.FrameBytes;
            return await Task.Run(() =>
            {
                var drawn = new List<byte[]>(pictures.Count);
                for (var i = 0; i < pictures.Count; i++)
                {
                    cancel.ThrowIfCancellationRequested();
                    drawn.Add(SpinPainter.Blurred(pictures[i], SpinBlur.Sharp(boxes[i]), most) ?? throw new InvalidOperationException("A spin's picture couldn't be read"));
                }
                return drawn;
            }, cancel);
        }
        finally
        {
            Drawing.Release();
        }
    }
}
