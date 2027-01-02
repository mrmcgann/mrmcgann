using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The little of CBOR a passkey's answer needs (RFC 8949): numbers, byte and text strings, maps.</summary>
internal static class Cbor
{
    private static byte[] Head(int major, ulong n) => n switch
    {
        < 24 => [(byte)((major << 5) | (int)n)],
        < 256 => [(byte)((major << 5) | 24), (byte)n],
        < 65536 => [(byte)((major << 5) | 25), (byte)(n >> 8), (byte)n],
        _ => throw new ArgumentOutOfRangeException(nameof(n)),
    };

    public static byte[] Int(long v) => v >= 0 ? Head(0, (ulong)v) : Head(1, (ulong)(-1 - v));

    public static byte[] Bytes(byte[] b) => [.. Head(2, (ulong)b.Length), .. b];

    public static byte[] Text(string s) => [.. Head(3, (ulong)Encoding.UTF8.GetByteCount(s)), .. Encoding.UTF8.GetBytes(s)];

    public static byte[] Map(params (byte[] Key, byte[] Value)[] pairs) => [.. Head(5, (ulong)pairs.Length), .. pairs.SelectMany((p) => p.Key.Concat(p.Value))];
}

/// <summary>
/// A passkey made here, as a phone or a security key makes one (WebAuthn level 3: an ES256 key, "none" attestation,
/// the member verified), so the tests can add one and log in with it.
/// </summary>
internal sealed class SoftPasskey : IDisposable
{
    private readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private uint count;

    public byte[] Id { get; } = RandomNumberGenerator.GetBytes(16);

    public string? UserHandle { get; private set; }

    public static string B64(byte[] b) => SignInCodes.Base64Url(b);

    private static byte[] ClientData(string type, JsonObject options, string origin) =>
        Encoding.UTF8.GetBytes(new JsonObject { ["type"] = type, ["challenge"] = options["challenge"]!.ToString(), ["origin"] = origin, ["crossOrigin"] = false }.ToJsonString());

    private static byte[] Count(uint n) => [(byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n];

    /// <summary>navigator.credentials.create(): the new passkey, as PublicKeyCredential.toJSON() gives it.</summary>
    public JsonObject Create(JsonObject options, string origin)
    {
        UserHandle = options["user"]!["id"]!.ToString();
        var q = key.ExportParameters(false).Q;
        var cose = Cbor.Map((Cbor.Int(1), Cbor.Int(2)), (Cbor.Int(3), Cbor.Int(-7)), (Cbor.Int(-1), Cbor.Int(1)), (Cbor.Int(-2), Cbor.Bytes(q.X!)), (Cbor.Int(-3), Cbor.Bytes(q.Y!)));
        // the site's hash, then user present + verified + a key attached, the count, no AAGUID, the key's id and the key
        byte[] auth = [.. SHA256.HashData(Encoding.UTF8.GetBytes(options["rp"]!["id"]!.ToString())), 0x45, .. Count(0), .. new byte[16], 0, (byte)Id.Length, .. Id, .. cose];
        var attestation = Cbor.Map((Cbor.Text("fmt"), Cbor.Text("none")), (Cbor.Text("attStmt"), Cbor.Map()), (Cbor.Text("authData"), Cbor.Bytes(auth)));
        return new JsonObject
        {
            ["id"] = B64(Id), ["rawId"] = B64(Id), ["type"] = "public-key", ["authenticatorAttachment"] = "platform", ["clientExtensionResults"] = new JsonObject(),
            ["response"] = new JsonObject
            {
                ["clientDataJSON"] = B64(ClientData("webauthn.create", options, origin)), ["attestationObject"] = B64(attestation), ["transports"] = new JsonArray("internal", "hybrid"),
            },
        };
    }

    /// <summary>navigator.credentials.get(): the passkey signing the site's challenge (or, when told, a signature that's wrong).</summary>
    public JsonObject Get(JsonObject options, string origin, bool wrong = false)
    {
        count++;
        byte[] auth = [.. SHA256.HashData(Encoding.UTF8.GetBytes(options["rpId"]!.ToString())), 0x05, .. Count(count)];
        var client = ClientData("webauthn.get", options, origin);
        byte[] signed = [.. auth, .. SHA256.HashData(client)];
        if (wrong) signed[^1] ^= 1;
        var signature = key.SignData(signed, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        return new JsonObject
        {
            ["id"] = B64(Id), ["rawId"] = B64(Id), ["type"] = "public-key", ["authenticatorAttachment"] = "platform", ["clientExtensionResults"] = new JsonObject(),
            ["response"] = new JsonObject
            {
                ["clientDataJSON"] = B64(client), ["authenticatorData"] = B64(auth), ["signature"] = B64(signature), ["userHandle"] = UserHandle,
            },
        };
    }

    public void Dispose() => key.Dispose();
}

/// <summary>
/// Codes to a member's mobile, as Twilio Verify would send them: each one's mobile and way (WhatsApp or a text message)
/// kept, 123456 the code that works, and WhatsApp on or off here as told (or refusing to send by WhatsApp).
/// </summary>
internal sealed class FakeMobileCheck(bool whatsApp, bool whatsAppDown = false) : IMobileCheck
{
    public List<(string Mobile, string Channel)> Sent { get; } = [];

    public bool WhatsApp => whatsApp;

    /// <summary>Whoever sends the codes isn't answering.</summary>
    public bool Gone { get; set; }

    public Task<bool> StartAsync(string mobile, string channel = CodeChannels.Sms)
    {
        if (Gone) throw MobileCheckException.Down();
        var by = channel == CodeChannels.WhatsApp && whatsApp ? CodeChannels.WhatsApp : CodeChannels.Sms;
        if (by == CodeChannels.WhatsApp && whatsAppDown) throw new MobileCheckException("We couldn't send a code to that number. Check it and try again.");
        lock (Sent) Sent.Add((mobile, by));
        return Task.FromResult(false);
    }

    public Task<bool> CheckAsync(string mobile, string code) => Task.FromResult(code == TestMobileCheck.Code);
}

/// <summary>
/// Our own sign-in, the reference site's way (Services/OwnSignIn.cs, migration 70), end to end against the test database: joining
/// with an emailed code, a new device's emailed code, the second steps (an authenticator app, text codes, recovery codes,
/// a passkey), refresh tokens traded and caught when one's used twice, a new password ending the other sessions, a
/// forgotten password that still asks for the second step, a new email, staff two-step, and the keys tokens are signed with.
/// </summary>
[Collection("api")]
public sealed partial class OwnSignInTests(ApiFactory api)
{
    private const string Password = "a-long-test-passphrase";
    private const string Origin = "https://tyrebiter.com.au";
    private const string AppAgent = "Tyrebiter/1.0 (iPhone; iOS 18.2)";
    private static readonly ECDsa Signing = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private static readonly string SigningPem = Signing.ExportPkcs8PrivateKeyPem();
    private static readonly string FactorKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private static int ips;

    private sealed record Member(string Email, string Device, Guid Id, string Access, string Refresh);

    /// <summary>
    /// The API with our own sign-in switched on (made-up keys), codes to a mobile in test mode (123456) or through the
    /// fake given, and emails kept here.
    /// </summary>
    private (WebApplicationFactory<Program> Host, FakeEmail Mail) Own(IMobileCheck? mobile = null, int evenMs = 0)
    {
        var mail = new FakeEmail();
        var host = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Auth:Provider", "own");
            b.UseSetting("Auth:SigningKey", SigningPem);
            b.UseSetting("Auth:FactorKey", FactorKey);
            b.UseSetting("Auth:BreachCheck", "off");
            b.UseSetting("Site:TestMode", "true");
            b.UseSetting("Security:EvenMs", $"{evenMs}");
            b.ConfigureTestServices((s) =>
            {
                s.AddSingleton<IEmail>(mail);
                if (mobile is not null) s.AddSingleton(mobile);
            });
        });
        mail.Settle = () => Assert.True(host.Services.GetRequiredService<Security.Evenly>().DoneAsync().Wait(TimeSpan.FromSeconds(30)), "what goes after an answer never went");
        return (host, mail);
    }

    /// <summary>Each test its own address, so the limits on one never touch another.</summary>
    private static string NewIp() => $"198.51.100.{(Interlocked.Increment(ref ips) % 250) + 1}";

    private static HttpRequestMessage Req(HttpMethod method, string path, JsonObject? body, string ip, string? device = null, string? token = null, string? origin = null, string? cookies = null)
    {
        var req = new HttpRequestMessage(method, path);
        if (body is not null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        req.Headers.TryAddWithoutValidation("Fastly-Client-IP", ip);
        req.Headers.TryAddWithoutValidation("User-Agent", origin is null ? AppAgent : "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15");
        if (device is not null) req.Headers.Add(Endpoints.AuthEndpoints.DeviceHeader, device);
        if (token is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (origin is not null) req.Headers.Add("Origin", origin);
        if (cookies is not null) req.Headers.Add("Cookie", cookies);
        return req;
    }

    private static Task<HttpResponseMessage> Post(HttpClient c, string path, JsonObject body, string ip, string? device = null, string? token = null) =>
        c.SendAsync(Req(HttpMethod.Post, path, body, ip, device, token));

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static string? Error(JsonObject o) => o["error"]?.ToString();

    /// <summary>The newest code emailed to someone, from the subject it starts ("123456 is your …").</summary>
    private static string CodeFor(FakeEmail mail, string to, string subjectHas)
    {
        lock (mail.Sent)
        {
            var m = mail.Sent.Last((s) => string.Equals(s.To, to, StringComparison.OrdinalIgnoreCase) && s.Subject.Contains(subjectHas, StringComparison.Ordinal));
            return Regex.Match(m.Subject, @"^\d+").Value;
        }
    }

    private static int Mails(FakeEmail mail, string to, string subjectHas)
    {
        lock (mail.Sent) return mail.Sent.Count((s) => string.Equals(s.To, to, StringComparison.OrdinalIgnoreCase) && s.Subject.Contains(subjectHas, StringComparison.Ordinal));
    }

    private static string Claim(string token, string name) => new JsonWebToken(token).TryGetPayloadValue<string>(name, out var v) ? v : "";

    private static Member SessionOf(JsonObject o, string email, string device) =>
        new(email, device, Guid.Parse(o["user"]!["id"]!.ToString()), o["session"]!["access_token"]!.ToString(), o["session"]!["refresh_token"]!.ToString());

    private static async Task<Member> JoinAsync(HttpClient c, FakeEmail mail, string ip)
    {
        var email = $"own-{Guid.NewGuid():N}@example.com";
        var device = SignInCodes.Token();
        var res = await Post(c, "/api/auth/join", new JsonObject { ["email"] = email, ["password"] = Password, ["terms"] = true }, ip, device);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True((bool)(await Json(res))["confirm"]!);
        res = await Post(c, "/api/auth/join/verify", new JsonObject { ["email"] = email, ["code"] = CodeFor(mail, email, "is your Tyrebiter code") }, ip, device);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return SessionOf(await Json(res), email, device);
    }

    private static async Task<JsonObject> SignInAsync(HttpClient c, string email, string ip, string device, string password = Password)
    {
        var res = await Post(c, "/api/auth/signin", new JsonObject { ["email"] = email, ["password"] = password }, ip, device);
        return await Json(res);
    }

    /// <summary>
    /// They show it's them again, which opens what matters for a quarter of an hour: nothing when they just have, a code to their mobile
    /// when that's their second step, else a code to their email.
    /// </summary>
    private static async Task ManageAsync(HttpClient c, FakeEmail mail, Member m, string ip)
    {
        var said = await Json(await Post(c, "/api/auth/fresh", [], ip, m.Device, m.Access));
        if (said["fresh"] is not null) return;
        var check = said["check"]!.AsObject();
        var method = check["methods"]![0]!.ToString();
        var code = method == "sms" ? TestMobileCheck.Code : CodeFor(mail, m.Email, "is your Tyrebiter security code");
        var res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = method, ["code"] = code }, ip, m.Device, m.Access);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("""{"ok":true,"fresh":true}""", await res.Content.ReadAsStringAsync());
    }

    /// <summary>A quarter of an hour on: being logged in is all this session shows.</summary>
    private Task<object?> StaleAsync(Member m) => api.Database.RunAsync("update signin.sessions set manage_until = null where user_id = $1", m.Id);

    private static byte[] FromBase32(string s)
    {
        const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        var bytes = new List<byte>();
        int buffer = 0, bits = 0;
        foreach (var ch in s)
        {
            buffer = (buffer << 5) | alphabet.IndexOf(ch, StringComparison.Ordinal);
            bits += 5;
            if (bits >= 8)
            {
                bytes.Add((byte)(buffer >> (bits - 8)));
                bits -= 8;
            }
        }
        return [.. bytes];
    }

    /// <summary>
    /// An authenticator app added on the security page: its key, the 30-second step its first code was (so the next code
    /// is that step's next), and the recovery codes that come with it.
    /// </summary>
    private static async Task<(byte[] Key, long Step, List<string> Recovery)> AddAppAsync(HttpClient c, FakeEmail mail, Member m, string ip)
    {
        await ManageAsync(c, mail, m, ip);
        var start = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "totp-start" }, ip, m.Device, m.Access));
        Assert.StartsWith("data:image/svg+xml", start["qr"]!.ToString(), StringComparison.Ordinal);
        var key = FromBase32(start["secret"]!.ToString());
        var step = Totp.Step(DateTimeOffset.UtcNow);
        var res = await Post(c, "/api/auth/security", new JsonObject { ["op"] = "totp-verify", ["factorId"] = start["factorId"]!.ToString(), ["code"] = Totp.Code(key, step) }, ip, m.Device, m.Access);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var said = await Json(res);
        return (key, step, [.. (said["recoveryCodes"] as JsonArray ?? []).Select((x) => x!.ToString())]);
    }

    [Fact]
    public async Task JoiningThenANewDeviceIsCheckedByEmail()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // our own token, signed with our own key, opens the member's pages
            var me = await c.SendAsync(Req(HttpMethod.Get, "/api/me", null, ip, token: m.Access));
            Assert.Equal(HttpStatusCode.OK, me.StatusCode);
            // the website and the apps know to offer passkeys and the security page
            Assert.Equal("own", (await Json(me))["config"]!["signin"]!.ToString());
            Assert.Equal("aal1", Claim(m.Access, "aal"));
            Assert.Equal(m.Id.ToString(), Claim(m.Access, "sub"));
            Assert.NotNull(await api.Database.RunAsync("select terms_accepted_at from profiles where id = $1", m.Id));

            // the device that joined is known: no code
            var again = await SignInAsync(c, m.Email, ip, m.Device);
            Assert.NotNull(again["session"]);
            Assert.Null(again["check"]);

            // a new device: a code by email, naming the device, first
            var phone = SignInCodes.Token();
            var check = (await SignInAsync(c, m.Email, ip, phone))["check"]!.AsObject();
            Assert.Equal(["email"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            Assert.Equal($"o•••@example.com", check["to"]!.ToString());
            lock (mail.Sent) Assert.Contains("the Tyrebiter app on iPhone", mail.Sent.Last((s) => s.To == m.Email).Text, StringComparison.Ordinal);
            var wrong = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = "000000" }, ip, phone);
            Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(wrong)));
            var other = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "totp", ["code"] = "123456" }, ip, phone);
            Assert.Equal(AuthWords.Word("checkMethod"), Error(await Json(other)));
            // sent again (the newest code is the one that works)
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email" }, ip, phone)).StatusCode);
            var ok = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, ip, phone);
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
            Assert.Equal(m.Id.ToString(), (await Json(ok))["user"]!["id"]!.ToString());
            // used once
            var twice = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, ip, phone);
            Assert.Equal("check_expired", (await Json(twice))["code"]!.ToString());
            // and the phone is known from now on
            Assert.NotNull((await SignInAsync(c, m.Email, ip, phone))["session"]);

            // a browser: its device key is a cookie only /api/auth sees, made the first time
            var res = await c.SendAsync(Req(HttpMethod.Post, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, ip, origin: Origin));
            var dev = res.Headers.GetValues("Set-Cookie").Single((h) => h.StartsWith("tb_dev=", StringComparison.Ordinal));
            Assert.Contains("path=/api/auth", dev, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("httponly", dev, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=strict", dev, StringComparison.OrdinalIgnoreCase);
            var cookie = dev.Split(';')[0];
            var browserCheck = (await Json(res))["check"]!.AsObject();
            lock (mail.Sent) Assert.Contains("Safari on Mac", mail.Sent.Last((s) => s.To == m.Email).Text, StringComparison.Ordinal);
            res = await c.SendAsync(Req(HttpMethod.Post, "/api/auth/check", new JsonObject { ["ticket"] = browserCheck["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, m.Email, "log-in code") }, ip, origin: Origin, cookies: cookie));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Null((await Json(res))["session"]);
            Assert.Contains(res.Headers.GetValues("Set-Cookie"), (h) => h.StartsWith("tb_access=", StringComparison.Ordinal));
            res = await c.SendAsync(Req(HttpMethod.Post, "/api/auth/signin", new JsonObject { ["email"] = m.Email, ["password"] = Password }, ip, origin: Origin, cookies: cookie));
            Assert.Null((await Json(res))["check"]);
            Assert.Contains(res.Headers.GetValues("Set-Cookie"), (h) => h.StartsWith("tb_access=", StringComparison.Ordinal));

            // the published keys name the key the token was signed with
            var keys = await Json(await c.GetAsync(new Uri("/api/auth/keys", UriKind.Relative)));
            Assert.Equal(new JsonWebToken(m.Access).Kid, keys["keys"]![0]!["kid"]!.ToString());
            Assert.Equal("ES256", new JsonWebToken(m.Access).Alg);

            // and it says which account and session it's for, and nothing of who that is: an old one's no use to anybody who finds it. We still know
            var said = JsonNode.Parse(Encoding.UTF8.GetString(System.Buffers.Text.Base64Url.DecodeFromChars(m.Access.Split('.')[1])))!.AsObject();
            Assert.Equal(["aal", "amr", "aud", "exp", "iat", "is_anonymous", "iss", "nbf", "role", "session_id", "sub"], said.Select((x) => x.Key).Where((k) => k != "from").Order(StringComparer.Ordinal));
            Assert.Equal(m.Email, (await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/me", null, ip, null, m.Access))))["user"]!["email"]!.ToString());
        }
    }

    [Fact]
    public async Task WrongPasswordsAndASupabasePasswordCarriedOver()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            // a member moved across from Supabase: their bcrypt hash (cost 10) works as it is
            var id = Guid.NewGuid();
            var email = $"moved-{id:N}@example.com";
            await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
            await api.Database.RunAsync("insert into signin.accounts (user_id, email, password_hash, email_confirmed_at) values ($1, $2, $3, now())", id, email, BCrypt.Net.BCrypt.HashPassword(Password, 10));
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, email, ip, SignInCodes.Token(), "not-the-password")));
            var device = SignInCodes.Token();
            var check = (await SignInAsync(c, email, ip, device))["check"]!.AsObject();
            var res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "email", ["code"] = CodeFor(mail, email, "log-in code") }, ip, device);
            Assert.Equal(id.ToString(), (await Json(res))["user"]!["id"]!.ToString());

            var own = host.Services.GetRequiredService<OwnSignIn>();
            var call = new SignInCall(ip);
            // no account: the same words, after the same work
            Assert.Equal("badLogin", (await Assert.ThrowsAsync<SignInRefusedException>(() => own.PasswordAsync($"nobody-{id:N}@example.com", Password, call))).Reason);
            // too long for bcrypt: refused, never cut short
            Assert.Equal(AuthWords.Word("longPassword"), (await Json(await Post(c, "/api/auth/join", new JsonObject { ["email"] = $"long-{id:N}@example.com", ["password"] = new string('x', 73), ["terms"] = true }, ip)))["errors"]!["password"]!.ToString());
        }
    }

    [Fact]
    public async Task RefreshTokensAreTradedAndOneUsedTwiceEndsTheSession()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var res = await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var second = (await Json(res))["session"]!["refresh_token"]!.ToString();
            Assert.NotEqual(m.Refresh, second);
            // two tabs refreshing at once: the same token again within seconds is fine
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device)).StatusCode);
            // used again later, once what it was traded for has been used, means someone else has a copy: the session ends for
            // everyone holding it
            res = await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = second }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var third = (await Json(res))["session"]!["refresh_token"]!.ToString();
            await UsedAsync(m.Refresh, "1 minute");
            res = await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device);
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
            Assert.Equal("signed_out", (await Json(res))["code"]!.ToString());
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = third }, ip, m.Device)).StatusCode);
            Assert.Equal("reused", await api.Database.RunAsync("select ended_why from signin.sessions where user_id = $1 order by created_at limit 1", m.Id));
        }
    }

    private Task<object?> UsedAsync(string token, string ago) =>
        api.Database.RunAsync($"update signin.refresh_tokens set used_at = now() - interval '{ago}' where token_hash = $1", SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    [Fact]
    public async Task ARefreshWhoseAnswerNeverCameDoesntLogAnyoneOut()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // we traded it, and its answer never reached them (a phone going out of range, or us going down): ten minutes later
            // the same device has only the old one, and what it was traded for has never been used
            var lost = (await Json(await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device)))["session"]!["refresh_token"]!.ToString();
            await UsedAsync(m.Refresh, "10 minutes");
            var res = await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var kept = (await Json(res))["session"]!["refresh_token"]!.ToString();
            // the lost one turning up after all is somebody else's copy: the session ends
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = lost }, ip, m.Device)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = kept }, ip, m.Device)).StatusCode);

            // and never for another device: someone with a copy of the old one, and not the device's own key
            var n = await JoinAsync(c, mail, ip);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = n.Refresh }, ip, n.Device)).StatusCode);
            await UsedAsync(n.Refresh, "10 minutes");
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = n.Refresh }, ip, m.Device)).StatusCode);
            Assert.Equal("reused", await api.Database.RunAsync("select ended_why from signin.sessions where user_id = $1 order by created_at limit 1", n.Id));
        }
    }

    [Fact]
    public async Task ANewPasswordEndsTheOtherSessionsAndSigningOutEndsThisOne()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var other = SessionOf(await SignInAsync(c, m.Email, ip, m.Device), m.Email, m.Device);
            var res = await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-new-test-passphrase" }, ip, m.Device, m.Access);
            Assert.Equal(AuthWords.Word("passwordChanged"), (await Json(res))["message"]!.ToString());
            Assert.Equal(1, Mails(mail, m.Email, "A change to your Tyrebiter log-in"));
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = other.Refresh }, ip, m.Device)).StatusCode);
            res = await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = m.Refresh }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var kept = (await Json(res))["session"]!.AsObject();
            Assert.Equal(AuthWords.Word("samePassword"), Error(await Json(await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-new-test-passphrase" }, ip, m.Device, kept["access_token"]!.ToString()))));
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, m.Email, ip, m.Device)));
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device, "a-new-test-passphrase"))["session"]);

            res = await Post(c, "/api/auth/signout", new JsonObject { ["refresh_token"] = kept["refresh_token"]!.ToString() }, ip, m.Device, kept["access_token"]!.ToString());
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(c, "/api/auth/refresh", new JsonObject { ["refresh_token"] = kept["refresh_token"]!.ToString() }, ip, m.Device)).StatusCode);
        }
    }

    [Fact]
    public async Task AnAuthenticatorAppIsAskedForAtLoginAndNeverOpensTheStaffPages()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            // they've just typed the code we emailed, so for a quarter of an hour there's nothing more to ask
            var security = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));
            Assert.True((bool)security["manage"]!);
            await StaleAsync(m);
            security = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));
            Assert.False((bool)security["manage"]!);
            Assert.Empty(security["factors"]!.AsArray());
            // changing how they log in needs them to show it's them first
            var first = await Post(c, "/api/auth/security", new JsonObject { ["op"] = "totp-start" }, ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.Forbidden, first.StatusCode);
            Assert.Equal("fresh", (await Json(first))["code"]!.ToString());
            var asked = (await Json(await Post(c, "/api/auth/fresh", [], ip, m.Device, m.Access)))["check"]!;
            Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = asked["ticket"]!.ToString(), ["method"] = "email", ["code"] = "000000" }, ip, m.Device, m.Access))));
            var (key, step, recovery) = await AddAppAsync(c, mail, m, ip);
            Assert.Equal(10, recovery.Count);
            Assert.Equal(1, Mails(mail, m.Email, "A change to your Tyrebiter log-in"));
            security = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));
            Assert.Equal("totp", security["factors"]![0]!["kind"]!.ToString());
            Assert.Equal(10, (int)security["recoveryLeft"]!);

            // logging in asks for the app's code, even on a device it knows
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["totp", "recovery"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            var ticket = check["ticket"]!.ToString();
            // the code that set it up works once only
            Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = ticket, ["method"] = "totp", ["code"] = Totp.Code(key, step) }, ip, m.Device))));
            var res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = ticket, ["method"] = "totp", ["code"] = Totp.Code(key, step + 1) }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var strong = SessionOf(await Json(res), m.Email, m.Device);
            Assert.Equal("aal2", Claim(strong.Access, "aal"));

            // a recovery code, typed any old way, works once (and only finishes logging in: aal1)
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "recovery", ["code"] = " " + recovery[0].ToUpperInvariant().Replace("-", " ", StringComparison.Ordinal) }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var recovered = SessionOf(await Json(res), m.Email, m.Device);
            Assert.Equal("aal1", Claim(recovered.Access, "aal"));
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "recovery", ["code"] = recovery[0] }, ip, m.Device))));

            // the staff pages: not with an app's code (which can be typed into a page that looks like ours, or read out over a phone), nor a
            // recovery code: they've to add a passkey first (OwnSignInTests.Team.cs)
            await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", m.Id);
            foreach (var session in new[] { strong, recovered })
            {
                var door = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/admin/access", null, ip, m.Device, session.Access)));
                Assert.Equal(("key", "none"), (door["access"]!.ToString(), door["key"]!["state"]!.ToString()));
                Assert.Equal(HttpStatusCode.Forbidden, (await c.SendAsync(Req(HttpMethod.Get, "/api/admin/home", null, ip, m.Device, session.Access))).StatusCode);
            }
            Assert.Equal(AuthWords.Word("staffPasskey"), Error(await Json(await Post(c, "/api/auth/fresh", new JsonObject { ["staff"] = true }, ip, m.Device, strong.Access))));
            // the two-step page raises that session with the app's code (one used already is refused)
            res = await Post(c, "/api/auth/two-step", new JsonObject { ["op"] = "verify", ["code"] = Totp.Code(key, step + 1) }, ip, m.Device, recovered.Access);
            Assert.Equal(AuthWords.Word("totpWrong"), Error(await Json(res)));
            await api.Database.RunAsync("update signin.factors set last_step = null where user_id = $1", m.Id);
            res = await Post(c, "/api/auth/two-step", new JsonObject { ["op"] = "verify", ["code"] = Totp.Code(key, Totp.Step(DateTimeOffset.UtcNow)) }, ip, m.Device, recovered.Access);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("aal2", Claim((await Json(res))["session"]!["access_token"]!.ToString(), "aal"));
            // somebody on the team keeps a strong second step; and it's asked for before it's taken off, as from anybody
            var factor = security["factors"]![0]!["id"]!.ToString();
            await StaleAsync(m);
            Assert.Equal("fresh", (await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "remove", ["factorId"] = factor }, ip, m.Device, m.Access)))["code"]!.ToString());
            await api.Database.RunAsync("update signin.sessions set manage_until = now() + interval '5 minutes' where user_id = $1", m.Id);
            Assert.Equal(AuthWords.Word("adminNeedsStep"), Error(await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "remove", ["factorId"] = factor }, ip, m.Device, m.Access))));
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", m.Id);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/security", new JsonObject { ["op"] = "remove", ["factorId"] = factor }, ip, m.Device, m.Access)).StatusCode);
            security = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));
            Assert.Empty(security["factors"]!.AsArray());
            Assert.Equal(0, (int)security["recoveryLeft"]!);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
        }
    }

    [Fact]
    public async Task TextCodesGoToTheCheckedMobile()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await ManageAsync(c, mail, m, ip);
            Assert.Equal(AuthWords.Word("smsNoMobile"), Error(await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "sms-start" }, ip, m.Device, m.Access))));
            await api.Database.RunAsync("update profiles set mobile = '0412345678', mobile_verified = true where id = $1", m.Id);
            var start = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "sms-start" }, ip, m.Device, m.Access));
            Assert.Equal("•••• ••• 678", start["to"]!.ToString());
            Assert.Equal(AuthWords.Word("checkWrong"), Error(await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "sms-verify", ["code"] = "000000" }, ip, m.Device, m.Access))));
            var added = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code }, ip, m.Device, m.Access));
            Assert.Equal(10, added["recoveryCodes"]!.AsArray().Count);

            // the text goes as soon as the password's right, when it's the member's only second step
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["sms", "recovery"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            Assert.Equal("•••• ••• 678", check["to"]!.ToString());
            var again = await Json(await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms" }, ip, m.Device));
            Assert.Equal("•••• ••• 678", again["to"]!.ToString());
            var res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms", ["code"] = TestMobileCheck.Code }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            // a text code finishes logging in, but never opens staff tools
            Assert.Equal("aal1", Claim((await Json(res))["session"]!["access_token"]!.ToString(), "aal"));
            // new recovery codes replace the old ones (the member is told)
            var fresh = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "recovery-new" }, ip, m.Device, m.Access));
            Assert.Equal(10, fresh["recoveryCodes"]!.AsArray().Count);
            Assert.DoesNotContain(fresh["recoveryCodes"]!.AsArray().Select((x) => x!.ToString()), (x) => added["recoveryCodes"]!.AsArray().Any((y) => y!.ToString() == x));
            Assert.Equal(2, Mails(mail, m.Email, "A change to your Tyrebiter log-in"));
        }
    }

    private async Task<JsonObject> SecurityOf(HttpClient c, Member m, string ip) =>
        await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));

    private static async Task<JsonObject> Op(HttpClient c, Member m, string ip, JsonObject body) => await Json(await Post(c, "/api/auth/security", body, ip, m.Device, m.Access));

    private static List<string> Texts(JsonNode? a) => [.. (a as JsonArray ?? []).Select((x) => x!.ToString())];

    /// <summary>A member's own limits started again (a few codes an hour each), so one test can send more.</summary>
    private async Task FreshLimitsAsync(Member m) => await api.Database.RunAsync("delete from rate_limits where key like $1", $"auth:%{m.Id}%");

    private static string? LastNotice(FakeEmail mail, string to)
    {
        lock (mail.Sent) return mail.Sent.LastOrDefault((s) => string.Equals(s.To, to, StringComparison.OrdinalIgnoreCase) && s.Subject == AuthWords.Mail("noticeMailSubject")).Text;
    }

    [Fact]
    public async Task WhileCodesCantBeSentNobodyWaitsForOneOrIsToldItsTheirMistake()
    {
        var phone = new FakeMobileCheck(whatsApp: false);
        var (host, mail) = Own(phone);
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var outside = host.Services.GetRequiredService<Outside>();

            // texts: asked for first, and there's another way in, so that's asked for instead and they're told why
            var m = await JoinAsync(c, mail, ip);
            var (key, step, _) = await AddAppAsync(c, mail, m, ip);
            await api.Database.RunAsync("update profiles set mobile = '0412345678', mobile_verified = true where id = $1", m.Id);
            Assert.NotNull((await Op(c, m, ip, new JsonObject { ["op"] = "sms-start" }))["to"]);
            await Op(c, m, ip, new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code });
            await Op(c, m, ip, new JsonObject { ["op"] = "first", ["kind"] = "sms" });
            Assert.Equal("sms", Texts((await SignInAsync(c, m.Email, ip, m.Device))["check"]!["methods"])[0]);
            phone.Gone = true;
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["totp", "sms", "recovery"], Texts(check["methods"]));
            Assert.Equal(AuthWords.Word("codesDown"), (string?)check["trouble"]);
            Assert.Null(check["to"]);
            var res = await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms" }, ip, m.Device);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            var said = await Json(res);
            Assert.Equal($"codes_down|{AuthWords.Word("codesDown")}", $"{said["code"]}|{Error(said)}");
            res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "totp", ["code"] = Totp.Code(key, step + 1) }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            phone.Gone = false;

            // emails: nothing's started that only an emailed code can finish, for an address we know and one we don't alike
            var n = await JoinAsync(c, mail, ip);
            outside.Shared = [new JsonObject { ["company"] = "resend" }];
            var fresh = $"own-{Guid.NewGuid():N}@example.com";
            foreach (var (path, body) in new[]
            {
                ("/api/auth/join", new JsonObject { ["email"] = fresh, ["password"] = Password, ["terms"] = true }),
                ("/api/auth/forgot", new JsonObject { ["email"] = n.Email }),
                ("/api/auth/forgot", new JsonObject { ["email"] = fresh }),
            })
            {
                res = await Post(c, path, body, ip, m.Device);
                Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
                said = await Json(res);
                Assert.Equal($"mail_down|{AuthWords.Word("mailDown")}", $"{said["code"]}|{Error(said)}");
            }
            Assert.Equal(0L, await api.Database.RunAsync("select count(*) from signin.accounts a join auth.users u on u.id = a.user_id where u.email = $1", fresh));
            outside.Shared = [];

            // a new device's code that didn't go is said, and a change to how they log in is told once emails go again
            mail.Gone = true;
            res = await Post(c, "/api/auth/signin", new JsonObject { ["email"] = n.Email, ["password"] = Password }, ip, SignInCodes.Token());
            Assert.Equal("mail_down", (string?)(await Json(res))["code"]);
            Assert.Equal(10, Texts((await Op(c, m, ip, new JsonObject { ["op"] = "recovery-new" }))["recoveryCodes"]).Count);
            Assert.Equal(AuthWords.Mail("noticeMailSubject"), (string?)await api.Database.RunAsync("select title from outbox where to_addr = $1 and channel = 'email' and status = 'queued'", m.Email));
            await api.Database.RunAsync("update outbox set status = 'skipped' where to_addr = $1", m.Email);
        }
    }

    [Fact]
    public async Task CodesGoByWhatsAppOrTextAndTheMemberChoosesTheStepAskedFirst()
    {
        // the reference site's way (migration 138): a code to the member's mobile by WhatsApp, or by text message instead
        var phone = new FakeMobileCheck(whatsApp: true);
        var (host, mail) = Own(phone);
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await ManageAsync(c, mail, m, ip);
            await api.Database.RunAsync("update profiles set mobile = '0412345678', mobile_verified = true where id = $1", m.Id);
            Assert.True((bool)(await SecurityOf(c, m, ip))["whatsApp"]!);

            // the member chooses WhatsApp: the first code goes there
            var start = await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "whatsapp" });
            Assert.Equal("•••• ••• 678", start["to"]!.ToString());
            Assert.Equal("whatsapp", start["channel"]!.ToString());
            Assert.Equal(("+61412345678", "whatsapp"), phone.Sent[^1]);
            // asked for again by text message, the same code comes the other way
            Assert.Equal("sms", (await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "sms" }))["channel"]!.ToString());
            Assert.Equal(("+61412345678", "sms"), phone.Sent[^1]);
            var added = await Op(c, m, ip, new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code, ["channel"] = "whatsapp" });
            Assert.Equal(10, added["recoveryCodes"]!.AsArray().Count);
            Assert.StartsWith("A code by WhatsApp was added to how you log in to Tyrebiter.\n\nIt was done on the Tyrebiter app on iPhone. If that was you,", LastNotice(mail, m.Email), StringComparison.Ordinal);
            var page = await SecurityOf(c, m, ip);
            var codes = page["factors"]!.AsArray().Select((x) => x!.AsObject()).Single((x) => x["kind"]!.ToString() == "sms");
            Assert.Equal("whatsapp", codes["channel"]!.ToString());
            Assert.True((bool)codes["current"]!);
            Assert.Equal("sms", page["first"]!.ToString());

            // logging in: the code goes straight away by WhatsApp, and can come by text message instead
            await FreshLimitsAsync(m);
            var sent = phone.Sent.Count;
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["sms", "recovery"], Texts(check["methods"]));
            Assert.Equal("whatsapp", check["channel"]!.ToString());
            Assert.Equal(["whatsapp", "sms"], Texts(check["channels"]));
            Assert.Equal(sent + 1, phone.Sent.Count);
            Assert.Equal("whatsapp", phone.Sent[^1].Channel);
            var instead = await Json(await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms", ["channel"] = "sms" }, ip, m.Device));
            Assert.Equal("sms", instead["channel"]!.ToString());
            Assert.Equal("sms", phone.Sent[^1].Channel);
            // a way that isn't one is their own
            Assert.Equal("whatsapp", (await Json(await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms", ["channel"] = "pigeon" }, ip, m.Device)))["channel"]!.ToString());
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "sms", ["code"] = TestMobileCheck.Code }, ip, m.Device)).StatusCode);

            // with an authenticator app too, the app is asked for first (the stronger), and no code goes...
            await FreshLimitsAsync(m);
            await AddAppAsync(c, mail, m, ip);
            sent = phone.Sent.Count;
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["totp", "sms", "recovery"], Texts(check["methods"]));
            Assert.Null(check["to"]);
            Assert.Equal(["whatsapp", "sms"], Texts(check["channels"]));
            Assert.Equal(sent, phone.Sent.Count);
            Assert.Equal("totp", (await SecurityOf(c, m, ip))["first"]!.ToString());
            // ...until they choose their codes first (the reference site's "Set as default"): then the code goes straight away
            Assert.Equal(AuthWords.Word("checkMethod"), Error(await Op(c, m, ip, new JsonObject { ["op"] = "first", ["kind"] = "passkey" })));
            Assert.Equal("sms", (await Op(c, m, ip, new JsonObject { ["op"] = "first", ["kind"] = "sms" }))["first"]!.ToString());
            Assert.Equal("sms", (await SecurityOf(c, m, ip))["first"]!.ToString());
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["sms", "totp", "recovery"], Texts(check["methods"]));
            Assert.Equal("whatsapp", check["channel"]!.ToString());
            Assert.Equal(sent + 1, phone.Sent.Count);

            // they change to text messages: the codes they have now go that way, and their email hears it (no new recovery codes)
            await FreshLimitsAsync(m);
            await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "sms" });
            var changed = await Op(c, m, ip, new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code, ["channel"] = "sms" });
            Assert.True((bool)changed["ok"]!);
            Assert.Null(changed["recoveryCodes"]);
            Assert.StartsWith("Your Tyrebiter log-in codes now go to •••• ••• 678 by text message.\n\n", LastNotice(mail, m.Email), StringComparison.Ordinal);
            page = await SecurityOf(c, m, ip);
            codes = page["factors"]!.AsArray().Select((x) => x!.AsObject()).Single((x) => x["kind"]!.ToString() == "sms");
            Assert.Equal("sms", codes["channel"]!.ToString());
            Assert.Single(page["factors"]!.AsArray(), (x) => x!["kind"]!.ToString() == "sms");
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal("sms", check["channel"]!.ToString());
            Assert.Equal(["sms", "whatsapp"], Texts(check["channels"]));

            // a new mobile on their account: the codes still go to the old one until they move them
            await FreshLimitsAsync(m);
            await api.Database.RunAsync("update profiles set mobile = '0498765432' where id = $1", m.Id);
            codes = (await SecurityOf(c, m, ip))["factors"]!.AsArray().Select((x) => x!.AsObject()).Single((x) => x["kind"]!.ToString() == "sms");
            Assert.False((bool)codes["current"]!);
            Assert.Equal("•••• ••• 678", codes["phone"]!.ToString());
            await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "whatsapp" });
            Assert.Equal(("+61498765432", "whatsapp"), phone.Sent[^1]);
            await Op(c, m, ip, new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code, ["channel"] = "whatsapp" });
            Assert.StartsWith("Your Tyrebiter log-in codes now go to WhatsApp on •••• ••• 432.\n\n", LastNotice(mail, m.Email), StringComparison.Ordinal);
            codes = (await SecurityOf(c, m, ip))["factors"]!.AsArray().Select((x) => x!.AsObject()).Single((x) => x["kind"]!.ToString() == "sms");
            Assert.True((bool)codes["current"]!);
            Assert.Equal("•••• ••• 432", codes["phone"]!.ToString());

            // removed: the choice goes with them, the email names them, and the app is asked for first again
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/security", new JsonObject { ["op"] = "remove", ["factorId"] = codes["id"]!.ToString() }, ip, m.Device, m.Access)).StatusCode);
            Assert.StartsWith("A code by WhatsApp was removed from how you log in to Tyrebiter.\n\n", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Equal("totp", (await SecurityOf(c, m, ip))["first"]!.ToString());
            check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["totp", "recovery"], Texts(check["methods"]));
            Assert.Null(check["channels"]);
        }
    }

    [Fact]
    public async Task WhileWhatsAppIsOffEveryCodeIsATextMessage()
    {
        var phone = new FakeMobileCheck(whatsApp: false);
        var (host, mail) = Own(phone);
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await ManageAsync(c, mail, m, ip);
            await api.Database.RunAsync("update profiles set mobile = '0412345678', mobile_verified = true where id = $1", m.Id);
            Assert.False((bool)(await SecurityOf(c, m, ip))["whatsApp"]!);
            Assert.Equal("sms", (await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "whatsapp" }))["channel"]!.ToString());
            await Op(c, m, ip, new JsonObject { ["op"] = "sms-verify", ["code"] = TestMobileCheck.Code, ["channel"] = "whatsapp" });
            Assert.Equal("sms", (await SecurityOf(c, m, ip))["factors"]![0]!["channel"]!.ToString());
            // one chosen while WhatsApp was on goes by text message once it's off
            await api.Database.RunAsync("update signin.factors set channel = 'whatsapp' where user_id = $1", m.Id);
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal("sms", check["channel"]!.ToString());
            Assert.Equal(["sms"], Texts(check["channels"]));
            Assert.All(phone.Sent, (x) => Assert.Equal("sms", x.Channel));
        }

        // WhatsApp that won't send says so, and the code can come by text message instead
        var down = new FakeMobileCheck(whatsApp: true, whatsAppDown: true);
        (host, mail) = Own(down);
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await ManageAsync(c, mail, m, ip);
            await api.Database.RunAsync("update profiles set mobile = '0412345678', mobile_verified = true where id = $1", m.Id);
            Assert.Equal(AuthWords.Word("whatsAppDown"), Error(await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "whatsapp" })));
            Assert.Equal("sms", (await Op(c, m, ip, new JsonObject { ["op"] = "sms-start", ["channel"] = "sms" }))["channel"]!.ToString());
        }
    }

    [Fact]
    public async Task AForgottenPasswordStillAsksForTheSecondStep()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var (key, step, _) = await AddAppAsync(c, mail, m, ip);
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, ip, m.Device)).StatusCode);
            var res = await Post(c, "/api/auth/forgot/verify", new JsonObject { ["email"] = m.Email, ["code"] = CodeFor(mail, m.Email, "reset your Tyrebiter password") }, ip, m.Device);
            var check = (await Json(res))["check"]!.AsObject();
            Assert.Equal(["totp", "recovery"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "totp", ["code"] = Totp.Code(key, step + 1) }, ip, m.Device);
            var said = await Json(res);
            Assert.True((bool)said["reset"]!);
            var token = said["session"]!["access_token"]!.ToString();
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/password", new JsonObject { ["password"] = "a-reset-test-passphrase" }, ip, m.Device, token)).StatusCode);
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device, "a-reset-test-passphrase"))["check"]);
            // a code for an email with no account: said the same way, and nothing sent
            var nobody = $"nobody-{Guid.NewGuid():N}@example.com";
            Assert.Equal(HttpStatusCode.OK, (await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = nobody }, ip, m.Device)).StatusCode);
            Assert.Equal(0, Mails(mail, nobody, "reset"));
        }
    }

    [Fact]
    public async Task AForgottenPasswordsCodeIsLongerAndAWrongOneIsAGuess()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var m = await JoinAsync(c, mail, NewIp());
            var (ip, device) = (NewIp(), SignInCodes.Token());
            // eight digits, as it opens an account by itself; and the page and the apps are told how many
            Assert.Equal(8, (int)(await Json(await Post(c, "/api/auth/forgot", new JsonObject { ["email"] = m.Email }, ip, device)))["digits"]!);
            var code = CodeFor(mail, m.Email, "reset your Tyrebiter password");
            Assert.Matches("^[0-9]{8}$", code);
            async Task<JsonObject> WithAsync(string typed) => await Json(await Post(c, "/api/auth/forgot/verify", new JsonObject { ["email"] = m.Email, ["code"] = typed }, ip, device));
            Assert.Equal("Enter all 8 digits.", Error(await WithAsync(code[..6])));

            // wrong ones, from a device they've never used, count with the wrong passwords
            var guesses = host.Services.GetRequiredService<Tyrebiter.Api.Security.Guesses>();
            async Task<long> WrongAsync()
            {
                await guesses.SayAsync();
                return Convert.ToInt64(await api.Database.RunAsync("select coalesce(sum(wrong), 0) from signin.guess_minutes"), System.Globalization.CultureInfo.InvariantCulture);
            }
            var before = await WrongAsync();
            var other = code == "00000000" ? "00000001" : "00000000";
            for (var i = 0; i < OwnSignIn.MaxTries; i++) Assert.Equal(AuthWords.Word("badCode"), Error(await WithAsync(other)));
            Assert.True(await WrongAsync() >= before + OwnSignIn.MaxTries);
            // and after that many even the right one's no good
            Assert.Equal(AuthWords.Word("badCode"), Error(await WithAsync(code)));
        }
    }

    [Fact]
    public async Task ANewEmailIsConfirmedByItsCode()
    {
        var (host, mail) = Own();
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            var taken = await JoinAsync(c, mail, ip);
            // an address that has an account: nobody's told so but whoever's it is, once a day, and no code for it is right
            for (var n = 0; n < 2; n++)
            {
                var asked = await Post(c, "/api/auth/email", new JsonObject { ["email"] = taken.Email }, ip, m.Device, m.Access);
                Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
                Assert.True((bool)(await Json(asked))["code"]!);
            }
            Assert.Contains($"change your Tyrebiter email address to {taken.Email}", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Equal(1, Mails(mail, taken.Email, AuthWords.Mail("moveTakenMailSubject")));
            Assert.Equal(0, Mails(mail, taken.Email, "change your Tyrebiter email"));
            Assert.Equal(AuthWords.Word("badCode"), Error(await Json(await Post(c, "/api/auth/email/verify", new JsonObject { ["code"] = "123456" }, ip, m.Device, m.Access))));
            var moved = $"moved-{Guid.NewGuid():N}@example.com";
            var said = await Json(await Post(c, "/api/auth/email", new JsonObject { ["email"] = moved }, ip, m.Device, m.Access));
            Assert.True((bool)said["code"]!);
            Assert.Contains($"change your Tyrebiter email address to {moved}", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Equal(AuthWords.Word("badCode"), Error(await Json(await Post(c, "/api/auth/email/verify", new JsonObject { ["code"] = "000000" }, ip, m.Device, m.Access))));
            said = await Json(await Post(c, "/api/auth/email/verify", new JsonObject { ["code"] = CodeFor(mail, moved, "change your Tyrebiter email") }, ip, m.Device, m.Access));
            Assert.Equal(moved, said["email"]!.ToString());
            // the address it was is told it's been changed, and how to put it back
            Assert.Contains($"email address was changed to {moved}", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Contains("/not-me#", LastNotice(mail, m.Email), StringComparison.Ordinal);
            Assert.Equal(moved, await api.Database.RunAsync("select email from profiles where id = $1", m.Id));
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, m.Email, ip, m.Device)));
            Assert.NotNull((await SignInAsync(c, moved, ip, m.Device))["session"]);

            // deleting the account removes its sign-in, keeps the member's id for their records, and frees the email
            var deleted = await Post(c, "/api/account/delete", new JsonObject { ["confirm"] = "DELETE" }, ip, m.Device, m.Access);
            Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
            Assert.Equal(AuthWords.Word("badLogin"), Error(await SignInAsync(c, moved, ip, m.Device)));
            Assert.Equal(1L, await api.Database.RunAsync("select count(*) from auth.users where id = $1 and email is null", m.Id));
        }
    }

    [Fact]
    public async Task HowLongAnAnswerTakesNeverSaysWhoHasAnAccount()
    {
        const int Even = 400;
        var (host, mail) = Own(evenMs: Even);
        using (host)
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            string nobody = $"nobody-{Guid.NewGuid():N}@example.com", device = SignInCodes.Token();

            async Task<(int Status, string Said, double Ms)> Ask(string path, JsonObject body)
            {
                var from = System.Diagnostics.Stopwatch.GetTimestamp();
                var address = body["email"]!.ToString();
                var res = await Post(c, path, body, ip, device);
                // (what's said has the address they typed in it)
                var said = (await res.Content.ReadAsStringAsync()).Replace(address, "them", StringComparison.Ordinal);
                return ((int)res.StatusCode, said, System.Diagnostics.Stopwatch.GetElapsedTime(from).TotalMilliseconds);
            }

            // whoever sends our emails takes as long as they like: nobody waits to hear
            var sent = new TaskCompletionSource();
            mail.Until = sent.Task;
            foreach (var (path, body) in new (string, Func<string, JsonObject>)[]
            {
                ("/api/auth/forgot", (e) => new JsonObject { ["email"] = e }),
                ("/api/auth/join", (e) => new JsonObject { ["email"] = e, ["password"] = Password, ["terms"] = true }),
                ("/api/auth/join/resend", (e) => new JsonObject { ["email"] = e }),
            })
            {
                var hers = await Ask(path, body(m.Email));
                var nobodys = await Ask(path, body(nobody));
                Assert.Equal((200, nobodys.Said), (hers.Status, hers.Said));
                Assert.Equal(200, nobodys.Status);
                Assert.All(new[] { hers.Ms, nobodys.Ms }, (ms) => Assert.InRange(ms, Even - 20, 10_000));
            }
            Assert.Equal(0, Mails(mail, m.Email, AuthWords.Mail("joinTakenMailSubject")));
            sent.SetResult();
            mail.Until = null;
            for (var n = 0; n < 50 && (Mails(mail, m.Email, AuthWords.Mail("joinTakenMailSubject")) == 0 || Mails(mail, nobody, "is your Tyrebiter code") < 2 || Mails(mail, m.Email, "reset your Tyrebiter password") == 0); n++) await Task.Delay(50);
            Assert.Equal(1, Mails(mail, m.Email, AuthWords.Mail("joinTakenMailSubject")));
            Assert.Equal(2, Mails(mail, nobody, "is your Tyrebiter code"));
            Assert.Equal(1, Mails(mail, m.Email, "reset your Tyrebiter password"));

            // and a password or a code that's wrong, somebody's or nobody's
            foreach (var (path, body) in new (string, Func<string, JsonObject>)[]
            {
                ("/api/auth/signin", (e) => new JsonObject { ["email"] = e, ["password"] = "not-the-password-at-all" }),
                ("/api/auth/forgot/verify", (e) => new JsonObject { ["email"] = e, ["code"] = "12345678" }),
                ("/api/auth/join/verify", (e) => new JsonObject { ["email"] = e, ["code"] = "123456" }),
            })
            {
                var hers = await Ask(path, body(m.Email));
                var nobodys = await Ask(path, body($"nobody-{Guid.NewGuid():N}@example.com"));
                Assert.Equal((400, nobodys.Said), (hers.Status, hers.Said));
                Assert.Equal(400, nobodys.Status);
                Assert.All(new[] { hers.Ms, nobodys.Ms }, (ms) => Assert.InRange(ms, Even - 20, 10_000));
            }

            // somebody who's let in waits for nothing
            var from = System.Diagnostics.Stopwatch.GetTimestamp();
            Assert.NotNull((await SignInAsync(c, m.Email, ip, m.Device))["session"]);
            Assert.True(System.Diagnostics.Stopwatch.GetElapsedTime(from).TotalMilliseconds < 10_000);
        }
    }

    [Fact]
    public async Task AServerThatsToldToStopFinishesWhatItWasSendingFirst()
    {
        var evenly = new Security.Evenly(Microsoft.Extensions.Logging.Abstractions.NullLogger<Security.Evenly>.Instance);
        TaskCompletionSource one = new(), two = new();
        evenly.Later(() => one.Task);
        evenly.Later(() => two.Task);
        evenly.Later(() => throw new InvalidOperationException("this one broke"));
        var stop = evenly.StopAsync(CancellationToken.None);
        one.SetResult();
        await Task.Delay(50);
        Assert.False(stop.IsCompleted);
        two.SetException(new InvalidOperationException("and so did this, later"));
        await stop;
        // (never for longer than a server has)
        evenly.Later(() => new TaskCompletionSource().Task);
        using var soon = new CancellationTokenSource(50);
        await evenly.StopAsync(soon.Token);
    }

    [Fact]
    public async Task APasskeyIsAddedThenLogsInOnItsOwnOrAsTheSecondStep()
    {
        var (host, mail) = Own();
        using (host)
        using (var passkey = new SoftPasskey())
        {
            var c = host.CreateClient();
            var ip = NewIp();
            var m = await JoinAsync(c, mail, ip);
            await ManageAsync(c, mail, m, ip);
            var start = await Json(await Post(c, "/api/auth/security", new JsonObject { ["op"] = "passkey-start" }, ip, m.Device, m.Access));
            var options = start["options"]!.AsObject();
            Assert.Equal("tyrebiter.com.au", options["rp"]!["id"]!.ToString());
            Assert.Equal("required", options["authenticatorSelection"]!["userVerification"]!.ToString());
            var res = await Post(c, "/api/auth/security", new JsonObject { ["op"] = "passkey-finish", ["ticket"] = start["ticket"]!.ToString(), ["credential"] = passkey.Create(options, Origin), ["name"] = "My phone" }, ip, m.Device, m.Access);
            Assert.Equal(1, Mails(mail, m.Email, "A change to your Tyrebiter log-in"));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(10, (await Json(res))["recoveryCodes"]!.AsArray().Count);
            var security = await Json(await c.SendAsync(Req(HttpMethod.Get, "/api/auth/security", null, ip, m.Device, m.Access)));
            Assert.Equal("passkey", security["factors"]![0]!["kind"]!.ToString());
            Assert.Equal("My phone", security["factors"]![0]!["name"]!.ToString());

            // on its own: no email or password, both steps at once (aal2)
            var login = await Json(await Post(c, "/api/auth/passkey/options", new JsonObject(), ip));
            var wrong = await Post(c, "/api/auth/passkey", new JsonObject { ["ticket"] = login["ticket"]!.ToString(), ["credential"] = passkey.Get(login["options"]!.AsObject(), Origin, wrong: true) }, ip);
            Assert.Equal(AuthWords.Word("passkeyFailed"), Error(await Json(wrong)));
            login = await Json(await Post(c, "/api/auth/passkey/options", new JsonObject(), ip));
            res = await Post(c, "/api/auth/passkey", new JsonObject { ["ticket"] = login["ticket"]!.ToString(), ["credential"] = passkey.Get(login["options"]!.AsObject(), Origin) }, ip);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var said = await Json(res);
            Assert.Equal(m.Id.ToString(), said["user"]!["id"]!.ToString());
            Assert.Equal("aal2", Claim(said["session"]!["access_token"]!.ToString(), "aal"));
            // a challenge is used once
            Assert.Equal("check_expired", (await Json(await Post(c, "/api/auth/passkey", new JsonObject { ["ticket"] = login["ticket"]!.ToString(), ["credential"] = passkey.Get(login["options"]!.AsObject(), Origin) }, ip)))["code"]!.ToString());

            // after the password, as the second step: the challenge names this member's passkeys
            var check = (await SignInAsync(c, m.Email, ip, m.Device))["check"]!.AsObject();
            Assert.Equal(["passkey", "recovery"], check["methods"]!.AsArray().Select((x) => x!.ToString()));
            var sent = await Json(await Post(c, "/api/auth/check/send", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "passkey" }, ip, m.Device));
            Assert.Equal(SoftPasskey.B64(passkey.Id), sent["options"]!["allowCredentials"]![0]!["id"]!.ToString());
            res = await Post(c, "/api/auth/check", new JsonObject { ["ticket"] = check["ticket"]!.ToString(), ["method"] = "passkey", ["credential"] = passkey.Get(sent["options"]!.AsObject(), Origin) }, ip, m.Device);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("aal2", Claim((await Json(res))["session"]!["access_token"]!.ToString(), "aal"));

            // another site's page can't use it
            login = await Json(await Post(c, "/api/auth/passkey/options", new JsonObject(), ip));
            res = await Post(c, "/api/auth/passkey", new JsonObject { ["ticket"] = login["ticket"]!.ToString(), ["credential"] = passkey.Get(login["options"]!.AsObject(), "https://tyrebiter-login.example") }, ip);
            Assert.Equal(AuthWords.Word("passkeyFailed"), Error(await Json(res)));
        }
    }

    [Fact]
    public void TheAndroidAppsPasskeysComeFromItsSigningFingerprints()
    {
        // assetlinks.json's fingerprints (colon-separated hex, comma separated) as the origins Android's passkeys carry:
        // base64url, unpadded (FB:EF:BE is "++++" in plain base64)
        var print = "FB:EF:BE:" + string.Join(':', Enumerable.Repeat("00", 29));
        Assert.Equal(["android:apk-key-hash:----" + new string('A', 39)], PasskeyOrigins.Android($" {print.ToLowerInvariant()} ,not-a-print, "));
        Assert.Empty(PasskeyOrigins.Android(null));
        Assert.Empty(PasskeyOrigins.Android("AB:CD"));
    }

    [Fact]
    public async Task WithSupabaseInChargeOurOwnRoutesAreNotThere()
    {
        var c = api.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync(new Uri("/api/auth/keys", UriKind.Relative))).StatusCode);
        Assert.Equal("supabase", (await Json(await c.GetAsync(new Uri("/api/me", UriKind.Relative))))["config"]!["signin"]!.ToString());
        var res = await c.PostAsync(new Uri("/api/auth/check", UriKind.Relative), new StringContent("""{"ticket":"x","method":"email","code":"123456"}""", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }
}
