using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Live prices: whoever's looking at a listing asks what's newer than what they have (<c>GET /api/live</c>) and is kept waiting until
/// there's something, so a bid is on every screen as soon as it's made and nobody asks again and again for nothing. Every screen
/// showing the same thing asks for the same address, so the edge asks us once for all of them, however many there are.
/// <para>
/// What each listing is now is kept here while anybody's following it, and nowhere else: heard from the database as it changes
/// (<c>live_tell()</c>, migration 177: <see cref="LiveTeller"/>), and checked with it every few seconds whatever's been heard, so a
/// telling that never came is a moment late, never missed. This server says something to itself the same way with each check: when
/// it doesn't hear it, the line's dead, and it's opened again. And when it can't ask either, it says so: "nothing's changed" from
/// a server that can't know would leave everyone looking at an old price.
/// </para>
/// <para>
/// A listing's number (<c>rev</c>) goes up when something a screen shows of it as it changes does, and for nothing else, so everyone
/// with the same prices has the same number and asks the same thing.
/// </para>
/// </summary>
public sealed class LiveHub(DbPools pools, IOptions<PriceOptions> options, IHostApplicationLifetime life, ILogger<LiveHub> log, TimeProvider? time = null) : BackgroundService
{
    public const string Channel = "tyrebiter_live";

    /// <summary>How long a listing nobody's following is remembered: whoever's asking again is a moment away.</summary>
    private const int RememberMs = 60_000;

    /// <summary>The most asked of the database at a time (live_docs()).</summary>
    private const int Some = 500;

    /// <summary>How often Site health is told it's hearing of changes, and how long it goes without before it says that.</summary>
    private const int MarkMs = 60_000, DeafMs = 30_000;

    /// <summary>What's told of a listing: its prices, and those with its last ten bids, as the bytes they're sent as.</summary>
    private sealed record Told(long Rev, byte[] Prices, byte[] Whole);

    private sealed class Listing(long id)
    {
        public readonly long Id = id;
        public readonly List<Waiter> Waiting = [];

        /// <summary>What it is now: null until the database has been asked (<see cref="Known"/>), and while it isn't anybody's to see.</summary>
        public Told? Now;
        public bool Known;

        /// <summary>When the last one following it went.</summary>
        public long Left;

        public long Rev => Now?.Rev ?? -1;
    }

    /// <summary>Someone waiting for any of what they're following to change.</summary>
    private sealed class Waiter
    {
        private TaskCompletionSource changed = New();

        private static TaskCompletionSource New() => new(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>Goes off with the next change from now on.</summary>
        public Task Next()
        {
            if (changed.Task.IsCompleted) Interlocked.Exchange(ref changed, New());
            return changed.Task;
        }

        public void Changed() => Volatile.Read(ref changed).TrySetResult();
    }

    private readonly Lock gate = new();
    private readonly Dictionary<long, Listing> listings = [];
    private readonly TimeProvider clock = time ?? TimeProvider.System;
    private readonly TaskCompletionSource wanted = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly string name = $"\"{Guid.NewGuid():N}\"";
    private int people;
    private readonly Dictionary<string, int> networks = new(StringComparer.Ordinal);
    private long said, heard, spokeMs, marked = -MarkMs, deafFrom = Environment.TickCount64;
    private long sure = Environment.TickCount64;
    private volatile bool hearing, dead, going, copy;
    private SomeToAsk? next;

    /// <summary>How many are waiting here, how many listings are being followed, whether changes are being heard, and how long one takes to get round.</summary>
    public (int People, int Listings, bool Hearing, long SpokeMs) Now
    {
        get
        {
            lock (gate) return (people, listings.Count, hearing, Interlocked.Read(ref spokeMs));
        }
    }

    /// <summary>Whether it's been too long since the database last answered here to say that nothing's changed.</summary>
    private bool Lost => going && Environment.TickCount64 - Interlocked.Read(ref sure) > options.Value.LostMs;

    // ---- whoever's asking

    /// <summary>
    /// What's newer than what they have, as soon as there's any of it: <c>{"now": …, "lots": […]}</c>, each listing as it is now, with
    /// its last ten bids when <paramref name="bids"/>. None after <see cref="PriceOptions.HoldMs"/> means nothing's changed; null, that this
    /// server can't say: as many as it takes are waiting already (or nearly, for an <paramref name="extra"/>; or a fifth of them from
    /// the <paramref name="network"/> whoever it is is on), or the database isn't answering it.
    /// </summary>
    public async Task<(byte[] Json, bool Any)?> FollowAsync(IReadOnlyList<(long Id, long Rev)> asked, bool bids, bool extra, string network, CancellationToken ct)
    {
        var o = options.Value;
        wanted.TrySetResult();
        if (Lost) return null;
        var me = new Waiter();
        var mine = new Listing[asked.Count];
        List<long>? unknown = null;
        lock (gate)
        {
            if (people >= (extra ? o.Most * 7 / 10 : o.Most) || networks.GetValueOrDefault(network) >= o.MostEach) return null;
            people++;
            networks[network] = networks.GetValueOrDefault(network) + 1;
            for (var i = 0; i < mine.Length; i++)
            {
                if (!listings.TryGetValue(asked[i].Id, out var l)) listings[asked[i].Id] = l = new Listing(asked[i].Id);
                l.Waiting.Add(me);
                mine[i] = l;
                if (!l.Known) (unknown ??= []).Add(l.Id);
            }
        }
        try
        {
            if (unknown is not null) await AskAsync(unknown).WaitAsync(ct);
            var until = Environment.TickCount64 + o.HoldMs;
            while (true)
            {
                var change = me.Next();
                var newer = new List<byte[]>();
                lock (gate)
                    for (var i = 0; i < mine.Length; i++)
                        if (mine[i].Now is { } now && now.Rev > asked[i].Rev) newer.Add(bids ? now.Whole : now.Prices);
                var left = until - Environment.TickCount64;
                if (newer.Count == 0 && Lost) return null;
                if (newer.Count > 0 || left <= 0 || life.ApplicationStopping.IsCancellationRequested) return (Answer(newer), newer.Count > 0);
                try
                {
                    await change.WaitAsync(TimeSpan.FromMilliseconds(left), ct);
                }
                catch (TimeoutException)
                {
                    // nothing's changed: they're told so, and ask again
                }
            }
        }
        finally
        {
            lock (gate)
            {
                people--;
                if (networks[network] == 1) networks.Remove(network);
                else networks[network]--;
                foreach (var l in mine)
                {
                    l.Waiting.Remove(me);
                    if (l.Waiting.Count == 0) l.Left = Environment.TickCount64;
                }
            }
        }
    }

    private byte[] Answer(List<byte[]> lots)
    {
        var head = Encoding.UTF8.GetBytes($"{{\"now\":{clock.GetUtcNow().ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture)},\"lots\":[");
        var all = new byte[head.Length + lots.Sum((x) => x.Length) + Math.Max(0, lots.Count - 1) + 2];
        head.CopyTo(all, 0);
        var at = head.Length;
        for (var i = 0; i < lots.Count; i++)
        {
            if (i > 0) all[at++] = (byte)',';
            lots[i].CopyTo(all, at);
            at += lots[i].Length;
        }
        all[at++] = (byte)']';
        all[at] = (byte)'}';
        return all;
    }

    // ---- what's known of each

    /// <summary>
    /// Something the database said of a listing (<c>lot_live_doc()</c>: <c>{"id":10599,"rev":57,"status":…,"bids":[…]}</c>). One nobody's
    /// following is nothing to us, and one that's no newer than what's here changes nothing.
    /// </summary>
    private void Hear(string doc)
    {
        if (!Read(doc, out var id, out var rev)) return;
        Waiter[] waiting;
        lock (gate)
        {
            if (!listings.TryGetValue(id, out var l) || rev <= l.Rev) return;
            l.Known = true;
            l.Now = new Told(rev, Encoding.UTF8.GetBytes(JustPrices(doc)), Encoding.UTF8.GetBytes(doc));
            waiting = [.. l.Waiting];
        }
        foreach (var w in waiting) w.Changed();
    }

    /// <summary>Without its last ten bids, which are always the last thing in it.</summary>
    internal static string JustPrices(string doc)
    {
        var bids = doc.LastIndexOf(",\"bids\":[", StringComparison.Ordinal);
        return bids < 0 ? doc : string.Concat(doc.AsSpan(0, bids), "}");
    }

    /// <summary>Its number, and how many times it's changed.</summary>
    private static bool Read(string doc, out long id, out long rev)
    {
        const string One = "{\"id\":", Two = ",\"rev\":";
        id = rev = 0;
        if (!doc.StartsWith(One, StringComparison.Ordinal)) return false;
        var two = doc.IndexOf(Two, One.Length, StringComparison.Ordinal);
        var end = two < 0 ? -1 : doc.IndexOf(',', two + Two.Length);
        return end > 0 && long.TryParse(doc.AsSpan(One.Length, two - One.Length), NumberStyles.None, CultureInfo.InvariantCulture, out id)
            && long.TryParse(doc.AsSpan(two + Two.Length, end - two - Two.Length), NumberStyles.None, CultureInfo.InvariantCulture, out rev);
    }

    /// <summary>What was told on the line: listings, a few at a time, or what a live server said to itself.</summary>
    private void Heard(string payload)
    {
        if (payload.StartsWith('"'))
        {
            if (payload != name) return;
            var now = Environment.TickCount64;
            Interlocked.Exchange(ref heard, now);
            Interlocked.Exchange(ref spokeMs, now - Interlocked.Read(ref said));
            hearing = true;
            return;
        }
        using var some = JsonDocument.Parse(payload);
        foreach (var x in some.RootElement.EnumerateArray())
        {
            var id = x.GetProperty("id").GetInt64();
            bool ours;
            lock (gate) ours = listings.ContainsKey(id);
            if (ours) Hear(x.GetRawText());
        }
    }

    // ---- asking the database

    /// <summary>Listings asked for within a few thousandths of a second of each other, asked about together.</summary>
    private sealed class SomeToAsk
    {
        public readonly HashSet<long> Ids = [];
        public readonly TaskCompletionSource Done = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    private Task AskAsync(List<long> ids)
    {
        SomeToAsk some;
        var first = false;
        lock (gate)
        {
            if (next is null || next.Ids.Count + ids.Count > Some)
            {
                next = new SomeToAsk();
                first = true;
            }
            some = next;
            some.Ids.UnionWith(ids);
        }
        if (first)
            using (ExecutionContext.SuppressFlow()) _ = Task.Run(() => FindAsync(some));
        return some.Done.Task;
    }

    private async Task FindAsync(SomeToAsk some)
    {
        await Task.Delay(3);
        long[] ids;
        lock (gate)
        {
            if (next == some) next = null;
            ids = [.. some.Ids];
        }
        try
        {
            var docs = await ReadAsync(ids, null);
            foreach (var doc in docs) Hear(doc);
            // (one there isn't, or that isn't anybody's to see, is known about too: it's looked at again with every check)
            lock (gate)
                foreach (var id in ids)
                    if (listings.TryGetValue(id, out var l)) l.Known = true;
            some.Done.TrySetResult();
        }
        catch (Exception e)
        {
            some.Done.TrySetException(e is DbBusyException ? e : new DbBusyException(Trouble.Lost, e));
            // (whoever asked may have gone)
            _ = some.Done.Task.Exception;
        }
    }

    /// <summary>
    /// What Site health is told, once a minute: that this server's hearing of changes, how long one takes to get round and how many
    /// are following (<c>live</c>), or that it hasn't been for a while (<c>live_deaf</c>). Only from the live service itself.
    /// </summary>
    private (string Key, string Value)? Mark(long now)
    {
        if (hearing) deafFrom = now;
        if (!options.Value.Always || now - marked < MarkMs || (!hearing && now - deafFrom < DeafMs)) return null;
        marked = now;
        var (people, count, _, ms) = Now;
        return hearing ? ("live", $"{{\"ms\": {ms}, \"people\": {people}, \"listings\": {count}}}") : ("live_deaf", $"{{\"seconds\": {(now - deafFrom) / 1000}}}");
    }

    /// <summary>
    /// What these are now (<paramref name="revs"/>: only the ones that have changed since). With <paramref name="speak"/>, something
    /// said to ourselves too, and what Site health is told when it's time to.
    /// </summary>
    private Task<List<string>> ReadAsync(long[] ids, long[]? revs, bool speak = false, (string Key, string Value)? mark = null) => pools.Live.AskAsync(async (source) =>
    {
        await using var conn = await source.OpenConnectionAsync();
        await using var batch = new NpgsqlBatch(conn);
        batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
        if (speak)
        {
            var say = new NpgsqlBatchCommand("select pg_notify($1, $2)");
            say.Parameters.Add(new NpgsqlParameter { Value = Channel });
            say.Parameters.Add(new NpgsqlParameter { Value = name });
            batch.BatchCommands.Add(say);
        }
        if (mark is { } m)
        {
            var note = new NpgsqlBatchCommand("insert into health_marks (key, at, value) values ($1, now(), $2::jsonb) on conflict (key) do update set at = excluded.at, value = excluded.value");
            note.Parameters.Add(new NpgsqlParameter { Value = m.Key });
            note.Parameters.Add(new NpgsqlParameter { Value = m.Value });
            batch.BatchCommands.Add(note);
        }
        var ask = new NpgsqlBatchCommand("select d from live_docs($1, $2) d");
        ask.Parameters.Add(new NpgsqlParameter { Value = ids, NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Bigint });
        ask.Parameters.Add(new NpgsqlParameter { Value = (object?)revs ?? DBNull.Value, NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Bigint });
        batch.BatchCommands.Add(ask);
        var docs = new List<string>();
        await using var reader = await batch.ExecuteReaderAsync();
        await reader.NextResultAsync();
        if (speak) await reader.NextResultAsync();
        while (await reader.ReadAsync()) docs.Add(reader.GetString(0));
        return docs;
    });

    // ---- as long as anybody's following anything

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // whoever's waiting is told there's nothing new as this server stops, and asks another
        await using var stopping = life.ApplicationStopping.Register(Wake);
        try
        {
            // (an API server only listens once somebody's following something, which in production nobody does there)
            if (!options.Value.Always) await wanted.Task.WaitAsync(stoppingToken);
            Interlocked.Exchange(ref sure, Environment.TickCount64);
            going = true;
            await Task.WhenAll(ListenAsync(stoppingToken), CheckAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
            // the server's stopping
        }
    }

    /// <summary>Everyone who's waiting looks again at whether there's anything to tell them.</summary>
    private void Wake()
    {
        Waiter[] all;
        lock (gate) all = [.. listings.Values.SelectMany((l) => l.Waiting).Distinct()];
        foreach (var w in all) w.Changed();
    }

    private async Task ListenAsync(CancellationToken stop)
    {
        for (var failures = 0; !stop.IsCancellationRequested;)
        {
            try
            {
                await using var conn = new NpgsqlConnection(pools.ListenAddress);
                conn.Notification += (_, e) => Heard(e.Payload);
                await conn.OpenAsync(CancellationToken.None);
                await using (var listen = new NpgsqlCommand($"listen {Channel}", conn)) await listen.ExecuteNonQueryAsync(CancellationToken.None);
                Interlocked.Exchange(ref heard, Environment.TickCount64);
                dead = copy = false;
                failures = 0;
                // (a second at a time, so it's seen that we're to stop, or that nothing's getting through)
                while (!stop.IsCancellationRequested && !dead) await conn.WaitAsync(TimeSpan.FromSeconds(1), CancellationToken.None);
            }
            catch (Exception e) when (e is NpgsqlException or IOException or System.Net.Sockets.SocketException or InvalidOperationException or TimeoutException)
            {
                // (the other city's copy, which can be asked but never listened to: Cities/InCharge.cs)
                copy = e is PostgresException { SqlState: "25006" };
                if (failures++ is 0 or 20)
                {
                    if (copy) log.LogInformation("The live service is standing by: a copy can't be listened to, so it's asked instead");
                    else log.LogWarning(e, "The live service isn't hearing of changes: it's asking for them until it is");
                }
            }
            hearing = false;
            if (!stop.IsCancellationRequested) await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(5_000, 250 * Math.Max(1, failures))), stop).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }

    private async Task CheckAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            var began = Environment.TickCount64;
            var every = hearing ? options.Value.CheckMs : Math.Min(1_000, options.Value.CheckMs);
            // said to ourselves with the last check, and never heard: the line's dead, whatever it says
            if (Interlocked.Read(ref said) - Interlocked.Read(ref heard) > 2 * every + 1_000)
            {
                hearing = false;
                dead = true;
            }
            try
            {
                List<(long Id, long Rev)> all = [];
                lock (gate)
                {
                    foreach (var l in listings.Values.Where((l) => l.Waiting.Count == 0 && began - l.Left > RememberMs).ToArray()) listings.Remove(l.Id);
                    all.AddRange(listings.Values.Where((l) => l.Known).Select((l) => (l.Id, l.Rev)));
                }
                var first = true;
                foreach (var some in all.Count == 0 ? [[]] : all.Chunk(Some))
                {
                    if (first) Interlocked.Exchange(ref said, Environment.TickCount64);
                    foreach (var doc in await ReadAsync([.. some.Select((x) => x.Id)], [.. some.Select((x) => x.Rev)], first && !copy, first && !copy ? Mark(began) : null)) Hear(doc);
                    first = false;
                }
                Interlocked.Exchange(ref sure, Environment.TickCount64);
            }
            catch (Exception e) when (e is NpgsqlException or IOException or System.Net.Sockets.SocketException or TimeoutException or InvalidOperationException)
            {
                if (e is not DbBusyException) log.LogInformation(e, "What's being followed couldn't be checked just now");
                if (Lost) Wake();
            }
            var left = every - (Environment.TickCount64 - began);
            if (left > 0) await Task.Delay(TimeSpan.FromMilliseconds(left), stop).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }
}
