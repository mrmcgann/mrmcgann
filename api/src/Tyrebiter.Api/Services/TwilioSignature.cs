using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Primitives;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Twilio's signature on a request it makes to us (X-Twilio-Signature; twilio.com/docs/usage/security): the address it
/// called (as it's set in Twilio, with its query), then each parameter's name and value, sorted by name the way Unix sorts
/// (case-sensitive: ordinal), signed with HMAC-SHA1 keyed by the account's auth token, base64. Every parameter Twilio sent
/// counts, so a new one Twilio adds never breaks it.
/// </summary>
public static class TwilioSignature
{
    public static string Compute(string url, IEnumerable<KeyValuePair<string, StringValues>> form, string token)
    {
        var signed = new StringBuilder(url);
        foreach (var (name, values) in form.OrderBy((p) => p.Key, StringComparer.Ordinal))
        {
            // a name sent more than once (none of Twilio's are): each value once, in order, as Twilio's own libraries do
            foreach (var value in values.OfType<string>().Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) signed.Append(name).Append(value);
        }
#pragma warning disable CA5350 // Twilio signs its requests with HMAC-SHA1 (a MAC keyed by the auth token, where SHA-1's collisions don't matter)
        var mac = HMACSHA1.HashData(Encoding.UTF8.GetBytes(token), Encoding.UTF8.GetBytes(signed.ToString()));
#pragma warning restore CA5350
        return Convert.ToBase64String(mac);
    }

    /// <summary>Whether a request is Twilio's: its signature, for the address as it's set (or with the standard port written
    /// out, or left out, as Twilio's own libraries allow), compared in constant time.</summary>
    public static bool Valid(string url, IEnumerable<KeyValuePair<string, StringValues>> form, string token, string signature)
    {
        if (signature.Length == 0 || token.Length == 0) return false;
        var given = Encoding.UTF8.GetBytes(signature);
        var fields = form.ToList();
        return Addresses(url).Any((u) => CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(Compute(u, fields, token)), given));
    }

    // the address, and the same with https's port written out or left out
    private static IEnumerable<string> Addresses(string url)
    {
        yield return url;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps) yield break;
        var rest = u.PathAndQuery;
        var withPort = $"https://{u.Host}:443{rest}";
        var withoutPort = $"https://{u.Host}{rest}";
        if (withPort != url) yield return withPort;
        if (withoutPort != url) yield return withoutPort;
    }
}
