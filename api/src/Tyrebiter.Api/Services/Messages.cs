using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Services;

/// <summary>Email and SMS settings: Resend (Resend__ApiKey, Email__From) and Twilio Verify (Twilio__AccountSid, Twilio__AuthToken, Twilio__VerifySid).</summary>
public sealed class MessageOptions
{
    public string ResendApiKey { get; set; } = "";
    public string EmailFrom { get; set; } = "Tyrebiter <hello@tyrebiter.com.au>";
    public string TwilioAccountSid { get; set; } = "";
    public string TwilioAuthToken { get; set; } = "";
    public string TwilioVerifySid { get; set; } = "";

    /// <summary>
    /// Log-in codes can go by WhatsApp: the Verify service sends from Tyrebiter's own WhatsApp sender (Meta's rule for
    /// one-time codes; infra/README.md, step 18). Off, every code is a text message (register section 87).
    /// </summary>
    public bool TwilioWhatsApp { get; set; }

    /// <summary>Texts go from a Messaging Service (the registered "Tyrebiter" sender) when it's set, else from this number.</summary>
    public string TwilioMessagingServiceSid { get; set; } = "";
    public string TwilioFrom { get; set; } = "";

    /// <summary>
    /// The number on-call texts come from (+61…, Twilio:OnCallFrom), so whoever's texted can reply to say they're on it:
    /// a sender name can't be replied to. Twilio hands each reply to POST /api/oncall/reply (register section 58).
    /// </summary>
    public string TwilioOnCallFrom { get; set; } = "";

    /// <summary>The number on-call texts come from when they can be replied to: the on-call number, else the usual one when
    /// texts come from a number rather than a Messaging Service. Empty: they can't be.</summary>
    public string OnCallNumber => IsNumber(TwilioOnCallFrom) ? TwilioOnCallFrom
        : TwilioMessagingServiceSid.Length == 0 && IsNumber(TwilioFrom) ? TwilioFrom : "";

    /// <summary>Whether replies can come back: a number to reply to, and the account and its token to check Twilio's signature.</summary>
    public bool RepliesReady => OnCallNumber.Length > 0 && TwilioAccountSid.Length > 0 && TwilioAuthToken.Length > 0;

    private static bool IsNumber(string s) => System.Text.RegularExpressions.Regex.IsMatch(s, @"^\+[1-9][0-9]{7,14}\z");

    /// <summary>Expo's push service: an access token when "enhanced push security" is on; Disabled marks pushes sent without sending.</summary>
    public string ExpoAccessToken { get; set; } = "";
    public bool PushDisabled { get; set; }

    /// <summary>
    /// Apple's push service (the iPhone app): the key's id and the team's from developer.apple.com, the key itself (the .p8
    /// file, in Secret Manager) and the app's bundle id the alerts are for.
    /// </summary>
    public string ApnsKeyId { get; set; } = "";
    public string ApnsTeamId { get; set; } = "";
    public string ApnsPrivateKey { get; set; } = "";
    public string ApnsTopic { get; set; } = "au.com.tyrebiter.app";

    /// <summary>Google's push service (the Android app): the Firebase project, and a service account key when the API's own isn't used.</summary>
    public string FcmProjectId { get; set; } = "";
    public string FcmServiceAccount { get; set; } = "";
}

/// <summary>What a provider said to a message (sendEmail()'s result).</summary>
public sealed record SendResult(bool Ok, int Status, string? Error = null, double? Wait = null)
{
    /// <summary>
    /// Not now, rather than no: too many asked at once (429), the company's having trouble (5xx), or it didn't answer. The message is
    /// as good as it was, so it's sent again, never counted as one that can't be; <see cref="Wait"/> is how many seconds they said to leave it.
    /// </summary>
    public bool Later => !Ok && Status is 0 or 408 or 425 or 429 or >= 500;

    /// <summary>How long a company said to wait before asking again (Retry-After, or Resend's ratelimit-reset), in seconds.</summary>
    public static double? WaitOf(HttpResponseMessage res)
    {
        if (res.Headers.RetryAfter?.Delta is { } d) return d.TotalSeconds;
        return res.Headers.TryGetValues("ratelimit-reset", out var v) && double.TryParse(v.FirstOrDefault(), System.Globalization.CultureInfo.InvariantCulture, out var s) ? s : null;
    }
}

/// <summary>One email sent straight away (sendEmail() in src/lib/email.ts): for staff and one-off notes, never in a loop (alerts go through the outbox).</summary>
public interface IEmail
{
    /// <summary>False when emails only go to the log (no Resend key).</summary>
    bool Real { get; }

    /// <summary>Sends it (replies going to replyTo when given); false when the sender refused.</summary>
    Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null);

    /// <summary>sendEmail(): one email with its HTML and headers.</summary>
    Task<SendResult> SendMailAsync(Wording.Mail mail);

    /// <summary>sendEmailBatch(): up to 100 emails in one request (Resend's batch; no attachments).</summary>
    Task<SendResult> SendBatchAsync(IReadOnlyList<Wording.Mail> mails);
}

/// <summary>Resend, as the website sends: from Email__From, text only.</summary>
public sealed class ResendEmail(HttpClient http, MessageOptions options, ILogger<ResendEmail> log) : IEmail
{
    public bool Real => true;

    private JsonObject Json(Wording.Mail m)
    {
        var o = new JsonObject { ["from"] = Wording.OutboxWords.WithFromName(options.EmailFrom, m.FromName), ["to"] = m.To, ["subject"] = m.Subject, ["text"] = m.Text };
        if (m.Html is not null) o["html"] = m.Html;
        if (m.Headers is { } h) o["headers"] = new JsonObject(h.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value)));
        return o;
    }

    private async Task<SendResult> PostAsync(string path, JsonNode body, string? once = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri($"https://api.resend.com/{path}"))
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ResendApiKey);
        if (once is not null) req.Headers.TryAddWithoutValidation("Idempotency-Key", once);
        try
        {
            using var res = await http.SendAsync(req);
            if (res.IsSuccessStatusCode) return new SendResult(true, (int)res.StatusCode);
            var text = await res.Content.ReadAsStringAsync();
            return new SendResult(false, (int)res.StatusCode, text.Length > 300 ? text[..300] : text, SendResult.WaitOf(res));
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            log.LogWarning(e, "Resend didn't answer");
            var text = e.Message;
            return new SendResult(false, 0, text.Length > 200 ? text[..200] : text);
        }
    }

    public Task<SendResult> SendMailAsync(Wording.Mail mail) => PostAsync("emails", Json(mail));

    public async Task<SendResult> SendBatchAsync(IReadOnlyList<Wording.Mail> mails)
    {
        if (mails.Count == 0) return new SendResult(true, 200);
        var body = new JsonArray(mails.Select((m) => (JsonNode?)Json(m)).ToArray());
        // the same batch asked for again (no answer came the first time) is one Resend knows it's had: nobody's emailed twice
        return await PostAsync("emails/batch", body, "batch-" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(body.ToJsonString())))[..40]);
    }

    public async Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null)
    {
        var mail = new JsonObject { ["from"] = options.EmailFrom, ["to"] = to, ["subject"] = subject, ["text"] = text };
        if (replyTo is not null) mail["headers"] = new JsonObject { ["Reply-To"] = replyTo };
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("https://api.resend.com/emails"))
        {
            Content = new StringContent(mail.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ResendApiKey);
        try
        {
            using var res = await http.SendAsync(req);
            if (!res.IsSuccessStatusCode) log.LogWarning("Resend refused an email ({Status})", (int)res.StatusCode);
            return res.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            log.LogWarning(e, "Resend didn't answer");
            return false;
        }
    }
}

/// <summary>
/// No Resend key: nothing's sent. On a developer's own machine the screen shows who it was to and what it was about (a code's in its subject, so
/// they can log in); anywhere else only that there was one: who it was to, and a code, are never in a log.
/// </summary>
public sealed class LoggedEmail(ILogger<LoggedEmail> log, IHostEnvironment env) : IEmail
{
    public bool Real => false;

    private SendResult Show(string to, string subject)
    {
        if (env.IsDevelopment()) Console.Out.WriteLine($"[email:test] to {to}: {subject}");
        else log.LogWarning("An email wasn't sent: there's no Resend key here");
        return new SendResult(true, 200);
    }

    public Task<SendResult> SendMailAsync(Wording.Mail mail) => Task.FromResult(Show(mail.To, mail.Subject));

    public Task<SendResult> SendBatchAsync(IReadOnlyList<Wording.Mail> mails)
    {
        foreach (var m in mails) Show(m.To, m.Subject);
        return Task.FromResult(new SendResult(true, 200));
    }

    public Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null)
    {
        Show(to, subject);
        return Task.FromResult(true);
    }
}

/// <summary>The ways a code goes to a member's mobile (Twilio Verify's channels; CODE_CHANNELS in src/lib/authWords.ts).</summary>
public static class CodeChannels
{
    public const string WhatsApp = "whatsapp", Sms = "sms";

    /// <summary>A channel as asked for: one of the two, or null.</summary>
    public static string? Of(string? asked) => asked is WhatsApp or Sms ? asked : null;
}

/// <summary>The mobile check (startVerification() and checkVerification() in src/lib/sms.ts): Twilio Verify, or in test mode the code 123456.</summary>
public interface IMobileCheck
{
    /// <summary>Whether a code can go by WhatsApp here (Twilio:WhatsApp): else every one is a text message.</summary>
    bool WhatsApp { get; }

    /// <summary>
    /// Sends a code, by text message unless WhatsApp is asked for (and on); true in test mode (nothing sent). Refusals come as
    /// <see cref="MobileCheckException"/>, in words. A code sent again to the same mobile within 10 minutes is the same code,
    /// whichever way it goes, so asking for it the other way never needs a new one.
    /// </summary>
    Task<bool> StartAsync(string mobile, string channel = CodeChannels.Sms);

    /// <summary>Whether the code's right. Throws <see cref="MobileCheckException"/> when Twilio doesn't answer, so nobody's told theirs is wrong.</summary>
    Task<bool> CheckAsync(string mobile, string code);
}

public sealed class MobileCheckException : Exception
{
    /// <summary>Twilio didn't answer: nothing's wrong with the number or the code (migration 176).</summary>
    public bool NoAnswer { get; init; }

    /// <summary>The same, in words that don't blame the member.</summary>
    public static MobileCheckException Down(Exception? inner = null) => new(Wording.OutsideWords.Line("verify"), inner!) { NoAnswer = true };

    public MobileCheckException() { }

    public MobileCheckException(string message) : base(message) { }

    public MobileCheckException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>Twilio Verify, as the website asks it (and by WhatsApp, Channel=whatsapp, once Tyrebiter's sender is set up).</summary>
public sealed class TwilioVerify(HttpClient http, MessageOptions options) : IMobileCheck
{
    public bool WhatsApp => options.TwilioWhatsApp;

    /// <summary>toE164(): an Australian number as +61….</summary>
    public static string E164(string au)
    {
        var d = new string(au.Where(char.IsAsciiDigit).ToArray());
        return d.StartsWith("61", StringComparison.Ordinal) ? "+" + d : d.StartsWith('0') ? "+61" + d[1..] : "+" + d;
    }

    /// <summary>How a code went, for whether they're getting through (Early/Journeys.cs).</summary>
    private static string Way(string? channel) => channel == CodeChannels.WhatsApp ? "whatsapp" : "text";

    private async Task<HttpResponseMessage> PostAsync(string path, Dictionary<string, string> form)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, new Uri($"https://verify.twilio.com/v2/Services/{options.TwilioVerifySid}/{path}")) { Content = new FormUrlEncodedContent(form) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{options.TwilioAccountSid}:{options.TwilioAuthToken}")));
        return await http.SendAsync(req);
    }

    public async Task<bool> StartAsync(string mobile, string channel = CodeChannels.Sms)
    {
        try
        {
            var by = channel == CodeChannels.WhatsApp && WhatsApp ? CodeChannels.WhatsApp : CodeChannels.Sms;
            using var res = await PostAsync("Verifications", new() { ["To"] = E164(mobile), ["Channel"] = by });
            if ((int)res.StatusCode >= 500) throw MobileCheckException.Down();
            if (!res.IsSuccessStatusCode) throw new MobileCheckException("We couldn't send a code to that number. Check it and try again.");
            Early.Journeys.Began("code", Way(by));
            return false;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw MobileCheckException.Down(e);
        }
    }

    public async Task<bool> CheckAsync(string mobile, string code)
    {
        try
        {
            using var res = await PostAsync("VerificationCheck", new() { ["To"] = E164(mobile), ["Code"] = code });
            if ((int)res.StatusCode >= 500) throw MobileCheckException.Down();
            if (!res.IsSuccessStatusCode) return false;
            using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync());
            if (!doc.RootElement.TryGetProperty("status", out var s) || s.ValueKind != JsonValueKind.String || s.GetString() != "approved") return false;
            Early.Journeys.Done("code", Way(doc.RootElement.TryGetProperty("channel", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null));
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            throw MobileCheckException.Down(e);
        }
    }
}

/// <summary>No Twilio: in test mode every code is 123456 and nothing is sent; otherwise it isn't set up.</summary>
public sealed class TestMobileCheck(bool testMode, bool whatsApp = false) : IMobileCheck
{
    public const string Code = "123456";

    public bool WhatsApp => testMode && whatsApp;

    public Task<bool> StartAsync(string mobile, string channel = CodeChannels.Sms)
    {
        if (!testMode) throw new MobileCheckException("SMS verification isn't set up yet.");
        Early.Journeys.Began("code", "text");
        return Task.FromResult(true);
    }

    public Task<bool> CheckAsync(string mobile, string code)
    {
        var right = testMode && code == Code;
        if (right) Early.Journeys.Done("code", "text");
        return Task.FromResult(right);
    }
}

/// <summary>Removing a member's sign-in (Supabase Auth now; our own, OwnAuthAdmin, once sign-in moves across).</summary>
public interface IAuthAdmin
{
    /// <summary>Soft-deletes the sign-in (the email is freed, sale records stay linked): null, or what went wrong.</summary>
    Task<string?> DeleteUserAsync(Guid userId);
}

/// <summary>Supabase Auth's admin API, as supabase-js's auth.admin.deleteUser(id, true) calls it.</summary>
public sealed class SupabaseAuthAdmin(HttpClient http, string url, string serviceKey) : IAuthAdmin
{
    public async Task<string?> DeleteUserAsync(Guid userId)
    {
        using var req = new HttpRequestMessage(HttpMethod.Delete, new Uri($"{url.TrimEnd('/')}/auth/v1/admin/users/{userId}"))
        {
            Content = new StringContent("""{"should_soft_delete":true}""", Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", serviceKey);
        req.Headers.Add("apikey", serviceKey);
        try
        {
            using var res = await http.SendAsync(req);
            if (res.IsSuccessStatusCode) return null;
            // what supabase-js says: msg, message, error_description or error, else the answer itself
            var body = await res.Content.ReadAsStringAsync();
            JsonNode? said = null;
            try
            {
                said = JsonNode.Parse(body);
            }
            catch (JsonException)
            {
                said = null;
            }
            var words = said is JsonObject o ? (string?)(o["msg"] ?? o["message"] ?? o["error_description"] ?? o["error"]) : null;
            return words ?? (body.Length > 0 ? body : $"status {(int)res.StatusCode}");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return e.Message;
        }
    }
}

/// <summary>Nowhere to remove the sign-in from: staff are told to remove it by hand.</summary>
public sealed class NoAuthAdmin : IAuthAdmin
{
    public Task<string?> DeleteUserAsync(Guid userId) => Task.FromResult<string?>("sign-in isn't connected to the API");
}

/// <summary>A text message (sendSms() in src/lib/sms.ts): only staff alerts in the marketplace (members are never texted).</summary>
public interface ISms
{
    /// <summary>False when texts only go to the log (Twilio's Messaging isn't set up).</summary>
    bool Real { get; }

    /// <summary>Whether on-call texts can be replied to (they come from a number, and replies reach /api/oncall/reply): only
    /// then does a page ask for its code back.</summary>
    bool Replies { get; }

    /// <summary>A text. An on-call one (kind health) comes from the on-call number when there is one.</summary>
    Task<SendResult> SendAsync(string to, string body, bool onCall = false);
}

/// <summary>Twilio's Messages API, from the Messaging Service (the registered sender) or the number.</summary>
public sealed class TwilioSms(HttpClient http, MessageOptions options) : ISms
{
    public bool Real => true;

    public bool Replies => options.RepliesReady;

    public async Task<SendResult> SendAsync(string to, string body, bool onCall = false)
    {
        var form = new Dictionary<string, string> { ["To"] = TwilioVerify.E164(to), ["Body"] = body };
        if (onCall && options.OnCallNumber.Length > 0) form["From"] = options.OnCallNumber;
        else if (options.TwilioMessagingServiceSid.Length > 0) form["MessagingServiceSid"] = options.TwilioMessagingServiceSid;
        else if (options.TwilioFrom.Length > 0) form["From"] = options.TwilioFrom;
        else form["From"] = options.OnCallNumber;
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri($"https://api.twilio.com/2010-04-01/Accounts/{options.TwilioAccountSid}/Messages.json"))
        {
            Content = new FormUrlEncodedContent(form),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{options.TwilioAccountSid}:{options.TwilioAuthToken}")));
        try
        {
            using var res = await http.SendAsync(req);
            if (res.IsSuccessStatusCode) return new SendResult(true, (int)res.StatusCode);
            var text = await res.Content.ReadAsStringAsync();
            return new SendResult(false, (int)res.StatusCode, text.Length > 300 ? text[..300] : text, SendResult.WaitOf(res));
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return new SendResult(false, 0, e.Message.Length > 200 ? e.Message[..200] : e.Message);
        }
    }
}

/// <summary>No Twilio Messaging: nothing's sent. On a developer's own machine the screen shows it; who it was to is never in a log.</summary>
public sealed class LoggedSms(ILogger<LoggedSms> log, IHostEnvironment env) : ISms
{
    public bool Real => false;

    public bool Replies => false;

    public Task<SendResult> SendAsync(string to, string body, bool onCall = false)
    {
        if (env.IsDevelopment()) Console.Out.WriteLine($"[sms:test] to {to}: {body}");
        else log.LogWarning("A text wasn't sent: Twilio isn't set up here");
        return Task.FromResult(new SendResult(true, 200));
    }
}
