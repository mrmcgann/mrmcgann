using Microsoft.Extensions.Caching.Memory;

namespace Tyrebiter.Api.Data;

/// <summary>
/// Public reads, cached in each server for a few seconds, and loaded once however many visitors ask at the same moment.
/// Fastly caches the same answers at the edge, so most visitors never reach a server, and a server rarely the database.
/// </summary>
public sealed class PublicCache(IMemoryCache cache)
{
    private readonly SemaphoreSlim[] gates = Enumerable.Range(0, 64).Select(_ => new SemaphoreSlim(1, 1)).ToArray();

    /// <summary>Drops what's kept under a key, so the next read loads it again (after a change staff make, or a test's).</summary>
    public void Forget(string key) => cache.Remove(key);

    public async Task<string?> GetAsync(string key, TimeSpan life, Func<Task<string?>> load)
    {
        if (cache.TryGetValue(key, out string? hit)) return hit;
        var gate = gates[(key.GetHashCode(StringComparison.Ordinal) & 0x7fffffff) % gates.Length];
        await gate.WaitAsync();
        try
        {
            if (cache.TryGetValue(key, out hit)) return hit;
            var value = await load();
            cache.Set(key, value, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = life, Size = 1 });
            return value;
        }
        finally
        {
            gate.Release();
        }
    }
}
