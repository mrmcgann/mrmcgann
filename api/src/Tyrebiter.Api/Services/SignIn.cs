using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.IdentityModel.JsonWebTokens;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A member's session: the website keeps it in cookies its pages can't read, the apps in the Keychain or Keystore.</summary>
public sealed record SignedIn(string AccessToken, string RefreshToken, long ExpiresAt, int ExpiresIn, Guid UserId, string Email, bool TwoStepReady)
{
    /// <summary>How the session was signed in: aal1 (a password or an emailed code), aal2 (with two-step sign-in too).</summary>
    public string Level => SignInTokens.Claim(AccessToken, "aal") ?? "aal1";

    /// <summary>It's tied to the app's own key, so it can't be carried on without its proof (the app never asks without one).</summary>
    public bool Tied { get; init; }
}

/// <summary>
/// Why the sign-in service said no, named by the words that say it (AUTH_WORDS: "badLogin", "badCode", "tooMany",
/// "down"…): the provider's own codes never leave its class, so changing provider changes nothing else.
/// </summary>
public sealed class SignInRefusedException(string reason, string? detail = null) : Exception(detail ?? reason)
{
    public string Reason { get; } = reason;
}

/// <summary>
/// Who's asking (their own address, so the provider counts its limits per person, not per API), where an emailed link
/// leads, and the PKCE challenge that link's code is tied to. For our own sign-in: the device, what it is ("Chrome on Mac") and
/// roughly where (a state, or "overseas"); the key an app made on it that can't leave it, and its proof that it has it; and the
/// answer to a small sum, when one was asked for (Security/Puzzles.cs); and the mark of the word the page that's asking is known by from
/// here on (Security/Whereabouts.cs).
/// </summary>
public sealed record SignInCall(string Ip, string? RedirectTo = null, string? CodeChallenge = null, byte[]? Device = null, string DeviceName = "",
    string? Place = null, byte[]? Key = null, string? Proof = null, JsonNode? Puzzle = null, byte[]? Page = null);

/// <summary>
/// The password (or the code we emailed for a reset) was right, and a second step comes next: a passkey, an
/// authenticator app's code, a code to their mobile (by WhatsApp or text message), a recovery code, or (on a device the
/// member hasn't used) a code we email. The ticket finishes it at /api/auth/check; `To` says where a code went
/// ("r•••@gmail.com"), `Channel` which way a code to their mobile went, and `Channels` the ways it can go (the member's own
/// first), when a code to their mobile is one of the steps.
/// </summary>
public sealed class SecondStepNeededException(string ticket, IReadOnlyList<string> methods, string? to, string? channel = null, IReadOnlyList<string>? channels = null, string? trouble = null)
    : Exception("A second step is needed")
{
    public string Ticket { get; } = ticket;
    public IReadOnlyList<string> Methods { get; } = methods;
    public string? To { get; } = to;
    public string? Channel { get; } = channel;
    public IReadOnlyList<string>? Channels { get; } = channels;

    /// <summary>Why the step they'd be asked for first couldn't be (a code that couldn't be sent), in words, when there's another way.</summary>
    public string? Trouble { get; } = trouble;
}

public sealed record TwoStepFactor(string Id, bool Verified);

public sealed record TwoStepSetUp(string FactorId, string Qr, string Secret);

/// <summary>
/// Signing in, joining, the codes we email, forgotten passwords and the admins' two-step sign-in: Supabase Auth now,
/// our own (OwnSignIn, the reference site's way: docs/ecosystem-plan.md) from the data move. /api/auth is the only door to it, so
/// neither the website nor the apps ever talk to the provider, and changing provider changes this alone.
/// </summary>
public interface ISignIn
{
    /// <summary>
    /// "forwarding" (each member's own address counts against the provider's limits), "shared" (every sign-in counts as
    /// the API's one address, so busy times turn members away), "own" (our own sign-in, which limits per person itself)
    /// or "missing" (none set up): Site health's setup.signin.
    /// </summary>
    string Addresses { get; }

    /// <summary>How many digits a forgotten password's code has: the pages and the apps are told as they ask for one.</summary>
    int ResetDigits => 6;

    Task<SignedIn> PasswordAsync(string email, string password, SignInCall call, CancellationToken ct = default);

    /// <summary>A new account: null when a code has been emailed to confirm it, the session when no confirming is needed.</summary>
    Task<SignedIn?> JoinAsync(string email, string password, JsonObject data, SignInCall call, CancellationToken ct = default);

    /// <summary>The emailed code: a new account's (confirming it signs them in), or a forgotten password's (signed in to choose a new one).</summary>
    Task<SignedIn> VerifyCodeAsync(string email, string code, bool forgotten, SignInCall call, CancellationToken ct = default);

    Task ResendAsync(string email, SignInCall call, CancellationToken ct = default);

    Task ForgotAsync(string email, SignInCall call, CancellationToken ct = default);

    Task<SignedIn> RefreshAsync(string refreshToken, SignInCall call, CancellationToken ct = default);

    /// <summary>An emailed link's code, with the verifier kept by the browser that asked for it (PKCE).</summary>
    Task<SignedIn> ExchangeAsync(string code, string verifier, SignInCall call, CancellationToken ct = default);

    Task SignOutAsync(string accessToken, SignInCall call, CancellationToken ct = default);

    Task ChangePasswordAsync(string accessToken, string password, SignInCall call, CancellationToken ct = default);

    Task ChangeEmailAsync(string accessToken, string email, SignInCall call, CancellationToken ct = default);

    Task<IReadOnlyList<TwoStepFactor>> FactorsAsync(string accessToken, SignInCall call, CancellationToken ct = default);

    Task<TwoStepSetUp> SetUpTwoStepAsync(string accessToken, string issuer, string name, SignInCall call, CancellationToken ct = default);

    Task RemoveFactorAsync(string accessToken, string factorId, SignInCall call, CancellationToken ct = default);

    Task<SignedIn> TwoStepAsync(string accessToken, string factorId, string code, SignInCall call, CancellationToken ct = default);
}

/// <summary>Reading a token we were just given, and the PKCE pair that ties an emailed link to the browser that asked.</summary>
public static class SignInTokens
{
    /// <summary>A claim from a token the provider just gave us (not checked: it came straight from the provider).</summary>
    public static string? Claim(string token, string name)
    {
        try
        {
            return new JsonWebToken(token).TryGetPayloadValue<string>(name, out var v) ? v : null;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    /// <summary>A PKCE verifier: 32 random bytes, base64url (43 characters).</summary>
    public static string Verifier() => Base64Url(RandomNumberGenerator.GetBytes(32));

    /// <summary>Its S256 challenge.</summary>
    public static string Challenge(string verifier) => Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    private static string Base64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>No provider set up (development without Supabase): sign-in isn't working, and says so.</summary>
public sealed class NoSignIn : ISignIn
{
    public string Addresses => "missing";

    private static SignInRefusedException Off() => new("down", "No sign-in service is set up (Supabase:Url and Supabase:ServiceKey).");

    public Task<SignedIn> PasswordAsync(string email, string password, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<SignedIn?> JoinAsync(string email, string password, JsonObject data, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<SignedIn> VerifyCodeAsync(string email, string code, bool forgotten, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task ResendAsync(string email, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task ForgotAsync(string email, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<SignedIn> RefreshAsync(string refreshToken, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<SignedIn> ExchangeAsync(string code, string verifier, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task SignOutAsync(string accessToken, SignInCall call, CancellationToken ct = default) => Task.CompletedTask;
    public Task ChangePasswordAsync(string accessToken, string password, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task ChangeEmailAsync(string accessToken, string email, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<IReadOnlyList<TwoStepFactor>> FactorsAsync(string accessToken, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<TwoStepSetUp> SetUpTwoStepAsync(string accessToken, string issuer, string name, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task RemoveFactorAsync(string accessToken, string factorId, SignInCall call, CancellationToken ct = default) => throw Off();
    public Task<SignedIn> TwoStepAsync(string accessToken, string factorId, string code, SignInCall call, CancellationToken ct = default) => throw Off();
}

/// <summary>
/// Supabase Auth (GoTrue), called the way supabase-js calls it. The key goes in the apikey header only (a member's own
/// token, when there is one, in Authorization), and every call carries the member's own address in Sb-Forwarded-For:
/// with a secret key (sb_secret_…) and "Enable IP address forwarding" on, Supabase counts its per-address limits against
/// the member, not against the API (infra/README.md, step 4).
/// </summary>
public sealed class SupabaseSignIn(HttpClient http, string url, string key, ILogger<SupabaseSignIn> log) : ISignIn
{
    private readonly string auth = url.TrimEnd('/') + "/auth/v1";

    public string Addresses => key.StartsWith("sb_secret_", StringComparison.Ordinal) ? "forwarding" : "shared";

    public async Task<SignedIn> PasswordAsync(string email, string password, SignInCall call, CancellationToken ct = default) =>
        Session(await SendAsync(HttpMethod.Post, "/token?grant_type=password", new JsonObject { ["email"] = email, ["password"] = password }, call, null, ct));

    public async Task<SignedIn?> JoinAsync(string email, string password, JsonObject data, SignInCall call, CancellationToken ct = default)
    {
        var body = WithChallenge(new JsonObject { ["email"] = email, ["password"] = password, ["data"] = data.DeepClone() }, call);
        var said = await SendAsync(HttpMethod.Post, "/signup", body, call, null, ct);
        if (said is JsonObject s && s["access_token"] is not null) return Session(said);
        // with emails confirmed, an address that already has a confirmed account gets a made-up account with no
        // identities (and no email) rather than an error: say so, as the website does
        if (said is JsonObject u && u["identities"] is JsonArray { Count: 0 }) throw new SignInRefusedException("emailTaken");
        return null;
    }

    public async Task<SignedIn> VerifyCodeAsync(string email, string code, bool forgotten, SignInCall call, CancellationToken ct = default) =>
        Session(await SendAsync(HttpMethod.Post, "/verify", new JsonObject { ["type"] = forgotten ? "recovery" : "email", ["email"] = email, ["token"] = code }, call, null, ct));

    public async Task ResendAsync(string email, SignInCall call, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Post, "/resend", new JsonObject { ["type"] = "signup", ["email"] = email }, call, null, ct);

    public async Task ForgotAsync(string email, SignInCall call, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Post, "/recover", WithChallenge(new JsonObject { ["email"] = email }, call), call, null, ct);

    public async Task<SignedIn> RefreshAsync(string refreshToken, SignInCall call, CancellationToken ct = default) =>
        Session(await SendAsync(HttpMethod.Post, "/token?grant_type=refresh_token", new JsonObject { ["refresh_token"] = refreshToken }, call, null, ct));

    public async Task<SignedIn> ExchangeAsync(string code, string verifier, SignInCall call, CancellationToken ct = default) =>
        Session(await SendAsync(HttpMethod.Post, "/token?grant_type=pkce", new JsonObject { ["auth_code"] = code, ["code_verifier"] = verifier }, call, null, ct));

    public async Task SignOutAsync(string accessToken, SignInCall call, CancellationToken ct = default)
    {
        try
        {
            await SendAsync(HttpMethod.Post, "/logout?scope=local", null, call, accessToken, ct);
        }
        catch (SignInRefusedException e) when (e.Reason == "signInAgain")
        {
            // already signed out there
        }
    }

    public async Task ChangePasswordAsync(string accessToken, string password, SignInCall call, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Put, "/user", new JsonObject { ["password"] = password }, call, accessToken, ct);

    public async Task ChangeEmailAsync(string accessToken, string email, SignInCall call, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Put, "/user", WithChallenge(new JsonObject { ["email"] = email }, call), call, accessToken, ct);

    public async Task<IReadOnlyList<TwoStepFactor>> FactorsAsync(string accessToken, SignInCall call, CancellationToken ct = default)
    {
        var user = await SendAsync(HttpMethod.Get, "/user", null, call, accessToken, ct);
        return [.. ((user as JsonObject)?["factors"] as JsonArray ?? []).OfType<JsonObject>().Where((f) => Str(f["factor_type"]) is null or "totp")
            .Select((f) => new TwoStepFactor(Str(f["id"]) ?? "", Str(f["status"]) == "verified")).Where((f) => f.Id.Length > 0)];
    }

    public async Task<TwoStepSetUp> SetUpTwoStepAsync(string accessToken, string issuer, string name, SignInCall call, CancellationToken ct = default)
    {
        var said = await SendAsync(HttpMethod.Post, "/factors", new JsonObject { ["factor_type"] = "totp", ["friendly_name"] = name, ["issuer"] = issuer }, call, accessToken, ct);
        var totp = (said as JsonObject)?["totp"] as JsonObject;
        var id = Str((said as JsonObject)?["id"]);
        var qr = Str(totp?["qr_code"]);
        var secret = Str(totp?["secret"]);
        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(qr) || string.IsNullOrEmpty(secret)) throw new SignInRefusedException("totpSetupFailed", "No factor in the answer");
        return new TwoStepSetUp(id, AuthWords.TwoStepQr(qr), secret);
    }

    public async Task RemoveFactorAsync(string accessToken, string factorId, SignInCall call, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Delete, $"/factors/{Uri.EscapeDataString(factorId)}", null, call, accessToken, ct);

    public async Task<SignedIn> TwoStepAsync(string accessToken, string factorId, string code, SignInCall call, CancellationToken ct = default)
    {
        var factor = Uri.EscapeDataString(factorId);
        var challenge = Str((await SendAsync(HttpMethod.Post, $"/factors/{factor}/challenge", new JsonObject(), call, accessToken, ct) as JsonObject)?["id"])
            ?? throw new SignInRefusedException("totpSetupFailed", "No challenge in the answer");
        return Session(await SendAsync(HttpMethod.Post, $"/factors/{factor}/verify", new JsonObject { ["challenge_id"] = challenge, ["code"] = code }, call, accessToken, ct));
    }

    private static JsonObject WithChallenge(JsonObject body, SignInCall call)
    {
        if (call.CodeChallenge is { Length: > 0 } c)
        {
            body["code_challenge"] = c;
            body["code_challenge_method"] = "s256";
        }
        return body;
    }

    private static readonly string[] Parts = ["/token", "/signup", "/verify", "/resend", "/recover", "/logout", "/user", "/factors"];

    /// <summary>Which part of it was asked, for our logs: never anything that was sent.</summary>
    private static string Asked(string path) => Array.Find(Parts, (p) => path.StartsWith(p, StringComparison.Ordinal)) ?? "something else";

    private async Task<JsonNode?> SendAsync(HttpMethod method, string path, JsonObject? body, SignInCall call, string? memberToken, CancellationToken ct)
    {
        var target = auth + path;
        if (call.RedirectTo is { Length: > 0 } to) target += (path.Contains('?', StringComparison.Ordinal) ? "&" : "?") + "redirect_to=" + Uri.EscapeDataString(to);
        using var req = new HttpRequestMessage(method, new Uri(target));
        req.Headers.Add("apikey", key);
        // a member's own token when there is one; a legacy key is a token itself, sent as supabase-js sends it (the new
        // sb_ keys aren't, and go in apikey alone)
        if (memberToken is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", memberToken);
        else if (!key.StartsWith("sb_", StringComparison.Ordinal)) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        req.Headers.Add("X-Supabase-Api-Version", "2024-01-01");
        if (call.Ip.Length > 0) req.Headers.TryAddWithoutValidation("Sb-Forwarded-For", call.Ip);
        if (body is not null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        HttpResponseMessage res;
        try
        {
            res = await http.SendAsync(req, ct);
        }
        catch (Exception e) when (e is HttpRequestException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            log.LogWarning(e, "Supabase Auth didn't answer {What}", Asked(path));
            throw new SignInRefusedException("down", e.Message);
        }
        using (res)
        {
            var text = await res.Content.ReadAsStringAsync(ct);
            JsonNode? said = null;
            try
            {
                said = text.Length > 0 ? JsonNode.Parse(text) : null;
            }
            catch (JsonException)
            {
                said = null;
            }
            if (res.IsSuccessStatusCode) return said;
            var code = res.Headers.TryGetValues("X-Sb-Error-Code", out var h) ? h.FirstOrDefault() : null;
            var refused = Refusal((int)res.StatusCode, code, said as JsonObject);
            if (refused.Reason is "down") log.LogWarning("Supabase Auth refused {What}: {Status} {Detail}", Asked(path), (int)res.StatusCode, refused.Message);
            throw refused;
        }
    }

    /// <summary>The session in an answer (the user's id and email from the token if the answer leaves them out).</summary>
    internal static SignedIn Session(JsonNode? said)
    {
        if (said is not JsonObject o || o["access_token"] is not JsonValue a || a.GetValueKind() != JsonValueKind.String) throw new SignInRefusedException("down", "No session in the answer");
        var access = (string)a!;
        var expiresIn = o["expires_in"] is JsonValue ei && ei.GetValueKind() == JsonValueKind.Number ? (int)Js.Double(ei) : 3600;
        var expiresAt = o["expires_at"] is JsonValue ea && ea.GetValueKind() == JsonValueKind.Number ? (long)Js.Double(ea) : DateTimeOffset.UtcNow.ToUnixTimeSeconds() + expiresIn;
        var user = o["user"] as JsonObject;
        var id = Str(user?["id"]) ?? SignInTokens.Claim(access, "sub");
        if (!Guid.TryParse(id, out var userId)) throw new SignInRefusedException("down", "No member in the session");
        var ready = (user?["factors"] as JsonArray ?? []).OfType<JsonObject>().Any((f) => Str(f["status"]) == "verified");
        return new SignedIn(access, Str(o["refresh_token"]) ?? "", expiresAt, expiresIn, userId, Str(user?["email"]) ?? SignInTokens.Claim(access, "email") ?? "", ready);
    }

    private static bool Says(string words, string what) => words.Contains(what, StringComparison.OrdinalIgnoreCase);

    private static string? Str(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : null;

    /// <summary>
    /// What Supabase's refusal means, in our words' names. Its code comes in the X-Sb-Error-Code header, or as "code"
    /// (API version 2024-01-01), "error_code" or "error" (older answers), with its words in msg, message or
    /// error_description; older answers carry only the words.
    /// </summary>
    internal static SignInRefusedException Refusal(int status, string? headerCode, JsonObject? said)
    {
        var code = headerCode is { Length: > 0 } ? headerCode : Str(said?["code"]) ?? Str(said?["error_code"]) ?? Str(said?["error"]) ?? "";
        var words = Str(said?["msg"]) ?? Str(said?["message"]) ?? Str(said?["error_description"]) ?? "";
        var reasons = ((said?["weak_password"] as JsonObject)?["reasons"] as JsonArray ?? []).Select(Str).ToList();
        var reason = code switch
        {
            "invalid_credentials" => "badLogin",
            "email_not_confirmed" => "confirmFirst",
            "user_already_exists" or "email_exists" or "identity_already_exists" => "emailTaken",
            "weak_password" => reasons.Contains("length") && !reasons.Contains("pwned") ? "shortPassword" : "breached",
            "otp_expired" => "badCode",
            "same_password" => "samePassword",
            "email_address_invalid" => "badEmail",
            "over_request_rate_limit" or "over_email_send_rate_limit" or "over_sms_send_rate_limit" => "tooMany",
            "refresh_token_not_found" or "refresh_token_already_used" or "session_not_found" or "session_expired" or "bad_jwt" or "no_authorization" or "user_not_found" => "signInAgain",
            "reauthentication_needed" or "reauthentication_not_valid" => "signInFresh",
            "mfa_verification_failed" or "mfa_challenge_expired" or "mfa_verification_rejected" => "totpWrong",
            "mfa_factor_not_found" or "insufficient_aal" => "totpSignInAgain",
            "flow_state_not_found" or "flow_state_expired" or "bad_code_verifier" => "linkElsewhere",
            _ => null,
        };
        reason ??= status == 429 ? "tooMany"
            : Says(words, "invalid login credentials") ? "badLogin"
            : Says(words, "not confirmed") ? "confirmFirst"
            : Says(words, "already registered") || Says(words, "already been registered") || Says(words, "already exists") ? "emailTaken"
            : Says(words, "pwned") || Says(words, "breach") || Says(words, "weak") ? "breached"
            : Says(words, "token has expired or is invalid") ? "badCode"
            : Says(words, "invalid totp") ? "totpWrong"
            : Says(words, "refresh token") ? "signInAgain"
            : code == "validation_failed" && Says(words, "email") ? "badEmail"
            : "down";
        return new SignInRefusedException(reason, $"{status} {code}: {words}");
    }
}
