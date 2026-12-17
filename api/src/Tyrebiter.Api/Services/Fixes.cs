using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The site's own GitHub access, for Claude Code's fixes (src/lib/github.ts): GitHub__Token, a fine-grained token for this
/// one repository (issues, pull requests and contents), and GitHub__Repo ("owner/name"). Nothing runs without both.
/// </summary>
public sealed class GitHubOptions
{
    public string Token { get; set; } = "";
    public string Repo { get; set; } = "";
    public string ApiUrl { get; set; } = "https://api.github.com";

    /// <summary>Claude Code's GitHub app login (the website's CLAUDE_BOT_LOGIN).</summary>
    public string ClaudeBot { get; set; } = "claude[bot]";
}

public sealed class GitHubException : Exception
{
    public GitHubException() { }

    public GitHubException(string message) : base(message) { }

    public GitHubException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>Reads from GitHub: an issue, its comments, a pull request (and the ones from a branch).</summary>
public interface IGitHub
{
    bool Connected { get; }

    /// <summary>Claude Code's login, in lower case (only its own comments count: on a public repository anyone can comment).</summary>
    string Bot { get; }

    string Owner { get; }

    /// <summary>gh(): a GET of the REST API ("{repo}" is this repository); a refusal throws, with GitHub's own words.</summary>
    Task<JsonNode?> GetAsync(string path, CancellationToken cancel = default);
}

public sealed partial class GitHubClient(HttpClient http, IOptions<GitHubOptions> options) : IGitHub
{
    private GitHubOptions O => options.Value;

    public bool Connected => O.Token.Length > 0 && RepoName().IsMatch(O.Repo);

    public string Bot => Js.Lower(O.ClaudeBot.Length > 0 ? O.ClaudeBot : "claude[bot]");

    public string Owner => O.Repo.Split('/')[0];

    public async Task<JsonNode?> GetAsync(string path, CancellationToken cancel = default)
    {
        if (!Connected) throw new GitHubException("GitHub isn't connected (GitHub__Token and GitHub__Repo).");
        ArgumentNullException.ThrowIfNull(path);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(12));
        using var req = new HttpRequestMessage(HttpMethod.Get, O.ApiUrl.TrimEnd('/') + path.Replace("{repo}", O.Repo, StringComparison.Ordinal));
        req.Headers.Authorization = new("Bearer", O.Token);
        req.Headers.TryAddWithoutValidation("Accept", "application/vnd.github+json");
        req.Headers.TryAddWithoutValidation("X-GitHub-Api-Version", "2022-11-28");
        req.Headers.TryAddWithoutValidation("User-Agent", "tyrebiter-site-health");
        using var res = await http.SendAsync(req, cts.Token);
        var text = await res.Content.ReadAsStringAsync(cts.Token);
        if (!res.IsSuccessStatusCode)
        {
            string message;
            try
            {
                message = JsonNode.Parse(text)?["message"] is { } m ? Js.String(m) : text;
            }
            catch (System.Text.Json.JsonException)
            {
                message = text;
            }
            throw new GitHubException($"GitHub said {(int)res.StatusCode}: {Js.Cut(message, 200)}");
        }
        return text.Length == 0 ? null : JsonNode.Parse(text);
    }

    [GeneratedRegex(@"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\z")]
    private static partial Regex RepoName();
}

/// <summary>
/// Claude Code's fixes in progress (syncOpenFixes() in src/lib/fixes.ts), every 5 minutes: each open request brought up
/// to date from GitHub (Claude Code's latest comment, its branch, the pull request), admins told when it has a fix ready
/// or couldn't finish, and the error marked fixed once the change is live. Opening, replying and putting a change live
/// stay with Site health's admin pages.
/// </summary>
public sealed partial class Fixes(Db db, IGitHub github, IOptions<SiteOptions> site, ILogger<Fixes> log)
{
    /// <summary>syncOpenFixes(): the 10 most recently active open requests of the last 14 days (how many were brought up to date).</summary>
    public async Task<int> SyncOpenAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        if (!github.Connected) return 0;
        var ids = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select coalesce(jsonb_agg(x.id), '[]')::text from (select id from fix_requests
             where status not in ('merged', 'closed') and issue_number is not null and created_at >= $1 order by updated_at desc limit 10) x
            """, [now.AddDays(-14)], cancel) ?? "[]") as JsonArray ?? []).Select((x) => (long)Js.Number(x)).ToList();
        var n = 0;
        foreach (var id in ids)
        {
            try
            {
                await SyncAsync(id, cancel);
                n++;
            }
            catch (Exception e) when (e is GitHubException or HttpRequestException or FormatException or System.Text.Json.JsonException
                || (e is OperationCanceledException && !cancel.IsCancellationRequested))
            {
                // GitHub busy (or a comment it can't read): next time
                log.LogInformation(e, "Fix {Id} wasn't brought up to date", id);
            }
        }
        return n;
    }

    /// <summary>syncFix(): one request brought up to date from GitHub.</summary>
    public async Task SyncAsync(long id, CancellationToken cancel = default)
    {
        var f = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(r)::text from fix_requests r where id = $1", [id], cancel) ?? "null") as JsonObject
            ?? throw new InvalidOperationException("That fix request doesn't exist.");
        if (!Js.Truthy(f["issue_number"]) || !github.Connected) return;
        var status = Js.String(f["status"]);
        if (status is "merged" or "closed") return;
        var issueNumber = Js.String(f["issue_number"]);
        var issue = await github.GetAsync($"/repos/{{repo}}/issues/{issueNumber}", cancel);
        var comments = await github.GetAsync($"/repos/{{repo}}/issues/{issueNumber}/comments?per_page=100", cancel) as JsonArray ?? [];
        var latest = ClaudeProgress.Comments(comments, github.Bot).FirstOrDefault();
        string? Text(string k) => Js.Truthy(f[k]) ? Js.String(f[k]) : null;
        var branch = (latest?.Branch is { Length: > 0 } b && BranchName().IsMatch(b) ? b : null) ?? Text("branch");
        JsonObject? pr = null;
        if (Js.Truthy(f["pr_number"])) pr = await github.GetAsync($"/repos/{{repo}}/pulls/{Js.String(f["pr_number"])}", cancel) as JsonObject;
        else if (branch is not null)
            pr = (await github.GetAsync($"/repos/{{repo}}/pulls?state=all&head={Js.EncodeUriComponent($"{github.Owner}:{branch}")}", cancel) as JsonArray)?.FirstOrDefault() as JsonObject;
        // the list doesn't say whether it's merged or can be: ask for the pull request itself
        if (pr is not null && (f["pr_number"] is null || Js.Number(f["pr_number"]) != Js.Number(pr["number"])))
            pr = await github.GetAsync($"/repos/{{repo}}/pulls/{Js.String(pr["number"])}", cancel) as JsonObject;
        var state = ClaudeProgress.FixState(Js.String(issue?["state"]) == "open", latest, pr is null ? null : (Js.String(pr["state"]), Js.Truthy(pr["merged"])), Text("replied_at"));
        var at = latest?.At is { Length: > 0 } la && !double.IsNaN(Js.DateMs(la)) ? la : Text("last_update_at");
        await db.ScalarAsync(Caller.Service, """
            update fix_requests set status = $2, branch = $3, pr_number = $4, pr_url = $5, last_update = $6, last_update_at = $7::timestamptz,
              updated_at = case when $8 then now() else updated_at end,
              merged_at = case when $2 = 'merged' and merged_at is null then coalesce($9::timestamptz, now()) else merged_at end
             where id = $1
            """, [id, state, branch, pr is null ? null : (int)Js.Number(pr["number"]), pr is null ? null : Js.String(pr["html_url"]),
                latest?.Summary is { Length: > 0 } summary ? Js.WellFormed(summary) : Text("last_update"), at, state != status,
                pr?["merged_at"] is { } mergedAt && Js.Truthy(mergedAt) ? Js.String(mergedAt) : null], cancel);
        if (state == status) return;
        if (state is "ready" or "failed")
        {
            var title = Js.String(f["title"]);
            var heading = state == "ready" ? (branch is not null ? $"Claude Code has a fix ready: {title}" : $"Claude Code replied: {title}") : $"Claude Code couldn't finish: {title}";
            await db.ScalarAsync(Caller.Service, "select queue_health_alert($1, $2, '/admin/health', $3, false)::text",
                [Js.WellFormed(Js.Cut(heading, 160)), Js.WellFormed($"{Js.Cut(latest?.Summary ?? "", 900)}\n\nReview it in Site health: {site.Value.SiteUrl}/admin/health#fix-{id}"),
                    $"fix:{id}:{state}:{latest?.At ?? ""}"], cancel);
        }
        if (state == "merged" && Js.Truthy(f["error_id"]))
            await db.ScalarAsync(Caller.Service, "update app_errors set status = 'fixed', status_at = now(), regressed = false where id = $1 and status = 'open'",
                [long.Parse(Js.String(f["error_id"]), CultureInfo.InvariantCulture)], cancel);
    }

    // a branch Claude Code pushes: claude/… or claude-…
    [GeneratedRegex(@"^claude[/-][A-Za-z0-9_./-]+\z")]
    private static partial Regex BranchName();
}
