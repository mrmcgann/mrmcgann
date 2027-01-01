using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>An error to record for Admin → Site health (reportError() in src/lib/errors.ts).</summary>
public sealed record ErrorReport(string Source, string? Name, string? Message, string? Stack, string? Path, string? Route = null,
    IReadOnlyDictionary<string, JsonNode?>? Context = null, string? Release = null);

/// <summary>
/// Records errors for Admin → Site health, cleaned and grouped exactly as the website records them. Never throws and
/// never holds a request up for long: if the database is what's broken, the report is dropped (the health checks
/// notice that separately). The same error from this server is written at most once every 2 seconds, the count carried, and
/// at most three are written at once, so a thousand things going wrong together never take the database's connections too.
/// </summary>
public sealed class ErrorReports(Db db, IConfiguration config, ILogger<ErrorReports> log)
{
    private const int AtOnce = 3;

    private readonly ConcurrentDictionary<string, (long At, int Pending)> recent = new();
    private int writing;

    private static ErrorReports? shared;
    private static IHttpContextAccessor? requests;

    /// <summary>
    /// The database couldn't do what was asked, and it wasn't a rule of ours saying no: something's broken. Whoever catches it may only say "Couldn't
    /// change your watchlist. Try again.", so it's noticed here, where every one of them goes by: counted as ours, and written down once it's been
    /// answered, unless somebody has by then. (The clock and our own looking write down their own.)
    /// </summary>
    public static void Notice(PostgresException e)
    {
        if (shared is not { } reports || requests?.HttpContext is not { } ctx || !Broken(e.SqlState) || VersionNumbers.Ours(ctx)) return;
        Early.Journeys.Faulty();
        if (ctx.Response.HasStarted || e.Data.Contains(Seen)) return;
        e.Data[Seen] = true;
        ctx.Response.OnCompleted(() => e.Data.Contains(Written) ? Task.CompletedTask : reports.ReportAsync(new ErrorReport("server", DatabaseFault, e.MessageText, null, ctx.Request.Path.Value)));
    }

    /// <summary>
    /// Something in the database didn't work, and didn't stop what it was done for: a risk score that couldn't be worked out, a look at an ad that
    /// couldn't be counted. All it does is warn of it, in a log that nobody reads, so it's written down with the rest.
    /// </summary>
    public static void Warned(object? sender, NpgsqlNoticeEventArgs e)
    {
        if (e.Notice.InvariantSeverity == "WARNING") Later(new ErrorReport("server", "Database warning", e.Notice.MessageText, null, null, "database"));
    }

    /// <summary>This one's being written down by whoever caught it.</summary>
    public static void Told(Exception? e) { if (e is PostgresException) e.Data[Written] = true; }

    public const string DatabaseFault = "Unexpected database error";
    private const string Seen = "tyrebiter.seen", Written = "tyrebiter.written";

    // a function or a column that isn't there, something that isn't allowed, a sum with no answer, two rows where there's one, and its own faults. What
    // our rules say (P0001), what was typed wrong (the rest of 22) and what's there already or isn't (23) are answers.
    private static bool Broken(string state) => state is "22004" or "22012" or "P0002" or "P0003" or "P0004"
        || state.Length == 5 && state[..2] is "0A" or "21" or "24" or "25" or "26" or "2F" or "34" or "38" or "39" or "42" or "54" or "F0" or "XX";

    /// <summary>For code with no log of its own to hand.</summary>
    internal static ILogger? Log => shared?.Journal;
    private ILogger Journal => log;

    /// <summary>Set at startup: the reporter for code with no services to hand (an unexpected database error's words).</summary>
    public static void Attach(IServiceProvider services)
    {
        shared = services.GetRequiredService<ErrorReports>();
        requests = services.GetService<IHttpContextAccessor>();
    }

    /// <summary>
    /// reportLater(): recorded once the answer has gone (or straight away outside a request), never failing. Without a
    /// place of its own it takes the request's (as the website takes the route it matched), else the route "server".
    /// </summary>
    public static void Later(ErrorReport r)
    {
        if (shared is not { } reports) return;
        var ctx = requests?.HttpContext;
        if (string.IsNullOrEmpty(r.Path) && string.IsNullOrEmpty(r.Route))
            r = ctx is null ? r with { Route = "server" } : r with { Path = ctx.Request.Path.Value };
        if (ctx is not null && !ctx.Response.HasStarted) ctx.Response.OnCompleted(() => reports.ReportAsync(r));
        else _ = Task.Run(() => reports.ReportAsync(r));
    }

    /// <summary>The release this server runs (the commit CI built it from), as the website's release().</summary>
    public string Release => ReleaseOf(config);

    public static string ReleaseOf(IConfiguration config) => config["Release"] is { Length: > 0 } r ? (r.Length > 7 ? r[..7] : r) : "local";

    public async Task<JsonNode?> ReportAsync(ErrorReport r)
    {
        try
        {
            var name = string.IsNullOrEmpty(r.Name) ? "Error" : r.Name;
            if (ErrorTrack.IsNoise(name, r.Message, r.Stack, r.Source)) return null;
            var message = ErrorTrack.Scrub(r.Message, 1000);
            if (message.Length == 0) message = "Unknown error";
            var path = string.IsNullOrEmpty(r.Path) ? null : ErrorTrack.Scrub(Traffic.CleanPath(JsonValue.Create(r.Path)), 200);
            var route = string.IsNullOrEmpty(r.Route) ? ErrorTrack.RouteOf(r.Path) : r.Route;
            var fp = ErrorTrack.Fingerprint(r.Source, name, message, route);
            var now = Environment.TickCount64;
            var pending = 0;
            if (recent.TryGetValue(fp, out var seen))
            {
                if (now - seen.At < 2000)
                {
                    recent[fp] = (seen.At, seen.Pending + 1);
                    return null;
                }
                pending = seen.Pending;
            }
            if (recent.Count > 5000) recent.Clear();
            if (Volatile.Read(ref writing) >= AtOnce)
            {
                // counted with the next one like it
                recent[fp] = (now - 2000, pending + 1);
                return null;
            }
            recent[fp] = (now, 0);
            var context = new JsonObject();
            foreach (var (k, v) in r.Context ?? new Dictionary<string, JsonNode?>())
            {
                if (v is null || (v is JsonValue sv && sv.GetValueKind() == System.Text.Json.JsonValueKind.String && sv.GetValue<string>().Length == 0)) continue;
                context[k.Length > 40 ? k[..40] : k] = v is JsonValue jv && jv.GetValueKind() is System.Text.Json.JsonValueKind.String
                    ? ErrorTrack.Scrub(jv.GetValue<string>(), 200)
                    : v is JsonValue nv && nv.GetValueKind() is System.Text.Json.JsonValueKind.Number or System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False
                        ? nv.DeepClone() : ErrorTrack.Scrub(v.ToJsonString(), 200);
            }
            var stack = ErrorTrack.ScrubStack(r.Stack);
            var release = string.IsNullOrEmpty(r.Release) ? Release : r.Release;
            Interlocked.Increment(ref writing);
            try
            {
                var said = await db.ScalarAsync(Caller.Service, "select record_error($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)::text",
                    [fp, r.Source, ErrorTrack.Scrub(name, 120) is { Length: > 0 } n ? n : "Error", message, stack.Length > 0 ? stack : null, path, route,
                     release.Length > 40 ? release[..40] : release, Db.Json(context.ToJsonString()), 1 + pending]);
                return JsonNode.Parse(said ?? "null");
            }
            finally
            {
                Interlocked.Decrement(ref writing);
            }
        }
        catch (Exception e) when (e is NpgsqlException or ObjectDisposedException or InvalidOperationException or TimeoutException)
        {
            log.Log(DbTrouble.Level(e), e, "An error report wasn't recorded");
            return null;
        }
    }
}
