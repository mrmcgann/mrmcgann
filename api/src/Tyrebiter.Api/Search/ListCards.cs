using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Search;

/// <summary>
/// The cards of listings in lists (PublicEndpoints.ListCard: only what a card shows, src/lib/cardFields.ts), each kept on its
/// own as the bytes it's sent as. The same listing is in the results of hundreds of searches, on the home page and beside
/// other listings, and is read from the database once. <see cref="LiveFeed"/> forgets one as soon as its listing's price,
/// words or anything a search goes by changes; the rest of a card (its photo, its business's logo) is at most a minute old.
/// </summary>
public sealed class ListCards(Db db, IMemoryCache cache, IOptions<SiteOptions> site, IOptions<LiveOptions> live)
{
    private readonly record struct Key(long Id);

    /// <summary>A card (null: there's no such listing to show), until when it's up to date, and when it was last forgotten.</summary>
    private sealed record Kept(byte[]? Card, long Until, long Forgotten = 0);

    private static readonly TimeSpan Spare = TimeSpan.FromMinutes(15);

    /// <summary>A minute while its listing's changes are being followed; a few seconds otherwise.</summary>
    private long LifeMs => live.Value.EveryMs switch { > 0 => 60_000, 0 => 0, _ => 5_000 };

    /// <summary>What a listing's card said may not be so any more: it's read again before it's used (and kept only for when it can't be).</summary>
    public void Forget(long id)
    {
        var last = cache.TryGetValue(new Key(id), out Kept? k) ? k!.Card : null;
        Keep(id, new Kept(last, 0, Environment.TickCount64), last is null ? TimeSpan.FromSeconds(30) : Spare);
    }

    /// <summary>Each listing's card, in the order asked; null for one that isn't there any more.</summary>
    public async Task<byte[]?[]> GetAsync(IReadOnlyList<long> ids)
    {
        var found = new byte[]?[ids.Count];
        var now = Environment.TickCount64;
        List<long>? missing = null;
        for (var i = 0; i < ids.Count; i++)
        {
            if (cache.TryGetValue(new Key(ids[i]), out Kept? k) && k!.Until > now) found[i] = k.Card;
            else (missing ??= []).Add(ids[i]);
        }
        if (missing is null) return found;
        Dictionary<long, byte[]?> read;
        try
        {
            read = await db.ReadAsync(Caller.Anon, $"select l.id, {PublicEndpoints.ListCard("l")}::text from lots l where l.id = any($2) and l.status not in ('draft', 'cancelled')",
                [site.Value.PhotoBase, missing.ToArray()], static async (r) =>
                {
                    var rows = new Dictionary<long, byte[]?>();
                    while (await r.ReadAsync()) rows[r.GetInt64(0)] = r.GetFieldValue<byte[]>(1);
                    return rows;
                });
        }
        catch (DbBusyException)
        {
            // the last ones there were beat no page at all; one there never was is left out
            read = [];
            foreach (var id in missing) if (cache.TryGetValue(new Key(id), out Kept? k) && k!.Card is not null) read[id] = k.Card;
            if (read.Count == 0 && missing.Count == ids.Count) throw;
            for (var i = 0; i < ids.Count; i++) found[i] ??= read.GetValueOrDefault(ids[i]);
            return found;
        }
        foreach (var id in missing)
        {
            // changed while it was being read, or a moment ago (a read copy may still have it as it was): again shortly
            var forgotten = cache.TryGetValue(new Key(id), out Kept? k) ? k!.Forgotten : 0;
            var lately = forgotten > 0 && Environment.TickCount64 - forgotten < 5_000;
            Keep(id, new Kept(read.GetValueOrDefault(id), now + (lately ? Math.Min(LifeMs, 2_000) : LifeMs), lately ? forgotten : 0), Spare);
        }
        for (var i = 0; i < ids.Count; i++) found[i] ??= read.GetValueOrDefault(ids[i]);
        return found;
    }

    private void Keep(long id, Kept kept, TimeSpan life) =>
        cache.Set(new Key(id), kept, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = life, Size = 200 + (kept.Card?.Length ?? 0) });
}
