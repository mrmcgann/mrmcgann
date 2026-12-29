using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Google.Cloud.Storage.V1;

namespace Tyrebiter.Api.Maps;

/// <summary>Where our own map of Australia is kept (Maps__Bucket on Cloud Run; Maps__File, a small piece of it, in
/// development and the tests). Neither: there's no map, and nothing offers one.</summary>
public sealed class MapOptions
{
    /// <summary>The private bucket the map's kept in (Terraform's maps bucket; .github/workflows/map-data.yml puts it there).</summary>
    public string Bucket { get; set; } = "";
    /// <summary>One map file on this machine, instead of the bucket.</summary>
    public string File { get; set; } = "";
}

/// <summary>One map: a file that never changes once it's there (a newer map is a new file), read a piece at a time.</summary>
public interface IMapFile
{
    /// <summary>The day its data is from ("2026-12-28").</summary>
    string Day { get; }

    /// <summary>These bytes of it. Throws when they can't be read.</summary>
    Task<byte[]> ReadAsync(long offset, int length, CancellationToken ct);
}

/// <summary>Where the newest map is found.</summary>
public interface IMapShelf
{
    /// <summary>Whether there's anywhere to look for one.</summary>
    bool SetUp { get; }

    /// <summary>The newest map, or null when there's none yet. Throws when the shelf can't be read.</summary>
    Task<IMapFile?> NewestAsync(CancellationToken ct);
}

/// <summary>
/// The bucket: each map under its own name (australia-20261228.pmtiles), and australia.json saying which is the newest, so
/// a map is never replaced while it's being read.
/// </summary>
public sealed partial class CloudMapShelf(StorageClient client, string bucket) : IMapShelf
{
    public const string Pointer = "australia.json";

    [GeneratedRegex(@"^australia-(20[0-9]{2})([0-9]{2})([0-9]{2})\.pmtiles\z")]
    private static partial Regex FileName();

    public bool SetUp => true;

    public async Task<IMapFile?> NewestAsync(CancellationToken ct)
    {
        using var stream = new MemoryStream();
        try
        {
            await client.DownloadObjectAsync(bucket, Pointer, stream, cancellationToken: ct);
        }
        catch (Google.GoogleApiException e) when (e.HttpStatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
        return Named(stream.ToArray()) is { } name ? new CloudMapFile(client, bucket, name.File, name.Day) : null;
    }

    /// <summary>What australia.json says: { "file": "australia-20261228.pmtiles" }. Anything else is no map.</summary>
    public static (string File, string Day)? Named(ReadOnlySpan<byte> pointer)
    {
        var reader = new Utf8JsonReader(pointer);
        using var doc = JsonDocument.ParseValue(ref reader);
        if (doc.RootElement.ValueKind != JsonValueKind.Object || !doc.RootElement.TryGetProperty("file", out var f) || f.ValueKind != JsonValueKind.String) return null;
        var m = FileName().Match(f.GetString()!);
        return m.Success ? (m.Value, $"{m.Groups[1].Value}-{m.Groups[2].Value}-{m.Groups[3].Value}") : null;
    }

    private sealed class CloudMapFile(StorageClient client, string bucket, string name, string day) : IMapFile
    {
        public string Day => day;

        public async Task<byte[]> ReadAsync(long offset, int length, CancellationToken ct)
        {
            using var stream = new MemoryStream(length);
            await client.DownloadObjectAsync(bucket, name, stream, new DownloadObjectOptions { Range = new RangeHeaderValue(offset, offset + length - 1) }, ct);
            return stream.ToArray();
        }
    }
}

/// <summary>One file on this machine: development and the tests.</summary>
public sealed class LocalMapShelf(string path, string day = "2026-12-28") : IMapShelf
{
    public bool SetUp => true;

    public Task<IMapFile?> NewestAsync(CancellationToken ct) => Task.FromResult<IMapFile?>(File.Exists(path) ? new LocalMapFile(path, day) : null);

    private sealed class LocalMapFile(string path, string day) : IMapFile
    {
        public string Day => day;

        public async Task<byte[]> ReadAsync(long offset, int length, CancellationToken ct)
        {
            using var handle = File.OpenHandle(path, options: FileOptions.Asynchronous);
            var bytes = new byte[length];
            var n = await RandomAccess.ReadAsync(handle, bytes, offset, ct);
            return n == length ? bytes : bytes[..n];
        }
    }
}

/// <summary>Nowhere set up to keep a map: no business is offered one.</summary>
public sealed class NoMapShelf : IMapShelf
{
    public bool SetUp => false;
    public Task<IMapFile?> NewestAsync(CancellationToken ct) => Task.FromResult<IMapFile?>(null);
}
