using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Two databases for the database jobs' tests: one as Supabase's is (every migration, the sample data, and Supabase
/// Auth's own column types and extras: varchar addresses, its enum, a factor's secret, a phone), and one made by the
/// migrate job as production's is on AlloyDB.
/// </summary>
public sealed class MoveDatabases : IAsyncLifetime
{
    public const string Source = "tyrebiter_move_source";
    public const string Target = "tyrebiter_move_target";
    public static string Of(string name) => $"{TestDatabase.Server};Database={name};Pooling=false";

    public async Task InitializeAsync()
    {
        // one test database made at a time (the server's roles are shared: TestDatabase.BuildingAsync)
        await using var admin = await TestDatabase.BuildingAsync();
        foreach (var name in new[] { Source, Target })
        {
            await using var drop = new NpgsqlCommand($"drop database if exists {name} with (force)", admin);
            await drop.ExecuteNonQueryAsync();
        }
        // the API's login is the server's, not a database's: the migrator gives it the three roles once it's there
        await using (var login = new NpgsqlCommand($"do $$ begin create role {Migrator.ApiLogin} login noinherit; exception when duplicate_object then null; end $$", admin))
            await login.ExecuteNonQueryAsync();
        await Migrator.RunAsync(Of(Source), (_) => { });
        await Migrator.RunAsync(Of(Target), (_) => { });
        await RunAsync(Source, await File.ReadAllTextAsync(Path.Combine(TestDatabase.RepoRoot, "supabase", "seed.sql")));
        // Supabase Auth's own: its columns as Supabase types them, and more of them than this database keeps
        await RunAsync(Source, """
            alter table auth.users alter column email type varchar(255), alter column encrypted_password type varchar(255),
              add column phone text, add column created_at timestamptz not null default now();
            create type auth.factor_status as enum ('unverified', 'verified');
            alter table auth.mfa_factors alter column status drop default,
              alter column status type auth.factor_status using status::auth.factor_status,
              alter column status set default 'unverified', add column secret text;
            """);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    public static async Task<object?> RunAsync(string database, string sql, params object?[] args)
    {
        await using var db = new NpgsqlConnection(Of(database));
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db) { CommandTimeout = 300 };
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync() is var value and not DBNull ? value : null;
    }

    public static NpgsqlDataSource Data(string database) => NpgsqlDataSource.Create(Of(database));
}

[CollectionDefinition("database jobs")]
public sealed class DatabaseJobsGroup : ICollectionFixture<MoveDatabases>;

[Collection("database jobs")]
public sealed class DatabaseJobsTests
{
    private const string S = MoveDatabases.Source;
    private const string T = MoveDatabases.Target;

    private static Task<object?> Src(string sql, params object?[] args) => MoveDatabases.RunAsync(S, sql, args);
    private static Task<object?> Dst(string sql, params object?[] args) => MoveDatabases.RunAsync(T, sql, args);
    private static async Task<long> Count(string db, string sql) => Convert.ToInt64(await MoveDatabases.RunAsync(db, sql), System.Globalization.CultureInfo.InvariantCulture);

    [Fact]
    public async Task TheMigrateJobBuildsTheDatabaseAsAlloyDbNeedsIt()
    {
        // every migration the image carries has run, once, recorded as Supabase records them
        Assert.Equal(Migrator.All.Count, await Count(T, "select count(*) from supabase_migrations.schema_migrations"));
        Assert.Equal(Migrator.All[^1].Version, await Dst("select max(version) from supabase_migrations.schema_migrations"));
        var said = new List<string>();
        await Migrator.RunAsync(MoveDatabases.Of(T), said.Add);
        Assert.Equal($"Up to date: 0 migrations run now, {Migrator.All.Count} in all.", Assert.Single(said));

        // AlloyDB's server role can't skip row security: its policy is on every table that has it, and nowhere else
        Assert.Equal(0L, await Count(T, $"""
            select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where c.relkind = 'r' and s.nspname in ('public', 'signin') and c.relrowsecurity
              and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = '{Migrator.ServerPolicy}'
                and p.polroles = array['service_role'::regrole::oid] and p.polcmd = '*' and p.polpermissive)
            """));
        Assert.True(await Count(T, $"select count(*) from pg_policy where polname = '{Migrator.ServerPolicy}'") > 100);
        // the API's own login can act as each caller and do nothing more (never inheriting what they can)
        Assert.Equal("anon:false:true,authenticated:false:true,service_role:false:true", await Dst($"""
            select string_agg(r.rolname || ':' || m.inherit_option || ':' || m.set_option, ',' order by r.rolname)
            from pg_auth_members m join pg_roles r on r.oid = m.roleid where m.member = '{Migrator.ApiLogin}'::regrole
            """));
        // Supabase's broadcast does nothing here (nothing listens), and a factor's secret isn't kept
        Assert.Equal("", (await Dst("select realtime.send('{}', 'price', 'lot:1')::text"))?.ToString() ?? "");
        Assert.Null(await Dst("select to_regclass('realtime.sent')::text"));
        Assert.Equal(0L, await Count(T, "select count(*) from information_schema.columns where table_schema = 'auth' and table_name = 'mfa_factors' and column_name = 'secret'"));

        // a role with the server's privileges but no BYPASSRLS (as service_role is on AlloyDB) reads every row the
        // database's owner does, of every table the server may read
        await Src("""
            do $$ begin create role tb_no_bypass nologin; exception when duplicate_object then null; end $$;
            grant service_role to tb_no_bypass;
            """);
        var tables = (await Src("""
            select string_agg(c.oid::regclass::text, ',' order by 1) from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where c.relkind = 'r' and s.nspname in ('public', 'signin') and c.relrowsecurity and has_table_privilege('service_role', c.oid, 'select')
            """))!.ToString()!.Split(',');
        Assert.True(tables.Length > 100);
        var seen = 0L;
        foreach (var table in tables)
        {
            var owner = await Count(S, $"select count(*) from {table}");
            var server = await Count(S, $"begin; set local role tb_no_bypass; select count(*) from {table}; commit;");
            Assert.True(owner == server, $"{table}: the owner sees {owner} rows, the server role {server}");
            seen += server;
        }
        Assert.True(seen > 1000);
        Assert.False((bool)(await Src("select rolbypassrls from pg_roles where rolname = 'tb_no_bypass'"))!);

        // migrations run in order: one that's older than the newest that's run is refused, changing nothing
        var first = Migrator.All[0];
        await Dst("delete from supabase_migrations.schema_migrations where version = $1", first.Version);
        var refused = await Assert.ThrowsAsync<DatabaseJobException>(() => Migrator.RunAsync(MoveDatabases.Of(T), (_) => { }));
        Assert.StartsWith($"Migration {first.Version}_{first.Name} is older than {Migrator.All[^1].Version}", refused.Message, StringComparison.Ordinal);
        await Dst("insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)", first.Version, first.Name);
        // one the image doesn't carry (an older image, deployed again) is said, never undone
        await Dst("insert into supabase_migrations.schema_migrations (version, name) values ('99991231000000', 'later')");
        said.Clear();
        await Migrator.RunAsync(MoveDatabases.Of(T), said.Add);
        Assert.Equal("This image is older than the database: it doesn't carry 1 that ran here (99991231000000).", said[0]);
        await Dst("delete from supabase_migrations.schema_migrations where version = '99991231000000'");

        // a database it didn't make is left alone
        await using (var admin = new NpgsqlConnection(MoveDatabases.Of("postgres")))
        {
            await admin.OpenAsync();
            await using var make = new NpgsqlCommand("drop database if exists tyrebiter_not_ours with (force); create database tyrebiter_not_ours", admin);
            await make.ExecuteNonQueryAsync();
        }
        await MoveDatabases.RunAsync("tyrebiter_not_ours", "create schema auth");
        var notOurs = await Assert.ThrowsAsync<DatabaseJobException>(() => Migrator.RunAsync(MoveDatabases.Of("tyrebiter_not_ours"), (_) => { }));
        Assert.Equal("This database already has an auth schema but no record of its migrations, so it wasn't made here: nothing was changed.", notOurs.Message);
    }

    [Fact]
    public async Task TheDataMovesFromSupabaseAndIsHeldToIt()
    {
        // Supabase as it might be on the day: members with passwords and a second step, a sale and its listing naming
        // each other, a sequence that's moved on, a row the migrations put there changed since
        await Src("""
            set session_replication_role = replica;
            insert into auth.users (id, email, encrypted_password, email_confirmed_at, phone)
              values ('a1310000-0000-4000-8000-000000000001', 'moved@tyrebiter.example', '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234', now(), '+61491570006');
            insert into auth.mfa_factors (id, user_id, factor_type, status, secret)
              values ('a1310000-0000-4000-8000-000000000002', 'a1310000-0000-4000-8000-000000000001', 'totp', 'verified', 'KEEP-OUT-OF-THE-MOVE');
            insert into sales (slug, title) values ('move-test-sale', 'A sale that names its listing');
            update lots set sale_id = (select id from sales where slug = 'move-test-sale') where id = (select min(id) from lots);
            update sales set current_lot_id = (select min(id) from lots) where slug = 'move-test-sale';
            update public_holidays set name = name || ' (as Supabase has it)' where day = (select min(day) from public_holidays);
            select nextval('public.lead_seq'), nextval('public.lead_seq'), nextval('public.lead_seq');
            """);
        var said = new List<string>();
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(0, await DataMove.MoveAsync(from, to, said.Add));
        Assert.StartsWith("Moving ", said[0], StringComparison.Ordinal);
        Assert.Matches(@"^Moved: \d+ tables, [\d,]+ rows, each the same as Supabase's, in \d+ s\.$", said[^1]);

        // what moved: the accounts as this database keeps them (never a factor's secret, or Supabase's extras)
        Assert.Equal("$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234", await Dst("select encrypted_password from auth.users where email = 'moved@tyrebiter.example'"));
        Assert.Equal("verified", await Dst("select status from auth.mfa_factors where id = 'a1310000-0000-4000-8000-000000000002'"));
        Assert.Equal(await Count(S, "select count(*) from auth.users"), await Count(T, "select count(*) from auth.users"));
        // the listing and the sale that name each other, and the key between them back as it was
        Assert.Equal(await Src("select current_lot_id from sales where slug = 'move-test-sale'"), await Dst("select current_lot_id from sales where slug = 'move-test-sale'"));
        Assert.Equal("NOT DEFERRABLE", await Dst("select case when condeferrable then 'DEFERRABLE' else 'NOT DEFERRABLE' end from pg_constraint where conname = 'lots_sale_id_fkey'"));
        // every trigger on again (the database's own rules: nothing moved was done twice), the sequence where Supabase's is
        // (what keeps the table searches read in step is always on, whatever else is off)
        Assert.Equal("zz_lots_live A", await Dst("select string_agg(tgname || ' ' || tgenabled::text, ', ') from pg_trigger where not tgisinternal and tgenabled <> 'O'"));
        // the record of changes is its own database's: only that all of it's changed, for the servers following it
        Assert.Equal("0", await Dst("select string_agg(id::text, ', ') from live_changes"));
        Assert.Equal(await Src("select last_value from public.lead_seq"), await Dst("select last_value from public.lead_seq"));
        // what the database works out for itself, worked out here
        Assert.Equal(await Src("select string_agg(search, '|' order by id) from lots"), await Dst("select string_agg(search, '|' order by id) from lots"));
        Assert.EndsWith("(as Supabase has it)", (string)(await Dst("select name from public_holidays order by day limit 1"))!, StringComparison.Ordinal);
        Assert.Equal("move", await Dst("select what from supabase_migrations.data_moves order by at desc limit 1"));
        // members never get the job's view of a sign-in factor through the move: their two-step comes from the policy, as ever
        Assert.Equal(0L, await Count(T, "select count(*) from information_schema.columns where table_schema = 'auth' and table_name = 'mfa_factors' and column_name = 'secret'"));

        // compare: the same, then a member's change on Supabase is seen, and the next rehearsal brings it across
        said.Clear();
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(0, await DataMove.CompareAsync(from, to, said.Add));
        Assert.StartsWith("The same: all ", Assert.Single(said), StringComparison.Ordinal);
        await Src("""
            set session_replication_role = replica;
            insert into public_holidays (day, name) values ('2031-12-25', 'Christmas Day, moved later');
            update settings set value = jsonb_set(value, '{min_topup}', '11') where key = 'balance';
            """);
        said.Clear();
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(1, await DataMove.CompareAsync(from, to, said.Add));
        Assert.Contains("public.public_holidays: ", string.Join("\n", said), StringComparison.Ordinal);
        Assert.Contains("public.settings: the same ", string.Join("\n", said), StringComparison.Ordinal);
        Assert.Equal("2 of ", said[^1][..5]);

        // a copy that can't be made keeps nothing: what was here stays as it was
        var holidays = await Count(T, "select count(*) from public_holidays");
        await Dst("alter table public_holidays add constraint tb_not_2031 check (day < '2031-01-01')");
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            await Assert.ThrowsAsync<PostgresException>(() => DataMove.MoveAsync(from, to, (_) => { }));
        Assert.Equal(holidays, await Count(T, "select count(*) from public_holidays"));
        // (what keeps the table searches read in step is always on, whatever else is off)
        Assert.Equal("zz_lots_live A", await Dst("select string_agg(tgname || ' ' || tgenabled::text, ', ') from pg_trigger where not tgisinternal and tgenabled <> 'O'"));
        await Dst("alter table public_holidays drop constraint tb_not_2031");
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(0, await DataMove.MoveAsync(from, to, (_) => { }));
        Assert.Equal(holidays + 1, await Count(T, "select count(*) from public_holidays"));
        Assert.Equal(11L, await Count(T, "select (value->>'min_topup')::int from settings where key = 'balance'"));

        // the two must be the same shape: a column only Supabase has, or a migration that hasn't run here, moves nothing
        await Src("alter table public_holidays add column tb_extra int");
        said.Clear();
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(2, await DataMove.MoveAsync(from, to, said.Add));
        Assert.Equal(["public.public_holidays.tb_extra is on Supabase but not here.", "Nothing was moved."], said);
        await Src("alter table public_holidays drop column tb_extra");
        var last = Migrator.All[^1];
        await Dst("delete from supabase_migrations.schema_migrations where version = $1", last.Version);
        said.Clear();
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(2, await DataMove.MoveAsync(from, to, said.Add));
        Assert.Equal($"This database hasn't had every migration yet ({last.Version}): run the database job's migrate first.", said[0]);
        Assert.Equal("Nothing was moved.", said[1]);
        await Dst("insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)", last.Version, last.Name);

        // once it's live, nothing is ever moved into it again
        said.Clear();
        await using (var to = MoveDatabases.Data(T))
        {
            Assert.True(await DataMove.MarkLiveAsync(to, said.Add));
            Assert.False(await DataMove.MarkLiveAsync(to, said.Add));
        }
        Assert.Equal("This database is live: nothing will be moved into it again.", said[0]);
        Assert.StartsWith("This database has been live since ", said[1], StringComparison.Ordinal);
        said.Clear();
        await Src("insert into public_holidays (day, name) values ('2032-12-25', 'Christmas Day, never moved')");
        await using (var from = MoveDatabases.Data(S))
        await using (var to = MoveDatabases.Data(T))
            Assert.Equal(2, await DataMove.MoveAsync(from, to, said.Add));
        Assert.Matches(@"^This database went live on \d{4}-\d\d-\d\d \d\d:\d\d UTC, so nothing is ever moved into it again: nothing was moved\.$", Assert.Single(said));
        Assert.Equal(0L, await Count(T, "select count(*) from public_holidays where day = '2032-12-25'"));
        await Dst("delete from supabase_migrations.data_moves where what = 'live'");
    }

    [Fact]
    public async Task TheJobsAreNamedByTheImagesFirstArgumentAndSayWhatTheyWont()
    {
        static IConfiguration Config(params (string Key, string Value)[] values) =>
            new ConfigurationBuilder().AddInMemoryCollection(values.Select((v) => new KeyValuePair<string, string?>(v.Key, v.Value))).Build();
        var said = new List<string>();
        Assert.Equal(2, await DatabaseJobs.RunAsync("migrate", Config(("ConnectionStrings:Database", "none")), said.Add));
        Assert.Equal("ConnectionStrings:Database (this database) isn't set: nothing was done.", said[^1]);
        Assert.Equal(0, await DatabaseJobs.RunAsync("migrate", Config(("ConnectionStrings:Database", MoveDatabases.Of(T))), said.Add));
        Assert.Equal(2, await DatabaseJobs.RunAsync("move", Config(("ConnectionStrings:Database", MoveDatabases.Of(T)), ("ConnectionStrings:Source", "none")), said.Add));
        Assert.Equal("ConnectionStrings:Source (Supabase's database) isn't set: nothing was done.", said[^1]);
        Assert.Equal(2, await DatabaseJobs.RunAsync("tidy", Config(("ConnectionStrings:Database", MoveDatabases.Of(T))), said.Add));
        Assert.Equal("There's no database job called tidy: migrate, move, compare, live.", said[^1]);
        // something it couldn't do says so, and what it was doing isn't kept
        Assert.Equal(3, await DatabaseJobs.RunAsync("compare", Config(("ConnectionStrings:Database", MoveDatabases.Of(T)), ("ConnectionStrings:Source", MoveDatabases.Of("tyrebiter_not_there"))), said.Add));
        Assert.StartsWith("It stopped, and what it was doing wasn't kept: database \"tyrebiter_not_there\" does not exist", said[^1], StringComparison.Ordinal);

        // Supabase over the internet only with its certificate checked: the copy carries members' details and password hashes
        Assert.Null(DatabaseJobs.TlsProblem(new NpgsqlConnectionStringBuilder("Host=/tmp;Username=postgres")));
        Assert.Null(DatabaseJobs.TlsProblem(new NpgsqlConnectionStringBuilder("Host=localhost;Username=postgres")));
        Assert.NotNull(DatabaseJobs.TlsProblem(new NpgsqlConnectionStringBuilder("Host=aws-0-ap-southeast-2.pooler.supabase.com;SSL Mode=Require")));
        Assert.Null(DatabaseJobs.TlsProblem(new NpgsqlConnectionStringBuilder("Host=aws-0-ap-southeast-2.pooler.supabase.com;SSL Mode=VerifyFull")));
        Assert.Equal(2, await DatabaseJobs.RunAsync("move", Config(("ConnectionStrings:Database", MoveDatabases.Of(T)), ("ConnectionStrings:Source", "Host=db.example.supabase.co;Username=postgres;SSL Mode=Require")), said.Add));
        Assert.Equal("Supabase's database is reached over the internet, so its certificate must be checked: put Supabase's (Database settings, SSL configuration) in the supabase-database-ca secret. Nothing was done.", said[^1]);
        Assert.Equal(2, await DatabaseJobs.RunAsync("move", Config(("ConnectionStrings:Database", MoveDatabases.Of(T)), ("ConnectionStrings:Source", "Host=db.example.supabase.co;Username=postgres"), ("Move:SourceCa", "not a certificate")), said.Add));
        Assert.Equal("Move:SourceCa isn't a certificate (the PEM text Supabase gives): nothing was done.", said[^1]);
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var ca = new CertificateRequest("CN=Supabase Root 2021 CA (test)", key, HashAlgorithmName.SHA256).CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        await using var checkedSource = DatabaseJobs.OpenSource("Host=db.example.supabase.co;Username=postgres", ca.ExportCertificatePem());
        Assert.Equal(SslMode.VerifyFull, new NpgsqlConnectionStringBuilder(checkedSource.ConnectionString).SslMode);
    }

    [Fact]
    public void AMovesOrderPutsEachTableAfterThoseItNamesAndChecksACircleOfThemAtTheEnd()
    {
        static DbTable Table(string name, params (string Key, string Parent)[] parents) => new("public", name, false,
            [new DbColumn("id", "bigint", true, false), new DbColumn("words", "text", false, true)], [new DbTrigger("tidy", "O")],
            parents.Select((p) => new DbParent(p.Key, "public." + p.Parent, false, false)).ToList());
        var tables = new List<DbTable>
        {
            Table("bids", ("bids_lot_fkey", "lots")),
            Table("lots", ("lots_sale_fkey", "sales"), ("lots_parent_fkey", "lots")),
            Table("sales", ("sales_current_fkey", "lots"), ("sales_next_fkey", "lots")),
            Table("users"),
            Table("profiles", ("profiles_user_fkey", "users")),
        };
        var shape = new DbShape(tables, ["public.bid_seq"], ["1", "2"]);
        var (plan, problems) = MovePlan.Make(shape, shape, ["1", "2"]);
        Assert.Empty(problems);
        Assert.NotNull(plan);
        // users before profiles; lots first of its circle with sales (its key to sales checked at the end), then sales
        // (both its keys to lots are fine by then), and bids after lots; a table naming itself needs nothing
        Assert.Equal(["public.users", "public.profiles", "public.lots", "public.bids", "public.sales"], plan.Order.Select((t) => t.Key).ToList());
        var deferred = Assert.Single(plan.Deferred);
        Assert.Equal(("public.lots", "lots_sale_fkey"), (deferred.Table.Key, deferred.Key.Name));
        // what the database works out isn't copied
        Assert.Equal(["id"], plan.Columns["public.lots"]);

        // Supabase Auth's own tables: only the columns kept here, whatever type Supabase gives them
        var users = new DbTable("auth", "users", false, [new DbColumn("id", "uuid", true, false), new DbColumn("email", "text", false, false)], [], []);
        var theirs = new DbTable("auth", "users", false, [new DbColumn("id", "uuid", true, false), new DbColumn("email", "character varying(255)", false, false), new DbColumn("phone", "text", false, false)], [], []);
        Assert.Empty(MovePlan.Make(new DbShape([theirs], [], null), new DbShape([users], [], []), []).Problems);
        // ours must be the same on both
        var mine = new DbTable("public", "notes", false, [new DbColumn("id", "bigint", true, false), new DbColumn("body", "text", true, false)], [], []);
        var notMine = mine with { Columns = [new DbColumn("id", "bigint", true, false), new DbColumn("body", "character varying(200)", true, false)] };
        Assert.Equal(["public.notes.body is character varying(200) not null on Supabase but text not null here."],
            MovePlan.Make(new DbShape([notMine], [], null), new DbShape([mine], [], []), []).Problems);
        // working counters (unlogged) start again: never moved
        var counters = new DbTable("public", "rate_limits", true, [new DbColumn("key", "text", true, false)], [], []);
        Assert.Empty(MovePlan.Make(new DbShape([counters], [], null), new DbShape([counters], [], []), []).Plan!.Order);
    }
}
