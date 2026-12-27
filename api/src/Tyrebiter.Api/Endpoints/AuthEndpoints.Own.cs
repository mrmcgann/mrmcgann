using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// What only our own sign-in has (Services/OwnSignIn.cs; the reference site's way): a login's second step, logging in with a
/// passkey, the code that confirms a new email, the security page where a member adds or removes their second steps,
/// and the keys our tokens are signed with. With Supabase in charge these answer 404.
/// </summary>
public static partial class AuthEndpoints
{
    private static void MapOwnEndpoints(RouteGroupBuilder auth)
    {
        auth.MapPost("/check", CheckAsync);
        auth.MapPost("/check/send", CheckSendAsync);
        auth.MapPost("/passkey/options", PasskeyOptionsAsync);
        auth.MapPost("/passkey", PasskeyAsync);
        auth.MapPost("/email/verify", EmailVerifyAsync);
        auth.MapGet("/security", SecurityAsync);
        auth.MapPost("/security", SecurityChangeAsync);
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
            var (s, reset) = await own.CheckAsync(ticket, method, code, credential, Call(ctx), PasskeysOf(ctx), ctx, ctx.RequestAborted);
            return Session(ctx, env, s, reset ? new JsonObject { ["reset"] = true } : null);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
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
            var email = await own.ConfirmEmailAsync(token, code, ctx.RequestAborted);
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
    /// first (the step asked for first), recoveryLeft, admin, manage (they entered the emailed code in the last 15
    /// minutes, so they can change it now), email, whatsApp (codes can go by WhatsApp here) }.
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
    /// POST { op }: changing how the member logs in, the reference site's way: "code" emails a code and "confirm" { code } takes it
    /// (15 minutes to make changes); then "totp-start" (the QR code and key) and "totp-verify" { factorId, code };
    /// "sms-start" { channel } and "sms-verify" { code, channel } (codes to their checked mobile, by WhatsApp or text
    /// message: again to change the way or the mobile); "passkey-start" ({ ticket, options }) and "passkey-finish"
    /// { ticket, credential, name }; "first" { kind } (the step asked for first); "remove" { factorId }; "recovery-new".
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
        var (max, window) = op is "code" or "sms-start" ? (5, 3600) : (60, 3600);
        if (!await limits.AllowAsync($"auth:security:{op}:{who.UserId}", max, window)) return Words("tooMany", 429);
        try
        {
            JsonObject said;
            switch (op)
            {
                case "code":
                {
                    var to = await own.ManageCodeAsync(token, ctx.RequestAborted);
                    said = new JsonObject { ["ok"] = true, ["message"] = AuthWords.Fill(AuthWords.Word("manageCode"), new Dictionary<string, string> { ["email"] = to }) };
                    break;
                }
                case "confirm":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("sixDigits");
                    await own.ManageConfirmAsync(token, code, ctx.RequestAborted);
                    said = new JsonObject { ["ok"] = true };
                    break;
                }
                case "totp-start":
                    said = await own.TotpStartAsync(token, ctx.RequestAborted);
                    break;
                case "totp-verify":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("totpEnter");
                    said = await own.TotpVerifyAsync(token, b.Text("factorId") ?? "", code, ctx.RequestAborted);
                    break;
                }
                case "sms-start":
                    said = await own.SmsStartAsync(token, CodeChannels.Of(b.Text("channel")), ctx.RequestAborted);
                    break;
                case "sms-verify":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("sixDigits");
                    said = await own.SmsVerifyAsync(token, code, CodeChannels.Of(b.Text("channel")), ctx.RequestAborted);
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
                    said = await own.PasskeyAddFinishAsync(token, ticket, credential, name == DeviceNames.Unknown ? "" : name, PasskeysOf(ctx), ctx, ctx.RequestAborted);
                    break;
                }
                case "remove":
                    said = await own.RemoveAsync(token, b.Text("factorId") ?? "", ctx.RequestAborted);
                    break;
                case "recovery-new":
                    said = await own.RecoveryNewAsync(token, ctx.RequestAborted);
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
