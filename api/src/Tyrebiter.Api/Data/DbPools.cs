using Microsoft.Extensions.Options;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>
/// How many connections each API server keeps, and how long the database gives each kind of work ("Db" in the settings).
/// Terraform holds the sum over every server that could be running to what the database takes (infra/run.tf's
/// precondition): change one with the other.
/// </summary>
public sealed class DbOptions
{
    /// <summary>What anyone can read: pages, listings, prices.</summary>
    public int ReadPool { get; set; } = 6;
    public int ReadMs { get; set; } = 6_000;

    /// <summary>Members, businesses, our team, and the server's own work for them.</summary>
    public int Pool { get; set; } = 8;
    public int Ms { get; set; } = 25_000;

    /// <summary>The clock: few at once, and as long as it needs.</summary>
    public int ClockPool { get; set; } = 4;
    public int ClockMs { get; set; } = 600_000;

    /// <summary>What everyone looking at a listing is told as it changes: reading them, and one more that listens (LiveHub).</summary>
    public int LivePool { get; set; } = 2;
    public int LiveMs { get; set; } = 5_000;

    /// <summary>How many of the first two lanes' stay open when it's quiet: what one's worked out is most of what a short call costs.</summary>
    public int Warm { get; set; } = 2;

    /// <summary>How long anything but the clock waits for a row someone else has.</summary>
    public int LockMs { get; set; } = 5_000;

    /// <summary>How long a call waits for a connection to be free before it's told we're busy.</summary>
    public int WaitSeconds { get; set; } = 4;
}

/// <summary>
/// One of the API's sets of connections, given <paramref name="limitMs"/> at most for anything asked on them.
/// <paramref name="fallback"/> is who answers when this one's database is away (a read copy's).
/// </summary>
public sealed class DbPool(Func<NpgsqlDataSource> open, int limitMs, DbPool? fallback = null) : IAsyncDisposable
{
    private NpgsqlDataSource source = open();

    public NpgsqlDataSource Source => Volatile.Read(ref source);

    public Breaker Breaker { get; } = new();

    public DbPool? Fallback { get; } = fallback;

    /// <summary>
    /// One go at something on these connections. It's given up on when the database has stopped answering (<see cref="DbPulse"/>
    /// says so), or when it's taken longer than the database itself lets anything take, so its connection leads nowhere; whoever
    /// asked is told at once. What's given up on is left to end by itself, on connections nobody else is waiting for: stopping
    /// one asks the database to, on another connection, and with a database that's stuck that holds a thread for seconds, one
    /// after another.
    /// </summary>
    public async Task<T> AskAsync<T>(Func<NpgsqlDataSource, Task<T>> ask)
    {
        var lost = Breaker.Lost;
        var from = Source;
        Breaker.Check();
        var work = ask(from);
        try
        {
            var value = await work.WaitAsync(TimeSpan.FromMilliseconds(limitMs), lost);
            Breaker.Fine();
            return value;
        }
        catch (OperationCanceledException e) when (e.CancellationToken == lost)
        {
            GivenUp(work);
            throw new DbBusyException(Trouble.Lost) { MayBeDone = true };
        }
        catch (TimeoutException) when (!work.IsCompleted)
        {
            GivenUp(work);
            Renew(from);
            throw new DbBusyException(Trouble.Slow) { MayBeDone = true };
        }
    }

    /// <summary>(However it ends, somebody's seen that it did.)</summary>
    private static void GivenUp(Task work) =>
        _ = work.ContinueWith(static (t) => t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);

    /// <summary>
    /// Starts again with new connections (once, when it's one of <paramref name="from"/>'s that led nowhere). The old ones are
    /// closed: those in use as what's on them ends.
    /// </summary>
    public void Renew(NpgsqlDataSource? from = null)
    {
        var old = from ?? Source;
        var next = open();
        if (Interlocked.CompareExchange(ref source, next, old) != old) old = next;
        _ = old.DisposeAsync().AsTask();
    }

    public async ValueTask DisposeAsync()
    {
        await Source.DisposeAsync();
        Breaker.Dispose();
    }
}

/// <summary>
/// The API's connections, in lanes: public reads (from the read copies when there are some: ConnectionStrings:Reads), everyone
/// else, and the clock. Connections are kept as they are between uses (<c>No Reset On Close</c>): every call sets its own role
/// and claims for its transaction only, nothing is ever left behind on one, and what Postgres has worked out about our
/// functions stays, which is most of what a short call costs.
/// </summary>
public sealed class DbPools : IAsyncDisposable
{
    private static readonly AsyncLocal<bool> Clock = new();
    private static readonly AsyncLocal<bool> Fresh = new();

    private readonly DbPool main;
    private readonly DbPool reads;
    private readonly DbPool clock;
    private readonly DbPool feed;
    private readonly DbPool? feedDirect;
    private readonly DbPool tell;
    private readonly DbPool live;

    public DbPools(IConfiguration config, IOptions<DbOptions> options)
    {
        var o = options.Value;
        var cs = config.GetConnectionString("Database") ?? throw new InvalidOperationException("ConnectionStrings:Database isn't set.");
        main = Lane(cs, "tyrebiter", o.Pool, o.Ms, o.LockMs, o.WaitSeconds, o.Warm);
        clock = Lane(cs, "tyrebiter-clock", o.ClockPool, o.ClockMs, 60_000, 60);
        // the read copies' own address; without one (or while they're away) the database itself, on connections of their own
        var copy = config.GetConnectionString("Reads");
        var direct = Lane(cs, "tyrebiter-reads", o.ReadPool, o.ReadMs, o.LockMs, o.WaitSeconds, copy is { Length: > 0 } and not "none" ? 0 : o.Warm);
        reads = copy is { Length: > 0 } and not "none" ? Lane(copy, "tyrebiter-copy", o.ReadPool, o.ReadMs, o.LockMs, o.WaitSeconds, o.Warm, direct) : direct;
        Copies = reads.Fallback is not null;
        // what's for sale, followed second by second (LiveFeed): one connection of its own, so a rush never holds it up
        feed = Lane(Copies ? copy! : cs, "tyrebiter-feed", 1, 60_000, o.LockMs, 10);
        feedDirect = Copies ? Lane(cs, "tyrebiter-feed", 1, 60_000, o.LockMs, 10) : null;
        // telling everyone about a change (LiveTeller): one of its own, so a bid's on every screen however busy the rest are
        tell = Lane(cs, "tyrebiter-tell", 1, o.LiveMs, o.LockMs, o.WaitSeconds);
        // and answering whoever's looking (LiveHub), always from the database itself: a copy is a moment behind
        live = Lane(cs, "tyrebiter-live", o.LivePool, o.LiveMs, o.LockMs, o.WaitSeconds);
        ListenAddress = Alone(cs, "tyrebiter-listen", 5);
        Watched = feedDirect is null ? [new("main", PulseAddress(cs), true, [main, clock, reads, feed, tell, live])]
            : [new("main", PulseAddress(cs), true, [main, clock, direct, feedDirect, tell, live]), new("copy", PulseAddress(copy!), false, [reads, feed])];
    }

    /// <summary>A lane: a moment more than the database's own limit for anything asked on it, which says so itself when it can.</summary>
    private static DbPool Lane(string cs, string name, int pool, int statementMs, int lockMs, int waitSeconds, int warm = 0, DbPool? fallback = null) =>
        new(() => Open(cs, name, pool, statementMs, lockMs, waitSeconds, warm), statementMs + 5_000, fallback);

    /// <summary>What the pulse looks at, and which lanes go by it (<see cref="DbPulse"/>).</summary>
    public IReadOnlyList<WatchedDatabase> Watched { get; }

    /// <summary>The pulse's own connection: outside every lane, so a rush never makes it wait its turn.</summary>
    private static string PulseAddress(string cs) => Alone(cs, "tyrebiter-pulse", 2);

    private static string Alone(string cs, string name, int seconds) => new NpgsqlConnectionStringBuilder(cs)
    {
        ApplicationName = name, Pooling = false, Timeout = seconds, CommandTimeout = 0, GssEncryptionMode = GssEncryptionMode.Disable,
    }.ConnectionString;

    /// <summary>Whether public reads go to copies of the database.</summary>
    public bool Copies { get; }

    public DbPool For(Caller who) => Clock.Value ? clock : who.Kind != CallerKind.Anon ? main : Fresh.Value && reads.Fallback is { } direct ? direct : reads;

    /// <summary>The connection the live listings are followed on: a read copy's when there are some, or (<paramref name="direct"/>) the database itself.</summary>
    public DbPool Feed(bool direct) => direct && feedDirect is not null ? feedDirect : feed;

    /// <summary>The connection every change is told on (LiveTeller), and the few that whoever's looking is answered from (LiveHub).</summary>
    public DbPool Tell => tell;

    public DbPool Live => live;

    /// <summary>Where the live service listens: a connection of its own, open as long as the server is.</summary>
    public string ListenAddress { get; }

    /// <summary>Everything this call goes on to ask the database is the clock's: its own few connections, and as long as it takes.</summary>
    public static IDisposable AsClock() => new Until(Clock);

    /// <summary>Reads that must see what's just been changed: from the database itself, never a copy a moment behind.</summary>
    public static IDisposable AsChanged() => new Until(Fresh);

    private static NpgsqlDataSource Open(string cs, string name, int pool, int statementMs, int lockMs, int waitSeconds, int warm)
    {
        var builder = new NpgsqlDataSourceBuilder(cs) { Name = name };
        var c = builder.ConnectionStringBuilder;
        // never Kerberos: the image has no library for it, so asking only writes an error to the log
        c.GssEncryptionMode = GssEncryptionMode.Disable;
        c.ApplicationName = name;
        c.NoResetOnClose = true;
        if (!cs.Contains("Pool Size", StringComparison.OrdinalIgnoreCase) || pool == 1) c.MaxPoolSize = pool;
        c.MinPoolSize = Math.Min(warm, c.MaxPoolSize);
        // the statements asked most are prepared by Db itself (AskedOften), never by the driver as one's run: refused as it's
        // first worked out (a rule our functions say no to), the driver keeps it half prepared, and the next one like it fails
        c.MaxAutoPrepare = 0;
        c.Timeout = waitSeconds;
        // no time limit of the driver's own: the database has one, and DbPool gives up on what gets no answer at all. (Past its
        // limit the driver asks the database to stop it, on another connection, and holds a thread until that's had an answer.)
        c.CommandTimeout = 0;
        // a connection whose other end has gone without a word is found out in half a minute, not two hours (one on this machine,
        // through a file, has no such thing)
        if (c.Host is not ['/', ..])
        {
            c.TcpKeepAlive = true;
            c.TcpKeepAliveTime = 15;
            c.TcpKeepAliveInterval = 5;
        }
        // let go of now and then, so connections spread over read copies that were added and never outlive a failover for long
        c.ConnectionLifetime = 1800;
        c.ConnectionIdleLifetime = 120;
        c.Options = $"{c.Options} -c statement_timeout={statementMs} -c lock_timeout={lockMs} -c idle_in_transaction_session_timeout=30000 -c jit=off".Trim();
        return builder.Build();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var lane in Watched.SelectMany((w) => w.Lanes)) await lane.DisposeAsync();
    }

    private sealed class Until : IDisposable
    {
        private readonly AsyncLocal<bool> flag;
        private readonly bool before;

        public Until(AsyncLocal<bool> flag)
        {
            this.flag = flag;
            before = flag.Value;
            flag.Value = true;
        }

        public void Dispose() => flag.Value = before;
    }
}
