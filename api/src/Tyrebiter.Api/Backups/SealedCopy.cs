using System.Buffers.Binary;
using System.Data;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Backups;

/// <summary>How one that's been opened came out.</summary>
public sealed record SealedLoaded(int Tables, long Rows, int Seconds);

/// <summary>
/// Everything in the database as one sealed copy that needs nothing of Google's to open: what the tables were, every row as text, how many there were
/// and a sum of them all, and where each counter had got to. It's put back by this image: the database made as it was then (the same migrations), each
/// table filled and held to its own sum, and then brought up to date. The shape of it, for whoever ever has to read one without this: compressed
/// (gzip), then frames of one letter, four bytes of length and what they hold: H what's in it (JSON), T a table's name and columns (JSON), D some of its
/// rows (PostgreSQL's own COPY, as text), E how many and their sum (JSON), Z the end.
/// </summary>
public static class SealedCopy
{
    private sealed record Header(DateTimeOffset Taken, string Release, IReadOnlyList<string> Migrations, IReadOnlyList<DbTable> Tables, IReadOnlyList<Place> Sequences);
    private sealed record Place(string Name, long Last, bool Called);
    private sealed record Of(string Key, IReadOnlyList<string> Columns);
    private sealed record Sum(long Rows, string Hash);

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);
    private const int Most = 64 << 20;

    /// <summary>
    /// Reads all of it in one moment, without holding anybody up, and sends it as it goes: <paramref name="put"/> keeps each part, and last of all what's
    /// said of it.
    /// </summary>
    public static async Task<SealedAbout> TakeAsync(NpgsqlDataSource from, string id, string release, IReadOnlyList<(string Who, string Pem)> to, int partBytes,
        Func<string, ReadOnlyMemory<byte>, CancellationToken, Task> put, CancellationToken ct)
    {
        await using var src = await from.OpenConnectionAsync(ct);
        await Migrator.ExecAsync(src, DataMove.Settings, ct);
        await using var tx = await src.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        await Migrator.ExecAsync(src, "set transaction read only", ct, tx);
        var shape = await DataMove.ShapeAsync(src, tx, ct);
        var had = shape.Migrations ?? throw new DatabaseJobException("This database has no record of its migrations, so a copy of it couldn't be put back: none was taken.");
        // (what's kept and in which order, as when everything's moved: counters that start again empty are left out)
        var plan = MovePlan.Make(shape, shape, had).Plan!;
        var taken = await Migrator.ScalarAsync<DateTime>(src, "select now()", ct, tx);
        var places = new List<Place>();
        foreach (var seq in plan.Sequences) { var (name, last, called) = await DataMove.PlaceAsync(src, tx, seq, ct); places.Add(new Place(name, last, called)); }

        var key = RandomNumberGenerator.GetBytes(32);
        var parts = new List<SealedPart>();
        var rows = 0L;
        try
        {
            await using var sealing = new SealingStream(id, key, partBytes, async (n, body, stop) =>
            {
                var part = new SealedPart($"part-{n.ToString("00000", CultureInfo.InvariantCulture)}", body.Length, Convert.ToHexStringLower(SHA256.HashData(body.Span)));
                await put(part.Name, body, stop);
                parts.Add(part);
            });
            await using (var zip = new GZipStream(sealing, CompressionLevel.Fastest, leaveOpen: true))
            {
                await SayAsync(zip, 'H', new Header(taken, release, had, [.. shape.Tables.Select((t) => t with { Triggers = [], Parents = [] })], places), ct);
                var chars = new char[1 << 15];
                var bytes = new byte[Encoding.UTF8.GetMaxByteCount(chars.Length) + 8];
                foreach (var t in plan.Order)
                {
                    var columns = plan.Columns[t.Key];
                    await SayAsync(zip, 'T', new Of(t.Key, columns), ct);
                    using (var text = await src.BeginTextExportAsync($"copy (select {string.Join(", ", columns.Select(DataMove.Quote))} from {t.Sql}) to stdout", ct))
                    {
                        // (a character can be cut in two by where one lot of reading ends)
                        var into = Encoding.UTF8.GetEncoder();
                        for (int n; (n = await text.ReadAsync(chars, ct)) > 0;) await FrameAsync(zip, 'D', bytes.AsMemory(0, into.GetBytes(chars.AsSpan(0, n), bytes, flush: false)), ct);
                        if (into.GetBytes([], bytes, flush: true) is > 0 and var left) await FrameAsync(zip, 'D', bytes.AsMemory(0, left), ct);
                    }
                    var (count, sum) = await DataMove.CountAsync(src, tx, t, columns, ct);
                    await SayAsync(zip, 'E', new Sum(count, sum), ct);
                    rows += count;
                }
                await FrameAsync(zip, 'Z', ReadOnlyMemory<byte>.Empty, ct);
            }
            await sealing.FinishAsync(ct);
            var about = new SealedAbout(SealedAbout.Current, id, taken, release, had.Max(StringComparer.Ordinal)!, plan.Order.Count, rows, Seal.Size, [.. to.Select((x) => Seal.Lock(x.Who, x.Pem, key))], parts);
            await put(SealedAbout.File, Encoding.UTF8.GetBytes(about.Json()), ct);
            return about;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    /// <summary>
    /// Puts one back into a database that has nothing in it yet (it's made if it isn't there): all of it, each table just as it was, or none of it. Then
    /// it's brought up to date with this image.
    /// </summary>
    public static async Task<SealedLoaded> LoadAsync(Stream opened, string address, Action<string> say, CancellationToken ct)
    {
        var began = Environment.TickCount64;
        await using var zip = new GZipStream(opened, CompressionMode.Decompress);
        var header = await NextAsync(zip, 'H', ct) is var (_, first) ? JsonSerializer.Deserialize<Header>(first, Web)! : throw new InvalidDataException("There's nothing in it.");
        var had = header.Migrations.ToHashSet(StringComparer.Ordinal);
        if (header.Migrations.Where((v) => Migrator.All.All((m) => m.Version != v)).Order(StringComparer.Ordinal).ToList() is { Count: > 0 } newer)
            throw new DatabaseJobException($"The copy's from a newer version than this one (it had {newer[^1]}): open it with that version, {header.Release}, or one since.");
        await using (var look = await Migrator.OpenOrMakeAsync(address, say, ct))
            if (await Migrator.ScalarAsync<bool>(look, "select to_regclass('supabase_migrations.schema_migrations') is not null", ct))
                throw new DatabaseJobException("There's something in that database already, and a copy's only ever put into an empty one: nothing was changed.");
        say($"The copy's of {CityWorld.Brisbane(header.Taken)}. Making the database as it was then.");
        await Migrator.RunAsync(address, (_) => { }, migrations: [.. Migrator.All.Where((m) => had.Contains(m.Version))], ct: ct);

        await using var source = Open(address);
        await using var dst = await source.OpenConnectionAsync(ct);
        await Migrator.ExecAsync(dst, DataMove.Settings, ct);
        await using var tx = await dst.BeginTransactionAsync(ct);
        var shape = await DataMove.ShapeAsync(dst, tx, ct);
        // (somebody's own, made by hand and never by a migration: nothing of ours needs it, and it's no reason to put none of the rest back)
        var ours = shape.Tables.Select((t) => t.Key).ToHashSet(StringComparer.Ordinal);
        var theirs = header.Tables.Where((t) => !ours.Contains(t.Key)).Select((t) => t.Key).ToHashSet(StringComparer.Ordinal);
        if (theirs.Count > 0) say($"{string.Join(", ", theirs)}: no migration made {(theirs.Count == 1 ? "it" : "them")}, so {(theirs.Count == 1 ? "it isn't" : "they aren't")} put back.");
        var places = header.Sequences.Where((s) => shape.Sequences.Contains(s.Name)).ToList();
        var (plan, problems) = MovePlan.Make(new DbShape([.. header.Tables.Where((t) => ours.Contains(t.Key))], [.. places.Select((s) => s.Name)], header.Migrations), shape, had, "in the copy");
        if (plan is null) throw new DatabaseJobException($"The database it was made for isn't as this version makes it: {string.Join(" ", problems.Take(5))}");
        await DataMove.EmptyAsync(dst, tx, plan, ct);
        var (sums, rows) = (new Dictionary<string, Sum>(StringComparer.Ordinal), 0L);
        var chars = new char[1 << 18];
        for (; ; )
        {
            var (kind, body) = await NextAsync(zip, null, ct);
            if (kind == 'Z') break;
            var of = kind == 'T' ? JsonSerializer.Deserialize<Of>(body, Web)! : throw new InvalidDataException($"A table was expected, not \"{kind}\".");
            if (theirs.Contains(of.Key))
            {
                do (kind, body) = await NextAsync(zip, null, ct); while (kind == 'D');
                continue;
            }
            var t = plan.Order.FirstOrDefault((x) => x.Key == of.Key) ?? throw new InvalidDataException($"{of.Key} isn't one of this database's tables.");
            var into = await dst.BeginTextImportAsync($"copy {t.Sql} ({string.Join(", ", of.Columns.Select(DataMove.Quote))}) from stdin", ct);
            var (from, whole) = (Encoding.UTF8.GetDecoder(), false);
            try
            {
                for (; ; )
                {
                    (kind, body) = await NextAsync(zip, null, ct);
                    if (kind != 'D') break;
                    var rest = body.AsMemory();
                    while (rest.Length > 0)
                    {
                        from.Convert(rest.Span, chars, flush: false, out var used, out var n, out _);
                        await into.WriteAsync(chars.AsMemory(0, n), ct);
                        rest = rest[used..];
                    }
                }
                whole = true;
            }
            finally
            {
                // (with only some of it sent, the database's complaint of half a row, or of being told to forget it, would be all that's heard, and
                // not what's wrong)
                if (whole) await into.DisposeAsync();
                else await ForgetAsync(into);
            }
            sums[of.Key] = kind == 'E' ? JsonSerializer.Deserialize<Sum>(body, Web)! : throw new InvalidDataException($"{of.Key} was cut short.");
        }
        await DataMove.FilledAsync(dst, tx, plan, places.Select((s) => (s.Name, s.Last, s.Called)), ct);
        // each held to its own sum before any of it's kept
        foreach (var t in plan.Order)
        {
            var (count, sum) = await DataMove.CountAsync(dst, tx, t, plan.Columns[t.Key], ct);
            if (!sums.TryGetValue(t.Key, out var was)) throw new InvalidDataException($"{t.Key} isn't in the copy.");
            if (was.Rows != count || was.Hash != sum) throw new InvalidDataException($"{t.Key} didn't come out as it went in: {count} rows, and there were {was.Rows}.");
            rows += count;
        }
        await tx.CommitAsync(ct);
        await Migrator.RunAsync(address, say, ct: ct);
        return new SealedLoaded(plan.Order.Count, rows, (int)((Environment.TickCount64 - began) / 1000));
    }

    private static async Task ForgetAsync(NpgsqlCopyTextWriter into)
    {
        try { await into.CancelAsync(); }
        catch (Exception e) when (e is NpgsqlException or ObjectDisposedException or IOException) { /* it's gone with the connection */ }
    }

    internal static NpgsqlDataSource Open(string address) => new NpgsqlDataSourceBuilder(new NpgsqlConnectionStringBuilder(address)
    {
        Pooling = false, GssEncryptionMode = GssEncryptionMode.Disable, CommandTimeout = 0, ApplicationName = "tyrebiter-backup",
    }.ConnectionString).Build();

    // ---- frames

    private static Task SayAsync<T>(Stream to, char kind, T what, CancellationToken ct) => FrameAsync(to, kind, JsonSerializer.SerializeToUtf8Bytes(what, Web), ct);

    private static async Task FrameAsync(Stream to, char kind, ReadOnlyMemory<byte> body, CancellationToken ct)
    {
        var head = new byte[5];
        head[0] = (byte)kind;
        BinaryPrimitives.WriteInt32BigEndian(head.AsSpan(1), body.Length);
        await to.WriteAsync(head, ct);
        await to.WriteAsync(body, ct);
    }

    private static async Task<(char Kind, byte[] Body)> NextAsync(Stream from, char? expected, CancellationToken ct)
    {
        var head = new byte[5];
        try
        {
            await from.ReadExactlyAsync(head, ct);
            var (kind, length) = ((char)head[0], BinaryPrimitives.ReadInt32BigEndian(head.AsSpan(1)));
            if (length is < 0 or > Most || (expected is { } e && kind != e)) throw new InvalidDataException("It isn't one of our copies.");
            var body = new byte[length];
            await from.ReadExactlyAsync(body, ct);
            return (kind, body);
        }
        catch (EndOfStreamException e)
        {
            throw new InvalidDataException("The copy was cut short.", e);
        }
    }
}
