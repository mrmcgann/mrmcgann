using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// What only our own sign-in has (Services/OwnSignIn.cs; the reference site's way): a login's second step, logging in with a
/// passkey, the code that confirms a new email, the security page where a member adds or removes their second steps and sees where
/// they're logged in, another check before what matters, "This wasn't me", the sessions browsers look after themselves, and the keys our
/// tokens are signed with. With Supabase in charge these answer 404.
/// </summary>
public static partial class AuthEndpoints
{
    private static void MapOwnEndpoints(RouteGroupBuilder auth)
    {
        auth.MapPost("/check", CheckAsync);
        auth.MapPost("/check/send", CheckSendAsync);
        auth.MapPost("/check/lost", LostAsync);
        auth.MapPost("/passkey/options", PasskeyOptionsAsync);
        auth.MapPost("/passkey", PasskeyAsync);
        auth.MapPost("/email/verify", EmailVerifyAsync);
        auth.MapGet("/security", SecurityAsync);
        auth.MapPost("/security", SecurityChangeAsync);
        auth.MapPost("/fresh", FreshAsync);
        auth.MapPost("/not-me", NotMeAsync);
        auth.MapPost("/device", DeviceAsync);
        auth.MapGet("/keys", Keys);
    }

    private static Passkeys PasskeysOf(HttpContext ctx) => ctx.RequestServices.GetRequiredService<Passkeys>();

    /// <summary>A passkey's answer, as the browser or phone gave it (an object, or that object as text).</summary>
    private static string? CredentialOf(Body b) => b["credential"] switch
    {
        JsonObject o => o.ToJsonString(),
        JsonValue => b.Text("credential") is { Length: > 0 and <= 16_000 } t ? t : null,
        _ => null,
    };

    private static string? TicketOf(Body b) => b.Text("ticket") is { Length: > 0 and <= 100 } t ? t : null;

    /// <summary>
    /// POST { ticket, method, code } (or method "passkey" with { credential }): a login's second step. Signed in; a
    /// forgotten password's carries on to choosing a new one ({ reset: true }).
    /// </summary>
    internal static async Task<IResult> CheckAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        var method = b.Text("method") ?? "";
        if (TicketOf(b) is not { } ticket) return Words("checkExpired", 400, "check_expired");
        var code = method == SecondSteps.Recovery ? b.Text("code") ?? "" : AuthWords.CodeDigits(b["code"]);
        var credential = CredentialOf(b);
        switch (method)
        {
            case SecondSteps.Email or SecondSteps.Sms when code.Length != 6:
                return Words("sixDigits");
            case SecondSteps.Totp when code.Length != 6:
                return Words("totpEnter");
            case SecondSteps.Recovery when SignInCodes.CleanRecovery(code).Length != 10:
                return Words("recoveryEnter");
            case SecondSteps.Passkey when credential is null:
                return Words("passkeyFailed");
        }
        if (!await limits.AllowAsync($"auth:check:ip:{Ip(ctx)}", 60, 900)) return Words("tooMany", 429);
        try
        {
            var (s, reset) = await own.CheckAsync(ticket, method, code, credential, ctx.Member() is null ? null : TokenOf(ctx), Call(ctx), PasskeysOf(ctx), ctx, ctx.RequestAborted);
            // another check in a session they're in already: nothing new to keep, and what matters can be changed for a while
            if (s is not null) return Session(ctx, env, s, reset ? new JsonObject { ["reset"] = true } : null);
            var done = new JsonObject { ["ok"] = true, ["fresh"] = true };
            if (FromBrowser(ctx.Request)) done["here"] = Whereabouts.Given(ctx);
            return Edge.Json(done.ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, Here(ctx, e));
        }
    }

    /// <summary>
    /// POST { ticket, method, channel }: the emailed code sent again ({ to }), a code sent to their mobile by WhatsApp or
    /// text message (`channel`, else the way they chose: { to, channel }), or a passkey's challenge ({ options }).
    /// </summary>
    internal static async Task<IResult> CheckSendAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (TicketOf(b) is not { } ticket) return Words("checkExpired", 400, "check_expired");
        var method = b.Text("method") ?? "";
        var sends = method is SecondSteps.Email or SecondSteps.Sms;
        if (!await limits.AllowAsync($"auth:check-send:ip:{Ip(ctx)}", sends ? 20 : 60, sends ? 3600 : 900)) return Words("tooMany", 429);
        try
        {
            return Edge.Json((await own.CheckSendAsync(ticket, method, CodeChannels.Of(b.Text("channel")), Call(ctx), PasskeysOf(ctx), ctx, ctx.RequestAborted)).ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, Here(ctx, e));
        }
    }

    /// <summary>
    /// POST { ticket }: a log-in's second step none of theirs can do. A code goes to their email ({ check }); then { ticket, code } with
    /// that check's own ticket, and their second steps come off in a few days ({ message }), unless one of them's used meanwhile.
    /// </summary>
    internal static async Task<IResult> LostAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (TicketOf(b) is not { } ticket) return Words("checkExpired", 400, "check_expired");
        if (!await limits.AllowAsync($"auth:lost:ip:{Ip(ctx)}", 20, 3600)) return Words("tooMany", 429);
        try
        {
            if (b["code"] is null) return Check(await own.LostAsync(ticket, Call(ctx), ctx.RequestAborted));
            if (AuthWords.CodeDigits(b["code"]) is not { Length: 6 } code) return Words("sixDigits");
            var at = await own.LostStartAsync(ticket, code, Call(ctx), ctx.RequestAborted);
            return Edge.Json(new JsonObject { ["ok"] = true, ["message"] = AuthWords.Fill(AuthWords.Word("lostDone"), new Dictionary<string, string> { ["at"] = at }) }.ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>A check that ran out, to somebody who's logged in: they start it again, not their log-in.</summary>
    private static SignInRefusedException Here(HttpContext ctx, SignInRefusedException e) => e.Reason == "checkExpired" && ctx.Member() is not null ? new("freshExpired") : e;

    /// <summary>
    /// POST: another check, before changing something that matters (anything that answered 403 "fresh": Security/Fresh.cs). Either
    /// { fresh: true }, they've just shown it's them, or a log-in's own second step ({ check }), finished at /api/auth/check; then the same again.
    /// { staff: true }: for the staff pages, which take nothing but a passkey (Security/OurTeam.cs).
    /// </summary>
    internal static async Task<IResult> FreshAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        var b = await Body.ReadAsync(ctx);
        if (!await limits.AllowAsync($"auth:fresh:{who.UserId}", 60, 3600)) return Words("tooMany", 429);
        try
        {
            await own.FreshAsync(token, Call(ctx), b["staff"] is not null && Js.Truthy(b["staff"]), ctx.RequestAborted);
            return Edge.Json("""{"ok":true,"fresh":true}""");
        }
        catch (SecondStepNeededException e)
        {
            return Check(e);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>
    /// POST { token }: what an email's "This wasn't me" link is about ({ kind, what, device, place, at, used }). { token, lock: true }: it
    /// wasn't them, and their account's locked ({ message }). The link's part after the # is the token, so it's only ever sent from here.
    /// </summary>
    internal static async Task<IResult> NotMeAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (!await limits.AllowAsync($"auth:not-me:ip:{Ip(ctx)}", 30, 3600)) return Words("tooMany", 429);
        if (b.Text("token") is not { Length: > 0 and <= 100 } token) return Words("notMeGone", 400, "not_me_gone");
        try
        {
            if (b["lock"] is not null && Js.Truthy(b["lock"]))
            {
                var (email, again, sales, bank) = await own.NotMeAsync(token, ctx.RequestAborted);
                if (FromBrowser(ctx.Request)) Forget(ctx, env);
                return Edge.Json(new JsonObject
                {
                    ["ok"] = true, ["message"] = AuthWords.Fill(AuthWords.Word(again ? "notMeAgain" : "notMeDone"), new Dictionary<string, string> { ["email"] = email }), ["sales"] = sales > 0, ["bank"] = bank,
                }.ToJsonString());
            }
            if (await own.NotMeLookAsync(token, ctx.RequestAborted) is not { } about) return Words("notMeGone", 400, "not_me_gone");
            about["ok"] = true;
            return Edge.Json(about.ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>POST: logging in with a passkey alone, { ticket, options } for the browser's or phone's passkey prompt.</summary>
    internal static async Task<IResult> PasskeyOptionsAsync(HttpContext ctx, ISignIn signIn, Limits limits)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        if (!await limits.AllowAsync($"auth:passkey:ip:{Ip(ctx)}", 60, 900)) return Words("tooMany", 429);
        return Edge.Json((await own.PasskeyOptionsAsync(PasskeysOf(ctx), ctx, ctx.RequestAborted)).ToJsonString());
    }

    /// <summary>POST { ticket, credential }: the passkey's answer, and the member it belongs to is logged in.</summary>
    internal static async Task<IResult> PasskeyAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (TicketOf(b) is not { } ticket) return Words("checkExpired", 400, "check_expired");
        if (CredentialOf(b) is not { } credential) return Words("passkeyFailed");
        if (!await limits.AllowAsync($"auth:passkey:ip:{Ip(ctx)}", 60, 900)) return Words("tooMany", 429);
        try
        {
            return Session(ctx, env, await own.PasskeyLoginAsync(ticket, credential, Call(ctx), PasskeysOf(ctx), ctx, ctx.RequestAborted));
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>POST { code }: the code we emailed to the new address, and the account moves to it ({ email }).</summary>
    internal static async Task<IResult> EmailVerifyAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        var code = AuthWords.CodeDigits(b["code"]);
        if (code.Length != 6) return Words("sixDigits");
        if (!await limits.AllowAsync($"auth:email-verify:{who.UserId}", 10, 3600)) return Words("tooMany", 429);
        try
        {
            var email = await own.ConfirmEmailAsync(token, code, Call(ctx), ctx.RequestAborted);
            return Edge.Json(new JsonObject { ["ok"] = true, ["email"] = email, ["message"] = AuthWords.Word("emailChanged") }.ToJsonString());
        }
        catch (SignInRefusedException e) when (e.Reason == "emailTaken")
        {
            return Words("emailInUse");
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>
    /// GET: how the member logs in: { factors: [{ id, kind, name, verified, created, used, phone, channel, current }],
    /// first (the step asked for first), recoveryLeft, admin, manage (they've shown it's them in the last 15 minutes, so they can
    /// change it now), email, whatsApp (codes can go by WhatsApp here), sessions (where they're logged in: [{ id, device, began, seen,
    /// place, here, tied }]), changes (what's been changed lately: [{ kind, what, device, place, at }]) }.
    /// </summary>
    internal static async Task<IResult> SecurityAsync(HttpContext ctx, ISignIn signIn, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        if (ctx.Member() is null || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        try
        {
            return Edge.Json((await own.SecurityAsync(token, ctx.RequestAborted)).ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>
    /// POST { op }: changing how the member logs in, the reference site's way, once they've shown it's them (403 "fresh" until then:
    /// FreshAsync): "totp-start" (the QR code and key) and "totp-verify" { factorId, code };
    /// "sms-start" { channel } and "sms-verify" { code, channel } (codes to their checked mobile, by WhatsApp or text
    /// message: again to change the way or the mobile); "passkey-start" ({ ticket, options }) and "passkey-finish"
    /// { ticket, credential, name }; "first" { kind } (the step asked for first); "remove" { factorId }; "recovery-new". And, without
    /// that, "end" { id } (logged out on one of their devices) and "end-rest" (on every other one).
    /// The first second step added comes with recovery codes ({ recoveryCodes }, shown once); every change to how they
    /// log in is emailed to the member.
    /// </summary>
    internal static async Task<IResult> SecurityChangeAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own) return Results.NotFound();
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        var op = b.Text("op") ?? "";
        var (max, window) = op == "sms-start" ? (5, 3600) : (60, 3600);
        if (!await limits.AllowAsync($"auth:security:{op}:{who.UserId}", max, window)) return Words("tooMany", 429);
        try
        {
            JsonObject said;
            switch (op)
            {
                case "totp-start":
                    said = await own.TotpStartAsync(token, ctx.RequestAborted);
                    break;
                case "totp-verify":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("totpEnter");
                    said = await own.TotpVerifyAsync(token, b.Text("factorId") ?? "", code, Call(ctx), ctx.RequestAborted);
                    break;
                }
                case "sms-start":
                    said = await own.SmsStartAsync(token, CodeChannels.Of(b.Text("channel")), ctx.RequestAborted);
                    break;
                case "sms-verify":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("sixDigits");
                    said = await own.SmsVerifyAsync(token, code, CodeChannels.Of(b.Text("channel")), Call(ctx), ctx.RequestAborted);
                    break;
                }
                case "first":
                    said = await own.FirstStepAsync(token, b.Text("kind") ?? "", ctx.RequestAborted);
                    break;
                case "passkey-start":
                    said = await own.PasskeyAddStartAsync(token, PasskeysOf(ctx), ctx, ctx.RequestAborted);
                    break;
                case "passkey-finish":
                {
                    if (TicketOf(b) is not { } ticket) return Words("checkExpired", 400, "check_expired");
                    if (CredentialOf(b) is not { } credential) return Words("passkeyFailed");
                    // named as the member names it, else by the device it was made on ("Safari on Mac")
                    var name = b.Text("name") is { Length: > 0 } n ? n : DeviceNames.From(ctx.Request.Headers.UserAgent.ToString());
                    said = await own.PasskeyAddFinishAsync(token, ticket, credential, name == DeviceNames.Unknown ? "" : name, PasskeysOf(ctx), Call(ctx), ctx, ctx.RequestAborted);
                    break;
                }
                case "remove":
                    said = await own.RemoveAsync(token, b.Text("factorId") ?? "", Call(ctx), ctx.RequestAborted);
                    break;
                case "recovery-new":
                    said = await own.RecoveryNewAsync(token, Call(ctx), ctx.RequestAborted);
                    break;
                // logged out on one of their devices ({ id }), or on every one but this
                case "end":
                {
                    if (!Guid.TryParse(b.Text("id"), out var id)) return Members.Fail("Unknown request.");
                    await own.EndAsync(token, id, ctx.RequestAborted);
                    said = new JsonObject { ["ok"] = true, ["message"] = AuthWords.Word("sessionEnded") };
                    break;
                }
                case "end-rest":
                    await own.EndAsync(token, null, ctx.RequestAborted);
                    said = new JsonObject { ["ok"] = true, ["message"] = AuthWords.Word("sessionsEnded") };
                    break;
                default:
                    return Members.Fail("Unknown request.");
            }
            return Edge.Json(said.ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>GET: the public keys our tokens are signed with (a JSON Web Key Set), for anyone checking one.</summary>
    internal static IResult Keys(HttpContext ctx)
    {
        if (ctx.RequestServices.GetService<SignInKeys>() is not { } keys) return Results.NotFound();
        Edge.Public(ctx, 300, 3600);
        return Edge.Json(keys.Jwks());
    }
}
