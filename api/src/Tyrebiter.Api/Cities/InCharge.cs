using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Whether this server's city is the one in charge: only then does it take anything (a bid, a payment, a message), close an auction, send
/// anything or ask anything of another company. Two cities both doing that would each sell the same thing.
/// <para>
/// Its own database says so every second (<see cref="DbPulse"/>, city_now(): a copy can't be in charge, nor one on hold while everyone's
/// moved). That's enough while cities change places in good order. It isn't when Sydney's been cut off with its database still going: that
/// goes on saying what it always has. So the word kept outside both cities (<see cref="CityStore"/>) is read every few seconds too, and it
/// wins; and a server that can't read it, and has had nobody sent to it by the edge for a while either, takes it that it's been cut off and
/// stops. (Either one's enough to carry on: the bucket being away must never stop a city people are using. But once it has stopped, one person
/// isn't: some corner of the edge that hasn't heard yet could still be sending the odd one here a minute after everyone else has gone. Only
/// people coming for a minute on end are, or reading it again.)
/// </para>
/// <para>
/// It isn't left to each thing a server does to ask: while its city isn't in charge, everything it asks its database is for reading only
/// (<see cref="Db"/>), so nothing can be changed there however it's come by.
/// </para>
/// </summary>
public sealed class InCharge(IOptions<CityOptions> options, CityStore store, ILogger<InCharge> log, TimeProvider? time = null) : BackgroundService
{
    private readonly TimeProvider clock = time ?? TimeProvider.System;
    private volatile string said = "";
    private int turn;
    private Marker? marker;
    // when it was last sure (it read the word, or somebody was sent here while it was sure already); when anybody last was; and since when they've
    // been coming without a break
    private long sure = Never, visited = Never, coming = Never;
    private bool was;
    private const long Never = long.MinValue / 2;

    private long Now => clock.GetTimestamp() * 1000 / clock.TimestampFrequency;

    /// <summary>The city this server's in; empty when there's only one.</summary>
    public string Here => options.Value.Here;
    public bool Only => options.Value.Here.Length == 0;

    /// <summary>Whether its database has said yet.</summary>
    public bool Known => Only || said.Length > 0;

    /// <summary>Whether it's this city's to do.</summary>
    public bool Yes => Only || (said == "here" && Elsewhere is null);

    /// <summary>It's in charge, but everyone's just being moved: what was going on is finished, and nothing more's begun.</summary>
    public bool Holding => !Only && said == "hold" && Elsewhere is null;

    /// <summary>Whether anything can be changed here at all.</summary>
    public bool MayChange => Yes || Holding;

    /// <summary>Why it isn't, or null when it is.</summary>
    public string? Why => Only ? null : said switch
    {
        "here" => Elsewhere,
        "hold" => "everyone's being moved",
        "copy" => "its database is a copy of the other city's",
        "other" => "its database hasn't been told it's in charge",
        _ => "it hasn't heard from its database yet",
    };

    /// <summary>What's known from outside its own database that says it isn't, whatever that says.</summary>
    private string? Elsewhere
    {
        get
        {
            // (A word that's older than the database's own isn't news. One that's newer is, even when it names this city: this database is one that
            // was left behind, or a backup that's only just been put back, and nobody's told it to take over yet. But one that's never been told of any
            // turn, when the word's the very first there's been, is only being set up.)
            if (Volatile.Read(ref marker) is { } m && (m.City == Here ? m.Turn > Turn && (Turn > 0 || m.Turn > 1) : m.Turn >= Turn)) return m.City == Here
                ? $"there's a newer database in {CityOptions.Name(Here)} than this one (turn {m.Turn})" : $"{CityOptions.Name(m.City)}'s in charge (turn {m.Turn})";
            return options.Value.Bucket.Length == 0 || Sure ? null : "it's been cut off: it can't read which city's in charge, and nobody's being sent to it";
        }
    }

    private bool Sure => Now - Volatile.Read(ref sure) < options.Value.SureMs;

    public int Turn => Volatile.Read(ref turn);

    /// <summary>What its database says: "here 3", "hold 3", "other 3" or "copy" (city_now()).</summary>
    public void Heard(string? now)
    {
        if (now is null) return;
        var at = now.IndexOf(' ', StringComparison.Ordinal);
        if (at > 0 && int.TryParse(now.AsSpan(at + 1), NumberStyles.None, CultureInfo.InvariantCulture, out var n)) Volatile.Write(ref turn, n);
        said = at > 0 ? now[..at] : now;
        Say();
    }

    /// <summary>Somebody was sent here by the edge.</summary>
    public void Visitor()
    {
        var now = Now;
        // (nobody for as long as it takes to be unsure, and they're coming afresh)
        if (now - Interlocked.Exchange(ref visited, now) >= options.Value.SureMs) Volatile.Write(ref coming, now);
        if (Sure || now - Volatile.Read(ref coming) >= options.Value.LongMs) Volatile.Write(ref sure, now);
    }

    /// <summary>Whether people are being sent here, whatever this city can do for them.</summary>
    public bool Visited => Now - Volatile.Read(ref visited) < 10_000;

    public override async Task StartAsync(CancellationToken cancellationToken)
    {
        // (read before anybody's let in: one that's just started has nothing else to go by)
        if (!Only && store.Ready) await ReadAsync(cancellationToken);
        await base.StartAsync(cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (Only || !store.Ready) return;
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(options.Value.ReadMs, stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            if (!stoppingToken.IsCancellationRequested) await ReadAsync(stoppingToken);
        }
    }

    /// <summary>Reads the word kept outside both cities. (None there yet: the databases' own word is all there is.)</summary>
    internal async Task ReadAsync(CancellationToken ct)
    {
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(5));
            var kept = await store.ReadAsync(CityStore.InCharge, limit.Token);
            Volatile.Write(ref marker, Marker.From(kept?.Value));
            Volatile.Write(ref sure, Now);
        }
#pragma warning disable CA1031 // whatever went wrong, it's only that it couldn't be read: a server is never stopped by this
        catch (Exception e)
#pragma warning restore CA1031
        {
            if (!ct.IsCancellationRequested) log.LogInformation("Which city's in charge couldn't be read just now: {Why}", e.Message);
        }
        Say();
    }

    private void Say()
    {
        var yes = Yes;
        if (yes == was || Only) return;
        was = yes;
        if (yes) log.LogWarning("{City} is in charge (turn {Turn}): this server's taking bids, closing auctions and sending", CityOptions.Name(Here), Turn);
        else log.LogWarning("This server in {City} isn't doing anything by itself: {Why}", CityOptions.Name(Here), Why);
    }
}
