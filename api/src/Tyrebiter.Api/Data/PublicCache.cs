using System.Collections.Concurrent;
using Microsoft.Extensions.Caching.Memory;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>
/// Public reads, cached in each server for a few seconds, and loaded once however many visitors ask at the same moment.
/// Fastly caches the same answers at the edge, so most visitors never reach a server, and a server rarely the database.
/// Each key loads on its own (no lock is shared between keys), so a load that reads another cached value (a listing reads
/// the partners and the settings; the ads and the legal documents read the settings) can never wait on itself: with
/// shared locks, two keys that happened to share one deadlocked it, and everything else that used it, for good.
/// <para>
/// What's kept is counted in bytes (the server gives the cache so many megabytes: Cache:Megabytes). An answer that's out
/// of date is still kept a while, and served if the database can't be reached or is too busy to give a new one, or hasn't
/// in the time anyone would wait (the new one's kept for whoever asks next, whenever it comes): a price a minute old on a
/// page that loads beats no page. Whoever's given one is told how old it is (<see cref="OldCopy"/>).
/// </para>
/// </summary>
public sealed class PublicCache(IMemoryCache cache)
{
    /// <summary>How long an answer that's out of date is kept for when there's no getting a new one.</summary>
    private static readonly TimeSpan Spare = TimeSpan.FromHours(2);

    /// <summary>How long a new one's waited for while there's an old one to give.</summary>
    private const int SoonMs = 700;

    /// <summary>How long after something's forgotten it's read from the database itself, never from a copy that may be a moment behind.</summary>
    private const long ChangedMs = 5_000;

    /// <summary>How far past its time an answer is before whoever's given it is told: what a slow moment makes late isn't old.</summary>
    private const long LateMs = 5_000;

    /// <summary>An answer (text or bytes; null: there's nothing there), until when it's up to date, and when it was so.</summary>
    private sealed record Kept(object? Value, long Until, long From);

    /// <summary>One load, and when it began.</summary>
    private sealed class Flight(Func<Task<Kept>> load)
    {
        public Lazy<Task<Kept>> Load { get; } = new(load, LazyThreadSafetyMode.ExecutionAndPublication);

        public long Began { get; } = Environment.TickCount64;
    }

    /// <summary>The loads under way, one a key: whoever asks while one is running waits for its answer.</summary>
    private readonly ConcurrentDictionary<string, Flight> loading = new(StringComparer.Ordinal);

    /// <summary>How many times each family of keys has been forgotten.</summary>
    private readonly ConcurrentDictionary<string, int> families = new(StringComparer.Ordinal);

    /// <summary>What's been forgotten lately (a key or a family), and when.</summary>
    private readonly ConcurrentDictionary<string, long> changed = new(StringComparer.Ordinal);

    /// <summary>A key in a family (every page of the articles, say), all of them forgotten together by <see cref="ForgetAll"/>.</summary>
    public string In(string family, string key) => $"{family}:{families.GetValueOrDefault(family)}:{key}";

    public void ForgetAll(string family)
    {
        Changed(family);
        families.AddOrUpdate(family, 1, (_, n) => n + 1);
    }

    /// <summary>Drops what's kept under a key, so the next read loads it again (after a change staff make, or a test's).</summary>
    public void Forget(string key)
    {
        Changed(key);
        cache.Remove(key);
    }

    public async Task<string?> GetAsync(string key, TimeSpan life, Func<Task<string?>> load) =>
        (string?)await KeptAsync(key, life, async () => await load());

    /// <summary>The same for an answer kept as the bytes it's sent as.</summary>
    public async Task<byte[]?> GetBytesAsync(string key, TimeSpan life, Func<Task<byte[]?>> load) =>
        (byte[]?)await KeptAsync(key, life, async () => await load());

    private async Task<object?> KeptAsync(string key, TimeSpan life, Func<Task<object?>> load)
    {
        if (cache.TryGetValue(key, out Kept? hit) && hit!.Until > Environment.TickCount64) return Given(hit, life);
        var flight = loading.GetOrAdd(key, (k) => new Flight(() => RunAsync(k, life, load)));
        var task = flight.Load.Value;
        if (hit is null || task.IsCompleted) return Given(await task, life);
        // there's an old one, so nobody waits long for the new: the time's from when the load began, whoever began it
        var left = SoonMs - (Environment.TickCount64 - flight.Began);
        if (left > 0) await ((Task)task).WaitAsync(TimeSpan.FromMilliseconds(left)).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        if (task.IsCompleted) return Given(await task, life);
        // (if it fails after all, somebody's seen that it did)
        _ = task.ContinueWith(static (t) => t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        return Given(hit, life);
    }

    /// <summary>The answer, and how old it is if that's older than it should ever be.</summary>
    private static object? Given(Kept kept, TimeSpan life)
    {
        var age = Environment.TickCount64 - kept.From;
        if (age > (long)life.TotalMilliseconds + LateMs) OldCopy.Given(age);
        return kept.Value;
    }

    private async Task<Kept> RunAsync(string key, TimeSpan life, Func<Task<object?>> load)
    {
        try
        {
            return await LoadAsync(key, life, load);
        }
        finally
        {
            // done (or it failed: the next read tries again)
            loading.TryRemove(key, out _);
        }
    }

    private async Task<Kept> LoadAsync(string key, TimeSpan life, Func<Task<object?>> load)
    {
        if (cache.TryGetValue(key, out Kept? hit) && hit!.Until > Environment.TickCount64) return hit;
        Kept now;
        // (what's old in the answer being made goes with it, not with whoever happened to ask first)
        using var old = OldCopy.Making();
        try
        {
            using var fresh = JustChanged(key) ? DbPools.AsChanged() : null;
            var value = await load();
            now = new Kept(value, Environment.TickCount64 + (long)life.TotalMilliseconds, Environment.TickCount64 - old.Ms);
        }
        catch (DbBusyException) when (hit is not null)
        {
            // the last answer a little longer, and nobody asks again for a moment
            now = hit with { Until = Environment.TickCount64 + 2_000 };
            Keep(key, now, Spare);
            return now;
        }
        Keep(key, now, life + Spare);
        return now;
    }

    private void Keep(string key, Kept kept, TimeSpan life) => cache.Set(key, kept, new MemoryCacheEntryOptions
    {
        AbsoluteExpirationRelativeToNow = life,
        Size = 200 + 2 * key.Length + kept.Value switch { string s => 2L * s.Length, byte[] b => b.Length, _ => 0 },
    });

    private void Changed(string what)
    {
        var now = Environment.TickCount64;
        if (changed.Count > 2_000)
            foreach (var (k, at) in changed)
                if (now - at > ChangedMs) changed.TryRemove(k, out _);
        changed[what] = now;
    }

    private bool JustChanged(string key)
    {
        if (changed.IsEmpty) return false;
        var now = Environment.TickCount64;
        if (changed.TryGetValue(key, out var at) && now - at < ChangedMs) return true;
        var family = key.IndexOf(':');
        return family > 0 && changed.TryGetValue(key[..family], out at) && now - at < ChangedMs;
    }
}
