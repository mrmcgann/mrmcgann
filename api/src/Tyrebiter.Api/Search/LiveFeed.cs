using System.Data;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Search;

/// <summary>How each server's own search is kept up to date ("Live" in the settings).</summary>
public sealed class LiveOptions
{
    /// <summary>How often it looks for what's changed. 0: before each search instead (tests); less: it isn't used at all.</summary>
    public int EveryMs { get; set; } = 1000;
}

/// <summary>
/// Fills <see cref="LiveIndex"/> as the server starts and follows the database from then on: each second, the listings whose
/// numbers are in live_changes since it last looked, read again (one with no row in live_lots has closed). It asks for
/// everything from a transaction that was still open last time, so one that commits late is never missed; what it's read
/// before that's still being asked about is left out by the database where it can tell (pg_visible_in_snapshot()).
/// Away for more than ten minutes, told that all of it's changed (a 0 among the numbers), or on a database that's gone back
/// in time (a restore, a failover), it starts again.
/// Searches carry on with what's here while the database is away.
/// </summary>
public sealed class LiveFeed(DbPools pools, LiveIndex index, ListCards cards, IOptions<LiveOptions> options, ILogger<LiveFeed> log, Early.Switches? switches = null) : BackgroundService
{
    /// <summary>The record of changes is kept for fifteen minutes (live_changes_prune()).</summary>
    private static readonly TimeSpan Longest = TimeSpan.FromMinutes(10);

    /// <summary>Whole again now and then, whatever's happened.</summary>
    private static readonly TimeSpan Whole = TimeSpan.FromHours(6);

    private const string Columns = """
        l.id, l.seller_id, l.category, l.kind, l.make, l.model, l.state, l.district, l.fuel_group, l.trans_group, l.drive, l.year, l.odometer, l.hours, l.engine_cc, l.berths,
        (l.length_m * 100)::int, (l.lat * 10000)::int, (l.lng * 10000)::int, l.licence_class, coalesce(l.lams, false), l.method, l.seller_type, l.condition, l.safety, l.registration, l.runs, l.write_off_status,
        l.visual_grade, l.live_state is not null, l.sale_id, l.pickup, l.ship_free, l.inspected_at is not null, l.has_reserve, l.reserve_met, (l.current_bid * 100)::bigint, (l.start_price * 100)::bigint,
        (l.buy_now_price * 100)::bigint, l.bid_count, l.boosted, l.promo_rank, l.top_at, coalesce(l.home_feature, false), l.published_at, l.ends_at, l.search, l.direct
        """;

    private readonly SemaphoreSlim one = new(1, 1);
    private string? snapshot;
    private ulong from;
    private long wholeAt;
    private int failures;

    private bool Off => options.Value.EveryMs < 0;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (options.Value.EveryMs <= 0) return;
        while (!stoppingToken.IsCancellationRequested)
        {
            var started = Environment.TickCount64;
            await LookAsync(stoppingToken);
            // a second from the start of the last look, a little longer each time it can't (while the database is being left alone a look
            // costs nothing, and the first thing wanted of it once it's back is what's changed)
            var wait = Math.Max(50, options.Value.EveryMs * (pools.Feed(direct: false).Breaker.Held ? 1 : Math.Min(1 + failures, 10)) - (Environment.TickCount64 - started));
            try
            {
                await Task.Delay(TimeSpan.FromMilliseconds(wait), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    /// <summary>
    /// Whether a search can be answered here now: it's within ten seconds of the database, or (<paramref name="anyway"/>, the
    /// database being away) not more than fifteen minutes behind. In tests it's brought up to date first.
    /// </summary>
    public async ValueTask<bool> ReadyAsync(bool anyway = false, CancellationToken ct = default)
    {
        // (our team can send searches to the database instead, in a hurry; with that away, what's here is all there is)
        if (Off || (!anyway && switches?.Off("memory") == true)) return false;
        if (options.Value.EveryMs == 0 && !anyway) await LookAsync(ct);
        return index.Behind < (anyway ? TimeSpan.FromMinutes(15) : TimeSpan.FromSeconds(10));
    }

    /// <summary>Looks once. Never fails: what went wrong is logged, and what's here stays as it is.</summary>
    internal async Task LookAsync(CancellationToken ct)
    {
        await one.WaitAsync(ct);
        try
        {
            var asOf = Environment.TickCount64;
            var since = snapshot is null || index.Behind > Longest || asOf - wholeAt > (long)Whole.TotalMilliseconds ? null : snapshot;
            // (read first and put in place after, so a look that's been given up on never changes anything)
            // the read copy isn't answering: the database itself
            Place(await pools.Feed(direct: failures >= 3).AskAsync((source) => ReadAsync(source, since, from, ct)), asOf);
            failures = 0;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // the server's stopping
        }
        catch (Exception e)
        {
            // from the beginning if what's here can't be told apart from what's there
            if (e is PostgresException { SqlState: "22P02" or "22023" }) snapshot = null;
            if (failures++ is 0 or 30) log.LogWarning(e, "What's for sale couldn't be read just now; searches use what's here, or the database");
            if (failures == 30) ErrorReports.Later(new ErrorReport("server", "Search in memory", $"What's for sale hasn't been read for a while: {e.Message}", e.StackTrace, "/api/lots/search", "live feed"));
        }
        finally
        {
            one.Release();
        }
    }

    /// <summary>What a look found: all of it, or what's changed since the last one; and where the database was.</summary>
    private sealed record Found(LiveIndex.Shelf? All, List<long> Gone, List<LiveRow> Now, (string Snapshot, ulong From, bool Copy) Mark);

    private static async Task<Found> ReadAsync(NpgsqlDataSource source, string? since, ulong from, CancellationToken ct)
    {
        await using var conn = await source.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(IsolationLevel.RepeatableRead, CancellationToken.None);
        var found = (since is null ? null : await ChangesAsync(conn, tx, since, from)) ?? await AllAsync(conn, tx);
        await tx.CommitAsync(CancellationToken.None);
        return found;
    }

    private void Place(Found found, long asOf)
    {
        var mark = found.Mark;
        if (found.All is { } shelf)
        {
            index.Replace(shelf, asOf);
            wholeAt = asOf;
            log.LogInformation("What's for sale is in memory: {Count} listings in {Ms} ms", shelf.Count, Environment.TickCount64 - asOf);
        }
        else if (found.Gone.Count + found.Now.Count == 0)
        {
            index.Same(asOf);
        }
        else
        {
            index.Change((shelf) =>
            {
                foreach (var id in found.Gone) shelf.Remove(id);
                foreach (var row in found.Now) row.Into(shelf);
            }, asOf);
            foreach (var id in found.Gone) cards.Forget(id);
            foreach (var row in found.Now) cards.Forget(row.Row.Id);
        }
        (snapshot, from) = (mark.Copy ? "" : mark.Snapshot, mark.From);
    }

    private static NpgsqlBatch Batch(NpgsqlConnection conn, NpgsqlTransaction tx, string rows, params NpgsqlParameter[] args)
    {
        var batch = new NpgsqlBatch(conn, tx);
        batch.BatchCommands.Add(new NpgsqlBatchCommand("set local role service_role"));
        batch.BatchCommands.Add(new NpgsqlBatchCommand("select pg_current_snapshot()::text, pg_snapshot_xmin(pg_current_snapshot())::text, pg_is_in_recovery()"));
        var cmd = new NpgsqlBatchCommand(rows);
        cmd.Parameters.AddRange(args);
        batch.BatchCommands.Add(cmd);
        return batch;
    }

    /// <summary>Where the database is now, from the batch's second answer; then on to the rows.</summary>
    private static async Task<(string Snapshot, ulong From, bool Copy)> MarkAsync(NpgsqlDataReader reader)
    {
        await reader.ReadAsync();
        var mark = (reader.GetString(0), ulong.Parse(reader.GetString(1), System.Globalization.CultureInfo.InvariantCulture), reader.GetBoolean(2));
        await reader.NextResultAsync();
        return mark;
    }

    private static async Task<Found> AllAsync(NpgsqlConnection conn, NpgsqlTransaction tx)
    {
        var shelf = new LiveIndex.Shelf();
        (string Snapshot, ulong From, bool Copy) mark;
        await using (var batch = Batch(conn, tx, $"select {Columns} from live_lots l"))
        await using (var reader = await batch.ExecuteReaderAsync())
        {
            mark = await MarkAsync(reader);
            while (await reader.ReadAsync()) Read(reader, 0).Into(shelf);
        }
        return new Found(shelf, [], [], mark);
    }

    /// <summary>What's changed since it last looked; null when all of it has to be read again.</summary>
    private static async Task<Found?> ChangesAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string since, ulong from)
    {
        // each on its own, by its number (never the whole table, whatever the planner thinks of a record that's always moving);
        // a copy can't say which transactions were still open, so there it's everything since the oldest of them
        var seen = since.Length > 0;
        var sql = $"""
            select c.id, l.* from (select distinct id from live_changes where at >= $1{(seen ? " and not pg_visible_in_snapshot(at, $2::text::pg_snapshot)" : "")}) c
              left join lateral (select {Columns} from live_lots l where l.id = c.id offset 0) l on true
            """;
        var args = new List<NpgsqlParameter> { new() { Value = from, NpgsqlDbType = NpgsqlDbType.Xid8 } };
        if (seen) args.Add(new NpgsqlParameter { Value = since });
        var gone = new List<long>();
        var now = new List<LiveRow>();
        (string Snapshot, ulong From, bool Copy) mark;
        await using (var batch = Batch(conn, tx, sql, [.. args]))
        await using (var reader = await batch.ExecuteReaderAsync())
        {
            mark = await MarkAsync(reader);
            if (mark.From < from) return null;
            while (await reader.ReadAsync())
            {
                var id = reader.GetInt64(0);
                // 0: all of it's changed (the data was moved in: DataMove.cs)
                if (id == 0) return null;
                if (reader.IsDBNull(1)) gone.Add(id);
                else now.Add(Read(reader, 1));
            }
        }
        return new Found(null, gone, now, mark);
    }

    /// <summary>A listing as it was read: its numbers, and the words still to be given theirs.</summary>
    private readonly record struct LiveRow(LiveIndex.Row Row, string?[] Names, byte[] Words)
    {
        public void Into(LiveIndex.Shelf s)
        {
            var r = Row;
            var (make, model, state) = (Names[2], Names[3], Names[4]);
            r.Cat = s.Cats.Of(Names[0]);
            r.Kind = s.Kinds.Of(Names[1]);
            r.Make = s.Makes.Of(make);
            r.MakeKey = s.MakeKeys.Of(make?.ToLowerInvariant());
            r.Model = s.Models.Of(model?.ToLowerInvariant());
            r.MakeModel = make is null || model is null ? -1 : s.MakeModels.Of($"{make}|{model}");
            r.State = s.States.Of(state);
            r.StateKey = s.StateKeys.Of(state?.ToUpperInvariant());
            r.District = s.Districts.Of(Names[5]);
            r.Fuel = s.Fuels.Of(Names[6]);
            r.Trans = s.Trans.Of(Names[7]);
            r.Drive = s.Drives.Of(Names[8]);
            s.Put(r, Words);
        }
    }

    private static readonly string[] Licences = ["C", "LR", "MR", "HR", "HC", "MC"];

    /// <summary>The columns from <paramref name="k"/> on, in <see cref="Columns"/>' order.</summary>
    private static LiveRow Read(NpgsqlDataReader r, int k)
    {
        string? S(int i) => r.IsDBNull(k + i) ? null : r.GetString(k + i);
        int N(int i) => r.IsDBNull(k + i) ? LiveIndex.None : r.GetInt32(k + i);
        long L(int i) => r.IsDBNull(k + i) ? LiveIndex.Never : r.GetInt64(k + i);
        long At(int i) => r.IsDBNull(k + i) ? LiveIndex.Never : r.GetDateTime(k + i).Ticks;
        bool B(int i) => r.GetBoolean(k + i);
        var row = new LiveIndex.Row
        {
            Id = r.GetInt64(k),
            Seller = r.IsDBNull(k + 1) ? Guid.Empty : r.GetGuid(k + 1),
            Year = N(11), Km = N(12), Hours = N(13), Cc = N(14), Berths = N(15), Length = N(16), Lat = N(17), Lng = N(18),
            Licence = (sbyte)Array.IndexOf(Licences, S(19)),
            Lams = B(20),
            How = S(21) switch { "auction" => LiveIndex.Method.Auction, "tender" => LiveIndex.Method.Tender, "classified" => LiveIndex.Method.Classified, "buynow" => LiveIndex.Method.BuyNow, _ => LiveIndex.Method.Other },
            SellerType = S(22) switch { "private" => 1, "business" => 2, _ => 0 },
            // one that doesn't say counts as used
            Condition = S(23) switch { "new" => 1, "demo" => 2, null or "used" => 3, _ => 0 },
            Safety = r.IsDBNull(k + 24) ? (sbyte)0 : (sbyte)r.GetInt16(k + 24),
            Rego = S(25) switch { "registered" => 1, "unregistered" => 2, _ => 0 },
            Drives = S(26) == "drives",
            WriteOff = S(27) switch { "none" => 1, "repairable" or "inspected" or "statutory" => 2, _ => 0 },
            Grade = S(28) is { Length: > 0 } g ? g[0] : '\0',
            LiveState = B(29),
            Sale = L(30),
            NoPickup = S(31) == "none",
            Free = B(32), Inspected = B(33), HasReserve = B(34), ReserveMet = B(35),
            Bid = L(36), Start = L(37), BuyNow = L(38),
            Bids = r.GetInt32(k + 39),
            Boosted = B(40),
            Promo = r.IsDBNull(k + 41) ? short.MinValue : r.GetInt16(k + 41),
            Top = At(42), Home = B(43), Published = At(44), Ends = At(45),
            Direct = B(47),
        };
        return new LiveRow(row, [S(2), S(3), S(4), S(5), S(6), S(7), S(8), S(9), S(10)], r.IsDBNull(k + 46) ? [] : r.GetFieldValue<byte[]>(k + 46));
    }

    public override void Dispose()
    {
        one.Dispose();
        base.Dispose();
    }
}
