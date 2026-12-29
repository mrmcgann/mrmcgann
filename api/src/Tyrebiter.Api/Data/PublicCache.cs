using System.Collections.Concurrent;
using Microsoft.Extensions.Caching.Memory;

namespace Tyrebiter.Api.Data;

/// <summary>
/// Public reads, cached in each server for a few seconds, and loaded once however many visitors ask at the same moment.
/// Fastly caches the same answers at the edge, so most visitors never reach a server, and a server rarely the database.
/// Each key loads on its own (no lock is shared between keys), so a load that reads another cached value (a listing reads
/// the partners and the settings; the ads and the legal documents read the settings) can never wait on itself: with
/// shared locks, two keys that happened to share one deadlocked it, and everything else that used it, for good.
/// </summary>
public sealed class PublicCache(IMemoryCache cache)
{
    /// <summary>The loads under way, one a key: whoever asks while one is running waits for its answer.</summary>
    private readonly ConcurrentDictionary<string, Lazy<Task<string?>>> loading = new(StringComparer.Ordinal);

    /// <summary>How many times each family of keys has been forgotten.</summary>
    private readonly ConcurrentDictionary<string, int> families = new(StringComparer.Ordinal);

    /// <summary>A key in a family (every page of the articles, say), all of them forgotten together by <see cref="ForgetAll"/>.</summary>
    public string In(string family, string key) => $"{family}:{families.GetValueOrDefault(family)}:{key}";

    public void ForgetAll(string family) => families.AddOrUpdate(family, 1, (_, n) => n + 1);

    /// <summary>Drops what's kept under a key, so the next read loads it again (after a change staff make, or a test's).</summary>
    public void Forget(string key) => cache.Remove(key);

    public async Task<string?> GetAsync(string key, TimeSpan life, Func<Task<string?>> load)
    {
        if (cache.TryGetValue(key, out string? hit)) return hit;
        var mine = new Lazy<Task<string?>>(() => LoadAsync(key, life, load), LazyThreadSafetyMode.ExecutionAndPublication);
        var flight = loading.GetOrAdd(key, mine);
        try
        {
            return await flight.Value;
        }
        finally
        {
            // the load this call started is done (or failed: the next read tries again)
            if (ReferenceEquals(flight, mine)) loading.TryRemove(KeyValuePair.Create(key, mine));
        }
    }

    private async Task<string?> LoadAsync(string key, TimeSpan life, Func<Task<string?>> load)
    {
        if (cache.TryGetValue(key, out string? hit)) return hit;
        var value = await load();
        cache.Set(key, value, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = life, Size = 1 });
        return value;
    }
}
