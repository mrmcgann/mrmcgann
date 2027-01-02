using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Buying, for the new website (and the apps): a member's watchlist with everything they've bid on, one of their
/// purchases with the seller's details and the feedback both ways, and a member's public profile. Each reads the
/// database as the person asking, so a member only ever gets their own.
/// </summary>
public static class BuyingEndpoints
{
    public static void MapBuyingEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/watchlist", Watchlist);
        app.MapGet("/api/purchases/{id:guid}", OnePurchase);
        app.MapGet("/api/members/{name}", Member);
    }

    /// <summary>
    /// A listing (l) as its card with the member's side of it, from what they watch (w), their most (b) and their offers still
    /// going (o): the watchlist's rows, and the watch app's (GlanceEndpoints). Who's in front, who won and which is them are the
    /// made-up names their bids go by on it (<c>leader</c>, <c>winner</c>, <c>mask</c>).
    /// </summary>
    internal static string Mine => $"""
        {PublicEndpoints.Card("l")} || lot_names(l.id) || jsonb_build_object(
                  'watched', w.lot_id is not null, 'remind', coalesce(w.remind, false), 'remind_hours', w.remind_hours, 'note', w.note,
                  'added_at', coalesce(w.created_at, b.updated_at), 'my_max', b.max_amount, 'my_auto', b.auto, 'is_seller', l.seller_id is not distinct from auth.uid(),
                  'invoice_id', case when l.winner_id = auth.uid() then (select i.id from invoices i where i.lot_id = l.id and i.buyer_id = auth.uid() order by i.created_at desc limit 1) end,
                  -- a Fixed Price Offer sent to them on a listing that closed without selling (migration 131)
                  'fixed_offer', case when l.status in ('passed', 'sold') then fixed_offer_mine(l.id) end,
                  'price_offer', (select o.doc from o where o.lot_id = l.id))
        """;

    /// <summary>
    /// GET: everything the member watches (500 at most) and everything they've bid on (300), each as a listing's card
    /// with their side of it (watched, the reminder, their note, their bid or maximum, when it was added, whether it's theirs,
    /// and the purchase when they won it), their saved searches, each with how many listings are new since they last opened
    /// it (migration 153), and their favourite sellers (migration 54).
    /// </summary>
    internal static async Task<IResult> Watchlist(HttpContext ctx, Db db, IOptions<SiteOptions> site, SearchService search, PublicCache cache)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see your watchlist.");
        // how many listings are new on each saved search since they last opened it (migration 153)
        var counts = await SavedSearchEndpoints.CountsAsync(ctx, db, search, cache, who);
        var json = await db.ScalarAsync(who, $"""
            with w as (select lot_id, remind, remind_hours, note, created_at from watchlist where user_id = auth.uid() order by created_at desc limit 500),
                 b as (select lot_id, max_amount, max_amount > coalesce(plain_amount, 0) as auto, updated_at from max_bids where bidder_id = auth.uid() order by updated_at desc limit 300),
                 -- their offers still going (migration 150): with the seller, or a counter-offer to answer
                 o as materialized (select (x->>'lot_id')::bigint as lot_id, x as doc from jsonb_array_elements(price_offers_waiting()) x),
                 ids as (select lot_id from w union select lot_id from b union select lot_id from o)
            select jsonb_build_object(
              'items', coalesce((select jsonb_agg({Mine}
                  order by coalesce(w.created_at, b.updated_at) desc)
                from ids join lots l on l.id = ids.lot_id left join w on w.lot_id = l.id left join b on b.lot_id = l.id
                where w.lot_id is not null or l.status <> 'draft'), '[]'::jsonb),
              'searches', coalesce((select jsonb_agg({SavedSearchEndpoints.Row("s", "$2")} order by s.created_at desc)
                from saved_searches s where s.user_id = auth.uid()), '[]'::jsonb),
              'sellers', my_favourite_sellers())::text
            """, [site.Value.PhotoBase, Db.Json(counts)], ctx.RequestAborted);
        return Edge.Json(json ?? """{"items":[],"searches":[],"sellers":[]}""");
    }

    /// <summary>
    /// GET: one of the member's purchases (the marketplace's: they pay the seller directly), its listing, the seller's
    /// details and the account to pay (sale_contacts(): the pick-up address once it's paid), and the feedback both
    /// ways (sale_feedback()). Someone else's is "not found". The account is sealed as it's kept, and opened here alone, for whoever has to
    /// pay it (Security/Vault.cs).
    /// </summary>
    internal static async Task<IResult> OnePurchase(Guid id, HttpContext ctx, Db db, Vault vault)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var json = await db.ScalarAsync(who, """
            select jsonb_build_object(
              'purchase', jsonb_build_object('id', i.id, 'ref', i.ref, 'lot_id', i.lot_id, 'status', i.status, 'price', i.price, 'total', i.total,
                'due_at', i.due_at, 'created_at', i.created_at, 'buyer_says_paid_at', i.buyer_says_paid_at, 'cancel_reason', i.cancel_reason,
                'pay_method', i.pay_method, 'quantity', i.quantity, 'unit_price', i.unit_price),
              'lot', jsonb_build_object('title', l.title, 'gst_status', l.gst_status, 'category', l.category, 'state', l.state, 'registration', l.registration),
              'contacts', sale_contacts(i.id), 'whose', l.seller_id,
              'feedback', sale_feedback(i.id),
              -- the seller told us it isn't going ahead (migration 142): what they said, and the buyer's answer
              'problem', failed_sale_view(i.id),
              -- a vehicle's background check (migration 157), with its whole VIN to search the PPSR by before paying
              'background', sale_background(i.id),
              -- the seller's note with the cost of shipping, when it reads like a scam (migration 186)
              'note_warning', ship_note_warning(i.id))::text
              from invoices i join lots l on l.id = i.lot_id
             where i.id = $1 and i.buyer_id = auth.uid()
            """, [id], ctx.RequestAborted);
        if (json is null || JsonNode.Parse(json) is not JsonObject found) return Members.Fail("We couldn't find that purchase.", 404);
        var seller = Guid.TryParse((string?)found["whose"], out var s) ? s : Guid.Empty;
        found.Remove("whose");
        if (found["contacts"] is JsonObject { } sale && sale["pay"] is JsonObject pay)
        {
            var (kept, payid) = ((string?)pay["account_number"], (string?)pay["payid"]);
            pay["account_number"] = vault.Account(Vault.Sellers, seller, kept);
            pay["payid"] = vault.PayId(seller, payid);
            if ((string?)pay["account_number"] is null or "")
            {
                // somebody's put it there without the key, or it's another key's. Whichever it is, nobody pays it, and our team hears
                sale["pay"] = new JsonObject { ["account_name"] = "", ["bsb"] = "", ["account_number"] = "", ["payid"] = null, ["changed_day"] = null, ["put_back"] = false, ["gone"] = true };
                ErrorReports.Later(new ErrorReport("server", "SealedAccount", "A seller's bank account doesn't open with the vault's key", null, ctx.Request.Path.Value));
            }
        }
        return Edge.Json(found.ToJsonString());
    }

    /// <summary>
    /// GET (?page=): a member's public profile (member_profile(): their member name, since when, what's verified, their
    /// feedback 20 at a time) and what they're selling now (48 at most, as cards). Kept a minute, here and at the edge;
    /// search engines are told not to index it (member names can be people's own).
    /// </summary>
    internal static async Task<IResult> Member(string name, HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var page = int.TryParse(ctx.Request.Query["page"], out var p) ? Math.Clamp(p, 1, 250) : 1;
        var key = name.Trim().ToLowerInvariant();
        if (key.Length is 0 or > 40) return Members.Fail("We couldn't find that member.", 404);
        var json = await cache.GetAsync($"member:{key}:{page}", TimeSpan.FromSeconds(60), () => db.ScalarAsync(Caller.Anon, $"""
            select case when x.m is null then null else (x.m || jsonb_build_object('lots', coalesce((
              select jsonb_agg({PublicEndpoints.ListCard("l")} order by l.ends_at)
                from (select * from lots where status = 'live' and id in (select jsonb_array_elements_text(x.m->'listings')::bigint) order by ends_at limit 48) l), '[]'::jsonb)))::text end
              from (select member_profile($2, 20, $3) m) x
            """, [site.Value.PhotoBase, name, (page - 1) * 20]));
        if (json is null) return Members.Fail("We couldn't find that member.", 404);
        Edge.Public(ctx, 60, 300);
        ctx.Response.Headers["X-Robots-Tag"] = "noindex";
        return Edge.Json(json);
    }
}
