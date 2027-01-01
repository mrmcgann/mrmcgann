using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Google.Apis.Auth.OAuth2;

namespace Tyrebiter.Api.Updates;

/// <summary>Google said no, or couldn't be reached however many times it was asked.</summary>
public sealed class CloudException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Who we are to Google: the account this runs as, or a pass that's been given (the rehearsals' stand-ins take one).</summary>
public sealed class CloudToken(string given = "")
{
    private GoogleCredential? credential;

    public async Task<string> GetAsync(CancellationToken ct)
    {
        if (given.Length > 0) return given;
        credential ??= (await GoogleCredential.GetApplicationDefaultAsync(ct)).CreateScoped("https://www.googleapis.com/auth/cloud-platform");
        return await ((ITokenAccess)credential).GetAccessTokenForRequestAsync(null, ct);
    }
}

/// <summary>
/// Asking Google's own controls for something, by their published addresses (the updater's and the backup city's jobs). Everything asked can
/// be asked again safely, so it's asked again until it's answered: a change says how things should be, never what to do to them.
/// </summary>
public sealed class CloudApi(HttpClient http, CloudToken token, int pollMs, Action<string>? say = null)
{
    /// <summary>How many times something's asked for before it's given up on (about a minute and a half), unless it's said.</summary>
    private const int Tries = 8;

    /// <summary>
    /// Asks until there's an answer: nothing's lost by asking twice. What Google refuses (a setting that's wrong, something we aren't
    /// allowed) is said at once, as it says it.
    /// </summary>
    public async Task<JsonObject> AskAsync(HttpMethod method, string url, JsonNode? body, CancellationToken ct, int tries = Tries)
    {
        for (var go = 1; ; go++)
        {
            string why;
            Exception? inner = null;
            try
            {
                using var ask = new HttpRequestMessage(method, url);
                ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await token.GetAsync(ct));
                if (body is not null) ask.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromSeconds(20));
                using var answer = await http.SendAsync(ask, limit.Token);
                var said = await answer.Content.ReadAsStringAsync(limit.Token);
                if (answer.IsSuccessStatusCode) return (said.Length > 0 ? JsonNode.Parse(said) as JsonObject : null) ?? [];
                why = $"Google answered {(int)answer.StatusCode} to {method.Method} {Short(url)}: {Reason(said)}";
                if (answer.StatusCode is not (HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout or HttpStatusCode.Conflict) && (int)answer.StatusCode < 500)
                    throw new CloudException(why);
            }
            catch (Exception e) when (e is HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested))
            {
                why = $"Google didn't answer {method.Method} {Short(url)}";
                inner = e;
            }
            if (go >= tries) throw new CloudException(why, inner);
            var pause = Math.Min(15, Math.Pow(2, go - 1)) * (0.5 + RandomNumberGenerator.GetInt32(500) / 1000.0);
            say?.Invoke($"{why}. Asking again in {pause.ToString("0.0", CultureInfo.InvariantCulture)} seconds.");
            await Task.Delay(TimeSpan.FromSeconds(pause), ct);
        }
    }

    /// <summary>The same, or null when Google says there's no such thing.</summary>
    public async Task<JsonObject?> FindAsync(string url, CancellationToken ct, int tries = Tries)
    {
        try { return await AskAsync(HttpMethod.Get, url, null, ct, tries); }
        catch (CloudException e) when (e.Message.StartsWith("Google answered 404", StringComparison.Ordinal)) { return null; }
    }

    private static string Short(string url) => new Uri(url).AbsolutePath;

    /// <summary>What it says is wrong, from its own answer ({ error: { message } }).</summary>
    private static string Reason(string said)
    {
        try
        {
            if (JsonNode.Parse(said)?["error"]?["message"] is { } m) return m.ToString();
        }
        catch (System.Text.Json.JsonException)
        {
            // not one of its own
        }
        return said.Length > 200 ? said[..200] : said;
    }

    /// <summary>Waits for something Google's begun (<paramref name="at"/>: where its operations are asked after), saying so to whoever's looking after it.</summary>
    public async Task<JsonObject> WaitAsync(string at, JsonObject operation, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var until = Environment.TickCount64 + seconds * 1000L;
        while (operation["done"]?.GetValue<bool>() != true)
        {
            if (Environment.TickCount64 > until) throw new CloudException($"Google hadn't finished after {seconds} seconds.");
            await Task.Delay(pollMs, ct);
            if (meanwhile is not null) await meanwhile();
            operation = await AskAsync(HttpMethod.Get, $"{at}/{operation["name"]}", null, ct);
        }
        if (operation["error"] is JsonObject wrong) throw new CloudException(wrong["message"]?.ToString() ?? "Google couldn't do it, and didn't say why.");
        return operation;
    }
}
