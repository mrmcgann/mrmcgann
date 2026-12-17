using System.Diagnostics;
using Microsoft.Extensions.Options;

namespace Tyrebiter.Api.Services;

/// <summary>A page of our own site as it came back: its status, how long it took, and its HTML (when asked for and it is HTML).</summary>
public sealed record SitePage(int Status, double Ms, string Html, int Bytes, string? Error);

/// <summary>Fetches a page of our own site from outside, the way a visitor or a search engine would (Site health, the SEO audit).</summary>
public interface ISiteFetch
{
    Task<SitePage> GetAsync(string path, string userAgent, TimeSpan timeout, bool readHtml, CancellationToken cancel = default);
}

/// <summary>
/// The site's public address (Site__SiteUrl), through Fastly like everyone else: a redirect comes back as it is (not
/// followed), and a page that doesn't answer in time is a status of 0 ("no answer in 10 seconds", "couldn't connect").
/// </summary>
public sealed class SiteFetch(HttpClient http, IOptions<SiteOptions> site) : ISiteFetch
{
    public async Task<SitePage> GetAsync(string path, string userAgent, TimeSpan timeout, bool readHtml, CancellationToken cancel = default)
    {
        var started = Stopwatch.GetTimestamp();
        double Ms() => Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(timeout);
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, site.Value.SiteUrl.TrimEnd('/') + path);
            req.Headers.TryAddWithoutValidation("User-Agent", userAgent);
            using var res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            var html = "";
            if (readHtml && (res.Content.Headers.ContentType?.ToString() ?? "").Contains("html", StringComparison.Ordinal)) html = await res.Content.ReadAsStringAsync(cts.Token);
            else await res.Content.CopyToAsync(Stream.Null, cts.Token);
            return new((int)res.StatusCode, Ms(), html, html.Length, null);
        }
        catch (OperationCanceledException) when (!cancel.IsCancellationRequested)
        {
            return new(0, Ms(), "", 0, $"no answer in {timeout.TotalSeconds:0} seconds");
        }
        catch (HttpRequestException)
        {
            return new(0, Ms(), "", 0, "couldn't connect");
        }
    }
}
