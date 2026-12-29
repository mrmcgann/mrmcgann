using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Whether there's anything to read in Reviews &amp; advice, and whether the New Car Showroom is on and whose (migration 168):
/// every menu goes by it (/api/app/config's "reading" and "showroom"). Kept half a minute.
/// </summary>
public sealed class ReadingState(Db db, PublicCache cache)
{
    /// <summary>What's kept of the articles and the showroom, forgotten together when our team changes either.</summary>
    public const string Family = "reading";

    /// <summary>Showroom: { show: "ours" }, { show: "partner", name, url }, or null while it isn't shown.</summary>
    public sealed record Now(bool Reading, JsonObject? Showroom);

    public void Forget() => cache.ForgetAll(Family);

    public async Task<Now> NowAsync()
    {
        var json = await cache.GetAsync(cache.In(Family, "state"), TimeSpan.FromSeconds(30), () => db.ScalarAsync(Caller.Service,
            "select jsonb_build_object('reading', exists (select 1 from articles where status = 'live'), 'showroom', new_cars_state())::text"));
        var v = JsonNode.Parse(json ?? "{}")!;
        return new((bool?)v["reading"] ?? false, v["showroom"]?.DeepClone() as JsonObject);
    }
}
