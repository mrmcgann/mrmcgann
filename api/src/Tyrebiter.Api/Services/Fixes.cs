using System.Globalization;
using System.Text;
using System.Text.Json;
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

    /// <summary>The branch changes go into (GITHUB_BRANCH).</summary>
    public string Branch { get; set; } = "main";

    /// <summary>The test job every change must pass before it can go live (GITHUB_REQUIRED_CHECK: the "test" job in ci.yml).</summary>
    public string RequiredCheck { get; set; } = "test";
}

public sealed class GitHubException : Exception
{
    public GitHubException() { }

    public GitHubException(string message) : base(message) { }

    public GitHubException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>A fix request that can't go ahead, in Site health's words (FIX_WORDS).</summary>
public sealed class FixException : Exception
{
    public FixException() { }

    public FixException(string message) : base(message) { }

    public FixException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>GitHub's REST API, for this one repository ("{repo}" in a path).</summary>
public interface IGitHub
{
    bool Connected { get; }

    /// <summary>Claude Code's login, in lower case (only its own comments count: on a public repository anyone can comment).</summary>
    string Bot { get; }

    string Owner { get; }

    /// <summary>The branch changes go into.</summary>
    string Branch { get; }

    /// <summary>The test job a change must pass before it can go live.</summary>
    string RequiredCheck { get; }

    /// <summary>gh(): a GET; a refusal throws, with GitHub's own words.</summary>
    Task<JsonNode?> GetAsync(string path, CancellationToken cancel = default);

    /// <summary>gh() with a method and a body (opening an issue, commenting, opening, merging or closing a pull request).</summary>
    Task<JsonNode?> SendAsync(HttpMethod method, string path, JsonNode? body = null, CancellationToken cancel = default);

    /// <summary>A file's text as it is (gh() with raw: true).</summary>
    Task<string> RawAsync(string path, CancellationToken cancel = default);
}

public sealed partial class GitHubClient(HttpClient http, IOptions<GitHubOptions> options) : IGitHub
{
    private GitHubOptions O => options.Value;

    public bool Connected => O.Token.Length > 0 && RepoName().IsMatch(O.Repo);

    public string Bot => Js.Lower(O.ClaudeBot.Length > 0 ? O.ClaudeBot : "claude[bot]");

    public string Owner => O.Repo.Split('/')[0];

    public string Branch => O.Branch.Length > 0 ? O.Branch : "main";

    public string RequiredCheck => O.RequiredCheck.Length > 0 ? O.RequiredCheck : "test";

    public async Task<JsonNode?> GetAsync(string path, CancellationToken cancel = default) => await SendAsync(HttpMethod.Get, path, null, cancel);

    public async Task<JsonNode?> SendAsync(HttpMethod method, string path, JsonNode? body = null, CancellationToken cancel = default)
    {
        var text = await CallAsync(method, path, body, raw: false, cancel);
        return text.Length == 0 ? null : JsonNode.Parse(text);
    }

    public Task<string> RawAsync(string path, CancellationToken cancel = default) => CallAsync(HttpMethod.Get, path, null, raw: true, cancel);

    private async Task<string> CallAsync(HttpMethod method, string path, JsonNode? body, bool raw, CancellationToken cancel)
    {
        if (!Connected) throw new GitHubException("GitHub isn't connected (GitHub__Token and GitHub__Repo).");
        ArgumentNullException.ThrowIfNull(path);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(12));
        using var req = new HttpRequestMessage(method, O.ApiUrl.TrimEnd('/') + path.Replace("{repo}", O.Repo, StringComparison.Ordinal));
        req.Headers.Authorization = new("Bearer", O.Token);
        req.Headers.TryAddWithoutValidation("Accept", raw ? "application/vnd.github.raw+json" : "application/vnd.github+json");
        req.Headers.TryAddWithoutValidation("X-GitHub-Api-Version", "2022-11-28");
        req.Headers.TryAddWithoutValidation("User-Agent", "tyrebiter-site-health");
        if (body is not null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        using var res = await http.SendAsync(req, cts.Token);
        var text = await res.Content.ReadAsStringAsync(cts.Token);
        if (!res.IsSuccessStatusCode)
        {
            // JSON.parse(text).message || text
            string message;
            try
            {
                message = JsonNode.Parse(text) is JsonObject o && Js.Truthy(o["message"]) ? Js.String(o["message"]) : text;
            }
            catch (JsonException)
            {
                message = text;
            }
            throw new GitHubException($"GitHub said {(int)res.StatusCode}: {Js.Cut(message, 200)}");
        }
        return text;
    }

    [GeneratedRegex(@"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\z")]
    private static partial Regex RepoName();
}

/// <summary>
/// Fixes handed to Claude Code (src/lib/fixes.ts): a GitHub issue it works on, its progress read back into Site health
/// (every 5 minutes, and whenever an admin looks), and a pull request a person reviews and puts live. Nothing goes live
/// without an admin pressing "Put it live", and then only the exact change they were shown, once its tests pass, and
/// never a change to the GitHub workflows.
/// </summary>
public sealed partial class Fixes(Db db, IGitHub github, IOptions<SiteOptions> site, ILogger<Fixes> log)
{
    private const string Cols = "id, error_id, check_key, title, brief, status, issue_number, issue_url, branch, pr_number, pr_url, last_update, last_update_at, created_at, updated_at, merged_at, replied_at";
    private (long At, bool Public)? visibility;

    private static string Word(string key) => AdminWords.FixWord(key);

    /// <summary>GitHub busy, unreachable or answering oddly (not the request being stopped): a step that can wait.</summary>
    private static bool Passing(Exception e, CancellationToken cancel) =>
        e is GitHubException or HttpRequestException or JsonException or InvalidOperationException or FormatException || (e is OperationCanceledException && !cancel.IsCancellationRequested);

    private static JsonNode? At(JsonNode? n, string key) => n is JsonObject o ? o[key] : null;

    private static string Fill(string key, Dictionary<string, string> values) => AuthWords.Fill(Word(key), values);

    private static string Iso(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    private async Task<JsonObject?> RowAsync(string sql, object?[] args, CancellationToken cancel = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, cancel) ?? "null") as JsonObject;

    private async Task<JsonObject> LoadAsync(long id, CancellationToken cancel = default) =>
        await RowAsync($"select to_jsonb(r)::text from (select {Cols} from fix_requests where id = $1) r", [id], cancel) ?? throw new FixException(Word("noSuchFix"));

    /// <summary>errorInfo(): an error for Claude Code (from a browser or the app, its message only: anyone can send those).</summary>
    private async Task<JsonObject?> ErrorInfoAsync(long? id, CancellationToken cancel)
    {
        if (id is not { } i) return null;
        var e = await RowAsync("""
            select to_jsonb(x)::text from (select id, source, name, message, stack, path, route, count, first_seen, last_seen, release, context from app_errors where id = $1) x
            """, [i], cancel);
        if (e is not null && Js.String(e["source"]) is "web" or "app")
        {
            e["stack"] = null;
            e["context"] = null;
            e["message"] = Js.Slice(Js.String(e["message"]), 400);
        }
        return e;
    }

    private async Task<JsonObject?> CheckInfoAsync(string? key, CancellationToken cancel) => string.IsNullOrEmpty(key) ? null
        : await RowAsync("select to_jsonb(x)::text from (select key, area, status, title, detail, fix from health_checks where key = $1) x", [key], cancel);

    /// <summary>repoIsPublic(): whether anyone can read the repository's issues (kept 10 minutes; not known counts as public).</summary>
    public async Task<bool> RepoIsPublicAsync(CancellationToken cancel = default)
    {
        if (!github.Connected) return false;
        var now = Environment.TickCount64;
        if (visibility is { } v && now - v.At < 600_000) return v.Public;
        try
        {
            var isPublic = await github.GetAsync("/repos/{repo}", cancel) is JsonObject r && r["private"] is JsonValue p && p.GetValueKind() == JsonValueKind.False;
            visibility = (now, isPublic);
            return isPublic;
        }
        catch (Exception e) when (Passing(e, cancel))
        {
            return true;
        }
    }

    /// <summary>previewFix(): the exact issue that would be sent, shown to the admin before they send it.</summary>
    public async Task<JsonObject> PreviewAsync(string task, long? errorId, string? checkKey, CancellationToken cancel = default)
    {
        var error = await ErrorInfoAsync(errorId, cancel);
        var check = await CheckInfoAsync(checkKey, cancel);
        var isPublic = await RepoIsPublicAsync(cancel);
        return new JsonObject
        {
            ["title"] = ClaudeBrief.IssueTitle(task, error, check, isPublic),
            ["body"] = ClaudeBrief.IssueBody(task, error, check, 0, site.Value.SiteUrl, isPublic, "cloud"),
            ["publicRepo"] = isPublic,
        };
    }

    /// <summary>createFix(): the request saved, then the issue opened on GitHub (the request goes again if GitHub says no).</summary>
    public async Task<JsonObject> CreateAsync(string task, long? errorId, string? checkKey, Guid userId, CancellationToken cancel = default)
    {
        if (!github.Connected) throw new FixException(Word("connectGitHub"));
        task = Js.Trim(task);
        if (task.Length < 10) throw new FixException(Word("sayWhat"));
        var error = await ErrorInfoAsync(errorId, cancel);
        var check = await CheckInfoAsync(checkKey, cancel);
        var isPublic = await RepoIsPublicAsync(cancel);
        var title = ClaudeBrief.IssueTitle(task, error, check, isPublic);
        var saved = await db.ScalarAsync(Caller.Service, "insert into fix_requests (title, brief, error_id, check_key, created_by, status) values ($1, $2, $3, $4, $5, 'sent') returning id",
            [Js.WellFormed(title), Js.WellFormed(task), error is null ? null : (long)Js.Number(error["id"]), check is null ? null : Js.String(check["key"]), userId], cancel)
            ?? throw new FixException(Word("notSaved"));
        var id = long.Parse(saved, CultureInfo.InvariantCulture);
        var body = ClaudeBrief.IssueBody(task, error, check, id, site.Value.SiteUrl, isPublic, "cloud");
        JsonNode? issue;
        try
        {
            issue = await github.SendAsync(HttpMethod.Post, "/repos/{repo}/issues", new JsonObject { ["title"] = title, ["body"] = body, ["labels"] = new JsonArray("site-health") }, cancel);
        }
        catch
        {
            await db.ScalarAsync(Caller.Service, "delete from fix_requests where id = $1", [id], CancellationToken.None);
            throw;
        }
        await db.ScalarAsync(Caller.Service, "update fix_requests set issue_number = $2, issue_url = $3, brief = $4, updated_at = now() where id = $1",
            [id, (long)Js.Number(At(issue, "number")), Js.String(At(issue, "html_url")), Js.WellFormed(body)], cancel);
        return await LoadAsync(id, cancel);
    }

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
                await SyncAsync(id, cancel: cancel);
                n++;
            }
            catch (Exception e) when (e is FixException || Passing(e, cancel))
            {
                // GitHub busy (or a comment it can't read): next time
                log.LogInformation(e, "Fix {Id} wasn't brought up to date", id);
            }
        }
        return n;
    }

    /// <summary>
    /// syncFix(): one request brought up to date from GitHub (admins told when Claude Code has finished; the error marked
    /// fixed once the change is live). With detail, an open pull request's tests, preview, size and files too.
    /// </summary>
    public async Task<JsonObject> SyncAsync(long id, bool detail = false, CancellationToken cancel = default)
    {
        var f = await LoadAsync(id, cancel);
        if (!Js.Truthy(f["issue_number"]) || !github.Connected) return f;
        var status = Js.String(f["status"]);
        if (status is "merged" or "closed" && !detail) return f;
        var issueNumber = Js.String(f["issue_number"]);
        var issue = await github.GetAsync($"/repos/{{repo}}/issues/{issueNumber}", cancel) as JsonObject;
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
        var summary = latest?.Summary is { Length: > 0 } said ? Js.WellFormed(said) : Text("last_update");
        var mergedAt = pr?["merged_at"] is { } m && Js.Truthy(m) ? Js.String(m) : null;
        var now = DateTimeOffset.UtcNow;
        await db.ScalarAsync(Caller.Service, """
            update fix_requests set status = $2, branch = $3, pr_number = $4, pr_url = $5, last_update = $6, last_update_at = $7::timestamptz,
              updated_at = case when $8 then now() else updated_at end,
              merged_at = case when $2 = 'merged' and merged_at is null then coalesce($9::timestamptz, now()) else merged_at end
             where id = $1
            """, [id, state, branch, pr is null ? null : (int)Js.Number(pr["number"]), pr is null ? null : Js.String(pr["html_url"]), summary, at, state != status, mergedAt], cancel);
        var o = (JsonObject)f.DeepClone();
        o["status"] = state;
        o["branch"] = branch;
        o["pr_number"] = pr is null ? null : (long)Js.Number(pr["number"]);
        o["pr_url"] = pr is null ? null : Js.String(pr["html_url"]);
        o["last_update"] = summary;
        o["last_update_at"] = at;
        if (state != status) o["updated_at"] = Iso(now);
        if (state == "merged" && !Js.Truthy(f["merged_at"])) o["merged_at"] = mergedAt ?? Iso(now);
        if (state != status)
        {
            if (state is "ready" or "failed")
            {
                var title = new Dictionary<string, string> { ["title"] = Js.String(f["title"]) };
                var heading = Fill(state == "ready" ? (branch is not null ? "readyTitle" : "repliedTitle") : "failedTitle", title);
                var body = Fill("alertBody", new Dictionary<string, string> { ["summary"] = Js.Cut(latest?.Summary ?? "", 900), ["site"] = site.Value.SiteUrl, ["id"] = id.ToString(CultureInfo.InvariantCulture) });
                await db.ScalarAsync(Caller.Service, "select queue_health_alert($1, $2, '/admin/health', $3, false)::text",
                    [Js.WellFormed(Js.Cut(heading, 160)), Js.WellFormed(body), $"fix:{id}:{state}:{latest?.At ?? ""}"], cancel);
            }
            if (state == "merged" && Js.Truthy(f["error_id"]))
                await db.ScalarAsync(Caller.Service, "update app_errors set status = 'fixed', status_at = now(), regressed = false where id = $1 and status = 'open'",
                    [long.Parse(Js.String(f["error_id"]), CultureInfo.InvariantCulture)], cancel);
        }
        if (detail && pr is not null && Js.String(pr["state"]) == "open")
        {
            var sha = Js.String(pr["head"]?["sha"]);
            JsonObject? checks;
            try
            {
                checks = await ChecksForAsync(sha, cancel);
            }
            catch (Exception e) when (Passing(e, cancel))
            {
                checks = null;
            }
            List<string> files;
            try
            {
                files = await PullFilesAsync((long)Js.Number(pr["number"]), cancel);
            }
            catch (Exception e) when (Passing(e, cancel))
            {
                files = [];
            }
            o["checks"] = checks;
            o["preview"] = await PreviewUrlAsync(sha, cancel);
            o["mergeable"] = pr["mergeable"]?.DeepClone();
            o["head_sha"] = sha;
            o["additions"] = pr["additions"]?.DeepClone();
            o["deletions"] = pr["deletions"]?.DeepClone();
            o["files"] = pr["changed_files"]?.DeepClone();
            o["changed"] = new JsonArray([.. files.Take(30).Select((x) => (JsonNode)x)]);
            o["sensitive"] = new JsonArray([.. ClaudeBrief.SensitiveFiles(files).Select((x) => (JsonNode)x)]);
        }
        var since = Js.DateMs(Text("replied_at") ?? Js.String(f["created_at"]));
        o["waitingTooLong"] = state == "sent" && now.ToUnixTimeMilliseconds() - since > 10 * 60_000;
        return o;
    }

    /// <summary>checksFor(): the tests on a commit: passing (the required job succeeded), failing, still running, or not run yet.</summary>
    public async Task<JsonObject> ChecksForAsync(string sha, CancellationToken cancel = default)
    {
        var runs = (At(await github.GetAsync($"/repos/{{repo}}/commits/{sha}/check-runs?per_page=100", cancel), "check_runs") as JsonArray ?? []).OfType<JsonObject>().ToList();
        string S(JsonObject r, string k) => r[k] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : "";
        var failing = runs.Where((r) => S(r, "status") == "completed" && S(r, "conclusion") is "failure" or "timed_out" or "cancelled" or "action_required" or "startup_failure")
            .Select((r) => S(r, "name")).ToList();
        var required = runs.Where((r) => S(r, "name") == github.RequiredCheck).ToList();
        var state = failing.Count > 0 ? "failing"
            : required.Any((r) => S(r, "status") == "completed" && S(r, "conclusion") == "success") ? "passing"
            : runs.Any((r) => S(r, "status") != "completed") || required.Count > 0 ? "running" : "none";
        return new JsonObject { ["state"] = state, ["failing"] = new JsonArray([.. failing.Select((x) => (JsonNode)x)]), ["total"] = runs.Count };
    }

    /// <summary>pullFiles(): the files a pull request changes.</summary>
    public async Task<List<string>> PullFilesAsync(long number, CancellationToken cancel = default) =>
        [.. ((await github.GetAsync($"/repos/{{repo}}/pulls/{number}/files?per_page=100", cancel)) as JsonArray ?? []).OfType<JsonObject>().Select((x) => Js.String(x["filename"]))];

    /// <summary>previewUrl(): a preview of the change, where one is deployed for it (none on Google Cloud yet).</summary>
    public async Task<string?> PreviewUrlAsync(string sha, CancellationToken cancel = default)
    {
        try
        {
            foreach (var d in ((await github.GetAsync($"/repos/{{repo}}/deployments?sha={sha}&per_page=5", cancel)) as JsonArray ?? []).OfType<JsonObject>())
            {
                var statuses = (await github.GetAsync($"/repos/{{repo}}/deployments/{Js.String(d["id"])}/statuses?per_page=5", cancel)) as JsonArray ?? [];
                foreach (var s in statuses.OfType<JsonObject>())
                {
                    var url = Js.Truthy(s["environment_url"]) ? Js.String(s["environment_url"]) : Js.Truthy(s["target_url"]) ? Js.String(s["target_url"]) : null;
                    if (Js.String(s["state"]) == "success" && url is not null) return url;
                }
            }
        }
        catch (Exception e) when (Passing(e, cancel))
        {
            // no preview
        }
        return null;
    }

    /// <summary>replyToFix(): an admin's reply passed on to Claude Code, which then picks it up.</summary>
    public async Task ReplyAsync(long id, string text, CancellationToken cancel = default)
    {
        var f = await LoadAsync(id, cancel);
        if (!Js.Truthy(f["issue_number"])) throw new FixException(Word("neverReached"));
        var said = Js.Trim(text);
        if (said.Length < 3) throw new FixException(Word("writeReply"));
        await github.SendAsync(HttpMethod.Post, $"/repos/{{repo}}/issues/{Js.String(f["issue_number"])}/comments", new JsonObject { ["body"] = ClaudeBrief.ReplyBody(said) }, cancel);
        await db.ScalarAsync(Caller.Service, "update fix_requests set status = 'sent', replied_at = now(), updated_at = now() where id = $1", [id], cancel);
    }

    /// <summary>openPull(): a pull request for Claude Code's branch, so the tests run and it can be put live.</summary>
    public async Task<JsonObject> OpenPullAsync(long id, CancellationToken cancel = default)
    {
        var f = await SyncAsync(id, cancel: cancel);
        if (Js.Truthy(f["pr_number"])) return f;
        if (!Js.Truthy(f["branch"])) throw new FixException(Word("noBranch"));
        var pr = await github.SendAsync(HttpMethod.Post, "/repos/{repo}/pulls", new JsonObject
        {
            ["title"] = Js.String(f["title"]), ["head"] = Js.String(f["branch"]), ["base"] = github.Branch,
            ["body"] = Fill("prBody", new Dictionary<string, string> { ["issue"] = Js.String(f["issue_number"]), ["id"] = id.ToString(CultureInfo.InvariantCulture) }),
        }, cancel);
        await db.ScalarAsync(Caller.Service, "update fix_requests set status = 'pr', pr_number = $2, pr_url = $3, updated_at = now() where id = $1",
            [id, (long)Js.Number(At(pr, "number")), Js.String(At(pr, "html_url"))], cancel);
        return await LoadAsync(id, cancel);
    }

    /// <summary>
    /// mergeFix(): puts the change live (merges it into the main branch, which CI then deploys): only the exact commit the
    /// admin was shown, only once the required tests have passed on it, and never a change to the GitHub workflows.
    /// </summary>
    public async Task<string> MergeAsync(long id, Guid userId, string shownSha, CancellationToken cancel = default)
    {
        var f = await LoadAsync(id, cancel);
        if (!Js.Truthy(f["pr_number"])) throw new FixException(Word("nothingToPutLive"));
        var number = (long)Js.Number(f["pr_number"]);
        var pr = await github.GetAsync($"/repos/{{repo}}/pulls/{number}", cancel) as JsonObject ?? [];
        if (Js.Truthy(pr["merged"])) return Word("alreadyLive");
        if (Js.String(pr["state"]) != "open") throw new FixException(Word("closedOnGitHub"));
        var sha = Js.String(pr["head"]?["sha"]);
        if (shownSha.Length == 0 || sha != shownSha) throw new FixException(Word("changedSince"));
        if (pr["mergeable"] is JsonValue ok && ok.GetValueKind() == JsonValueKind.False) throw new FixException(Word("clashes"));
        var files = await PullFilesAsync(number, cancel);
        if (files.Any((x) => x.StartsWith(".github/", StringComparison.Ordinal))) throw new FixException(Word("workflows"));
        var checks = await ChecksForAsync(sha, cancel);
        var state = Js.String(checks["state"]);
        if (state == "failing") throw new FixException(Fill("testsFailed", new Dictionary<string, string> { ["names"] = string.Join(", ", checks["failing"]!.AsArray().Select((x) => Js.String(x))) }));
        if (state != "passing") throw new FixException(Word(state == "running" ? "testsRunning" : "testsNotRun"));
        var r = await github.SendAsync(HttpMethod.Put, $"/repos/{{repo}}/pulls/{number}/merge",
            new JsonObject { ["merge_method"] = "squash", ["commit_title"] = $"{Js.String(f["title"])} (#{number})", ["sha"] = sha }, cancel);
        if (!Js.Truthy(At(r, "merged"))) throw new FixException(Js.Truthy(At(r, "message")) ? Js.String(At(r, "message")) : Word("notMerged"));
        await db.ScalarAsync(Caller.Service, "update fix_requests set status = 'merged', merged_at = now(), merged_by = $2, updated_at = now() where id = $1", [id, userId], cancel);
        if (Js.Truthy(f["error_id"]))
            await db.ScalarAsync(Caller.Service, "update app_errors set status = 'fixed', status_at = now(), status_by = $2, regressed = false where id = $1",
                [(long)Js.Number(f["error_id"]), userId], cancel);
        return HealthChecks.HostWord("cloud", "fixLive");
    }

    /// <summary>closeFix(): the pull request and the issue closed (whatever GitHub says), and the request with them.</summary>
    public async Task CloseAsync(long id, CancellationToken cancel = default)
    {
        var f = await LoadAsync(id, cancel);
        async Task Quietly(Func<Task> step)
        {
            try
            {
                await step();
            }
            catch (Exception e) when (Passing(e, cancel))
            {
                log.LogInformation(e, "Closing fix {Id} on GitHub", id);
            }
        }
        if (Js.Truthy(f["pr_number"])) await Quietly(() => github.SendAsync(HttpMethod.Patch, $"/repos/{{repo}}/pulls/{Js.String(f["pr_number"])}", new JsonObject { ["state"] = "closed" }, cancel));
        if (Js.Truthy(f["issue_number"]))
            await Quietly(() => github.SendAsync(HttpMethod.Patch, $"/repos/{{repo}}/issues/{Js.String(f["issue_number"])}", new JsonObject { ["state"] = "closed", ["state_reason"] = "not_planned" }, cancel));
        await db.ScalarAsync(Caller.Service, "update fix_requests set status = 'closed', updated_at = now() where id = $1", [id], cancel);
    }

    // a branch Claude Code pushes: claude/… or claude-…
    [GeneratedRegex(@"^claude[/-][A-Za-z0-9_./-]+\z")]
    private static partial Regex BranchName();
}
