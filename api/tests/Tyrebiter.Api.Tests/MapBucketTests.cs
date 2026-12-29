using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Numerics;
using System.Text;
using Google.Apis.Http;
using Google.Cloud.Storage.V1;
using Microsoft.Extensions.Logging.Abstractions;
using Tyrebiter.Api.Maps;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Our map read out of its bucket the way production does it, through Google's own library, from something that answers as
/// Cloud Storage does: the part of a file that's asked for, with the whole file's checksum beside it. The map is 2 GB, so
/// nothing may ever ask for all of it.
/// </summary>
public sealed class MapBucketTests : IDisposable
{
    private const string Bucket = "tyrebiter-maps", Name = "australia-20261228.pmtiles";
    private static readonly MapView Somewhere = new(SoftMap.Lat, SoftMap.Lng, 16, 360, 200, 1);

    private readonly string file = SoftMap.Write();

    public void Dispose() => File.Delete(file);

    /// <summary>Cloud Storage's media downloads, and what was asked of them.</summary>
    private sealed class Google(Dictionary<string, byte[]> files) : HttpClientFactory
    {
        public List<(string Name, long? From, long Length)> Reads { get; } = [];

        protected override HttpMessageHandler CreateHandler(CreateHttpClientArgs args) => new Answers(this, files);

        private sealed class Answers(Google google, Dictionary<string, byte[]> files) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                var path = request.RequestUri!.AbsolutePath;
                var name = Uri.UnescapeDataString(path[(path.LastIndexOf('/') + 1)..]);
                Assert.Contains($"/b/{Bucket}/o/", path, StringComparison.Ordinal);
                if (!files.TryGetValue(name, out var all)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound) { Content = new StringContent("Not Found"), RequestMessage = request });
                var range = request.Headers.Range?.Ranges.Single();
                var from = range?.From ?? 0;
                var to = Math.Min(range?.To ?? all.Length - 1, all.Length - 1);
                var part = all[(int)from..(int)(to + 1)];
                lock (google.Reads) google.Reads.Add((name, range?.From, part.Length));
                var answer = new HttpResponseMessage(range is null ? HttpStatusCode.OK : HttpStatusCode.PartialContent) { Content = new ByteArrayContent(part), RequestMessage = request };
                if (range is not null) answer.Content.Headers.ContentRange = new ContentRangeHeaderValue(from, to, all.Length);
                // always the whole file's, however little of it is sent
                answer.Headers.TryAddWithoutValidation("x-goog-hash", $"crc32c={Crc32C(all)}");
                return Task.FromResult(answer);
            }
        }

        private static string Crc32C(byte[] bytes)
        {
            var crc = uint.MaxValue;
            foreach (var b in bytes) crc = BitOperations.Crc32C(crc, b);
            crc ^= uint.MaxValue;
            return Convert.ToBase64String([(byte)(crc >> 24), (byte)(crc >> 16), (byte)(crc >> 8), (byte)crc]);
        }
    }

    private static CloudMapShelf Shelf(Google google) =>
        new(new StorageClientBuilder { HttpClientFactory = google, UnauthenticatedAccess = true }.Build(), Bucket);

    [Fact]
    public async Task TheMapIsReadFromItsBucketALittleAtATime()
    {
        var google = new Google(new() { [CloudMapShelf.Pointer] = Encoding.UTF8.GetBytes($$"""{"file":"{{Name}}"}"""), [Name] = await File.ReadAllBytesAsync(file) });
        using var atlas = new Atlas(Shelf(google), NullLogger<Atlas>.Instance);
        var map = await atlas.NewestAsync();
        Assert.Equal((null, "2026-12-28"), (atlas.Problem, map?.Day));

        // the same picture as the file on this machine gives
        using var here = new Atlas(new LocalMapShelf(file), NullLogger<Atlas>.Instance);
        var picture = await atlas.PictureAsync(Somewhere, dark: false, pin: true);
        Assert.NotNull(picture);
        Assert.Equal(await here.PictureAsync(Somewhere, dark: false, pin: true), picture);

        // never the whole map: each read says which bytes
        var reads = google.Reads.Where((r) => r.Name == Name).ToList();
        Assert.NotEmpty(reads);
        Assert.All(reads, (r) => Assert.True(r.From is not null, string.Create(CultureInfo.InvariantCulture, $"{r.Length} bytes were read without saying which")));

        // and what it has just read, it doesn't read again
        var before = google.Reads.Count;
        Assert.Equal(picture, await atlas.PictureAsync(Somewhere, dark: false, pin: true));
        Assert.Equal(before, google.Reads.Count);
    }

    [Fact]
    public async Task AnEmptyBucketIsNoMapAndSaysSo()
    {
        using var atlas = new Atlas(Shelf(new Google([])), NullLogger<Atlas>.Instance);
        Assert.Null(await atlas.NewestAsync());
        Assert.Equal("There's no map in its bucket yet", atlas.Problem);
        Assert.Null(await atlas.PictureAsync(Somewhere, dark: false, pin: true));
    }
}
