using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>One of Claude Code's progress comments, read: working, done or hit an error; its branch; what it said; when.</summary>
public sealed record ClaudeComment(string State, string? Branch, string Summary, string At)
{
    public JsonObject ToJson() => new() { ["state"] = State, ["branch"] = Branch, ["summary"] = Summary, ["at"] = At };
}

/// <summary>
/// Claude Code's progress on a fix (src/lib/claudeBrief.ts), read the same way: its comments on the GitHub issue (only its
/// own: on a public repository anyone can comment), the branch it pushed, and where the fix has got to. Exported cases
/// hold each to the website's answers.
/// </summary>
public static class ClaudeProgress
{
    private static readonly Regex Working = JsRegex.Create("Claude Code is working[….]{1,3}", ignoreCase: true);
    private static readonly Regex Finished = JsRegex.Create(@"^\s*\*\*Claude finished\b", ignoreCase: true);
    private static readonly Regex Failed = JsRegex.Create(@"^\s*\*\*Claude encountered an error", ignoreCase: true);
    private static readonly Regex BranchLink = JsRegex.Create(@"\[`([^`\s]+)`\]\(https?:\/\/[^)]+\/tree\/[^)]+\)");
    private static readonly Regex CompareLink = JsRegex.Create(@"\/compare\/[^.\s)]+\.\.\.([^?\s)]+)");
    private static readonly Regex TreeLink = JsRegex.Create(@"\/tree\/(claude[^\s)""']+)");
    private static readonly Regex Rule = JsRegex.Create(@"\n---\n");
    private static readonly Regex Image = JsRegex.Create("<img[^<>]*>", ignoreCase: true);
    private static readonly Regex JobRun = JsRegex.Create(@"\[View job run\]\([^)]*\)");
    private static readonly Regex Gaps = JsRegex.Create(@"\n{3,}");

    /// <summary>parseClaudeComment(): one of its comments, or null if it isn't a progress comment. A branch named with a broken %-escape throws (decodeURIComponent's URIError).</summary>
    public static ClaudeComment? Parse(string? body, string at = "")
    {
        var b = body ?? "";
        var working = Working.IsMatch(b);
        var done = Finished.IsMatch(b);
        var error = Failed.IsMatch(b);
        if (!working && !done && !error) return null;
        string? branch = null;
        foreach (var rx in new[] { BranchLink, CompareLink, TreeLink })
        {
            var m = rx.Match(b);
            if (m.Success && m.Groups[1].Value.Length > 0) { branch = m.Groups[1].Value; break; }
        }
        var parts = Rule.Split(b);
        var rest = Js.Trim(Gaps.Replace(JobRun.Replace(Working.Replace(NoPictures(parts.Length > 1 ? string.Join("\n---\n", parts.Skip(1)) : b), ""), ""), "\n\n"));
        return new(error ? "error" : done ? "done" : "working", branch is null ? null : Js.DecodeUriComponent(branch), Js.Cut(rest, 3000), at);
    }

    /// <summary>Its pictures gone, until there are none left.</summary>
    private static string NoPictures(string words)
    {
        while (true)
        {
            var less = Image.Replace(words, "");
            if (less.Length == words.Length) return less;
            words = less;
        }
    }

    // GitHub and the database write times differently: compare instants, not text (a time that isn't one is 0)
    private static double Time(string iso) => Js.DateMs(iso) is var t && !double.IsNaN(t) ? t : 0;

    /// <summary>claudeComments(): Claude Code's own comments, newest first by when they were last edited.</summary>
    public static List<ClaudeComment> Comments(JsonArray comments, string bot = "claude[bot]")
    {
        ArgumentNullException.ThrowIfNull(comments);
        return comments.OfType<JsonObject>()
            .Where((c) => Js.Lower(Js.Truthy(c["user"]?["login"]) ? Js.String(c["user"]!["login"]) : "") == Js.Lower(bot))
            .Select((c) => Parse(c["body"] is { } body ? Js.String(body) : null, c["updated_at"] is { } at ? Js.String(at) : ""))
            .OfType<ClaudeComment>()
            .OrderByDescending((c) => Time(c.At)).ToList();
    }

    /// <summary>fixState(): where a fix has got to, from the issue, Claude Code's latest comment and the pull request.</summary>
    public static string FixState(bool issueOpen, ClaudeComment? latest, (string State, bool Merged)? pr, string? repliedAt)
    {
        if (pr is { Merged: true }) return "merged";
        if (pr is { State: "open" }) return "pr";
        if (pr is { State: "closed" }) return "closed";
        if (!issueOpen) return "closed";
        if (latest is null) return "sent";
        // the admin replied after Claude Code's last comment: waiting for it to pick the reply up
        if (!string.IsNullOrEmpty(repliedAt) && Time(latest.At) < Time(repliedAt)) return "sent";
        if (latest.State == "working") return "working";
        if (latest.State == "error") return "failed";
        return "ready";
    }
}
