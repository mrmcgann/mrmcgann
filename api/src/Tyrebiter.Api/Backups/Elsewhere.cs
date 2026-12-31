using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;

namespace Tyrebiter.Api.Backups;

/// <summary>
/// Another company's storage, for the copies kept apart from Google ("Backup:Elsewhere"): anything that speaks Amazon S3's own way of asking, which
/// most do. The key it's given can put things there, read them and list them, and can't delete or change anything: the company's own lock on the
/// bucket keeps each for as long as it's to be kept, and its own rule tidies up after that (infra/README.md, "The backup city").
/// </summary>
public sealed class ElsewhereOptions
{
    /// <summary>"https://s3.ap-southeast-2.amazonaws.com", say.</summary>
    public string Url { get; set; } = "";
    public string Region { get; set; } = "ap-southeast-2";
    public string Bucket { get; set; } = "";
    public string KeyId { get; set; } = "";
    public string Secret { get; set; } = "";
}

public sealed class ElsewhereException(string message, HttpStatusCode? status = null, Exception? inner = null) : IOException(message, inner)
{
    public HttpStatusCode? Status => status;
}

public sealed class Elsewhere(HttpClient http, ElsewhereOptions options, TimeProvider? time = null)
{
    private readonly TimeProvider clock = time ?? TimeProvider.System;

    public bool Ready => options.Url.Length > 0 && options.Bucket.Length > 0 && options.KeyId.Length > 0 && options.Secret.Length > 0;

    /// <summary>Where it's kept, as people would say it: the company's own address, never the key.</summary>
    public string Where => $"{new Uri(options.Url).Host}/{options.Bucket}";

    public async Task PutAsync(string name, ReadOnlyMemory<byte> body, string type, CancellationToken ct)
    {
        var sum = SHA256.HashData(body.Span);
        using var _ = await AskAsync(HttpMethod.Put, name, "", body, Convert.ToHexStringLower(sum), new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            // (a bucket with a lock on it takes nothing without its sum, and holds what arrives to it)
            ["x-amz-checksum-sha256"] = Convert.ToBase64String(sum), ["x-amz-sdk-checksum-algorithm"] = "SHA256",
        }, type, ct);
    }

    public async Task<byte[]?> GetAsync(string name, CancellationToken ct)
    {
        try
        {
            using var r = await AskAsync(HttpMethod.Get, name, "", default, Nothing, [], null, ct);
            return await r.Content.ReadAsByteArrayAsync(ct);
        }
        catch (ElsewhereException e) when (e.Status == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    /// <summary>Until when it can't be deleted by anyone, us among them, or null when the company doesn't say it's locked.</summary>
    public async Task<DateTimeOffset?> LockedUntilAsync(string name, CancellationToken ct)
    {
        using var r = await AskAsync(HttpMethod.Head, name, "", default, Nothing, [], null, ct);
        return r.Headers.TryGetValues("x-amz-object-lock-mode", out var mode) && mode.First() == "COMPLIANCE" && r.Headers.TryGetValues("x-amz-object-lock-retain-until-date", out var until)
            && DateTimeOffset.TryParse(until.First(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : null;
    }

    /// <summary>The names of everything that begins with this, in order.</summary>
    public async Task<IReadOnlyList<string>> ListAsync(string prefix, CancellationToken ct)
    {
        var names = new List<string>();
        for (string? from = null; ;)
        {
            var query = Query([("continuation-token", from), ("list-type", "2"), ("prefix", prefix)]);
            using var r = await AskAsync(HttpMethod.Get, "", query, default, Nothing, [], null, ct);
            var page = XDocument.Parse(await r.Content.ReadAsStringAsync(ct)).Root!;
            var ns = page.Name.Namespace;
            names.AddRange(page.Elements(ns + "Contents").Select((c) => c.Element(ns + "Key")!.Value));
            if (page.Element(ns + "IsTruncated")?.Value != "true") return names;
            from = page.Element(ns + "NextContinuationToken")?.Value;
        }
    }

    private static readonly string Nothing = Convert.ToHexStringLower(SHA256.HashData([]));

    private static string Query((string Name, string? Value)[] all) =>
        string.Join('&', all.Where((x) => x.Value is not null).OrderBy((x) => x.Name, StringComparer.Ordinal).Select((x) => $"{Uri.EscapeDataString(x.Name)}={Uri.EscapeDataString(x.Value!)}"));

    /// <summary>One request, asked again a few times when it's the company's own trouble.</summary>
    private async Task<HttpResponseMessage> AskAsync(HttpMethod method, string name, string query, ReadOnlyMemory<byte> body, string sum, SortedDictionary<string, string> more, string? type, CancellationToken ct)
    {
        for (var go = 1; ; go++)
        {
            ElsewhereException why;
            try
            {
                using var ask = Signed(method, name, query, sum, more);
                if (method == HttpMethod.Put)
                {
                    ask.Content = new ReadOnlyMemoryContent(body);
                    ask.Content.Headers.ContentType = new(type!);
                }
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromMinutes(5));
                var r = await http.SendAsync(ask, limit.Token);
                if (r.IsSuccessStatusCode) return r;
                var said = method == HttpMethod.Head ? "" : await r.Content.ReadAsStringAsync(ct);
                why = new ElsewhereException($"{new Uri(options.Url).Host} answered {(int)r.StatusCode} to {method} {name}{(said.Length > 0 ? $": {Code(said)}" : "")}", r.StatusCode);
                r.Dispose();
                if ((int)why.Status! is not (408 or 429 or >= 500)) throw why;
            }
            catch (Exception e) when (e is HttpRequestException or IOException and not ElsewhereException || (e is OperationCanceledException && !ct.IsCancellationRequested))
            {
                why = new ElsewhereException($"{new Uri(options.Url).Host} couldn't be reached: {e.Message}", null, e);
            }
            if (go >= 6) throw why;
            await Task.Delay(TimeSpan.FromSeconds(Math.Min(30, Math.Pow(2, go))), ct);
        }
    }

    /// <summary>What went wrong, in the company's own words for it ("AccessDenied").</summary>
    private static string Code(string xml)
    {
        try { return XDocument.Parse(xml).Root?.Element("Code")?.Value ?? xml[..Math.Min(200, xml.Length)]; }
        catch (System.Xml.XmlException) { return xml[..Math.Min(200, xml.Length)]; }
    }

    // ---- Amazon's Signature Version 4, which says who's asking without ever sending the secret

    internal HttpRequestMessage Signed(HttpMethod method, string name, string query, string sum, SortedDictionary<string, string> more)
    {
        var now = clock.GetUtcNow();
        var (stamp, day) = (now.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture), now.ToString("yyyyMMdd", CultureInfo.InvariantCulture));
        var root = new Uri(options.Url);
        var path = $"{root.AbsolutePath.TrimEnd('/')}/{Uri.EscapeDataString(options.Bucket)}{(name.Length > 0 ? "/" + string.Join('/', name.Split('/').Select(Uri.EscapeDataString)) : "")}";
        var headers = new SortedDictionary<string, string>(more, StringComparer.Ordinal) { ["host"] = root.Authority, ["x-amz-content-sha256"] = sum, ["x-amz-date"] = stamp };
        var ask = new HttpRequestMessage(method, new Uri($"{root.Scheme}://{root.Authority}{path}{(query.Length > 0 ? "?" + query : "")}", new UriCreationOptions { DangerousDisablePathAndQueryCanonicalization = true }));
        foreach (var (k, v) in headers) if (k != "host") ask.Headers.TryAddWithoutValidation(k, v);
        ask.Headers.TryAddWithoutValidation("Authorization", Authorization(method.Method, path, query, headers, sum, stamp, day, options.Region, options.KeyId, options.Secret));
        return ask;
    }

    /// <summary>Held to Amazon's own worked example (ElsewhereTests).</summary>
    internal static string Authorization(string method, string path, string query, SortedDictionary<string, string> headers, string sum, string stamp, string day, string region, string id, string secret)
    {
        var names = string.Join(';', headers.Keys);
        var request = $"{method}\n{path}\n{query}\n{string.Concat(headers.Select((h) => $"{h.Key}:{h.Value.Trim()}\n"))}\n{names}\n{sum}";
        var scope = $"{day}/{region}/s3/aws4_request";
        var text = $"AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(request)))}";
        var key = Encoding.UTF8.GetBytes("AWS4" + secret);
        foreach (var step in (string[])[day, region, "s3", "aws4_request"]) key = HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(step));
        return $"AWS4-HMAC-SHA256 Credential={id}/{scope},SignedHeaders={names},Signature={Convert.ToHexStringLower(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(text)))}";
    }
}
