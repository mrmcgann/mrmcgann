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
public sealed partial class SignedLinks(Microsoft.Extensions.Options.IOptions<SignedLinkOptions> options, IHostEnvironment env, Microsoft.Extensions.Options.IOptions<SiteOptions> site)
{
    /// <summary>signingSecret(purpose): LINK_SECRET, or (development and tests only) the website's own value for the purpose.</summary>
    private byte[] Key(string purpose = "links")
    {
        var s = options.Value.Secret;
        if (s.Length > 0) return Encoding.UTF8.GetBytes(s);
        if (env.IsProduction() && !site.Value.TestMode) throw new InvalidOperationException($"No signing secret for {purpose}: set Links__Secret (LINK_SECRET)");
        return Encoding.UTF8.GetBytes($"supertrucker-dev-{purpose}");
    }

    /// <summary>
    /// signingSecret(purpose) as text: LINK_SECRET, or (development and tests only) the website's own value for the
    /// purpose. The live site without one fails rather than sign with something anyone could read.
    /// </summary>
    public string SigningSecret(string purpose) => Encoding.UTF8.GetString(Key(purpose));

    private static readonly string Fallback = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    /// <summary>
    /// softSecret(purpose): the secret as text, for a value that only needs to be unguessable while this server runs (it
    /// never fails: without a secret on the live site, one made up for this process).
    /// </summary>
    public string SoftSecret(string purpose)
    {
        var s = options.Value.Secret;
        if (s.Length > 0) return s;
        return env.IsProduction() && !site.Value.TestMode ? Fallback : $"supertrucker-dev-{purpose}";
    }

    /// <summary>The creator link cookie (st_ref): "code.seconds.signature", signed as src/lib/creatorsServer.ts signs it.</summary>
    public const string CreatorCookie = "st_ref";

    private string CreatorMac(string code, long at) => Base64Url(HMACSHA256.HashData(Key("creator-ref"), Encoding.UTF8.GetBytes($"creator-ref|{code}|{at}")))[..32];

    /// <summary>refCookieValue(): a creator link's cookie, signed now (or at the second given).</summary>
    public string CreatorRefValue(string code, long? at = null)
    {
        var when = at ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return $"{code}.{when}.{CreatorMac(code, when)}";
    }

    /// <summary>readRefCookie(): the link's code and when it was used, if the cookie is ours, unchanged and under 30 days old.</summary>
    public (string Code, DateTimeOffset At)? CreatorRef(string? value)
    {
        var m = RefCookie().Match(value ?? "");
        if (!m.Success || !CreatorCode().IsMatch(m.Groups[1].Value)) return null;
        var code = m.Groups[1].Value;
        var at = long.Parse(m.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
        string want;
        try
        {
            want = CreatorMac(code, at);
        }
        catch (InvalidOperationException)
        {
            return null;
        }
        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(want), Encoding.UTF8.GetBytes(m.Groups[3].Value))) return null;
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (at * 1000 > now + (5 * 60_000) || at * 1000 < now - (30L * 86_400_000)) return null;
        return (code, DateTimeOffset.FromUnixTimeSeconds(at));
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"^([a-z0-9-]{3,24})\.([0-9]{9,11})\.([A-Za-z0-9_-]{32})\z")]
    private static partial System.Text.RegularExpressions.Regex RefCookie();

    // CODE_RE in src/lib/creators.ts (the creators.code check)
    [System.Text.RegularExpressions.GeneratedRegex(@"^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]\z")]
    private static partial System.Text.RegularExpressions.Regex CreatorCode();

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
