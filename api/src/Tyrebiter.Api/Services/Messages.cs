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
}

/// <summary>One email sent straight away (sendEmail() in src/lib/email.ts): for staff and one-off notes, never in a loop (alerts go through the outbox).</summary>
public interface IEmail
{
    /// <summary>Sends it (replies going to replyTo when given); false when the sender refused.</summary>
    Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null);
}

/// <summary>Resend, as the website sends: from Email__From, text only.</summary>
public sealed class ResendEmail(HttpClient http, MessageOptions options, ILogger<ResendEmail> log) : IEmail
{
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

/// <summary>No Resend key: the email is written to the log, as the website's test mode does.</summary>
public sealed class LoggedEmail(ILogger<LoggedEmail> log) : IEmail
{
    public Task<bool> SendAsync(string to, string subject, string text, string? replyTo = null)
    {
        log.LogInformation("[email:test] to {To}: {Subject}", to, subject);
        return Task.FromResult(true);
    }
}

/// <summary>The mobile check (startVerification() and checkVerification() in src/lib/sms.ts): Twilio Verify, or in test mode the code 123456.</summary>
public interface IMobileCheck
{
    /// <summary>Sends a code; true in test mode (no SMS sent). Refusals come as <see cref="MobileCheckException"/>, in words.</summary>
    Task<bool> StartAsync(string mobile);

    Task<bool> CheckAsync(string mobile, string code);
}

public sealed class MobileCheckException : Exception
{
    public MobileCheckException() { }

    public MobileCheckException(string message) : base(message) { }

    public MobileCheckException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>Twilio Verify, as the website asks it.</summary>
public sealed class TwilioVerify(HttpClient http, MessageOptions options) : IMobileCheck
{
    /// <summary>toE164(): an Australian number as +61….</summary>
    public static string E164(string au)
    {
        var d = new string(au.Where(char.IsAsciiDigit).ToArray());
        return d.StartsWith("61", StringComparison.Ordinal) ? "+" + d : d.StartsWith('0') ? "+61" + d[1..] : "+" + d;
    }

    private async Task<HttpResponseMessage> PostAsync(string path, Dictionary<string, string> form)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, new Uri($"https://verify.twilio.com/v2/Services/{options.TwilioVerifySid}/{path}")) { Content = new FormUrlEncodedContent(form) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{options.TwilioAccountSid}:{options.TwilioAuthToken}")));
        return await http.SendAsync(req);
    }

    public async Task<bool> StartAsync(string mobile)
    {
        try
        {
            using var res = await PostAsync("Verifications", new() { ["To"] = E164(mobile), ["Channel"] = "sms" });
            if (!res.IsSuccessStatusCode) throw new MobileCheckException("We couldn't send a code to that number. Check it and try again.");
            return false;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new MobileCheckException("We couldn't send a code to that number. Check it and try again.", e);
        }
    }

    public async Task<bool> CheckAsync(string mobile, string code)
    {
        try
        {
            using var res = await PostAsync("VerificationCheck", new() { ["To"] = E164(mobile), ["Code"] = code });
            if (!res.IsSuccessStatusCode) return false;
            using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync());
            return doc.RootElement.TryGetProperty("status", out var s) && s.ValueKind == JsonValueKind.String && s.GetString() == "approved";
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            return false;
        }
    }
}

/// <summary>No Twilio: in test mode every code is 123456 and nothing is sent; otherwise it isn't set up.</summary>
public sealed class TestMobileCheck(bool testMode) : IMobileCheck
{
    public const string Code = "123456";

    public Task<bool> StartAsync(string mobile) => testMode ? Task.FromResult(true) : throw new MobileCheckException("SMS verification isn't set up yet.");

    public Task<bool> CheckAsync(string mobile, string code) => Task.FromResult(testMode && code == Code);
}

/// <summary>Removing a member's sign-in (Supabase Auth now; Identity Platform once sign-in moves).</summary>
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
