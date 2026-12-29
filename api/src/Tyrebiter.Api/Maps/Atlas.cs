namespace Tyrebiter.Api.Maps;

/// <summary>Too many pictures are being drawn at once: ask again in a moment.</summary>
public sealed class MapBusyException() : Exception("The map is busy");

/// <summary>
/// Our own map of Australia, kept open: the newest there is, looked for every ten minutes, its pictures (two drawn at a
/// time, so a busy page never takes over the API) and where a street is on it. With nowhere to keep one, or none there
/// yet, there's no map and nothing offers one.
/// </summary>
public sealed class Atlas(IMapShelf shelf, ILogger<Atlas> log) : IDisposable
{
    /// <summary>Why this machine can't draw, or null: looked at once, before anyone's offered a map.</summary>
    private static readonly Lazy<string?> CannotDraw = new(() =>
    {
        try
        {
            MapPainter.Check();
            return null;
        }
        catch (Exception e)
        {
            return $"This server can't draw: {(e.InnerException ?? e).Message}";
        }
    });

    private static readonly TimeSpan LookEvery = TimeSpan.FromMinutes(10), LookAgainAfter = TimeSpan.FromSeconds(20), WaitToDraw = TimeSpan.FromSeconds(10);

    private readonly SemaphoreSlim opening = new(1, 1), drawing = new(2, 2);
    private PmTiles? map;
    private DateTime looked = DateTime.MinValue;

    /// <summary>Whether there's anywhere to keep a map.</summary>
    public bool SetUp => shelf.SetUp;

    /// <summary>What went wrong the last time we looked for the newest map, or null.</summary>
    public string? Problem { get; private set; }

    /// <summary>The newest map, or null when there's none. <paramref name="now"/> looks again sooner (a page that has seen a
    /// newer one than this server has).</summary>
    public async Task<PmTiles?> NewestAsync(bool now = false)
    {
        if (!shelf.SetUp) return null;
        if (CannotDraw.Value is { } why)
        {
            if (Problem is null) log.LogError("{Why}", why);
            Problem = why;
            return null;
        }
        if (!Due()) return map;
        await opening.WaitAsync();
        try
        {
            if (!Due()) return map;
            try
            {
                var file = await shelf.NewestAsync(CancellationToken.None);
                if (file is null) map = null;
                else if (map?.Day != file.Day) map = await PmTiles.OpenAsync(file);
                Problem = file is null ? "There's no map in its bucket yet" : null;
            }
            catch (Exception e)
            {
                // the one we have still draws
                log.LogError(e, "The newest map couldn't be opened");
                Problem = e.Message;
            }
            looked = DateTime.UtcNow;
            return map;
        }
        finally
        {
            opening.Release();
        }

        bool Due() => DateTime.UtcNow - looked > (now || map is null ? LookAgainAfter : LookEvery);
    }

    /// <summary>A picture of the map as a WebP, or null when there's no map, or nothing on it there. Throws MapBusyException
    /// when too many are being drawn.</summary>
    public async Task<byte[]?> PictureAsync(MapView view, bool dark, bool pin, CancellationToken ct = default)
    {
        if (await NewestAsync() is not { } m) return null;
        var z = MapPainter.TileZoom(view.Zoom, m.MaxZoom);
        if (!await drawing.WaitAsync(WaitToDraw, ct)) throw new MapBusyException();
        try
        {
            var tiles = await TilesAsync(m, z, MapPainter.Covering(view, z), MapPainter.Layers);
            return tiles.Count == 0 ? null : await Task.Run(() => MapPainter.Paint(view, z, tiles, dark ? MapLook.Dark : MapLook.Light, pin), ct);
        }
        finally
        {
            drawing.Release();
        }
    }

    /// <summary>These tiles, read together; the ones the map has nothing for are left out.</summary>
    internal static async Task<List<MapTile>> TilesAsync(PmTiles map, int z, IEnumerable<(int X, int Y)> which, IReadOnlySet<string> layers)
    {
        var read = await Task.WhenAll(which.Select(async (t) => await map.TileAsync(z, t.X, t.Y) is { } bytes ? new MapTile(t.X, t.Y, VectorTile.Read(bytes, layers)) : null));
        return [.. read.OfType<MapTile>()];
    }

    public void Dispose()
    {
        opening.Dispose();
        drawing.Dispose();
    }
}
