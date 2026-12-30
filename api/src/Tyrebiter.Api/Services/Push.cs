using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Google.Apis.Auth.OAuth2;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Push notifications to the apps (sendPushRows() in src/lib/push.ts, and the native apps' own services).</summary>
public interface IPush
{
    /// <summary>Sends a batch of push rows: the outbox ids that are done, and those to try again.</summary>
    Task<(List<long> Ok, List<(long Id, string Err, bool Later)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows);
}

/// <summary>
/// One push to one device, as every service sends it. Act is what can be done from the alert itself (migration 174:
/// {"do":"again","lot":12}), which the native apps show as its button; none on most of them.
/// </summary>
public sealed record PushMessage(long Row, string Token, string Service, string Kind, string Title, string Body, string Link, int Unread, JsonObject? Act = null)
{
    /// <summary>Outbid, won, account, selling and closing-soon alerts go at once, and so does anything that can be answered;
    /// the rest when it suits the phone.</summary>
    public bool Urgent => Act is not null || Pushes.Urgent.Contains(Kind);

    /// <summary>Which button the alert has: the act's own name ("again"), or none.</summary>
    public string Do => (string?)Act?["do"] ?? "";

    /// <summary>The Android channels the apps make: bids (outbid, closing soon), updates (everything else).</summary>
    public string Channel => Kind is "outbid" or "ending" ? "bids" : "updates";
}

public enum PushOutcome
{
    Sent,
    /// <summary>The service says the token is no good any more (the app was removed, or alerts turned off): switched off.</summary>
    Gone,
    /// <summary>Not now: too many at once, the service is having trouble, or it didn't answer. Sent again, never counted against it.</summary>
    Later,
    Failed,
}

public readonly record struct PushResult(PushOutcome Outcome, string Error = "");

/// <summary>A push service: Expo's (the first app), Apple's (APNs, the iPhone app) or Google's (FCM, the Android app).</summary>
public interface IPushService
{
    /// <summary>Whether it sends a device's pushes, by the service the device registered with.</summary>
    bool Handles(string service);

    /// <summary>Why it can't send from here (its keys aren't set), or null when it can.</summary>
    string? NotSetUp { get; }

    /// <summary>Sends each message: one result each, in the same order.</summary>
    Task<PushResult[]> SendAsync(IReadOnlyList<PushMessage> messages, CancellationToken cancel = default);
}

/// <summary>
/// The outbox's pushes, to every device each member has (ten at most, newest first), each through its own service: the
/// iPhone app's through Apple's push service, the Android app's through Google's, and the first app's through Expo's
/// until it's retired. A row is done once any of the member's devices has it; a token a service says is gone is switched
/// off. A service that isn't set up here says so, and its pushes are tried again (Site health shows them failing).
/// </summary>
public sealed class Pushes(Db db, MessageOptions options, IEnumerable<IPushService> services) : IPush
{
    internal static readonly HashSet<string> Urgent = ["outbid", "won", "account", "seller", "ending"];
    private readonly IPushService[] services = [.. services];

    /// <summary>clip(): at most n characters, a cut one ending in "…".</summary>
    internal static string Clip(string s, int n) => s.Length > n ? Js.TrimEnd(s[..(n - 1)]) + "…" : s;

    private static string Short(string s) => s.Length > 200 ? s[..200] : s;

    public async Task<(List<long> Ok, List<(long Id, string Err, bool Later)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows)
    {
        var ok = new List<long>();
        var bad = new List<(long, string, bool)>();
        if (rows.Count == 0) return (ok, bad);
        if (options.PushDisabled) return (rows.Select((r) => r.Id).ToList(), bad);
        var devices = new Dictionary<string, List<(string Token, string Service, int Unread)>>(StringComparer.Ordinal);
        try
        {
            var users = rows.Select((r) => r.To).Distinct(StringComparer.Ordinal).ToArray();
            var targets = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(t)), '[]')::text from push_device_targets($1::uuid[]) t", [users]) ?? "[]")!.AsArray();
            foreach (var t in targets.OfType<JsonObject>())
            {
                var user = (string)t["user_id"]!;
                if (!devices.TryGetValue(user, out var list)) devices[user] = list = [];
                list.Add(((string)t["token"]!, (string)t["service"]!, (int?)t["unread"] ?? 0));
            }
        }
        catch (NpgsqlException e)
        {
            return (ok, rows.Select((r) => (r.Id, $"targets: {e.Message}", true)).ToList());
        }

        var msgs = new List<PushMessage>();
        foreach (var r in rows)
        {
            var list = devices.GetValueOrDefault(r.To) ?? [];
            if (list.Count == 0) { ok.Add(r.Id); continue; } // the app was removed since it was queued: nothing to send
            foreach (var d in list.Take(10)) msgs.Add(new PushMessage(r.Id, d.Token, d.Service, r.Kind, Clip(r.Title, 90), Clip(r.Body ?? "", 220), r.Link ?? "", d.Unread, r.Meta?["act"] as JsonObject));
        }
        var delivered = new HashSet<long>();
        var failed = new Dictionary<long, string>();
        var later = new Dictionary<long, string>();
        var gone = new List<string>();
        await Task.WhenAll(msgs.GroupBy((m) => m.Service, StringComparer.Ordinal).Select(async (group) =>
        {
            var list = group.ToList();
            var service = services.FirstOrDefault((s) => s.Handles(group.Key));
            var why = service is null ? $"nothing sends {group.Key} pushes" : service.NotSetUp;
            PushResult[] results;
            if (why is not null) results = [.. list.Select((_) => new PushResult(PushOutcome.Failed, why))];
            else
            {
                try
                {
                    results = await service!.SendAsync(list);
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException or CryptographicException or FormatException or ArgumentException
                    or JsonException or IOException or Google.Apis.Auth.OAuth2.Responses.TokenResponseException)
                {
                    results = [.. list.Select((_) => new PushResult(e is HttpRequestException or TaskCanceledException or IOException ? PushOutcome.Later : PushOutcome.Failed, Short(e.Message)))];
                }
            }
            lock (delivered)
            {
                for (var i = 0; i < list.Count; i++)
                {
                    var res = i < results.Length ? results[i] : new PushResult(PushOutcome.Failed, "no answer");
                    switch (res.Outcome)
                    {
                        case PushOutcome.Sent:
                            delivered.Add(list[i].Row);
                            break;
                        case PushOutcome.Gone:
                            // nothing to try again on that device
                            gone.Add(list[i].Token);
                            delivered.Add(list[i].Row);
                            break;
                        case PushOutcome.Later:
                            later.TryAdd(list[i].Row, Short(res.Error.Length > 0 ? res.Error : "not now"));
                            break;
                        default:
                            failed.TryAdd(list[i].Row, Short(res.Error.Length > 0 ? res.Error : "not sent"));
                            break;
                    }
                }
            }
        }));
        if (gone.Count > 0)
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select disable_push_tokens($1)::text", [gone.ToArray()]);
            }
            catch (NpgsqlException)
            {
                // switched off next time
            }
        }
        foreach (var id in msgs.Select((m) => m.Row).Distinct())
        {
            // to one of their devices is enough
            if (delivered.Contains(id)) ok.Add(id);
            else if (later.TryGetValue(id, out var notNow)) bad.Add((id, notNow, true));
            else bad.Add((id, failed.GetValueOrDefault(id) ?? "not sent", false));
        }
        return (ok, bad);
    }

    /// <summary>Too many at once, or it's having trouble: the same message is good later.</summary>
    internal static bool NotNow(HttpResponseMessage res) => (int)res.StatusCode is 429 or >= 500;

    /// <summary>Sends each message through send(), several at once (each service's own requests are one a device).</summary>
    internal static async Task<PushResult[]> EachAsync(IReadOnlyList<PushMessage> messages, int atOnce, Func<PushMessage, Task<PushResult>> send)
    {
        var results = new PushResult[messages.Count];
        var next = -1;
        await Task.WhenAll(Enumerable.Range(0, Math.Min(atOnce, messages.Count)).Select(async (_) =>
        {
            int i;
            while ((i = Interlocked.Increment(ref next)) < messages.Count)
            {
                try
                {
                    results[i] = await send(messages[i]);
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException)
                {
                    results[i] = new PushResult(PushOutcome.Later, Short(e.Message));
                }
            }
        }));
        return results;
    }

    internal static async Task<JsonNode?> ReadJsonAsync(HttpResponseMessage res, CancellationToken cancel = default)
    {
        try
        {
            return JsonNode.Parse(await res.Content.ReadAsStringAsync(cancel));
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

/// <summary>
/// Expo's push service (which talks to Apple and Google), for the first app until it's retired, as the website sends: 100
/// messages a request, a fifth of a second apart; a device Expo says is gone is switched off.
/// </summary>
public sealed class ExpoPush(HttpClient http, MessageOptions options) : IPushService
{
    public bool Handles(string service) => service == "expo";

    /// <summary>Expo needs no key (an access token only when its "enhanced push security" is on).</summary>
    public string? NotSetUp => null;

    internal static JsonObject Message(PushMessage m) => new()
    {
        ["to"] = m.Token,
        ["title"] = m.Title,
        ["body"] = m.Body,
        ["data"] = new JsonObject { ["link"] = m.Link, ["kind"] = m.Kind },
        ["sound"] = "default",
        ["priority"] = m.Urgent ? "high" : "default",
        ["channelId"] = m.Channel,
    };

    public async Task<PushResult[]> SendAsync(IReadOnlyList<PushMessage> messages, CancellationToken cancel = default)
    {
        var results = new PushResult[messages.Count];
        for (var i = 0; i < messages.Count; i += 100)
        {
            var chunk = messages.Skip(i).Take(100).ToList();
            if (i > 0) await Task.Delay(200, cancel);
            JsonArray? tickets = null;
            var err = "";
            var later = false;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("https://exp.host/--/api/v2/push/send"))
                {
                    Content = new StringContent(new JsonArray([.. chunk.Select((m) => (JsonNode?)Message(m))]).ToJsonString(), Encoding.UTF8, "application/json"),
                };
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                if (options.ExpoAccessToken.Length > 0) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ExpoAccessToken);
                using var res = await http.SendAsync(req, cancel);
                var j = await Pushes.ReadJsonAsync(res, cancel);
                if (res.IsSuccessStatusCode && j?["data"] is JsonArray data) tickets = data;
                else (err, later) = ($"{(int)res.StatusCode} {(string?)j?["errors"]?[0]?["message"] ?? ""}".Trim(), Pushes.NotNow(res));
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
            {
                (err, later) = (e.Message, true);
            }
            for (var k = 0; k < chunk.Count; k++)
            {
                if (tickets is null || k >= tickets.Count || tickets[k] is not JsonObject t) { results[i + k] = new(later ? PushOutcome.Later : PushOutcome.Failed, err.Length > 0 ? err : "no ticket"); continue; }
                if ((string?)t["status"] == "ok") { results[i + k] = new(PushOutcome.Sent); continue; }
                var error = (string?)t["details"]?["error"];
                results[i + k] = error == "DeviceNotRegistered" ? new(PushOutcome.Gone) : new(error == "MessageRateExceeded" ? PushOutcome.Later : PushOutcome.Failed, $"{error ?? ""} {(string?)t["message"]}".Trim());
            }
        }
        return results;
    }
}

/// <summary>
/// Apple's push service (APNs), the iPhone app's alerts, the way the reference site's iPhone app gets its own: HTTP/2, one request
/// a device, with a provider token signed with our key from developer.apple.com (ES256), made again every 50 minutes (Apple
/// takes one up to an hour old, and a new one at most every 20 minutes). A development build's device goes to Apple's
/// sandbox. The number on the app's icon is the member's unread notifications.
/// </summary>
public sealed class ApplePush(HttpClient http, MessageOptions options, TimeProvider? clock = null) : IPushService
{
    internal const string Live = "https://api.push.apple.com";
    internal const string Sandbox = "https://api.sandbox.push.apple.com";
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private readonly object gate = new();
    private (string Jwt, DateTimeOffset At)? token;

    public bool Handles(string service) => service is "apns" or "apns_sandbox";

    public string? NotSetUp => options.ApnsKeyId.Length == 0 || options.ApnsTeamId.Length == 0 || options.ApnsPrivateKey.Length == 0
        ? "Apple's push service isn't set up here (Apns__KeyId, Apns__TeamId and Apns__PrivateKey)" : null;

    private static string B64(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>The provider token: kept 50 minutes; a fresh one when Apple says it's expired (but never within 20 minutes of the last).</summary>
    internal string ProviderToken(bool fresh = false)
    {
        lock (gate)
        {
            var now = time.GetUtcNow();
            if (token is { } t && now - t.At < (fresh ? TimeSpan.FromMinutes(20) : TimeSpan.FromMinutes(50))) return t.Jwt;
            var header = B64(JsonSerializer.SerializeToUtf8Bytes(new JsonObject { ["alg"] = "ES256", ["kid"] = options.ApnsKeyId }));
            var claims = B64(JsonSerializer.SerializeToUtf8Bytes(new JsonObject { ["iss"] = options.ApnsTeamId, ["iat"] = now.ToUnixTimeSeconds() }));
            using var ec = ECDsa.Create();
            ImportKey(ec, options.ApnsPrivateKey);
            // the signature as JWS wants it: r and s side by side (SignData's own format)
            var signature = ec.SignData(Encoding.ASCII.GetBytes($"{header}.{claims}"), HashAlgorithmName.SHA256);
            var jwt = $"{header}.{claims}.{B64(signature)}";
            token = (jwt, now);
            return jwt;
        }
    }

    /// <summary>The key as Apple gives it (the .p8 file's PEM), or that PEM in base64, or the key's bytes in base64.</summary>
    internal static void ImportKey(ECDsa ec, string key)
    {
        var text = key.Trim();
        if (!text.Contains("-----BEGIN", StringComparison.Ordinal))
        {
            var bytes = Convert.FromBase64String(text);
            var decoded = Encoding.UTF8.GetString(bytes);
            if (!decoded.Contains("-----BEGIN", StringComparison.Ordinal))
            {
                ec.ImportPkcs8PrivateKey(bytes, out _);
                return;
            }
            text = decoded;
        }
        ec.ImportFromPem(text);
    }

    /// <summary>What the iPhone shows (the alert, its sound, the number on the icon, and its button: the app has a category
    /// for each act, and a watch shows the same one), and where tapping it goes.</summary>
    internal static JsonObject Payload(PushMessage m)
    {
        var aps = new JsonObject
        {
            ["alert"] = new JsonObject { ["title"] = m.Title, ["body"] = m.Body },
            ["sound"] = "default",
            ["badge"] = m.Unread,
            // a kind's alerts group together in Notification Centre
            ["thread-id"] = m.Kind,
        };
        var payload = new JsonObject { ["aps"] = aps, ["link"] = m.Link, ["kind"] = m.Kind };
        if (m.Act is null) return payload;
        aps["category"] = m.Do;
        payload["act"] = m.Act.DeepClone();
        return payload;
    }

    public Task<PushResult[]> SendAsync(IReadOnlyList<PushMessage> messages, CancellationToken cancel = default) =>
        Pushes.EachAsync(messages, 64, (m) => OneAsync(m, again: false, cancel));

    private async Task<PushResult> OneAsync(PushMessage m, bool again, CancellationToken cancel)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{(m.Service == "apns_sandbox" ? Sandbox : Live)}/3/device/{m.Token}")
        {
            Version = HttpVersion.Version20,
            VersionPolicy = HttpVersionPolicy.RequestVersionExact,
            Content = new StringContent(Payload(m).ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("bearer", ProviderToken(fresh: again));
        req.Headers.TryAddWithoutValidation("apns-topic", options.ApnsTopic);
        req.Headers.TryAddWithoutValidation("apns-push-type", "alert");
        req.Headers.TryAddWithoutValidation("apns-priority", m.Urgent ? "10" : "5");
        using var res = await http.SendAsync(req, cancel);
        if (res.IsSuccessStatusCode) return new(PushOutcome.Sent);
        var reason = (string?)(await Pushes.ReadJsonAsync(res, cancel))?["reason"] ?? "";
        if (res.StatusCode == HttpStatusCode.Gone || reason is "BadDeviceToken" or "DeviceTokenNotForTopic" or "Unregistered") return new(PushOutcome.Gone);
        if (!again && reason is "ExpiredProviderToken" or "InvalidProviderToken") return await OneAsync(m, again: true, cancel);
        return new(Pushes.NotNow(res) ? PushOutcome.Later : PushOutcome.Failed, $"{(int)res.StatusCode} {reason}".Trim());
    }
}

/// <summary>
/// Google's push service (Firebase Cloud Messaging, its HTTP v1 API), the Android app's alerts, the way the reference site's
/// Android app gets its own: one request a device, signed in as the API's own service account (or the key given) with the
/// messaging scope. The alert shows in the app's own channel, with the member's unread count.
/// </summary>
public sealed class GooglePush(HttpClient http, MessageOptions options, Func<CancellationToken, Task<string>>? accessToken = null) : IPushService
{
    private const string Scope = "https://www.googleapis.com/auth/firebase.messaging";
    private GoogleCredential? credential;

    public bool Handles(string service) => service == "fcm";

    public string? NotSetUp => options.FcmProjectId.Length == 0
        ? "Google's push service isn't set up here (Fcm__ProjectId, with the API's service account allowed to send)" : null;

    private async Task<string> TokenAsync(CancellationToken cancel)
    {
        if (accessToken is not null) return await accessToken(cancel);
        if (credential is null)
        {
            GoogleCredential c;
            if (options.FcmServiceAccount.Length > 0)
            {
                var key = options.FcmServiceAccount;
                var json = key.TrimStart().StartsWith('{') ? key : Encoding.UTF8.GetString(Convert.FromBase64String(key));
                c = CredentialFactory.FromJson<ServiceAccountCredential>(json).ToGoogleCredential();
            }
            else
            {
                c = await GoogleCredential.GetApplicationDefaultAsync(cancel);
            }
            credential = c.CreateScoped(Scope);
        }
        return await ((ITokenAccess)credential).GetAccessTokenForRequestAsync(null, cancel);
    }

    /// <summary>
    /// What the phone shows (in the app's channel, with the unread count), and where tapping it goes. An alert with a button
    /// goes as data alone: Android's own drawing of a message has nowhere to put one, so the app draws that one itself
    /// (push/Messaging.kt), and it goes at once, as Google asks of a message that shows something.
    /// </summary>
    internal static JsonObject Message(PushMessage m)
    {
        if (m.Act is not null)
            return new()
            {
                ["message"] = new JsonObject
                {
                    ["token"] = m.Token,
                    // every value is text
                    ["data"] = new JsonObject
                    {
                        ["link"] = m.Link, ["kind"] = m.Kind, ["title"] = m.Title, ["body"] = m.Body, ["channel"] = m.Channel,
                        ["unread"] = m.Unread.ToString(System.Globalization.CultureInfo.InvariantCulture), ["act"] = m.Act.ToJsonString(),
                    },
                    ["android"] = new JsonObject { ["priority"] = "HIGH" },
                },
            };
        return new()
        {
            ["message"] = new JsonObject
            {
                ["token"] = m.Token,
                ["notification"] = new JsonObject { ["title"] = m.Title, ["body"] = m.Body },
                ["data"] = new JsonObject { ["link"] = m.Link, ["kind"] = m.Kind },
                ["android"] = new JsonObject
                {
                    ["priority"] = m.Urgent ? "HIGH" : "NORMAL",
                    ["notification"] = new JsonObject { ["channel_id"] = m.Channel, ["sound"] = "default", ["notification_count"] = m.Unread },
                },
            },
        };
    }

    public async Task<PushResult[]> SendAsync(IReadOnlyList<PushMessage> messages, CancellationToken cancel = default)
    {
        var bearer = await TokenAsync(cancel);
        var url = $"https://fcm.googleapis.com/v1/projects/{Uri.EscapeDataString(options.FcmProjectId)}/messages:send";
        return await Pushes.EachAsync(messages, 64, async (m) =>
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(Message(m).ToJsonString(), Encoding.UTF8, "application/json") };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
            using var res = await http.SendAsync(req, cancel);
            if (res.IsSuccessStatusCode) return new(PushOutcome.Sent);
            var error = (await Pushes.ReadJsonAsync(res, cancel))?["error"];
            var code = (error?["details"] as JsonArray)?.OfType<JsonObject>().Select((d) => (string?)d["errorCode"]).FirstOrDefault((c) => c is not null) ?? "";
            var message = (string?)error?["message"] ?? "";
            // a token from an app that's gone, or from another Firebase project, never works again
            if (code is "UNREGISTERED" or "SENDER_ID_MISMATCH" || (code == "INVALID_ARGUMENT" && message.Contains("registration token", StringComparison.OrdinalIgnoreCase)))
                return new(PushOutcome.Gone);
            return new(Pushes.NotNow(res) ? PushOutcome.Later : PushOutcome.Failed, $"{(int)res.StatusCode} {(code.Length > 0 ? code : (string?)error?["status"] ?? "")} {message}".Trim());
        });
    }
}
