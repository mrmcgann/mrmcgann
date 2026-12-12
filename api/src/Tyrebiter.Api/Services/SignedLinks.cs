using System.Security.Cryptography;
using System.Text;

namespace Tyrebiter.Api.Services;

/// <summary>Where the secret for links is: LINK_SECRET (or CRON_SECRET until it's set), as the website signs them.</summary>
public sealed class SignedLinkOptions
{
    public string Secret { get; set; } = "";
}

/// <summary>
/// Tamper-proof links that work without signing in ("manage alerts" in an email), signed exactly as the website signs
/// them (src/lib/links.ts): base64url(payload) "." the first 22 characters of the HMAC-SHA256, base64url. Without a
/// secret, the live site refuses them; development and tests use the website's own development value.
/// </summary>
public sealed class SignedLinks(Microsoft.Extensions.Options.IOptions<SignedLinkOptions> options, IHostEnvironment env, Microsoft.Extensions.Options.IOptions<SiteOptions> site)
{
    private byte[] Key()
    {
        var s = options.Value.Secret;
        if (s.Length > 0) return Encoding.UTF8.GetBytes(s);
        if (env.IsProduction() && !site.Value.TestMode) throw new InvalidOperationException("No signing secret for links: set Links__Secret (LINK_SECRET)");
        return Encoding.UTF8.GetBytes("supertrucker-dev-links");
    }

    private string Mac(string payload) => Base64Url(HMACSHA256.HashData(Key(), Encoding.UTF8.GetBytes(payload)))[..22];

    public string Sign(string payload) => $"{Base64Url(Encoding.UTF8.GetBytes(payload))}.{Mac(payload)}";

    public string? Verify(string? token)
    {
        var parts = (token ?? "").Split('.');
        if (parts.Length < 2 || parts[0].Length == 0 || parts[1].Length == 0) return null;
        string payload;
        try { payload = Encoding.UTF8.GetString(FromBase64Url(parts[0])); }
        catch (FormatException) { return null; }
        var want = Encoding.UTF8.GetBytes(Mac(payload));
        var got = Encoding.UTF8.GetBytes(parts[1]);
        return CryptographicOperations.FixedTimeEquals(want, got) ? payload : null;
    }

    /// <summary>The member a "manage alerts" link is for ("u:&lt;id&gt;").</summary>
    public Guid? UserFromToken(string? token) =>
        Verify(token) is { } p && p.StartsWith("u:", StringComparison.Ordinal) && Guid.TryParse(p[2..], out var id) ? id : null;

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] FromBase64Url(string s)
    {
        var b = s.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(b.PadRight(b.Length + ((4 - (b.Length % 4)) % 4), '='));
    }
}
