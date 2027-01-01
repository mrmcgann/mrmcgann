using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

public sealed class CauseOptions
{
    /// <summary>Which Claude looks (Anthropic:CauseModel). It's asked a few times a year if things go well, so it's the best there is.</summary>
    public string Model { get; set; } = "claude-opus-5-6";

    /// <summary>The most problems it's asked about in a day: past it, what changed just before is all that's worked out.</summary>
    public int MostADay { get; set; } = 8;

    /// <summary>The most one look may cost, in US dollars, and how long it may take, in seconds.</summary>
    public double MostEach { get; set; } = 1.5;
    public int Seconds { get; set; } = 300;
}

/// <summary>
/// Why something's gone wrong, looked into by itself as a problem opens (migration 180's incident_causes; CLAUDE.md, "Early warning"), so
/// whoever's paged starts with it. First what changed just before, and which of it could be why, by our own rules (<see cref="Suspects"/>):
/// that's there in a second and costs nothing. Then Claude goes through it with tools that can only read, and what it says is held to what
/// it was shown (<see cref="CauseWords.Hold"/>). It never does anything about it, and nobody waits for it: they're paged all the same.
/// </summary>
public sealed class Causes(Db db, IClaudeChat chat, AskClaude tools, IGitHub github, ILogs logs, Switches switches, IOptions<CauseOptions> options, IOptions<EarlyOptions> early, IHostEnvironment env, InCharge city, ErrorReports errors, ILogger<Causes> log) : BackgroundService
{
    /// <summary>What each model costs for a million tokens, in US dollars: what's sent, what's written, what's read again and what's kept to be (platform.claude.com, "Pricing", December 2026).</summary>
    private static readonly Dictionary<string, (double In, double Out, double Again, double Keep)> Prices = new(StringComparer.Ordinal)
    {
        ["claude-opus-5-6"] = (4, 20, 0.2, 5), ["claude-sonnet-5-6"] = (2, 10, 0.1, 2.5),
    };

    public bool On => early.Value.On ?? env.IsProduction();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!On) return;
        using var lane = DbPools.AsClock();
        while (!stoppingToken.IsCancellationRequested)
        {
            // (a little apart, so every server isn't asking at the same moment)
            await Task.Delay(TimeSpan.FromMilliseconds(RandomNumberGenerator.GetInt32(12_000, 18_000)), stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            if (stoppingToken.IsCancellationRequested || !city.Yes) continue;
            try
            {
                while (await NextAsync(DateTimeOffset.UtcNow, stoppingToken))
                {
                    // (two at once is rare, and the second's looked into as well)
                }
            }
            catch (Exception e) when (e is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
            {
                if (e is DbBusyException or NpgsqlException) log.LogWarning(e, "Whether there's a problem to look into couldn't be asked");
                else await errors.ReportAsync(new ErrorReport("server", e.GetType().Name, e.Message, e.StackTrace, "likely cause"));
            }
        }
    }

    /// <summary>The next one that's waiting, if there is one.</summary>
    public async Task<bool> NextAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select cause_take($1, $2)::text", [options.Value.Seconds + 120, now], ct) ?? "null") is not JsonObject given || given["facts"] is not JsonObject facts) return false;
        var id = (long)given["id"]!;
        try
        {
            await LookAsync(id, facts, (int)(given["today"] ?? 0)!, now, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            await SaveAsync(id, new JsonObject { ["status"] = "failed", ["words"] = "Something went wrong while it was being looked into." }, CancellationToken.None);
            throw;
        }
        return true;
    }

    private Task<string?> SaveAsync(long id, JsonObject p, CancellationToken ct) => db.ScalarAsync(Caller.Service, "select cause_save($1, $2::jsonb)::text", [id, Db.Json(p.ToJsonString())], ct);

    private async Task LookAsync(long id, JsonObject facts, int today, DateTimeOffset now, CancellationToken ct)
    {
        var from = Stopwatch.GetTimestamp();
        int Took() => (int)Stopwatch.GetElapsedTime(from).TotalMilliseconds;
        if (!Suspects.Worth(Suspects.Failing(facts)))
        {
            await SaveAsync(id, new JsonObject { ["status"] = "done", ["model"] = "rules", ["sure"] = "cant_tell", ["words"] = "What's wrong says it by itself: there's nothing more to work out.", ["took_ms"] = Took() }, ct);
            return;
        }
        var journeys = EarlyLook.Read(facts);
        var began = await BeganAsync(facts, journeys, now, ct);
        var suspects = Suspects.Rank(facts, began, journeys, now);
        await SaveAsync(id, new JsonObject
        {
            ["began_from"] = Iso(began.From), ["began_to"] = Iso(began.To),
            ["timeline"] = new JsonArray([.. Suspects.Timeline(facts, began).Select((c) => (JsonNode)new JsonObject { ["at"] = Iso(c.At), ["kind"] = c.Kind, ["words"] = c.Words })]),
            ["suspects"] = new JsonArray([.. suspects.Select((s) => (JsonNode)new JsonObject { ["kind"] = s.Kind, ["words"] = s.Words, ["why"] = s.Why, ["score"] = Math.Round(s.Score, 2), ["at"] = s.At is { } at ? Iso(at) : null })]),
        }, ct);

        var why = !chat.Ready ? "Claude isn't set up here" : switches.Off("causes") ? "our team's turned Claude's look off" : today >= options.Value.MostADay ? $"Claude's looked into {today} today, which is as many as it may" : null;
        if (why is null)
        {
            try
            {
                var (said, spent) = await AskAsync(facts, began, Suspects.Timeline(facts, began, named: false), Suspects.Rank(facts, began, journeys, now, named: false), journeys, now, () => SaveAsync(id, new JsonObject { ["asked_at"] = Iso(now), ["model"] = options.Value.Model }, ct), ct);
                await SaveAsync(id, new JsonObject
                {
                    ["status"] = "done", ["sure"] = said.Sure, ["cause"] = said.Cause, ["short"] = said.Short, ["because"] = said.Because.DeepClone(), ["first"] = said.First.DeepClone(), ["words"] = said.Words,
                    ["tokens_in"] = spent.In, ["tokens_out"] = spent.Out, ["cost"] = Math.Round(spent.Cost, 4), ["took_ms"] = Took(),
                }, ct);
                return;
            }
            catch (ClaudeChatException e)
            {
                log.LogWarning(e, "Claude couldn't look into a problem");
                why = e.Status == 0 ? "Claude didn't answer" : e.Message.TrimEnd('.');
            }
        }
        // our own rules' best, when there's one worth saying
        var best = suspects.Count > 0 ? suspects[0] : null;
        await SaveAsync(id, best is { Score: >= 0.55 }
            ? new JsonObject
            {
                ["status"] = "done", ["model"] = "rules", ["sure"] = "possible", ["cause"] = AskWords.CutText($"{best.Words}. {best.Why}", 600), ["short"] = CauseWords.Plain(best.Words), ["first"] = new JsonArray([.. CauseWords.TryFirst(best).Select((f) => (JsonNode)f)]),
                ["words"] = $"By our own rules, from what changed just before: {why}.", ["took_ms"] = Took(),
            }
            : new JsonObject { ["status"] = "done", ["model"] = "rules", ["sure"] = "cant_tell", ["words"] = $"Nothing we keep a record of changed just before it that could have done it, and {why}.", ["took_ms"] = Took() }, ct);
    }

    private static string Iso(DateTimeOffset at) => at.UtcDateTime.ToString("o", CultureInfo.InvariantCulture);

    /// <summary>When each thing that's failing began: by the minute for what people do, and as it was noticed for the rest.</summary>
    private async Task<Onset> BeganAsync(JsonObject facts, IReadOnlyList<JourneySeen> journeys, DateTimeOffset now, CancellationToken ct)
    {
        DateTimeOffset At(JsonNode? n) => DateTimeOffset.TryParse(n?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at) ? at : now;
        var noticed = At(facts["incident"]?["opened_at"]);
        var failing = Suspects.Failing(facts);
        var each = new List<Onset>();
        var visits = journeys.FirstOrDefault((j) => j.Journey.Key == "visits")?.All;
        foreach (var key in Suspects.Journeys(failing).Take(6))
        {
            if (journeys.FirstOrDefault((j) => j.Journey.Key == key) is not { } j) continue;
            var minutes = await MinutesAsync(key, "all", noticed.AddHours(-6), now, ct);
            if (Suspects.Began(JourneyRules.Look(j, visits, now)?.Kind ?? "failing", Suspects.EachMinute(minutes, noticed)) is { } o) each.Add(o);
        }
        foreach (var c in (facts["failing"] as JsonArray ?? []).OfType<JsonObject>().Where((c) => c["key"]?.ToString().StartsWith("journeys.", StringComparison.Ordinal) != true))
        {
            // (Site health looks once a minute: it began in the minute before)
            var since = At(c["since"]);
            if (noticed - since < TimeSpan.FromHours(3)) each.Add(new(since.AddMinutes(-1), since));
        }
        return Suspects.First(each, noticed);
    }

    private async Task<IReadOnlyList<(DateTimeOffset At, long[] N)>> MinutesAsync(string journey, string part, DateTimeOffset from, DateTimeOffset to, CancellationToken ct)
    {
        var rows = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select journey_minutes_of($1, $2, $3, $4)::text", [journey, part, from, to], ct) ?? "[]") as JsonArray ?? [];
        return [.. rows.OfType<JsonArray>().Where((r) => r.Count == 7).Select((r) => (DateTimeOffset.Parse(r[0]!.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal), r.Skip(1).Select((n) => long.Parse(n!.ToString(), CultureInfo.InvariantCulture)).ToArray()))];
    }

    // ---- asking Claude

    private sealed class Spent
    {
        public long In, Out;
        public double Cost;
    }

    private async Task<(CauseWords.Said Said, Spent Spent)> AskAsync(JsonObject facts, Onset began, IReadOnlyList<Change> timeline, IReadOnlyList<Suspect> suspects, IReadOnlyList<JourneySeen> journeys, DateTimeOffset now, Func<Task> asking, CancellationToken ct)
    {
        var o = options.Value;
        var records = CauseWords.Records(facts, began, timeline, suspects, journeys, now);
        var shown = new List<string> { records };
        var messages = new JsonArray { new JsonObject { ["role"] = "user", ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = records, ["cache_control"] = Keep() }) } };
        var given = CauseWords.Tools(github.Connected, logs.Ready);
        var from = Stopwatch.GetTimestamp();
        var spent = new Spent();
        var misses = 0;
        var reminded = 0;
        await asking();
        for (var round = 1; ; round++)
        {
            JsonObject said;
            try
            {
                said = await chat.ThinkAsync(new JsonObject
                {
                    ["model"] = o.Model, ["max_tokens"] = 10_000, ["output_config"] = new JsonObject { ["effort"] = "high" },
                    ["system"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = CauseWords.System, ["cache_control"] = Keep() }),
                    ["tools"] = given.DeepClone(), ["messages"] = messages.DeepClone(),
                }, ct);
            }
            catch (ClaudeChatException e) when (e.Status is 0 or 429 or >= 500 && ++misses <= 2 && Stopwatch.GetElapsedTime(from).TotalSeconds < o.Seconds)
            {
                // busy, or it didn't answer: it's worth waiting a moment for
                await Task.Delay(TimeSpan.FromSeconds(misses * Pause), ct);
                continue;
            }
            Count(spent, said["usage"] as JsonObject);
            var blocks = said["content"] as JsonArray ?? [];
            var uses = blocks.OfType<JsonObject>().Where((b) => b["type"]?.ToString() == "tool_use").ToList();
            if (uses.FirstOrDefault((u) => u["name"]?.ToString() == "record_cause")?["input"] is JsonObject answer) return (CauseWords.Hold(answer, shown, suspects), spent);
            // (it's had its time, or most of what it may cost, so there's room left to answer; or it's said it's finished without answering, twice)
            var late = Stopwatch.GetElapsedTime(from).TotalSeconds > o.Seconds - 60 || spent.Cost > o.MostEach * 2 / 3 || round >= 16;
            if (reminded >= 2 || (late && reminded >= 1 && uses.Count == 0)) return (new("cant_tell", null, null, [], [], "Claude looked, and didn't come to an answer."), spent);

            messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = blocks.Count > 0 ? blocks.DeepClone() : new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "(nothing)" }) });
            var back = new JsonArray();
            foreach (var u in uses)
            {
                var (text, wrong) = await RunAsync(u["name"]?.ToString() ?? "", u["input"] as JsonObject ?? [], facts, began, now, ct);
                shown.Add(text);
                var result = new JsonObject { ["type"] = "tool_result", ["tool_use_id"] = u["id"]?.DeepClone(), ["content"] = text };
                if (wrong) result["is_error"] = true;
                back.Add(result);
            }
            if (late || uses.Count == 0)
            {
                back.Add(new JsonObject { ["type"] = "text", ["text"] = late ? CauseWords.Hurry : CauseWords.Answer });
                reminded++;
            }
            // (kept from here on, so what's been said isn't paid for in full again: the newest end and the records, never more than four)
            foreach (var m in messages.OfType<JsonObject>().Skip(1)) foreach (var b in (m["content"] as JsonArray ?? []).OfType<JsonObject>()) b.Remove("cache_control");
            if (back.Count > 0) back[^1]!["cache_control"] = Keep();
            messages.Add(new JsonObject { ["role"] = "user", ["content"] = back });
        }
    }

    /// <summary>How long it waits before asking Claude again (seconds; nothing in tests).</summary>
    internal static double Pause { get; set; } = 8;

    private static JsonObject Keep() => new() { ["type"] = "ephemeral" };

    private void Count(Spent spent, JsonObject? usage)
    {
        long Read(string key) => long.TryParse(usage?[key]?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0;
        long sent = Read("input_tokens"), again = Read("cache_read_input_tokens"), kept = Read("cache_creation_input_tokens"), wrote = Read("output_tokens");
        spent.In += sent + again + kept;
        spent.Out += wrote;
        var p = Prices.GetValueOrDefault(options.Value.Model, Prices["claude-opus-5-6"]);
        spent.Cost += (sent * p.In + again * p.Again + kept * p.Keep + wrote * p.Out) / 1e6;
    }

    /// <summary>One look at something, in words short enough to take in; and whether it couldn't be.</summary>
    private async Task<(string Text, bool Wrong)> RunAsync(string name, JsonObject input, JsonObject facts, Onset began, DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            switch (name)
            {
                case "what_people_did":
                {
                    var journey = input["journey"]?.ToString();
                    if (JourneyList.Of(journey) is null) return ("There's nothing by that name.", true);
                    var minutes = int.TryParse(input["minutes"]?.ToString(), CultureInfo.InvariantCulture, out var m) ? Math.Clamp(m, 5, 360) : 60;
                    var rows = await MinutesAsync(journey!, "all", now.AddMinutes(-minutes), now, ct);
                    return (AskWords.CapText($"{journey}, a minute at a time (asked, worked, turned away, failed, slow, took over 3 seconds). Minutes when nobody asked aren't here.\n{string.Join("\n", rows.Select((r) => $"{Suspects.Clock(r.At)} {string.Join(", ", r.N)}"))}"), false);
                }
                case "new_in_the_logs":
                    return (await logs.NewSinceAsync(began.To, now, ct), false);
                case "version_changes":
                    return (await ChangesAsync(facts, input["file"]?.ToString() ?? "", ct), false);
                case "find_files":
                {
                    var words = (input["words"]?.ToString() ?? "").Split([' ', ','], StringSplitOptions.RemoveEmptyEntries);
                    var files = (await tools.ReadAsync("list_files", [], ct, most: 20_000)).Split('\n').Where((f) => words.All((w) => f.Contains(w, StringComparison.OrdinalIgnoreCase))).Take(80).ToList();
                    return (files.Count == 0 ? "No file has all of those words in its path." : string.Join("\n", files), false);
                }
                case "recent_errors" or "error_detail" or "clock_runs" or "message_failures" or "database_activity" or "read_file":
                    return (await tools.ReadAsync(name, input, ct), false);
                default:
                    return ("There's no tool by that name.", true);
            }
        }
        catch (Exception e) when (e is GitHubException or Updates.CloudException or HttpRequestException or NpgsqlException or DbBusyException or JsonException or InvalidOperationException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return ($"That couldn't be looked at: {ErrorTrack.Scrub(e.Message, 200)}", true);
        }
    }

    /// <summary>What's different in the version that went up last (GitHub's comparison of the two): the files, or what changed in one of them.</summary>
    private async Task<string> ChangesAsync(JsonObject facts, string file, CancellationToken ct)
    {
        var u = (facts["updates"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((x) => x["what"]?.ToString() != "settings" && x["whole"]?.ToString() is { Length: >= 7 } && x["over_whole"]?.ToString() is { Length: >= 7 });
        if (u is null) return "No version has gone up in the last three days.";
        var said = await github.GetAsync($"/repos/{{repo}}/compare/{Uri.EscapeDataString(u["over_whole"]!.ToString())}...{Uri.EscapeDataString(u["whole"]!.ToString())}", ct);
        var files = (said?["files"] as JsonArray ?? []).OfType<JsonObject>().Where((f) => ClaudeBrief.ReadablePath(f["filename"]?.ToString() ?? "")).ToList();
        if (file.Length > 0)
        {
            var one = files.FirstOrDefault((f) => f["filename"]!.ToString() == file.TrimStart('/'));
            return one is null ? "That file isn't one that changed (or it can't be read from here)." : AskWords.CapText($"{one["filename"]} ({one["status"]}, {one["additions"]} lines added, {one["deletions"]} taken away)\n{one["patch"]?.ToString() ?? "GitHub doesn't show what changed in it: read it with read_file."}", 24_000);
        }
        var commits = (said?["commits"] as JsonArray ?? []).OfType<JsonObject>().Select((c) => $"- {AskWords.CutText((c["commit"]?["message"]?.ToString() ?? "").Split('\n')[0], 160)}");
        return AskWords.CapText($"Version {u["release"]} against {u["over"]} (what went up at {u["started_at"]}).\n{string.Join("\n", commits)}\n\n{files.Count} files that can be read here:\n{string.Join("\n", files.OrderByDescending((f) => (long)(f["changes"] ?? 0)!).Take(150).Select((f) => $"{f["filename"]} ({f["status"]}, +{f["additions"]} -{f["deletions"]})"))}");
    }
}
