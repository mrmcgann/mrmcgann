using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A Claude that says each thing it's been told to, in order, and keeps what it was asked.</summary>
internal sealed class ScriptedClaude : IClaudeChat
{
    public Queue<Func<JsonObject, JsonObject>> Next { get; } = new();
    public List<JsonObject> Asked { get; } = [];
    public bool Ready { get; set; } = true;
    private int uses;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default)
    {
        Asked.Add((JsonObject)request.DeepClone());
        return Task.FromResult(Next.Count > 0 ? Next.Dequeue()(request) : throw new ClaudeChatException("Claude didn't answer (529: Overloaded).", 529, "Overloaded"));
    }

    private static JsonObject Usage() => new() { ["input_tokens"] = 100, ["output_tokens"] = 50, ["cache_read_input_tokens"] = 1_000, ["cache_creation_input_tokens"] = 200 };

    /// <summary>It thinks, then uses these tools.</summary>
    public ScriptedClaude Uses(params (string Name, JsonObject Input)[] all)
    {
        Next.Enqueue((_) => new JsonObject
        {
            ["stop_reason"] = "tool_use", ["usage"] = Usage(),
            ["content"] = new JsonArray([new JsonObject { ["type"] = "thinking", ["thinking"] = "", ["signature"] = $"sig-{uses}" }, .. all.Select((t) => (JsonNode)new JsonObject { ["type"] = "tool_use", ["id"] = $"toolu_{++uses}", ["name"] = t.Name, ["input"] = t.Input })]),
        });
        return this;
    }

    public ScriptedClaude Says(string words)
    {
        Next.Enqueue((_) => new JsonObject { ["stop_reason"] = "end_turn", ["usage"] = Usage(), ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = words }) });
        return this;
    }
}

internal sealed class FakeLogs : ILogs
{
    public string Said { get; set; } = "Warnings and faults since 2:01 pm (Brisbane), against the hour before: 0 lines since, 0 before.\nNothing's being written now that wasn't being written before it.";
    public bool Ready => true;
    public Task<string> NewSinceAsync(DateTimeOffset began, DateTimeOffset now, CancellationToken ct = default) => Task.FromResult(Said);
}

/// <summary>
/// Why something went wrong, looked into by itself as it opens (Early/Causes.cs, migration 180), with a stand-in for Claude: what changed
/// just before is worked out by our own rules first and always there; Claude looks with tools that only read, is held to what it was
/// shown, to a day's looks and to what one may cost; whoever was paged is told; and when Claude can't look, our own rules' best is said.
/// </summary>
[Collection("api")]
public sealed class CausesApiTests(ApiFactory api) : IAsyncLifetime
{
    private static readonly string Now = new('b', 40), Before = new('a', 40);
    private readonly ScriptedClaude claude = new();
    private readonly FakeGitHub github = new();
    private readonly FakeLogs logs = new();
    private static int mobiles;

    public Task InitializeAsync()
    {
        Causes.Pause = 0;
        return ClearAsync();
    }

    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync()
    {
        await api.SettleAsync();
        foreach (var t in new[] { "incident_causes", "incidents", "health_checks", "health_events", "oncall_shifts", "outside_spells", "updates", "journey_minutes", "journey_slots", "journey_usual", "rounds" }) await api.Database.RunAsync($"delete from {t}");
        await api.Database.RunAsync("delete from health_marks where key in ('early', 'coming', 'rounds', 'oncall')");
        await api.Database.RunAsync("delete from settings where key = 'switches'");
    }

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private WebApplicationFactory<Program> Host(int most = 8) => api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) =>
    {
        s.AddSingleton<IClaudeChat>(claude).AddSingleton<IGitHub>(github).AddSingleton<ILogs>(logs);
        s.Configure<CauseOptions>((o) => o.MostADay = most);
    }));

    /// <summary>Somebody on call, whose texts reach them.</summary>
    private async Task<(Guid Id, string Email)> OnCallAsync(params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"causes.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = 'Pia', last_name = 'Oncall', mobile = $2, mobile_verified = true, role = 'admin' where id = $1", id, $"04915701{Interlocked.Increment(ref mobiles) % 90 + 10:D2}");
        if (roles.Length > 0) await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        await api.Database.RunAsync("insert into oncall_shifts (role, staff_id, starts_at, ends_at) values ('primary', $1, now() - interval '1 hour', now() + interval '1 day')", id);
        return (id, email);
    }

    /// <summary>Every bid has failed for the last eight minutes, a version went up nine minutes ago, and Site health's just noticed.</summary>
    private async Task<long> ProblemAsync(string check = "journeys.bid")
    {
        await api.Database.RunAsync("""
            insert into journey_minutes (at, journey, part, asked, worked, failed, people) select date_trunc('minute', now()) - make_interval(mins => m), 'bid', 'web', 6, case when m > 8 then 6 else 0 end, case when m > 8 then 0 else 6 end, case when m > 8 then 0 else 3 end
              from generate_series(0, 120) m
            """);
        await api.Database.RunAsync("insert into updates (release, asked_by, status, started_at, took_over, changes, step, share) values ($1, 'the pipeline', 'going', now() - interval '15 minutes', $2, '{\"Bids say more\"}', 'servers', 25)", Now, Before);
        await api.Database.RunAsync("insert into update_events (update_id, at, kind, words) select id, now() - interval '9 minutes', 'share', '25 people in a hundred are on it.' from updates");
        await api.Database.RunAsync("insert into health_checks (key, area, status, title, since) values ($1, 'What members do', 'fail', 'Bids and purchases are failing: all 54 in the last 10 minutes', now() - interval '1 minute')", check);
        await api.Database.RunAsync("select oncall_tick()");
        await api.Database.RunAsync("update incident_causes set due_at = now() - interval '1 second'");
        return long.Parse((await Row("select id::text from incidents"))!, System.Globalization.CultureInfo.InvariantCulture);
    }

    private static JsonObject Record(string sure, int suspect, string cause, params (string Said, string Saw, string From)[] evidence) => new()
    {
        ["sure"] = sure, ["suspect"] = suspect, ["cause"] = cause, ["short"] = "The new version broke bidding", ["against"] = "", ["first"] = new JsonArray("Put the version before back (Updates)."),
        ["evidence"] = new JsonArray([.. evidence.Select((e) => (JsonNode)new JsonObject { ["said"] = e.Said, ["saw"] = e.Saw, ["from"] = e.From })]),
    };

    private async Task<JsonObject> CauseAsync() => JsonNode.Parse((await Row("select cause_doc(c)::text from incident_causes c order by id desc limit 1"))!)!.AsObject();

    [Fact]
    public async Task ClaudeLooksIntoItWithToolsThatOnlyReadAndWhoeverWasPagedIsTold()
    {
        await OnCallAsync();
        var incident = await ProblemAsync();
        github.Answers[$"/repos/{{repo}}/compare/{Before}...{Now}"] = JsonNode.Parse("""
            { "commits": [{ "commit": { "message": "Bids say more\n\nAnd more" } }], "files": [{ "filename": "api/src/Tyrebiter.Api/Endpoints/TradeEndpoints.cs", "status": "modified", "additions": 3, "deletions": 1, "changes": 4, "patch": "-  select place_bid($1, $2)\n+  select place_bid_said($1, $2)" }, { "filename": ".env", "status": "added", "additions": 1, "deletions": 0, "changes": 1, "patch": "+SECRET" }] }
            """)!;
        github.Files["/repos/{repo}/contents/CLAUDE.md?ref=main"] = "# Tyrebiter\nNotes";
        claude.Uses(("what_people_did", new JsonObject { ["journey"] = "bid", ["minutes"] = 30 }), ("new_in_the_logs", []), ("version_changes", new JsonObject { ["file"] = "" }))
            .Uses(("version_changes", new JsonObject { ["file"] = "api/src/Tyrebiter.Api/Endpoints/TradeEndpoints.cs" }), ("version_changes", new JsonObject { ["file"] = ".env" }), ("delete_everything", []))
            .Uses(("record_cause", Record("likely", 1, "Version bbbbbbb asks the database for something it doesn't have, so every bid fails.", ("It began as the version went up", "25 people in a hundred are on it", "the records"), ("It asks for something new", "select place_bid_said($1, $2)", "version_changes"), ("Made up", "the disk is full at 2:02 pm", "new_in_the_logs"))));
        using var host = Host();
        Assert.True(await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow));
        Assert.False(await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow));

        var c = await CauseAsync();
        Assert.Equal(("done", "likely", "claude-opus-5-6"), ((string?)c["status"], (string?)c["sure"], (string?)c["model"]));
        Assert.StartsWith("Version bbbbbbb asks", (string?)c["cause"], StringComparison.Ordinal);
        Assert.Equal(["It began as the version went up", "It asks for something new"], c["because"]!.AsArray().Select((b) => (string?)b!["said"]));
        Assert.Equal("Put the version before back (Updates).", (string?)c["first"]![0]);
        // when it began, by the minute, and what our own rules had: there before Claude had finished
        var began = DateTimeOffset.Parse((string)c["began_to"]!, System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange((DateTimeOffset.UtcNow - began).TotalMinutes, 7.5, 9.5);
        Assert.Equal("update", (string?)c["suspects"]![0]!["kind"]);
        Assert.Contains(c["timeline"]!.AsArray(), (t) => (string?)t!["kind"] == "began");
        // what it came to: three answers of 100 sent, 50 written, 1,000 read again and 200 kept, at Opus 5.6's prices
        Assert.Equal(3 * ((100 * 4 + 50 * 20 + 1_000 * 0.2 + 200 * 5) / 1e6), (double)c["cost"]!, 4);
        Assert.Equal((3 * 1_300, 150), ((int)c["tokens_in"]!, (int)c["tokens_out"]!));

        // how it was asked: thinking high, never made to use a tool, one way to answer, and what it thought given back as it was
        Assert.Equal(3, claude.Asked.Count);
        var last = claude.Asked[^1];
        Assert.Equal("high", (string?)last["output_config"]!["effort"]);
        Assert.False(last.ContainsKey("tool_choice"));
        Assert.False(last.ContainsKey("temperature"));
        Assert.Equal("thinking", (string?)last["messages"]![1]!["content"]![0]!["type"]);
        Assert.StartsWith("sig-", (string?)last["messages"]![1]!["content"]![0]!["signature"], StringComparison.Ordinal);
        Assert.All(claude.Asked, (a) => Assert.InRange(a.ToJsonString().Split("\"cache_control\"").Length - 1, 2, 4));
        // each tool's own answer: what it asked for, nothing it shouldn't see, and nothing there isn't
        var first = last["messages"]![2]!["content"]!.AsArray().Select((r) => (string?)r!["content"]).ToList();
        Assert.Matches("(?s)^bid, a minute at a time.*\\d:\\d\\d [ap]m 6, 6, 0, 0, 0, 0.*\\d:\\d\\d [ap]m 6, 0, 0, 6, 0, 0", first[0]);
        Assert.StartsWith("Warnings and faults since", first[1], StringComparison.Ordinal);
        Assert.Contains("- Bids say more\n\n1 files that can be read here:\napi/src/Tyrebiter.Api/Endpoints/TradeEndpoints.cs (modified, +3 -1)", first[2], StringComparison.Ordinal);
        Assert.DoesNotContain(".env", first[2], StringComparison.Ordinal);
        var second = last["messages"]![4]!["content"]!.AsArray();
        Assert.Contains("+  select place_bid_said($1, $2)", (string?)second[0]!["content"], StringComparison.Ordinal);
        Assert.Equal("That file isn't one that changed (or it can't be read from here).", (string?)second[1]!["content"]);
        Assert.True((bool)second[2]!["is_error"]!);
        // never who: it's told somebody on our team, and nothing it's told says a name
        Assert.DoesNotContain("Pia", claude.Asked[0].ToJsonString(), StringComparison.Ordinal);

        // and whoever was paged has it, by text too since it's likely
        Assert.Equal("email,sms", await Row("select string_agg(channel, ',' order by channel) from outbox where dedupe_key like $1 and title = 'Probably: The new version broke bidding'", $"oncall:{incident}:cause.%"));
        Assert.Contains("Claude worked this out by itself from our own records, and it's often wrong", await Row("select body from outbox where dedupe_key like $1 and channel = 'email'", $"oncall:{incident}:cause.%"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task WhatItMadeUpIsLeftOutAndNobodysToldAnything()
    {
        await OnCallAsync();
        var incident = await ProblemAsync();
        claude.Uses(("record_cause", Record("likely", 1, "The disk was full, so the database stopped.", ("The disk was full", "No space left on device at 14:02:11", "new_in_the_logs"))));
        using var host = Host();
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        var c = await CauseAsync();
        Assert.Equal(("done", "cant_tell", null), ((string?)c["status"], (string?)c["sure"], (string?)c["cause"]));
        Assert.Equal("It had an idea, but what it said it had seen wasn't there, so it's been left out.", (string?)c["words"]);
        Assert.NotEmpty(c["suspects"]!.AsArray());
        Assert.Equal("0", await Row("select count(*)::text from outbox where dedupe_key like $1", $"oncall:{incident}:cause.%"));
    }

    [Fact]
    public async Task ClaudeNotAnsweringLeavesOurOwnRulesBest()
    {
        await OnCallAsync();
        var incident = await ProblemAsync();
        using var host = Host();
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Equal(3, claude.Asked.Count);
        var c = await CauseAsync();
        Assert.Equal(("done", "possible", "rules"), ((string?)c["status"], (string?)c["sure"], (string?)c["model"]));
        Assert.StartsWith("An update went up: version bbbbbbb (Bids say more).", (string?)c["cause"], StringComparison.Ordinal);
        Assert.Equal("By our own rules, from what changed just before: Claude didn't answer (529: Overloaded).", (string?)c["words"]);
        Assert.Equal("Hold updates until it's been found.", (string?)c["first"]![1]);
        // by email only: it's not sure enough to text anybody
        Assert.Equal("email", await Row("select string_agg(channel, ',') from outbox where dedupe_key like $1", $"oncall:{incident}:cause.%"));
    }

    [Fact]
    public async Task ItsAskedOnlySoManyTimesADayAndNotAtAllWhileItsTurnedOff()
    {
        await ProblemAsync();
        using var host = Host(most: 0);
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Empty(claude.Asked);
        Assert.Equal("By our own rules, from what changed just before: Claude's looked into 0 today, which is as many as it may.", (string?)(await CauseAsync())["words"]);

        // turned off by our team
        await ClearAsync();
        await ProblemAsync();
        await api.Database.RunAsync("insert into settings (key, value) values ('switches', '{\"causes\": false}')");
        using var off = Host();
        await off.Services.GetRequiredService<Switches>().LookAsync();
        await off.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Empty(claude.Asked);
        Assert.Contains("our team's turned Claude's look off", (string?)(await CauseAsync())["words"], StringComparison.Ordinal);

        // and not set up at all
        await ClearAsync();
        await ProblemAsync();
        claude.Ready = false;
        using var none = Host();
        await none.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Contains("Claude isn't set up here", (string?)(await CauseAsync())["words"], StringComparison.Ordinal);
    }

    [Fact]
    public async Task OneThatOnlyTalksIsAskedForItsAnswerTwiceAndThenLeft()
    {
        await ProblemAsync();
        claude.Says("I think it's the update.").Says("Really, it's the update.").Says("As I said.");
        using var host = Host();
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Equal(3, claude.Asked.Count);
        Assert.Contains(CauseWords.Answer, claude.Asked[1].ToString(), StringComparison.Ordinal);
        var c = await CauseAsync();
        Assert.Equal(("cant_tell", "Claude looked, and didn't come to an answer."), ((string?)c["sure"], (string?)c["words"]));
    }

    [Fact]
    public async Task WhatSaysForItselfWhatsWrongCostsNothing()
    {
        await ProblemAsync("security.views");
        using var host = Host();
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        Assert.Empty(claude.Asked);
        Assert.Equal(("cant_tell", "What's wrong says it by itself: there's nothing more to work out."), ((string?)(await CauseAsync())["sure"], (string?)(await CauseAsync())["words"]));
    }

    [Fact]
    public async Task ItsOnOnCallAndWhoeverFixedItSaysWhetherThatWasItOrAsksForAnotherLook()
    {
        var (id, email) = await OnCallAsync("support");
        var incident = await ProblemAsync();
        using var host = Host();
        await host.Services.GetRequiredService<Causes>().NextAsync(DateTimeOffset.UtcNow);
        using var pia = host.CreateClient();
        pia.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        async Task<(HttpStatusCode, JsonObject)> Act(string action, object body)
        {
            using var r = await pia.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
            return (r.StatusCode, JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? []);
        }
        var page = (await pia.GetFromJsonAsync<JsonObject>(new Uri("/api/admin/on-call", UriKind.Relative)))!;
        Assert.Equal("possible", (string?)page["open"]!["cause"]!["sure"]);
        var one = (await pia.GetFromJsonAsync<JsonObject>(new Uri($"/api/admin/on-call/{incident}", UriKind.Relative)))!;
        var cause = (one["incident"] ?? one)["cause"]!;
        Assert.Equal(incident, (long)cause["incident"]!);

        var (status, said) = await Act("cause-verdict", new { causeId = (long)cause["id"]!, verdict = "wrong" });
        Assert.Equal((HttpStatusCode.BadRequest, "Say what it really was, so the next one's better."), (status, (string?)said["error"]));
        (status, said) = await Act("cause-verdict", new { causeId = (long)cause["id"]!, verdict = "wrong", note = "It was the terms." });
        Assert.Equal((HttpStatusCode.OK, "wrong", AdminActions.Word("causeVerdict")), (status, (string?)said["cause"]!["verdict"]!["said"], (string?)said["note"]));
        (status, said) = await Act("cause-again", new { incidentId = incident });
        Assert.Equal((HttpStatusCode.OK, "waiting", 2), (status, (string?)said["cause"]!["status"], (int)said["cause"]!["look"]!));
        (status, said) = await Act("cause-again", new { incidentId = incident });
        Assert.Equal((HttpStatusCode.BadRequest, "It's being looked into now."), (status, (string?)said["error"]));
        (status, _) = await Act("cause-again", new { });
        Assert.Equal(HttpStatusCode.NotFound, status);
        // (its own page, and turning things off, are for whoever looks after the site)
        using (var r = await pia.GetAsync(new Uri("/api/admin/early-warning", UriKind.Relative))) Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        (status, _) = await Act("switch", new { part = "live", on = false, why = "Trying it out" });
        Assert.Equal(HttpStatusCode.Forbidden, status);
    }
}
