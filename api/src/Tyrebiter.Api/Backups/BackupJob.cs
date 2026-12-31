using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Backups;

/// <summary>
/// The job's settings ("Backup"; infra/cities.tf). Who Google is asked as, and where each city's database is, are the cities' own ("City"), but with
/// the login that owns everything in it: nothing less reads all of it.
/// </summary>
public sealed class BackupOptions
{
    /// <summary>How many of the ones kept in the other city are kept.</summary>
    public int Keep { get; set; } = 7;

    /// <summary>The public keys a sealed copy's locked to (PEM): one whose private half is kept by a person, away from everything of ours, and one kept in Google to check with.</summary>
    public string OwnerKey { get; set; } = "";
    public string CheckKey { get; set; } = "";

    /// <summary>The private half of the second, for the monthly check; or, to put one back by hand, the first (as text, or the name of a file it's in), with its passphrase.</summary>
    public string Key { get; set; } = "";
    public string KeyFile { get; set; } = "";
    public string Passphrase { get; set; } = "";

    /// <summary>Which sealed copy to put back by hand (its name, as "list" says it); the newest without one.</summary>
    public string Copy { get; set; } = "";

    /// <summary>How long the company it's sent to is to have it locked for, in days: less than this is said to be wrong.</summary>
    public int Locked { get; set; } = 30;

    public int PartBytes { get; set; } = 32 << 20;

    /// <summary>The machine a backup's put back on to be looked through.</summary>
    public int Processors { get; set; } = 2;

    public ElsewhereOptions Elsewhere { get; set; } = new();
}

/// <summary>
/// The database's backups beyond the ones Google keeps beside it, and all of them tried: the Cloud Run job "backup" (the API's image), sent for by the
/// clock (city_due(), migration 179), each written down in the database (backup_runs) so Site health knows when one's late or wrong.
///   copied    one of Google's own, kept in the other city, where it can be put back if this one's gone
///   sealed    all of it, sealed so only we can open it, sent to another company (SealedCopy.cs)
///   restored  Google's newest put back as a database of its own, looked through, timed, and done away with
///   opened    the same of the newest sealed one, from nothing but what's kept with that other company
/// and by hand, from anywhere the image runs (infra/README.md, "If all of Google's gone"):
///   list      what's kept with the other company
///   open      one put back into an empty database (ConnectionStrings:Database)
/// Exit codes: 0 done, 1 it went wrong (said why), 2 it isn't set up.
/// </summary>
public static class BackupJob
{
    public const string Name = "backup";
    public static readonly IReadOnlyList<string> Commands = ["copied", "sealed", "restored", "opened", "list", "open"];
    private const string Copies = "copies/";

    private static string Set(string? value) => CityJob.Set(value);

    public static async Task<int> RunAsync(string command, IConfiguration config, Action<string> say, CancellationToken ct = default)
    {
        var options = config.GetSection("Backup").Get<BackupOptions>() ?? new BackupOptions();
        using var http = Broken.Client(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2), ConnectTimeout = TimeSpan.FromSeconds(5) });
        using var plain = Broken.Client(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(5) });
        var elsewhere = new Elsewhere(http, options.Elsewhere);
        try
        {
            if (command is "list" or "open")
            {
                if (!elsewhere.Ready) return No(say, "Backup:Elsewhere isn't all set (Url, Bucket, KeyId, Secret).");
                var into = Set(config.GetConnectionString("Database"));
                return command == "list" ? await ListAsync(elsewhere, say, ct) : into.Length == 0 ? No(say, "ConnectionStrings:Database isn't set: an empty database to put it back into.") : await OpenAsync(elsewhere, options, into, say, ct);
            }
            var world = CityJob.World(config, http, plain, say);
            if (!world.Options.Regions.Keys.Any(world.Databases.Has)) return No(say, "City:Databases isn't set.");
            var address = world.Databases.Address((await WhereAsync(world, ct)).Here);
            await using var record = new BackupRecord(address);
            var id = await record.BeganAsync(command, ct);
            try
            {
                var p = command switch
                {
                    "copied" => await CopiedAsync(world, options, ct),
                    "sealed" => await SealedAsync(elsewhere, options, address, Set(config["RELEASE"]), say, ct),
                    "restored" => await RestoredAsync(world, options, record, address, ct),
                    _ => await OpenedAsync(world, elsewhere, options, record, address, ct),
                };
                await record.EndedAsync(id, p, ct);
                say(p["words"]!.ToString());
                return p["ok"]!.GetValue<bool>() ? 0 : 1;
            }
#pragma warning disable CA1031 // whatever it was, it's written down as what went wrong with this one
            catch (Exception e) when (!ct.IsCancellationRequested)
#pragma warning restore CA1031
            {
                var why = $"{e.Message.TrimEnd('.')}.";
                await record.EndedAsync(id, new JsonObject { ["ok"] = false, ["words"] = why }, CancellationToken.None);
                say(why);
                return 1;
            }
        }
        catch (Exception e) when (e is DatabaseJobException or NpgsqlException or IOException or InvalidDataException or CryptographicException or HttpRequestException or CloudException)
        {
            say(e.Message);
            return 1;
        }
    }

    private static int No(Action<string> say, string why)
    {
        say($"{why} Nothing was done.");
        return 2;
    }

    /// <summary>(To the second: two of one name would be one written over the other.)</summary>
    private static string Stamp() => DateTimeOffset.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
    private static string N(long n) => n.ToString("N0", CultureInfo.InvariantCulture);
    private static string Mb(long bytes) => $"{(bytes / 1048576.0).ToString(bytes < 100 << 20 ? "0.0" : "N0", CultureInfo.InvariantCulture)} MB";

    // ---- Google's own, kept in the other city

    private static async Task<JsonObject> CopiedAsync(CityWorld world, BackupOptions options, CancellationToken ct)
    {
        var (here, there, of) = await WhereAsync(world, ct);
        var (region, name) = (world.Region(there), $"city-{Stamp()}");
        world.Say($"Backing up {CityOptions.Name(here)}'s database into {CityOptions.Name(there)}, as \"{name}\".");
        await world.AlloyDb.BackUpAsync(of, region, name, world.Options.Pace.Copy, null, ct);
        var all = (await world.AlloyDb.BackupsAsync(region, ct)).Where((b) => Last(b).StartsWith("city-", StringComparison.Ordinal)).ToList();
        var it = all.FirstOrDefault((b) => Last(b) == name) ?? throw new CloudException($"\"{name}\" was made, and Google doesn't say it's there.");
        // (each is a whole one, and each costs what it weighs)
        foreach (var old in all.Skip(Math.Max(1, options.Keep))) await world.AlloyDb.ForgetBackupAsync(old["name"]!.ToString(), world.Options.Pace.Copy, ct);
        var bytes = long.TryParse(it["sizeBytes"]?.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0;
        return new JsonObject { ["ok"] = true, ["name"] = name, ["taken_at"] = CityWorld.Time(AlloyDb.TakenAt(it)), ["bytes"] = bytes, ["words"] = $"A backup's kept in {CityOptions.Name(there)} (\"{name}\", {Mb(bytes)}){(Math.Min(all.Count, options.Keep) is > 1 and var kept ? $", one of the {kept} newest that are" : "")}." };
    }

    private static string Last(JsonObject named) => named["name"]?.ToString().Split('/')[^1] ?? "";

    /// <summary>The city in charge, the other one, and the whole name of the database in charge.</summary>
    private static async Task<(string Here, string There, string Of)> WhereAsync(CityWorld world, CancellationToken ct)
    {
        // (before any second city's been looked at, there's the first, in charge)
        var marker = world.Store.Ready ? (await world.MarkerAsync(ct)).Marker : null;
        var here = marker?.City ?? (world.Options.Here.Length > 0 ? world.Options.Here : world.Options.Regions.Keys.First());
        return (here, world.Other(here), $"{world.AlloyDb.Place(world.Region(here))}/clusters/{marker?.Clusters.GetValueOrDefault(here) ?? world.Options.Cluster}");
    }

    // ---- everything, sealed, with another company

    private static async Task<JsonObject> SealedAsync(Elsewhere elsewhere, BackupOptions options, string address, string release, Action<string> say, CancellationToken ct)
    {
        var to = new List<(string Who, string Pem)>();
        if (Set(options.OwnerKey) is { Length: > 0 } owner) to.Add(("owner", owner));
        if (Set(options.CheckKey) is { Length: > 0 } check) to.Add(("check", check));
        if (!elsewhere.Ready || to.All((k) => k.Who != "owner")) throw new InvalidOperationException("There's nowhere to send it, or no key of a person's to lock it to: set Backup:Elsewhere and Backup:OwnerKey");
        var id = Stamp();
        say($"Sealing everything in the database, and sending it to {elsewhere.Where} as \"{id}\".");
        await using var from = SealedCopy.Open(address);
        var about = await SealedCopy.TakeAsync(from, id, release, to, options.PartBytes,
            (name, body, stop) => elsewhere.PutAsync($"{Copies}{id}/{name}", body, name == SealedAbout.File ? "application/json" : "application/octet-stream", stop), ct);
        // (the lock's what stops anybody who gets our key from getting rid of them all: without it they're only a copy)
        var until = await elsewhere.LockedUntilAsync($"{Copies}{id}/{SealedAbout.File}", ct);
        var locked = until >= DateTimeOffset.UtcNow.AddDays(options.Locked - 1);
        return new JsonObject
        {
            ["ok"] = locked, ["name"] = id, ["taken_at"] = CityWorld.Time(about.Taken), ["tables"] = about.Tables, ["rows"] = about.Rows, ["bytes"] = about.Bytes,
            ["words"] = $"{about.Tables} tables and {N(about.Rows)} rows are sealed and kept with {elsewhere.Where} (\"{id}\", {Mb(about.Bytes)})"
                + (locked ? $", locked until {until!.Value.UtcDateTime.ToString("d MMMM yyyy", CultureInfo.InvariantCulture)}." : $", but nothing stops them being deleted: that company's lock on the bucket isn't on, or is for less than {options.Locked} days."),
        };
    }

    private static async Task<IReadOnlyList<string>> KeptAsync(Elsewhere elsewhere, CancellationToken ct) =>
        [.. (await elsewhere.ListAsync(Copies, ct)).Where((k) => k.EndsWith($"/{SealedAbout.File}", StringComparison.Ordinal)).Select((k) => k[Copies.Length..^(SealedAbout.File.Length + 1)]).Order(StringComparer.Ordinal)];

    private static async Task<SealedAbout> AboutAsync(Elsewhere elsewhere, string id, CancellationToken ct) =>
        await elsewhere.GetAsync($"{Copies}{id}/{SealedAbout.File}", ct) is { } body && SealedAbout.From(System.Text.Encoding.UTF8.GetString(body)) is { Format: SealedAbout.Current } about
            ? about : throw new InvalidDataException($"There's no sealed copy called \"{id}\" that this version can read.");

    private static async Task<int> ListAsync(Elsewhere elsewhere, Action<string> say, CancellationToken ct)
    {
        var all = await KeptAsync(elsewhere, ct);
        foreach (var id in all)
        {
            var about = await AboutAsync(elsewhere, id, ct);
            say($"{id}  {CityWorld.Brisbane(about.Taken)}  {N(about.Rows)} rows  {Mb(about.Bytes)}  version {(about.Release.Length > 7 ? about.Release[..7] : about.Release)}");
        }
        say(all.Count == 0 ? $"There's nothing kept with {elsewhere.Where}." : $"{all.Count} kept with {elsewhere.Where}.");
        return 0;
    }

    /// <summary>One opened with whichever key we've been given, and put back into an empty database.</summary>
    private static async Task<(SealedAbout About, SealedLoaded Loaded)> LoadAsync(Elsewhere elsewhere, BackupOptions options, string into, Action<string> say, CancellationToken ct)
    {
        var id = options.Copy;
        if (id.Length == 0) id = await KeptAsync(elsewhere, ct) is [.., var newest] ? newest : throw new InvalidDataException($"There's nothing kept with {elsewhere.Where}.");
        var about = await AboutAsync(elsewhere, id, ct);
        var pem = Set(options.Key) is { Length: > 0 } text ? text : options.KeyFile.Length > 0 ? await File.ReadAllTextAsync(options.KeyFile, ct) : throw new InvalidDataException("There's no key to open it with: set Backup:Key, or Backup:KeyFile.");
        var key = Seal.Open(about, pem, Set(options.Passphrase)) ?? throw new InvalidDataException($"\"{id}\" isn't locked to that key: it's locked to {string.Join(" and ", about.Keys.Select((k) => $"{k.Who}'s ({k.Fingerprint[..12]}…)"))}.");
        say($"Opening \"{id}\" ({Mb(about.Bytes)}).");
        try
        {
            await using var opened = new OpeningStream(about, key, async (part, stop) => await elsewhere.GetAsync($"{Copies}{id}/{part.Name}", stop) ?? throw new InvalidDataException($"\"{part.Name}\" of \"{id}\" is missing."));
            return (about, await SealedCopy.LoadAsync(opened, into, say, ct));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    private static async Task<int> OpenAsync(Elsewhere elsewhere, BackupOptions options, string into, Action<string> say, CancellationToken ct)
    {
        var (about, loaded) = await LoadAsync(elsewhere, options, into, say, ct);
        say($"It's all back as it was at {CityWorld.Brisbane(about.Taken)}: {loaded.Tables} tables and {N(loaded.Rows)} rows, each the same as when it was sealed, in {Minutes(loaded.Seconds)}.");
        return 0;
    }

    // ---- put back, looked through, and done away with

    /// <summary>Google's newest, wherever it's kept, put back as a database of its own; what's done with it; and always done away with.</summary>
    private static async Task<JsonObject> LookThroughAsync(CityWorld world, BackupOptions options, string address, Func<JsonObject, string, int, Task<JsonObject>> look, CancellationToken ct)
    {
        var (here, there, of) = await WhereAsync(world, ct);
        var region = world.Region(world.Options.Copies ? there : here);
        // (one a job that stopped left behind)
        foreach (var left in (await world.AlloyDb.ClustersAsync(region, ct)).Select(Last).Where((c) => c.StartsWith(AlloyDb.Checking, StringComparison.Ordinal)).ToList())
            await world.AlloyDb.DoneWithAsync(region, left, world.Options.Pace.Copy, ct);
        var newest = await world.AlloyDb.NewestAsync(region, of, ct) ?? throw new InvalidDataException($"There's no backup of the database kept in {region}.");
        var name = $"{AlloyDb.Checking}{Stamp()}";
        world.Say($"Putting back \"{Last(newest)}\" as \"{name}\", to look through.");
        var began = Environment.TickCount64;
        JsonObject? how = null;
        try
        {
            var at = await world.AlloyDb.PutBackAsync(newest["name"]!.ToString(), region, name, options.Processors, world.Options.Pace.Copy, null, ct);
            var there_ = new NpgsqlConnectionStringBuilder(address) { Host = at.Split(':')[0] };
            if (at.Split(':') is [_, var port]) there_.Port = int.Parse(port, CultureInfo.InvariantCulture);
            await using (var up = await UpAsync(there_.ConnectionString, ct)) { }
            return how = await look(newest, there_.ConnectionString, (int)((Environment.TickCount64 - began) / 1000));
        }
        finally
        {
            try { await world.AlloyDb.DoneWithAsync(region, name, world.Options.Pace.Copy, CancellationToken.None); }
            catch (Exception e) when (e is CloudException or HttpRequestException)
            {
                var left = $"\"{name}\" couldn't be done away with afterwards, so it's costing us until it is: {e.Message.TrimEnd('.')}.";
                world.Say(left);
                // (so our team hears of it, and it's tried again: whatever's been left behind is done away with first)
                if (how is not null)
                {
                    how["ok"] = false;
                    how["words"] = $"{how["words"]} But {left}";
                }
            }
        }
    }

    private static async Task<NpgsqlConnection> UpAsync(string address, CancellationToken ct)
    {
        for (var until = Environment.TickCount64 + 180_000; ;)
        {
            var conn = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(address) { Pooling = false, GssEncryptionMode = GssEncryptionMode.Disable, Timeout = 5 }.ConnectionString);
            try
            {
                await conn.OpenAsync(ct);
                return conn;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException && Environment.TickCount64 < until)
            {
                await conn.DisposeAsync();
                await Task.Delay(1000, ct);
            }
        }
    }

    private static Task<JsonObject> RestoredAsync(CityWorld world, BackupOptions options, BackupRecord record, string address, CancellationToken ct) => LookThroughAsync(world, options, address, async (backup, at, seconds) =>
    {
        await using var back = new BackupRecord(at);
        var (it, now) = (await back.LookAsync(ct), await record.LookAsync(ct));
        var taken = AlloyDb.TakenAt(backup);
        var problems = Problems(it, now, taken);
        return new JsonObject
        {
            ["ok"] = problems.Count == 0, ["name"] = Last(backup), ["taken_at"] = CityWorld.Time(taken), ["rows"] = (long)(it["bids"] ?? 0) + (long)(it["listings"] ?? 0) + (long)(it["members"] ?? 0),
            ["bytes"] = long.TryParse(backup["sizeBytes"]?.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : null, ["facts"] = new JsonObject { ["back"] = seconds, ["it"] = it, ["now"] = now },
            ["words"] = problems.Count == 0
                ? $"\"{Last(backup)}\" was put back in {Minutes(seconds)}, and everything's in it: {N((long)it["members"]!)} members, {N((long)it["listings"]!)} listings and {N((long)it["bids"]!)} bids, up to {CityWorld.Brisbane(taken)}."
                : $"\"{Last(backup)}\" was put back in {Minutes(seconds)}, and it isn't right: {string.Join("; ", problems)}.",
        };
    }, ct);

    private static Task<JsonObject> OpenedAsync(CityWorld world, Elsewhere elsewhere, BackupOptions options, BackupRecord record, string address, CancellationToken ct) => LookThroughAsync(world, options, address, async (_, at, _) =>
    {
        // (a database of its own, on the machine that was put back: nothing of what's there is used)
        var into = new NpgsqlConnectionStringBuilder(at) { Database = $"opened_{Stamp().Replace('-', '_')}" }.ConnectionString;
        var (about, loaded) = await LoadAsync(elsewhere, options, into, world.Say, ct);
        await using var back = new BackupRecord(into);
        var problems = Problems(await back.LookAsync(ct), await record.LookAsync(ct), about.Taken);
        return new JsonObject
        {
            ["ok"] = problems.Count == 0, ["name"] = about.Id, ["taken_at"] = CityWorld.Time(about.Taken), ["tables"] = loaded.Tables, ["rows"] = loaded.Rows, ["bytes"] = about.Bytes, ["facts"] = new JsonObject { ["back"] = loaded.Seconds },
            ["words"] = problems.Count == 0
                ? $"The copy kept with {elsewhere.Where} (\"{about.Id}\") opened and was put back in {Minutes(loaded.Seconds)}: all {loaded.Tables} tables and {N(loaded.Rows)} rows, each the same as when it was sealed."
                : $"The copy kept with {elsewhere.Where} (\"{about.Id}\") was put back, and it isn't right: {string.Join("; ", problems)}.",
        };
    }, ct);

    private static string Minutes(int seconds) => seconds < 2 ? "a second" : seconds < 120 ? $"{seconds} seconds" : $"{seconds / 60} minutes";

    /// <summary>What's wrong with one that's been put back, held to what there is now: it's of when it says it is, and nearly everything there is now is in it.</summary>
    internal static IReadOnlyList<string> Problems(JsonObject it, JsonObject now, DateTimeOffset taken)
    {
        var problems = new List<string>();
        long A(JsonObject x, string what) => (long)(x[what] ?? 0);
        foreach (var (what, words) in ((string, string)[])[("members", "members"), ("listings", "listings"), ("bids", "bids"), ("sales", "sales")])
        {
            var (then, today) = (A(it, what), A(now, what));
            // (a day's worth more than that would be a day like no other)
            if (then < today * 0.8) problems.Add($"it has {N(then)} {words}, and there are {N(today)} now");
        }
        if (DateTimeOffset.TryParse(it["newest"]?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var newest) && newest < taken.AddMinutes(-30))
            problems.Add($"the newest thing in it is from {CityWorld.Brisbane(newest)}, long before it was taken");
        foreach (var what in (string[])["unbalanced", "unposted", "members_off"])
            if (A((JsonObject?)it["ledger"] ?? [], what) > A((JsonObject?)now["ledger"] ?? [], what)) problems.Add("its money doesn't add up");
        return [.. problems.Distinct(StringComparer.Ordinal)];
    }
}

/// <summary>Each of them, as it's written down in the database it's of; and that database (or one that's been put back) asked what's in it.</summary>
public sealed class BackupRecord(string address) : IAsyncDisposable
{
    private readonly NpgsqlDataSource db = SealedCopy.Open(address);

    public async Task<long> BeganAsync(string kind, CancellationToken ct)
    {
        await using var ask = db.CreateCommand("select backup_began($1)");
        ask.Parameters.Add(new NpgsqlParameter { Value = kind });
        return (long)(await ask.ExecuteScalarAsync(ct))!;
    }

    public async Task EndedAsync(long id, JsonObject p, CancellationToken ct)
    {
        await using var ask = db.CreateCommand("select backup_ended($1, $2)");
        ask.Parameters.Add(new NpgsqlParameter { Value = id });
        ask.Parameters.Add(Db.Json(p.ToJsonString()));
        await ask.ExecuteNonQueryAsync(ct);
    }

    public async Task<JsonObject> LookAsync(CancellationToken ct)
    {
        await using var ask = db.CreateCommand("select backup_look()::text");
        return (JsonObject)JsonNode.Parse((string)(await ask.ExecuteScalarAsync(ct))!)!;
    }

    public ValueTask DisposeAsync() => db.DisposeAsync();
}
