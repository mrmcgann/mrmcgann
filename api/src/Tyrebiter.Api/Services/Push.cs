using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Push notifications to the apps (sendPushRows() in src/lib/push.ts).</summary>
public interface IPush
{
    /// <summary>Sends a batch of push rows: the outbox ids that are done, and those to try again.</summary>
    Task<(List<long> Ok, List<(long Id, string Err)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows);
}

/// <summary>
/// Expo's push service (which talks to Apple and Google), as the website sends: one message per device (at most ten a
/// member), 100 a request, a fifth of a second apart; a device Expo says is gone is switched off. Phase 3 moves this to
/// Apple's and Google's own services.
/// </summary>
public sealed class ExpoPush(HttpClient http, Db db, MessageOptions options) : IPush
{
    private static readonly HashSet<string> Urgent = ["outbid", "won", "account", "seller", "ending"];

    /// <summary>clip(): at most n characters, a cut one ending in "…".</summary>
    private static string Clip(string s, int n) => s.Length > n ? Js.TrimEnd(s[..(n - 1)]) + "…" : s;

    private static JsonObject Message(OutboxRow r, string token) => new()
    {
        ["to"] = token,
        ["title"] = Clip(r.Title, 90),
        ["body"] = Clip(r.Body ?? "", 220),
        ["data"] = new JsonObject { ["link"] = r.Link ?? "", ["kind"] = r.Kind },
        ["sound"] = "default",
        ["priority"] = Urgent.Contains(r.Kind) ? "high" : "default",
        // the Android channels the app makes: bids (outbid, ending soon), updates (everything else)
        ["channelId"] = r.Kind is "outbid" or "ending" ? "bids" : "updates",
    };

    public async Task<(List<long> Ok, List<(long Id, string Err)> Bad)> SendAsync(IReadOnlyList<OutboxRow> rows)
    {
        var ok = new List<long>();
        var bad = new List<(long, string)>();
        if (rows.Count == 0) return (ok, bad);
        if (options.PushDisabled) return (rows.Select((r) => r.Id).ToList(), bad);
        var tokens = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        try
        {
            var users = rows.Select((r) => r.To).Distinct(StringComparer.Ordinal).ToArray();
            var targets = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(t)), '[]')::text from push_targets($1::uuid[]) t", [users]) ?? "[]")!.AsArray();
            foreach (var t in targets.OfType<JsonObject>())
            {
                var user = (string)t["user_id"]!;
                if (!tokens.TryGetValue(user, out var list)) tokens[user] = list = [];
                list.Add((string)t["token"]!);
            }
        }
        catch (NpgsqlException e)
        {
            return (ok, rows.Select((r) => (r.Id, $"targets: {e.Message}")).ToList());
        }

        // one message per device; which outbox row each came from
        var msgs = new List<(long Row, JsonObject Message)>();
        foreach (var r in rows)
        {
            var list = tokens.GetValueOrDefault(r.To) ?? [];
            if (list.Count == 0) { ok.Add(r.Id); continue; } // the app was removed since it was queued: nothing to send
            foreach (var t in list.Take(10)) msgs.Add((r.Id, Message(r, t)));
        }
        var delivered = new HashSet<long>();
        var failed = new Dictionary<long, string>();
        var dead = new List<string>();
        for (var i = 0; i < msgs.Count; i += 100)
        {
            var chunk = msgs.Skip(i).Take(100).ToList();
            if (i > 0) await Task.Delay(200);
            JsonArray? tickets = null;
            var err = "";
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, new Uri("https://exp.host/--/api/v2/push/send"))
                {
                    Content = new StringContent(new JsonArray(chunk.Select((c) => (JsonNode?)c.Message.DeepClone()).ToArray()).ToJsonString(), Encoding.UTF8, "application/json"),
                };
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                if (options.ExpoAccessToken.Length > 0) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ExpoAccessToken);
                using var res = await http.SendAsync(req);
                var j = await ReadJsonAsync(res);
                if (res.IsSuccessStatusCode && j?["data"] is JsonArray data) tickets = data;
                else err = $"{(int)res.StatusCode} {(string?)j?["errors"]?[0]?["message"] ?? ""}".Trim();
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
            {
                err = e.Message.Length > 200 ? e.Message[..200] : e.Message;
            }
            for (var k = 0; k < chunk.Count; k++)
            {
                var (row, m) = chunk[k];
                if (tickets is null || k >= tickets.Count || tickets[k] is not JsonObject t) { failed[row] = err.Length > 0 ? err : "no ticket"; continue; }
                if ((string?)t["status"] == "ok") { delivered.Add(row); continue; }
                var error = (string?)t["details"]?["error"];
                if (error == "DeviceNotRegistered") { dead.Add((string)m["to"]!); delivered.Add(row); continue; } // nothing to retry
                var why = $"{error ?? ""} {(string?)t["message"]}".Trim();
                failed[row] = why.Length > 200 ? why[..200] : why;
            }
        }
        if (dead.Count > 0)
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select disable_push_tokens($1)::text", [dead.ToArray()]);
            }
            catch (NpgsqlException)
            {
                // switched off next time
            }
        }
        foreach (var id in msgs.Select((m) => m.Row).Distinct())
        {
            if (delivered.Contains(id)) ok.Add(id);
            else bad.Add((id, failed.GetValueOrDefault(id) ?? "not sent"));
        }
        return (ok, bad);
    }

    private static async Task<JsonNode?> ReadJsonAsync(HttpResponseMessage res)
    {
        try
        {
            return JsonNode.Parse(await res.Content.ReadAsStringAsync());
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
