using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Listings you might like by email (migration 135; register section 84), the way the reference site sends its active buyers vehicle
/// recommendation emails: similar listings in the same locations as what they've been looking at. The database decides
/// who's due and what goes in each (suggest_emails_due(), suggest_email_pick(): only members who ticked for it, the Spam
/// Act's express consent; Saturday from 9 am on their own clock, at most once a week, while they're active; up to 6
/// listings new since the last one, the home page's rules, the first of them a business's paid place when one of its
/// listings is among the member's matches (migration 148), marked Sponsored); this writes each one's words
/// (Words/SuggestEmails.cs) and queues it (queue_suggest_email()), and the outbox's sender adds the cards, our details and
/// the one-click unsubscribe. Fewer than 3 new ones and nothing is sent that week (suggest_email_skip()). The clock runs
/// it every five minutes for as long as it's given; the marketplace's only.
/// </summary>
public sealed class SuggestEmails(Db db, IOptions<SiteOptions> site, ILogger<SuggestEmails> log)
{
    /// <summary>
    /// Everyone due now, for as long as <paramref name="budget"/> allows: how many were looked at, sent one, had too few
    /// new listings for one, and couldn't be worked out (each looked at, so not again until next Saturday).
    /// </summary>
    public async Task<JsonObject> RunAsync(DateTimeOffset now, TimeSpan budget, CancellationToken ct = default)
    {
        var answer = new JsonObject { ["looked"] = 0, ["sent"] = 0, ["thin"] = 0, ["failed"] = 0 };
        if (await db.ScalarAsync(Caller.Service, "select platform_mode()::text", [], ct) != "true") return answer;
        var clock = Stopwatch.StartNew();
        int looked = 0, sent = 0, thin = 0, failed = 0;
        var done = new HashSet<Guid>();
        while (clock.Elapsed < budget)
        {
            var batch = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(suggest_emails_due($1, 100))::text", [now.ToUniversalTime()], ct) ?? "[]") as JsonArray ?? [])
                .Select((n) => Guid.TryParse(Js.String(n), out var g) ? g : Guid.Empty).Where((g) => g != Guid.Empty).ToList();
            // one that couldn't be marked looked at comes back: never twice in a run
            var due = batch.Where((g) => !done.Contains(g)).ToList();
            if (due.Count == 0) break;
            foreach (var user in due)
            {
                if (clock.Elapsed >= budget) break;
                done.Add(user);
                looked++;
                try
                {
                    var lots = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select suggest_email_pick($1, $2, $3)::text",
                        [user, now.ToUniversalTime(), site.Value.PhotoBase], ct) ?? "[]") as JsonArray ?? []).OfType<JsonObject>().ToList();
                    if (lots.Count < SuggestEmailWords.Limits.Least)
                    {
                        await db.ScalarAsync(Caller.Service, "select suggest_email_skip($1, $2)::text", [user, now.ToUniversalTime()], ct);
                        thin++;
                        continue;
                    }
                    var id = await db.ScalarAsync(Caller.Service, "select queue_suggest_email($1, $2, $3, $4, $5)::text",
                        [user, SuggestEmailWords.Title(lots), SuggestEmailWords.Body(lots), Db.Json(SuggestEmailWords.Cards(lots).ToJsonString()), now.ToUniversalTime()], ct);
                    if (id is not null)
                    {
                        sent++;
                        // a business's first place (migration 148): counted for it, never who got it
                        foreach (var store in lots.Where((l) => l["sponsored"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.True)
                                     .Select((l) => long.TryParse(Js.String(l["store"]), out var s) ? s : 0).Where((s) => s > 0).Distinct())
                            await db.ScalarAsync(Caller.Service, "select promotion_counted($1, 'first', $2)::text", [store, now.ToUniversalTime()], ct);
                    }
                }
                catch (PostgresException e)
                {
                    // never stuck on one member: looked at, so not again until next Saturday
                    log.LogError(e, "Couldn't work out a member's Listings you might like email");
                    failed++;
                    try
                    {
                        await db.ScalarAsync(Caller.Service, "select suggest_email_skip($1, $2)::text", [user, now.ToUniversalTime()], ct);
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
        answer["thin"] = thin;
        answer["failed"] = failed;
        return answer;
    }
}
