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

    /// <summary>How many of the first two lanes' stay open when it's quiet: what one's worked out is most of what a short call costs.</summary>
    public int Warm { get; set; } = 2;

    /// <summary>How long anything but the clock waits for a row someone else has.</summary>
    public int LockMs { get; set; } = 5_000;

    /// <summary>How long a call waits for a connection to be free before it's told we're busy.</summary>
    public int WaitSeconds { get; set; } = 4;
}

/// <summary>One of the API's sets of connections. <paramref name="Fallback"/> is who answers when this one's database is away (a read copy's).</summary>
public sealed record DbPool(NpgsqlDataSource Source, Breaker Breaker, DbPool? Fallback = null);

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
    private readonly NpgsqlDataSource feed;
    private readonly NpgsqlDataSource? feedDirect;

    public DbPools(IConfiguration config, IOptions<DbOptions> options)
    {
        var o = options.Value;
        var cs = config.GetConnectionString("Database") ?? throw new InvalidOperationException("ConnectionStrings:Database isn't set.");
        main = new DbPool(Open(cs, "tyrebiter", o.Pool, o.Ms, o.LockMs, o.WaitSeconds, o.Warm), new Breaker());
        clock = new DbPool(Open(cs, "tyrebiter-clock", o.ClockPool, o.ClockMs, 60_000, 60), new Breaker());
        // the read copies' own address; without one (or while they're away) the database itself, on connections of their own
        var copy = config.GetConnectionString("Reads");
        var direct = new DbPool(Open(cs, "tyrebiter-reads", o.ReadPool, o.ReadMs, o.LockMs, o.WaitSeconds, copy is { Length: > 0 } and not "none" ? 0 : o.Warm), new Breaker());
        reads = copy is { Length: > 0 } and not "none" ? new DbPool(Open(copy, "tyrebiter-copy", o.ReadPool, o.ReadMs, o.LockMs, o.WaitSeconds, o.Warm), new Breaker(), direct) : direct;
        Copies = reads.Fallback is not null;
        // what's for sale, followed second by second (LiveFeed): one connection of its own, so a rush never holds it up
        feed = Open(Copies ? copy! : cs, "tyrebiter-feed", 1, 60_000, o.LockMs, 10);
        feedDirect = Copies ? Open(cs, "tyrebiter-feed", 1, 60_000, o.LockMs, 10) : null;
    }

    /// <summary>Whether public reads go to copies of the database.</summary>
    public bool Copies { get; }

    public DbPool For(Caller who) => Clock.Value ? clock : who.Kind != CallerKind.Anon ? main : Fresh.Value && reads.Fallback is { } direct ? direct : reads;

    /// <summary>The connection the live listings are followed on: a read copy's when there are some, or (<paramref name="direct"/>) the database itself.</summary>
    public NpgsqlDataSource Feed(bool direct) => direct && feedDirect is not null ? feedDirect : feed;

    /// <summary>Everything this call goes on to ask the database is the clock's: its own few connections, and as long as it takes.</summary>
    public static IDisposable AsClock() => new Until(Clock);

    /// <summary>Reads that must see what's just been changed: from the database itself, never a copy a moment behind.</summary>
    public static IDisposable AsChanged() => new Until(Fresh);

    private static NpgsqlDataSource Open(string cs, string name, int pool, int statementMs, int lockMs, int waitSeconds, int warm = 0)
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
        c.CommandTimeout = statementMs / 1000 + 5;
        c.TcpKeepAlive = true;
        // let go of now and then, so connections spread over read copies that were added and never outlive a failover for long
        c.ConnectionLifetime = 1800;
        c.ConnectionIdleLifetime = 120;
        c.Options = $"{c.Options} -c statement_timeout={statementMs} -c lock_timeout={lockMs} -c idle_in_transaction_session_timeout=30000 -c jit=off".Trim();
        return builder.Build();
    }

    public async ValueTask DisposeAsync()
    {
        await main.Source.DisposeAsync();
        await clock.Source.DisposeAsync();
        await reads.Source.DisposeAsync();
        await feed.DisposeAsync();
        if (feedDirect is not null) await feedDirect.DisposeAsync();
        if (reads.Fallback is { } direct) await direct.Source.DisposeAsync();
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
