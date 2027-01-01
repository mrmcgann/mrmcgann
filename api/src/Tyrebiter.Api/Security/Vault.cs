using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>
/// The key what's most private is sealed with: Secret Manager's vault-key, 32 random bytes as base64, made by hand so it's never in
/// Terraform's record either (infra/README.md, step 4). Any it took over from go after it, a space between, newest first: they still open
/// what they sealed. <see cref="Old"/> is the same, for anywhere that keeps them apart.
/// </summary>
public sealed class VaultOptions
{
    public string Key { get; set; } = "";
    public string Old { get; set; } = "";
}

/// <summary>
/// What a stolen copy of the database would be worth most for, kept so it's worth nothing: the accounts members are paid into, sealed
/// with a key the database never has (AES-256-GCM, a fresh nonce each), and a mark in place of what we only ever need to compare (a
/// date of birth, whether two people are paid into one account), which can't be turned back without a key either.
/// <para>
/// Each thing is sealed to what it is and whose: one member's account number put in another's row doesn't open, so nobody can send a
/// seller's money somewhere else by changing the database alone.
/// </para>
/// <para>
/// A new key goes in front of the one there is, and everything that's sealed from then on uses it; by the next morning so has everything
/// that was sealed before (<see cref="KeptDesk"/>). Marks go on being made with the oldest, since some can't be made again from what we keep.
/// </para>
/// </summary>
public sealed class Vault
{
    private sealed record Key(string Id, byte[] Seals);

    private readonly Key[] keys = [];
    private readonly byte[] marks = [];

    public Vault(IOptions<VaultOptions> options, IHostEnvironment env, IOptions<SiteOptions> site)
    {
        var given = Given(options.Value.Key).Concat(Given(options.Value.Old)).ToList();
        if (given.Count == 0 && (!env.IsProduction() || site.Value.TestMode)) given.Add(SHA256.HashData("tyrebiter-dev-vault"u8));
        if (given.Count == 0) return;
        keys = [.. given.Select((k) => new Key(Convert.ToHexStringLower(Made(k, "name")[..4]), Made(k, "seal")))];
        marks = Made(given[^1], "mark");
        ForTheDatabase = Convert.ToHexStringLower(Made(given[^1], "identity"));
    }

    /// <summary>What the key everything's sealed with now is called, at the front of each thing it sealed ("" without one).</summary>
    public string Name => keys.Length > 0 ? keys[0].Id : "";

    /// <summary>Whether there's a key. The live site doesn't start without one (Security/Safe.cs).</summary>
    public bool Ready => keys.Length > 0;

    /// <summary>
    /// What the database is told for as long as each call takes, to make its own marks with (identity_hash(): accounts that share a mobile,
    /// an address or a bank account; people we've closed). It's never kept there.
    /// </summary>
    public string ForTheDatabase { get; } = "";

    private static IEnumerable<byte[]> Given(string? text)
    {
        foreach (var one in (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            if (one == "none") continue;
            var bytes = Array.Empty<byte>();
            try
            {
                bytes = Convert.FromBase64String(one);
            }
            catch (FormatException)
            {
                // said below
            }
            if (bytes.Length < 32) throw new InvalidOperationException("Vault:Key must be 32 random bytes, in base64.");
            yield return bytes;
        }
    }

    /// <summary>One key for each thing, all from the one that's given: knowing one says nothing about another.</summary>
    private static byte[] Made(byte[] from, string what) => HKDF.DeriveKey(HashAlgorithmName.SHA256, from, 32, info: Encoding.UTF8.GetBytes($"tyrebiter/{what}"));

    private static string B64(ReadOnlySpan<byte> b) => SignInCodes.Base64Url(b);

    private static byte[]? FromB64(string s)
    {
        var t = s.Replace('-', '+').Replace('_', '/');
        var bytes = new byte[t.Length];
        return Convert.TryFromBase64String(t.PadRight((t.Length + 3) / 4 * 4, '='), bytes, out var n) ? bytes[..n] : null;
    }

    /// <summary>Sealed to what it is ("bank:" and whose): "the key's name.the rest", in letters a column can hold.</summary>
    public string Seal(string what, string plain)
    {
        if (!Ready) throw new InvalidOperationException("No key for what's sealed: set Vault__Key");
        var text = Encoding.UTF8.GetBytes(plain);
        var all = new byte[12 + text.Length + 16];
        RandomNumberGenerator.Fill(all.AsSpan(0, 12));
        using (var gcm = new AesGcm(keys[0].Seals, 16)) gcm.Encrypt(all.AsSpan(0, 12), text, all.AsSpan(12, text.Length), all.AsSpan(12 + text.Length), Encoding.UTF8.GetBytes(what));
        return $"{keys[0].Id}.{B64(all)}";
    }

    /// <summary>What was sealed, or null: nothing there, somebody else's, changed since, or by a key we haven't got.</summary>
    public string? Open(string what, string? text)
    {
        if (string.IsNullOrEmpty(text) || text.IndexOf('.') is not (> 0 and var dot)) return null;
        if (keys.FirstOrDefault((k) => k.Id == text[..dot]) is not { } key || FromB64(text[(dot + 1)..]) is not { Length: >= 28 } all) return null;
        var plain = new byte[all.Length - 28];
        try
        {
            using var gcm = new AesGcm(key.Seals, 16);
            gcm.Decrypt(all.AsSpan(0, 12), all.AsSpan(12, plain.Length), all.AsSpan(12 + plain.Length), plain, Encoding.UTF8.GetBytes(what));
            return Encoding.UTF8.GetString(plain);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>The same thing always gives the same mark, and nobody without the key can say what it's of: 32 letters and numbers.</summary>
    public string Mark(string kind, string value)
    {
        if (!Ready) throw new InvalidOperationException("No key for marks: set Vault__Key");
        return Convert.ToHexStringLower(HMACSHA256.HashData(marks, Encoding.UTF8.GetBytes($"{kind}\n{value}"))[..16]);
    }

    /// <summary>Somebody's date of birth ("1990-01-31"), as a mark that's theirs alone: two people born the same day have different ones.</summary>
    public string Birthday(Guid member, string day) => Mark("birthday", $"{member:D}\n{day}");

    // ===== passwords =====

    private static string Email(string email) => email.Trim().ToLowerInvariant();

    /// <summary>
    /// A password's bcrypt hash as it's kept. Without the key there's nothing to try guesses against, however weak the password was. Somebody
    /// who's only joining has no account yet, so it's sealed to their email until the clock seals it to their account (<see cref="KeptDesk"/>).
    /// </summary>
    public string KeepPassword(Guid whose, string hash) => $"u:{Seal($"password:{whose:D}", hash)}";

    public string KeepJoining(string email, string hash) => $"e:{Seal($"password:{Email(email)}", hash)}";

    /// <summary>The hash, to check a password against: null when there's none, or it isn't this account's.</summary>
    public string? Password(Guid whose, string? email, string? kept) => kept switch
    {
        null or "" => null,
        ['u', ':', ..] => Open($"password:{whose:D}", kept[2..]),
        ['e', ':', ..] => email is null ? null : Open($"password:{Email(email)}", kept[2..]),
        _ => kept,
    };

    // ===== account numbers and PayIDs =====

    /// <summary>Where a seller's buyers pay (seller_bank).</summary>
    public const string Sellers = "bank";

    /// <summary>Where a cash-out goes (balance_withdrawals).</summary>
    public const string CashOuts = "cashout";

    /// <summary>
    /// An account number as its column keeps it: "s:", a mark for the same account whoever gives it (its BSB with it, its noughts at the
    /// front left off, as bank_key() has them), the number sealed, and its last three digits, which are all anybody's shown of it until they
    /// have to pay it.
    /// </summary>
    public string KeepAccount(string where, Guid whose, string bsb, string account) => $"{AccountMark(bsb, account)}{Seal($"{where}:{whose:D}", account)}:{account[^3..]}";

    /// <summary>How an account number starts as it's kept: to see whether it's the same one.</summary>
    public string AccountMark(string bsb, string account) => $"s:{Mark("account", $"{Digits(bsb)}:{account.TrimStart('0')}")}:";

    /// <summary>A PayID the same way (nothing of it's shown until it's to be paid).</summary>
    public string KeepPayId(Guid whose, string payid) => $"{PayIdMark(payid)}{Seal($"payid:{whose:D}", payid)}:";

    public string PayIdMark(string payid) => $"s:{Mark("payid", payid.Trim().ToLowerInvariant())}:";

    /// <summary>What a column has, opened: one that was never sealed is as it is, and one that can't be opened (or was worn down, long after it was paid) is null.</summary>
    public string? Account(string where, Guid whose, string? kept) => Kept($"{where}:{whose:D}", kept);

    public string? PayId(Guid whose, string? kept) => Kept($"payid:{whose:D}", kept);

    private string? Kept(string what, string? kept)
    {
        if (string.IsNullOrEmpty(kept)) return null;
        if (!IsSealed(kept)) return kept;
        return kept.Split(':') is [_, _, var text, _] ? Open(what, text) : null;
    }

    /// <summary>Whether it was the key there is now that sealed it (or it's been worn down, and nothing will again).</summary>
    public bool IsSealedNow(string kept) => kept.StartsWith("x:", StringComparison.Ordinal) || (kept.StartsWith("s:", StringComparison.Ordinal) && kept.Split(':') is [_, _, var text, _] && text.StartsWith($"{Name}.", StringComparison.Ordinal));

    /// <summary>Whether a column's been sealed (or worn down) already.</summary>
    public static bool IsSealed(string kept) => kept.StartsWith("s:", StringComparison.Ordinal) || kept.StartsWith("x:", StringComparison.Ordinal);

    private static string Digits(string s) => new([.. s.Where(char.IsAsciiDigit)]);
}
