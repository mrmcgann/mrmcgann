using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Make an offer, with counter-offers, the reference site's way (migration 150): a private seller lets buyers offer less than the
/// price on a listing that's still open. The buyer's side is <c>/api/price-offer</c> (making one, taking it back, answering
/// a counter-offer), the seller's <c>/api/seller/price-offer</c> (accepting, declining, a counter-offer, taking that back,
/// and whether the listing takes them); what each sees comes with the listing's own side of it (<c>/api/lots/{id}/me</c>,
/// <c>/api/seller/listings</c>). Every rule is the database's (price_offer_make(), price_offer_reply(), price_offer_answer(),
/// price_offers_switch()), run as the member, and its refusals come back in its words. Accepting, whichever of them does,
/// is a sale: finished straight away, so the buyer's told what to do next.
/// </summary>
public static class PriceOfferEndpoints
{
    /// <summary>How many things a member can do with their offers in an hour, and a seller with the offers they get.</summary>
    private const int BuyerAnHour = 60, SellerAnHour = 240;

    public static void MapPriceOfferEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/price-offer", Buyer).RequireRateLimiting("member");
        app.MapPost("/api/seller/price-offer", Seller).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.PriceOffers");

    private static long? Id(double n) => Js.Id(n) is > 0 and var id ? id : null;

    /// <summary>An amount as it was sent: nothing that isn't a number the database can hold (it says what's wrong with the rest).</summary>
    private static object Amount(Body b) => b.Number("amount") is var n && double.IsFinite(n) && Math.Abs(n) < 1e12 ? (decimal)n : DBNull.Value;

    private static IResult TooMany() => Members.Fail("That's a lot of offers in an hour. Try again soon.", 429);

    /// <summary>
    /// POST { lotId, op: "make", amount, quantity?, delivery, shipTo? } makes an offer (each, and how many, from a Buy Now
    /// only listing; how they'd get it, as Buy Now asks), or { op: "withdraw" | "accept" | "decline" }: taking it back, or
    /// answering the seller's counter-offer. Answers with the member's side of the listing (price_offer_mine()), and the
    /// purchase's id once a counter-offer is accepted.
    /// </summary>
    internal static async Task<IResult> Buyer(HttpContext ctx, Db db, Limits limits, Outbox outbox, Sales sales, PublicCache cache, BackgroundChecks checks)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in first.", 401);
        if (Id(b.Number("lotId")) is not { } lot) return Members.Fail("Which listing?");
        var op = b.Text("op");
        if (op is not ("make" or "withdraw" or "accept" or "decline")) return Members.Fail("That didn't work. Try again.");
        if (!await limits.AllowAsync($"price-offer:{who.UserId}", BuyerAnHour, 3600)) return TooMany();
        try
        {
            string? json;
            if (op == "make")
            {
                var n = b.Number("quantity");
                var quantity = double.IsNaN(n) ? 1 : n == Math.Floor(n) && n is >= 0 and <= 100_000 ? (int)n : 0;
                json = await db.ScalarAsync(who, "select price_offer_make($1, $2, $3, $4, $5)::text",
                    [lot, Amount(b), quantity, b.Text("delivery") is { Length: > 0 and <= 40 } key ? key : null, TradeEndpoints.ShipTo(b)]);
            }
            else
            {
                if (op == "accept" && Stopped(ctx, "buyer", await checks.BeforeSaleAsync(who, lot, null), outbox) is { } stopped) return stopped;
                json = await db.ScalarAsync(who, "select price_offer_reply($1, $2)::text", [lot, op]);
                if (op == "accept") await SoldAsync(json, db, sales, cache);
            }
            outbox.Kick(ctx);
            return Edge.Json(json ?? "null");
        }
        catch (PostgresException e)
        {
            // not set up yet, the Terms changed: as for a bid
            return op is "make" or "accept" ? Members.FailBid(e, Log(ctx)) : Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// POST { offerId, op: "accept" | "decline" | "counter" | "take-back", amount? } answers an offer on the seller's
    /// listing, or takes their counter-offer back; { lotId, op: "switch", on } starts or stops taking offers on it. Answers
    /// with the listing's offers as they are now (price_offers_for()), and the sale's id once one is accepted.
    /// </summary>
    internal static async Task<IResult> Seller(HttpContext ctx, Db db, Limits limits, Outbox outbox, Sales sales, PublicCache cache, BackgroundChecks checks)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var op = b.Text("op");
        if (op is not ("accept" or "decline" or "counter" or "take-back" or "switch")) return Members.Fail("That didn't work. Try again.");
        if (!await limits.AllowAsync($"price-offer-seller:{who.UserId}", SellerAnHour, 3600)) return TooMany();
        try
        {
            if (op == "switch")
            {
                if (Id(b.Number("lotId")) is not { } lot) return Members.Fail("Which listing?");
                var now = await db.ScalarAsync(who, "select price_offers_switch($1, $2)::text", [lot, b.Truthy("on")]);
                cache.Forget($"lot:{lot}");
                return Edge.Json(now ?? "null");
            }
            if (Id(b.Number("offerId")) is not { } offer) return Members.Fail("Which offer?");
            if (op == "accept" && Stopped(ctx, "seller", await checks.BeforeSaleAsync(who, null, offer), outbox) is { } stopped) return stopped;
            var json = await db.ScalarAsync(who, "select price_offer_answer($1, $2, $3)::text",
                [offer, op == "take-back" ? "take_back" : op, op == "counter" ? Amount(b) : DBNull.Value]);
            if (op == "accept") await SoldAsync(json, db, sales, cache);
            outbox.Kick(ctx);
            return Edge.Json(json ?? "null");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// A vehicle is checked again as an offer on it is accepted (migration 157), as the reference site does: something new
    /// against it (stolen, written off or money owing its listing hadn't shown) and the sale doesn't go ahead, 422 in
    /// words (a 409 is the Terms changing). Its offers are closed and everyone's told by then.
    /// </summary>
    private static IResult? Stopped(HttpContext ctx, string side, IReadOnlyList<string> news, Outbox outbox)
    {
        if (news.Count == 0) return null;
        outbox.Kick(ctx);
        return Results.Json(new { error = Background.StoppedLine(side, news), code = "background" }, statusCode: 422);
    }

    /// <summary>An accepted offer's sale finished straight away, as Buy Now's is: the buyer's told what they've bought and
    /// how to pay, and the listing (kept here a few seconds) read again as sold.</summary>
    private static async Task SoldAsync(string? json, Db db, Sales sales, PublicCache cache)
    {
        if (json is null || JsonNode.Parse(json)?["invoice_id"] is not { } inv || !Guid.TryParse(Js.String(inv), out var id)) return;
        await sales.FinishDirectAsync(id);
        if (await db.ScalarAsync(Caller.Service, "select lot_id::text from invoices where id = $1", [id]) is not { } lot) return;
        cache.Forget($"lot:{lot}");
        cache.Forget($"live:{lot}");
    }
}
