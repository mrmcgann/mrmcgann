using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The member's Tyrebiter balance (migration 50; register section 27), as src/app/api/balance and
/// src/lib/balanceServer.ts run it. GET: the balance, authentication, entries, top-ups waiting and withdrawals.
/// POST { op }: "topup" (Stripe's page for a card, or with sheet: true the app's card sheet; a reference for PayID or a
/// bank transfer), "confirm" and "confirm-intent" (back from Stripe), "cancel-topup", "withdraw", "cancel-withdrawal".
/// The balance only ever pays Tyrebiter's own fees; the database keeps it that way.
/// </summary>
public static partial class BalanceEndpoints
{
    public static void MapBalanceEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/balance", Get);
        app.MapGet("/api/balance/gst-receipts", GstReceipts);
        app.MapPost("/api/balance", Post).RequireRateLimiting("member");
    }

    /// <summary>The member's months with a GST receipt ready, newest first: the month, its total and how many fees (my_gst_receipts()).</summary>
    internal static async Task<IResult> GstReceipts(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json(await db.ScalarAsync(who, "select my_gst_receipts()::text"));
    }

    internal static async Task<IResult> Get(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select my_balance()::text"));
        }
        catch (PostgresException)
        {
            return Members.Fail("We couldn't load your balance. Try again.");
        }
    }

    internal static async Task<IResult> Post(HttpContext ctx, Db db, Limits limits, IPayments payments, Outbox outbox, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"balance:{who.UserId}", 40, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        var log = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Balance");
        var op = b.TextOrEmpty("op");
        try
        {
            switch (op)
            {
                case "confirm":
                    return Results.Json(new { ok = await ConfirmAsync(db, payments, b.TextOrEmpty("sessionId"), who.UserId!.Value, intent: false) });
                case "confirm-intent":
                    return Results.Json(new { ok = await ConfirmAsync(db, payments, b.TextOrEmpty("intentId"), who.UserId!.Value, intent: true) });
                case "topup":
                {
                    var amount = Amount(b);
                    if (!(amount > 0)) return Members.Fail("Enter how much to top up.");
                    var back = Words.SafePath(Js.String(b.Truthy("back") ? b["back"] : JsonValue.Create("/account/balance")), "/account/balance");
                    if (back.Length == 0) back = "/account/balance";
                    var method = b.Truthy("method") ? Js.String(b["method"]) : "card";
                    var sheet = b["sheet"] is JsonValue s && s.GetValueKind() == System.Text.Json.JsonValueKind.True;
                    return await TopupAsync(ctx, db, payments, outbox, site.Value, who, amount, method, back, sheet, log);
                }
                case "cancel-topup":
                    await db.ScalarAsync(who, "select cancel_topup($1)::text", [Js.Id(b.Number("id"))]);
                    return Results.Json(new { ok = true });
                case "withdraw":
                {
                    var amount = Amount(b);
                    var name = Js.Trim(b.TextOrEmpty("name"));
                    var bsb = NotDigit().Replace(b.TextOrEmpty("bsb"), "");
                    var account = NotDigit().Replace(b.TextOrEmpty("account"), "");
                    if (name.Length < 2) return Members.Fail("Enter the name on the bank account.");
                    if (bsb.Length != 6) return Members.Fail("A BSB is 6 digits.");
                    if (account.Length is < 5 or > 10) return Members.Fail("Check the account number (5 to 10 digits).");
                    var withdrawal = await db.ScalarAsync(who, "select request_withdrawal($1::numeric, $2, $3, $4)::text", [double.IsNaN(amount) ? null : amount, name, bsb, account]);
                    outbox.Kick(ctx);
                    return Edge.Json($"{{\"ok\":true,\"withdrawal\":{withdrawal ?? "null"}}}");
                }
                case "cancel-withdrawal":
                    await db.ScalarAsync(who, "select cancel_withdrawal($1)::text", [Js.Id(b.Number("id"))]);
                    return Results.Json(new { ok = true });
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, log));
        }
    }

    /// <summary>An amount as the website reads it: only its digits and dots, to the cent (Math.round(… * 100) / 100).</summary>
    private static double Amount(Body b)
    {
        var raw = b.Has("amount") && b["amount"] is not null ? Js.String(b["amount"]) : "";
        return Js.Round(Js.StringToNumber(NotAmount().Replace(raw, "")) * 100) / 100;
    }

    private static async Task<IResult> TopupAsync(HttpContext ctx, Db db, IPayments payments, Outbox outbox, SiteOptions site, Caller who, double amount,
        string method, string back, bool sheet, ILogger log)
    {
        var json = await db.ScalarAsync(who, "select topup_start($1::numeric, $2)::text", [amount, method]);
        var topup = JsonNode.Parse(json!)!.AsObject();
        if ((string?)topup["method"] != "card") return Results.Json(new { topup });
        var charge = new TopupCharge((long)topup["id"]!, (decimal)topup["amount"]!, (decimal)topup["fee"]!, (decimal)topup["total"]!,
            (string)topup["reference"]!, who.UserId!.Value, who.Email);
        if (!payments.Ready)
        {
            if (!site.TestMode) return Members.Fail("Card top-ups aren't set up yet. Use PayID or a bank transfer.");
            // test mode without Stripe: paid at once
            await RecordAsync(db, charge.TopupId, $"test_topup_{charge.TopupId}", null);
            outbox.Kick(ctx);
            return Results.Json(new { topup, paid = true });
        }
        try
        {
            if (sheet)
            {
                var secret = await payments.TopupSheetAsync(charge);
                return secret is null ? Members.Fail("Stripe didn't start the payment. Try again.") : Results.Json(new { topup, clientSecret = secret });
            }
            var sep = back.Contains('?', StringComparison.Ordinal) ? '&' : '?';
            var url = await payments.TopupCheckoutAsync(charge, $"{site.SiteUrl}{back}{sep}topup={charge.TopupId}&session={{CHECKOUT_SESSION_ID}}", $"{site.SiteUrl}{back}");
            return url is null ? Members.Fail("Stripe didn't start the payment. Try again.") : Results.Json(new { topup, url });
        }
        catch (Stripe.StripeException e)
        {
            log.LogError(e, "Stripe refused a top-up");
            return Members.Fail("Stripe didn't start the payment. Try again.");
        }
    }

    /// <summary>
    /// Back from Stripe (or the app's card sheet finished): the top-up is recorded if Stripe says it's paid, it's a
    /// top-up, and it's this member's. Stripe's webhook records it too; the same payment counts once.
    /// </summary>
    private static async Task<bool> ConfirmAsync(Db db, IPayments payments, string id, Guid userId, bool intent)
    {
        if (!payments.Ready || !(intent ? IntentId() : SessionId()).IsMatch(id)) return false;
        var p = intent ? await payments.IntentAsync(id) : await payments.CheckoutAsync(id);
        if (p is null || !p.Paid || p.Metadata.GetValueOrDefault("kind") != "topup" || p.Metadata.GetValueOrDefault("user_id") != userId.ToString()) return false;
        if (Js.Id(Js.StringToNumber(p.Metadata.GetValueOrDefault("topup_id") ?? "")) is not { } topupId) return false;
        var recorded = await RecordAsync(db, topupId, p.ProviderRef, p.AmountCents / 100m);
        await CardAsync(db, payments, topupId, p.ProviderRef);
        return recorded;
    }

    /// <summary>
    /// The card a top-up was paid with, as Stripe describes it (its code for the card, never the number: migration 99), so
    /// our team can see two accounts topping up with one card, and how risky Stripe Radar rated the payment (migration
    /// 100: part of the member's risk score). Kept once (topup_card()); a top-up is recorded whether or not this works.
    /// </summary>
    internal static async Task CardAsync(Db db, IPayments payments, long topupId, string intentId)
    {
        if (!payments.Ready || !IntentId().IsMatch(intentId)) return;
        try
        {
            if (await payments.CardAsync(intentId) is { } card)
                await db.ScalarAsync(Caller.Service, "select topup_card($1, $2, $3, $4, $5, $6, $7)::text",
                    [topupId, card.Fingerprint, card.Brand, card.Last4, card.Country, card.Risk, card.RiskScore]);
        }
        catch (PostgresException)
        {
            // the top-up stands; the card is only something staff look at
        }
    }

    /// <summary>record_topup(): once per top-up, whoever gets there first (this, the member's return or the webhook).</summary>
    internal static async Task<bool> RecordAsync(Db db, long topupId, string providerRef, decimal? received)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, "select record_topup($1, $2, $3)::text", [topupId, providerRef, received]);
            return true;
        }
        catch (PostgresException)
        {
            return false;
        }
    }

    [GeneratedRegex("[^0-9.]")] private static partial Regex NotAmount();
    [GeneratedRegex("[^0-9]")] private static partial Regex NotDigit();
    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex SessionId();
    [GeneratedRegex("^pi_[A-Za-z0-9_]+\\z")] private static partial Regex IntentId();
}
