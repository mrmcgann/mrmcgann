using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Who may run the clock (src/lib/cron.ts): "Authorization: Bearer &lt;Cron:Secret&gt;" (16 characters or more, compared in
/// constant time; the secret in the address too, off the live site), or Cloud Scheduler's own Google-signed token for
/// the clock's service account (Cron:Invoker) and our audience (Cron:Audience).
/// </summary>
public sealed class CronOptions
{
    public string Secret { get; set; } = "";
    public string Audience { get; set; } = "";
    public string Invoker { get; set; } = "";
}

/// <summary>Google's keys for its signed tokens.</summary>
public interface IGoogleKeys
{
    Task<ICollection<SecurityKey>> GetAsync(CancellationToken cancel);
}

/// <summary>From Google's published configuration, cached and refreshed as it rotates them.</summary>
public sealed class GoogleKeys(HttpClient http) : IGoogleKeys
{
    private readonly ConfigurationManager<OpenIdConnectConfiguration> config = new(
        "https://accounts.google.com/.well-known/openid-configuration", new OpenIdConnectConfigurationRetriever(), new HttpDocumentRetriever(http));

    public async Task<ICollection<SecurityKey>> GetAsync(CancellationToken cancel) => (await config.GetConfigurationAsync(cancel)).SigningKeys;
}

public sealed class CronAuth(IOptions<CronOptions> options, IGoogleKeys google, IHostEnvironment env, ILogger<CronAuth> log)
{
    private static bool Same(string a, string b) => CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    public async Task<bool> AuthorisedAsync(HttpContext ctx)
    {
        var o = options.Value;
        var auth = ctx.Request.Headers.Authorization.ToString();
        if (o.Secret.Length >= 16)
        {
            if (Same(auth, $"Bearer {o.Secret}")) return true;
            var qs = ctx.Request.Query["secret"].ToString();
            if (!env.IsProduction() && qs.Length > 0 && Same(qs, o.Secret)) return true;
        }
        if (o.Audience.Length == 0 || o.Invoker.Length == 0 || !auth.StartsWith("Bearer ", StringComparison.Ordinal)) return false;
        try
        {
            var keys = await google.GetAsync(ctx.RequestAborted);
            var result = await new JsonWebTokenHandler().ValidateTokenAsync(auth[7..], new TokenValidationParameters
            {
                ValidIssuers = ["https://accounts.google.com", "accounts.google.com"],
                ValidAudience = o.Audience,
                IssuerSigningKeys = keys,
                ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
                RequireSignedTokens = true,
                RequireExpirationTime = true,
                ClockSkew = TimeSpan.FromMinutes(2),
            });
            if (!result.IsValid) return false;
            var email = result.Claims.TryGetValue("email", out var e) ? e as string : null;
            var verified = result.Claims.TryGetValue("email_verified", out var v) && (v is true || v is "true");
            return verified && email is not null && Same(email, o.Invoker);
        }
        catch (Exception e) when (e is InvalidOperationException or HttpRequestException or IOException)
        {
            log.LogWarning(e, "Google's keys couldn't be read; the clock waits for the next minute");
            return false;
        }
    }
}
