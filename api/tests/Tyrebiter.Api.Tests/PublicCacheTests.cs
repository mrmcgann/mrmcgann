using Microsoft.Extensions.Caching.Memory;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The public cache: a value is loaded once however many ask at the same moment, a failed load is tried again next time,
/// and a load that reads another cached value never waits on itself, whatever the keys (a listing reads the partners and
/// the settings while it loads). With locks shared between keys, two keys that happened to share one hung for good.
/// </summary>
public sealed class PublicCacheTests
{
    private static PublicCache Make() => new(new MemoryCache(new MemoryCacheOptions { SizeLimit = 50_000 }));

    [Fact]
    public async Task ALoadThatReadsAnotherCachedValueNeverWaitsOnItself()
    {
        var cache = Make();
        // many pairs of keys, each loading the other inside its own load, so two that would share a lock are among them
        // (with 64 locks shared between keys, 500 pairs all getting through by chance is 1 in 2,500)
        var all = Enumerable.Range(0, 500).Select(async (n) =>
            await cache.GetAsync($"lot:{n}", TimeSpan.FromMinutes(1), async () =>
                $"{n}:{await cache.GetAsync($"partners:{n}", TimeSpan.FromMinutes(1), () => Task.FromResult<string?>("p"))}"));
        var answers = await Task.WhenAll(all).WaitAsync(TimeSpan.FromSeconds(20));
        Assert.Equal(Enumerable.Range(0, 500).Select((n) => $"{n}:p"), answers);
    }

    [Fact]
    public async Task OneLoadForEveryoneAskingAtOnceAndAFailureIsTriedAgain()
    {
        var cache = Make();
        var loads = 0;
        var gate = new TaskCompletionSource();
        async Task<string?> Load()
        {
            Interlocked.Increment(ref loads);
            await gate.Task;
            return "home";
        }
        var asking = Enumerable.Range(0, 20).Select((_) => cache.GetAsync("home", TimeSpan.FromMinutes(1), Load)).ToList();
        gate.SetResult();
        Assert.All(await Task.WhenAll(asking), (a) => Assert.Equal("home", a));
        Assert.Equal(1, loads);
        Assert.Equal("home", await cache.GetAsync("home", TimeSpan.FromMinutes(1), () => throw new InvalidOperationException("kept, so not loaded")));

        // a load that fails fails for its own callers only, and the next read loads it again
        await Assert.ThrowsAsync<InvalidOperationException>(() => cache.GetAsync("ads", TimeSpan.FromMinutes(1), () => throw new InvalidOperationException("down")));
        Assert.Equal("ads", await cache.GetAsync("ads", TimeSpan.FromMinutes(1), () => Task.FromResult<string?>("ads")));

        // forgotten, it's loaded again
        cache.Forget("home");
        Assert.Equal("again", await cache.GetAsync("home", TimeSpan.FromMinutes(1), () => Task.FromResult<string?>("again")));
    }
}
