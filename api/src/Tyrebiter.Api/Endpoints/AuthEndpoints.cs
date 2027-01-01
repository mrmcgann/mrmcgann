using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Signing in, through one door (docs/rebuild-plan.md, phase 1): joining with a code by email, signing in, a forgotten
/// password, staying signed in, signing out, a new password or email, and the admins' two-step sign-in, in the website's
/// words (src/lib/authWords.ts). The provider sits behind ISignIn (Supabase Auth now; our own, the reference site's way, from the
/// data move: AuthEndpoints.Own.cs). A browser's session goes in cookies its pages can't read (Cookies: tb_access with every
/// request, tb_refresh only to /api/auth, and tb_in, holding nothing, to say someone's signed in); an app gets the
/// tokens in the answer, and a browser never does.
/// </summary>
public static partial class AuthEndpoints
{
    /// <summary>
    /// What each cookie's called. On the live site their names say what a browser has to hold them to: "__Host-" only ever from this very site,
    /// over HTTPS, for all of it; "__Secure-" over HTTPS. So nothing else on our domain, or on the way, can plant one in their place.
    /// </summary>
    public static class Cookies
    {
        public static string Access(IHostEnvironment env) => env.IsProduction() ? "__Host-tb_access" : "tb_access";
        public static string Refresh(IHostEnvironment env) => env.IsProduction() ? "__Secure-tb_refresh" : "tb_refresh";
        public static string Verifier(IHostEnvironment env) => env.IsProduction() ? "__Secure-tb_pkce" : "tb_pkce";
        public static string Device(IHostEnvironment env) => env.IsProduction() ? "__Secure-tb_dev" : "tb_dev";

        /// <summary>It holds nothing: the page reads it to know somebody's logged in.</summary>
        public const string SignedIn = "tb_in";
    }

    private static IHostEnvironment EnvOf(HttpContext ctx) => ctx.RequestServices.GetRequiredService<IHostEnvironment>();
    public const string DeviceHeader = "X-Device";

    /// <summary>An app's own key, made on the device and never able to leave it (its public half), and what it signs to carry a session on.</summary>
    public const string DeviceKeyHeader = "X-Device-Key", DeviceProofHeader = "X-Device-Proof";
    private const string AuthPath = "/api/auth";
    private static readonly TimeSpan Kept = TimeSpan.FromDays(400);

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup(AuthPath).RequireRateLimiting("member");
        // (the ones that are asked about an address take as long whether or not there's an account: Security/Evenly.cs)
        auth.MapPost("/signin", SignInAsync).AddEndpointFilter(Security.Evenly.Hold(refused: true));
        auth.MapPost("/join", JoinAsync).AddEndpointFilter(Security.Evenly.Hold(refused: false));
        auth.MapPost("/join/verify", JoinVerifyAsync).AddEndpointFilter(Security.Evenly.Hold(refused: true));
        auth.MapPost("/join/resend", ResendAsync).AddEndpointFilter(Security.Evenly.Hold(refused: false));
        auth.MapPost("/forgot", ForgotAsync).AddEndpointFilter(Security.Evenly.Hold(refused: false));
        auth.MapPost("/forgot/verify", ForgotVerifyAsync).AddEndpointFilter(Security.Evenly.Hold(refused: true));
        auth.MapPost("/callback", CallbackAsync);
        auth.MapPost("/refresh", RefreshAsync);
        auth.MapPost("/signout", SignOutAsync);
        auth.MapPost("/password", PasswordAsync);
        auth.MapPost("/email", EmailAsync).AddEndpointFilter(Security.Evenly.Hold(refused: false));
        auth.MapGet("/two-step", TwoStepStateAsync);
        auth.MapPost("/two-step", TwoStepAsync);
        MapOwnEndpoints(auth);
    }

    /// <summary>
    /// The website's cross-site check (its middleware, crossSite()), here: a request that changes something with a session
    /// cookie, or any request to /api/auth from a browser, must come from our own site, so no other website can sign
    /// someone in or out or act for them. SameSite keeps the cookies off another site's posts already; this is the
    /// second lock, as on the website. And nothing here is ever another site's to use, even to look at: a page of theirs can't read
    /// an answer, but could learn something from how long one takes or whether it came. Nor is anything here a script. (Somebody
    /// following a link to us is always fine: that's a page being opened.)
    /// </summary>
    public static IApplicationBuilder UseSameSiteGuard(this IApplicationBuilder app, string siteUrl) => app.Use(async (ctx, next) =>
    {
        var r = ctx.Request;
        if (NotForThem(r))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            ctx.Response.Headers.CacheControl = "private, no-store";
            return;
        }
        var writes = !HttpMethods.IsGet(r.Method) && !HttpMethods.IsHead(r.Method) && !HttpMethods.IsOptions(r.Method);
        var env = EnvOf(ctx);
        var cookieSigned = !r.Headers.ContainsKey("Authorization") && (r.Cookies.ContainsKey(Cookies.Access(env)) || r.Cookies.ContainsKey(Cookies.Refresh(env)));
        if (writes && (cookieSigned || r.Path.StartsWithSegments(AuthPath)) && CrossSite(r, siteUrl))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            ctx.Response.Headers.CacheControl = "private, no-store";
            await ctx.Response.WriteAsJsonAsync(new { error = AuthWords.Word("crossSite") });
            return;
        }
        await next();
    });

    /// <summary>Another site's page using something of ours as if it were theirs, or anybody's asking for an answer of ours as a script, a worker or something to put inside a page.</summary>
    private static bool NotForThem(HttpRequest r) =>
        r.Headers["Sec-Fetch-Dest"].ToString() is "script" or "worker" or "sharedworker" or "serviceworker" or "audioworklet" or "paintworklet" or "xslt" or "embed" or "object"
        || (r.Headers["Sec-Fetch-Site"].ToString() == "cross-site" && r.Headers["Sec-Fetch-Mode"].ToString() is not ("navigate" or ""));

    /// <summary>
    /// crossSite(): a browser's request from another website, by its Origin (or Sec-Fetch-Site when there's no Origin).
    /// Ours is the site's own address (Site:SiteUrl) or the host the request came to, and https where the site is: a page with our name
    /// that came without it was written by whoever's on the wire.
    /// </summary>
    public static bool CrossSite(HttpRequest r, string siteUrl)
    {
        var origin = r.Headers.Origin.ToString();
        if (origin.Length > 0)
        {
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var o) || o.Scheme is not ("http" or "https")) return true;
            var from = HostOf(o);
            var known = Uri.TryCreate(siteUrl, UriKind.Absolute, out var s);
            if (known && s!.Scheme == "https" && o.Scheme != "https") return true;
            string[] ours = [known ? HostOf(s!) : "", r.Headers["X-Forwarded-Host"].ToString().Split(',')[0].Trim(), r.Host.Value ?? ""];
            return !ours.Any((h) => h.Length > 0 && string.Equals(h, from, StringComparison.OrdinalIgnoreCase));
        }
        var site = r.Headers["Sec-Fetch-Site"].ToString();
        return site.Length > 0 && site is not ("same-origin" or "none");
    }

    private static string HostOf(Uri u) => u.IsDefaultPort ? u.IdnHost : $"{u.IdnHost}:{u.Port}";

    /// <summary>A browser's request (browsers say where a request came from): its session goes in cookies, never in the answer.</summary>
    public static bool FromBrowser(HttpRequest r) => r.Headers.ContainsKey("Origin") || r.Headers.ContainsKey("Sec-Fetch-Site");

    /// <summary>The member's own token: an app's Authorization header, or the website's cookie.</summary>
    private static string? TokenOf(HttpContext ctx)
    {
        var h = ctx.Request.Headers.Authorization.ToString();
        if (h.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return h[7..].Trim();
        return ctx.Request.Cookies[Cookies.Access(EnvOf(ctx))] is { Length: > 0 } c ? c : null;
    }

    internal static SignInCall Call(HttpContext ctx, string? redirectTo = null, string? challenge = null, JsonNode? puzzle = null)
    {
        var (device, name) = DeviceOf(ctx);
        var h = ctx.Request.Headers;
        var app = !FromBrowser(ctx.Request);
        return new(Limits.ClientIp(ctx), redirectTo, challenge, device, name, PlaceOf(ctx), app ? DeviceProof.KeyOf(h[DeviceKeyHeader]) : null, app ? h[DeviceProofHeader].ToString() : null, puzzle, app ? null : SignInCodes.Hash(Whereabouts.Given(ctx)));
    }

    /// <summary>Roughly where a request came from, as the edge works it out from its network: a state ("QLD"), "overseas", or not known.</summary>
    internal static string? PlaceOf(HttpContext ctx) => Traffic.RegionOf(ctx.Request.Headers["X-Geo-Country"], ctx.Request.Headers["X-Geo-Region"]);

    /// <summary>
    /// The device a request comes from, for our own sign-in (a device the member has checked needs no emailed code): the
    /// browser's tb_dev cookie (made the first time, kept 400 days, sent only to /api/auth), or an app's X-Device header
    /// (a key it made once and keeps in the Keychain or Keystore). Only its hash is ever kept.
    /// </summary>
    private static (byte[]? Hash, string Name) DeviceOf(HttpContext ctx)
    {
        if (ctx.RequestServices.GetService<ISignIn>() is not OwnSignIn) return (null, "");
        var name = DeviceNames.From(ctx.Request.Headers.UserAgent.ToString());
        string? key;
        if (FromBrowser(ctx.Request))
        {
            key = ctx.Request.Cookies[Cookies.Device(EnvOf(ctx))];
            if (!DeviceKeyOk(key))
            {
                key = SignInCodes.Token();
                ctx.Response.Cookies.Append(Cookies.Device(EnvOf(ctx)), key, new CookieOptions
                {
                    HttpOnly = true, Secure = EnvOf(ctx).IsProduction(), SameSite = SameSiteMode.Strict, Path = AuthPath,
                    MaxAge = Kept, IsEssential = true,
                });
            }
        }
        else
        {
            key = ctx.Request.Headers[DeviceHeader].ToString();
        }
        return DeviceKeyOk(key) ? (SignInCodes.Hash(key!), name) : (null, name);
    }

    private static bool DeviceKeyOk(string? key) => key is { Length: >= 32 and <= 128 } && key.All((c) => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    /// <summary>
    /// The password (or a reset's code) was right, and a second step comes next: { ok, check: { ticket, methods, to,
    /// channel, channels } }. The page asks for one of the methods and finishes at POST /api/auth/check.
    /// </summary>
    private static IResult Check(SecondStepNeededException e)
    {
        var check = new JsonObject { ["ticket"] = e.Ticket, ["methods"] = new JsonArray([.. e.Methods.Select((m) => (JsonNode?)m)]) };
        if (e.To is not null) check["to"] = e.To;
        if (e.Trouble is not null) check["trouble"] = e.Trouble;
        if (e.Channel is not null) check["channel"] = e.Channel;
        if (e.Channels is not null) check["channels"] = new JsonArray([.. e.Channels.Select((c) => (JsonNode?)c)]);
        return Edge.Json(new JsonObject { ["ok"] = true, ["check"] = check }.ToJsonString());
    }

    /// <summary>Where an emailed link leads: the website's callback page, then on to `next`.</summary>
    private static string Back(IOptions<SiteOptions> site, string next) => $"{site.Value.SiteUrl.TrimEnd('/')}/auth/callback?next={next}";

    /// <summary>
    /// The PKCE challenge for an emailed link: a browser keeps its verifier (tb_pkce) to finish signing in from the link;
    /// an app's is thrown away, so the link's code is no use to anyone (the app takes the 6-digit code instead).
    /// </summary>
    private static string Challenge(HttpContext ctx, IHostEnvironment env)
    {
        var verifier = SignInTokens.Verifier();
        if (FromBrowser(ctx.Request))
            ctx.Response.Cookies.Append(Cookies.Verifier(env), verifier, new CookieOptions
            {
                HttpOnly = true, Secure = env.IsProduction(), SameSite = SameSiteMode.Lax, Path = AuthPath, MaxAge = TimeSpan.FromHours(1), IsEssential = true,
            });
        return SignInTokens.Challenge(verifier);
    }

    /// <summary>The limits' keys: an address by its network (an IPv6 address's first half), an email by a hash of it.</summary>
    private static string Ip(HttpContext ctx) => Traffic.IpKey(Limits.ClientIp(ctx));

    private static string Key(string email) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Js.Lower(email))))[..20];

    private static IResult Words(string key, int status = 400, string? code = null)
    {
        var o = new JsonObject { ["error"] = AuthWords.Word(key) };
        if (code is not null) o["code"] = code;
        return Edge.Json(o.ToJsonString(), status);
    }

    /// <param name="digits">How many the code they've been sent has, when it isn't always 6.</param>
    private static IResult Said(string key, IReadOnlyDictionary<string, string>? blanks = null, int? digits = null)
    {
        var o = new JsonObject { ["ok"] = true, ["message"] = AuthWords.Fill(AuthWords.Word(key), blanks ?? new Dictionary<string, string>()) };
        if (digits is { } n) o["digits"] = n;
        return Edge.Json(o.ToJsonString());
    }

    /// <summary>A device we don't know, while somebody's trying passwords here by the thousand: a small sum first, then the same again.</summary>
    private static IResult PuzzleFirst(PuzzleNeededException e)
    {
        Early.Journeys.AskedFirst();
        return Edge.Json(new JsonObject { ["error"] = AuthWords.Word("puzzle"), ["code"] = "puzzle", ["puzzle"] = e.Puzzle.DeepClone() }.ToJsonString(), 403);
    }

    private static IResult Refused(HttpContext ctx, IHostEnvironment env, SignInRefusedException e)
    {
        if (e.Reason == "memberFirst") return Members.SignInFirst();
        if (e.Reason == "freshFirst") Early.Journeys.AskedFirst();
        else Early.Journeys.TurnedAway(e.Reason);
        var (status, code) = e.Reason switch
        {
            "tooMany" => (StatusCodes.Status429TooManyRequests, null),
            "signInAgain" or "everyoneOut" => (StatusCodes.Status401Unauthorized, "signed_out"),
            "signInFresh" => (StatusCodes.Status401Unauthorized, "sign_in_fresh"),
            "totpSignInAgain" => (StatusCodes.Status401Unauthorized, "two_step"),
            "confirmFirst" => (StatusCodes.Status403Forbidden, "confirm_email"),
            "shut" => (StatusCodes.Status429TooManyRequests, "shut"),
            "lockedByYou" => (StatusCodes.Status403Forbidden, "locked_by_you"),
            "freshFirst" => (StatusCodes.Status403Forbidden, "fresh"),
            "notMeGone" => (StatusCodes.Status400BadRequest, "not_me_gone"),
            "checkExpired" or "freshExpired" => (StatusCodes.Status400BadRequest, "check_expired"),
            "linkElsewhere" => (StatusCodes.Status400BadRequest, "link_elsewhere"),
            "down" => (StatusCodes.Status503ServiceUnavailable, null),
            // (the company that sends them: asking again at once won't help, so it isn't a 503, which is asked again by itself)
            "mailDown" => (StatusCodes.Status400BadRequest, "mail_down"),
            "codesDown" => (StatusCodes.Status400BadRequest, "codes_down"),
            _ => (StatusCodes.Status400BadRequest, (string?)null),
        };
        // one the browser looks after itself (AuthEndpoints.Device.cs): it's just renewed it on the way here, or it couldn't
        if (e.Reason == "bound") return ctx.Member() is not null ? Edge.Json("""{"ok":true}""") : Words("signInAgain", 401, "bound");
        if (code == "signed_out" && FromBrowser(ctx.Request)) Forget(ctx, env);
        return Words(e.Reason, status, code);
    }

    private static void Keep(HttpContext ctx, IHostEnvironment env, SignedIn s)
    {
        var secure = env.IsProduction();
        var c = ctx.Response.Cookies;
        KeepAccess(ctx, env, s);
        c.Append(Cookies.Refresh(env), s.RefreshToken, new CookieOptions { HttpOnly = true, Secure = secure, SameSite = SameSiteMode.Strict, Path = AuthPath, MaxAge = Kept, IsEssential = true });
        c.Append(Cookies.SignedIn, "1", new CookieOptions { HttpOnly = false, Secure = secure, SameSite = SameSiteMode.Lax, Path = "/", MaxAge = Kept, IsEssential = true });
        AskForKey(ctx, s);
    }

    private static void KeepAccess(HttpContext ctx, IHostEnvironment env, SignedIn s) =>
        ctx.Response.Cookies.Append(Cookies.Access(env), s.AccessToken, new CookieOptions
        {
            HttpOnly = true, Secure = env.IsProduction(), SameSite = SameSiteMode.Lax, Path = "/", MaxAge = TimeSpan.FromSeconds(Math.Max(1, s.ExpiresIn)), IsEssential = true,
        });

    private static void Forget(HttpContext ctx, IHostEnvironment env)
    {
        foreach (var (name, path) in new[] { (Cookies.Access(env), "/"), (Cookies.Refresh(env), AuthPath), (Cookies.SignedIn, "/"), (Cookies.Verifier(env), AuthPath) })
            ctx.Response.Cookies.Delete(name, new CookieOptions { Path = path, Secure = env.IsProduction(), HttpOnly = name != Cookies.SignedIn, IsEssential = true });
    }

    /// <summary>
    /// Signed in: the website's cookies, or an app's tokens. twoStep: this account has two-step sign-in and this session
    /// hasn't passed it yet, so the code comes next. `here`: the page's own word, when they've just shown it who they are (Security/Whereabouts.cs).
    /// </summary>
    private static IResult Session(HttpContext ctx, IHostEnvironment env, SignedIn s, JsonObject? more = null, bool here = true)
    {
        var o = new JsonObject
        {
            ["ok"] = true,
            ["user"] = new JsonObject { ["id"] = s.UserId.ToString(), ["email"] = s.Email },
            ["twoStep"] = s.TwoStepReady && s.Level != "aal2",
        };
        if (FromBrowser(ctx.Request))
        {
            Keep(ctx, env, s);
            if (here) o["here"] = Whereabouts.Given(ctx);
        }
        else o["session"] = new JsonObject
        {
            ["access_token"] = s.AccessToken, ["refresh_token"] = s.RefreshToken, ["expires_at"] = s.ExpiresAt, ["expires_in"] = s.ExpiresIn, ["token_type"] = "bearer", ["tied"] = s.Tied,
        };
        foreach (var (k, v) in more ?? new JsonObject()) o[k] = v?.DeepClone();
        return Edge.Json(o.ToJsonString());
    }

    /// <summary>
    /// A new account, its email confirmed: the Terms they agreed to when they joined (the join form needs the box ticked)
    /// recorded now, as the website records them, unless the account accepted a version before (a newer version is
    /// accepted before bidding); and counted for the creator whose link they used first or whose code they typed.
    /// </summary>
    private static async Task JoinedAsync(HttpContext ctx, Db db, SignedLinks links, IHostEnvironment env, Guid userId)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, """
                with v as (select coalesce(nullif((select value->>'buyer_version' from settings where key = 'terms'), ''), 'unversioned') as version)
                update profiles set terms_version = v.version, terms_accepted_at = now() from v where id = $1 and terms_version is null returning v.version
                """, [userId]);
        }
        catch (Npgsql.NpgsqlException e)
        {
            // never stops them joining: the Terms are accepted again before bidding
            ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Auth").LogError(e, "Terms not recorded as a member joined");
        }
        await AccountEndpoints.ClaimReferralAsync(ctx, db, links, env, userId);
    }

    private static string Password(Body b) => b["password"] is null ? "" : Js.String(b["password"]);

    /// <summary>POST { email, password }: signed in, or why not ("confirm_email": the code we emailed comes first).</summary>
    internal static async Task<IResult> SignInAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env, Security.Alarms alarms)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var email = AuthWords.CleanEmail(b["email"]);
        var password = Password(b);
        if (email.Length == 0 || password.Length == 0) return Words("enterBoth");
        // (a few members aren't real: whoever has one's address has a copy of our list. They see what anybody does: Security/Alarms.cs)
        alarms.Used(ctx, email);
        // (our own counts wrong ones by the account and the device, so nobody's locked out by what somebody else has tried: OwnSignIn)
        if (!await limits.AllowAsync($"auth:signin:ip:{Ip(ctx)}", 60, 300) || (signIn is not OwnSignIn && !await limits.AllowAsync($"auth:signin:{Key(email)}", 10, 900))) return Words("tooMany", 429);
        try
        {
            return Session(ctx, env, await signIn.PasswordAsync(email, password, Call(ctx, puzzle: b["puzzle"]), ctx.RequestAborted));
        }
        catch (PuzzleNeededException e)
        {
            return PuzzleFirst(e);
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
    /// POST { email, password, creator, terms: true }: a new account, and a code emailed to confirm it ({ confirm: true }),
    /// or each field's problem ({ errors }), as the website's join form says them.
    /// </summary>
    internal static async Task<IResult> JoinAsync(HttpContext ctx, ISignIn signIn, Limits limits, IOptions<SiteOptions> site, IHostEnvironment env, Db db, SignedLinks links, Security.Alarms alarms)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var form = AuthWords.JoinForm.From(b["email"], b["password"], b["creator"], b["terms"]);
        var problems = AuthWords.JoinProblems(form);
        if (problems.Count > 0) return Edge.Json(new JsonObject { ["errors"] = problems }.ToJsonString(), 400);
        alarms.Used(ctx, form.Email);
        if (!await limits.AllowAsync($"auth:join:ip:{Ip(ctx)}", 20, 3600) || !await limits.AllowAsync($"auth:join:{Key(form.Email)}", 5, 3600)) return Words("tooMany", 429);
        // a creator's code is kept with the sign-in and counted when the account is opened (creator agreement 6.2)
        var data = new JsonObject();
        if (form.Creator.Length > 0) data["creator_code"] = form.Creator;
        try
        {
            var s = await signIn.JoinAsync(form.Email, form.Password, data, Call(ctx, Back(site, "/join"), Challenge(ctx, env), b["puzzle"]), ctx.RequestAborted);
            if (s is null) return Edge.Json(new JsonObject { ["ok"] = true, ["confirm"] = true }.ToJsonString());
            await JoinedAsync(ctx, db, links, env, s.UserId);
            return Session(ctx, env, s);
        }
        catch (PuzzleNeededException e)
        {
            return PuzzleFirst(e);
        }
        catch (SignInRefusedException e) when (e.Reason is "emailTaken" or "badEmail" or "breached" or "shortPassword" or "longPassword")
        {
            var field = e.Reason is "emailTaken" or "badEmail" ? "email" : "password";
            return Edge.Json(new JsonObject { ["errors"] = new JsonObject { [field] = AuthWords.Word(e.Reason) } }.ToJsonString(), 400);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>The code we emailed, all its digits there: (email, code), or the words that say what's wrong.</summary>
    private static async Task<(string Email, string Code, IResult? Wrong)> CodeAsync(HttpContext ctx, ISignIn signIn, Body b, Limits limits, int digits = 6)
    {
        var email = AuthWords.CleanEmail(b["email"]);
        var code = AuthWords.CodeDigits(b["code"]);
        if (code.Length != digits) return (email, code, Edge.Json(new JsonObject { ["error"] = AuthWords.Fill(AuthWords.Word("allDigits"), new Dictionary<string, string> { ["n"] = $"{digits}" }) }.ToJsonString(), 400));
        if (!AuthWords.EmailOk(email)) return (email, code, Words("badEmail"));
        // (our own codes each have five tries, on the device that asked for them: nobody can use up somebody else's)
        if (!await limits.AllowAsync($"auth:code:ip:{Ip(ctx)}", 60, 900) || (signIn is not OwnSignIn && !await limits.AllowAsync($"auth:code:{Key(email)}", 10, 900))) return (email, code, Words("tooMany", 429));
        return (email, code, null);
    }

    /// <summary>POST { email, code }: the join code; the account's opened and they're signed in.</summary>
    internal static async Task<IResult> JoinVerifyAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env, Db db, SignedLinks links)
    {
        Edge.Private(ctx);
        var (email, code, wrong) = await CodeAsync(ctx, signIn, await Body.ReadAsync(ctx), limits);
        if (wrong is not null) return wrong;
        try
        {
            var s = await signIn.VerifyCodeAsync(email, code, forgotten: false, Call(ctx), ctx.RequestAborted);
            await JoinedAsync(ctx, db, links, env, s.UserId);
            return Session(ctx, env, s);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>POST { email }: a new join code (the answer never says whether the email has an account).</summary>
    internal static async Task<IResult> ResendAsync(HttpContext ctx, ISignIn signIn, Limits limits, IOptions<SiteOptions> site, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var email = AuthWords.CleanEmail((await Body.ReadAsync(ctx))["email"]);
        if (!AuthWords.EmailOk(email)) return Words("badEmail");
        if (!await limits.AllowAsync($"auth:resend:ip:{Ip(ctx)}", 20, 3600) || !await limits.AllowAsync($"auth:resend:{Key(email)}", 5, 3600)) return Words("tooMany", 429);
        try
        {
            await signIn.ResendAsync(email, Call(ctx, Back(site, "/join")), ctx.RequestAborted);
        }
        catch (SignInRefusedException e) when (e.Reason is "tooMany" or "down" or "mailDown")
        {
            return Refused(ctx, env, e);
        }
        catch (SignInRefusedException)
        {
            // nothing waiting for that email: said the same way, so no one learns who has an account
        }
        return Said("newCode");
    }

    /// <summary>POST { email }: a code (and a link) to reset a forgotten password, said the same whether or not there's an account.</summary>
    internal static async Task<IResult> ForgotAsync(HttpContext ctx, ISignIn signIn, Limits limits, IOptions<SiteOptions> site, IHostEnvironment env, Security.Alarms alarms)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var email = AuthWords.CleanEmail(b["email"]);
        if (!AuthWords.EmailOk(email)) return Words("badEmail");
        alarms.Used(ctx, email);
        var call = Call(ctx, Back(site, "/reset"), Challenge(ctx, env), b["puzzle"]);
        // (five an hour to an address, so nobody's inbox is filled; and five of its own for a device that's been used on the account, so nobody
        // else can use up the member's)
        var mine = signIn is OwnSignIn own && await own.KnownAsync(email, call, ctx.RequestAborted) ? $"auth:forgot:mine:{Convert.ToHexString(call.Device!)[..20]}:{Key(email)}" : $"auth:forgot:{Key(email)}";
        if (!await limits.AllowAsync($"auth:forgot:ip:{Ip(ctx)}", 20, 3600) || !await limits.AllowAsync(mine, 5, 3600)) return Words("tooMany", 429);
        try
        {
            await signIn.ForgotAsync(email, call, ctx.RequestAborted);
        }
        catch (PuzzleNeededException e)
        {
            return PuzzleFirst(e);
        }
        catch (SignInRefusedException e) when (e.Reason is "tooMany" or "down" or "mailDown")
        {
            return Refused(ctx, env, e);
        }
        catch (SignInRefusedException)
        {
            // said the same either way
        }
        return Said("resetSent", new Dictionary<string, string> { ["email"] = email }, signIn.ResetDigits);
    }

    /// <summary>POST { email, code }: the reset code; they're signed in to choose a new password (POST /api/auth/password).</summary>
    internal static async Task<IResult> ForgotVerifyAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var (email, code, wrong) = await CodeAsync(ctx, signIn, await Body.ReadAsync(ctx), limits, signIn.ResetDigits);
        if (wrong is not null) return wrong;
        try
        {
            return Session(ctx, env, await signIn.VerifyCodeAsync(email, code, forgotten: true, Call(ctx), ctx.RequestAborted), new JsonObject { ["reset"] = true });
        }
        catch (SecondStepNeededException e)
        {
            // a reset still asks for the member's second step: the emailed code alone never gets past one
            return Check(e);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>
    /// POST { code, next }: an emailed link's code (the website's /auth/callback page), finished in the browser that asked
    /// for it (its tb_pkce). Joining (next "/join") opens the account as the code does.
    /// </summary>
    internal static async Task<IResult> CallbackAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env, Db db, SignedLinks links)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var code = b.Text("code") ?? "";
        if (code.Length == 0 || !FromBrowser(ctx.Request) || ctx.Request.Cookies[Cookies.Verifier(env)] is not { Length: > 0 } verifier) return Words("linkElsewhere", 400, "link_elsewhere");
        if (!await limits.AllowAsync($"auth:link:ip:{Ip(ctx)}", 30, 900)) return Words("tooMany", 429);
        try
        {
            var s = await signIn.ExchangeAsync(code, verifier, Call(ctx), ctx.RequestAborted);
            ctx.Response.Cookies.Delete(Cookies.Verifier(env), new CookieOptions { Path = AuthPath, Secure = env.IsProduction(), HttpOnly = true, IsEssential = true });
            if (b.Text("next") == "/join") await JoinedAsync(ctx, db, links, env, s.UserId);
            return Session(ctx, env, s);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>POST: a fresh session (the website's tb_refresh cookie, or an app's { refresh_token }), or 401 "signed_out".</summary>
    internal static async Task<IResult> RefreshAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var browser = FromBrowser(ctx.Request);
        var token = browser ? ctx.Request.Cookies[Cookies.Refresh(env)] : (await Body.ReadAsync(ctx)).Text("refresh_token");
        if (string.IsNullOrEmpty(token))
        {
            if (browser) Forget(ctx, env);
            return Words("signInAgain", 401, "signed_out");
        }
        if (!await limits.AllowAsync($"auth:refresh:ip:{Ip(ctx)}", 300, 300)) return Words("tooMany", 429);
        try
        {
            return Session(ctx, env, await signIn.RefreshAsync(token, Call(ctx), ctx.RequestAborted), here: false);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>POST: signed out here and at the provider (this session's refresh tokens stop working). Always ok.</summary>
    internal static async Task<IResult> SignOutAsync(HttpContext ctx, ISignIn signIn, IHostEnvironment env, ILoggerFactory logs)
    {
        Edge.Private(ctx);
        var browser = FromBrowser(ctx.Request);
        var token = ctx.Member() is not null ? TokenOf(ctx) : null;
        // an access token that's run out: a refresh gets one to sign out with, so the session ends there too
        var refresh = browser ? ctx.Request.Cookies[Cookies.Refresh(env)] : (await Body.ReadAsync(ctx)).Text("refresh_token");
        try
        {
            if (token is null && !string.IsNullOrEmpty(refresh) && signIn is OwnSignIn own) await own.SignOutByAsync(refresh, ctx.RequestAborted);
            else if (token is null && !string.IsNullOrEmpty(refresh)) token = (await signIn.RefreshAsync(refresh, Call(ctx), ctx.RequestAborted)).AccessToken;
            if (token is not null) await signIn.SignOutAsync(token, Call(ctx), ctx.RequestAborted);
        }
        catch (SignInRefusedException e)
        {
            logs.CreateLogger("Tyrebiter.Api.Auth").LogInformation("Signing out at the provider: {Reason}", e.Reason);
        }
        if (browser) Forget(ctx, env);
        return Edge.Json("""{"ok":true}""");
    }

    /// <summary>POST { password }: a new password for the member signed in (after a reset code too).</summary>
    internal static async Task<IResult> PasswordAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        var password = Password(b);
        if (password.Length < AuthWords.PasswordMin) return Words("shortPassword");
        if (!await limits.AllowAsync($"auth:password:{who.UserId}", 10, 3600)) return Words("tooMany", 429);
        try
        {
            await signIn.ChangePasswordAsync(token, password, Call(ctx), ctx.RequestAborted);
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
        return Said("passwordChanged");
    }

    /// <summary>
    /// POST { email }: a new email, confirmed by links sent to both addresses (Supabase), or by the code we email to the
    /// new one ({ code: true }; our own sign-in), entered at POST /api/auth/email/verify.
    /// </summary>
    internal static async Task<IResult> EmailAsync(HttpContext ctx, ISignIn signIn, Limits limits, IOptions<SiteOptions> site, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        var email = AuthWords.CleanEmail(b["email"]);
        if (!AuthWords.EmailOk(email)) return Words("badEmail");
        if (!await limits.AllowAsync($"auth:email:{who.UserId}", 5, 3600)) return Words("tooMany", 429);
        try
        {
            await signIn.ChangeEmailAsync(token, email, Call(ctx, Back(site, "/account"), Challenge(ctx, env)), ctx.RequestAborted);
        }
        catch (SignInRefusedException e) when (e.Reason == "emailTaken")
        {
            return Words("emailInUse");
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
        if (signIn is OwnSignIn)
            return Edge.Json(new JsonObject { ["ok"] = true, ["code"] = true, ["message"] = AuthWords.Fill(AuthWords.Word("emailCode"), new Dictionary<string, string> { ["email"] = email }) }.ToJsonString());
        return Said("emailCheck", new Dictionary<string, string> { ["email"] = email, ["old"] = who.Email ?? "" });
    }

    /// <summary>GET: { level: "aal1" | "aal2", ready } (ready: two-step sign-in is set up for this account).</summary>
    internal static async Task<IResult> TwoStepStateAsync(HttpContext ctx, ISignIn signIn, IHostEnvironment env)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        try
        {
            var factors = await signIn.FactorsAsync(token, Call(ctx), ctx.RequestAborted);
            return Edge.Json(new JsonObject { ["level"] = who.Aal, ["ready"] = factors.Any((f) => f.Verified) }.ToJsonString());
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }

    /// <summary>
    /// POST { op: "start" }: an admin sets up two-step sign-in (the QR code and key for their authenticator app; { ready }
    /// when it's set up already). POST { op: "verify", code, factorId? }: the app's code, and the session passes two-step.
    /// </summary>
    internal static async Task<IResult> TwoStepAsync(HttpContext ctx, ISignIn signIn, Limits limits, IHostEnvironment env, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || TokenOf(ctx) is not { } token) return Members.SignInFirst();
        try
        {
            switch (b.Text("op"))
            {
                case "start":
                {
                    if (await db.ScalarAsync(who, "select staff_access() ->> 'access'") is null or "no") return Words("totpAdmins", 403);
                    if (!await limits.AllowAsync($"auth:two-step:start:{who.UserId}", 10, 3600)) return Words("tooMany", 429);
                    var factors = await signIn.FactorsAsync(token, Call(ctx), ctx.RequestAborted);
                    if (factors.Any((f) => f.Verified)) return Edge.Json("""{"ok":true,"ready":true}""");
                    // a half-finished set-up from before is cleared, so the new code matches
                    foreach (var f in factors) await signIn.RemoveFactorAsync(token, f.Id, Call(ctx), ctx.RequestAborted);
                    var set = await signIn.SetUpTwoStepAsync(token, "Tyrebiter", $"Tyrebiter {DateTime.UtcNow:yyyy-MM-dd}", Call(ctx), ctx.RequestAborted);
                    return Edge.Json(new JsonObject { ["ok"] = true, ["factorId"] = set.FactorId, ["qr"] = set.Qr, ["secret"] = set.Secret }.ToJsonString());
                }
                case "verify":
                {
                    var code = AuthWords.CodeDigits(b["code"]);
                    if (code.Length != 6) return Words("totpEnter");
                    if (!await limits.AllowAsync($"auth:two-step:{who.UserId}", 10, 900)) return Words("tooMany", 429);
                    var factor = b.Text("factorId") is { Length: > 0 } id ? id : null;
                    if (factor is null)
                    {
                        var factors = await signIn.FactorsAsync(token, Call(ctx), ctx.RequestAborted);
                        factor = (factors.FirstOrDefault((f) => f.Verified) ?? (factors.Count == 1 ? factors[0] : null))?.Id;
                    }
                    if (factor is null) return Words("totpSignInAgain", 401, "two_step");
                    return Session(ctx, env, await signIn.TwoStepAsync(token, factor, code, Call(ctx), ctx.RequestAborted));
                }
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (SignInRefusedException e) when (e.Reason == "badCode")
        {
            return Words("totpWrong");
        }
        catch (SignInRefusedException e)
        {
            return Refused(ctx, env, e);
        }
    }
}
