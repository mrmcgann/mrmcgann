using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Ask Claude's settings: Anthropic__ApiKey (shared with the briefing), Anthropic__AskModel and Anthropic__BaseUrl.</summary>
public sealed class AskOptions
{
    public string Model { get; set; } = "claude-sonnet-5-6";
    public string BaseUrl { get; set; } = "https://api.anthropic.com";
}

/// <summary>Claude didn't answer, in the panel's words.</summary>
public sealed class ClaudeChatException : Exception
{
    public ClaudeChatException() { }

    public ClaudeChatException(string message) : base(message) { }

    public ClaudeChatException(string message, Exception inner) : base(message, inner) { }

    /// <summary>Anthropic's answer that wasn't one: its status (0 when it never answered) and what it said.</summary>
    public ClaudeChatException(string message, int status, string said) : base(message)
    {
        Status = status;
        Said = said;
    }

    public int Status { get; }

    public string Said { get; } = "";
}

/// <summary>Anthropic's Messages API, one request at a time (with tools).</summary>
public interface IClaudeChat
{
    bool Ready { get; }

    /// <summary>Claude's answer to one request (Anthropic's JSON); a refusal throws, in the panel's words.</summary>
    Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default);

    /// <summary>The same, for something it may think about for a few minutes, with nobody waiting (Early/Causes.cs).</summary>
    Task<JsonObject> ThinkAsync(JsonObject request, CancellationToken cancel = default) => SendAsync(request, cancel);
}

public sealed class NoClaudeChat : IClaudeChat
{
    public bool Ready => false;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default) =>
        throw new ClaudeChatException(AuthWords.Fill(AskWords.Word("needsKey"), new Dictionary<string, string> { ["key"] = HealthChecks.HostWord("cloud", "askKey") }));
}

public sealed class AnthropicChat(HttpClient http, string apiKey, IOptions<AskOptions> options) : IClaudeChat
{
    public bool Ready => true;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default) => AskAsync(request, 60, cancel);

    public Task<JsonObject> ThinkAsync(JsonObject request, CancellationToken cancel = default) => AskAsync(request, 200, cancel);

    private async Task<JsonObject> AskAsync(JsonObject request, int seconds, CancellationToken cancel)
    {
        ArgumentNullException.ThrowIfNull(request);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(seconds));
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{options.Value.BaseUrl.TrimEnd('/')}/v1/messages");
        req.Headers.Add("x-api-key", apiKey);
        req.Headers.Add("anthropic-version", "2023-06-01");
        req.Content = new StringContent(request.ToJsonString(), Encoding.UTF8, "application/json");
        if (seconds > 60) req.Options.Set(Outside.Within, seconds * 1000);
        HttpResponseMessage res;
        try
        {
            res = await http.SendAsync(req, cts.Token);
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw new ClaudeChatException(AuthWords.Fill(AskWords.Word("noAnswer"), new Dictionary<string, string> { ["status"] = "0", ["said"] = AskWords.CutText(e.Message, 160) }), e);
        }
        using (res)
        {
            var text = await res.Content.ReadAsStringAsync(cts.Token);
            if (res.IsSuccessStatusCode)
            {
                try
                {
                    return JsonNode.Parse(text) as JsonObject ?? [];
                }
                catch (JsonException e)
                {
                    throw new ClaudeChatException(AuthWords.Fill(AskWords.Word("noAnswer"), new Dictionary<string, string> { ["status"] = ((int)res.StatusCode).ToString(CultureInfo.InvariantCulture), ["said"] = AskWords.CutText(text, 160) }), e);
                }
            }
            string said;
            try
            {
                said = JsonNode.Parse(text)?["error"]?["message"] is { } m ? Js.String(m) : text;
            }
            catch (JsonException)
            {
                said = text;
            }
            var status = (int)res.StatusCode;
            throw new ClaudeChatException(status == 401 ? AuthWords.Fill(AskWords.Word("badKey"), new Dictionary<string, string> { ["key"] = HealthChecks.HostWord("cloud", "askKey") })
                : status == 429 ? AskWords.Word("busy")
                : AuthWords.Fill(AskWords.Word("noAnswer"), new Dictionary<string, string> { ["status"] = status.ToString(CultureInfo.InvariantCulture), ["said"] = AskWords.CutText(said, 160) }),
                status, AskWords.CutText(said, 300));
        }
    }
}

/// <summary>
/// "Ask Claude" in Site health (src/lib/claude.ts): Claude looks at the site through read-only tools (the checks, errors,
/// the clock, messages, the database, and the code on GitHub when it's connected), explains what's wrong in plain English,
/// and can only suggest a one-press fix or draft a job for Claude Code: every action is a button an admin presses. Its
/// prompt, tools and words are the website's (AskWords); the events go to the panel as they happen.
/// </summary>
public sealed partial class AskClaude(Db db, IClaudeChat chat, IGitHub github, IOptions<AskOptions> options)
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");
    private static readonly string[] Ranks = ["fail", "warn", "ok", "off"];
    private (long At, List<string> Files)? tree;

    private static JsonObject Event(string type, params (string Key, JsonNode? Value)[] fields)
    {
        var o = new JsonObject { ["type"] = type };
        foreach (var (k, v) in fields) o[k] = v;
        return o;
    }

    /// <summary>The time in Brisbane as the founder reads it ("Thursday 17 December 2026 at 11:41 pm").</summary>
    public static string BrisbaneNow(DateTimeOffset now)
    {
        var b = TimeZoneInfo.ConvertTime(now, Brisbane);
        return $"{b.ToString("dddd d MMMM yyyy", CultureInfo.InvariantCulture)} at {b.ToString("h:mm", CultureInfo.InvariantCulture)} {(b.Hour < 12 ? "am" : "pm")}";
    }

    /// <summary>ask(): one turn of the conversation, as events for the panel (step, text, action, draft, error, done).</summary>
    public async IAsyncEnumerable<JsonObject> AskAsync(JsonNode? history, long? errorId, string? checkKey, [EnumeratorCancellation] CancellationToken cancel = default)
    {
        if (!chat.Ready)
        {
            yield return Event("error", ("text", AuthWords.Fill(AskWords.Word("needsKey"), new Dictionary<string, string> { ["key"] = HealthChecks.HostWord("cloud", "askKey") })));
            yield break;
        }
        var system = AskWords.SystemPrompt("cloud", BrisbaneNow(DateTimeOffset.UtcNow), github.Connected, errorId, checkKey);
        var asked = AskWords.Messages(history);
        if (asked is null)
        {
            yield return Event("error", ("text", AskWords.Word("askFirst")));
            yield break;
        }
        var messages = new JsonArray([.. asked.Select((m) => (JsonNode)new JsonObject { ["role"] = m.Role, ["content"] = m.Content })]);
        var tools = AskWords.Tools(github.Connected);
        if (tools.Count > 0) tools[^1]!["cache_control"] = new JsonObject { ["type"] = "ephemeral" };
        var answer = "";
        for (var round = 0; round < 12; round++)
        {
            JsonObject res;
            string? failed = null;
            try
            {
                res = await chat.SendAsync(new JsonObject
                {
                    // (it thinks first, and that's part of this)
                    ["model"] = options.Value.Model, ["max_tokens"] = 8000,
                    ["system"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = system, ["cache_control"] = new JsonObject { ["type"] = "ephemeral" } }),
                    ["tools"] = tools.DeepClone(), ["messages"] = messages.DeepClone(),
                }, cancel);
            }
            catch (ClaudeChatException e)
            {
                res = [];
                failed = e.Message;
            }
            if (failed is not null)
            {
                yield return Event("error", ("text", failed));
                yield break;
            }
            var blocks = res["content"] as JsonArray ?? [];
            var uses = blocks.OfType<JsonObject>().Where((b) => Js.String(b["type"]) == "tool_use").ToList();
            var text = Js.Trim(string.Join("\n", blocks.OfType<JsonObject>().Where((b) => Js.String(b["type"]) == "text").Select((b) => Js.String(b["text"]))));
            if (uses.Count == 0 || Js.String(res["stop_reason"]) != "tool_use")
            {
                answer = text;
                break;
            }
            messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = blocks.DeepClone() });
            var results = new JsonArray();
            foreach (var u in uses)
            {
                var name = Js.String(u["name"]);
                var input = u["input"] as JsonObject ?? [];
                yield return Event("step", ("text", AskWords.StepText(name, u["input"])));
                string output;
                var isError = false;
                JsonObject? shown = null;
                try
                {
                    if (name == "suggest_quick_fix")
                    {
                        var fix = Js.String(input["fix"]);
                        if (!AdminWords.QuickFixes.TryGetValue(fix, out var q)) throw new InvalidOperationException(AskWords.Word("unknownFix"));
                        shown = Event("action", ("fix", fix), ("label", q.Label), ("why", AskWords.CutText(Js.Truthy(input["why"]) ? Js.String(input["why"]) : "", 400)));
                        output = AskWords.Word("shownButton");
                    }
                    else if (name == "draft_claude_code_task")
                    {
                        var id = Js.Number(input["error_id"]);
                        shown = Event("draft", ("task", AskWords.CutText(Js.Truthy(input["task"]) ? Js.String(input["task"]) : "", 6000)),
                            ("errorId", double.IsFinite(id) && id != 0 ? JsonValue.Create(id) : errorId is { } e && e != 0 ? JsonValue.Create(e) : null),
                            ("checkKey", Js.Truthy(input["check_key"]) ? Js.String(input["check_key"]) : string.IsNullOrEmpty(checkKey) ? null : checkKey));
                        output = AskWords.Word("shownDraft");
                    }
                    else output = await ReadAsync(name, input, cancel);
                }
                catch (Exception e) when (e is not OperationCanceledException || !cancel.IsCancellationRequested)
                {
                    output = AuthWords.Fill(AskWords.Word("toolFailed"), new Dictionary<string, string> { ["reason"] = e.Message });
                    isError = true;
                }
                if (shown is not null) yield return shown;
                var result = new JsonObject { ["type"] = "tool_result", ["tool_use_id"] = u["id"]?.DeepClone(), ["content"] = output };
                if (isError) result["is_error"] = true;
                results.Add(result);
            }
            messages.Add(new JsonObject { ["role"] = "user", ["content"] = results });
            if (round == 11) answer = AskWords.Word("tooLong");
        }
        if (answer.Length > 0)
        {
            yield return Event("text", ("text", answer));
            if (errorId is { } id && id != 0)
            {
                try
                {
                    await db.ScalarAsync(Caller.Service, "update app_errors set diagnosis = $2, diagnosed_at = now() where id = $1", [id, AskWords.CutText(answer, 6000)], cancel);
                }
                catch (Npgsql.NpgsqlException)
                {
                    // the answer still stands
                }
            }
        }
        yield return Event("done");
    }

    private async Task<string> JsonAsync(string sql, object?[] args, CancellationToken cancel) =>
        await db.ScalarAsync(Caller.Service, sql, args, cancel) ?? "[]";

    private static int Limit(JsonObject input, int fallback)
    {
        var n = Js.Number(input["limit"]);
        return (int)Math.Max(1, Math.Min(30, n is > 0 && double.IsFinite(n) ? Math.Floor(n) : fallback));
    }

    /// <summary>runTool(): the read-only tools, each answer kept to a length Claude can take in (Early/Causes.cs reads with them too).</summary>
    public async Task<string> ReadAsync(string name, JsonObject input, CancellationToken cancel, int most = 400)
    {
        switch (name)
        {
            case "site_health":
            {
                var rows = (JsonNode.Parse(await JsonAsync(
                    "select coalesce(json_agg(row_to_json(c) order by c.key), '[]')::text from (select key, area, status, title, detail, fix, since, checked_at from health_checks) c", [], cancel)) as JsonArray ?? [])
                    .OfType<JsonObject>().OrderBy((c) => Array.IndexOf(Ranks, Js.String(c["status"]))).Select((c) => (JsonNode)c.DeepClone());
                return AskWords.CapText(new JsonArray([.. rows]).ToJsonString());
            }
            case "recent_errors":
            {
                var status = Js.Truthy(input["status"]) ? Js.String(input["status"]) : "open";
                var source = Js.Truthy(input["source"]) ? Js.String(input["source"]) : "all";
                return AskWords.CapText(await JsonAsync("""
                    select coalesce(json_agg(row_to_json(e) order by e.last_seen desc), '[]')::text from (
                      select id, source, name, message, route, path, count, first_seen, last_seen, release, status, regressed from app_errors
                       where ($1 = 'all' or status = $1) and ($2 = 'all' or source = $2) order by last_seen desc limit $3) e
                    """, [status, source, Limit(input, 15)], cancel));
            }
            case "error_detail":
            {
                var id = Js.Number(input["id"]);
                if (!double.IsFinite(id) || id != Math.Floor(id) || Math.Abs(id) > long.MaxValue / 2) return AskWords.Word("noSuchError");
                var detail = await db.ScalarAsync(Caller.Service, """
                    select (to_jsonb(e) - 'diagnosis' || jsonb_build_object('hourly', error_hours(48, e.id), 'fixes', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc)
                      from (select id, status, title, created_at, pr_url, last_update from fix_requests where error_id = e.id order by created_at desc limit 5) f), '[]')))::text
                      from app_errors e where e.id = $1
                    """, [(long)id], cancel);
                return detail is null ? AskWords.Word("noSuchError") : AskWords.CapText(detail);
            }
            case "clock_runs":
                return AskWords.CapText(await JsonAsync("""
                    select coalesce(json_agg(row_to_json(r) order by r.started_at desc), '[]')::text from (
                      select started_at, ms, ok, failed, stats from clock_runs where job = $1 order by started_at desc limit $2) r
                    """, [Js.Truthy(input["job"]) ? Js.String(input["job"]) : "process", Limit(input, 10)], cancel));
            case "message_failures":
            {
                var rows = JsonNode.Parse(await JsonAsync("""
                    select coalesce(json_agg(row_to_json(o) order by o.id desc), '[]')::text from (
                      select id, channel, kind, status, attempts, last_error, created_at from outbox
                       where status in ('failed', 'queued') and attempts > 0 and created_at >= now() - interval '24 hours' order by id desc limit 25) o
                    """, [], cancel)) as JsonArray ?? [];
                foreach (var r in rows.OfType<JsonObject>())
                {
                    r.Remove("id");
                    if (Js.Truthy(r["last_error"])) r["last_error"] = ErrorTrack.Scrub(Js.String(r["last_error"]), 300);
                }
                return AskWords.CapText(rows.ToJsonString());
            }
            case "database_activity":
            {
                var rows = JsonNode.Parse(await JsonAsync("select coalesce(db_activity(), '[]'::jsonb)::text", [], cancel)) as JsonArray ?? [];
                foreach (var r in rows.OfType<JsonObject>())
                    if (Js.Truthy(r["query"])) r["query"] = ErrorTrack.Scrub(Quoted().Replace(Js.String(r["query"]), "'…'"), 300);
                return AskWords.CapText(rows.ToJsonString());
            }
            case "health_history":
                return AskWords.CapText(await JsonAsync("""
                    select coalesce(json_agg(row_to_json(e) order by e.at desc), '[]')::text from (
                      select at, key, from_status, to_status, title from health_events where at >= now() - interval '7 days' order by at desc limit 60) e
                    """, [], cancel));
            case "recent_changes":
            {
                var commits = (await github.GetAsync($"/repos/{{repo}}/commits?sha={Uri.EscapeDataString(github.Branch)}&per_page=12", cancel)) as JsonArray ?? [];
                return AskWords.CapText(new JsonArray([.. commits.OfType<JsonObject>().Select((c) => (JsonNode)new JsonObject
                {
                    ["sha"] = Js.Slice(Js.String(c["sha"]), 7), ["date"] = c["commit"]?["author"]?["date"]?.DeepClone(),
                    ["message"] = Js.Slice(Js.String(c["commit"]?["message"]).Split('\n')[0], 160),
                })]).ToJsonString());
            }
            case "list_files":
            {
                var folder = Js.Truthy(input["folder"]) ? LeadingSlashes().Replace(Js.String(input["folder"]), "") : "";
                var files = (await FilesAsync(cancel)).Where((f) => f.StartsWith(folder, StringComparison.Ordinal)).ToList();
                return AskWords.CapText(string.Join("\n", files.Take(most)) + (files.Count > most ? $"\n… and {files.Count - most} more" : ""), most > 400 ? most * 100 : 16_000);
            }
            case "read_file":
            {
                var path = LeadingSlashes().Replace(Js.Truthy(input["path"]) ? Js.String(input["path"]) : "", "");
                if (!ClaudeBrief.ReadablePath(path)) throw new GitHubException("That file can't be read from here (code and docs only).");
                var text = await github.RawAsync($"/repos/{{repo}}/contents/{string.Join('/', path.Split('/').Select(Js.EncodeUriComponent))}?ref={Uri.EscapeDataString(github.Branch)}", cancel);
                var lines = text.Split('\n');
                var asked = Js.Number(input["start_line"]);
                var start = (int)Math.Max(1, asked is > 0 && double.IsFinite(asked) ? Math.Floor(asked) : 1);
                var slice = string.Join("\n", lines.Skip(start - 1).Take(250).Select((l, i) => $"{start + i}\t{l}"));
                return AskWords.CapText($"{path} (lines {start}-{Math.Min(lines.Length, start + 249)} of {lines.Length})\n{slice}", 30000);
            }
            default:
                return AskWords.Word("unknownTool");
        }
    }

    /// <summary>listFiles(): the code and docs on the main branch (kept 10 minutes).</summary>
    private async Task<List<string>> FilesAsync(CancellationToken cancel)
    {
        var now = Environment.TickCount64;
        if (tree is { } t && now - t.At < 600_000) return t.Files;
        var all = (await github.GetAsync($"/repos/{{repo}}/git/trees/{Uri.EscapeDataString(github.Branch)}?recursive=1", cancel))?["tree"] as JsonArray ?? [];
        var files = all.OfType<JsonObject>().Where((x) => Js.String(x["type"]) == "blob").Select((x) => Js.String(x["path"])).Where(ClaudeBrief.ReadablePath).ToList();
        tree = (now, files);
        return files;
    }

    [GeneratedRegex("'[^']*'")]
    private static partial Regex Quoted();

    [GeneratedRegex("^/+")]
    private static partial Regex LeadingSlashes();
}
