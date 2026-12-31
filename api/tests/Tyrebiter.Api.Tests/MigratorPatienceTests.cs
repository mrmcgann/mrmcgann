using System.Diagnostics;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A migration runs while people are bidding (build 26): it never keeps anyone waiting for more than a moment, it tries again when what it
/// needs is in use, and one that would hold people up is stopped with nothing kept. On a small database of its own, with people reading it.
/// </summary>
[Collection("database jobs")]
public sealed class MigratorPatienceTests : IAsyncLifetime
{
    private const string Name = "tyrebiter_patience";
    private static readonly Patience Quick = new(WaitMs: 200, HoldMs: 400, Tries: 60, Holds: 2, PauseMs: 40, LongestPauseMs: 80);
    private static readonly Migration First = new("20270101000001", "first", "create table things (id int primary key, a int); insert into things select i, i from generate_series(1, 100) i;");
    private readonly List<string> said = [];

    private static string Address => MoveDatabases.Of(Name);

    public async Task InitializeAsync()
    {
        await using var admin = await TestDatabase.BuildingAsync();
        await using (var drop = new NpgsqlCommand($"drop database if exists {Name} with (force)", admin)) await drop.ExecuteNonQueryAsync();
        await RunAsync(First);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private Task<IReadOnlyList<Migration>> RunAsync(params Migration[] all) => Migrator.RunAsync(Address, said.Add, "select 1", migrations: all, patience: Quick);

    private static Migration Next(string name, string sql) => new("20270101000002", name, sql);

    private static async Task<NpgsqlConnection> OpenAsync()
    {
        var c = new NpgsqlConnection(Address);
        await c.OpenAsync();
        return c;
    }

    private static async Task<object?> OneAsync(string sql)
    {
        await using var c = await OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, c);
        return await cmd.ExecuteScalarAsync() is var v and not DBNull ? v : null;
    }

    /// <summary>Somebody reading the table over and over, and the longest any one of those took.</summary>
    private static async Task<(int Reads, long Longest)> ReadUntilAsync(CancellationToken stop)
    {
        await using var c = await OpenAsync();
        var (reads, longest) = (0, 0L);
        while (!stop.IsCancellationRequested)
        {
            var from = Stopwatch.GetTimestamp();
            await using var cmd = new NpgsqlCommand("select count(id) from things", c);
            await cmd.ExecuteScalarAsync(CancellationToken.None);
            longest = Math.Max(longest, (long)Stopwatch.GetElapsedTime(from).TotalMilliseconds);
            reads++;
            await Task.Delay(5, CancellationToken.None);
        }
        return (reads, longest);
    }

    [Fact]
    public async Task OneThatNeedsSomethingInUseLetsGoAndTriesAgainAndNobodyWaitsForIt()
    {
        // the clock's in the middle of something long with the table, as it is most nights
        await using var clock = await OpenAsync();
        await using (var begin = new NpgsqlCommand("set application_name = 'the-clock'; begin; update things set a = a + 1 where id = 1", clock)) await begin.ExecuteNonQueryAsync();
        using var stop = new CancellationTokenSource();
        var reading = ReadUntilAsync(stop.Token);
        var running = RunAsync(First, Next("adds_a_column", "alter table things add column b int not null default 7"));
        await Task.Delay(1_500);
        Assert.False(running.IsCompleted);
        await using (var end = new NpgsqlCommand("commit", clock)) await end.ExecuteNonQueryAsync();
        await running;
        await stop.CancelAsync();
        var (reads, longest) = await reading;

        Assert.Equal(700L, await OneAsync("select sum(b) from things"));
        Assert.Equal(1L, await OneAsync("select count(*) from supabase_migrations.schema_migrations where name = 'adds_a_column'"));
        Assert.Contains(said, (x) => x.StartsWith("20270101000002_adds_a_column needs something that's in use (the-clock for ", StringComparison.Ordinal) && x.Contains("so it let go: trying again in ", StringComparison.Ordinal));
        Assert.Contains(said, (x) => x.StartsWith("Ran 20270101000002_adds_a_column (", StringComparison.Ordinal));
        // everyone who wants the table queues behind it for as long as it waits, and no longer
        Assert.True(reads > 20 && longest < 1_200, $"{reads} reads, the longest {longest} ms");
    }

    [Fact]
    public async Task OneThatHoldsPeopleUpIsStoppedAndNoneOfItIsKept()
    {
        using var stop = new CancellationTokenSource();
        var reading = ReadUntilAsync(stop.Token);
        var refused = await Assert.ThrowsAsync<DatabaseJobException>(() => RunAsync(First, Next("takes_too_long", "alter table things add column c int; select pg_sleep(20)")));
        await stop.CancelAsync();
        var (reads, longest) = await reading;

        Assert.Equal("20270101000002_takes_too_long had people waiting for more than 0.4 seconds each of the 2 times it was tried, so it hasn't been done: do it in smaller pieces (CLAUDE.md, \"Safe updates\").", refused.Message);
        Assert.Contains(said, (x) => x.StartsWith("20270101000002_takes_too_long had somebody waiting for 0.4 seconds, so it was stopped and none of it was kept: trying again in ", StringComparison.Ordinal));
        Assert.Equal(0L, await OneAsync("select count(*) from information_schema.columns where table_name = 'things' and column_name = 'c'"));
        Assert.Equal(1L, await OneAsync("select count(*) from supabase_migrations.schema_migrations"));
        Assert.True(reads > 0 && longest is >= 300 and < 2_000, $"{reads} reads, the longest {longest} ms");
    }

    [Fact]
    public async Task ItGivesUpWhenWhatItNeedsNeverComesFree()
    {
        await using var stuck = await OpenAsync();
        await using (var begin = new NpgsqlCommand("begin; select a from things where id = 1 for update", stuck)) await begin.ExecuteNonQueryAsync();
        var refused = await Assert.ThrowsAsync<DatabaseJobException>(() =>
            Migrator.RunAsync(Address, said.Add, "select 1", migrations: [First, Next("waits", "alter table things add column d int")], patience: Quick with { WaitMs = 50, Tries = 3 }));
        Assert.StartsWith("20270101000002_waits needs something that's in use", refused.Message, StringComparison.Ordinal);
        Assert.EndsWith(", so it let go. That was 3 tries, so it hasn't been done: find what's using it, then run this again.", refused.Message, StringComparison.Ordinal);
        Assert.Equal(2, said.Count((x) => x.EndsWith("seconds.", StringComparison.Ordinal) && x.Contains("trying again", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task AnIndexOnABigTableIsBuiltWhilePeopleChangeIt()
    {
        // somebody's part way through a change: building it waits for them, and nobody waits for it
        await using var member = await OpenAsync();
        await using (var begin = new NpgsqlCommand("begin; update things set a = 5 where id = 2", member)) await begin.ExecuteNonQueryAsync();
        var running = RunAsync(First, Next("an_index", """
            -- outside a transaction: people are changing things while it's built
            -- (and one that isn't needed any more goes)
            create index concurrently if not exists things_a on things (a);
            analyze things;
            """));
        await Task.Delay(700);
        Assert.False(running.IsCompleted);
        Assert.Equal(1, await OneAsync("with x as (update things set a = 6 where id = 3 returning 1) select count(*)::int from x"));
        await using (var end = new NpgsqlCommand("commit", member)) await end.ExecuteNonQueryAsync();
        await running;
        Assert.Equal(true, await OneAsync("select indisvalid from pg_index where indexrelid = 'things_a'::regclass"));
        Assert.Equal(1L, await OneAsync("select count(*) from supabase_migrations.schema_migrations where name = 'an_index'"));

        // one that was stopped half way leaves an index nothing uses: it's built again
        await OneAsync("update pg_index set indisvalid = false where indexrelid = 'things_a'::regclass; delete from supabase_migrations.schema_migrations where name = 'an_index'");
        await RunAsync(First, Next("an_index", "-- outside a transaction: people are changing things while it's built\ncreate index concurrently if not exists things_a on things (a);"));
        Assert.Equal(true, await OneAsync("select indisvalid from pg_index where indexrelid = 'things_a'::regclass"));

        // and anything that could hold people up, or be left half done, isn't done that way
        var third = new Migration("20270101000003", "more", "-- outside a transaction: it seemed easier\ncreate index concurrently if not exists things_b on things (a, id);\nupdate things set a = 1;");
        var refused = await Assert.ThrowsAsync<DatabaseJobException>(() => RunAsync(First, Next("an_index", "select 1"), third));
        Assert.EndsWith("This isn't one of those: update things set a = 1", refused.Message, StringComparison.Ordinal);
        Assert.Null(await OneAsync("select to_regclass('things_b')::text"));
    }

    [Fact]
    public void EveryMigrationInTheImageCanBeRun()
    {
        foreach (var m in Migrator.All.Where((m) => m.OutsideTransaction)) Assert.NotEmpty(Migrator.OutsideStatements(m));
        Assert.True(Migrator.All.Count > 170);
    }
}
