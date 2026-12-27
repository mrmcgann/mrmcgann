using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Fixed Price Offers, the reference site's way (migration 131): within 45 days of an auction or a Buy Now listing closing without
/// selling, its seller sends one offer, at a price they choose, to the members who bid on it or watched it, for 1, 3 or 7
/// days; whoever accepts first buys it, as Buy Now does. The seller's side is <c>/api/seller/fixed-offer</c>, the
/// member's <c>/api/fixed-offer</c>; every rule is the database's (fixed_offer_send(), fixed_offer_answer() and the rest),
/// run as the member, and its refusals come back in its words.
/// </summary>
public static class FixedOfferEndpoints
{
    public static void MapFixedOfferEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/seller/fixed-offer", Read);
        app.MapPost("/api/seller/fixed-offer", Seller).RequireRateLimiting("member");
        app.MapPost("/api/fixed-offer", Member).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.FixedOffers");

    private static long? LotId(double n) => Js.Id(n) is > 0 and var id ? id : null;

    /// <summary>GET ?lotId=: the seller's listing as sending one needs it (fixed_offer_view()): whether one can go and why
    /// not, its bidders by the names its bid history shows them by, how many others watch it, how many asked, and the
    /// offer once it's sent.</summary>
    internal static async Task<IResult> Read(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (LotId(Js.StringToNumber(ctx.Request.Query["lotId"].FirstOrDefault() ?? "")) is not { } lot) return Members.Fail("Which listing?");
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select fixed_offer_view($1)::text", [lot], ctx.RequestAborted) ?? "null");
        }
        catch (PostgresException e) when (e.MessageText.Contains("not_found", StringComparison.Ordinal))
        {
            return Members.Fail("We couldn't find that listing in your account.", 404);
        }
    }

    /// <summary>
    /// POST { lotId, op: "check" | "send", price, days, quantity, bidders: [names], watchers } checks the offer (what
    /// the members would get, and how many, changing nothing) or sends it; { lotId, op: "withdraw" } withdraws it.
    /// </summary>
    internal static async Task<IResult> Seller(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (LotId(b.Number("lotId")) is not { } lot) return Members.Fail("Which listing?");
        var op = b.Text("op");
        try
        {
            if (op == "withdraw") return Edge.Json(await db.ScalarAsync(who, "select fixed_offer_withdraw($1)::text", [lot]) ?? "null");
            if (op is not ("check" or "send")) return Members.Fail("That didn't work. Try again.");
            var price = b.Number("price");
            var days = b.Number("days");
            var quantity = b.Number("quantity");
            var bidders = (b["bidders"] as System.Text.Json.Nodes.JsonArray ?? []).Select((x) => x is System.Text.Json.Nodes.JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String ? v.GetValue<string>() : "")
                .Where((x) => x.Length is > 0 and <= 60).Take(500).ToArray();
            var json = await db.ScalarAsync(who, "select fixed_offer_send($1, $2, $3, $4, $5, $6, $7)::text",
                [lot, double.IsNaN(price) ? DBNull.Value : (object)(decimal)price, double.IsNaN(days) || days != Math.Floor(days) ? 0 : (int)Math.Clamp(days, -1, 1000),
                 double.IsNaN(quantity) ? 1 : quantity == Math.Floor(quantity) && quantity is >= 0 and <= 100_000 ? (int)quantity : 0,
                 bidders, b.Truthy("watchers"), op == "check"]);
            if (op == "send") outbox.Kick(ctx);
            return Edge.Json(json ?? "null");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// POST { lotId, op: "accept", quantity?, delivery?, shipTo? } accepts the offer sent to the member: a purchase, as Buy
    /// Now is (how many from a Buy Now listing's, and how they'll get it; without a way chosen they choose on their
    /// purchase page), finished straight away (the buyer's told to pay the seller); { op: "decline" } says no thanks;
    /// { op: "ask" } asks the seller for one (the seller's told someone asked, never who).
    /// </summary>
    internal static async Task<IResult> Member(HttpContext ctx, Db db, Outbox outbox, Sales sales)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in first.", 401);
        if (LotId(b.Number("lotId")) is not { } lot) return Members.Fail("Which listing?");
        var op = b.Text("op");
        try
        {
            switch (op)
            {
                case "ask":
                    var asked = await db.ScalarAsync(who, "select fixed_offer_ask($1)::text", [lot]);
                    outbox.Kick(ctx);
                    return Edge.Json(asked ?? "null");
                case "decline":
                    return Edge.Json(await db.ScalarAsync(who, "select fixed_offer_answer($1, false)::text", [lot]) ?? "null");
                case "accept":
                    var n = b.Number("quantity");
                    var quantity = double.IsNaN(n) ? 1 : n == Math.Floor(n) && n is >= 0 and <= 100_000 ? (int)n : 0;
                    var delivery = b.Text("delivery") is { Length: > 0 and <= 40 } key ? key : null;
                    var json = await db.ScalarAsync(who, "select fixed_offer_answer($1, true, $2, $3, $4)::text", [lot, quantity, delivery, TradeEndpoints.ShipTo(b)]);
                    if (json is not null && System.Text.Json.Nodes.JsonNode.Parse(json)?["invoice_id"] is { } inv && Guid.TryParse(Js.String(inv), out var invoiceId))
                        await sales.FinishDirectAsync(invoiceId);
                    outbox.Kick(ctx);
                    return Edge.Json(json ?? "null");
                default:
                    return Members.Fail("That didn't work. Try again.");
            }
        }
        catch (PostgresException e)
        {
            return op == "accept" ? Members.FailBid(e, Log(ctx)) : Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
