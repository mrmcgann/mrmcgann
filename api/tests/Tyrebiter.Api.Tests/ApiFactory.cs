using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Tyrebiter.Api.Tests;

/// <summary>The site's pages as a test wants them: a good page for anything not set (200, with a title, description, canonical, data and one h1).</summary>
internal sealed class FakeSite : Services.ISiteFetch
{
    public const string GoodPage = "<html><head><title>Boats for sale in Queensland · Tyrebiter</title><meta name=\"description\" content=\"Tinnies, runabouts and cruisers listed by their owners: bid, buy now or make an offer, with no buyer fees on any of them.\"><link rel=\"canonical\" href=\"x\"><script type=\"application/ld+json\">{}</script></head><body><h1>Boats</h1></body></html>";

    public Dictionary<string, Services.SitePage> Pages { get; } = new(StringComparer.Ordinal);

    public List<(string Path, string Agent)> Asked { get; } = [];

    public Task<Services.SitePage> GetAsync(string path, string userAgent, TimeSpan timeout, bool readHtml, CancellationToken cancel = default)
    {
        lock (Asked) Asked.Add((path, userAgent));
        var page = Pages.TryGetValue(path, out var p) ? p : new Services.SitePage(200, 120, GoodPage, GoodPage.Length, null);
        return Task.FromResult(readHtml ? page : page with { Html = "", Bytes = 0 });
    }
}

/// <summary>The API, running in the test against the test database, and tokens for members.</summary>
public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    /// <summary>The tests' own signing key: made up here, never a real one (and nothing a secret scanner mistakes for one).</summary>
    public static readonly string Secret = new('k', 48);
    public TestDatabase Database { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Database", TestDatabase.ConnectionString);
        builder.UseSetting("Auth:JwtSecret", Secret);
        builder.UseSetting("Site:PhotoBase", "https://photos.example/storage");
        builder.UseSetting("Site:VideoBase", "https://videos.example/storage");
        builder.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["Logging:LogLevel:Default"] = "Warning" }));
        // the site's own pages (Site health's self-test, the SEO audit) answer here, never from the internet
        builder.ConfigureTestServices((s) => s.AddSingleton<Services.ISiteFetch>(new FakeSite()));
    }

    /// <summary>A signed-in member's token, as the sign-in service gives it.</summary>
    public static string Token(Guid user, string email = "member@example.com", DateTime? expires = null, string? secret = null) =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity([new Claim("sub", user.ToString()), new Claim("role", "authenticated"), new Claim("aal", "aal1"), new Claim("email", email)]),
            Audience = "authenticated",
            Expires = expires ?? DateTime.UtcNow.AddHours(1),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret ?? Secret)), SecurityAlgorithms.HmacSha256),
        });

    public HttpClient MemberClient(Guid user, string email = "member@example.com")
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", Token(user, email));
        return client;
    }

    public async Task InitializeAsync() => await Database.InitializeAsync();

    async Task IAsyncLifetime.DisposeAsync() => await base.DisposeAsync();
}
