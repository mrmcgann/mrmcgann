using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Applications for the API for businesses (migration 140; register section 89), and members allowing them, the way
/// the reference site registers API applications and members allow them in its account pages. OAuth 2.0's authorisation code with PKCE
/// (RFC 6749 section 4.1, RFC 7636: S256 only), access tokens for an hour and refresh tokens traded each time (RFC 9700),
/// revoking (RFC 7009). Only hashes are kept (StockImport.KeyHash), and a code or a token is never shown twice.
///  - GET /api/account/api: the member's own page (my_api(): the applications their business registered, and those they
///    allowed); POST { op: "register" { app, agree, version } | "change" { id, app, agree?, version? } | "secret" { id } |
///    "delete" { id } | "stop" { id } } (a new application's secret, and a new secret, shown once as made.secret).
///  - GET /api/oauth/authorise?response_type&amp;client_id&amp;redirect_uri&amp;scope&amp;state&amp;code_challenge&amp;code_challenge_method:
///    what the page that asks the member shows (an unknown application, or an address it doesn't come back to, is an
///    error the page shows and never sends anyone back to: RFC 6749 section 4.1.2.1); POST with allow (and, to write, the
///    seller terms agreed: agree, version): { go }, where to send the member.
///  - POST /api/oauth/token (a form; the client by HTTP Basic or client_id and client_secret): authorization_code or
///    refresh_token; POST /api/oauth/revoke: a token given back.
/// </summary>
public static partial class OAuthEndpoints
{
    private const string Realm = "Tyrebiter";

    public static void MapOAuthEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/account/api", Page).RequireRateLimiting("member");
        app.MapPost("/api/account/api", Change).RequireRateLimiting("member");
        app.MapGet("/api/oauth/authorise", View).RequireRateLimiting("member");
        app.MapPost("/api/oauth/authorise", Decide).RequireRateLimiting("member");
        app.MapPost("/api/oauth/token", Token).RequireRateLimiting("partner");
        app.MapPost("/api/oauth/revoke", Revoke).RequireRateLimiting("partner");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.OAuth");

    // -----------------------------------------------------------------------------------------------------------------
    // The member's own page: their business's applications, and the ones they've allowed
    // -----------------------------------------------------------------------------------------------------------------

    private static async Task<JsonObject> MyAsync(Db db, Caller who, CancellationToken cancel, string? json = null)
    {
        var doc = JsonNode.Parse(json ?? await db.ScalarAsync(who, "select my_api()::text", [], cancel) ?? "{}") as JsonObject ?? [];
        doc["terms"] = PublicApi.TermsVersion;
        return doc;
    }

    /// <summary>GET /api/account/api.</summary>
    internal static async Task<IResult> Page(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see your API applications.");
        return Results.Json(await MyAsync(db, who, ctx.RequestAborted));
    }

    /// <summary>A new client ID, or a secret, and its hash and last four characters.</summary>
    private static (string Secret, string Hash, string Hint) NewSecret()
    {
        var secret = "tbs_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        return (secret, StockImport.KeyHash(secret), secret[^4..]);
    }

    /// <summary>The application as sent: its name, what it does, its website, its contact, what it needs, its addresses.</summary>
    private static JsonObject AppOf(Body b)
    {
        var a = b["app"] as JsonObject ?? [];
        string Text(string key) => a[key] is JsonValue v ? Js.String(v) : "";
        var callbacks = a["callbacks"] is JsonArray list ? new JsonArray([.. list.Select((x) => (JsonNode?)(x is JsonValue v ? Js.String(v) : ""))]) : null;
        return new JsonObject
        {
            ["name"] = Text("name"), ["purpose"] = Text("purpose"), ["website"] = Text("website"), ["contact"] = Text("contact"), ["access"] = Text("access"),
            ["callbacks"] = callbacks,
        };
    }

    /// <summary>POST /api/account/api { op, … }.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see your API applications.");
        var agreed = b["agree"] is JsonValue ag && ag.GetValueKind() == System.Text.Json.JsonValueKind.True && b.Text("version") == PublicApi.TermsVersion;
        try
        {
            switch (b.Text("op"))
            {
                case "register":
                {
                    if (await Fresh.FirstAsync(ctx) is { } first) return first;
                    if (!await limits.AllowAsync($"api-app:{who.UserId}", 10, 86400)) return Members.Fail("You've registered as many applications as you can today. Try again tomorrow.", 429);
                    var p = AppOf(b);
                    var clientId = "tba_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(24));
                    var (secret, hash, hint) = NewSecret();
                    p["client_id"] = clientId;
                    p["secret_hash"] = hash;
                    p["secret_hint"] = hint;
                    p["terms"] = agreed ? PublicApi.TermsVersion : "";
                    var doc = await MyAsync(db, who, ctx.RequestAborted, await db.ScalarAsync(who, "select api_app_save($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted));
                    doc["made"] = new JsonObject { ["id"] = doc["saved"]?.DeepClone(), ["client_id"] = clientId, ["secret"] = secret };
                    Once.HoldsSecret(ctx);
                    return Results.Json(doc);
                }
                case "change":
                {
                    var p = AppOf(b);
                    p["id"] = Js.Id(b.Number("id"));
                    p["terms"] = agreed ? PublicApi.TermsVersion : "";
                    return Results.Json(await MyAsync(db, who, ctx.RequestAborted, await db.ScalarAsync(who, "select api_app_save($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted)));
                }
                case "secret":
                {
                    if (await Fresh.FirstAsync(ctx) is { } first) return first;
                    if (!await limits.AllowAsync($"api-secret:{who.UserId}", 20, 86400)) return Members.Fail("Too many new secrets today. Try again tomorrow.", 429);
                    var id = Js.Id(b.Number("id")) ?? 0;
                    var (secret, hash, hint) = NewSecret();
                    var doc = await MyAsync(db, who, ctx.RequestAborted, await db.ScalarAsync(who, "select api_app_secret($1, $2, $3)::text", [id, hash, hint], ctx.RequestAborted));
                    var clientId = (doc["apps"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((a) => (long)Js.Number(a["id"]) == id)?["client_id"]?.DeepClone();
                    doc["made"] = new JsonObject { ["id"] = id, ["client_id"] = clientId, ["secret"] = secret };
                    Once.HoldsSecret(ctx);
                    return Results.Json(doc);
                }
                case "delete":
                    return Results.Json(await MyAsync(db, who, ctx.RequestAborted, await db.ScalarAsync(who, "select api_app_delete($1)::text", [Js.Id(b.Number("id")) ?? 0], ctx.RequestAborted)));
                case "stop":
                    return Results.Json(await MyAsync(db, who, ctx.RequestAborted, await db.ScalarAsync(who, "select api_grant_revoke($1)::text", [Js.Id(b.Number("id")) ?? 0], ctx.RequestAborted)));
                default:
                    return Members.Fail(PublicApi.Words("unknown"));
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Asking the member: what the page shows, and their answer
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>An authorisation request, as the page passes it on.</summary>
    private sealed record Ask(string ResponseType, string ClientId, string RedirectUri, string Scope, string? State, string Challenge, string Method)
    {
        public static Ask From(Func<string, string?> get) => new(get("response_type") ?? "", get("client_id") ?? "", get("redirect_uri") ?? "", get("scope") ?? "",
            get("state"), get("code_challenge") ?? "", get("code_challenge_method") ?? "");

        /// <summary>Where it comes back to, with what to say (RFC 6749 section 4.1.2): the state as it came.</summary>
        public string Back(params (string Key, string Value)[] pairs)
        {
            var all = pairs.ToList();
            if (State is { Length: > 0 } s) all.Add(("state", s));
            return RedirectUri + (RedirectUri.Contains('?', StringComparison.Ordinal) ? "&" : "?")
                + string.Join('&', all.Select((p) => $"{p.Key}={Uri.EscapeDataString(p.Value)}"));
        }

        /// <summary>What it asks for: "read", "write" (with read), "" (what it's registered for), or null when it's not ours.</summary>
        public string? Access
        {
            get
            {
                var words = Scope.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (words.Any((w) => w is not ("read" or "write"))) return null;
                return words.Contains("write") ? "write" : words.Contains("read") ? "read" : "";
            }
        }
    }

    [GeneratedRegex("^[A-Za-z0-9_-]{43}\\z")] private static partial Regex ChallengeText();
    [GeneratedRegex("^[A-Za-z0-9._~-]{43,128}\\z")] private static partial Regex VerifierText();

    /// <summary>
    /// What the request is: an error shown on the page (never sent back: an unknown application, or an address it doesn't
    /// come back to), an error sent back (redirect), or what the page shows (the database's view).
    /// </summary>
    private static async Task<(IResult? Answer, JsonObject? View, string? Access)> ReadAsync(HttpContext ctx, Db db, Caller who, Ask ask)
    {
        if (ask.ClientId.Length is 0 or > 100 || ask.RedirectUri.Length is 0 or > 300)
            return (Results.Json(new JsonObject { ["error"] = PublicApi.Words("oauth.challenge"), ["code"] = "bad_request" }, statusCode: 400), null, null);
        JsonObject? view;
        try
        {
            view = JsonNode.Parse(await db.ScalarAsync(who, "select api_authorise_view($1, $2, $3)::text", [ask.ClientId, ask.RedirectUri, ask.Access ?? ""], ctx.RequestAborted) ?? "null") as JsonObject;
        }
        catch (PostgresException e) when (e.MessageText.Contains("api_oauth:", StringComparison.Ordinal))
        {
            var code = e.MessageText.Split("api_oauth:")[1].Split('\n')[0].Trim();
            return (Results.Json(new JsonObject { ["error"] = PublicApi.Words($"oauth.{code}"), ["code"] = code }, statusCode: 400), null, null);
        }
        // the application's own mistakes go back to it, as OAuth says them
        if (ask.ResponseType != "code") return (Results.Json(new JsonObject { ["redirect"] = ask.Back(("error", "unsupported_response_type")) }), null, null);
        if (!ChallengeText().IsMatch(ask.Challenge) || ask.Method != "S256")
            return (Results.Json(new JsonObject { ["redirect"] = ask.Back(("error", "invalid_request"), ("error_description", "Send code_challenge with code_challenge_method=S256.")) }), null, null);
        if (ask.Access is null || view?["error"] is not null) return (Results.Json(new JsonObject { ["redirect"] = ask.Back(("error", "invalid_scope")) }), null, null);
        return (null, view, ask.Access);
    }

    /// <summary>GET /api/oauth/authorise: what the page that asks the member shows.</summary>
    internal static async Task<IResult> View(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Json(new JsonObject { ["error"] = PublicApi.Words("oauth.login"), ["code"] = "login" }, statusCode: 401);
        var q = ctx.Request.Query;
        var ask = Ask.From((k) => q[k].Count > 0 ? q[k].ToString() : null);
        var (answer, view, _) = await ReadAsync(ctx, db, who, ask);
        if (answer is not null) return answer;
        view!["terms"] = ListItem.TermsVersion;
        view["deny"] = ask.Back(("error", "access_denied"));
        return Results.Json(view);
    }

    /// <summary>POST /api/oauth/authorise { …the request, allow, agree, version }: { go }.</summary>
    internal static async Task<IResult> Decide(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Results.Json(new JsonObject { ["error"] = PublicApi.Words("oauth.login"), ["code"] = "login" }, statusCode: 401);
        if (!await limits.AllowAsync($"oauth-allow:{who.UserId}", 60, 3600)) return Members.Fail("Too many tries. Try again in a while.", 429);
        var ask = Ask.From((k) => b[k] is JsonValue v ? Js.String(v) : null);
        var (answer, view, access) = await ReadAsync(ctx, db, who, ask);
        if (answer is not null) return answer;
        if (!(b["allow"] is JsonValue allow && allow.GetValueKind() == System.Text.Json.JsonValueKind.True))
            return Results.Json(new JsonObject { ["go"] = ask.Back(("error", "access_denied")) });
        var writes = (view!["scopes"] as JsonArray ?? []).Any((s) => Js.String(s) == "write");
        var agreed = b["agree"] is JsonValue ag && ag.GetValueKind() == System.Text.Json.JsonValueKind.True && b.Text("version") == ListItem.TermsVersion;
        if (writes && !agreed) return Results.Json(new JsonObject { ["error"] = PublicApi.Words("oauth.terms"), ["code"] = "terms" }, statusCode: 400);
        if (writes && await Fresh.FirstAsync(ctx) is { } first) return first;
        var code = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        try
        {
            await db.ScalarAsync(who, "select api_authorise($1, $2, $3, $4, $5, $6, $7, $8, $9)::text",
                [ask.ClientId, ask.RedirectUri, access ?? "", ask.Challenge, StockImport.KeyHash(code), writes ? ListItem.TermsVersion : null,
                 writes ? PublicApi.Acks.ToArray() : null, Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString()], ctx.RequestAborted);
        }
        catch (PostgresException e) when (e.MessageText.Contains("api_oauth:", StringComparison.Ordinal))
        {
            var why = e.MessageText.Split("api_oauth:")[1].Split('\n')[0].Trim();
            return Results.Json(new JsonObject { ["error"] = PublicApi.Words($"oauth.{why}"), ["code"] = why }, statusCode: 400);
        }
        Once.HoldsSecret(ctx);
        return Results.Json(new JsonObject { ["go"] = ask.Back(("code", code)) });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The token endpoint, and giving a token back
    // -----------------------------------------------------------------------------------------------------------------

    private static IResult OAuthFail(HttpContext ctx, string error, int status, bool basic = false)
    {
        if (basic) ctx.Response.Headers.WWWAuthenticate = $"Basic realm=\"{Realm}\"";
        return Results.Json(new JsonObject { ["error"] = error, ["error_description"] = PublicApi.Words($"oauth.{error}") }, statusCode: status);
    }

    /// <summary>The form and the client (HTTP Basic, or client_id and client_secret, never both: RFC 6749 section 2.3.1).</summary>
    private static async Task<(IFormCollection? Form, string Id, string Secret, bool Basic, IResult? Refusal)> ClientAsync(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers.Pragma = "no-cache";
        if (!ctx.Request.HasFormContentType) return (null, "", "", false, OAuthFail(ctx, "invalid_request", 400));
        IFormCollection form;
        try
        {
            form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
        }
        catch (Exception e) when (e is InvalidDataException or BadHttpRequestException or IOException)
        {
            return (null, "", "", false, OAuthFail(ctx, "invalid_request", 400));
        }
        var auth = ctx.Request.Headers.Authorization.ToString();
        var basic = auth.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase);
        string id, secret;
        if (basic)
        {
            if (form.ContainsKey("client_secret")) return (null, "", "", true, OAuthFail(ctx, "invalid_request", 400));
            try
            {
                var pair = Encoding.UTF8.GetString(Convert.FromBase64String(auth[6..].Trim()));
                var colon = pair.IndexOf(':', StringComparison.Ordinal);
                if (colon < 0) return (null, "", "", true, OAuthFail(ctx, "invalid_client", 401, basic: true));
                id = Uri.UnescapeDataString(pair[..colon].Replace('+', ' '));
                secret = Uri.UnescapeDataString(pair[(colon + 1)..].Replace('+', ' '));
            }
            catch (FormatException)
            {
                return (null, "", "", true, OAuthFail(ctx, "invalid_client", 401, basic: true));
            }
        }
        else
        {
            id = form["client_id"].ToString();
            secret = form["client_secret"].ToString();
        }
        if (id.Length is 0 or > 100 || secret.Length is 0 or > 200) return (null, "", "", basic, OAuthFail(ctx, "invalid_client", 401, basic));
        return (form, id, secret, basic, null);
    }

    /// <summary>POST /api/oauth/token: a code, or a refresh token, traded for an access token for an hour and a new refresh token.</summary>
    internal static async Task<IResult> Token(HttpContext ctx, Db db, Limits limits)
    {
        var (form, id, secret, basic, refusal) = await ClientAsync(ctx);
        if (form is null) return refusal!;
        if (!await limits.AllowAsync($"oauth-token:{Limits.ClientIp(ctx)}", 600, 3600) || !await limits.AllowAsync($"oauth-token:{id}", 3000, 3600))
        {
            ctx.Response.Headers.RetryAfter = "3600";
            return OAuthFail(ctx, "slow_down", 429);
        }
        var access = "tbx_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        var refresh = "tbr_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        string? json;
        switch (form["grant_type"].ToString())
        {
            case "authorization_code":
            {
                var code = form["code"].ToString();
                var verifier = form["code_verifier"].ToString();
                var redirect = form["redirect_uri"].ToString();
                if (code.Length is 0 or > 200 || redirect.Length is 0 or > 300 || !VerifierText().IsMatch(verifier)) return OAuthFail(ctx, "invalid_request", 400);
                var challenge = Base64UrlEncoder.Encode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
                json = await db.ScalarAsync(Caller.Service, "select api_code_redeem($1, $2, $3, $4, $5, $6, $7)::text",
                    [id, StockImport.KeyHash(secret), StockImport.KeyHash(code), redirect, challenge, StockImport.KeyHash(access), StockImport.KeyHash(refresh)], ctx.RequestAborted);
                break;
            }
            case "refresh_token":
            {
                var token = form["refresh_token"].ToString();
                if (token.Length is < 10 or > 200) return OAuthFail(ctx, "invalid_request", 400);
                var words = form["scope"].ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (words.Any((w) => w is not ("read" or "write"))) return OAuthFail(ctx, "invalid_scope", 400);
                var wanted = words.Contains("write") ? "write" : words.Contains("read") ? "read" : "";
                json = await db.ScalarAsync(Caller.Service, "select api_token_refresh($1, $2, $3, $4, $5, $6)::text",
                    [id, StockImport.KeyHash(secret), StockImport.KeyHash(token), wanted, StockImport.KeyHash(access), StockImport.KeyHash(refresh)], ctx.RequestAborted);
                break;
            }
            case "":
                return OAuthFail(ctx, "invalid_request", 400);
            default:
                return OAuthFail(ctx, "unsupported_grant_type", 400);
        }
        var said = JsonNode.Parse(json ?? "{}") as JsonObject ?? [];
        if (said["error"] is JsonValue e)
        {
            var error = Js.String(e);
            return OAuthFail(ctx, error, error == "invalid_client" ? 401 : 400, basic && error == "invalid_client");
        }
        var scopes = (said["scopes"] as JsonArray ?? []).Select((s) => Js.String(s));
        return Results.Json(new JsonObject
        {
            ["access_token"] = access, ["token_type"] = "Bearer", ["expires_in"] = said["expires_in"]?.DeepClone(), ["refresh_token"] = refresh,
            ["scope"] = string.Join(' ', scopes),
        });
    }

    /// <summary>POST /api/oauth/revoke (token): given back; a refresh token takes the member's access through it with it. Always 200.</summary>
    internal static async Task<IResult> Revoke(HttpContext ctx, Db db, Limits limits)
    {
        var (form, id, secret, basic, refusal) = await ClientAsync(ctx);
        if (form is null) return refusal!;
        if (!await limits.AllowAsync($"oauth-revoke:{Limits.ClientIp(ctx)}", 600, 3600)) return OAuthFail(ctx, "slow_down", 429);
        var token = form["token"].ToString();
        if (token.Length is 0 or > 200) return OAuthFail(ctx, "invalid_request", 400);
        var ok = await db.ScalarAsync(Caller.Service, "select api_token_revoke($1, $2, $3)::text", [id, StockImport.KeyHash(secret), StockImport.KeyHash(token)], ctx.RequestAborted);
        return ok == "true" ? Results.Json(new JsonObject()) : OAuthFail(ctx, "invalid_client", 401, basic);
    }
}
