using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Tyrebiter.Api.Tests;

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
