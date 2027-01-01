using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Bidding, buying and talking to sellers: the same routes, bodies, answers and words as the website's (src/app/api/bid,
/// offer, buy-now, purchase, questions, feedback, member-name, and an asking-price listing's lots/[id]/phone and
/// lots/[id]/enquiry). Every rule is the database's: each call runs as the member, and the alerts it queues are sent by
/// the outbox (nudged here, so they go straight away).
/// </summary>
public static partial class TradeEndpoints
{
    private static readonly string[] Ratings = ["positive", "neutral", "negative"];

    public static void MapTradeEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/bid", Bid).RequireRateLimiting("member");
        app.MapDelete("/api/bid", WithdrawBid).RequireRateLimiting("member");
        app.MapPost("/api/offer", Offer).RequireRateLimiting("member");
        app.MapPost("/api/buy-now", BuyNow).RequireRateLimiting("member");
        app.MapPost("/api/purchase", Purchase).RequireRateLimiting("member");
        app.MapPost("/api/questions", Ask).RequireRateLimiting("member");
        app.MapPost("/api/feedback", Feedback).RequireRateLimiting("member");
        app.MapPost("/api/member-name", MemberName).RequireRateLimiting("member");
        app.MapGet("/api/lots/{id:long}/phone", Phone).RequireRateLimiting("member");
        app.MapPost("/api/lots/{id:long}/enquiry", Enquiry).RequireRateLimiting("member");
    }

    /// <summary>
    /// GET /api/lots/{id}/phone: an asking-price listing's seller's number (migration 64), the reference site's way: only
    /// to a signed-in member, only if the seller chose to show it, and never in the listing itself (so it's never cached
    /// or crawled). { phone: "0477 000 013", tel: "+61477000013" }.
    /// </summary>
    internal static async Task<IResult> Phone(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to see the phone number.", 401);
        if (id <= 0) return Members.Fail("Which listing?");
        try
        {
            var raw = (string?)JsonNode.Parse(await db.ScalarAsync(who, "select lot_phone($1)::text", [id]) ?? "{}")?["phone"] ?? "";
            return Results.Json(new { phone = Words.PhoneShown(raw), tel = Words.PhoneTel(raw) });
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.Contains("phone_limit", StringComparison.Ordinal) ? 429 : 400);
        }
    }

    /// <summary>
    /// POST /api/lots/{id}/enquiry { message, kind?, viewing?: { day, time }, trade?: { year, make, model, km, rego }, phone?,
    /// copy? }: "Email the seller" on an asking-price listing (migration 64). The database sends the seller the message
    /// with the member's name and email address, and the seller replies to them direct. Since migration 79 it can be a
    /// viewing request at a day and time the business offers, or a trade-in, with the member's checked mobile if they
    /// choose, and a copy to them; the listing goes on their watchlist, and a business's automatic reply goes to them.
    /// { ok, watched, replied }.
    /// </summary>
    internal static async Task<IResult> Enquiry(long id, HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to email the seller.", 401);
        if (id <= 0) return Members.Fail("Which listing?");
        var message = b.TextOrEmpty("message");
        // only the parts the database reads, each as words of a sensible length (it checks them all)
        static JsonNode? Part(JsonObject o, string key, int max) => o[key] is JsonValue v && v.GetValueKind() is JsonValueKind.String or JsonValueKind.Number
            ? Js.Slice(Js.String(v), max) : null;
        var viewing = b.Object("viewing") is { } v ? new JsonObject { ["day"] = Part(v, "day", 10), ["time"] = Part(v, "time", 5) }.ToJsonString() : null;
        var trade = b.Object("trade") is { } t ? new JsonObject
        {
            ["year"] = Part(t, "year", 10), ["make"] = Part(t, "make", 100), ["model"] = Part(t, "model", 100), ["km"] = Part(t, "km", 20), ["rego"] = Part(t, "rego", 20),
        }.ToJsonString() : null;
        try
        {
            var answer = await db.ScalarAsync(who, "select send_enquiry($1, $2, $3::text, $4::jsonb, $5::jsonb, $6, $7)::text",
                [id, message.Length > 4000 ? message[..4000] : message, b.Text("kind") is { Length: > 0 and <= 20 } kind ? kind : "general", viewing, trade,
                 b.Truthy("phone"), b.Truthy("copy")]);
            outbox.Kick(ctx);
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.Contains("enquiry_limit", StringComparison.Ordinal) ? 429 : 400);
        }
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Trade");

    /// <summary>
    /// A bid: one database call does the checks, the bid, the clock's extension, the outbid alert and the new price for
    /// everyone watching. The amount is whole dollars (Math.round, as the website rounds): <c>max</c>, the most they'd pay
    /// (an auto-bid, and what a caller that doesn't say means), or with <c>auto</c> false a plain bid, all of which goes in
    /// (migration 154). It counts from when it reached us, however long the ones before it took (<see cref="EdgeGuard"/>), and
    /// it's answered with the listing as it left it (<c>live</c>), as everyone's told of it (<c>bid_live()</c>, migration 177).
    /// </summary>
    internal static async Task<IResult> Bid(HttpContext ctx, Db db, Outbox outbox, Turns turns)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to bid.", 401);
        var amount = Js.Round(b.Number("max"));
        if (!double.IsFinite(amount) || amount <= 0) return Members.Fail("Enter a whole-dollar amount.");
        var lot = Js.Id(b.Number("lotId"));
        try
        {
            string? json;
            using (await turns.TakeAsync(lot ?? 0, ctx.RequestAborted))
                // (a bid with a name of its own is one bid however many times it's sent, and each gets the first one's answer: migration 176)
                json = await db.ScalarAsync(who, "select bid_live($1, $2, $3::numeric, $4)::text", [Once.Bid, lot, amount, !b.IsFalse("auto")]);
            // (somebody else was outbid: they're told now)
            if (JsonNode.Parse(json ?? "{}")?["told"] is JsonValue told && told.GetValueKind() == JsonValueKind.True) outbox.Kick(ctx);
            return Edge.Json(json);
        }
        catch (PostgresException e)
        {
            if (e.MessageText == "auction_closed") await InTimeAsync(db, lot);
            return Members.FailBid(e, Log(ctx));
        }
    }

    /// <summary>
    /// A bid that reached us before the close counts (the Terms), and the close waits a second for it (<c>close_pause()</c>). If we
    /// ever took longer than that to put one in, our team hears of it in Site health, with the listing it was on.
    /// </summary>
    private static async Task InTimeAsync(Db db, long? lot)
    {
        var early = await db.ScalarAsync(Caller.Service, """
            select round(extract(epoch from ends_at - received_at()) * 1000)::text from lots
             where id = $1 and status in ('sold', 'passed', 'referred', 'offers') and coalesce(sold_via, 'auction') = 'auction' and ends_at > received_at()
            """, [lot]);
        if (early is not null)
            ErrorReports.Later(new ErrorReport("server", "A bid that was in time didn't go in", $"Listing {lot}: it reached us {early} ms before the close, and had closed before we'd put it in", null, "/api/bid", "bidding at the close"));
    }

    /// <summary>Withdraw a bid before the close: the price is worked out again as if this bidder had never bid.</summary>
    internal static async Task<IResult> WithdrawBid(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to continue.", 401);
        try
        {
            var json = await db.ScalarAsync(who, "select withdraw_live($1)::text", [Js.Id(b.Number("lotId"))]);
            outbox.Kick(ctx);
            var body = new JsonObject { ["ok"] = true };
            if (JsonNode.Parse(json ?? "{}") is JsonObject data)
                foreach (var (k, v) in data) body[k] = v?.DeepClone();
            return Edge.Json(body.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
    }

    /// <summary>An offer on a listing that's open to offers.</summary>
    internal static async Task<IResult> Offer(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to make an offer.", 401);
        var amount = Js.Round(b.Number("amount"));
        if (Js.Id(b.Number("lotId")) is not { } lotId) return Members.Fail("Which listing?");
        try
        {
            var id = await db.ScalarAsync(who, "select make_offer($1, $2::numeric)::text", [lotId, double.IsFinite(amount) ? amount : null]);
            outbox.Kick(ctx);
            return Results.Json(new { offerId = id });
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
    }

    /// <summary>
    /// Buy Now { lotId, quantity?, delivery?, shipTo? }: an auction's Buy Now, or how many from a Buy Now only listing
    /// (migration 89), and how the buyer will get it (migration 90: one of the listing's ways, its key from the listing's
    /// <c>delivery</c>, and the address to send it to unless it's picked up; without one, they choose on their purchase page). The
    /// marketplace's purchase (pay_method 'direct') is finished straight away: the buyer is told to pay the seller
    /// (finishBankInvoice() in src/lib/charges.ts). Anything else is left to the clock, which charges it within the minute.
    /// </summary>
    internal static async Task<IResult> BuyNow(HttpContext ctx, Db db, Outbox outbox, Sales sales, Turns turns)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to buy.", 401);
        string? invoiceId;
        try
        {
            // how many, from a Buy Now only listing (migration 89): a whole number, one when it isn't sent
            var n = b.Number("quantity");
            var quantity = double.IsNaN(n) ? 1 : n == Math.Floor(n) && n is >= 0 and <= 100_000 ? (int)n : 0;
            var delivery = b.Text("delivery") is { Length: > 0 and <= 40 } key ? key : null;
            var lot = Js.Id(b.Number("lotId"));
            using (await turns.TakeAsync(lot ?? 0, ctx.RequestAborted))
                invoiceId = await db.ScalarAsync(who, "select buy_now($1, $2, $3, $4)::text", [lot, quantity, delivery, ShipTo(b)]);
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
        if (invoiceId is not null) await sales.FinishDirectAsync(Guid.Parse(invoiceId));
        outbox.Kick(ctx);
        return Results.Json(new { invoiceId });
    }

    /// <summary>The delivery address a buyer sends ({ name, line1, line2, suburb, state, postcode }) as the database checks
    /// it (ship_to_clean()), or nothing.</summary>
    internal static object ShipTo(Body b) => b.Object("shipTo") is { } a ? Db.Json(a.ToJsonString()) : DBNull.Value;

    /// <summary>
    /// The buyer's side of a purchase: { invoiceId } says they've paid the seller (the seller is asked to check their
    /// account and confirm it); { action: "delivery", invoiceId, delivery, shipTo? } chooses how they'll get it, once,
    /// when they didn't as they bought (an auction's winner, migration 90), answering the purchase as it is now;
    /// { action: "cancel", invoiceId } cancels one that isn't marked as sent a week after the seller confirmed the payment
    /// (migration 96: the reference site's rule), and the seller is told to refund it; { action: "answer", problemId, agree, note? }
    /// answers the seller who told us the sale isn't going ahead (migration 142: agreed, it's cancelled at once; or it's
    /// going ahead, in a few words, for our team), answering where it's up to (failed_sale_view()).
    /// </summary>
    internal static async Task<IResult> Purchase(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in first.", 401);
        if (!await limits.AllowAsync($"purchase:{who.UserId}", 20, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        try
        {
            if (b.Text("action") == "delivery")
            {
                var sale = await db.ScalarAsync(who, "select purchase_delivery($1::uuid, $2, $3)::text",
                    [b.TextOrEmpty("invoiceId"), b.Text("delivery") ?? "", ShipTo(b)]);
                outbox.Kick(ctx);
                return Edge.Json($"{{\"ok\":true,\"sale\":{sale ?? "null"}}}");
            }
            if (b.Text("action") == "answer")
            {
                var note = b.TextOrEmpty("note");
                var answer = await db.ScalarAsync(who, "select buyer_answer_failed_sale($1::bigint, $2, $3)::text",
                    [Js.Id(b.Number("problemId")), b.Truthy("agree"), note.Length > 1000 ? note[..1000] : note]);
                outbox.Kick(ctx);
                return Edge.Json($"{{\"ok\":true,\"problem\":{answer ?? "null"}}}");
            }
            if (b.Text("action") == "cancel")
            {
                var cancelled = await db.ScalarAsync(who, "select buyer_cancel_unsent($1::uuid)::text", [b.TextOrEmpty("invoiceId")]);
                outbox.Kick(ctx);
                return Edge.Json($"{{\"ok\":true,\"cancelled\":{cancelled ?? "null"}}}");
            }
            await db.ScalarAsync(who, "select buyer_says_paid($1::uuid)::text", [b.TextOrEmpty("invoiceId")]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException e)
        {
            return Members.Fail(ErrorWords.Marketplace(LeadingError().Replace(e.MessageText, "")) ?? Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// A question for the seller (the reference site's way): authenticated members ask, the seller answers, the answer is public.
    /// The database checks the rest (no contact details, ten an hour).
    /// </summary>
    internal static async Task<IResult> Ask(HttpContext ctx, Db db, Limits limits, Settings settings, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in to ask a question.", 401);
        var q = Js.Trim(b.TextOrEmpty("question"));
        if (q.Length > 600) q = q[..600];
        if (q.Length < 8) return Members.Fail("Please write a little more.");
        if (!await limits.AllowAsync($"question:{who.UserId}", 10, 3600)) return Members.Fail("You've asked a lot of questions in the last hour. Please try again later.", 429);
        try
        {
            await db.ScalarAsync(who, "select ask_question($1, $2)::text", [Js.Id(b.Number("lotId")), q]);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.Contains("not_authenticated", StringComparison.Ordinal) ? 403 : 400);
        }
        outbox.Kick(ctx);
        // with the agent model switched back on, the question waits for staff (Admin → Questions), not the seller
        return await settings.MarketplaceAsync() ? Results.Json(new { ok = true, toSeller = true }) : Results.Json(new { ok = true });
    }

    /// <summary>
    /// Feedback after a sale: { invoiceId, rating, comment } leaves it (or changes it, within 30 days); { id, reply }
    /// replies once to feedback about you; { id, report } reports it to our team.
    /// </summary>
    internal static async Task<IResult> Feedback(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in first.", 401);
        if (!await limits.AllowAsync($"feedback:{who.UserId}", 30, 3600)) return Members.Fail("Too many tries. Try again in a while.", 429);
        try
        {
            if (b.Truthy("invoiceId"))
            {
                if (b.Text("rating") is not { } rating || !Ratings.Contains(rating)) return Members.Fail(Words.FeedbackAsk("rating"));
                var comment = b.TextOrEmpty("comment");
                if (Words.CommentProblem(comment) is { } problem) return Members.Fail(problem);
                await db.ScalarAsync(who, "select leave_feedback($1::uuid, $2, $3)::text", [Js.String(b["invoiceId"]), rating, comment]);
            }
            else if (b.Truthy("id") && b.Text("reply") is { } reply)
            {
                if (Words.CommentProblem(reply) is { } problem && Js.Trim(reply).Length >= 1)
                    return Members.Fail(problem.Replace("Say a few words about the trade.", Words.FeedbackAsk("reply"), StringComparison.Ordinal));
                await db.ScalarAsync(who, "select reply_feedback($1, $2)::text", [Js.Id(b.Number("id")), reply]);
            }
            else if (b.Truthy("id") && b.Text("report") is { } report)
            {
                if (Js.Trim(report).Length < 10) return Members.Fail(Words.FeedbackAsk("report"));
                await db.ScalarAsync(who, "select report_feedback($1, $2)::text", [Js.Id(b.Number("id")), report]);
            }
            else return Members.Fail("Nothing to do.");
        }
        catch (PostgresException e)
        {
            return Members.Fail(e, ErrorWords.Feedback(e.MessageText));
        }
        outbox.Kick(ctx);
        return Results.Json(new { ok = true });
    }

    /// <summary>The member's member name: shown on their listings, profile and feedback (changed once every 30 days).</summary>
    internal static async Task<IResult> MemberName(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Log in first.", 401);
        if (!await limits.AllowAsync($"member-name:{who.UserId}", 20, 3600)) return Members.Fail("Too many tries. Try again in a while.", 429);
        var name = Js.Trim(b.TextOrEmpty("name"));
        if (Words.MemberNameProblem(name) is { } problem) return Members.Fail(problem);
        try
        {
            var saved = await db.ScalarAsync(who, "select set_member_name($1)", [name]);
            return Results.Json(new { ok = true, name = saved });
        }
        catch (PostgresException e)
        {
            return Members.Fail(e, ErrorWords.Feedback(e.MessageText));
        }
    }

    // what PostgREST put before a message ("ERROR: …"), as the website strips it
    [GeneratedRegex(@"^.*?ERROR:\s*")] private static partial Regex LeadingError();
}
