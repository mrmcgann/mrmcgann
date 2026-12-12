using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Bidding, buying and talking to sellers: the same routes, bodies, answers and words as the website's (src/app/api/bid,
/// offer, buy-now, purchase, questions, feedback, member-name). Every rule is the database's: each call runs as the
/// member, and the alerts it queues are sent by the outbox (nudged here, so they go straight away).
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
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Trade");

    /// <summary>
    /// A bid: one database call does the checks, the bid, the clock's extension, the outbid alert and the new price for
    /// everyone watching. The amount is whole dollars (Math.round, as the website rounds).
    /// </summary>
    internal static async Task<IResult> Bid(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in to bid.", 401);
        var amount = Js.Round(b.Number("max"));
        if (!double.IsFinite(amount) || amount <= 0) return Members.Fail("Enter a whole-dollar amount.");
        try
        {
            var json = await db.ScalarAsync(who, "select place_bid($1, $2::numeric)::text", [Js.Id(b.Number("lotId")), amount]);
            var outbid = (string?)JsonNode.Parse(json ?? "{}")?["outbid_user"];
            if (outbid is not null && outbid != who.UserId.ToString()) outbox.Kick(ctx);
            return Edge.Json(json);
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
    }

    /// <summary>Withdraw a bid before the close: the price is worked out again as if this bidder had never bid.</summary>
    internal static async Task<IResult> WithdrawBid(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in to continue.", 401);
        try
        {
            var json = await db.ScalarAsync(who, "select withdraw_bid($1)::text", [Js.Id(b.Number("lotId"))]);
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
        if (ctx.Member() is not { } who) return Members.Fail("Sign in to make an offer.", 401);
        var amount = Js.Round(b.Number("amount"));
        try
        {
            var id = await db.ScalarAsync(who, "select make_offer($1, $2::numeric)::text", [Js.Id(b.Number("lotId")), double.IsFinite(amount) ? amount : null]);
            outbox.Kick(ctx);
            return Results.Json(new { offerId = id });
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
    }

    /// <summary>
    /// Buy Now. The marketplace's purchase (pay_method 'direct') is finished straight away: the buyer is told to pay the
    /// seller (finishBankInvoice() in src/lib/charges.ts). Anything else is left to the clock, which charges it within
    /// the minute.
    /// </summary>
    internal static async Task<IResult> BuyNow(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in to buy.", 401);
        string? invoiceId;
        try
        {
            invoiceId = await db.ScalarAsync(who, "select buy_now($1)::text", [Js.Id(b.Number("lotId"))]);
        }
        catch (PostgresException e)
        {
            return Members.FailBid(e, Log(ctx));
        }
        if (invoiceId is not null) await FinishDirectAsync(db, Guid.Parse(invoiceId));
        outbox.Kick(ctx);
        return Results.Json(new { invoiceId });
    }

    /// <summary>
    /// A marketplace sale, once its invoice exists: claimed (claim_invoice_charges(), so the clock never does it twice),
    /// marked waiting for the buyer's payment to the seller, and the buyer told how to pay the seller.
    /// </summary>
    internal static async Task FinishDirectAsync(Db db, Guid invoiceId)
    {
        if (await db.ScalarAsync(Caller.Service, "select pay_method from invoices where id = $1", [invoiceId]) != "direct") return;
        var claimed = await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('title', coalesce(l.title, 'Lot ' || c.lot_id), 'price', c.price, 'due_at', c.due_at)::text
            from claim_invoice_charges(1, $1) c left join lots l on l.id = c.lot_id limit 1
            """, [invoiceId]);
        if (claimed is null) return;
        var inv = JsonNode.Parse(claimed)!;
        var title = (string)inv["title"]!;
        var due = inv["due_at"] is { } d ? DateTimeOffset.Parse((string)d!, System.Globalization.CultureInfo.InvariantCulture) : (DateTimeOffset?)null;
        await db.ScalarAsync(Caller.Service, """
            with u as (
              update invoices set status = case when balance_due <= 0 then 'paid' else 'deposit_paid' end, paid_at = now(), failure_reason = null,
                     balance_paid_at = case when balance_due <= 0 then now() else balance_paid_at end
              where id = $1 and status = 'charging' returning id, buyer_id)
            select count(queue_notice(u.buyer_id, 'won', $2, $3, '/account/invoices/' || u.id, 'won:' || u.id, jsonb_build_object('invoice_id', u.id), null)) from u
            """, [invoiceId, $"You won the {title}", Words.BuyerWonDirectLine(title, (double)inv["price"]!, due)]);
    }

    /// <summary>The buyer says they've paid the seller: the seller is asked to check their account and confirm it.</summary>
    internal static async Task<IResult> Purchase(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in first.", 401);
        if (!await limits.AllowAsync($"purchase:{who.UserId}", 20, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        try
        {
            await db.ScalarAsync(who, "select buyer_says_paid($1::uuid)::text", [b.TextOrEmpty("invoiceId")]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException e)
        {
            return Members.Fail(ErrorWords.Marketplace(LeadingError().Replace(e.MessageText, "")) ?? Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// A question for the seller (the Trade Me way): authenticated members ask, the seller answers, the answer is public.
    /// The database checks the rest (no contact details, ten an hour).
    /// </summary>
    internal static async Task<IResult> Ask(HttpContext ctx, Db db, Limits limits, Settings settings, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in to ask a question.", 401);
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
        if (ctx.Member() is not { } who) return Members.Fail("Sign in first.", 401);
        if (!await limits.AllowAsync($"feedback:{who.UserId}", 30, 3600)) return Members.Fail("Too many tries. Try again in a while.", 429);
        try
        {
            if (b.Truthy("invoiceId"))
            {
                if (b.Text("rating") is not { } rating || !Ratings.Contains(rating)) return Members.Fail("Choose positive, neutral or negative.");
                var comment = b.TextOrEmpty("comment");
                if (Words.CommentProblem(comment) is { } problem) return Members.Fail(problem);
                await db.ScalarAsync(who, "select leave_feedback($1::uuid, $2, $3)::text", [Js.String(b["invoiceId"]), rating, comment]);
            }
            else if (b.Truthy("id") && b.Text("reply") is { } reply)
            {
                if (Words.CommentProblem(reply) is { } problem && Js.Trim(reply).Length >= 1)
                    return Members.Fail(problem.Replace("Say a few words about the trade.", "Write a short reply.", StringComparison.Ordinal));
                await db.ScalarAsync(who, "select reply_feedback($1, $2)::text", [Js.Id(b.Number("id")), reply]);
            }
            else if (b.Truthy("id") && b.Text("report") is { } report)
            {
                if (Js.Trim(report).Length < 10) return Members.Fail("Tell us which rule it breaks, and why.");
                await db.ScalarAsync(who, "select report_feedback($1, $2)::text", [Js.Id(b.Number("id")), report]);
            }
            else return Members.Fail("Nothing to do.");
        }
        catch (PostgresException e)
        {
            return Members.Fail(ErrorWords.Feedback(e.MessageText));
        }
        outbox.Kick(ctx);
        return Results.Json(new { ok = true });
    }

    /// <summary>The member's member name: shown on their listings, profile and feedback (changed once every 30 days).</summary>
    internal static async Task<IResult> MemberName(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.Fail("Sign in first.", 401);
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
            return Members.Fail(ErrorWords.Feedback(e.MessageText));
        }
    }

    // what PostgREST put before a message ("ERROR: …"), as the website strips it
    [GeneratedRegex(@"^.*?ERROR:\s*")] private static partial Regex LeadingError();
}
