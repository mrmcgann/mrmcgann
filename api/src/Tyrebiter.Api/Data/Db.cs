using System.Collections.Concurrent;
using System.Security.Cryptography;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Data;

/// <summary>
/// The one way the API reaches the database. Each call is a transaction run as the caller (role and claims set first),
/// so the database decides what that caller may see and do. Statements return JSON built by Postgres, which goes
/// straight to the client: no object mapping in between, and the JSON is the same shape the first website served.
/// <para>
/// Each call is one trip: the caller, the statement and the commit go together, so a row a bid has locked is let go as
/// soon as the bid's done, never after another answer has crossed the network. Which connections it uses is
/// <see cref="DbPools"/>' business: public reads, everyone else and the clock each have their own few, so a rush of one
/// never takes them all. When the database can't be reached, or is too busy to answer in time, the call fails with
/// <see cref="DbBusyException"/>, which is answered "busy, try again" (503) rather than as a fault; a call that never
/// got as far as doing anything is tried again first.
/// </para>
/// <para>
/// A listing that changed says so in the change's own transaction (<c>lot_rev()</c>, migration 177), and every call reads that back
/// with its answer: once it's committed, <paramref name="teller"/> tells every screen that's looking at it, whatever it was that
/// changed it.
/// </para>
/// <para>
/// With a second city (<paramref name="city"/>), only the one in charge changes anything: in the other every call's for reading only,
/// whoever it's for, and one that tries to change something is refused as nobody's fault (<see cref="Trouble.Moving"/>).
/// </para>
/// <para>
/// The codes that say two accounts share a mobile or an address, and that somebody's been closed before, are made with a key the database
/// is told for as long as each call takes and never keeps (<paramref name="vault"/>; migration 183). Nobody who isn't logged in makes any.
/// </para>
/// </summary>
public sealed class Db(DbPools pools, LiveTeller? teller = null, Cities.InCharge? city = null, Security.Vault? vault = null)
{
    private const string Asking = "select set_config('role', $1, true), set_config('request.jwt.claims', $2, true), set_config('tyrebiter.staff', $3, true), set_config('tyrebiter.once', $4, true), set_config('tyrebiter.at', $5, true), set_config('tyrebiter.marks', $6, true) is null";

    /// <summary>The same in a city that isn't in charge: Postgres itself refuses anything that would change something.</summary>
    private const string Reading = Asking + ", set_config('transaction_read_only', 'on', true)";

    /// <summary>A JSON parameter (jsonb).</summary>
    public static NpgsqlParameter Json(string json) => new() { Value = json, NpgsqlDbType = NpgsqlDbType.Jsonb };

    /// <summary>Runs one statement as the caller and returns its single value as text (usually JSON), or null.</summary>
    public Task<string?> ScalarAsync(Caller who, string sql, IEnumerable<object?>? args = null, CancellationToken ct = default) =>
        // (a function that gives nothing back, void, isn't null to Postgres, but there's no value in it)
        ReadAsync(who, sql, args, static async (reader) => await reader.ReadAsync() && !reader.IsDBNull(0) ? reader.GetValue(0)?.ToString() : null, ct);

    /// <summary>The same as the bytes Postgres sent (UTF-8), for an answer that's kept or passed straight on.</summary>
    public Task<byte[]?> BytesAsync(Caller who, string sql, IEnumerable<object?>? args = null, CancellationToken ct = default) =>
        ReadAsync(who, sql, args, static async (reader) => await reader.ReadAsync() && !reader.IsDBNull(0) ? reader.GetFieldValue<byte[]>(0) : null, ct);

    /// <summary>
    /// Runs one statement as the caller and reads its rows. <paramref name="read"/> may be called again from the start when
    /// the first try never reached the database, so it starts afresh each time.
    /// </summary>
    public async Task<T> ReadAsync<T>(Caller who, string sql, IEnumerable<object?>? args, Func<NpgsqlDataReader, Task<T>> read, CancellationToken ct = default)
    {
        var given = args as IReadOnlyList<object?> ?? args?.ToArray() ?? [];
        // what anyone can see changes nothing, so it can be asked again whatever went wrong, and of a copy when there is one
        var changesNothing = who.Kind == CallerKind.Anon;
        var pool = pools.For(who);
        for (var tries = 1; ; tries++)
        {
            var again = tries > 1;
            try
            {
                return await pool.AskAsync((source) => OnceAsync(source, who, sql, given, again, read, ct));
            }
            catch (DbBusyException) when (changesNothing && pool.Fallback is not null)
            {
                // the read copy's stopped answering, or is being left alone a moment (the breaker)
                pool = pool.Fallback;
            }
            // (one the breaker turned away never tried, so it's no sign the database's still gone: counted as one, a busy server's own visitors would
            // keep it shut for good)
            catch (Exception e) when (e is not DbBusyException && e is NpgsqlException or TimeoutException or System.IO.IOException or System.Net.Sockets.SocketException)
            {
                var trouble = DbTrouble.Of(e);
                if (trouble == Trouble.Moving) throw new DbBusyException(trouble, e);
                if (trouble == Trouble.Lost) pool.Breaker.Failed();
                if (trouble == Trouble.None)
                {
                    // it said no, which is an answer; and when it wasn't a rule of ours that said so, something of ours is broken
                    pool.Breaker.Fine();
                    if (e is PostgresException no) ErrorReports.Notice(no);
                    throw;
                }
                // the read copy is away: the database itself answers instead
                if (changesNothing && pool.Fallback is { } main && trouble != Trouble.Slow) pool = main;
                else if (tries >= 3 || !(DbTrouble.NothingDone(e) || (changesNothing && trouble == Trouble.Lost)))
                    throw new DbBusyException(trouble, e) { MayBeDone = !changesNothing && DbTrouble.MayBeDone(e, trouble) };
                else await Task.Delay(RandomNumberGenerator.GetInt32(15, 60) * tries, ct);
            }
        }
    }

    private async Task<T> OnceAsync<T>(NpgsqlDataSource source, Caller who, string sql, IReadOnlyList<object?> args, bool again, Func<NpgsqlDataReader, Task<T>> read, CancellationToken ct)
    {
        var (value, changed) = await AskAsync(source, who, sql, args, again, read, ct);
        // (only now that it's committed)
        if (changed is { Length: > 0 }) teller?.Changed(changed);
        return value;
    }

    private async Task<(T Value, string? Changed)> AskAsync<T>(NpgsqlDataSource source, Caller who, string sql, IReadOnlyList<object?> args, bool again, Func<NpgsqlDataReader, Task<T>> read, CancellationToken ct)
    {
        await using var conn = await source.OpenConnectionAsync(ct);
        conn.Notice += ErrorReports.Warned;
        // two statements in one message are one transaction to Postgres, committed when it's read to its end
        await using var batch = new NpgsqlBatch(conn);
        // tyrebiter.staff: a staff request the API has checked against the caller's roles (migration 128's is_admin()),
        // for this transaction only; empty for everyone and everything else. tyrebiter.once: which press this is (Endpoints/Once.cs),
        // so what it makes is never made twice (migration 176). tyrebiter.at: when it reached us, so a bid that was here before an
        // auction closed counts (received_at(), migration 177)
        var set = new NpgsqlBatchCommand(city is { MayChange: false } ? Reading : Asking);
        set.Parameters.Add(new NpgsqlParameter { Value = who.DbRole });
        set.Parameters.Add(new NpgsqlParameter { Value = who.Claims });
        set.Parameters.Add(new NpgsqlParameter { Value = who.Staff && who.UserId is { } staff ? staff.ToString() : "" });
        set.Parameters.Add(new NpgsqlParameter { Value = Press.Now ?? "" });
        set.Parameters.Add(new NpgsqlParameter { Value = Press.At > 0 ? Press.At.ToString(System.Globalization.CultureInfo.InvariantCulture) : "" });
        set.Parameters.Add(new NpgsqlParameter { Value = who.Kind == CallerKind.Anon ? "" : vault?.ForTheDatabase ?? "" });
        batch.BatchCommands.Add(set);
        var cmd = new NpgsqlBatchCommand(sql);
        foreach (var given in args)
        {
            var a = Letters.Clean(given, sql, cmd.Parameters.Count + 1);
            cmd.Parameters.Add(a is NpgsqlParameter p ? (again ? p.Clone() : p) : new NpgsqlParameter { Value = a ?? DBNull.Value });
        }
        batch.BatchCommands.Add(cmd);
        // the listings it changed, in the same trip (what anyone can see changes nothing)
        if (who.Kind != CallerKind.Anon) batch.BatchCommands.Add(new NpgsqlBatchCommand("select current_setting('tyrebiter.lots', true)"));
        // (nothing's sent for one this connection has prepared already)
        if (AskedOften.Is(sql))
        {
            try
            {
                await batch.PrepareAsync(CancellationToken.None);
            }
            catch (PostgresException)
            {
                // it's prepared as our own login, before it's the caller, which can only find our functions once the migrate job
                // has let it (Migrator.EnsureAsync): asked as it is until then
                AskedOften.Never();
            }
        }
        // once it's been sent it's left to finish (the server's own time limit ends it): stopping one takes another connection.
        // (One that gets no answer at all is given up on by DbPool, and left here.)
        await using var reader = await batch.ExecuteReaderAsync(CancellationToken.None);
        T value;
        if (await reader.NextResultAsync(CancellationToken.None)) value = await read(reader);
        else value = default!;
        string? changed = null;
        // to the end: what's checked only as it's committed (a journal that must balance) says so here
        while (await reader.NextResultAsync(CancellationToken.None))
            if (await reader.ReadAsync(CancellationToken.None) && !await reader.IsDBNullAsync(0, CancellationToken.None)) changed = reader.GetString(0);
        return (value, changed);
    }
}

/// <summary>
/// The statements this server asks most (a listing, a bid, who I am), each prepared once on every connection that asks it, so
/// the database reads and plans it once rather than every time. Only so many: each one takes memory on every connection.
/// </summary>
internal static class AskedOften
{
    private const int After = 40;
    private const int Most = 60;
    private static readonly ConcurrentDictionary<string, bool> Often = new(StringComparer.Ordinal);
    private static readonly ConcurrentDictionary<string, int> Times = new(StringComparer.Ordinal);
    private static volatile bool never;

    public static void Never() => never = true;

    public static bool Is(string sql)
    {
        if (never) return false;
        if (Often.ContainsKey(sql)) return true;
        if (Often.Count >= Most) return false;
        // ones with something of their own written into them would add up
        if (Times.Count > 5_000) Times.Clear();
        if (Times.AddOrUpdate(sql, 1, static (_, n) => n + 1) < After) return false;
        Times.TryRemove(sql, out _);
        return Often.TryAdd(sql, true);
    }
}

/// <summary>What went wrong reaching the database, when it isn't something the statement itself was refused for.</summary>
/// <remarks>Moving: this isn't the city that's in charge just now, so nothing can be changed here (Cities/InCharge.cs).</remarks>
public enum Trouble { None, Lost, Full, Slow, Line, Moving }

/// <summary>The database couldn't be reached, had no connection free, or didn't answer in time: "busy, try again", not a fault.</summary>
public sealed class DbBusyException(Trouble trouble, Exception? inner = null) : NpgsqlException(trouble switch
{
    Trouble.Full => "The database has no connection free",
    Trouble.Slow => "The database didn't answer in time",
    Trouble.Line => "Too many people are waiting their turn",
    Trouble.Moving => "Nothing can be changed in this city just now",
    _ => "The database can't be reached",
} + (inner is null ? "" : $": {inner.Message}"), inner)
{
    public Trouble Trouble { get; } = trouble;

    /// <summary>It was sent, and we never heard: it may have been done.</summary>
    public bool MayBeDone { get; init; }
}

internal static class DbTrouble
{
    public static Trouble Of(Exception e) => e switch
    {
        // cancelled for taking too long; a lock not given in time
        PostgresException { SqlState: "57014" or "55P03" } => Trouble.Slow,
        PostgresException { SqlState: "53300" or "53400" or "57P05" } => Trouble.Full,
        // a copy, or a city that isn't in charge
        PostgresException { SqlState: "25006" } => Trouble.Moving,
        // shutting down, restarting or failing over; two transactions that would have waited on each other
        PostgresException { SqlState: "57P01" or "57P02" or "57P03" } => Trouble.Lost,
        PostgresException { SqlState: "40001" or "40P01" } => Trouble.Slow,
        PostgresException => Trouble.None,
        NpgsqlException n when n.InnerException is TimeoutException && n.Message.Contains("pool", StringComparison.OrdinalIgnoreCase) => Trouble.Full,
        NpgsqlException n when n.InnerException is TimeoutException => Trouble.Slow,
        NpgsqlException or System.IO.IOException or System.Net.Sockets.SocketException => Trouble.Lost,
        TimeoutException => Trouble.Slow,
        _ => Trouble.None,
    };

    /// <summary>
    /// Whether the statement certainly did nothing: Postgres said it was going away, wasn't ready or undid it (two transactions
    /// in each other's way), or there was no connection to send it on. A connection lost part-way might have done it, so that's
    /// never tried again by itself unless it changes nothing.
    /// </summary>
    public static bool NothingDone(Exception e) => e switch
    {
        PostgresException { SqlState: "57P01" or "57P02" or "57P03" or "53300" or "53400" or "40001" or "40P01" or "25006" } => true,
        PostgresException => false,
        NpgsqlException n => n.InnerException is System.Net.Sockets.SocketException { SocketErrorCode: System.Net.Sockets.SocketError.ConnectionRefused or System.Net.Sockets.SocketError.HostUnreachable or System.Net.Sockets.SocketError.HostNotFound or System.Net.Sockets.SocketError.NetworkUnreachable },
        _ => false,
    };

    /// <summary>
    /// How loudly something says it couldn't be done. That the database is away is said once as it goes and once as it's back
    /// (<see cref="DbPulse"/>), never by everything that needed it: hundreds a second would hide the one line that matters.
    /// </summary>
    public static LogLevel Level(Exception e) => e is DbBusyException ? LogLevel.Debug : LogLevel.Warning;

    /// <summary>Whether it was sent and we don't know how it went. (Anything Postgres itself says is a no: it's all undone; and with no connection free, nothing was sent.)</summary>
    public static bool MayBeDone(Exception e, Trouble trouble) => trouble != Trouble.Full && e is not PostgresException && !NothingDone(e);
}

/// <summary>
/// Which press this is (the name its page or app gave it: Endpoints/Once.cs) and when it reached us (<see cref="EdgeGuard"/>), for
/// everything done while it's being answered.
/// </summary>
public static class Press
{
    private static readonly AsyncLocal<string?> Current = new();
    private static readonly AsyncLocal<long> Reached = new();

    /// <summary>In thousandths of a second since 1970; 0 when it isn't anybody's press (the clock).</summary>
    public static long At
    {
        get => Reached.Value;
        set => Reached.Value = value;
    }

    public static string? Now
    {
        get => Current.Value;
        set => Current.Value = value;
    }
}

/// <summary>
/// After five calls in a row that couldn't reach the database, a second of answering "busy" straight away instead of
/// leaving everyone waiting on it, then one call at a time to see if it's back. And while the pulse says it isn't answering
/// (<see cref="DbPulse"/>), nobody asks it at all.
/// </summary>
public sealed class Breaker : IDisposable
{
    private const int Most = 5;
    private const int PauseMs = 1000;
    private int failures;
    private long until;
    private long answered;
    private volatile bool held;
    private CancellationTokenSource lost = new();

    public void Dispose() => lost.Dispose();

    /// <summary>The pulse has had no answer: it isn't being asked.</summary>
    public bool Held => held;

    /// <summary>When a call last had an answer (Environment.TickCount64).</summary>
    public long Answered => Volatile.Read(ref answered);

    /// <summary>Goes off as the database is found to have stopped answering, for whoever's waiting on it.</summary>
    public CancellationToken Lost => Volatile.Read(ref lost).Token;

    /// <summary>Leaves it alone, and tells whoever's waiting: true when it wasn't already.</summary>
    public bool Hold()
    {
        if (held) return false;
        held = true;
        _ = Interlocked.Exchange(ref lost, new CancellationTokenSource()).CancelAsync();
        return true;
    }

    /// <summary>It's answering again: true when it had been left alone.</summary>
    public bool Release()
    {
        if (!held) return false;
        Volatile.Write(ref failures, 0);
        Volatile.Write(ref until, 0);
        held = false;
        return true;
    }

    public void Check()
    {
        if (held) throw new DbBusyException(Trouble.Lost);
        var u = Volatile.Read(ref until);
        if (u == 0) return;
        var now = Environment.TickCount64;
        // the pause is over: this call goes to see, and everyone else waits for another
        if (now >= u && Interlocked.CompareExchange(ref until, now + PauseMs, u) == u) return;
        throw new DbBusyException(Trouble.Lost);
    }

    public void Failed()
    {
        if (Interlocked.Increment(ref failures) >= Most) Volatile.Write(ref until, Environment.TickCount64 + PauseMs);
    }

    public void Fine()
    {
        Volatile.Write(ref answered, Environment.TickCount64);
        if (Volatile.Read(ref failures) == 0) return;
        Volatile.Write(ref failures, 0);
        Volatile.Write(ref until, 0);
    }
}
