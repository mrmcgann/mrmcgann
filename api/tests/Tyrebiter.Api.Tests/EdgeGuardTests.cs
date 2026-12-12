using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Tyrebiter.Api;

namespace Tyrebiter.Api.Tests;

/// <summary>With the edge secret set (production), only requests that came through Fastly get an answer.</summary>
[Collection("api")]
public sealed class EdgeGuardTests(ApiFactory factory)
{
    private const string EdgeSecret = "edge-secret-for-the-tests";

    private WebApplicationFactory<Program> Guarded() => factory.WithWebHostBuilder(b => b.UseSetting("Edge:Secret", EdgeSecret));

    [Fact]
    public async Task RefusesRequestsThatDidNotComeThroughFastly()
    {
        using var app = Guarded();
        var client = app.CreateClient();
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/home")).StatusCode);

        client.DefaultRequestHeaders.Add(EdgeGuard.Header, "a-guess");
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/home")).StatusCode);
    }

    [Fact]
    public async Task AnswersFastly()
    {
        using var app = Guarded();
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add(EdgeGuard.Header, EdgeSecret);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/home")).StatusCode);
    }

    [Fact]
    public async Task TheHealthCheckIsAlwaysOpen()
    {
        using var app = Guarded();
        Assert.Equal(HttpStatusCode.OK, (await app.CreateClient().GetAsync("/healthz")).StatusCode);
    }

    [Fact]
    public async Task WithNoSecretSetEverythingIsOpen()
    {
        Assert.Equal(HttpStatusCode.OK, (await factory.CreateClient().GetAsync("/api/home")).StatusCode);
    }

    [Fact]
    public void ComparesTheWholeSecret()
    {
        var expected = System.Text.Encoding.UTF8.GetBytes(EdgeSecret);
        Assert.True(EdgeGuard.Matches(EdgeSecret, expected));
        Assert.False(EdgeGuard.Matches(EdgeSecret[..^1], expected));
        Assert.False(EdgeGuard.Matches(EdgeSecret + "x", expected));
        Assert.False(EdgeGuard.Matches("", expected));
    }
}
