using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.IdentityModel.Tokens;

namespace Tyrebiter.Api.Security;

/// <summary>
/// A session tied to the device it began on, so a copy of everything it has is no use on another. Both apps make a key that can't leave the
/// device (the iPhone's Secure Enclave, Android's Keystore) and sign with it each time they carry on; a browser that can does the same by
/// itself ("device bound session credentials", https://www.w3.org/TR/dbsc/), with the computer's own chip. Here's what's checked of each.
/// </summary>
public static class DeviceProof
{
    /// <summary>What an app signs to carry a session on: these words and the refresh token itself, which works only once.</summary>
    public static string Says(string refreshToken) => "tyrebiter refresh " + refreshToken;

    /// <summary>An app's public key as it's sent (its SubjectPublicKeyInfo in base64), when it's a P-256 key.</summary>
    public static byte[]? KeyOf(string? sent)
    {
        if (sent is not { Length: > 80 and < 300 }) return null;
        try
        {
            var der = Convert.FromBase64String(sent);
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(der, out var read);
            return read == der.Length && key.KeySize == 256 ? der : null;
        }
        catch (Exception e) when (e is FormatException or CryptographicException)
        {
            return null;
        }
    }

    /// <summary>Whether that key signed for this refresh token (ECDSA with SHA-256, as both phones' own libraries write it: DER).</summary>
    public static bool Right(byte[]? publicKey, string? proof, string refreshToken)
    {
        if (publicKey is null || proof is not { Length: > 0 and < 300 }) return false;
        try
        {
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(publicKey, out _);
            return key.VerifyData(Encoding.UTF8.GetBytes(Says(refreshToken)), Convert.FromBase64String(proof), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        }
        catch (Exception e) when (e is FormatException or CryptographicException)
        {
            return false;
        }
    }

    /// <summary>
    /// A browser's proof: a short signed statement (a JWT, "dbsc+jwt", ES256) that it holds the key, and what it was asked to sign. With no
    /// key known yet (it's just made one) the key it names itself is used, and given back. Null when anything about it isn't right.
    /// </summary>
    public static (byte[] Key, string Challenge)? Browser(string? jwt, byte[]? known)
    {
        if (jwt is not { Length: > 0 and < 4000 } || jwt.Trim('"').Split('.') is not [var head, var body, var sig]) return null;
        try
        {
            using var h = JsonDocument.Parse(Base64UrlEncoder.DecodeBytes(head));
            using var b = JsonDocument.Parse(Base64UrlEncoder.DecodeBytes(body));
            if (Text(h.RootElement, "typ") is not { } typ || !string.Equals(typ, "dbsc+jwt", StringComparison.OrdinalIgnoreCase) || Text(h.RootElement, "alg") != "ES256") return null;
            if (Text(b.RootElement, "jti") is not { Length: > 0 and <= 200 } challenge) return null;
            using var key = ECDsa.Create();
            if (known is not null) key.ImportSubjectPublicKeyInfo(known, out _);
            else if (h.RootElement.TryGetProperty("jwk", out var jwk) && Text(jwk, "kty") == "EC" && Text(jwk, "crv") == "P-256" && Text(jwk, "x") is { } x && Text(jwk, "y") is { } y)
                key.ImportParameters(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = Base64UrlEncoder.DecodeBytes(x), Y = Base64UrlEncoder.DecodeBytes(y) } });
            else return null;
            if (!key.VerifyData(Encoding.ASCII.GetBytes($"{head}.{body}"), Base64UrlEncoder.DecodeBytes(sig), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation)) return null;
            return (known ?? key.ExportSubjectPublicKeyInfo(), challenge);
        }
        catch (Exception e) when (e is FormatException or JsonException or CryptographicException or ArgumentException)
        {
            return null;
        }
    }

    private static string? Text(JsonElement o, string name) => o.ValueKind == JsonValueKind.Object && o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
