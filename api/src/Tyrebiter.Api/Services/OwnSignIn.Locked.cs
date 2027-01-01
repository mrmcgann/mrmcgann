using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// What keeps an account its owner's (migration 181; docs/legal-basis.md, section 134; CLAUDE.md, "Security"): wrong passwords
/// counted without letting anybody lock a member out, another check before what somebody who'd got in would change first, everywhere
/// they're logged in, each change told to them with a way to say it wasn't them, and a session no use away from the device it began on.
/// </summary>
public sealed partial class OwnSignIn
{
    private string SiteUrl => site.Value.SiteUrl.TrimEnd('/');

    /// <summary>An email as wrong passwords for it are counted: never the email itself, and the same whether or not it has an account.</summary>
    private byte[] Address(string email) => keys.Hmac("guess", email.Trim().ToLowerInvariant());

    /// <summary>A small sum first, while somebody's trying passwords here (or joining) by the thousand: nothing, nearly always.</summary>
    /// <param name="address">Whose password it's for, so the ones that never do it are counted; null for joining.</param>
    private async Task PuzzleAsync(int bits, SignInCall call, byte[]? address, CancellationToken ct)
    {
        if (bits <= 0) return;
        var now = DateTimeOffset.UtcNow;
        if (await Puzzles.SolvedAsync(db, keys, call.Puzzle, bits, now, ct))
        {
            if (address is not null) guesses.Did();
            return;
        }
        if (address is not null) guesses.Turned(address);
        throw new PuzzleNeededException(Puzzles.Make(keys, bits, now));
    }

    /// <summary>Whether this device's been used on that account (and hasn't had its ten wrong passwords).</summary>
    public async Task<bool> KnownAsync(string email, SignInCall call, CancellationToken ct) =>
        Yes((await CallAsync("select signin.login_look($1, $2, $3, $4)", [email, Bytes(Address(email)), Bytes(call.Device), DeviceDays], ct))?["known"]);

    /// <summary>The member's own second steps, the one asked for first at the front; none, and a code goes to their email.</summary>
    private async Task<List<string>> StepsAsync(Guid user, CancellationToken ct)
    {
        var f = await CallAsync("select signin.factors_of($1)", [user], ct);
        return SecondSteps.Of((f?["factors"] as JsonArray ?? []).OfType<JsonObject>().Where((x) => Yes(x["verified"])).Select((x) => Str(x["kind"])).OfType<string>(),
            f?["recoveryLeft"] is JsonValue v && v.GetValue<long>() > 0, Str(f?["first"]));
    }

    // ===== another check, before what matters =====

    private async Task FreshOrRefuseAsync(Guid user, Guid session, CancellationToken ct)
    {
        if (!await IsFreshAsync(user, session, ct)) throw new SignInRefusedException("freshFirst");
    }

    /// <summary>Whether they've shown it's them in this session in the last quarter of an hour, with more than a password, on the page that's asking (Security/Whereabouts.cs).</summary>
    public async Task<bool> IsFreshAsync(Guid user, Guid session, CancellationToken ct = default) =>
        await db.ScalarAsync(Caller.Service, "select signin.is_fresh($1, $2, $3)", [session, user, Bytes(Whereabouts.Shown(asked.HttpContext))], ct) == "True";

    /// <summary>
    /// Shows it's them again: nothing when they just have; else the check itself (SecondStepNeededException, as logging in gives): a
    /// second step they have, or a code to their email when they haven't one. Finished at /api/auth/check.
    /// </summary>
    public async Task FreshAsync(string accessToken, SignInCall call, bool staff = false, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        if (!staff && await IsFreshAsync(user, session, ct)) return;
        var state = await CallAsync("select signin.session_state($1, $2)", [session, user], ct) ?? throw new SignInRefusedException("signInAgain");
        var steps = await StepsAsync(user, ct);
        // (the staff pages take nothing but a passkey: it's the one thing nobody can be talked out of)
        if (staff)
        {
            if (!steps.Contains(SecondSteps.Passkey)) throw new SignInRefusedException("staffPasskey");
            throw await CheckNeededAsync(user, Str(state["email"])!, [SecondSteps.Passkey], reset: false, session, call, ct);
        }
        throw await CheckNeededAsync(user, Str(state["email"])!, steps.Count > 0 ? steps : [SecondSteps.Email], reset: false, session, call, ct);
    }

    /// <summary>
    /// A passkey's just been used in this session. When it's one of our own team's, and an owner has said yes to it, the staff pages open
    /// for the day; one that hasn't opened them before is asked about now (staff_touch(), migration 182). Never in a log-in's way.
    /// </summary>
    private async Task StaffTouchAsync(Guid user, Guid session, byte[] passkey, SignInCall call, CancellationToken ct)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, "select staff_touch($1, $2, $3, $4, $5, $6)::text", [user, session, Bytes(passkey), call.DeviceName, call.Place, Bytes(Whereabouts.Network(keys, call.Ip))], ct);
        }
        catch (NpgsqlException e)
        {
            log.LogError(e, "A passkey couldn't be looked up for the staff pages: they'll be asked for it again there");
        }
    }

    // ===== what's been changed, and where they're logged in =====

    /// <summary>
    /// A change to how they log in, or to where their money goes: kept, and told to them by email with a link that says it wasn't
    /// them. `word`: the notice's words; `what`: what the security page says it was ("A passkey"); `to` is the email it's told to
    /// (the one from before, when that's what changed).
    /// </summary>
    public async Task ChangedAsync(Guid user, string to, string kind, string word, SignInCall call, CancellationToken ct, string what = "", Dictionary<string, string>? blanks = null, JsonObject? facts = null, bool money = false)
    {
        var token = SignInCodes.Token();
        await db.ScalarAsync(Caller.Service, "select signin.change_note($1, $2, $3, $4, $5, $6, $7)::text",
            [user, kind, what, Db.Json((facts ?? []).ToJsonString()), Bytes(SignInCodes.Hash(token)), call.DeviceName, call.Place], ct);
        // (after the #, so it's never in an address anything on the way writes down)
        var said = new Dictionary<string, string>
        {
            ["what"] = AuthWords.Fill(AuthWords.Mail(word), blanks ?? []), ["where"] = AuthWords.DoneWhere(call.DeviceName, call.Place), ["link"] = $"{SiteUrl}/not-me#{token}",
        };
        await TellAsync(to, "notice", said, money ? "noticeMoney" : null);
        // and on their phones, where somebody who can read their email can't hide it
        await db.ScalarAsync(Caller.Service, "insert into notifications (user_id, kind, title, body, link, channels) values ($1, 'account', $2, $3, '/account/security', '{}')",
            [user, AuthWords.Mail((money ? "noticeMoney" : "notice") + "MailSubject"), AuthWords.Fill(AuthWords.Mail("noticeBell"), said)], ct);
    }

    /// <summary>A member's own email, to tell them something.</summary>
    public Task<string?> EmailOfAsync(Guid user, CancellationToken ct = default) => db.ScalarAsync(Caller.Service, "select signin.account_email($1)", [user], ct);

    /// <summary>Logged out on one of their devices (the session's id), or (null) on every one but this. How many.</summary>
    public async Task<int> EndAsync(string accessToken, Guid? one, CancellationToken ct = default)
    {
        var (user, session) = Who(accessToken);
        var n = await db.ScalarAsync(Caller.Service, "select signin.sessions_end($1, $2, $3, $4)", [user, one.HasValue ? one.Value : DBNull.Value, one.HasValue ? DBNull.Value : session, "elsewhere"], ct);
        await ended.LookAsync();
        return int.TryParse(n, out var x) ? x : 0;
    }

    /// <summary>Somebody logged out everywhere, by an owner (one of our team) or as the whole place is.</summary>
    public async Task EndAllAsync(Guid user, string why, CancellationToken ct = default)
    {
        await db.ScalarAsync(Caller.Service, "select signin.sessions_end($1, null, null, $2)", [user, why], ct);
        await ended.LookAsync();
    }

    /// <summary>What an email's "This wasn't me" link is about: { kind, what, device, place, at, used, locked }, or null.</summary>
    public Task<JsonObject?> NotMeLookAsync(string token, CancellationToken ct = default) => CallAsync("select signin.not_me_look($1)", [Bytes(SignInCodes.Hash(token))], ct);

    /// <summary>
    /// It wasn't them: everyone's logged out, the account's shut, and what was changed since is undone (signin.not_me). The answer is a
    /// hint of the email a new password's code goes to, whether they'd said so before, how many buyers are still to pay them, and
    /// whether the account buyers pay them into was put back.
    /// </summary>
    public async Task<(string Email, bool Again, int Sales, bool Bank)> NotMeAsync(string token, CancellationToken ct = default)
    {
        var r = await CallAsync("select signin.not_me($1)", [Bytes(SignInCodes.Hash(token))], ct);
        Refuse(r);
        await ended.LookAsync();
        if (Yes(r!["again"])) return (DeviceNames.MaskEmail(Str(r["email"])!), true, 0, false);
        log.LogWarning("A member said a change to their account wasn't them: it's locked");
        // (whoever has the address it was changed to is told it's been put back, in case it was the member all along)
        if (Str(r["changedFrom"]) is { } was) await TellAsync(was, "putBack", new Dictionary<string, string> { ["link"] = $"{SiteUrl}/contact" });
        return (DeviceNames.MaskEmail(Str(r["email"])!), false, (int?)r["sales"] ?? 0, Yes(r["bank"]));
    }

    // ===== locked out: every second step lost, or the email address =====

    /// <summary>"I can't use any of these", at a log-in's second step: a code to their email first, finished at <see cref="LostStartAsync"/>.</summary>
    public async Task<SecondStepNeededException> LostAsync(string ticket, SignInCall call, CancellationToken ct = default)
    {
        var (next, code) = (SignInCodes.Token(), SignInCodes.SixDigits());
        var r = await CallAsync("select signin.lost_ask($1, $2, $3, $4)", [Bytes(SignInCodes.Hash(ticket)), Bytes(SignInCodes.Hash(next)), Bytes(keys.Hmac("lost", code)), CodeMinutes], ct);
        Refuse(r);
        var email = Str(r!["email"])!;
        await CodeMailToThemAsync(email, "lost", code, call.DeviceName);
        return new SecondStepNeededException(next, [SecondSteps.Email], DeviceNames.MaskEmail(email));
    }

    /// <summary>The code's right: their second steps come off in a few days, and they're told now, with a way to stop it. When.</summary>
    public async Task<string> LostStartAsync(string ticket, string code, SignInCall call, CancellationToken ct = default)
    {
        var r = await CallAsync("select signin.lost_start($1, $2, $3, $4, $5)", [Bytes(SignInCodes.Hash(ticket)), Bytes(keys.Hmac("lost", code)), MaxTries, call.DeviceName, call.Place], ct);
        Refuse(r);
        var at = AuthWords.When(r!["at"]!.GetValue<DateTimeOffset>());
        if (Yes(r["new"])) await ChangedAsync(Guid.Parse(Str(r["user"])!), Str(r["email"])!, "lost_steps_asked", "noticeLostAsked", call, ct, blanks: new Dictionary<string, string> { ["at"] = at });
        return at;
    }

    /// <summary>
    /// Our team's half, for somebody who's lost their email address (two of the team have said yes: migration 182): the account moves to
    /// the new one in a few days, unless somebody's used it meanwhile. Both addresses are told now. When.
    /// </summary>
    public async Task<string> EmailLostAsync(Guid user, string email, Guid staff, string how, CancellationToken ct = default)
    {
        var r = await CallAsync("select signin.email_lost($1, $2, $3, $4)", [user, email, staff, how], ct);
        Refuse(r);
        var blanks = new Dictionary<string, string> { ["at"] = AuthWords.When(r!["at"]!.GetValue<DateTimeOffset>()), ["email"] = DeviceNames.MaskEmail(Str(r["to"])!) };
        await ChangedAsync(user, Str(r["email"])!, "email_asked", "noticeEmailLost", new SignInCall(""), ct, Str(r["to"])!, blanks);
        await TellAsync(Str(r["to"])!, "noticePlain", new Dictionary<string, string> { ["what"] = AuthWords.Fill(AuthWords.Mail("noticeEmailComing"), blanks) });
        return blanks["at"];
    }

    /// <summary>Stopped, by our team: whoever asked us wasn't the member.</summary>
    public async Task<bool> LiftStopAsync(Guid user, string why, CancellationToken ct = default) =>
        await db.ScalarAsync(Caller.Service, "select signin.lift_stop($1, $2)", [user, why], ct) == "True";

    /// <summary>What's due, each minute: second steps off, or an account moved to its new address, and each told. How many.</summary>
    public async Task<int> LiftsAsync(CancellationToken ct = default)
    {
        var done = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select signin.lifts_due(50)::text", ct: ct) ?? "[]") as JsonArray ?? [];
        foreach (var x in done.OfType<JsonObject>())
        {
            var (steps, stopped, to) = (Str(x["kind"]) == "steps", Str(x["stopped"]), Str(x["email"])!);
            if (stopped == "taken") log.LogWarning("An account wasn't moved to its new email address: another account has it now");
            await TellAsync(to, "noticePlain", new Dictionary<string, string> { ["what"] = AuthWords.Mail(steps ? "noticeLost" : stopped is not null ? "noticeEmailStayed" : "noticeEmailMoved") });
        }
        if (done.Count > 0) await ended.LookAsync();
        return done.Count;
    }

    // ===== a browser that looks after a key of its own =====

    /// <summary>
    /// The session in an access token, tied to the key a browser has just made and shown it has: the access token's cookie is only
    /// renewed from now on by that browser's proof. The answer carries the next thing to sign.
    /// </summary>
    public async Task<(SignedIn Session, Guid KeyId, string Next)> BindAsync(string accessToken, byte[] key, string? place, CancellationToken ct = default)
    {
        var (_, session) = Who(accessToken);
        var (id, next) = (Guid.NewGuid(), SignInCodes.Token());
        var s = await CallAsync("select signin.bind($1, $2, $3, $4)", [session, Bytes(key), id, next], ct);
        Refuse(s);
        return (Issue(s!, "", place), id, next);
    }

    /// <summary>What a tied session has to sign next, and its key: null when there's no such session any more.</summary>
    public async Task<(string Challenge, byte[] Key)?> BoundAsync(Guid keyId, CancellationToken ct = default)
    {
        var s = await CallAsync("select signin.bind_look($1)", [keyId], ct);
        return Str(s?["challenge"]) is { } challenge && Str(s!["key"]) is { } key ? (challenge, Convert.FromBase64String(key)) : null;
    }

    /// <summary>Carried on by the browser's proof (already checked against `was`, which counts once).</summary>
    public async Task<(SignedIn Session, string Next)> CarryOnAsync(Guid keyId, string was, string? place, CancellationToken ct = default)
    {
        var next = SignInCodes.Token();
        var s = await CallAsync("select signin.bind_carry_on($1, $2, $3, $4)", [keyId, was, next, place], ct);
        Refuse(s);
        return (Issue(s!, "", place), next);
    }
}
