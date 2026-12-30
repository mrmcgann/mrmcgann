using System.Buffers;
using System.IO.Compression;
namespace Tyrebiter.Api.Endpoints;

/// <summary>How long Fastly (the edge) and browsers may keep an answer.</summary>
public static class Edge
{
    /// <summary>
    /// The same for everyone: Fastly keeps it for a few seconds and serves the old copy while it fetches a new one. Only Fastly is
    /// told that: a browser that hears it gives a page its own old copy first, and a price from a minute ago with it.
    /// </summary>
    public static void Public(HttpContext ctx, int seconds, int stale)
    {
        ctx.Response.Headers.CacheControl = $"public, max-age=0, s-maxage={seconds}";
        ctx.Response.Headers["Surrogate-Control"] = $"max-age={seconds}, stale-while-revalidate={stale}, stale-if-error=86400";
    }

    /// <summary>One member's own: never kept by Fastly or shared caches.</summary>
    public static void Private(HttpContext ctx) => ctx.Response.Headers.CacheControl = "private, no-store";

    /// <summary>JSON the database built, as it is.</summary>
    public static IResult Json(string? json, int status = 200) => Results.Text(json ?? "null", "application/json; charset=utf-8", statusCode: status);

    /// <summary>
    /// The same for one that's kept as the bytes it's sent as. What anyone can have (and the edge keeps) goes squeezed, a tenth
    /// of the size: a page of results is 80 KB, and every one the edge hasn't got crosses from here to it.
    /// </summary>
    public static IResult Json(byte[]? json) => new Bytes(json ?? "null"u8.ToArray());

    private sealed class Bytes(byte[] json) : IResult
    {
        /// <summary>Smaller than this fits in the first packet anyway.</summary>
        private const int Least = 1_400;

        public async Task ExecuteAsync(HttpContext ctx)
        {
            var res = ctx.Response;
            res.ContentType = "application/json; charset=utf-8";
            var open = res.Headers.CacheControl.ToString().StartsWith("public", StringComparison.Ordinal);
            if (open && json.Length >= Least) res.Headers.Append("Vary", "Accept-Encoding");
            if (open && json.Length >= Least && ctx.Request.Headers.AcceptEncoding.ToString() is { Length: > 0 } takes)
            {
                var br = takes.Contains("br", StringComparison.OrdinalIgnoreCase);
                if (br || takes.Contains("gzip", StringComparison.OrdinalIgnoreCase))
                {
                    var room = ArrayPool<byte>.Shared.Rent(br ? BrotliEncoder.GetMaxCompressedLength(json.Length) : json.Length + 1024);
                    try
                    {
                        if ((br ? BrotliEncoder.TryCompress(json, room, out var n, quality: 2, window: 18) : Gzip(json, room, out n)) && n < json.Length)
                        {
                            res.Headers.ContentEncoding = br ? "br" : "gzip";
                            res.ContentLength = n;
                            await res.Body.WriteAsync(room.AsMemory(0, n), ctx.RequestAborted);
                            return;
                        }
                    }
                    finally
                    {
                        ArrayPool<byte>.Shared.Return(room);
                    }
                }
            }
            res.ContentLength = json.Length;
            await res.Body.WriteAsync(json, ctx.RequestAborted);
        }

        private static bool Gzip(byte[] json, byte[] room, out int n)
        {
            using var to = new MemoryStream(room);
            try
            {
                using (var zip = new GZipStream(to, CompressionLevel.Fastest, leaveOpen: true)) zip.Write(json);
                n = (int)to.Position;
                return true;
            }
            catch (NotSupportedException)
            {
                // it didn't get any smaller
                n = 0;
                return false;
            }
        }
    }
}
