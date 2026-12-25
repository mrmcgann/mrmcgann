using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace Tyrebiter.Api.Services;

/// <summary>
/// A business's online shop (migration 139): Tyrebiter's Shopify app (its client ID and secret, from the Partner
/// Dashboard: Terraform's shopify_client_id and Secret Manager's shopify-client-secret), and the key a shop's tokens are
/// sealed with (Secret Manager's shop-token-key, 32 random bytes as base64, which Terraform makes).
/// </summary>
public sealed class ShopOptions
{
    public string ShopifyClientId { get; set; } = "";
    public string ShopifyClientSecret { get; set; } = "";
    public string TokenKey { get; set; } = "";
    /// <summary>Whether a shop's first sync starts as soon as it's connected (tests leave it to the clock).</summary>
    public bool Kick { get; set; } = true;
}

/// <summary>
/// A shop's tokens and keys as they're kept: sealed (AES-GCM: a fresh nonce, the sealed text, its tag), each bound to its
/// connection and what it is, so one can't be moved to another. Without a key on the live site, shops can't be connected;
/// development and tests use a value of their own.
/// </summary>
public sealed class ShopVault
{
    private readonly byte[]? key;

    public ShopVault(IOptions<ShopOptions> options, IHostEnvironment env, IOptions<SiteOptions> site)
    {
        var given = (options.Value.TokenKey ?? "").Trim();
        if (given.Length > 0 && given != "none")
        {
            try
            {
                var bytes = Convert.FromBase64String(given);
                if (bytes.Length >= 32) key = bytes[..32];
            }
            catch (FormatException)
            {
                key = null;
            }
        }
        else if (!env.IsProduction() || site.Value.TestMode)
        {
            key = SHA256.HashData("tyrebiter-dev-shop-tokens"u8);
        }
    }

    /// <summary>Whether tokens can be kept (a key is set).</summary>
    public bool Ready => key is not null;

    private static byte[] Aad(long link, string what) => Encoding.UTF8.GetBytes($"shop:{link}:{what}");

    public byte[] Seal(long link, string what, string plain)
    {
        if (key is null) throw new InvalidOperationException("No key for shops' tokens: set Shops__TokenKey");
        var text = Encoding.UTF8.GetBytes(plain);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var sealedText = new byte[text.Length];
        var tag = new byte[16];
        using (var gcm = new AesGcm(key, 16)) gcm.Encrypt(nonce, text, sealedText, tag, Aad(link, what));
        return [.. nonce, .. sealedText, .. tag];
    }

    /// <summary>What was sealed, or null (none kept, another connection's, or tampered with).</summary>
    public string? Open(long link, string what, byte[]? sealedBytes)
    {
        if (key is null || sealedBytes is null || sealedBytes.Length < 28) return null;
        var plain = new byte[sealedBytes.Length - 28];
        try
        {
            using var gcm = new AesGcm(key, 16);
            gcm.Decrypt(sealedBytes.AsSpan(0, 12), sealedBytes.AsSpan(12, plain.Length), sealedBytes.AsSpan(12 + plain.Length), plain, Aad(link, what));
            return Encoding.UTF8.GetString(plain);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>A sealed value as the database gives it (base64), opened.</summary>
    public string? Open(long link, string what, string? base64)
    {
        if (string.IsNullOrEmpty(base64)) return null;
        try
        {
            return Open(link, what, Convert.FromBase64String(base64));
        }
        catch (FormatException)
        {
            return null;
        }
    }
}
