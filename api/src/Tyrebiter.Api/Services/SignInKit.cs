using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The keys our own sign-in uses (Auth:SigningKey, an EC P-256 key in PEM; Auth:FactorKey, 32 random bytes in base64),
/// with what it makes from them: the access tokens members carry (ES256, the key named in the header, published as a
/// JSON Web Key Set at /api/auth/keys), the HMACs codes are kept as, and the sealing of authenticator apps' keys.
/// </summary>
public sealed class SignInKeys
{
    private readonly ECDsa signing;
    private readonly byte[] factorKey;

    public SignInKeys(string signingPem, string factorKey, string issuer, IEnumerable<string>? retiredPems = null)
    {
        signing = ECDsa.Create();
        signing.ImportFromPem(signingPem);
        if (signing.KeySize != 256) throw new InvalidOperationException("Auth:SigningKey must be an EC P-256 key.");
        this.factorKey = Convert.FromBase64String(factorKey);
        if (this.factorKey.Length < 32) throw new InvalidOperationException("Auth:FactorKey must be 32 random bytes, in base64.");
        Issuer = issuer;
        KeyId = IdOf(signing);
        var retired = (retiredPems ?? []).Where((p) => p.Length > 0).Select((p) =>
        {
            var k = ECDsa.Create();
            k.ImportFromPem(p);
            return k;
        }).ToList();
        PublicKeys = [Public(signing, KeyId), .. retired.Select((k) => Public(k, IdOf(k)))];
    }

    public string Issuer { get; }

    public string KeyId { get; }

    /// <summary>Every key a token may be signed with: the one in use, and any retired one still honoured.</summary>
    public IReadOnlyList<SecurityKey> PublicKeys { get; }

    /// <summary>A key's name: the first 16 characters of its public half's SHA-256, base64url.</summary>
    private static string IdOf(ECDsa key) => SignInCodes.Base64Url(SHA256.HashData(key.ExportSubjectPublicKeyInfo()))[..16];

    private static ECDsaSecurityKey Public(ECDsa key, string id)
    {
        var p = ECDsa.Create(key.ExportParameters(false));
        return new ECDsaSecurityKey(p) { KeyId = id };
    }

    /// <summary>The published keys (/api/auth/keys), as Supabase and Identity Platform publish theirs.</summary>
    public string Jwks()
    {
        var keys = new JsonArray();
        foreach (var k in PublicKeys.OfType<ECDsaSecurityKey>())
        {
            var p = k.ECDsa.ExportParameters(false);
            keys.Add(new JsonObject
            {
                ["kty"] = "EC", ["crv"] = "P-256", ["x"] = SignInCodes.Base64Url(p.Q.X!), ["y"] = SignInCodes.Base64Url(p.Q.Y!),
                ["kid"] = k.KeyId, ["use"] = "sig", ["alg"] = "ES256",
            });
        }
        return new JsonObject { ["keys"] = keys }.ToJsonString();
    }

    /// <summary>
    /// A member's access token: who they are, how they logged in (aal and amr, as Supabase wrote them, so the database's
    /// rules read it unchanged) and their session; and whether it was made in Australia or overseas, when we know: one made here
    /// opens nothing from there (Security/Whereabouts.cs).
    /// </summary>
    public string AccessToken(Guid user, Guid session, string aal, JsonArray amr, DateTime now, TimeSpan life, string? place = null)
    {
        var methods = amr.OfType<JsonObject>().Select((m) => (object)new Dictionary<string, object>
        {
            ["method"] = m["method"]?.ToString() ?? "",
            ["timestamp"] = m["timestamp"] is JsonValue t && t.TryGetValue<long>(out var ts) ? ts : 0L,
        }).ToList();
        var claims = new Dictionary<string, object>
        {
            ["sub"] = user.ToString(), ["role"] = "authenticated", ["aal"] = aal, ["amr"] = methods,
            ["session_id"] = session.ToString(), ["is_anonymous"] = false,
        };
        if (place is not null) claims[Security.Whereabouts.Claim] = place == Security.Whereabouts.Overseas ? place : "au";
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = "authenticated",
            IssuedAt = now,
            NotBefore = now,
            Expires = now + life,
            Claims = claims,
            SigningCredentials = new SigningCredentials(new ECDsaSecurityKey(signing) { KeyId = KeyId }, SecurityAlgorithms.EcdsaSha256),
        });
    }

    /// <summary>What a code (or recovery code, or key) is kept as: its HMAC, so the database never holds one as it is.</summary>
    public byte[] Hmac(string kind, string value) => HMACSHA256.HashData(factorKey, Encoding.UTF8.GetBytes(kind + ":" + value));

    /// <summary>An authenticator app's key, sealed (AES-GCM: a fresh nonce, then the sealed key, then its tag).</summary>
    public byte[] Seal(byte[] plain)
    {
        var nonce = RandomNumberGenerator.GetBytes(12);
        var sealedKey = new byte[plain.Length];
        var tag = new byte[16];
        using (var gcm = new AesGcm(factorKey.AsSpan(0, 32), 16)) gcm.Encrypt(nonce, plain, sealedKey, tag, "totp"u8);
        return [.. nonce, .. sealedKey, .. tag];
    }

    public byte[] Open(byte[] sealedKey)
    {
        var plain = new byte[sealedKey.Length - 28];
        using (var gcm = new AesGcm(factorKey.AsSpan(0, 32), 16)) gcm.Decrypt(sealedKey.AsSpan(0, 12), sealedKey.AsSpan(12, plain.Length), sealedKey.AsSpan(12 + plain.Length), plain, "totp"u8);
        return plain;
    }
}

/// <summary>Codes, tickets and keys: made at random, kept as hashes, typed back in forgivingly.</summary>
public static class SignInCodes
{
    /// <summary>The letters a recovery code is made of: none that look alike (no 0, 1, i, l or o).</summary>
    private const string Letters = "23456789abcdefghjkmnpqrstuvwxyz";

    public static string Base64Url(ReadOnlySpan<byte> b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>A 6-digit code, every one as likely.</summary>
    public static string SixDigits() => RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// One of 8 digits, for a forgotten password: the only code that opens an account by itself. With 6, somebody asking for one on each of a
    /// million accounts, and guessing a few times at each, would be right now and then; with 8 it's a hundred times less often.
    /// </summary>
    public static string EightDigits() => RandomNumberGenerator.GetInt32(100_000_000).ToString("D8", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>A ticket, refresh token or device key: 32 random bytes, base64url.</summary>
    public static string Token() => Base64Url(RandomNumberGenerator.GetBytes(32));

    /// <summary>How a ticket, refresh token or device key is kept: its SHA-256.</summary>
    public static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    /// <summary>Ten recovery codes, each two groups of five ("k7m2p-x9q4r").</summary>
    public static IReadOnlyList<string> RecoveryCodes(int count = 10) =>
        [.. Enumerable.Range(0, count).Select((_) =>
        {
            var c = new char[11];
            for (var i = 0; i < 11; i++) c[i] = i == 5 ? '-' : Letters[RandomNumberGenerator.GetInt32(Letters.Length)];
            return new string(c);
        })];

    /// <summary>A recovery code as typed: lower case, its letters and digits only.</summary>
    public static string CleanRecovery(string typed) => new([.. typed.ToLowerInvariant().Where(char.IsAsciiLetterOrDigit)]);
}

/// <summary>
/// Authenticator app codes (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits), as every authenticator app makes them. A
/// code a step either side of now is taken (a phone's clock drifts), and the database makes sure each works once.
/// </summary>
public static class Totp
{
    private const string Base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static byte[] NewKey() => RandomNumberGenerator.GetBytes(20);

    public static long Step(DateTimeOffset at) => at.ToUnixTimeSeconds() / 30;

    /// <summary>The code for one step (RFC 4226's dynamic truncation).</summary>
    public static string Code(byte[] key, long step)
    {
        Span<byte> counter = stackalloc byte[8];
        for (var i = 7; i >= 0; i--, step >>= 8) counter[i] = (byte)(step & 0xff);
#pragma warning disable CA5350 // RFC 6238: authenticator apps make their codes with HMAC-SHA1 (it's a MAC here, where SHA-1's collisions don't matter)
        var h = HMACSHA1.HashData(key, counter);
#pragma warning restore CA5350
        var o = h[^1] & 0x0f;
        var n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
        return (n % 1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);
    }

    /// <summary>The step a typed code belongs to (now, or one either side), or null.</summary>
    public static long? Match(byte[] key, string code, DateTimeOffset now)
    {
        if (code.Length != 6) return null;
        var at = Step(now);
        long? found = null;
        for (var s = at - 1; s <= at + 1; s++)
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Code(key, s)), Encoding.ASCII.GetBytes(code))) found ??= s;
        return found;
    }

    /// <summary>The key as an authenticator app takes it typed in: base32, no padding.</summary>
    public static string ToBase32(byte[] key)
    {
        var o = new StringBuilder();
        int buffer = 0, bits = 0;
        foreach (var b in key)
        {
            buffer = (buffer << 8) | b;
            bits += 8;
            while (bits >= 5)
            {
                o.Append(Base32[(buffer >> (bits - 5)) & 31]);
                bits -= 5;
            }
        }
        if (bits > 0) o.Append(Base32[(buffer << (5 - bits)) & 31]);
        return o.ToString();
    }

    /// <summary>The link an authenticator app reads from the QR code.</summary>
    public static string Uri(byte[] key, string issuer, string account) =>
        $"otpauth://totp/{System.Uri.EscapeDataString(issuer)}:{System.Uri.EscapeDataString(account)}?secret={ToBase32(key)}&issuer={System.Uri.EscapeDataString(issuer)}&algorithm=SHA1&digits=6&period=30";

    /// <summary>That link as a QR code, an SVG picture.</summary>
    public static string QrSvg(string uri)
    {
        using var gen = new QRCoder.QRCodeGenerator();
        using var data = gen.CreateQrCode(uri, QRCoder.QRCodeGenerator.ECCLevel.M);
        return new QRCoder.SvgQRCode(data).GetGraphic(4);
    }
}

/// <summary>
/// Passwords, kept as bcrypt (cost 12; Supabase's are bcrypt at cost 10, and carry over as they are). bcrypt reads 72
/// bytes at most, so a longer password is refused rather than cut short.
/// <para>
/// Working one out takes a quarter of a second of a processor, on purpose. So only half of a server's work on them at once,
/// however many people log in together, and everyone else's bids and searches carry on; the rest wait their turn, and past
/// a few seconds' worth they're told we're busy.
/// </para>
/// </summary>
public static class PasswordHashes
{
    public const int MaxBytes = 72;
    private const int Cost = 12;

    /// <summary>Checked when there's no account, so a wrong email takes as long as a wrong password.</summary>
    private static readonly string Decoy = BCrypt.Net.BCrypt.HashPassword(Convert.ToBase64String(RandomNumberGenerator.GetBytes(18)), Cost);

    public static bool TooLong(string password) => Encoding.UTF8.GetByteCount(password) > MaxBytes;

    private static readonly int AtOnce = Math.Max(1, Environment.ProcessorCount / 2);
    private static readonly SemaphoreSlim Room = new(AtOnce);
    private static int waiting;

    private static async Task<T> InTurnAsync<T>(Func<T> work, CancellationToken ct)
    {
        if (Interlocked.Increment(ref waiting) > AtOnce * 30)
        {
            Interlocked.Decrement(ref waiting);
            throw new DbBusyException(Trouble.Line);
        }
        try
        {
            await Room.WaitAsync(ct);
            try
            {
                return await Task.Run(work, ct);
            }
            finally
            {
                Room.Release();
            }
        }
        finally
        {
            Interlocked.Decrement(ref waiting);
        }
    }

    public static Task<string> HashAsync(string password, CancellationToken ct = default) => InTurnAsync(() => BCrypt.Net.BCrypt.HashPassword(password, Cost), ct);

    public static Task<bool> VerifyAsync(string password, string? hash, CancellationToken ct = default) => InTurnAsync(() => Verify(password, hash), ct);

    private static bool Verify(string password, string? hash)
    {
        if (TooLong(password)) return false;
        try
        {
            return BCrypt.Net.BCrypt.Verify(password, hash ?? Decoy) && hash is not null;
        }
        catch (BCrypt.Net.SaltParseException)
        {
            return false;
        }
    }
}

/// <summary>Has a password turned up in a data breach? (Supabase checked this for us; now we ask Have I Been Pwned.)</summary>
public interface IBreachedPasswords
{
    Task<bool> SeenAsync(string password, CancellationToken ct = default);
}

/// <summary>
/// Have I Been Pwned's range search: only the first 5 characters of the password's SHA-1 leave here (k-anonymity), with
/// padding so the answer's size says nothing either. If it doesn't answer, the password is allowed.
/// </summary>
public sealed class PwnedPasswords(HttpClient http, ILogger<PwnedPasswords> log) : IBreachedPasswords
{
    public async Task<bool> SeenAsync(string password, CancellationToken ct = default)
    {
#pragma warning disable CA5350 // Have I Been Pwned's range search is keyed by SHA-1: only its first 5 characters leave here
        var sha = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(password)));
#pragma warning restore CA5350
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, new Uri($"https://api.pwnedpasswords.com/range/{sha[..5]}"));
            req.Headers.Add("Add-Padding", "true");
            using var res = await http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return false;
            foreach (var line in (await res.Content.ReadAsStringAsync(ct)).Split('\n'))
            {
                var parts = line.Trim().Split(':');
                if (parts.Length == 2 && string.Equals(parts[0], sha[5..], StringComparison.OrdinalIgnoreCase) && long.TryParse(parts[1], out var n) && n > 0) return true;
            }
            return false;
        }
        catch (Exception e) when (e is HttpRequestException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            log.LogWarning(e, "Have I Been Pwned didn't answer; the password is allowed");
            return false;
        }
    }
}

/// <summary>No breach check (tests, and development without the internet).</summary>
public sealed class NoBreachCheck : IBreachedPasswords
{
    public Task<bool> SeenAsync(string password, CancellationToken ct = default) => Task.FromResult(false);
}

/// <summary>Where a log-in came from, in words a member knows ("Chrome on Mac", "the Tyrebiter app on iPhone").</summary>
public static class DeviceNames
{
    /// <summary>What a device we can't name is called in the emailed code's words.</summary>
    public const string Unknown = "a new device";

    public static string From(string userAgent)
    {
        var ua = userAgent ?? "";
        bool Has(string s) => ua.Contains(s, StringComparison.OrdinalIgnoreCase);
        var os = Has("iPhone") ? "iPhone" : Has("iPad") ? "iPad" : Has("Android") ? "Android" : Has("Mac OS") || Has("Macintosh") ? "Mac"
            : Has("Windows") ? "Windows" : Has("CrOS") ? "Chromebook" : Has("Linux") ? "Linux" : "";
        if (Has("Tyrebiter")) return os.Length > 0 ? $"the Tyrebiter app on {os}" : "the Tyrebiter app";
        var browser = Has("Edg/") ? "Edge" : Has("Firefox/") || Has("FxiOS") ? "Firefox" : Has("CriOS") || (Has("Chrome/") && !Has("Chromium")) ? "Chrome"
            : Has("Safari/") ? "Safari" : "";
        return browser.Length > 0 && os.Length > 0 ? $"{browser} on {os}" : browser.Length > 0 ? browser : os.Length > 0 ? $"a browser on {os}" : Unknown;
    }

    /// <summary>
    /// Whether a session that began on one could be carrying on on the other: a browser's cookies never move to another browser, or from
    /// Windows to a Mac. What can change by itself doesn't count ("the computer's version of this page" on a phone or an iPad; a name we
    /// couldn't tell).
    /// </summary>
    public static bool SameKind(string? began, string? now)
    {
        static (string Browser, string System) Of(string? name)
        {
            if (name is not { Length: > 0 } || name == Unknown) return ("", "");
            var at = name.LastIndexOf(" on ", StringComparison.Ordinal);
            var (browser, system) = at < 0 ? (name, "") : (name[..at], name[(at + 4)..]);
            return (browser == "a browser" ? "" : browser, system switch { "iPhone" or "iPad" or "Mac" => "Apple", "Android" or "Linux" or "Chromebook" => "Linux", _ => system });
        }
        var (a, b) = (Of(began), Of(now));
        return (a.Browser.Length == 0 || b.Browser.Length == 0 || a.Browser == b.Browser) && (a.System.Length == 0 || b.System.Length == 0 || a.System == b.System);
    }

    /// <summary>An email as a hint ("r•••@gmail.com").</summary>
    public static string MaskEmail(string email)
    {
        var at = email.IndexOf('@', StringComparison.Ordinal);
        return at <= 0 ? email : $"{email[0]}•••{email[at..]}";
    }

    /// <summary>A mobile as a hint ("•••• ••• 123").</summary>
    public static string MaskPhone(string phone)
    {
        var digits = new string([.. phone.Where(char.IsAsciiDigit)]);
        return digits.Length < 3 ? "your mobile" : $"•••• ••• {digits[^3..]}";
    }
}
