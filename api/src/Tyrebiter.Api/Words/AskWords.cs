using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// "Ask Claude" in Site health (src/lib/askWords.ts): what Claude is told on each host, its read-only tools, what the
/// panel shows while it works, and the conversation as it's sent. The prompt, tools and words come from
/// Search/shared.json ("admin" → "ask"); exported cases hold the rest to the website's.
/// </summary>
public static class AskWords
{
    private static readonly JsonObject Ask = AdminWords.Shared["ask"]!.AsObject();
    private static readonly HashSet<string> CodeTools = [.. Ask["codeTools"]!.AsArray().Select((x) => (string)x!)];

    /// <summary>One of ASK_WORDS.</summary>
    public static string Word(string key) => (string)Ask["words"]![key]!;

    private static string Prompt(string key) => (string)Ask["prompt"]![key]!;

    /// <summary>askSystem(): the prompt for a host, with the time in Brisbane, whether the code tools are there and what the founder is looking at.</summary>
    public static string SystemPrompt(string? host, string now, bool github, long? errorId = null, string? checkKey = null)
    {
        var focus = errorId is { } id && id != 0 ? AuthWords.Fill(Prompt("focusError"), new Dictionary<string, string> { ["id"] = id.ToString(global::System.Globalization.CultureInfo.InvariantCulture) })
            : !string.IsNullOrEmpty(checkKey) ? AuthWords.Fill(Prompt("focusCheck"), new Dictionary<string, string> { ["key"] = checkKey }) : "";
        return AuthWords.Fill((string)Ask["base"]![host == "cloud" ? "cloud" : "vercel"]!, new Dictionary<string, string> { ["now"] = now }) + (github ? "" : Prompt("noCode")) + focus;
    }

    /// <summary>askTools(): the tools Claude can use (the code tools only with GitHub).</summary>
    public static JsonArray Tools(bool github) =>
        [.. Ask["tools"]!.AsArray().Where((t) => github || !CodeTools.Contains((string)t!["name"]!)).Select((t) => t!.DeepClone())];

    /// <summary>The text a template literal gives a value (`${x}`): undefined when it isn't there.</summary>
    private static string Tpl(JsonObject? i, string key) => i is null || !i.ContainsKey(key) ? "undefined" : i[key] is { } v ? Js.String(v) : "null";

    /// <summary>stepText(): what the panel shows while Claude uses a tool ("Opening error #12").</summary>
    public static string StepText(string name, JsonNode? input)
    {
        var i = input as JsonObject;
        return name switch
        {
            "site_health" => "Checking the health checks",
            "recent_errors" => "Reading the recent errors",
            "error_detail" => $"Opening error #{Tpl(i, "id")}",
            "clock_runs" => $"Looking at the {(i?["job"] is JsonValue j && j.GetValueKind() == JsonValueKind.String && (string)j! == "send" ? "message sender's" : "clock's")} last runs",
            "message_failures" => "Looking at failed messages",
            "database_activity" => "Seeing what the database is doing",
            "health_history" => "Reading the incident log",
            "recent_changes" => "Looking at what changed recently",
            "list_files" => $"Listing the code{(Js.Truthy(i?["folder"]) ? $" in {Tpl(i, "folder")}" : "")}",
            "read_file" => $"Reading {Tpl(i, "path")}",
            "suggest_quick_fix" => "Suggesting a fix",
            "draft_claude_code_task" => "Writing a brief for Claude Code",
            _ => name,
        };
    }

    /// <summary>cutText(): text cut to a length without splitting a character, any broken one replaced, so it can always be sent.</summary>
    public static string CutText(string text, int max) => Js.Cut(Js.WellFormed(text), max);

    /// <summary>capText(): a tool's answer kept to a length Claude can take in.</summary>
    public static string CapText(string text, int max = 16000) => text.Length > max ? CutText(text, max) + "… (cut short)" : text;

    /// <summary>askMessages(): the last 12 messages, starting with a question and ending with one (null: there's no question).</summary>
    public static List<(string Role, string Content)>? Messages(JsonNode? raw)
    {
        var said = (raw as JsonArray ?? []).OfType<JsonObject>()
            .Where((m) => m["role"] is JsonValue r && r.GetValueKind() == JsonValueKind.String && (string)r! is "user" or "assistant"
                && m["text"] is JsonValue t && t.GetValueKind() == JsonValueKind.String && Js.Trim((string)t!).Length > 0)
            .Select((m) => ((string)m["role"]!, (string)m["text"]!)).ToList();
        var recent = said.Skip(Math.Max(0, said.Count - 12)).SkipWhile((m) => m.Item1 != "user").ToList();
        if (recent.Count == 0 || recent[^1].Item1 != "user") return null;
        return [.. recent.Select((m) => (m.Item1, CutText(m.Item2, 8000)))];
    }
}
