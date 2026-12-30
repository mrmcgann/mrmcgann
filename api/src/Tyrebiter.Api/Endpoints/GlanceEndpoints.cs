using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// What a member needs at a glance, in one answer: the watch app's first page and the list on a watch face, and what the
/// phone says when it's asked how their bids or their listings are going (docs/legal-basis.md section 128). Everything in
/// it is asked for as the member, by the functions the website's pages use, so there's nothing here they couldn't read there.
/// </summary>
public static class GlanceEndpoints
{
    /// <summary>What it carries at most: the listings they watch or have bid on, closing soonest; the questions waiting
    /// for their answer; and their latest alerts.</summary>
    internal const int Listings = 30, Questions = 20, Alerts = 12;

    public static void MapGlanceEndpoints(this IEndpointRouteBuilder app) => app.MapGet("/api/glance", Glance).RequireRateLimiting("poll");

    /// <summary>
    /// GET: who's logged in and what's left before they can bid (<c>stop</c>), how many alerts they haven't read, the
    /// listings they watch or have bid on that are still open, closing soonest (as the watchlist's rows, without their
    /// descriptions), those with an offer for them to answer, the questions and offers on their own listings, how those
    /// are going, and their latest alerts with what can be done from each (migration 174). Never kept.
    /// </summary>
    internal static async Task<IResult> Glance(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var json = await db.ScalarAsync(who, $"""
            with w as (select lot_id, remind, remind_hours, note, created_at from watchlist where user_id = auth.uid()),
                 b as (select lot_id, max_amount, max_amount > coalesce(plain_amount, 0) as auto, updated_at from max_bids where bidder_id = auth.uid()),
                 o as materialized (select (x->>'lot_id')::bigint as lot_id, x as doc from jsonb_array_elements(price_offers_waiting()) x),
                 soon as (select l.id from lots l where l.status = 'live' and l.id in (select lot_id from w union select lot_id from b) order by l.ends_at, l.id limit $2),
                 ids as (select id as lot_id from soon union select lot_id from o union select x::bigint from jsonb_array_elements_text(fixed_offers_waiting()) x)
            select jsonb_build_object(
              'me', me() || jsonb_build_object('name', (select n.name from member_names n where n.user_id = auth.uid())),
              'items', coalesce((select jsonb_agg(({BuyingEndpoints.Mine}) - 'take' order by l.ends_at, l.id)
                from ids join lots l on l.id = ids.lot_id left join w on w.lot_id = l.id left join b on b.lot_id = l.id), '[]'::jsonb),
              'questions', coalesce((select jsonb_agg(q order by n) from (select q, n from jsonb_array_elements(seller_questions()) with ordinality as x(q, n)
                where q->>'status' = 'open' order by n limit $3) x), '[]'::jsonb),
              'offers', price_offers_to_answer(),
              'selling', (select jsonb_build_object('live', count(*), 'bid_on', count(*) filter (where s.bid_count > 0),
                  'next', (select ({PublicEndpoints.Card("l")}) - 'take' from lots l where l.seller_id = auth.uid() and l.status = 'live' order by l.ends_at, l.id limit 1))
                from lots s where s.seller_id = auth.uid() and s.status = 'live'),
              'notices', coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc, n.id desc) from (
                select id, kind, title, body, link, read_at, created_at, act from notifications where user_id = auth.uid() order by created_at desc, id desc limit $4) n), '[]'::jsonb))::text
            """, [site.Value.PhotoBase, Listings, Questions, Alerts], ctx.RequestAborted);
        var body = JsonNode.Parse(json ?? "{}")!.AsObject();
        // who they are and what's left before they can bid, never the rest of their account
        var me = body["me"] as JsonObject;
        body.Remove("me");
        body["member"] = new JsonObject { ["id"] = who.UserId.ToString(), ["name"] = ((string?)me?["name"] ?? (string?)me?["first_name"])?.Trim() };
        body["stop"] = Stop(me);
        body["unread"] = (int?)me?["unread"] ?? 0;
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>The first thing that stops them bidding or buying, as the apps ask it (buyStop): their account's suspended,
    /// what's left of joining, or terms they haven't accepted; nothing when they can.</summary>
    internal static string? Stop(JsonObject? me) =>
        (bool?)me?["suspended"] == true ? "suspended" : MemberEndpoints.MissingSteps(me).Length > 0 ? "setup" : (bool?)me?["terms_current"] == false ? "terms" : null;
}
