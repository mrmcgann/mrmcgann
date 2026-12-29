using System.Net;
using System.Net.Sockets;

namespace Tyrebiter.Api.Services;

/// <summary>What came back from an address on the internet: its bytes, or why not ("address", "unreachable", "status", "too_big").</summary>
public sealed record WebFile(byte[]? Bytes, string? ContentType, string? Problem)
{
    public static WebFile Failed(string why) => new(null, null, why);
}

/// <summary>
/// Fetching what a business gives us the address of (its stock file's photos, the file its dealer software keeps):
/// only an https:// web address on the internet, never one inside a private network or this server's own.
/// </summary>
public interface IWebFetch
{
    Task<WebFile> GetAsync(string url, long maxBytes, CancellationToken cancel = default);
}

/// <summary>
/// The fetcher: https only, a host name (never a number), the standard port, no user name or password in it; every
/// address the name resolves to must be on the public internet (never private, shared, loopback, link-local (the cloud's
/// metadata server is one), multicast or reserved), and the connection is made to the address that was checked, so a
/// name can't be pointed somewhere else between the check and the connection. Redirects are followed by hand, three at
/// most, each checked the same way. At most <c>maxBytes</c>, read as they arrive (a size it says isn't trusted), and a
/// minute at most for all of it: a server that stops part way never holds up the clock.
/// </summary>
public sealed class GuardedWebFetch : IWebFetch, IDisposable
{
    private readonly HttpClient http;
    private readonly TimeSpan longest;

    public GuardedWebFetch(string userAgent) : this(userAgent, Handler(), TimeSpan.FromSeconds(60)) { }

    /// <summary>For the tests: what answers, and the longest it's given.</summary>
    internal GuardedWebFetch(string userAgent, HttpMessageHandler handler, TimeSpan longest)
    {
        this.longest = longest;
        http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(30) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd(userAgent);
    }

    /// <summary>The connection both this and the shops' client use: checked addresses only, and nothing followed or kept by itself.</summary>
    internal static SocketsHttpHandler Handler() => new()
    {
        AllowAutoRedirect = false,
        UseProxy = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.All,
        ConnectTimeout = TimeSpan.FromSeconds(10),
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        ConnectCallback = ConnectAsync,
    };

    public void Dispose() => http.Dispose();

    /// <summary>The address is one we'll fetch: https, a host name with a dot, the standard port, nothing to sign in with.</summary>
    public static bool AddressOk(string url, out Uri uri)
    {
        uri = null!;
        if (url.Length is 0 or > 2000 || !Uri.TryCreate(url, UriKind.Absolute, out var u)) return false;
        if (u.Scheme != Uri.UriSchemeHttps || u.UserInfo.Length > 0 || !u.IsDefaultPort || u.HostNameType != UriHostNameType.Dns) return false;
        if (!u.Host.Contains('.', StringComparison.Ordinal) || u.Host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase)
            || u.Host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) || u.Host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)) return false;
        uri = u;
        return true;
    }

    /// <summary>An address on the public internet: IPv4 outside every private and special range, IPv6 global unicast only.</summary>
    public static bool Public(IPAddress a)
    {
        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (a.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = a.GetAddressBytes();
            return !(b[0] == 0 || b[0] == 10 || b[0] == 127 || b[0] >= 224
                || (b[0] == 100 && b[1] >= 64 && b[1] <= 127)          // shared (carrier-grade NAT)
                || (b[0] == 169 && b[1] == 254)                          // link-local: the cloud's metadata server
                || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                || (b[0] == 192 && b[1] == 0 && b[2] is 0 or 2)          // protocol assignments, documentation
                || (b[0] == 192 && b[1] == 88 && b[2] == 99)             // 6to4 relays
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 198 && b[1] is 18 or 19)                     // benchmarking
                || (b[0] == 198 && b[1] == 51 && b[2] == 100)            // documentation
                || (b[0] == 203 && b[1] == 0 && b[2] == 113));           // documentation
        }
        if (a.AddressFamily != AddressFamily.InterNetworkV6) return false;
        var v = a.GetAddressBytes();
        // global unicast (2000::/3), but not Teredo and the IETF's (2001::/23), documentation (2001:db8::/32) or 6to4 (2002::/16)
        if ((v[0] & 0xE0) != 0x20) return false;
        if (v[0] == 0x20 && v[1] == 0x01 && v[2] == 0x00 && v[3] < 0x02) return false;
        if (v[0] == 0x20 && v[1] == 0x01 && v[2] == 0x0d && v[3] == 0xb8) return false;
        return !(v[0] == 0x20 && v[1] == 0x02);
    }

    /// <summary>A refusal of where a name led: the address isn't on the public internet.</summary>
    internal sealed class NotPublicException : Exception
    {
        public NotPublicException() : base("not a public address") { }
    }

    /// <summary>The connection, made only to an address on the public internet that the name resolved to (shops use it too).</summary>
    internal static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken cancel)
    {
        var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, cancel);
        // every address it resolves to, not just the first: one name with a private address beside public ones is refused
        if (addresses.Length == 0 || !addresses.All(Public)) throw new NotPublicException();
        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(addresses, context.DnsEndPoint.Port, cancel);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    /// <summary>
    /// What's sent, read as it comes, or null when it's more than <c>maxBytes</c>. HttpClient's own time limit ends once the
    /// headers are in, so the token given here has to be one that ends by itself.
    /// </summary>
    internal static async Task<byte[]?> BodyAsync(HttpContent content, long maxBytes, CancellationToken limit)
    {
        await using var body = await content.ReadAsStreamAsync(limit);
        using var kept = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(buffer, limit)) > 0)
        {
            if (kept.Length + read > maxBytes) return null;
            kept.Write(buffer, 0, read);
        }
        return kept.ToArray();
    }

    public async Task<WebFile> GetAsync(string url, long maxBytes, CancellationToken cancel = default)
    {
        if (!AddressOk(url, out var uri)) return WebFile.Failed("address");
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        limit.CancelAfter(longest);
        for (var hop = 0; hop <= 3; hop++)
        {
            HttpResponseMessage res;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, uri);
                res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, limit.Token);
            }
            catch (HttpRequestException e) when (e.InnerException is NotPublicException || e.InnerException?.InnerException is NotPublicException)
            {
                return WebFile.Failed("address");
            }
            catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException or SocketException)
            {
                return WebFile.Failed("unreachable");
            }
            using (res)
            {
                if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is { } next)
                {
                    var to = next.IsAbsoluteUri ? next : new Uri(uri, next);
                    if (!AddressOk(to.ToString(), out uri)) return WebFile.Failed("address");
                    continue;
                }
                if (!res.IsSuccessStatusCode) return WebFile.Failed("status");
                if (res.Content.Headers.ContentLength > maxBytes) return WebFile.Failed("too_big");
                try
                {
                    return await BodyAsync(res.Content, maxBytes, limit.Token) is { } bytes ? new WebFile(bytes, res.Content.Headers.ContentType?.MediaType, null) : WebFile.Failed("too_big");
                }
                catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException)
                {
                    return WebFile.Failed("unreachable");
                }
            }
        }
        return WebFile.Failed("unreachable");
    }
}
