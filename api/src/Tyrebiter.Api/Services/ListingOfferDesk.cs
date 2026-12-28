using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Services;

/// <summary>
/// What the clock does for special and finance offers (migration 163): the business reminded three days before one's last day
/// (listing_offers_remind(), from 9 am on its own clock), and, once a day, what was taken away 2 years ago gone with the
/// pictures nothing has any more (listing_offers_prune()).
/// </summary>
public sealed class ListingOfferDesk(Db db, IMediaStore media, ILogger<ListingOfferDesk> log)
{
    public async Task<int> RemindAsync(DateTimeOffset now) =>
        int.TryParse(await db.ScalarAsync(Caller.Service, "select listing_offers_remind($1)::text", [now.ToUniversalTime()]), out var n) ? n : 0;

    public async Task<int> PruneAsync()
    {
        var answer = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select listing_offers_prune()::text") ?? "{}");
        string[] gone = [.. (answer?["pictures"] as JsonArray ?? []).Select((p) => (string?)p).OfType<string>()];
        if (gone.Length > 0)
        {
            await media.DeleteAsync(StoreEndpoints.ImageFolder, gone);
            log.LogInformation("Took away {Count} offers' pictures", gone.Length);
        }
        return answer?["offers"]?.GetValue<int>() ?? 0;
    }
}
