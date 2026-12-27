using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Watchlist offers (migration 84), the reference site's watchlist offers: a business with a Premium or Ultimate dealer
/// package sends the members watching one of its asking-price listings an offer by email, a lower price or something
/// extra, for the rest of today and 1 to 7 more days. The database decides everything, as the member asking (the
/// owner, or on its team with the inbox's right):
///  - GET /api/dealer/offers: its live asking-price listings (how many are watching, an offer running, when the next can
///    go) and the offers it sent in the last 90 days, with how many each went to and the leads while it ran, never who
///    (dealer_offers()); and its other promotions (migration 148): whether its package includes them, and how many of
///    each went out in the last 30 days, never to whom (dealer_promotions(), as "promotions").
///  - POST /api/dealer/offers { lotId, kind: "discount" | "extra", amount, extra, days, dry }: checked first with dry
///    (what the email says, and to how many; nothing sent), then sent (watch_offer_send()). Once sent it can't be
///    changed or taken back.
/// No business is 404, a role without the inbox 403, any other refusal 400, in words.
/// </summary>
public static class OffersEndpoints
{
    private const string SignIn = "Log in to send your business's offers.";

    public static void MapOffersEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/offers", Offers).RequireRateLimiting("member");
        app.MapPost("/api/dealer/offers", Send).RequireRateLimiting("member");
    }

    /// <summary>GET: dealer_offers(), each listing with its cover photo's address, as a card has, and its other promotions.</summary>
    internal static async Task<IResult> Offers(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, $"""
                select (o || jsonb_build_object('listings', coalesce((select jsonb_agg(r || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(r->>'cover_path')")}) order by n)
                  from jsonb_array_elements(o->'listings') with ordinality e(r, n)), '[]'::jsonb), 'promotions', dealer_promotions(30)))::text
                from (select dealer_offers() o) x
                """, [site.Value.PhotoBase], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>POST: an offer checked (dry) or sent.</summary>
    internal static async Task<IResult> Send(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var lot = b.Number("lotId");
        if (!double.IsFinite(lot) || lot != Math.Floor(lot) || lot < 1 || lot > long.MaxValue) return Members.Fail("Choose the listing.");
        var dry = b.Truthy("dry");
        if (!await limits.AllowAsync($"watch-offers:{who.UserId}:{(dry ? "check" : "send")}", dry ? 120 : 30, 3600))
            return Members.Fail("Too many offers in an hour. Try again soon.", 429);
        var amount = b.Number("amount");
        var days = b.Number("days");
        try
        {
            var answer = await db.ScalarAsync(who, "select watch_offer_send($1, $2, $3, $4, $5, $6)::text",
                [(long)lot, Js.Slice(b.TextOrEmpty("kind"), 20), double.IsFinite(amount) && Math.Abs(amount) < 1e12 ? (decimal)amount : null,
                 b.Text("extra") is { } extra ? Js.Slice(extra, 200) : null,
                 double.IsFinite(days) && days == Math.Floor(days) && days is >= -100 and <= 100 ? (int)days : null, dry],
                ctx.RequestAborted);
            if (!dry) outbox.Kick(ctx);
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }
}
