using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A log-in tied to the computer it was made on ("device bound session credentials", https://www.w3.org/TR/dbsc/: Chrome and Edge now, and
/// any browser that takes it up). Cookies copied off somebody's computer are how most accounts are stolen now: no password's needed, nor
/// any second step. Here they're no use anywhere else. As somebody logs in, their browser's asked to make a key in the computer's own chip,
/// which can never leave it (<see cref="AskForKey"/>); from then on the access token's cookie, a quarter of an hour at a time, is only
/// renewed for whoever can sign with it (<see cref="DeviceAsync"/>), and the refresh token by itself carries nothing on. The browser
/// does all of it by itself, and holds a request back for a moment while it renews. One that can't takes no notice.
/// </summary>
public static partial class AuthEndpoints
{
    private const string DevicePath = AuthPath + "/device";
    private static readonly TimeSpan ToBind = TimeSpan.FromMinutes(10);

    /// <summary>The browsers that can, by what they say they are: nobody else is asked (they'd take no notice).</summary>
    private static bool CanBind(HttpRequest r)
    {
        var ua = r.Headers.UserAgent.ToString();
        var at = ua.IndexOf("Chrome/", StringComparison.Ordinal);
        return at >= 0 && !ua.Contains("Mobile", StringComparison.Ordinal) && int.TryParse(ua.AsSpan(at + 7, Math.Max(0, ua.AsSpan(at + 7).IndexOf('.'))), out var version) && version >= 146;
    }

    /// <summary>What the browser signs to show it has the key: this session, just now. Nothing's kept for it.</summary>
    private static string BindChallenge(SignInKeys keys, string session, long at) =>
        $"{at}.{SignInCodes.Base64Url(keys.Hmac("bind", $"{session}.{at}"))}";

    private static bool BindChallengeOk(SignInKeys keys, string session, string said)
    {
        var dot = said.IndexOf('.', StringComparison.Ordinal);
        if (dot < 1 || !long.TryParse(said.AsSpan(0, dot), out var at)) return false;
        var age = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at;
        return age >= -30 && age <= ToBind.TotalSeconds && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
            System.Text.Encoding.UTF8.GetBytes(BindChallenge(keys, session, at)), System.Text.Encoding.UTF8.GetBytes(said));
    }

    /// <summary>With a new session's cookies: the browser's asked to tie it to a key of its own.</summary>
    private static void AskForKey(HttpContext ctx, SignedIn s)
    {
        if (ctx.RequestServices.GetService<ISignIn>() is not OwnSignIn || ctx.RequestServices.GetService<SignInKeys>() is not { } keys || !CanBind(ctx.Request)) return;
        if (ctx.RequestServices.GetRequiredService<Switches>().Off("device")) return;
        if (SignInTokens.Claim(s.AccessToken, "session_id") is not { } session) return;
        ctx.Response.Headers["Secure-Session-Registration"] = $"(ES256);path=\"{DevicePath}\";challenge=\"{BindChallenge(keys, session, DateTimeOffset.UtcNow.ToUnixTimeSeconds())}\"";
    }

    /// <summary>
    /// POST, by the browser itself. First with a key it's just made and what it was asked to sign ("Secure-Session-Response"): the session's
    /// tied to it. Then each time the cookie's run out ("Sec-Secure-Session-Id"): what to sign (403 with "Secure-Session-Challenge"), and the
    /// cookie renewed once it has. A session that's over is said so, and the browser forgets it.
    /// </summary>
    internal static async Task<IResult> DeviceAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (signIn is not OwnSignIn own || ctx.RequestServices.GetService<SignInKeys>() is not { } keys) return Results.NotFound();
        if (!await limits.AllowAsync($"auth:refresh:ip:{Ip(ctx)}", 300, 300)) return Words("tooMany", 429);
        var h = ctx.Request.Headers;
        var proof = h["Secure-Session-Response"].ToString();
        var named = h["Sec-Secure-Session-Id"].ToString().Trim('"');
        try
        {
            if (named.Length > 0)
            {
                if (!Guid.TryParse(named, out var id) || await own.BoundAsync(id, ctx.RequestAborted) is not { } bound) return Over();
                // (each thing to sign counts once: a second answer to the same one, or an old one, is given the one that's wanted now)
                if (DeviceProof.Browser(proof, bound.Key) is not { } said || said.Challenge != bound.Challenge)
                {
                    ctx.Response.Headers["Secure-Session-Challenge"] = $"\"{bound.Challenge}\";id=\"{id}\"";
                    return Words("signInAgain", 403, "challenge");
                }
                var (s, next) = await own.CarryOnAsync(id, bound.Challenge, PlaceOf(ctx), ctx.RequestAborted);
                ctx.Response.Headers["Secure-Session-Challenge"] = $"\"{next}\";id=\"{id}\"";
                return Tied(ctx, env, s, id);
            }
            // the first time: whoever's logged in here, and the key their browser has just made
            if (ctx.Member() is null || TokenOf(ctx) is not { } token || SignInTokens.Claim(token, "session_id") is not { } session) return Words("signInAgain", 401, "signed_out");
            if (DeviceProof.Browser(proof, null) is not { } made || !BindChallengeOk(keys, session, made.Challenge)) return Words("signInAgain", 400, "proof");
            var (tied, keyId, wanted) = await own.BindAsync(token, made.Key, PlaceOf(ctx), ctx.RequestAborted);
            ctx.Response.Headers["Secure-Session-Challenge"] = $"\"{wanted}\";id=\"{keyId}\"";
            return Tied(ctx, env, tied, keyId);
        }
        catch (SignInRefusedException)
        {
            return Over();
        }
    }

    /// <summary>The access token's cookie, and what the browser needs to know to renew it by itself: which cookie, and for which addresses.</summary>
    private static IResult Tied(HttpContext ctx, IHostEnvironment env, SignedIn s, Guid id)
    {
        KeepAccess(ctx, env, s);
        var site = ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.SiteUrl;
        var origin = new Uri(site).GetLeftPart(UriPartial.Authority);
        return Edge.Json(new JsonObject
        {
            ["session_identifier"] = id.ToString(),
            ["refresh_url"] = DevicePath,
            // only what needs to know who they are: a page never waits for it
            ["scope"] = new JsonObject
            {
                ["origin"] = origin, ["include_site"] = false,
                ["scope_specification"] = new JsonArray
                {
                    new JsonObject { ["type"] = "exclude", ["domain"] = new Uri(origin).Host, ["path"] = "/" },
                    new JsonObject { ["type"] = "include", ["domain"] = new Uri(origin).Host, ["path"] = "/api" },
                },
            },
            ["credentials"] = new JsonArray { new JsonObject { ["type"] = "cookie", ["name"] = Cookies.Access(env), ["attributes"] = env.IsProduction() ? "Path=/; Secure; HttpOnly; SameSite=Lax" : "Path=/; HttpOnly; SameSite=Lax" } },
        }.ToJsonString());
    }

    /// <summary>
    /// That session's over: the browser's told to forget its key, and the page finds out from its next answer. (Its cookies are left: they
    /// could be a newer log-in's.)
    /// </summary>
    private static IResult Over() => Edge.Json("""{"continue":false}""");
}
