using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The weekly email (sendNewsletter() in src/lib/newsletter.ts), the marketplace's: new listings and ones closing soon,
/// queued for members who ticked "News and featured listings" and nobody else (queue_newsletter()); the sender adds
/// our details and the one-click unsubscribe (Spam Act). Due at the day and hour set in Admin → Newsletter, once a week
/// (settings "newsletter": enabled, weekday, hour, last_tag). The website's clock can run it too: one tag a week, and
/// the outbox's own dedupe, so it never goes twice. The agent model's newsletter stays the website's.
/// </summary>
public sealed class Newsletter(Db db, IOptions<SiteOptions> site)
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    // the day or hour it's set to, as the website compares it (a number, or the default when there's none)
    private static bool Is(JsonNode? set, int fallback, int actual) => set is null
        ? actual == fallback
        : set is JsonValue v && v.GetValueKind() == JsonValueKind.Number && Js.Double(v) == actual;

    private static List<JsonObject> Rows(JsonNode? n) => (n as JsonArray ?? []).OfType<JsonObject>().ToList();

    /// <summary>
    /// What goes in it now: up to 8 listings new this week, then the 6 closing soonest that aren't among them (the
    /// marketplace's own only), as newsletterDraft() picks them.
    /// </summary>
    private async Task<(List<JsonObject> Fresh, List<JsonObject> Ending)> ListsAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        var lists = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            with l as (select id, title, suburb, state, current_bid, start_price, bid_count, buy_now_price, ends_at, published_at, method, asking_price, price_type, near_offer
                       from lots where status = 'live' and fees->>'pay_mode' = 'direct')
            select jsonb_build_object(
              'fresh', (select coalesce(jsonb_agg(to_jsonb(f) order by f.published_at desc), '[]') from
                        (select * from l where published_at >= $1 order by published_at desc limit 8) f),
              'ending', (select coalesce(jsonb_agg(to_jsonb(e) order by e.ends_at), '[]') from
                         (select * from l where ends_at >= $2 order by ends_at limit 6) e))::text
            """, [now.AddDays(-7), now], ct) ?? "{}")!;
        var fresh = Rows(lists["fresh"]);
        var ids = fresh.Select((f) => Js.String(f["id"])).ToHashSet(StringComparer.Ordinal);
        return (fresh, Rows(lists["ending"]).Where((e) => !ids.Contains(Js.String(e["id"]))).ToList());
    }

    /// <summary>This week's, as it would go now (Admin → Newsletter's preview): its title and body.</summary>
    public async Task<(string Title, string Body)> DraftAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        var (fresh, ending) = await ListsAsync(now, ct);
        return (NewsletterWords.Title(fresh.Count), NewsletterWords.Body(fresh, ending, site.Value.SiteUrl));
    }

    /// <summary>Queues this week's newsletter if it's due (or now, with force). Safe to call every minute.</summary>
    public async Task<(int Queued, string? Reason)> SendAsync(DateTimeOffset now, bool force = false)
    {
        var state = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
            "select jsonb_build_object('newsletter', (select value from settings where key = 'newsletter'), 'market', platform_mode())::text") ?? "{}") as JsonObject ?? [];
        if (state["market"] is not JsonValue market || market.GetValueKind() != JsonValueKind.True) return (0, "The agent model's newsletter is the website's to send.");
        var s = state["newsletter"] as JsonObject ?? [];
        var tag = NewsletterWords.WeekTag(now);
        if (!force)
        {
            if (!Js.Truthy(s["enabled"])) return (0, "The weekly newsletter is switched off.");
            var b = TimeZoneInfo.ConvertTime(now, Brisbane);
            if (!Is(s["weekday"], 4, (int)b.DayOfWeek) || !Is(s["hour"], 17, b.Hour)) return (0, "Not due yet.");
            if (s["last_tag"] is JsonValue last && last.GetValueKind() == JsonValueKind.String && (string)last! == tag) return (0, "Already sent this week.");
        }

        var (fresh, ending) = await ListsAsync(now);
        if (fresh.Count == 0 && ending.Count == 0) return (0, "There are no live listings to send.");

        // a manual send gets its own tag, so it never collides with (or blocks) the weekly one
        var sendTag = force ? $"{tag}-{now.ToUnixTimeMilliseconds()}" : tag;
        int queued;
        try
        {
            queued = int.Parse(await db.ScalarAsync(Caller.Service, "select queue_newsletter($1, $2, $3, $4)::text",
                [NewsletterWords.Title(fresh.Count), NewsletterWords.Body(fresh, ending, site.Value.SiteUrl), "/auctions?sort=newest", $"newsletter:{sendTag}"]) ?? "0",
                System.Globalization.CultureInfo.InvariantCulture);
        }
        catch (PostgresException)
        {
            return (0, "Couldn't queue the newsletter.");
        }
        if (!force)
            await db.ScalarAsync(Caller.Service, "update settings set value = coalesce(value, '{}'::jsonb) || jsonb_build_object('last_tag', $1::text) where key = 'newsletter'", [tag]);
        return (queued, null);
    }
}
