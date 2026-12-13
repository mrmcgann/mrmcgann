using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The partners shown on the site (getPartnersCached() in src/lib/cache.ts): the active ones, sample partners only in
/// test mode, in their order; read as the public reads them and kept for five minutes.
/// </summary>
public sealed class Partners(Db db, PublicCache cache, IOptions<SiteOptions> site)
{
    /// <summary>revalidateTag("partners"): the next read loads them again.</summary>
    public void Forget() => cache.Forget("partners");

    public async Task<JsonArray> ActiveAsync()
    {
        var json = await cache.GetAsync("partners", TimeSpan.FromMinutes(5), () => db.ScalarAsync(Caller.Anon, """
            select coalesce(jsonb_agg(to_jsonb(p) order by p.sort, p.name), '[]')::text from partners p where p.active and ($1 or not p.sample)
            """, [site.Value.TestMode]));
        return JsonNode.Parse(json ?? "[]")!.AsArray();
    }
}
