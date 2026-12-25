using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;

namespace Tyrebiter.Api.Services;

/// <summary>A call to a business's shop: its method, address, body and headers.</summary>
public sealed record ShopCall(HttpMethod Method, string Url, string? Body = null, string? ContentType = null, IReadOnlyDictionary<string, string>? Headers = null);

/// <summary>
/// What a shop answered: its status, body and headers (names in lower case), or why there was no answer ("address": not
/// one on the public internet; "unreachable"; "too_big"), with a status of 0.
/// </summary>
public sealed record ShopReply(int Status, string Body, IReadOnlyDictionary<string, string> Headers, string? Problem = null)
{
    public static ShopReply Failed(string why) => new(0, "", new Dictionary<string, string>(), why);

    public bool Ok => Status is >= 200 and < 300;

    public string? Header(string name) => Headers.TryGetValue(name.ToLowerInvariant(), out var v) ? v : null;
}

/// <summary>
/// Talking to a business's own online shop (migration 139): its Shopify Admin API, or its WooCommerce site's REST API.
/// Tests give their own.
/// </summary>
public interface IShopWeb
{
    Task<ShopReply> SendAsync(ShopCall call, CancellationToken ct = default);
}

/// <summary>
/// The shop client: as the stock files' fetcher, only an https:// address on the public internet (a host name with a dot,
/// the standard port, nothing to sign in with in it), every address the name resolves to public and the connection made
/// to the one checked; never a redirect followed (a shop's API answers where it's asked); at most 8 MB, read as it comes;
/// 25 seconds at most.
/// </summary>
public sealed class GuardedShopWeb : IShopWeb, IDisposable
{
    private const long MaxBytes = 8L << 20;
    private readonly HttpClient http;

    public GuardedShopWeb(string userAgent)
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseProxy = false,
            UseCookies = false,
            AutomaticDecompression = DecompressionMethods.All,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            ConnectCallback = GuardedWebFetch.ConnectAsync,
        };
        http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(25) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd(userAgent);
    }

    public void Dispose() => http.Dispose();

    public async Task<ShopReply> SendAsync(ShopCall call, CancellationToken ct = default)
    {
        if (!GuardedWebFetch.AddressOk(call.Url, out var uri)) return ShopReply.Failed("address");
        using var req = new HttpRequestMessage(call.Method, uri);
        if (call.Body is not null)
        {
            req.Content = new StringContent(call.Body, Encoding.UTF8);
            req.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(call.ContentType ?? "application/json");
        }
        req.Headers.Accept.ParseAdd("application/json");
        foreach (var (k, v) in call.Headers ?? new Dictionary<string, string>())
            if (!req.Headers.TryAddWithoutValidation(k, v)) req.Content?.Headers.TryAddWithoutValidation(k, v);
        HttpResponseMessage res;
        try
        {
            res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException e) when (e.InnerException is GuardedWebFetch.NotPublicException || e.InnerException?.InnerException is GuardedWebFetch.NotPublicException)
        {
            return ShopReply.Failed("address");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException or SocketException)
        {
            return ShopReply.Failed("unreachable");
        }
        using (res)
        {
            var headers = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var h in res.Headers.Concat(res.Content.Headers)) headers[h.Key.ToLowerInvariant()] = string.Join(", ", h.Value);
            if (res.Content.Headers.ContentLength > MaxBytes) return ShopReply.Failed("too_big");
            try
            {
                await using var body = await res.Content.ReadAsStreamAsync(ct);
                using var kept = new MemoryStream();
                var buffer = new byte[81920];
                int read;
                while ((read = await body.ReadAsync(buffer, ct)) > 0)
                {
                    if (kept.Length + read > MaxBytes) return ShopReply.Failed("too_big");
                    kept.Write(buffer, 0, read);
                }
                return new ShopReply((int)res.StatusCode, Encoding.UTF8.GetString(kept.ToArray()), headers);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException)
            {
                return ShopReply.Failed("unreachable");
            }
        }
    }
}
