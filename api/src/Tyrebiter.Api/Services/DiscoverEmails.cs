using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Emails about a dealer (migration 148; register section 97), the reference site's email to buyers who watch a dealer's vehicle or
/// view it more than three times, in its Premium and Ultimate packages. The database decides who's due and what goes in
/// each (discover_due(): an hour after the watch or the 4th look, from 9 am to 8 pm on the member's own clock, at most
/// one a day and three a week; discover_pick(): the business, the listing, who it's sent for and up to 4 of its other
/// live listings, or why it shouldn't go); this writes each one's words (Words/Promotions.cs) and queues it
/// (queue_discover_email(): email only, once, counted for the business), or drops it (discover_skip()). The outbox's
/// sender adds the cards, our details and the one-click unsubscribe. The clock runs it every five minutes for as long as
/// it's given; the marketplace's only.
/// </summary>
public sealed class DiscoverEmails(Db db, IOptions<SiteOptions> site, ILogger<DiscoverEmails> log)
{
    /// <summary>
    /// Everyone due now, for as long as <paramref name="budget"/> allows: how many were looked at, sent, dropped (why in
    /// the database), left for later (the member's day already had one) and couldn't be worked out.
    /// </summary>
    public async Task<JsonObject> RunAsync(DateTimeOffset now, TimeSpan budget, CancellationToken ct = default)
    {
        var answer = new JsonObject { ["looked"] = 0, ["sent"] = 0, ["dropped"] = 0, ["later"] = 0, ["failed"] = 0 };
        if (await db.ScalarAsync(Caller.Service, "select platform_mode()::text", [], ct) != "true") return answer;
        var clock = Stopwatch.StartNew();
        int looked = 0, sent = 0, dropped = 0, later = 0, failed = 0;
        var done = new HashSet<long>();
        while (clock.Elapsed < budget)
        {
            var batch = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(discover_due($1, 100))::text", [now.ToUniversalTime()], ct) ?? "[]") as JsonArray ?? [])
                .Select((n) => long.TryParse(Js.String(n), out var id) ? id : 0).Where((id) => id > 0).ToList();
            // one left waiting (its member's day already had one) comes back: never twice in a run
            var due = batch.Where((id) => !done.Contains(id)).ToList();
            if (due.Count == 0) break;
            foreach (var id in due)
            {
                if (clock.Elapsed >= budget) break;
                done.Add(id);
                looked++;
                try
                {
                    var pick = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select discover_pick($1, $2, $3)::text",
                        [id, now.ToUniversalTime(), site.Value.PhotoBase], ct) ?? "null") as JsonObject;
                    if (pick is null) continue;
                    if (pick["skip"] is JsonNode skip)
                    {
                        await db.ScalarAsync(Caller.Service, "select discover_skip($1, $2, $3)::text", [id, Js.String(skip), now.ToUniversalTime()], ct);
                        dropped++;
                        continue;
                    }
                    var queued = await db.ScalarAsync(Caller.Service, "select queue_discover_email($1, $2, $3, $4, $5)::text",
                        [id, PromotionWords.Title(pick), PromotionWords.Body(pick), Db.Json(PromotionWords.Cards(pick).ToJsonString()), now.ToUniversalTime()], ct);
                    if (queued is not null) sent++;
                    else later++;
                }
                catch (PostgresException e)
                {
                    // never stuck on one: dropped, so it isn't tried again
                    log.LogError(e, "Couldn't work out an email about a business");
                    failed++;
                    try
                    {
                        await db.ScalarAsync(Caller.Service, "select discover_skip($1, 'failed', $2)::text", [id, now.ToUniversalTime()], ct);
                    }
                    catch (PostgresException)
                    {
                        // the next run looks again
                    }
                }
            }
            // that was everyone due
            if (batch.Count < 100) break;
        }
        answer["looked"] = looked;
        answer["sent"] = sent;
        answer["dropped"] = dropped;
        answer["later"] = later;
        answer["failed"] = failed;
        return answer;
    }
}
