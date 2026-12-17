using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The sign-in service as a test wants it: accounts kept here, the codes known (joining 123456, a reset 654321, two-step
/// 111111, an emailed link "link-code"), and every call noted with who asked.
/// </summary>
internal sealed class FakeSignIn : ISignIn
{
    public sealed class Account
    {
        public Guid Id { get; } = Guid.NewGuid();
        public string Password { get; set; } = "";
        public bool Confirmed { get; set; }
        public List<TwoStepFactor> Factors { get; } = [];
    }

    public const string Breached = "password1234";
    public Dictionary<string, Account> Accounts { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<(string What, string Detail, SignInCall Call)> Calls { get; } = [];
    public Func<Guid, string, JsonObject, Task>? OnJoin { get; set; }
    public string Addresses => "forwarding";
    private readonly Dictionary<string, string> challenges = new(StringComparer.OrdinalIgnoreCase);

    public Account Add(string email, string password, bool confirmed = true) => Accounts[email] = new Account { Password = password, Confirmed = confirmed };

    private void Note(string what, string detail, SignInCall call)
    {
        lock (Calls) Calls.Add((what, detail, call));
    }

    private SignedIn Session(string email, string aal = "aal1")
    {
        var a = Accounts[email];
        return new SignedIn(ApiFactory.Token(a.Id, email, aal: aal), $"refresh-{a.Id}", DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 3600, 3600, a.Id, email, a.Factors.Any((f) => f.Verified));
    }

    private string EmailOf(string token) => Accounts.First((kv) => kv.Value.Id.ToString() == SignInTokens.Claim(token, "sub")).Key;

    public Task<SignedIn> PasswordAsync(string email, string password, SignInCall call, CancellationToken ct = default)
    {
        Note("password", email, call);
        if (!Accounts.TryGetValue(email, out var a) || a.Password != password) throw new SignInRefusedException("badLogin");
        if (!a.Confirmed) throw new SignInRefusedException("confirmFirst");
        return Task.FromResult(Session(email));
    }

    public async Task<SignedIn?> JoinAsync(string email, string password, JsonObject data, SignInCall call, CancellationToken ct = default)
    {
        Note("join", data.ToJsonString(), call);
        if (Accounts.TryGetValue(email, out var a) && a.Confirmed) throw new SignInRefusedException("emailTaken");
        if (password == Breached) throw new SignInRefusedException("breached");
        if (call.CodeChallenge is { } c) challenges[email] = c;
        if (a is null)
        {
            a = Accounts[email] = new Account { Password = password };
            if (OnJoin is not null) await OnJoin(a.Id, email, data);
        }
        return null;
    }

    public Task<SignedIn> VerifyCodeAsync(string email, string code, bool forgotten, SignInCall call, CancellationToken ct = default)
    {
        Note(forgotten ? "verify-reset" : "verify-join", email, call);
        if (!Accounts.TryGetValue(email, out var a) || code != (forgotten ? "654321" : "123456")) throw new SignInRefusedException("badCode");
        a.Confirmed = true;
        return Task.FromResult(Session(email));
    }

    public Task ResendAsync(string email, SignInCall call, CancellationToken ct = default)
    {
        Note("resend", email, call);
        return Task.CompletedTask;
    }

    public Task ForgotAsync(string email, SignInCall call, CancellationToken ct = default)
    {
        Note("forgot", email, call);
        if (call.CodeChallenge is { } c) challenges[email] = c;
        return Task.CompletedTask;
    }

    public Task<SignedIn> RefreshAsync(string refreshToken, SignInCall call, CancellationToken ct = default)
    {
        Note("refresh", refreshToken, call);
        var found = Accounts.FirstOrDefault((kv) => $"refresh-{kv.Value.Id}" == refreshToken);
        return found.Key is null ? throw new SignInRefusedException("signInAgain") : Task.FromResult(Session(found.Key));
    }

    public Task<SignedIn> ExchangeAsync(string code, string verifier, SignInCall call, CancellationToken ct = default)
    {
        Note("exchange", code, call);
        var email = challenges.FirstOrDefault((kv) => kv.Value == SignInTokens.Challenge(verifier)).Key;
        if (code != "link-code" || email is null) throw new SignInRefusedException("linkElsewhere");
        Accounts[email].Confirmed = true;
        return Task.FromResult(Session(email));
    }

    public Task SignOutAsync(string accessToken, SignInCall call, CancellationToken ct = default)
    {
        Note("signout", EmailOf(accessToken), call);
        return Task.CompletedTask;
    }

    public Task ChangePasswordAsync(string accessToken, string password, SignInCall call, CancellationToken ct = default)
    {
        var a = Accounts[EmailOf(accessToken)];
        if (password == Breached) throw new SignInRefusedException("breached");
        if (password == a.Password) throw new SignInRefusedException("samePassword");
        a.Password = password;
        Note("password-changed", EmailOf(accessToken), call);
        return Task.CompletedTask;
    }

    public Task ChangeEmailAsync(string accessToken, string email, SignInCall call, CancellationToken ct = default)
    {
        if (Accounts.ContainsKey(email)) throw new SignInRefusedException("emailTaken");
        Note("email", email, call);
        return Task.CompletedTask;
    }

    public Task<IReadOnlyList<TwoStepFactor>> FactorsAsync(string accessToken, SignInCall call, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<TwoStepFactor>>([.. Accounts[EmailOf(accessToken)].Factors]);

    public Task<TwoStepSetUp> SetUpTwoStepAsync(string accessToken, string issuer, string name, SignInCall call, CancellationToken ct = default)
    {
        Note("two-step-set-up", $"{issuer}|{name}", call);
        var f = new TwoStepFactor(Guid.NewGuid().ToString(), false);
        Accounts[EmailOf(accessToken)].Factors.Add(f);
        return Task.FromResult(new TwoStepSetUp(f.Id, AuthWords.TwoStepQr("""data:image/svg+xml;utf-8,<svg fill="#000"/>"""), "JBSWY3DPEHPK3PXP"));
    }

    public Task RemoveFactorAsync(string accessToken, string factorId, SignInCall call, CancellationToken ct = default)
    {
        Note("two-step-removed", factorId, call);
        Accounts[EmailOf(accessToken)].Factors.RemoveAll((f) => f.Id == factorId);
        return Task.CompletedTask;
    }

    public Task<SignedIn> TwoStepAsync(string accessToken, string factorId, string code, SignInCall call, CancellationToken ct = default)
    {
        var email = EmailOf(accessToken);
        var factors = Accounts[email].Factors;
        var i = factors.FindIndex((f) => f.Id == factorId);
        if (i < 0) throw new SignInRefusedException("totpSignInAgain");
        if (code != "111111") throw new SignInRefusedException("totpWrong");
        factors[i] = factors[i] with { Verified = true };
        return Task.FromResult(Session(email, "aal2"));
    }
}

/// <summary>Supabase Auth, as a test wants it to answer: each request kept, each answer given in turn.</summary>
internal sealed class FakeGoTrue : HttpMessageHandler
{
    public List<(HttpRequestMessage Request, string Body)> Asked { get; } = [];
    public Queue<Func<HttpResponseMessage>> Answers { get; } = new();

    public void Answer(HttpStatusCode status, string json, string? errorCode = null) => Answers.Enqueue(() =>
    {
        var res = new HttpResponseMessage(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        if (errorCode is not null) res.Headers.Add("X-Sb-Error-Code", errorCode);
        return res;
    });

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Asked.Add((request, request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken)));
        return Answers.Count > 0 ? Answers.Dequeue()() : throw new HttpRequestException("Supabase is down");
    }
}

/// <summary>Signing in through /api/auth: the website's cookies, an app's tokens, joining, a forgotten password, two-step sign-in, the published keys.</summary>
[Collection("api")]
public sealed class AuthTests(ApiFactory api)
{
    private const string Site = "https://tyrebiter.com.au";
    private static readonly string[] SessionCookies = ["tb_access", "tb_refresh", "tb_in", "tb_pkce"];

    /// <summary>A client that keeps no cookies of its own: each test sends exactly the cookies a browser would.</summary>
    private static readonly WebApplicationFactoryClientOptions NoJar = new() { HandleCookies = false };
    private static int networks;

    private static string Network() => $"198.51.100.{Interlocked.Increment(ref networks) % 250 + 1}";

    private static string NewEmail() => $"auth-{Guid.NewGuid():N}@example.com";

    private WebApplicationFactory<Program> Host(FakeSignIn fake) => api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<ISignIn>(fake)));

    private static HttpRequestMessage Post(string path, JsonObject body, string ip, string? origin = null, string? cookies = null, string? token = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        if (origin is not null) req.Headers.Add("Origin", origin);
        if (cookies is not null) req.Headers.Add("Cookie", cookies);
        if (token is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
        return req;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static List<string> SetCookies(HttpResponseMessage res) => res.Headers.TryGetValues("Set-Cookie", out var v) ? [.. v] : [];

    private static string? CookieHeader(HttpResponseMessage res, string name) => SetCookies(res).FirstOrDefault((c) => c.StartsWith(name + "=", StringComparison.Ordinal));

    private static string CookieValue(HttpResponseMessage res, string name) => CookieHeader(res, name)!.Split(';')[0][(name.Length + 1)..];

    /// <summary>The cookies a browser would send back to /api/auth after this answer.</summary>
    private static string Jar(HttpResponseMessage res) => string.Join("; ", SessionCookies
        .Where((n) => CookieHeader(res, n) is { } h && !h.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase)).Select((n) => $"{n}={CookieValue(res, n)}"));

    private async Task MemberRowAsync(Guid id, string email, JsonObject? meta = null) =>
        await api.Database.RunAsync("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb)", id, email, (meta ?? []).ToJsonString());

    [Fact]
    public async Task AnAppSignsInAndKeepsTheTokens()
    {
        var fake = new FakeSignIn();
        var email = NewEmail();
        var account = fake.Add(email, "a long password");
        await MemberRowAsync(account.Id, email);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();

        // nothing typed, the wrong password, then the right one
        var empty = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = " ", ["password"] = "" }, ip));
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        Assert.Equal(AuthWords.Word("enterBoth"), (string?)(await Json(empty))["error"]);
        var wrong = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = email, ["password"] = "not it at all" }, ip));
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal("That email and password don't match. Try again or reset your password.", (string?)(await Json(wrong))["error"]);
        var ok = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = $"  {email.ToUpperInvariant()} ", ["password"] = "a long password" }, ip));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var body = await Json(ok);
        Assert.Equal(account.Id.ToString(), (string?)body["user"]!["id"]);
        Assert.False((bool)body["twoStep"]!);
        Assert.Equal("bearer", (string?)body["session"]!["token_type"]);
        Assert.Empty(SetCookies(ok));
        Assert.True(ok.Headers.CacheControl is { NoStore: true, Private: true });
        // the provider heard the member's own address (Supabase counts its limits per person, not per API)
        Assert.All(fake.Calls, (c) => Assert.Equal(ip, c.Call.Ip));

        // the token works on the API, and a refresh gives a new session
        var me = new HttpRequestMessage(HttpMethod.Get, "/api/me");
        me.Headers.Authorization = new AuthenticationHeaderValue("Bearer", (string)body["session"]!["access_token"]!);
        Assert.Equal(account.Id.ToString(), (string?)(await Json(await client.SendAsync(me)))["user"]?["id"]);
        var fresh = await client.SendAsync(Post("/api/auth/refresh", new JsonObject { ["refresh_token"] = (string)body["session"]!["refresh_token"]! }, ip));
        Assert.Equal(HttpStatusCode.OK, fresh.StatusCode);
        Assert.NotNull((await Json(fresh))["session"]!["access_token"]);
        var stale = await client.SendAsync(Post("/api/auth/refresh", new JsonObject { ["refresh_token"] = "refresh-nobody" }, ip));
        Assert.Equal(HttpStatusCode.Unauthorized, stale.StatusCode);
        Assert.Equal("signed_out", (string?)(await Json(stale))["code"]);

        // signing out ends the session at the provider too
        var signedOut = await client.SendAsync(Post("/api/auth/signout", [], ip, token: (string)body["session"]!["access_token"]!));
        Assert.Equal(HttpStatusCode.OK, signedOut.StatusCode);
        Assert.Contains(fake.Calls, (c) => c.What == "signout" && c.Detail == email);
    }

    [Fact]
    public async Task TheWebsiteKeepsTheSessionInCookiesItCantRead()
    {
        var fake = new FakeSignIn();
        var email = NewEmail();
        var account = fake.Add(email, "a long password");
        await MemberRowAsync(account.Id, email);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();

        var ok = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = email, ["password"] = "a long password" }, ip, origin: Site));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var body = await Json(ok);
        Assert.Null(body["session"]);
        Assert.DoesNotContain("refresh-", await ok.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        var access = CookieHeader(ok, "tb_access")!;
        Assert.Contains("httponly", access, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", access, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/;", access + ";", StringComparison.OrdinalIgnoreCase);
        Assert.Contains("max-age=3600", access, StringComparison.OrdinalIgnoreCase);
        var refresh = CookieHeader(ok, "tb_refresh")!;
        Assert.Contains("httponly", refresh, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", refresh, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/api/auth", refresh, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("httponly", CookieHeader(ok, "tb_in")!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("1", CookieValue(ok, "tb_in"));

        // the cookie signs the website's requests in
        var me = new HttpRequestMessage(HttpMethod.Get, "/api/me");
        me.Headers.Add("Cookie", $"tb_access={CookieValue(ok, "tb_access")}");
        Assert.Equal(account.Id.ToString(), (string?)(await Json(await client.SendAsync(me)))["user"]?["id"]);

        // a change made with the cookie from another website is refused; from ours it goes ahead
        var jar = Jar(ok);
        var forged = await client.SendAsync(Post("/api/watch", new JsonObject { ["lotId"] = 1 }, ip, origin: "https://evil.example", cookies: jar));
        Assert.Equal(HttpStatusCode.Forbidden, forged.StatusCode);
        Assert.Equal("This request didn't come from the Tyrebiter site.", (string?)(await Json(forged))["error"]);
        var sneaky = Post("/api/watch", new JsonObject { ["lotId"] = 1 }, ip, cookies: jar);
        sneaky.Headers.Add("Sec-Fetch-Site", "cross-site");
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(sneaky)).StatusCode);
        Assert.NotEqual(HttpStatusCode.Forbidden, (await client.SendAsync(Post("/api/watch", new JsonObject { ["lotId"] = 1 }, ip, origin: Site, cookies: jar))).StatusCode);

        // staying signed in: tb_refresh gives new cookies, never the tokens
        var fresh = await client.SendAsync(Post("/api/auth/refresh", [], ip, origin: Site, cookies: jar));
        Assert.Equal(HttpStatusCode.OK, fresh.StatusCode);
        Assert.Null((await Json(fresh))["session"]);
        Assert.NotNull(CookieHeader(fresh, "tb_access"));
        var none = await client.SendAsync(Post("/api/auth/refresh", [], ip, origin: Site));
        Assert.Equal(HttpStatusCode.Unauthorized, none.StatusCode);

        // signing out: ended at the provider, every cookie cleared
        var bye = await client.SendAsync(Post("/api/auth/signout", [], ip, origin: Site, cookies: jar));
        Assert.Equal(HttpStatusCode.OK, bye.StatusCode);
        Assert.Contains(fake.Calls, (c) => c.What == "signout" && c.Detail == email);
        foreach (var name in new[] { "tb_access", "tb_refresh", "tb_in" })
            Assert.Contains("expires=Thu, 01 Jan 1970", CookieHeader(bye, name)!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task AnotherWebsiteCantSignAnyoneIn()
    {
        var fake = new FakeSignIn();
        var email = NewEmail();
        fake.Add(email, "a long password");
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();
        var body = new JsonObject { ["email"] = email, ["password"] = "a long password" };
        foreach (var origin in new[] { "https://evil.example", "null", "https://tyrebiter.com.au.evil.example", "http://tyrebiter.com.au:8080" })
        {
            var res = await client.SendAsync(Post("/api/auth/signin", body, ip, origin: origin));
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            Assert.Empty(SetCookies(res));
        }
        var framed = Post("/api/auth/signin", body, ip);
        framed.Headers.Add("Sec-Fetch-Site", "cross-site");
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(framed)).StatusCode);
        Assert.Empty(fake.Calls);
        // our own site, a page the person typed in, and an app
        var typed = Post("/api/auth/signin", body, ip);
        typed.Headers.Add("Sec-Fetch-Site", "none");
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(typed)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(Post("/api/auth/signin", body, ip, origin: "https://TYREBITER.com.au"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(Post("/api/auth/signin", body, ip))).StatusCode);
    }

    [Fact]
    public async Task JoiningWithTheCodeWeEmail()
    {
        var fake = new FakeSignIn();
        fake.OnJoin = (id, email, data) => MemberRowAsync(id, email, data);
        var code = $"rig-{Guid.NewGuid():N}"[..20];
        await api.Database.RunAsync("insert into creators (code, name, status) values ($1, 'Big Rig Dave', 'active')", code);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();
        var email = NewEmail();

        // each field says what's wrong, as the website's join form does
        var bad = await client.SendAsync(Post("/api/auth/join", new JsonObject { ["email"] = "tia", ["password"] = "short", ["creator"] = "Big Rig!", ["terms"] = "true" }, ip));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var errors = (await Json(bad))["errors"]!.AsObject();
        Assert.Equal(["creator", "email", "password", "terms"], errors.Select((kv) => kv.Key).Order(StringComparer.Ordinal));
        Assert.Equal("Tick the box to confirm you’re 18 or over and agree to the terms.", (string?)errors["terms"]);
        Assert.Empty(fake.Calls);

        // joining: a code is emailed, the creator's code kept with the sign-in, the link tied to this browser
        var joined = await client.SendAsync(Post("/api/auth/join", new JsonObject { ["email"] = email, ["password"] = "a long password", ["creator"] = $" @{code.ToUpperInvariant()} ", ["terms"] = true }, ip, origin: Site));
        Assert.Equal(HttpStatusCode.OK, joined.StatusCode);
        Assert.True((bool)(await Json(joined))["confirm"]!);
        var join = Assert.Single(fake.Calls, (c) => c.What == "join");
        Assert.Equal($$"""{"creator_code":"{{code}}"}""", join.Detail);
        Assert.Equal($"{Site}/auth/callback?next=/join", join.Call.RedirectTo);
        Assert.Equal(SignInTokens.Challenge(CookieValue(joined, "tb_pkce")), join.Call.CodeChallenge);
        Assert.Contains("path=/api/auth", CookieHeader(joined, "tb_pkce")!, StringComparison.OrdinalIgnoreCase);

        // signing in before confirming says what to do
        var early = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = email, ["password"] = "a long password" }, ip));
        Assert.Equal(HttpStatusCode.Forbidden, early.StatusCode);
        Assert.Equal("confirm_email", (string?)(await Json(early))["code"]);

        // a new code, then the code: a short one, a wrong one, the right one
        var again = await client.SendAsync(Post("/api/auth/join/resend", new JsonObject { ["email"] = email }, ip));
        Assert.Equal("New code sent.", (string?)(await Json(again))["message"]);
        Assert.Equal($"{Site}/auth/callback?next=/join", Assert.Single(fake.Calls, (c) => c.What == "resend").Call.RedirectTo);
        Assert.Equal("Enter all 6 digits.", (string?)(await Json(await client.SendAsync(Post("/api/auth/join/verify", new JsonObject { ["email"] = email, ["code"] = "12 34" }, ip))))["error"]);
        var wrongCode = await client.SendAsync(Post("/api/auth/join/verify", new JsonObject { ["email"] = email, ["code"] = "000000" }, ip));
        Assert.Equal("That code doesn't match or has expired. Check your email or send a new one.", (string?)(await Json(wrongCode))["error"]);
        var opened = await client.SendAsync(Post("/api/auth/join/verify", new JsonObject { ["email"] = email, ["code"] = "123 456" }, ip));
        Assert.Equal(HttpStatusCode.OK, opened.StatusCode);
        var id = fake.Accounts[email].Id;
        Assert.NotNull((await Json(opened))["session"]);

        // the Terms they ticked are recorded, and they're counted for the creator whose code they typed
        Assert.Equal(await api.Database.RunAsync("select coalesce(nullif((select value->>'buyer_version' from settings where key = 'terms'), ''), 'unversioned')"),
            await api.Database.RunAsync("select terms_version from profiles where id = $1", id));
        Assert.Equal(code, await api.Database.RunAsync("select c.code from creator_referrals r join creators c on c.id = r.creator_id where r.member_id = $1", id));

        // the same email again, and a password from a data breach
        var taken = await client.SendAsync(Post("/api/auth/join", new JsonObject { ["email"] = email, ["password"] = "another long one", ["terms"] = true }, ip));
        Assert.Equal("That email already has an account. Sign in instead.", (string?)(await Json(taken))["errors"]!["email"]);
        var breached = await client.SendAsync(Post("/api/auth/join", new JsonObject { ["email"] = NewEmail(), ["password"] = FakeSignIn.Breached, ["terms"] = true }, ip));
        Assert.Equal(AuthWords.Word("breached"), (string?)(await Json(breached))["errors"]!["password"]);
    }

    [Fact]
    public async Task TheLinkInTheEmailFinishesInTheBrowserThatAsked()
    {
        var fake = new FakeSignIn();
        fake.OnJoin = (id, email, data) => MemberRowAsync(id, email, data);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();
        var email = NewEmail();
        var joined = await client.SendAsync(Post("/api/auth/join", new JsonObject { ["email"] = email, ["password"] = "a long password", ["terms"] = true }, ip, origin: Site));
        var jar = Jar(joined);

        // somewhere else (another browser, or an app): no verifier, so the link's code is no use
        var elsewhere = await client.SendAsync(Post("/api/auth/callback", new JsonObject { ["code"] = "link-code", ["next"] = "/join" }, ip, origin: Site));
        Assert.Equal(HttpStatusCode.BadRequest, elsewhere.StatusCode);
        Assert.Equal("link_elsewhere", (string?)(await Json(elsewhere))["code"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(Post("/api/auth/callback", new JsonObject { ["code"] = "link-code" }, ip, cookies: jar))).StatusCode);

        // the browser that asked: signed in, the account opened, the verifier gone
        var done = await client.SendAsync(Post("/api/auth/callback", new JsonObject { ["code"] = "link-code", ["next"] = "/join" }, ip, origin: Site, cookies: jar));
        Assert.Equal(HttpStatusCode.OK, done.StatusCode);
        Assert.NotNull(CookieHeader(done, "tb_access"));
        Assert.Contains("expires=Thu, 01 Jan 1970", CookieHeader(done, "tb_pkce")!, StringComparison.OrdinalIgnoreCase);
        Assert.NotNull(await api.Database.RunAsync("select terms_version from profiles where id = $1", fake.Accounts[email].Id));
    }

    [Fact]
    public async Task AForgottenPassword()
    {
        var fake = new FakeSignIn();
        var email = NewEmail();
        var account = fake.Add(email, "the old password");
        await MemberRowAsync(account.Id, email);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();

        // said the same whether or not there's an account
        foreach (var who in new[] { email, NewEmail() })
        {
            var sent = await client.SendAsync(Post("/api/auth/forgot", new JsonObject { ["email"] = who }, ip));
            Assert.Equal($"If an account exists for {who}, we've emailed a code to reset your password.", (string?)(await Json(sent))["message"]);
        }
        Assert.Equal($"{Site}/auth/callback?next=/reset", fake.Calls.First((c) => c.What == "forgot").Call.RedirectTo);
        Assert.Equal("Enter a valid email.", (string?)(await Json(await client.SendAsync(Post("/api/auth/forgot", new JsonObject { ["email"] = "nope" }, ip))))["error"]);

        // the code signs them in to choose a new password
        var reset = await client.SendAsync(Post("/api/auth/forgot/verify", new JsonObject { ["email"] = email, ["code"] = "654321" }, ip));
        var body = await Json(reset);
        Assert.True((bool)body["reset"]!);
        var token = (string)body["session"]!["access_token"]!;
        Assert.Equal("Use at least 10 characters.", (string?)(await Json(await client.SendAsync(Post("/api/auth/password", new JsonObject { ["password"] = "short" }, ip, token: token))))["error"]);
        Assert.Equal(AuthWords.Word("breached"), (string?)(await Json(await client.SendAsync(Post("/api/auth/password", new JsonObject { ["password"] = FakeSignIn.Breached }, ip, token: token))))["error"]);
        Assert.Equal("That's the password you have now. Choose a different one.",
            (string?)(await Json(await client.SendAsync(Post("/api/auth/password", new JsonObject { ["password"] = "the old password" }, ip, token: token))))["error"]);
        var changed = await client.SendAsync(Post("/api/auth/password", new JsonObject { ["password"] = "a brand new password" }, ip, token: token));
        Assert.Equal("Password changed.", (string?)(await Json(changed))["message"]);
        Assert.Equal("a brand new password", account.Password);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(Post("/api/auth/password", new JsonObject { ["password"] = "a brand new password" }, ip))).StatusCode);

        // a new email: confirmed by links to both addresses; one that's taken is refused
        var to = NewEmail();
        var moved = await client.SendAsync(Post("/api/auth/email", new JsonObject { ["email"] = to }, ip, token: token));
        Assert.Equal($"Check {to} (and {email}) for a confirmation link.", (string?)(await Json(moved))["message"]);
        Assert.Equal($"{Site}/auth/callback?next=/account", Assert.Single(fake.Calls, (c) => c.What == "email").Call.RedirectTo);
        fake.Add(to, "x");
        Assert.Equal("That email is already used by another account.", (string?)(await Json(await client.SendAsync(Post("/api/auth/email", new JsonObject { ["email"] = to }, ip, token: token))))["error"]);
    }

    [Fact]
    public async Task TwoStepSignInIsForAdmins()
    {
        var fake = new FakeSignIn();
        var member = NewEmail();
        var admin = NewEmail();
        var m = fake.Add(member, "a long password");
        var a = fake.Add(admin, "a long password");
        await MemberRowAsync(m.Id, member);
        await MemberRowAsync(a.Id, admin);
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", a.Id);
        using var host = Host(fake);
        var client = host.CreateClient(NoJar);
        var ip = Network();

        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "start" }, ip, token: ApiFactory.Token(m.Id, member)))).StatusCode);

        // setting it up: a half-finished one is cleared, the QR code encoded for the page
        var token = ApiFactory.Token(a.Id, admin);
        a.Factors.Add(new TwoStepFactor("half-finished", false));
        var start = await Json(await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "start" }, ip, token: token)));
        Assert.Equal("data:image/svg+xml;charset=utf-8,%3Csvg%20fill%3D%22%23000%22%2F%3E", (string?)start["qr"]);
        Assert.Equal("JBSWY3DPEHPK3PXP", (string?)start["secret"]);
        Assert.Contains(fake.Calls, (c) => c.What == "two-step-removed" && c.Detail == "half-finished");
        Assert.StartsWith("Tyrebiter|Tyrebiter 20", Assert.Single(fake.Calls, (c) => c.What == "two-step-set-up").Detail, StringComparison.Ordinal);

        // the app's code: a short one, a wrong one, the right one (and the session passes two-step)
        Assert.Equal("Enter the 6-digit code from your authenticator app.", (string?)(await Json(await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "verify", ["code"] = "12" }, ip, token: token))))["error"]);
        var wrong = await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "verify", ["factorId"] = (string)start["factorId"]!, ["code"] = "999999" }, ip, token: token));
        Assert.Equal("That code didn't match. Codes change every 30 seconds: use the one showing now.", (string?)(await Json(wrong))["error"]);
        var passed = await Json(await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "verify", ["code"] = "111 111" }, ip, token: token)));
        Assert.False((bool)passed["twoStep"]!);
        var aal2 = (string)passed["session"]!["access_token"]!;
        Assert.Equal("aal2", SignInTokens.Claim(aal2, "aal"));

        // next time: it's set up, so the code comes after the password
        var state = new HttpRequestMessage(HttpMethod.Get, "/api/auth/two-step");
        state.Headers.Authorization = new AuthenticationHeaderValue("Bearer", aal2);
        var s = await Json(await client.SendAsync(state));
        Assert.Equal("aal2", (string?)s["level"]);
        Assert.True((bool)s["ready"]!);
        Assert.True((bool)(await Json(await client.SendAsync(Post("/api/auth/two-step", new JsonObject { ["op"] = "start" }, ip, token: token))))["ready"]!);
        Assert.True((bool)(await Json(await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = admin, ["password"] = "a long password" }, ip))))["twoStep"]!);
    }

    [Fact]
    public async Task TokensSignedWithThePublishedKeys()
    {
        var id = Guid.NewGuid();
        await MemberRowAsync(id, "keys@example.com");
        var client = api.CreateClient(NoJar);
        async Task<string?> Me(string token)
        {
            var req = new HttpRequestMessage(HttpMethod.Get, "/api/me");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            return (string?)(await Json(await client.SendAsync(req)))["user"]?["id"];
        }
        // Supabase's signing key now (ES256, published), and the legacy shared secret
        Assert.Equal(id.ToString(), await Me(ApiFactory.KeyToken(id, ApiFactory.SigningKey)));
        Assert.Equal(id.ToString(), await Me(ApiFactory.Token(id)));
        // a key that isn't published, a published key's name on someone else's key, a secret that isn't ours
        using var other = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        Assert.Null(await Me(ApiFactory.KeyToken(id, other, "someone-else")));
        Assert.Null(await Me(ApiFactory.KeyToken(id, other)));
        Assert.Null(await Me(ApiFactory.Token(id, secret: new string('x', 48))));
    }

    [Fact]
    public async Task SupabaseAuthIsCalledTheWaySupabaseJsCallsIt()
    {
        var gotrue = new FakeGoTrue();
        var signIn = new SupabaseSignIn(new HttpClient(gotrue), "https://proj.supabase.co/", "sb_secret_testkey", NullLogger<SupabaseSignIn>.Instance);
        var call = new SignInCall("203.0.113.7");
        var user = Guid.NewGuid();
        var session = $$$"""{"access_token":"{{{ApiFactory.Token(user, "tia@example.com")}}}","token_type":"bearer","expires_in":3600,"expires_at":1900000000,"refresh_token":"r1","user":{"id":"{{{user}}}","email":"tia@example.com","factors":[{"id":"f1","status":"verified","factor_type":"totp"}]}}""";

        gotrue.Answer(HttpStatusCode.OK, session);
        var s = await signIn.PasswordAsync("tia@example.com", "a long password", call);
        Assert.Equal((user, "tia@example.com", "r1", 1900000000L, true), (s.UserId, s.Email, s.RefreshToken, s.ExpiresAt, s.TwoStepReady));
        var (req, body) = gotrue.Asked[^1];
        Assert.Equal("https://proj.supabase.co/auth/v1/token?grant_type=password", req.RequestUri!.ToString());
        Assert.Equal("sb_secret_testkey", req.Headers.GetValues("apikey").Single());
        Assert.Null(req.Headers.Authorization);
        Assert.Equal("203.0.113.7", req.Headers.GetValues("Sb-Forwarded-For").Single());
        Assert.Equal("2024-01-01", req.Headers.GetValues("X-Supabase-Api-Version").Single());
        Assert.Equal("""{"email":"tia@example.com","password":"a long password"}""", body);
        Assert.Equal("forwarding", signIn.Addresses);

        // joining: the link's address and its PKCE challenge; a confirmed email gets a made-up account with no identities
        gotrue.Answer(HttpStatusCode.OK, """{"id":"x","email":"tia@example.com","identities":[{"id":"i"}]}""");
        Assert.Null(await signIn.JoinAsync("tia@example.com", "a long password", new JsonObject { ["creator_code"] = "big-rig" }, call with { RedirectTo = "https://tyrebiter.com.au/auth/callback?next=/join", CodeChallenge = "ch" }));
        (req, body) = gotrue.Asked[^1];
        Assert.Equal("https://proj.supabase.co/auth/v1/signup?redirect_to=https%3A%2F%2Ftyrebiter.com.au%2Fauth%2Fcallback%3Fnext%3D%2Fjoin", req.RequestUri!.AbsoluteUri);
        Assert.Equal("""{"email":"tia@example.com","password":"a long password","data":{"creator_code":"big-rig"},"code_challenge":"ch","code_challenge_method":"s256"}""", body);
        gotrue.Answer(HttpStatusCode.OK, """{"id":"x","email":"tia@example.com","identities":[]}""");
        Assert.Equal("emailTaken", (await Assert.ThrowsAsync<SignInRefusedException>(() => signIn.JoinAsync("tia@example.com", "a long password", [], call))).Reason);
        gotrue.Answer(HttpStatusCode.OK, session);
        Assert.NotNull(await signIn.JoinAsync("new@example.com", "a long password", [], call));

        // the codes, a refresh, the member's own token on their own calls
        gotrue.Answer(HttpStatusCode.OK, session);
        await signIn.VerifyCodeAsync("tia@example.com", "123456", forgotten: true, call);
        Assert.Equal(("https://proj.supabase.co/auth/v1/verify", """{"type":"recovery","email":"tia@example.com","token":"123456"}"""), (gotrue.Asked[^1].Request.RequestUri!.ToString(), gotrue.Asked[^1].Body));
        gotrue.Answer(HttpStatusCode.OK, "{}");
        await signIn.ChangePasswordAsync("member-token", "a new password", call);
        (req, body) = gotrue.Asked[^1];
        Assert.Equal((HttpMethod.Put, "https://proj.supabase.co/auth/v1/user", "Bearer member-token", """{"password":"a new password"}"""), (req.Method, req.RequestUri!.ToString(), req.Headers.Authorization!.ToString(), body));
        gotrue.Answer(HttpStatusCode.OK, """{"id":"fac","type":"totp","totp":{"qr_code":"data:image/svg+xml;utf-8,<svg/>","secret":"S","uri":"otpauth://x"}}""");
        var set = await signIn.SetUpTwoStepAsync("member-token", "Tyrebiter", "Tyrebiter 2026-12-17", call);
        Assert.Equal(("fac", "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E", "S"), (set.FactorId, set.Qr, set.Secret));
        gotrue.Answer(HttpStatusCode.OK, """{"id":"chal","type":"totp"}""");
        gotrue.Answer(HttpStatusCode.OK, session);
        await signIn.TwoStepAsync("member-token", "fac", "111111", call);
        Assert.Equal(("https://proj.supabase.co/auth/v1/factors/fac/verify", """{"challenge_id":"chal","code":"111111"}"""), (gotrue.Asked[^1].Request.RequestUri!.ToString(), gotrue.Asked[^1].Body));
        gotrue.Answer(HttpStatusCode.Unauthorized, """{"code":"session_not_found","msg":"Session not found"}""");
        await signIn.SignOutAsync("member-token", call);

        // a legacy key is a token itself, sent as supabase-js sends it (and can't forward addresses)
        var legacyKey = "legacy-service-role-key";
        var legacy = new SupabaseSignIn(new HttpClient(gotrue), "https://proj.supabase.co", legacyKey, NullLogger<SupabaseSignIn>.Instance);
        gotrue.Answer(HttpStatusCode.OK, "{}");
        await legacy.ResendAsync("tia@example.com", call);
        Assert.Equal($"Bearer {legacyKey}", gotrue.Asked[^1].Request.Headers.Authorization!.ToString());
        Assert.Equal("shared", legacy.Addresses);

        // Supabase down
        Assert.Equal("down", (await Assert.ThrowsAsync<SignInRefusedException>(() => signIn.RefreshAsync("r1", call))).Reason);
    }

    [Theory]
    [InlineData(400, null, """{"code":"invalid_credentials","msg":"Invalid login credentials"}""", "badLogin")]
    [InlineData(400, null, """{"code":400,"error_code":"invalid_credentials","msg":"Invalid login credentials"}""", "badLogin")]
    [InlineData(400, null, """{"error":"invalid_grant","error_description":"Invalid login credentials"}""", "badLogin")]
    [InlineData(400, "email_not_confirmed", """{"msg":"Email not confirmed"}""", "confirmFirst")]
    [InlineData(400, null, """{"error":"invalid_grant","error_description":"Email not confirmed"}""", "confirmFirst")]
    [InlineData(422, null, """{"code":"weak_password","msg":"Password is known to be weak","weak_password":{"reasons":["pwned"]}}""", "breached")]
    [InlineData(422, null, """{"code":"weak_password","msg":"Password should be at least 10 characters.","weak_password":{"reasons":["length"]}}""", "shortPassword")]
    [InlineData(422, null, """{"code":"user_already_exists","msg":"User already registered"}""", "emailTaken")]
    [InlineData(422, null, """{"code":"email_exists","msg":"A user with this email address has already been registered"}""", "emailTaken")]
    [InlineData(403, null, """{"code":"otp_expired","msg":"Token has expired or is invalid"}""", "badCode")]
    [InlineData(401, null, """{"code":403,"msg":"Token has expired or is invalid"}""", "badCode")]
    [InlineData(429, null, """{"code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 52 seconds."}""", "tooMany")]
    [InlineData(429, null, "", "tooMany")]
    [InlineData(400, null, """{"code":"refresh_token_already_used","msg":"Invalid Refresh Token: Already Used"}""", "signInAgain")]
    [InlineData(400, null, """{"error":"invalid_grant","error_description":"Invalid Refresh Token: Refresh Token Not Found"}""", "signInAgain")]
    [InlineData(422, null, """{"code":"same_password","msg":"New password should be different from the old password."}""", "samePassword")]
    [InlineData(400, null, """{"code":"email_address_invalid","msg":"Email address \"x@y\" is invalid"}""", "badEmail")]
    [InlineData(400, null, """{"code":"validation_failed","msg":"Unable to validate email address: invalid format"}""", "badEmail")]
    [InlineData(400, null, """{"code":"reauthentication_needed","msg":"Password update requires reauthentication"}""", "signInFresh")]
    [InlineData(422, null, """{"code":"mfa_verification_failed","msg":"Invalid TOTP code entered"}""", "totpWrong")]
    [InlineData(422, null, """{"msg":"Invalid TOTP code entered"}""", "totpWrong")]
    [InlineData(404, null, """{"code":"flow_state_not_found","msg":"invalid flow state, no valid flow state found"}""", "linkElsewhere")]
    [InlineData(500, null, """{"code":"unexpected_failure","msg":"Unexpected failure"}""", "down")]
    [InlineData(502, null, "<html>Bad gateway</html>", "down")]
    public async Task SupabaseRefusalsInOurWords(int status, string? header, string json, string reason)
    {
        var gotrue = new FakeGoTrue();
        gotrue.Answer((HttpStatusCode)status, json, header);
        var signIn = new SupabaseSignIn(new HttpClient(gotrue), "https://proj.supabase.co", "sb_secret_testkey", NullLogger<SupabaseSignIn>.Instance);
        var e = await Assert.ThrowsAsync<SignInRefusedException>(() => signIn.PasswordAsync("tia@example.com", "x", new SignInCall("")));
        Assert.Equal(reason, e.Reason);
        Assert.NotEmpty(AuthWords.Word(e.Reason));
        Assert.False(gotrue.Asked[0].Request.Headers.Contains("Sb-Forwarded-For"));
    }

    [Fact]
    public async Task WithoutASignInServiceItSaysSo()
    {
        var client = api.CreateClient(NoJar);
        var res = await client.SendAsync(Post("/api/auth/signin", new JsonObject { ["email"] = NewEmail(), ["password"] = "a long password" }, Network()));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Equal("Signing in isn't working right now. Try again in a minute.", (string?)(await Json(res))["error"]);
    }
}
