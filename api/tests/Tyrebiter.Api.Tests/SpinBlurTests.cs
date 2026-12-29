using SkiaSharp;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The background blur for 360° spins (migration 144; build 17: our own servers draw it): the box round what's listed in a
/// picture from what Google finds, which pictures are looked at, every picture's box between them, and the pictures drawn: what's
/// listed as it was, everything else blurred, the edge between them soft.
/// </summary>
public sealed class SpinBlurTests
{
    private static FoundObject F(string name, double score, double x, double y, double w, double h) => new(name, score, x, y, w, h);

    private static void Same(BlurBox want, BlurBox? got)
    {
        Assert.NotNull(got);
        Assert.Equal(want.X, got.X, 6);
        Assert.Equal(want.Y, got.Y, 6);
        Assert.Equal(want.W, got.W, 6);
        Assert.Equal(want.H, got.H, 6);
    }

    [Fact]
    public void WhatsListedIsTheBiggestOverTheMiddleNeverAPersonOrAPartOfIt()
    {
        Same(new(0.1, 0.25, 0.8, 0.55), SpinBlur.BoxOf([F("Person", 0.9, 0.4, 0.3, 0.2, 0.6), F("Wheel", 0.9, 0.3, 0.6, 0.1, 0.2), F("Car", 0.8, 0.1, 0.25, 0.8, 0.55)]));
        Same(new(0.25, 0.3, 0.5, 0.4), SpinBlur.BoxOf([F("Car", 0.9, 0, 0.3, 0.2, 0.3), F("Car", 0.8, 0.25, 0.3, 0.5, 0.4), F("Car", 0.7, 0.35, 0.4, 0.3, 0.2)]));
        // a truck and its trailer found apart are one
        Same(new(0.1, 0.2, 0.85, 0.6), SpinBlur.BoxOf([F("Truck", 0.9, 0.1, 0.2, 0.5, 0.6), F("Land vehicle", 0.6, 0.4, 0.3, 0.55, 0.45)]));
        // something it has no name of ours for, over the middle, when there's nothing it has
        Same(new(0.2, 0.3, 0.6, 0.5), SpinBlur.BoxOf([F("Tree", 0.9, 0, 0, 1, 0.5), F("Box", 0.5, 0.2, 0.3, 0.6, 0.5)]));
        // nothing it's sure enough of, over the middle, or at all
        Assert.Null(SpinBlur.BoxOf([F("Car", 0.3, 0.1, 0.1, 0.8, 0.8)]));
        Assert.Null(SpinBlur.BoxOf([F("Car", 0.9, 0, 0, 0.2, 0.2)]));
        Assert.Null(SpinBlur.BoxOf([]));
    }

    [Fact]
    public void AFewPicturesEvenlyRoundItAreLookedAt()
    {
        Assert.Equal(12, SpinBlur.Picks(12).Length);
        Assert.Equal(24, SpinBlur.Picks(24).Length);
        Assert.Equal(24, SpinBlur.Picks(36).Length);
        Assert.Equal([0, 1, 3, 4], SpinBlur.Picks(36)[..4]);
        Assert.Equal([0, 3, 6], SpinBlur.Picks(72)[..3]);
        Assert.Empty(SpinBlur.Picks(0));
    }

    [Fact]
    public void EveryPicturesBoxIsWorkedOutBetweenThoseFoundRoundTheSpin()
    {
        static BlurBox At(double x) => new(x, 0.2, 0.5, 0.5);
        var boxes = SpinBlur.Boxes([At(0.1), null, At(0.3), At(0.1)], [0, 3, 6, 9], 12);
        Assert.NotNull(boxes);
        Assert.Equal(12, boxes.Length);
        Assert.InRange(boxes[0].X, 0.09, 0.13);
        Assert.InRange(boxes[3].X, 0.19, 0.21);
        Assert.InRange(boxes[6].X, 0.26, 0.3);
        Assert.InRange(boxes[8].X, 0.14, 0.19);
        // from the last found round to the first, and never a jump from one picture to the next
        Assert.InRange(boxes[11].X, 0.09, 0.12);
        Assert.All(Enumerable.Range(0, 12), (n) => Assert.True(Math.Abs(boxes[n].X - boxes[(n + 1) % 12].X) < 0.07));
        Assert.All(boxes, (b) => Assert.Equal((0.5, 0.5), (Math.Round(b.W, 6), Math.Round(b.H, 6))));
        // found once, it's the same everywhere; in fewer than half of those looked at, it isn't blurred
        Assert.All(SpinBlur.Boxes([At(0.1), null], [0, 6], 12)!, (b) => Assert.Equal(0.1, b.X, 6));
        Assert.Null(SpinBlur.Boxes([At(0.1), null, null, null], [0, 3, 6, 9], 12));
        Assert.Null(SpinBlur.Boxes([], [], 12));
        // what stays sharp: room round it and the ground under it, within the picture
        Same(new(0.07, 0.21, 0.86, 0.67), SpinBlur.Sharp(new(0.1, 0.25, 0.8, 0.55)));
        Same(new(0, 0, 1, 1), SpinBlur.Sharp(new(0, 0, 1, 0.95)));
    }

    /// <summary>A picture of fine stripes, black and white, whose stripes only show where it's sharp.</summary>
    internal static byte[] Stripes(int width = 1280, int height = 720, int lean = 0)
    {
        using var sheet = SKSurface.Create(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque));
        sheet.Canvas.Clear(SKColors.White);
        using var ink = new SKPaint { Color = SKColors.Black };
        for (var x = lean % 16; x < width; x += 16) sheet.Canvas.DrawRect(x, 0, 8, height, ink);
        using var image = sheet.Snapshot();
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return data.ToArray();
    }

    /// <summary>How much a row changes from dark to light round a place: about 255 where the stripes are sharp, next to nothing
    /// where they're blurred together.</summary>
    internal static int Contrast(byte[] jpeg, double x, double y)
    {
        using var bitmap = SKBitmap.Decode(jpeg);
        var (cx, cy) = ((int)(x * bitmap.Width), Math.Clamp((int)(y * bitmap.Height), 0, bitmap.Height - 1));
        var row = Enumerable.Range(Math.Clamp(cx - 16, 0, bitmap.Width - 33), 33).Select((n) => (int)bitmap.GetPixel(n, cy).Green).ToList();
        return row.Max() - row.Min();
    }

    [Fact]
    public void WhatsListedStaysAsItWasAndTheRestIsBlurred()
    {
        var blurred = SpinPainter.Blurred(Stripes(), new BlurBox(0.25, 0.3, 0.5, 0.5), long.MaxValue)!;
        using (var bitmap = SKBitmap.Decode(blurred)) Assert.Equal((1280, 720), (bitmap.Width, bitmap.Height));
        Assert.True(Contrast(blurred, 0.5, 0.5) > 200);
        Assert.True(Contrast(blurred, 0.32, 0.4) > 200);
        foreach (var (x, y) in new[] { (0.05, 0.05), (0.95, 0.95), (0.5, 0.1), (0.1, 0.5), (0.9, 0.5), (0.0, 0.5), (1.0, 0.0) }) Assert.InRange(Contrast(blurred, x, y), 0, 24);
        // never darker or lighter at the picture's own edges: half of each stripe, as everywhere else that's blurred
        using (var bitmap = SKBitmap.Decode(blurred)) Assert.InRange((int)bitmap.GetPixel(640, 2).Green, 110, 145);
        // the edge between them is soft: part way, it's part of each
        Assert.InRange(Contrast(blurred, 0.25 + 0.012, 0.55), 30, 225);

        // what's listed right across the picture is sharp to its very edges, with nothing faded there
        var close = SpinPainter.Blurred(Stripes(), new BlurBox(0, 0.2, 1, 0.8), long.MaxValue)!;
        Assert.True(Contrast(close, 0.0, 0.6) > 200);
        Assert.True(Contrast(close, 1.0, 1.0) > 200);
        Assert.InRange(Contrast(close, 0.5, 0.05), 0, 24);

        // too big to keep: packed closer; one that can't be read isn't drawn
        Assert.True(SpinPainter.Blurred(Stripes(), new BlurBox(0, 0, 1, 1), 1)!.Length < SpinPainter.Blurred(Stripes(), new BlurBox(0, 0, 1, 1), long.MaxValue)!.Length);
        Assert.Null(SpinPainter.Blurred([1, 2, 3], new BlurBox(0, 0, 1, 1), 1000));
    }

    [Fact]
    public void ASmallCopyIsSentToFindIt()
    {
        using (var small = SKBitmap.Decode(SpinPainter.Small(Stripes(), 640))) Assert.Equal((640, 360), (small.Width, small.Height));
        using (var upright = SKBitmap.Decode(SpinPainter.Small(Stripes(720, 1280), 640))) Assert.Equal((360, 640), (upright.Width, upright.Height));
        using (var same = SKBitmap.Decode(SpinPainter.Small(Stripes(320, 240), 640))) Assert.Equal((320, 240), (same.Width, same.Height));
        Assert.Null(SpinPainter.Small([1, 2, 3], 640));
        Assert.True(SpinPainter.Small(Stripes(), 640)!.Length < 262_144);
    }
}
