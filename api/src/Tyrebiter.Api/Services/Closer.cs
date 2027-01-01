using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

public sealed class CloserOptions
{
    /// <summary>Whether this server closes auctions as they're due ("Closer" in the settings). Without any that does, the clock closes them, each minute.</summary>
    public bool On { get; set; } = true;
}

/// <summary>
/// Closes each auction on the second it says (migration 177). Every server knows when the next one's due, by the database's own
/// clock, and is there as it closes; whichever gets to it first closes it, so there's no one server it all hangs on. A bid that
/// reached us in time but is still being worked out is in first (<c>close_pause()</c>), and moves the close like any late bid.
/// <para>
/// On the hour there can be thousands: the ones with bids on them first, a few in each transaction, two of those at once from a
/// server and three from all of them together (<c>close_ended()</c>), each on its bidders' screens as it's done
/// (<see cref="LiveTeller"/>). Then the sales are finished and everyone's told, as the clock does. Nothing closes while people
/// can't bid, nor until the auctions that were due while they couldn't have been given more time (<c>outage_check()</c>,
/// migration 176); and when even that can't be asked it's left to the clock, which comes round each minute and closes anything
/// that's been missed.
/// </para>
/// </summary>
public sealed class Closer(Db db, Sales sales, Sender sender, HealthMarks marks, IOptions<CloserOptions> options, ErrorReports reports, Early.Switches switches, ILogger<Closer> log) : BackgroundService
{
    /// <summary>How long it goes without looking again at when the next one's due (our team can bring one forward).</summary>
    private const int LongestMs = 10_000;

    private const int AtATime = 20;

    private long looked = -1;
    private bool held;
    private int finishing;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.On) return;
        // its own few connections, never the ones people are waiting for
        using var lane = DbPools.AsClock();
        for (var failures = 0; !stoppingToken.IsCancellationRequested;)
        {
            int wait;
            try
            {
                wait = await PassAsync(stoppingToken);
                failures = 0;
            }
            catch (Exception e)
            {
                // the database's away, or something's wrong that isn't one listing's: the clock comes round too
                wait = Math.Min(LongestMs, 1_000 * ++failures);
                if (e is not DbBusyException)
                {
                    log.LogWarning(e, "Auctions couldn't be closed just now");
                    if (failures == 3) await reports.ReportAsync(new ErrorReport("clock", e.GetType().Name, e.Message, e.StackTrace, "/api/cron/process", "clock: closing on the second"));
                }
            }
            if (wait > 0) await Task.Delay(wait, stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }

    /// <summary>Closes what's due, if anything is; how long until there may be more to do, in thousandths of a second.</summary>
    internal async Task<int> PassAsync(CancellationToken ct = default)
    {
        // (Site health hears that somebody's here, once a minute)
        await marks.MarkAsync("closer");
        // (our team's left it to the clock, once a minute)
        if (switches.Off("closer")) return 2_000;
        var due = await db.ScalarAsync(Caller.Service, "select close_wait()::text", ct: CancellationToken.None);
        if (due is null) return LongestMs;
        var wait = int.Parse(due, CultureInfo.InvariantCulture);
        if (wait > 0) return Math.Min(wait, LongestMs);
        if (await HeldAsync()) return 5_000;
        var from = Environment.TickCount64 + wait;
        var some = await SomeAsync();
        var closed = Math.Max(0L, some);
        // a lot of them, as there are on the hour: two at it from here on
        if (some == AtATime) closed += (await Task.WhenAll(RestAsync(ct), RestAsync(ct))).Sum();
        if (closed > 0)
        {
            var late = Environment.TickCount64 - from;
            log.LogInformation("Closed {Count} listings, the last {Ms} ms after the first was due", closed, late);
            await marks.MarkAsync("closed", new JsonObject { ["closed"] = closed, ["ms"] = late });
            Finish();
        }
        // -1: as many as should be are closing them already. None: one that's due but busy with a bid is there again in a moment
        return some < 0 ? 1_000 : closed > 0 ? 0 : 100;
    }

    /// <summary>Closes a few of what's due, in one transaction: how many, or -1 when as many as should be are closing them already.</summary>
    private async Task<int> SomeAsync() =>
        int.Parse(await db.ScalarAsync(Caller.Service, "select close_ended($1)::text", [AtATime], CancellationToken.None) ?? "0", CultureInfo.InvariantCulture);

    /// <summary>And the rest, a few at a time, until there's nothing left for this one to do.</summary>
    private async Task<long> RestAsync(CancellationToken ct)
    {
        long closed = 0;
        while (!ct.IsCancellationRequested && await SomeAsync() is > 0 and var some) closed += some;
        return closed;
    }

    /// <summary>
    /// Whether to hold off: people couldn't bid in the last minute, or auctions are still being given more time for when they couldn't. It
    /// goes by whole minutes, so it's asked once in each, and again every few seconds for as long as it says to hold.
    /// </summary>
    private async Task<bool> HeldAsync()
    {
        var minute = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60;
        if (minute == looked && !held) return false;
        var look = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select outage_check()::text") ?? "{}") as JsonObject ?? [];
        looked = minute;
        return held = Js.Truthy(look["hold"]) || Js.Truthy(look["moving"]);
    }

    /// <summary>The sales it made finished, and everyone told: behind the closing, and once however many closed meanwhile.</summary>
    private void Finish()
    {
        // (more has closed since it began: round again when it's done)
        if (Interlocked.Increment(ref finishing) > 1) return;
        _ = Task.Run(async () =>
        {
            using var lane = DbPools.AsClock();
            for (var seen = 1; ;)
            {
                try
                {
                    await sales.ProcessAsync(TimeSpan.FromMinutes(2));
                    while (await db.ScalarAsync(Caller.Service, "select queue_status_notices(p_limit => 50)::text") is { } n && n != "0") sender.Kick();
                    sender.Kick();
                }
                catch (Exception e)
                {
                    // the clock finishes them
                    if (e is not DbBusyException) log.LogWarning(e, "What closed couldn't all be finished just now");
                }
                var now = Interlocked.CompareExchange(ref finishing, 0, seen);
                if (now == seen) return;
                seen = now;
            }
        });
    }
}
