using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Tyrebiter.Api.Tests;

/// <summary>The API's answers carry the website's protections and never name the server (the audit, 19 December 2026).</summary>
[Collection("api")]
public sealed class HeadersTests(ApiFactory factory)
{
    [Fact]
    public async Task EveryAnswerSaysWhatItIsAndCantBeFramed()
    {
        var client = factory.CreateClient();
        foreach (var path in new[] { "/api/home", "/healthz", "/api/no-such-thing" })
        {
            using var r = await client.GetAsync(path);
            Assert.Equal("nosniff", string.Join(",", r.Headers.GetValues("X-Content-Type-Options")));
            Assert.Equal("DENY", string.Join(",", r.Headers.GetValues("X-Frame-Options")));
            Assert.Equal("strict-origin-when-cross-origin", string.Join(",", r.Headers.GetValues("Referrer-Policy")));
            Assert.Equal("api", string.Join(",", r.Headers.GetValues("X-Tyrebiter")));
            Assert.Equal("same-origin", string.Join(",", r.Headers.GetValues("Cross-Origin-Resource-Policy")));
            // (opened by itself in a browser, whatever's in an answer does nothing)
            Assert.StartsWith("default-src 'none'; frame-ancestors 'none'", string.Join(",", r.Headers.GetValues("Content-Security-Policy")), StringComparison.Ordinal);
            Assert.False(r.Headers.Contains("Server"), path);
        }
    }

    [Fact]
    public void TheServerDoesNotNameItself()
    {
        Assert.False(factory.Services.GetRequiredService<IOptions<KestrelServerOptions>>().Value.AddServerHeader);
    }

    /// <summary>Google's load balancers keep a connection nobody's using for ten minutes, so it's never us that closes one as it's used again.</summary>
    [Fact]
    public void AQuietConnectionIsNeverClosedByUsFirst()
    {
        Assert.True(factory.Services.GetRequiredService<IOptions<KestrelServerOptions>>().Value.Limits.KeepAliveTimeout > TimeSpan.FromMinutes(10));
    }
}
