using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The keys members' sign-in tokens are checked with, as the sign-in service publishes them (a JSON Web Key Set: Supabase
/// Auth's at /auth/v1/.well-known/jwks.json now, Identity Platform's in phase 4). Fetched when first needed, again every
/// hour, and whenever a token names a key we haven't got yet (a new key is published before it signs anything).
/// </summary>
public sealed class PublishedKeys : IConfigurationRetriever<OpenIdConnectConfiguration>
{
    public async Task<OpenIdConnectConfiguration> GetConfigurationAsync(string address, IDocumentRetriever retriever, CancellationToken cancel)
    {
        var set = new JsonWebKeySet(await retriever.GetDocumentAsync(address, cancel));
        var config = new OpenIdConnectConfiguration { JsonWebKeySet = set };
        // only a key pair's public half: a shared key is never taken from a published set
        foreach (var key in set.Keys.Where((k) => k.Kty is "EC" or "RSA")) config.SigningKeys.Add(key);
        return config;
    }

    /// <summary>The keys at an address, kept up to date (through the named client "auth-keys").</summary>
    public static ConfigurationManager<OpenIdConnectConfiguration> At(string address, HttpClient http) =>
        new(address, new PublishedKeys(), new HttpDocumentRetriever(http) { RequireHttps = address.StartsWith("https://", StringComparison.Ordinal) })
        {
            AutomaticRefreshInterval = TimeSpan.FromHours(1),
            RefreshInterval = TimeSpan.FromMinutes(1),
        };
}
