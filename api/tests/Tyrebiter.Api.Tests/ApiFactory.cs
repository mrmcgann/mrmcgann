using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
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

/// <summary>
/// The sign-in service's published keys, as Supabase serves them at /auth/v1/.well-known/jwks.json: the tests' own key
/// pair's public half (made up here, never a real one).
/// </summary>
internal sealed class FakeKeys : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var p = ApiFactory.SigningKey.ExportParameters(false);
        var jwks = $$"""{"keys":[{"kty":"EC","crv":"P-256","alg":"ES256","use":"sig","key_ops":["verify"],"kid":"{{ApiFactory.SigningKeyId}}","x":"{{Base64UrlEncoder.Encode(p.Q.X)}}","y":"{{Base64UrlEncoder.Encode(p.Q.Y)}}"}]}""";
        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(jwks, Encoding.UTF8, "application/json") });
    }
}

/// <summary>The API, running in the test against the test database, and tokens for members.</summary>
public class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    /// <summary>The tests' own signing key: made up here, never a real one (and nothing a secret scanner mistakes for one).</summary>
    public static readonly string Secret = new('k', 48);

    /// <summary>The key pair the sign-in service signs with now (ES256), its public half published at Auth:JwksUrl.</summary>
    public static readonly ECDsa SigningKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    public const string SigningKeyId = "tests-es256";
    public const string KeysUrl = "https://auth.example/auth/v1/.well-known/jwks.json";
    public TestDatabase Database { get; }

    public ApiFactory() : this(TestDatabase.Name) { }

    /// <summary>With a database of its own, for tests whose doings the others mustn't trip over.</summary>
    protected ApiFactory(string database) => Database = new(database);

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Database", Database.ApiConnection);
        builder.UseSetting("Auth:JwtSecret", Secret);
        builder.UseSetting("Auth:JwksUrl", KeysUrl);
        builder.UseSetting("Site:PhotoBase", "https://photos.example/storage");
        builder.UseSetting("Site:VideoBase", "https://videos.example/storage");
        // what's for sale is brought up to date before each search, and what's counted is written straight away: a test never waits
        builder.UseSetting("Live:EveryMs", "0");
        builder.UseSetting("Tally:EveryMs", "0");
        builder.UseSetting("Db:Warm", "0");
        // nothing's looked at by itself (whether the database answers, whether people could bid, who isn't answering): a test that's about it does
        builder.UseSetting("Pulse:EveryMs", "0");
        builder.UseSetting("Outside:EveryMs", "0");
        // sessions that have ended, and passwords tried by scripts, are looked at when a test asks
        builder.UseSetting("Security:EndedEveryMs", "0");
        builder.UseSetting("Security:GuessesEveryMs", "0");
        builder.UseSetting("Security:EvenMs", "0");
        // and nothing closes by itself the second it's due (Services/Closer.cs)
        builder.UseSetting("Closer:On", "false");
        builder.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["Logging:LogLevel:Default"] = "Warning" }));
        // the site's own pages (Site health's self-test, the SEO audit) answer here, never from the internet
        builder.ConfigureTestServices((s) =>
        {
            s.AddSingleton<Services.ISiteFetch>(new FakeSite());
            // a listing's video (migration 124): YouTube is never asked from the tests
            s.AddSingleton<Services.IVideoCheck>(new FakeVideoCheck());
            s.AddHttpClient("auth-keys").ConfigurePrimaryHttpMessageHandler(() => new FakeKeys());
        });
    }

    /// <summary>A signed-in member's token, as the sign-in service gives it.</summary>
    public static string Token(Guid user, string email = "member@example.com", DateTime? expires = null, string? secret = null, string aal = "aal1") =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity([new Claim("sub", user.ToString()), new Claim("role", "authenticated"), new Claim("aal", aal), new Claim("email", email)]),
            Audience = "authenticated",
            Expires = expires ?? DateTime.UtcNow.AddHours(1),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret ?? Secret)), SecurityAlgorithms.HmacSha256),
        });

    /// <summary>A token as Supabase signs them now (ES256, the key named in its header), signed with the given key.</summary>
    public static string KeyToken(Guid user, ECDsa key, string keyId = SigningKeyId, string email = "member@example.com") =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity([new Claim("sub", user.ToString()), new Claim("role", "authenticated"), new Claim("aal", "aal1"), new Claim("email", email)]),
            Audience = "authenticated",
            Expires = DateTime.UtcNow.AddHours(1),
            SigningCredentials = new SigningCredentials(new ECDsaSecurityKey(key) { KeyId = keyId }, SecurityAlgorithms.EcdsaSha256),
        });

    public HttpClient MemberClient(Guid user, string email = "member@example.com")
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", Token(user, email));
        return client;
    }

    public async Task InitializeAsync() => await Database.InitializeAsync();

    /// <summary>What the tests before this one asked for, written down now rather than part way through the next (the counts go down every 10 seconds).</summary>
    public async Task SettleAsync() => await Services.GetRequiredService<Early.Journeys>().SaveAsync();

    async Task IAsyncLifetime.DisposeAsync() => await base.DisposeAsync();
}
