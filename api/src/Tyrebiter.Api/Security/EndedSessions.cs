using System.Collections.Concurrent;
using System.Collections.Frozen;
using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>How often each server looks at what's changed about who's logged in, and says what it's seen.</summary>
public sealed class SecurityOptions
{
    /// <summary>Sessions that have ended, and what our team's shut: each second (0: only when asked, as in tests).</summary>
    public int EndedEveryMs { get; set; } = 1000;

    /// <summary>Passwords tried by devices we don't know, said and added up: every five seconds (0: only when asked).</summary>
    public int GuessesEveryMs { get; set; } = 5000;

    /// <summary>How long an answer that could say who has an account takes, whoever it's about (Evenly; 0 in tests).</summary>
    public int EvenMs { get; set; } = 500;
}

/// <summary>
/// Logged out means out. An access token is good for a quarter of an hour by itself, so it can be read without asking the database on every
/// call; but the moment a session's ended (logged out, a new password, "This wasn't me", the account closed), every server hears within a
/// second or so and refuses its token from then on. Kept for as long as a token could still be in date. While the database can't be
/// asked, nothing can be ended either, and what was known still stands.
/// <para>
/// With it comes what our team's shut in a hurry (Admin → Alarms; signin.ended_since(), migration 184): everybody logged out at once, other
/// companies' software, or the whole site taking nothing new.
/// </para>
/// </summary>
public sealed class EndedSessions(DbPools pools, IOptions<SecurityOptions> options, ILogger<EndedSessions> log) : BackgroundService
{
    /// <summary>Longer than a token lives.</summary>
    private static readonly TimeSpan Kept = TimeSpan.FromMinutes(20);

    /// <summary>Looked at again each time: something that took a while to finish says it happened when it began.</summary>
    private static readonly TimeSpan Overlap = TimeSpan.FromSeconds(30);

    private sealed record Everyone(DateTimeOffset At, Guid? Keep);

    private readonly ConcurrentDictionary<Guid, DateTimeOffset> over = new();
    private DateTimeOffset since = DateTimeOffset.MinValue;
    private DateTimeOffset tidied = DateTimeOffset.UtcNow;
    private Everyone? everyone;
    private FrozenSet<string> shut = FrozenSet<string>.Empty;

    public bool Over(Guid session) => over.ContainsKey(session);

    /// <summary>Whether a token's any good still: its session hasn't ended, and it isn't from before everybody was logged out (but for whoever did it).</summary>
    public bool Over(Guid? session, DateTimeOffset made) =>
        (session is { } s && over.ContainsKey(s)) || (Volatile.Read(ref everyone) is { } e && made < e.At && (session is null || session != e.Keep));

    public void Add(Guid session) => over[session] = DateTimeOffset.UtcNow;

    /// <summary>What our team's shut for now: "cashouts", "software", "changes" or "team".</summary>
    public bool Shut(string door) => Volatile.Read(ref shut).Contains(door);

    /// <summary>Looks now.</summary>
    public async Task LookAsync()
    {
        var now = DateTimeOffset.UtcNow;
        try
        {
            var from = since == DateTimeOffset.MinValue ? now - Kept : since - Overlap;
            var said = await pools.For(Caller.Service).AskAsync(async (source) =>
            {
                await using var conn = await source.OpenConnectionAsync();
                await using var batch = new NpgsqlBatch(conn);
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select signin.ended_since($1)::text") { Parameters = { new NpgsqlParameter { Value = from.ToUniversalTime() } } });
                await using var rows = await batch.ExecuteReaderAsync();
                await rows.NextResultAsync();
                return await rows.ReadAsync() ? await rows.GetFieldValueAsync<string>(0) : "{}";
            });
            var o = JsonNode.Parse(said) as JsonObject;
            foreach (var id in o?["ended"] as JsonArray ?? [])
                if (Guid.TryParse((string?)id, out var session)) over.TryAdd(session, now);
            Volatile.Write(ref everyone, (string?)o?["out"] is { } out_ ? new Everyone(When(out_), Guid.TryParse((string?)o["keep"], out var keep) ? keep : null) : null);
            var doors = (o?["shut"] as JsonArray ?? []).Select((x) => (string?)x ?? "").ToFrozenSet(StringComparer.Ordinal);
            if (!doors.SetEquals(shut)) log.LogWarning("Our team's shut: {Doors}", doors.Count == 0 ? "nothing any more" : string.Join(", ", doors.Order(StringComparer.Ordinal)));
            Volatile.Write(ref shut, doors);
            // (by the database's own clock: a server's can be out)
            if ((string?)o?["now"] is { } at) since = When(at);
            if (now - tidied > TimeSpan.FromMinutes(1))
            {
                tidied = now;
                foreach (var (id, seen) in over)
                    if (now - seen > Kept) over.TryRemove(id, out _);
            }
        }
        catch (Exception e)
        {
            if (e is not DbBusyException) log.LogWarning(e, "The sessions that have ended couldn't be looked at");
        }
    }

    private static DateTimeOffset When(string at) => DateTimeOffset.Parse(at, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (options.Value.EndedEveryMs <= 0) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(options.Value.EndedEveryMs));
        do await LookAsync();
        while (await timer.WaitForNextTickAsync(stoppingToken).AsTask().ContinueWith((t) => t.IsCompletedSuccessfully && t.Result, TaskScheduler.Default));
    }
}

/// <summary>What's refused while our team has something shut (Admin → Alarms; migration 184), in words that say nothing's wrong with what they did.</summary>
public static class ShutDoors
{
    /// <summary>Where other companies' software comes: dealers', a business's own, and the shops members have joined up.</summary>
    private static readonly PathString[] Software = ["/api/partner", "/api/v1", "/api/oauth", "/api/feeds", "/api/shops"];

    /// <summary>
    /// What goes on while nothing new's taken: getting in and out, our own pages, and what other computers have to tell us (a payment that's
    /// already been made, our clock, an alarm), and people with something to tell us. And looking, which a few ask for the way a change is asked for.
    /// </summary>
    private static readonly PathString[] GoesOn =
    [
        "/api/auth", "/api/admin", "/api/cron", "/api/stripe", "/api/oncall", "/api/alarms", "/api/watcher", "/api/numbers", "/api/city", "/api/errors", "/api/blocked",
        "/api/t", "/api/ads/seen", "/api/lots/search", "/api/places", "/api/push", "/api/notifications", "/api/unsubscribe", "/api/contact", "/api/reports",
    ];

    /// <summary>
    /// Whether anything's taken from other companies now: while their software's shut out (or nothing new's taken at all), we don't go and
    /// read a dealer's file, a shop or a publisher's feed either, nor send a shop anything. It's all due again the moment it's opened.
    /// </summary>
    public static async Task<bool> NothingFromOthersAsync(this Db db, CancellationToken ct = default) =>
        await db.ScalarAsync(Caller.Service, "select (door_shut('software') or door_shut('changes'))::text", [], ct) == "true";

    public static IApplicationBuilder UseShutDoors(this IApplicationBuilder app)
    {
        var team = app.ApplicationServices.GetRequiredService<EndedSessions>();
        return app.Use((ctx, next) =>
        {
            var r = ctx.Request;
            if (team.Shut("software") && Software.Any((s) => r.Path.StartsWithSegments(s))) return HeldAsync(ctx, "software");
            if (team.Shut("changes") && !HttpMethods.IsGet(r.Method) && !HttpMethods.IsHead(r.Method) && !HttpMethods.IsOptions(r.Method)
                && !GoesOn.Any((s) => r.Path.StartsWithSegments(s)) && !(r.Path.Value ?? "").EndsWith("/view", StringComparison.Ordinal)) return HeldAsync(ctx, "changes");
            return next(ctx);
        });
    }

    // (locked, not busy: a page that's told we're busy sends it again by itself)
    private static Task HeldAsync(HttpContext ctx, string door)
    {
        Early.Journeys.Held(ctx);
        ctx.Response.StatusCode = StatusCodes.Status423Locked;
        ctx.Response.Headers.RetryAfter = "600";
        Edge.Private(ctx);
        return ctx.Response.WriteAsJsonAsync(new { error = AppConfig.Held(door), code = "held" });
    }
}
