using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.IdentityModel.JsonWebTokens;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>What a login's second step can be, in the order a page offers them.</summary>
public static class SecondSteps
{
    public const string Passkey = "passkey", Totp = "totp", Sms = "sms", Email = "email", Recovery = "recovery";

    /// <summary>
    /// A member's own second steps, the one they asked for first (the reference site's default method) and then the strongest
    /// first, then their recovery codes.
    /// </summary>
    public static List<string> Of(IEnumerable<string> factors, bool recovery, string? first = null)
    {
        var has = factors.ToHashSet(StringComparer.Ordinal);
        List<string> o = [.. new[] { Passkey, Totp, Sms }.Where(has.Contains)];
        if (first is not null && o.Remove(first)) o.Insert(0, first);
        if (o.Count > 0 && recovery) o.Add(Recovery);
        return o;
    }

    /// <summary>
    /// How strongly a step proves it's the member: an authenticator app or a passkey makes the session aal2 (enough for
    /// staff tools); a text code, an emailed code or a recovery code finishes logging in, at aal1.
    /// </summary>
    public static string Level(string method) => method is Totp or Passkey ? "aal2" : "aal1";
}

/// <summary>
/// Our own sign-in, the reference site's way (Rory, 20 December 2026; docs/ecosystem-plan.md, stage 1). Passwords are bcrypt, as
/// Supabase's were, so members keep theirs. A member can add a second step (a passkey, an authenticator app, a code to
/// their mobile by WhatsApp or text message (migration 138), with recovery codes for a lost phone), and logging in asks
/// for one: the one they chose to be asked first, else the strongest. Without one, a device the member hasn't
/// used before gets a code by email first. Every rule that must hold under load is the database's (migration 70);
/// this class checks what only code can (bcrypt, the authenticator app's code, Twilio's answer, a passkey's signature)
/// and sends the emails. Sessions are ours: a 1-hour access token (ES256, published at /api/auth/keys) and a refresh
/// token that's traded for a new one each time (one used twice ends the session).
/// </summary>
public sealed class OwnSignIn(Db db, SignInKeys keys, IEmail mailer, IBreachedPasswords breached, IMobileCheck mobile, Limits limits, Outside outside, ILogger<OwnSignIn> log) : ISignIn
{
    public const int JoinMinutes = 60;
    public const int CodeMinutes = 15;
    public const int MaxTries = 5;
    public const int MaxSends = 5;
    public const int LockAfter = 10;
    public const int LockMinutes = 15;
    public const int DeviceDays = 180;
    public const int SessionDays = 365;
    public const int ManageMinutes = 15;
    public const int TextsAnHour = 5;
    public const int RefreshGraceSeconds = 10;
    public static readonly TimeSpan AccessLife = TimeSpan.FromHours(1);

    /// <summary>Site health's setup.signin: our own sign-in, its limits kept per person here.</summary>
    public string Addresses => "own";

    // ===== the database =====

    private async Task<JsonObject?> CallAsync(string sql, object?[] args, CancellationToken ct)
    {
        var said = await db.ScalarAsync(Caller.Service, sql, args, ct);
        return said is null ? null : JsonNode.Parse(said) as JsonObject;
    }

    private static NpgsqlParameter Bytes(byte[]? b) => new() { Value = b is null ? DBNull.Value : b, NpgsqlDbType = NpgsqlDbType.Bytea };

    private static string? Str(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : null;

    private static bool Yes(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.True;

    private static List<string> Strings(JsonNode? n) => [.. (n as JsonArray ?? []).Select(Str).OfType<string>()];

    private static void Refuse(JsonObject? said)
    {
        if (said is null) throw new SignInRefusedException("signInAgain");
        if (Str(said["error"]) is { } e) throw new SignInRefusedException(e);
    }

    private static JsonArray Amr(params string[] methods)
    {
        var at = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return [.. methods.Select((m) => (JsonNode?)new JsonObject { ["method"] = m, ["timestamp"] = at })];
    }

    // ===== the tokens =====

    /// <summary>The member and session behind an access token (already checked by the API's token check).</summary>
    private static (Guid User, Guid Session) Who(string accessToken)
    {
        try
        {
            var t = new JsonWebToken(accessToken);
            if (Guid.TryParse(t.Subject, out var user) && t.TryGetPayloadValue<string>("session_id", out var s) && Guid.TryParse(s, out var session)) return (user, session);
        }
        catch (ArgumentException)
        {
            // not a token
        }
        throw new SignInRefusedException("signInAgain");
    }

    private SignedIn Issue(JsonObject s, string refresh)
    {
        var user = Guid.Parse(Str(s["user"])!);
        var email = Str(s["email"]) ?? "";
        var now = DateTime.UtcNow;
        var access = keys.AccessToken(user, email, Guid.Parse(Str(s["session"])!), Str(s["aal"]) ?? "aal1", s["amr"] as JsonArray ?? [], now, AccessLife);
        return new SignedIn(access, refresh, new DateTimeOffset(now + AccessLife).ToUnixTimeSeconds(), (int)AccessLife.TotalSeconds, user, email, false);
    }

    private async Task<SignedIn> SessionAsync(Guid user, string aal, JsonArray amr, SignInCall call, bool trust, CancellationToken ct)
    {
        var refresh = SignInCodes.Token();
        var s = await CallAsync("select signin.start_session($1, $2, $3, $4, $5, $6, $7, $8)",
            [user, aal, Db.Json(amr.ToJsonString()), Bytes(call.Device), call.DeviceName, trust, Bytes(SignInCodes.Hash(refresh)), SessionDays], ct);
        Refuse(s);
        return Issue(s!, refresh);
    }

    // ===== the emails =====

    private async Task<bool> MailAsync(string to, string kind, IReadOnlyDictionary<string, string> blanks)
    {
        var subject = AuthWords.Fill(AuthWords.Mail(kind + "MailSubject"), blanks);
        var text = AuthWords.Fill(AuthWords.Mail(kind + "MailText"), blanks);
        if (await mailer.SendAsync(to, subject, text)) return true;
        log.LogWarning("A {Kind} email wasn't sent", kind);
        return false;
    }

    /// <summary>
    /// Before anything that only an emailed code can finish: while the company that sends our emails isn't answering, said
    /// straight away, and to everyone alike (so it never tells whether an address has an account).
    /// </summary>
    private void MailReady()
    {
        if (outside.Down("resend")) throw new SignInRefusedException("mailDown");
    }

    /// <summary>A code to somebody who's shown who they are already: they're told if it couldn't be sent.</summary>
    private async Task CodeMailToThemAsync(string to, string kind, string code, string device = "")
    {
        if (!await CodeMailAsync(to, kind, code, CodeMinutes, device)) throw new SignInRefusedException("mailDown");
    }

    private async Task<bool> CodeMailAsync(string to, string kind, string code, int minutes, string device = "")
    {
        var sent = await MailAsync(to, kind, new Dictionary<string, string> { ["code"] = code, ["minutes"] = minutes.ToString(System.Globalization.CultureInfo.InvariantCulture), ["device"] = device.Length > 0 ? device : DeviceNames.Unknown });
        if (sent) Early.Journeys.Began("code", "email");
        return sent;
    }

    /// <summary>A change to how they log in, told to the member's own email (so someone else making it can't hide it).</summary>
    private Task NoticeAsync(string to, string what) => TellAsync(to, "notice", new Dictionary<string, string> { ["what"] = what });

    /// <summary>A notice that matters whenever it comes: one that can't go now waits with the other emails and goes once they can.</summary>
    private async Task TellAsync(string to, string kind, IReadOnlyDictionary<string, string> blanks)
    {
        if (await MailAsync(to, kind, blanks)) return;
        await db.ScalarAsync(Caller.Service, "insert into outbox (channel, to_addr, kind, title, body, priority) values ('email', $1, 'account', $2, $3, 1)",
            [to, AuthWords.Fill(AuthWords.Mail(kind + "MailSubject"), blanks), AuthWords.Fill(AuthWords.Mail(kind + "MailText"), blanks)]);
    }

    private static string MethodWords(string kind, string? channel = null) => AuthWords.Label(kind switch
    {
        SecondSteps.Passkey => "methodPasskey",
        SecondSteps.Totp => "methodTotp",
        _ => channel == CodeChannels.WhatsApp ? "methodWhatsApp" : "methodSms",
    });

    // ===== logging in =====

    public async Task<SignedIn> PasswordAsync(string email, string password, SignInCall call, CancellationToken ct = default)
    {
        var a = await CallAsync("select signin.account_for_login($1)", [email], ct);
        if (a is null)
        {
            await PasswordHashes.VerifyAsync(password, null, ct);
            throw new SignInRefusedException("badLogin");
        }
        var user = Guid.Parse(Str(a["user"])!);
        if (Yes(a["locked"])) throw new SignInRefusedException("locked");
        var ok = await PasswordHashes.VerifyAsync(password, Str(a["hash"]), ct);
        await db.ScalarAsync(Caller.Service, "select signin.password_tried($1, $2, $3, $4)", [user, ok, LockAfter, LockMinutes], ct);
        if (!ok) throw new SignInRefusedException("badLogin");
        if (!Yes(a["confirmed"])) throw new SignInRefusedException("confirmFirst");
        var steps = SecondSteps.Of(Strings(a["factors"]), Yes(a["recovery"]), Str(a["first"]));
        if (steps.Count > 0) throw await CheckNeededAsync(user, Str(a["email"])!, steps, reset: false, call, ct);
        if (call.Device is { } device && await db.ScalarAsync(Caller.Service, "select signin.device_known($1, $2, $3)", [user, Bytes(device), DeviceDays], ct) == "True")
            return await SessionAsync(user, "aal1", Amr("password"), call, trust: true, ct);
        throw await CheckNeededAsync(user, Str(a["email"])!, [SecondSteps.Email], reset: false, call, ct);
    }

    /// <summary>
    /// The second step a login needs: a ticket, and the steps on offer. A code we email (a new device) goes straight
    /// away, and so does a code to their mobile when that's the step asked for first (their only one, or the one they
    /// chose), the way they chose: by WhatsApp or text message.
    /// </summary>
    private async Task<SecondStepNeededException> CheckNeededAsync(Guid user, string email, List<string> steps, bool reset, SignInCall call, CancellationToken ct)
    {
        var ticket = SignInCodes.Token();
        string? code = steps.Contains(SecondSteps.Email) ? SignInCodes.SixDigits() : null;
        await db.ScalarAsync(Caller.Service, "select signin.start_check($1, $2, $3, $4, $5, $6)",
            [user, Bytes(SignInCodes.Hash(ticket)), steps.ToArray(), Bytes(code is null ? null : keys.Hmac("login", code)), reset, CodeMinutes], ct);
        string? to = null, by = null, trouble = null;
        var phone = steps.Contains(SecondSteps.Sms) ? await PhoneCodeAsync(user, ct) : null;
        if (code is not null)
        {
            await CodeMailToThemAsync(email, "check", code, call.DeviceName);
            to = DeviceNames.MaskEmail(email);
        }
        else if (steps[0] == SecondSteps.Sms && phone is { } p)
        {
            by = ChannelFor(null, p.Channel);
            try
            {
                await TextAsync(user, p.Phone, by);
                to = DeviceNames.MaskPhone(p.Phone);
            }
            catch (SignInRefusedException e) when (steps.Count > 1 && e.Reason is "codesDown" or "whatsAppDown" or "down")
            {
                // it couldn't be sent, and they have another way in: that's asked for first, and they're told why
                (trouble, by) = (AuthWords.Word(e.Reason), null);
                steps = [.. steps.Where((s) => s is not SecondSteps.Sms and not SecondSteps.Recovery), SecondSteps.Sms, .. steps.Where((s) => s == SecondSteps.Recovery)];
            }
        }
        return new SecondStepNeededException(ticket, steps, to, by, phone is { } q ? ChannelsFor(q.Channel) : null, trouble);
    }

    /// <summary>Where the member's codes go and which way they chose (null: they haven't added codes to their mobile).</summary>
    private async Task<(string Phone, string Channel)?> PhoneCodeAsync(Guid user, CancellationToken ct)
    {
        var p = await CallAsync("select signin.phone_code($1)", [user], ct);
        return Str(p?["phone"]) is { } phone ? (phone, CodeChannels.Of(Str(p!["channel"])) ?? CodeChannels.Sms) : null;
    }

    /// <summary>The way a code goes: the one asked for, else the member's own; always a text message while WhatsApp is off here.</summary>
    private string ChannelFor(string? asked, string mine) => !mobile.WhatsApp ? CodeChannels.Sms : CodeChannels.Of(asked) ?? mine;

    /// <summary>The ways a member's code can go, theirs first: both while WhatsApp is on here, else a text message.</summary>
    private List<string> ChannelsFor(string mine) => !mobile.WhatsApp ? [CodeChannels.Sms]
        : mine == CodeChannels.WhatsApp ? [CodeChannels.WhatsApp, CodeChannels.Sms] : [CodeChannels.Sms, CodeChannels.WhatsApp];

    /// <summary>A code to the member's mobile, the way asked for (else theirs): where it went and which way.</summary>
    private async Task<(string To, string Channel)> TextCodeAsync(Guid user, string? channel, CancellationToken ct)
    {
        var p = await PhoneCodeAsync(user, ct) ?? throw new SignInRefusedException("checkMethod");
        var by = ChannelFor(channel, p.Channel);
        await TextAsync(user, p.Phone, by);
        return (DeviceNames.MaskPhone(p.Phone), by);
    }

    /// <summary>A code sent through Twilio Verify, by WhatsApp or text message: a few an hour for each member, as each one costs.</summary>
    private async Task TextAsync(Guid user, string phone, string channel)
    {
        if (!await limits.AllowAsync($"auth:sms:{user}", TextsAnHour, 3600)) throw new SignInRefusedException("tooMany");
        try
        {
            await mobile.StartAsync(phone, channel);
        }
        catch (MobileCheckException e)
        {
            log.LogWarning(e, "A code to a mobile wasn't sent ({Channel})", channel);
            // (nobody's answering: by text wouldn't go either)
            throw new SignInRefusedException(e.NoAnswer ? "codesDown" : channel == CodeChannels.WhatsApp ? "whatsAppDown" : "down");
        }
    }

    /// <summary>
    /// The second step's code sent again (a code to their mobile the way asked for, else theirs: { to, channel }), or a
    /// passkey's challenge made ({ options }).
    /// </summary>
    public async Task<JsonObject> CheckSendAsync(string ticket, string method, string? channel, SignInCall call, Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var hash = SignInCodes.Hash(ticket);
        var t = await CallAsync("select signin.check_ticket($1)", [Bytes(hash)], ct) ?? throw new SignInRefusedException("checkExpired");
        if (!Strings(t["methods"]).Contains(method)) throw new SignInRefusedException("checkMethod");
        var user = Guid.Parse(Str(t["user"])!);
        switch (method)
        {
            case SecondSteps.Email:
            {
                var code = SignInCodes.SixDigits();
                if (await db.ScalarAsync(Caller.Service, "select signin.check_send($1, $2, null, $3)", [Bytes(hash), Bytes(keys.Hmac("login", code)), MaxSends], ct) != "True")
                    throw new SignInRefusedException("tooMany");
                await CodeMailToThemAsync(Str(t["email"])!, "check", code, call.DeviceName);
                return new JsonObject { ["ok"] = true, ["to"] = DeviceNames.MaskEmail(Str(t["email"])!) };
            }
            case SecondSteps.Sms:
            {
                var (to, by) = await TextCodeAsync(user, channel, ct);
                return new JsonObject { ["ok"] = true, ["to"] = to, ["channel"] = by };
            }
            case SecondSteps.Passkey:
            {
                var options = await passkeys.RequestOptionsAsync(new PasskeyUser { Id = user.ToString(), Email = Str(t["email"])! }, ctx);
                if (await db.ScalarAsync(Caller.Service, "select signin.check_send($1, null, $2, $3)", [Bytes(hash), options.AssertionState, MaxSends], ct) != "True")
                    throw new SignInRefusedException("checkExpired");
                return new JsonObject { ["ok"] = true, ["options"] = JsonNode.Parse(options.RequestOptionsJson) };
            }
            default:
                throw new SignInRefusedException("checkMethod");
        }
    }

    /// <summary>The second step: right, and they're logged in (the device remembered); a reset carries on to a new password.</summary>
    public async Task<(SignedIn Session, bool Reset)> CheckAsync(string ticket, string method, string code, string? credential, SignInCall call, Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var hash = SignInCodes.Hash(ticket);
        var t = await CallAsync("select signin.check_ticket($1)", [Bytes(hash)], ct) ?? throw new SignInRefusedException("checkExpired");
        if (!Strings(t["methods"]).Contains(method)) throw new SignInRefusedException("checkMethod");
        var user = Guid.Parse(Str(t["user"])!);
        byte[]? typed = null;
        var ok = false;
        switch (method)
        {
            case SecondSteps.Email:
                typed = keys.Hmac("login", code);
                break;
            case SecondSteps.Recovery:
                typed = keys.Hmac("recovery", SignInCodes.CleanRecovery(code));
                break;
            case SecondSteps.Totp:
                ok = await TotpAsync(user, null, code, ct);
                break;
            case SecondSteps.Sms:
                ok = await TextCheckAsync(user, code, ct);
                break;
            case SecondSteps.Passkey:
                ok = Str(t["state"]) is { } state && credential is { Length: > 0 } && await PasskeyAsync(user, credential, state, passkeys, ctx, ct);
                break;
            default:
                throw new SignInRefusedException("checkMethod");
        }
        var r = await CallAsync("select signin.check_try($1, $2, $3, $4, $5)", [Bytes(hash), method, Bytes(typed), ok, MaxTries], ct);
        if (Str(r?["error"]) is { } e) throw new SignInRefusedException(method == SecondSteps.Passkey && e == "checkWrong" ? "passkeyFailed" : e);
        if (method == SecondSteps.Email) Early.Journeys.Done("code", "email");
        if (method is SecondSteps.Sms or SecondSteps.Totp) await db.ScalarAsync(Caller.Service, "select signin.factor_used($1, $2)", [user, method], ct);
        var reset = Yes(r!["reset"]);
        var session = await SessionAsync(user, SecondSteps.Level(method), Amr(reset ? "otp" : "password", method), call, trust: true, ct);
        return (session, reset);
    }

    private async Task<bool> TotpAsync(Guid user, Guid? factor, string code, CancellationToken ct)
    {
        var apps = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select signin.totp_keys($1, $2)", [user, factor.HasValue ? factor.Value : DBNull.Value], ct) ?? "[]") as JsonArray ?? [];
        foreach (var app in apps.OfType<JsonObject>())
        {
            var step = Totp.Match(keys.Open(Convert.FromBase64String(Str(app["secret"])!)), code, DateTimeOffset.UtcNow);
            if (step is { } s && await db.ScalarAsync(Caller.Service, "select signin.totp_used($1, $2, $3)", [user, Guid.Parse(Str(app["id"])!), s], ct) == "True") return true;
        }
        return false;
    }

    private async Task<bool> TextCheckAsync(Guid user, string code, CancellationToken ct)
    {
        var phone = await db.ScalarAsync(Caller.Service, "select signin.sms_phone($1)", [user], ct);
        if (phone is null || code.Length != 6) return false;
        try
        {
            return await mobile.CheckAsync(phone, code);
        }
        catch (MobileCheckException e)
        {
            // (never one of their tries: it wasn't looked at)
            log.LogWarning(e, "A text code couldn't be checked");
            throw new SignInRefusedException("codesDown");
        }
    }

    private async Task<bool> PasskeyAsync(Guid user, string credential, string state, Passkeys passkeys, HttpContext ctx, CancellationToken ct)
    {
        var said = await passkeys.AssertAsync(credential, state, ctx);
        if (!said.Succeeded || said.User?.Id != user.ToString()) return false;
        await db.ScalarAsync(Caller.Service, "select signin.passkey_used($1, $2, $3)", [user, Bytes(said.Passkey!.CredentialId), Db.Json(PasskeyJson.Write(said.Passkey).ToJsonString())], ct);
        return true;
    }

    /// <summary>Logging in with a passkey alone (no password): its challenge, held by a ticket.</summary>
    public async Task<JsonObject> PasskeyOptionsAsync(Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var options = await passkeys.RequestOptionsAsync(null, ctx);
        var ticket = SignInCodes.Token();
        await db.ScalarAsync(Caller.Service, "select signin.ceremony_start(null, 'passkey_login', $1, $2, $3)", [Bytes(SignInCodes.Hash(ticket)), options.AssertionState, CodeMinutes], ct);
        return new JsonObject { ["ok"] = true, ["ticket"] = ticket, ["options"] = JsonNode.Parse(options.RequestOptionsJson) };
    }

    /// <summary>The passkey's answer: the member it belongs to is logged in (both steps at once: aal2).</summary>
    public async Task<SignedIn> PasskeyLoginAsync(string ticket, string credential, SignInCall call, Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var state = await db.ScalarAsync(Caller.Service, "select signin.ceremony_take($1, 'passkey_login', null)", [Bytes(SignInCodes.Hash(ticket))], ct)
            ?? throw new SignInRefusedException("checkExpired");
        var said = await passkeys.AssertAsync(credential, state, ctx);
        if (!said.Succeeded || said.User is null || !Guid.TryParse(said.User.Id, out var user)) throw new SignInRefusedException("passkeyFailed");
        await db.ScalarAsync(Caller.Service, "select signin.passkey_used($1, $2, $3)", [user, Bytes(said.Passkey!.CredentialId), Db.Json(PasskeyJson.Write(said.Passkey).ToJsonString())], ct);
        return await SessionAsync(user, "aal2", Amr(SecondSteps.Passkey), call, trust: true, ct);
    }

    // ===== joining, codes, staying signed in =====

    public async Task<SignedIn?> JoinAsync(string email, string password, JsonObject data, SignInCall call, CancellationToken ct = default)
    {
        MailReady();
        await PasswordOkAsync(password, ct);
        var code = SignInCodes.SixDigits();
        var r = await CallAsync("select signin.join($1, $2, $3, $4, $5)",
            [email, await PasswordHashes.HashAsync(password, ct), Db.Json(data.ToJsonString()), Bytes(keys.Hmac("join", code)), JoinMinutes], ct);
        Refuse(r);
        await CodeMailAsync(Str(r!["email"])!, "join", code, JoinMinutes);
        return null;
    }

    private async Task PasswordOkAsync(string password, CancellationToken ct)
    {
        if (password.Length < AuthWords.PasswordMin) throw new SignInRefusedException("shortPassword");
        if (PasswordHashes.TooLong(password)) throw new SignInRefusedException("longPassword");
        if (await breached.SeenAsync(password, ct)) throw new SignInRefusedException("breached");
    }

    public async Task<SignedIn> VerifyCodeAsync(string email, string code, bool forgotten, SignInCall call, CancellationToken ct = default)
    {
        var purpose = forgotten ? "reset" : "join";
        var r = await CallAsync("select signin.use_code($1, $2, $3, $4)", [email, purpose, Bytes(keys.Hmac(purpose, code)), MaxTries], ct);
        Refuse(r);
        Early.Journeys.Done("code", "email");
        var user = Guid.Parse(Str(r!["user"])!);
        var steps = SecondSteps.Of(Strings(r["factors"]), Yes(r["recovery"]), Str(r["first"]));
        // a reset still asks for the member's second step: an emailed code alone never gets past one
        if (forgotten && steps.Count > 0) throw await CheckNeededAsync(user, Str(r["email"])!, steps, reset: true, call, ct);
        return await SessionAsync(user, "aal1", Amr("otp"), call, trust: true, ct);
    }

    public async Task ResendAsync(string email, SignInCall call, CancellationToken ct = default) => await NewCodeAsync(email, "join", JoinMinutes, ct);

    public async Task ForgotAsync(string email, SignInCall call, CancellationToken ct = default) => await NewCodeAsync(email, "reset", JoinMinutes, ct);

    private async Task NewCodeAsync(string email, string purpose, int minutes, CancellationToken ct)
    {
        MailReady();
        var code = SignInCodes.SixDigits();
        var r = await CallAsync("select signin.new_code($1, $2, $3, $4)", [email, purpose, Bytes(keys.Hmac(purpose, code)), minutes], ct);
        if (Str(r?["email"]) is { } to) await CodeMailAsync(to, purpose == "join" ? "join" : "reset", code, minutes);
    }

    public async Task<SignedIn> RefreshAsync(string refreshToken, SignInCall call, CancellationToken ct = default)
    {
        var next = SignInCodes.Token();
        // (one whose answer never reached them is traded again, for the same device: migration 176)
        var s = await CallAsync("select signin.refresh($1, $2, $3, $4)", [Bytes(SignInCodes.Hash(refreshToken)), Bytes(SignInCodes.Hash(next)), RefreshGraceSeconds, Bytes(call.Device)], ct);
        Refuse(s);
        return Issue(s!, next);
    }

    /// <summary>No links: our emails carry codes, so there's never a link to finish.</summary>
    public Task<SignedIn> ExchangeAsync(string code, string verifier, SignInCall call, CancellationToken ct = default) => throw new SignInRefusedException("linkElsewhere");

    public async Task SignOutAsync(string accessToken, SignInCall call, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        await db.ScalarAsync(Caller.Service, "select signin.end_session($1, $2, 'signout')", [session, user], ct);
    }

    public async Task ChangePasswordAsync(string accessToken, string password, SignInCall call, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        await PasswordOkAsync(password, ct);
        if (await PasswordHashes.VerifyAsync(password, await db.ScalarAsync(Caller.Service, "select signin.password_hash($1)", [user], ct), ct)) throw new SignInRefusedException("samePassword");
        var r = await CallAsync("select signin.set_password($1, $2, $3)", [user, await PasswordHashes.HashAsync(password, ct), session], ct);
        Refuse(r);
        await NoticeAsync(Str(r!["email"])!, AuthWords.Mail("noticePassword"));
    }

    public async Task ChangeEmailAsync(string accessToken, string email, SignInCall call, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        var code = SignInCodes.SixDigits();
        var r = await CallAsync("select signin.email_start($1, $2, $3, $4)", [user, email, Bytes(keys.Hmac("email", code)), CodeMinutes], ct);
        Refuse(r);
        await CodeMailToThemAsync(Str(r!["email"])!, "email", code);
        await TellAsync(Str(r["old"])!, "emailOld", new Dictionary<string, string> { ["email"] = Str(r["email"])! });
    }

    /// <summary>The new email's code: the account moves to it. The answer is the new email.</summary>
    public async Task<string> ConfirmEmailAsync(string accessToken, string code, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        var r = await CallAsync("select signin.email_confirm($1, $2, $3)", [user, Bytes(keys.Hmac("email", code)), MaxTries], ct);
        Refuse(r);
        Early.Journeys.Done("code", "email");
        return Str(r!["email"])!;
    }

    // ===== second steps, as the staff two-step page and the security page change them =====

    public async Task<IReadOnlyList<TwoStepFactor>> FactorsAsync(string accessToken, SignInCall call, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        var f = await CallAsync("select signin.factors_of($1)", [user], ct);
        return [.. (f?["factors"] as JsonArray ?? []).OfType<JsonObject>().Where((x) => Str(x["kind"]) is SecondSteps.Totp or SecondSteps.Passkey)
            .Select((x) => new TwoStepFactor(Str(x["id"])!, Yes(x["verified"])))];
    }

    public async Task<TwoStepSetUp> SetUpTwoStepAsync(string accessToken, string issuer, string name, SignInCall call, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        var key = Totp.NewKey();
        var r = await CallAsync("select signin.totp_add($1, $2, $3)", [user, Bytes(keys.Seal(key)), name], ct);
        Refuse(r);
        var email = await db.ScalarAsync(Caller.Service, "select signin.account_email($1)", [user], ct) ?? "";
        return new TwoStepSetUp(Str(r!["id"])!, AuthWords.TwoStepQr(Totp.QrSvg(Totp.Uri(key, issuer, email))), Totp.ToBase32(key));
    }

    public async Task RemoveFactorAsync(string accessToken, string factorId, SignInCall call, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        if (!Guid.TryParse(factorId, out var id)) throw new SignInRefusedException("factorGone");
        Refuse(await CallAsync("select signin.factor_remove($1, $2)", [user, id], ct));
    }

    /// <summary>The staff two-step page's code: the app checked (its first code sets it up), and this session becomes aal2.</summary>
    public async Task<SignedIn> TwoStepAsync(string accessToken, string factorId, string code, SignInCall call, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        if (!Guid.TryParse(factorId, out var id) || !await TotpAsync(user, id, code, ct)) throw new SignInRefusedException("totpWrong");
        var refresh = SignInCodes.Token();
        var s = await CallAsync("select signin.raise_session($1, $2, 'totp', $3)", [session, user, Bytes(SignInCodes.Hash(refresh))], ct);
        Refuse(s);
        return Issue(s!, refresh);
    }

    // ===== the security page: changing how they log in, after a code we email =====

    /// <summary>
    /// The member's second steps (a code to their mobile with the way it goes, and whether that's still the checked mobile
    /// on their account), the step asked for first, recovery codes left, whether they can change them now, and whether
    /// codes can go by WhatsApp here.
    /// </summary>
    public async Task<JsonObject> SecurityAsync(string accessToken, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        var state = await CallAsync("select signin.session_state($1, $2)", [session, user], ct) ?? throw new SignInRefusedException("signInAgain");
        var f = await CallAsync("select signin.factors_of($1)", [user], ct) ?? [];
        f["manage"] = Yes(state["manage"]);
        f["email"] = Str(state["email"]);
        f["whatsApp"] = mobile.WhatsApp;
        var factors = (f["factors"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        // the step asked for first: their choice while they have it, else the strongest they have
        f["first"] = SecondSteps.Of(factors.Where((x) => Yes(x["verified"])).Select((x) => Str(x["kind"])).OfType<string>(), false, Str(f["first"])).FirstOrDefault();
        var mine = factors.Any((x) => Str(x["phone"]) is not null) ? await CheckedPhoneAsync(user, ct) : null;
        foreach (var x in factors)
        {
            if (Str(x["phone"]) is not { } phone) continue;
            x["current"] = phone == mine;
            x["phone"] = DeviceNames.MaskPhone(phone);
        }
        return f;
    }

    public async Task<string> ManageCodeAsync(string accessToken, CancellationToken ct = default)
    {
        var (user, _) = Who(accessToken);
        var code = SignInCodes.SixDigits();
        var to = await db.ScalarAsync(Caller.Service, "select signin.manage_code($1, $2, $3)", [user, Bytes(keys.Hmac("manage", code)), CodeMinutes], ct) ?? throw new SignInRefusedException("signInAgain");
        await CodeMailToThemAsync(to, "manage", code);
        return to;
    }

    public async Task ManageConfirmAsync(string accessToken, string code, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        Refuse(await CallAsync("select signin.manage_confirm($1, $2, $3, $4, $5)", [session, user, Bytes(keys.Hmac("manage", code)), MaxTries, ManageMinutes], ct));
        Early.Journeys.Done("code", "email");
    }

    /// <summary>Changing how they log in needs the emailed code entered in this session, in the last 15 minutes.</summary>
    private async Task<(Guid User, string Email)> ManagingAsync(string accessToken, CancellationToken ct)
    {
        var (user, session) = Who(accessToken);
        var state = await CallAsync("select signin.session_state($1, $2)", [session, user], ct) ?? throw new SignInRefusedException("signInAgain");
        if (!Yes(state["manage"])) throw new SignInRefusedException("manageFirst");
        return (user, Str(state["email"])!);
    }

    /// <summary>The member's first second step comes with recovery codes, shown once.</summary>
    private async Task<JsonArray?> FirstCodesAsync(Guid user, CancellationToken ct)
    {
        var f = await CallAsync("select signin.factors_of($1)", [user], ct);
        if (f?["recoveryLeft"] is JsonValue v && v.GetValue<long>() > 0) return null;
        return await RecoveryAsync(user, ct);
    }

    private async Task<JsonArray> RecoveryAsync(Guid user, CancellationToken ct)
    {
        var codes = SignInCodes.RecoveryCodes();
        var hashes = codes.Select((c) => keys.Hmac("recovery", SignInCodes.CleanRecovery(c))).ToArray();
        await db.ScalarAsync(Caller.Service, "select signin.recovery_new($1, $2)", [user, new NpgsqlParameter { Value = hashes, NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Bytea }], ct);
        return [.. codes.Select((c) => (JsonNode?)c)];
    }

    public async Task<JsonObject> TotpStartAsync(string accessToken, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        var key = Totp.NewKey();
        var r = await CallAsync("select signin.totp_add($1, $2, $3)", [user, Bytes(keys.Seal(key)), AuthWords.Label("methodTotp")], ct);
        Refuse(r);
        return new JsonObject
        {
            ["ok"] = true, ["factorId"] = Str(r!["id"]), ["qr"] = AuthWords.TwoStepQr(Totp.QrSvg(Totp.Uri(key, "Tyrebiter", email))), ["secret"] = Totp.ToBase32(key),
        };
    }

    public async Task<JsonObject> TotpVerifyAsync(string accessToken, string factorId, string code, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        if (!Guid.TryParse(factorId, out var id) || !await TotpAsync(user, id, code, ct)) throw new SignInRefusedException("totpWrong");
        return await AddedAsync(user, email, SecondSteps.Totp, ct);
    }

    private async Task<JsonObject> AddedAsync(Guid user, string email, string kind, CancellationToken ct, string? channel = null)
    {
        var codes = await FirstCodesAsync(user, ct);
        await NoticeAsync(email, AuthWords.Fill(AuthWords.Mail("noticeAdded"), new Dictionary<string, string> { ["method"] = MethodWords(kind, channel) }));
        var o = new JsonObject { ["ok"] = true };
        if (codes is not null) o["recoveryCodes"] = codes;
        return o;
    }

    /// <summary>The checked mobile on the member's account (+61…), or null.</summary>
    private async Task<string?> CheckedPhoneAsync(Guid user, CancellationToken ct)
    {
        var p = await db.ScalarAsync(Caller.Service, "select case when mobile_verified then mobile end from profiles where id = $1", [user], ct);
        return p is { Length: > 0 } ? TwilioVerify.E164(p) : null;
    }

    /// <summary>Codes go to the member's own checked mobile (the one on their account).</summary>
    private async Task<string> CheckedMobileAsync(Guid user, CancellationToken ct) =>
        await CheckedPhoneAsync(user, ct) ?? throw new SignInRefusedException("smsNoMobile");

    /// <summary>
    /// Codes to their mobile, the way they choose (WhatsApp while it's on here, else a text message): the first code
    /// sent ({ to, channel }). Adding them again (the other way, or their new checked mobile) changes the ones they have.
    /// </summary>
    public async Task<JsonObject> SmsStartAsync(string accessToken, string? channel, CancellationToken ct = default)
    {
        var (user, _) = await ManagingAsync(accessToken, ct);
        var phone = await CheckedMobileAsync(user, ct);
        var by = ChannelFor(channel, CodeChannels.Sms);
        await TextAsync(user, phone, by);
        return new JsonObject { ["ok"] = true, ["to"] = DeviceNames.MaskPhone(phone), ["channel"] = by };
    }

    /// <summary>
    /// The code that came, the way it was asked for: codes added (the first second step comes with recovery codes), or
    /// the ones they had now go this way or to this mobile. The member's own email hears either.
    /// </summary>
    public async Task<JsonObject> SmsVerifyAsync(string accessToken, string code, string? channel, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        var phone = await CheckedMobileAsync(user, ct);
        bool ok;
        try
        {
            ok = code.Length == 6 && await mobile.CheckAsync(phone, code);
        }
        catch (MobileCheckException)
        {
            throw new SignInRefusedException("codesDown");
        }
        if (!ok) throw new SignInRefusedException("checkWrong");
        var by = ChannelFor(channel, CodeChannels.Sms);
        var r = await CallAsync("select signin.sms_add($1, $2, $3)", [user, phone, by], ct);
        Refuse(r);
        if (r!["was"] is JsonObject)
        {
            await NoticeAsync(email, AuthWords.Fill(AuthWords.Mail(by == CodeChannels.WhatsApp ? "noticeCodesWhatsApp" : "noticeCodesSms"),
                new Dictionary<string, string> { ["to"] = DeviceNames.MaskPhone(phone) }));
            return new JsonObject { ["ok"] = true };
        }
        return await AddedAsync(user, email, SecondSteps.Sms, ct, by);
    }

    /// <summary>The step asked for first when they log in: one of theirs (the reference site's "Set as default authentication method").</summary>
    public async Task<JsonObject> FirstStepAsync(string accessToken, string kind, CancellationToken ct = default)
    {
        var (user, _) = await ManagingAsync(accessToken, ct);
        Refuse(await CallAsync("select signin.first_step_set($1, $2)", [user, kind], ct));
        return new JsonObject { ["ok"] = true, ["first"] = kind };
    }

    public async Task<JsonObject> PasskeyAddStartAsync(string accessToken, Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        var options = await passkeys.CreationOptionsAsync(user, email, ctx);
        var ticket = SignInCodes.Token();
        await db.ScalarAsync(Caller.Service, "select signin.ceremony_start($1, 'passkey_add', $2, $3, $4)", [user, Bytes(SignInCodes.Hash(ticket)), options.AttestationState, CodeMinutes], ct);
        return new JsonObject { ["ok"] = true, ["ticket"] = ticket, ["options"] = JsonNode.Parse(options.CreationOptionsJson) };
    }

    public async Task<JsonObject> PasskeyAddFinishAsync(string accessToken, string ticket, string credential, string name, Passkeys passkeys, HttpContext ctx, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        var state = await db.ScalarAsync(Caller.Service, "select signin.ceremony_take($1, 'passkey_add', $2)", [Bytes(SignInCodes.Hash(ticket)), user], ct)
            ?? throw new SignInRefusedException("checkExpired");
        var said = await passkeys.AttestAsync(credential, state, ctx);
        if (!said.Succeeded || said.Passkey is null || said.UserEntity?.Id != user.ToString()) throw new SignInRefusedException("passkeyFailed");
        var label = name.Trim() is { Length: > 0 } n ? n[..Math.Min(n.Length, 60)] : AuthWords.Label("methodPasskey");
        Refuse(await CallAsync("select signin.passkey_save($1, $2, $3, $4)", [user, Bytes(said.Passkey.CredentialId), Db.Json(PasskeyJson.Write(said.Passkey).ToJsonString()), label], ct));
        return await AddedAsync(user, email, SecondSteps.Passkey, ct);
    }

    public async Task<JsonObject> RemoveAsync(string accessToken, string factorId, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        if (!Guid.TryParse(factorId, out var id)) throw new SignInRefusedException("factorGone");
        var r = await CallAsync("select signin.factor_remove($1, $2)", [user, id], ct);
        Refuse(r);
        await NoticeAsync(email, AuthWords.Fill(AuthWords.Mail("noticeRemoved"), new Dictionary<string, string> { ["method"] = MethodWords(Str(r!["kind"]) ?? "", Str(r["channel"])) }));
        return new JsonObject { ["ok"] = true };
    }

    public async Task<JsonObject> RecoveryNewAsync(string accessToken, CancellationToken ct = default)
    {
        var (user, email) = await ManagingAsync(accessToken, ct);
        var f = await CallAsync("select signin.factors_of($1)", [user], ct);
        if (!(f?["factors"] as JsonArray ?? []).OfType<JsonObject>().Any((x) => Yes(x["verified"]))) throw new SignInRefusedException("checkMethod");
        var codes = await RecoveryAsync(user, ct);
        await NoticeAsync(email, AuthWords.Mail("noticeRecovery"));
        return new JsonObject { ["ok"] = true, ["recoveryCodes"] = codes };
    }
}

/// <summary>Deleting an account removes its sign-in here (the email freed, the member's id kept for the records).</summary>
public sealed class OwnAuthAdmin(Db db, ILogger<OwnAuthAdmin> log) : IAuthAdmin
{
    public async Task<string?> DeleteUserAsync(Guid userId)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, "select signin.delete_user($1)", [userId]);
            return null;
        }
        catch (NpgsqlException e)
        {
            log.LogError(e, "A sign-in wasn't removed");
            return "the sign-in couldn't be removed";
        }
    }
}
