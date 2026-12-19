using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Identity;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>A member as .NET's passkey kit sees them: their id and email.</summary>
public sealed class PasskeyUser
{
    public required string Id { get; init; }
    public required string Email { get; init; }
}

/// <summary>
/// .NET's own sign-in kit (ASP.NET Core Identity) checks passkeys: it makes the challenge, reads what the phone or
/// browser signed and checks it against the key we kept. This is where it finds members and their passkeys: our sign-in
/// tables (signin.factors), through the database's own functions. It never adds or changes a member.
/// </summary>
public sealed class PasskeyStore(Db db) : IUserStore<PasskeyUser>, IUserPasskeyStore<PasskeyUser>
{
    private static NpgsqlParameter Bytes(byte[] b) => new() { Value = b, NpgsqlDbType = NpgsqlDbType.Bytea };

    public void Dispose() { }

    public Task<string> GetUserIdAsync(PasskeyUser user, CancellationToken cancellationToken) => Task.FromResult(user.Id);

    public Task<string?> GetUserNameAsync(PasskeyUser user, CancellationToken cancellationToken) => Task.FromResult<string?>(user.Email);

    public Task SetUserNameAsync(PasskeyUser user, string? userName, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task<string?> GetNormalizedUserNameAsync(PasskeyUser user, CancellationToken cancellationToken) => Task.FromResult<string?>(user.Email.ToUpperInvariant());

    public Task SetNormalizedUserNameAsync(PasskeyUser user, string? normalizedName, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task<IdentityResult> CreateAsync(PasskeyUser user, CancellationToken cancellationToken) => throw new NotSupportedException("Members join through /api/auth/join.");

    public Task<IdentityResult> UpdateAsync(PasskeyUser user, CancellationToken cancellationToken) => Task.FromResult(IdentityResult.Success);

    public Task<IdentityResult> DeleteAsync(PasskeyUser user, CancellationToken cancellationToken) => throw new NotSupportedException("Accounts are deleted from the account page.");

    public async Task<PasskeyUser?> FindByIdAsync(string userId, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(userId, out var id)) return null;
        var email = await db.ScalarAsync(Caller.Service, "select signin.account_email($1)", [id], cancellationToken);
        return email is null ? null : new PasskeyUser { Id = id.ToString(), Email = email };
    }

    public async Task<PasskeyUser?> FindByNameAsync(string normalizedUserName, CancellationToken cancellationToken)
    {
        var a = await db.ScalarAsync(Caller.Service, "select signin.account_for_login($1)", [normalizedUserName.ToLowerInvariant()], cancellationToken);
        return a is null ? null : new PasskeyUser { Id = JsonNode.Parse(a)!["user"]!.ToString(), Email = JsonNode.Parse(a)!["email"]!.ToString() };
    }

    public async Task AddOrUpdatePasskeyAsync(PasskeyUser user, UserPasskeyInfo passkey, CancellationToken cancellationToken) =>
        await db.ScalarAsync(Caller.Service, "select signin.passkey_save($1, $2, $3, $4)",
            [Guid.Parse(user.Id), Bytes(passkey.CredentialId), Db.Json(PasskeyJson.Write(passkey).ToJsonString()), passkey.Name ?? ""], cancellationToken);

    public async Task<IList<UserPasskeyInfo>> GetPasskeysAsync(PasskeyUser user, CancellationToken cancellationToken)
    {
        var list = await db.ScalarAsync(Caller.Service, "select signin.passkeys_of($1)", [Guid.Parse(user.Id)], cancellationToken);
        return [.. (JsonNode.Parse(list ?? "[]") as JsonArray ?? []).OfType<JsonObject>().Select((p) => PasskeyJson.Read(p["info"] as JsonObject, p["name"]?.ToString()))];
    }

    public async Task<PasskeyUser?> FindByPasskeyIdAsync(byte[] credentialId, CancellationToken cancellationToken)
    {
        var p = await FindAsync(credentialId, cancellationToken);
        return p is null ? null : new PasskeyUser { Id = p["user"]!.ToString(), Email = p["email"]!.ToString() };
    }

    public async Task<UserPasskeyInfo?> FindPasskeyAsync(PasskeyUser user, byte[] credentialId, CancellationToken cancellationToken)
    {
        var p = await FindAsync(credentialId, cancellationToken);
        return p is null || p["user"]!.ToString() != user.Id ? null : PasskeyJson.Read(p["info"] as JsonObject, p["name"]?.ToString());
    }

    public Task RemovePasskeyAsync(PasskeyUser user, byte[] credentialId, CancellationToken cancellationToken) => throw new NotSupportedException("Passkeys are removed from the security page.");

    private async Task<JsonObject?> FindAsync(byte[] credentialId, CancellationToken cancellationToken)
    {
        var p = await db.ScalarAsync(Caller.Service, "select signin.passkey_find($1)", [Bytes(credentialId)], cancellationToken);
        return p is null ? null : JsonNode.Parse(p) as JsonObject;
    }
}

/// <summary>
/// Where a passkey may be used besides the site itself: the Android app, which names itself "android:apk-key-hash:" and
/// its signing certificate's SHA-256 in base64url (from the same fingerprints the website serves in assetlinks.json:
/// colon-separated hex, comma separated). The iPhone app's passkeys carry the site's own origin.
/// </summary>
public static class PasskeyOrigins
{
    public static IEnumerable<string> Android(string? fingerprints) =>
        (fingerprints ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select((f) => f.Replace(":", "", StringComparison.Ordinal))
            .Where((h) => h.Length == 64 && h.All(Uri.IsHexDigit))
            .Select((h) => "android:apk-key-hash:" + SignInCodes.Base64Url(Convert.FromHexString(h)));
}

/// <summary>A passkey as we keep it (signin.factors.passkey): .NET's UserPasskeyInfo, its bytes in base64.</summary>
public static class PasskeyJson
{
    public static JsonObject Write(UserPasskeyInfo p) => new()
    {
        ["credentialId"] = Convert.ToBase64String(p.CredentialId),
        ["publicKey"] = Convert.ToBase64String(p.PublicKey),
        ["createdAt"] = p.CreatedAt.ToString("O"),
        ["signCount"] = p.SignCount,
        ["transports"] = new JsonArray([.. (p.Transports ?? []).Select((t) => (JsonNode?)JsonValue.Create(t))]),
        ["userVerified"] = p.IsUserVerified,
        ["backupEligible"] = p.IsBackupEligible,
        ["backedUp"] = p.IsBackedUp,
        ["attestationObject"] = Convert.ToBase64String(p.AttestationObject),
        ["clientDataJson"] = Convert.ToBase64String(p.ClientDataJson),
    };

    public static UserPasskeyInfo Read(JsonObject? o, string? name)
    {
        if (o is null) throw new JsonException("A passkey with nothing kept");
        byte[] B(string k) => Convert.FromBase64String(o[k]?.ToString() ?? "");
        var p = new UserPasskeyInfo(B("credentialId"), B("publicKey"), DateTimeOffset.Parse(o["createdAt"]!.ToString(), System.Globalization.CultureInfo.InvariantCulture),
            (uint)o["signCount"]!.GetValue<long>(), [.. (o["transports"] as JsonArray ?? []).Select((t) => t!.ToString())],
            o["userVerified"]!.GetValue<bool>(), o["backupEligible"]!.GetValue<bool>(), o["backedUp"]!.GetValue<bool>(), B("attestationObject"), B("clientDataJson"))
        {
            Name = string.IsNullOrEmpty(name) ? null : name,
        };
        return p;
    }
}

/// <summary>
/// Adding a passkey and logging in with one, through .NET's passkey kit. The kit's working state (the challenge it
/// set) comes back as text; we keep it with a ticket in the database, so a browser or an app can finish it from any of
/// our servers, and no cookie is needed.
/// </summary>
public sealed class Passkeys(IPasskeyHandler<PasskeyUser> handler)
{
    public Task<PasskeyCreationOptionsResult> CreationOptionsAsync(Guid user, string email, HttpContext ctx) =>
        handler.MakeCreationOptionsAsync(new PasskeyUserEntity { Id = user.ToString(), Name = email, DisplayName = email }, ctx);

    public Task<PasskeyRequestOptionsResult> RequestOptionsAsync(PasskeyUser? user, HttpContext ctx) => handler.MakeRequestOptionsAsync(user, ctx);

    public Task<PasskeyAttestationResult> AttestAsync(string credentialJson, string state, HttpContext ctx) =>
        handler.PerformAttestationAsync(new PasskeyAttestationContext { HttpContext = ctx, CredentialJson = credentialJson, AttestationState = state });

    public Task<PasskeyAssertionResult<PasskeyUser>> AssertAsync(string credentialJson, string state, HttpContext ctx) =>
        handler.PerformAssertionAsync(new PasskeyAssertionContext { HttpContext = ctx, CredentialJson = credentialJson, AssertionState = state });
}
