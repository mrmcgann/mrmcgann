using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One refund flow for every fee of ours (migration 142; register section 91). The database decides everything (how much
/// is left, the GST, where it goes back to, the books and the adjustment note) and keeps the refund; this is what talks to
/// Stripe when it goes back to a card: Stripe's refund of that much of the payment (a store's month by the payment that
/// paid its invoice), fee_refund_card_done() once Stripe says it's made, fee_refund_card_waiting() while the bank's taking
/// its time, fee_refund_card_failed() if Stripe says no. Every Stripe refund carries our refund's id, so one whose call
/// never got an answer is found again rather than made twice; the clock asks again about those (the same key, within
/// minutes) and each hour about one on its way. Test payments ("test_…") are refunded at once.
/// </summary>
public sealed class FeeRefunds(Db db, IPayments payments, ILogger<FeeRefunds> log)
{
    /// <summary>
    /// A card refund the database has just made (pending): to Stripe now. What happened: "done", "pending" (on its way,
    /// or Stripe didn't answer: the clock asks again), or "failed", with the refund as fee_refund_card_done() answers it.
    /// </summary>
    public async Task<(string Status, JsonObject? Result)> ToCardAsync(long id, string intent, decimal amount)
    {
        if (intent.StartsWith("test_", StringComparison.Ordinal))
        {
            // a test payment (test mode, no Stripe): refunded at once
            return ("done", await DoneAsync(id, $"test_re_{id}"));
        }
        if (!payments.Ready) return ("pending", null);
        var pi = intent;
        if (intent.StartsWith("in_", StringComparison.Ordinal))
        {
            // a store's month is refunded through the payment that paid its invoice (migration 130's way of finding it)
            pi = await payments.IntentForInvoiceAsync(intent) ?? "";
            if (pi.Length == 0)
            {
                log.LogWarning("Refund {Id}: Stripe hasn't said which payment paid invoice {Invoice}", id, intent);
                return ("pending", null);
            }
        }
        FeeRefundOutcome r;
        try
        {
            r = await payments.RefundFeeAsync(new FeeRefundRequest(pi, (long)Math.Round(amount * 100m), id, $"fee-refund-{id}"));
        }
        catch (Exception e) when (e is Stripe.StripeException or HttpRequestException or TaskCanceledException)
        {
            log.LogError(e, "Stripe didn't answer refund {Id}", id);
            r = new FeeRefundOutcome("error", null, null);
        }
        return await RecordAsync(id, r);
    }

    private async Task<(string Status, JsonObject? Result)> RecordAsync(long id, FeeRefundOutcome r)
    {
        switch (r.Status)
        {
            case "succeeded":
                return ("done", await DoneAsync(id, r.Id));
            case "pending" when r.Id is { } refund:
                await db.ScalarAsync(Caller.Service, "select fee_refund_card_waiting($1, $2)::text", [id, refund]);
                return ("pending", null);
            case "failed":
                await db.ScalarAsync(Caller.Service, "select fee_refund_card_failed($1, $2)::text", [id, r.Failure ?? "Stripe didn't make the refund"]);
                return ("failed", new JsonObject { ["failure"] = r.Failure });
            default:
                // Stripe didn't answer: the clock asks again in a couple of minutes, the same refund
                return ("pending", null);
        }
    }

    private async Task<JsonObject?> DoneAsync(long id, string? refund) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select fee_refund_card_done($1, $2)::text", [id, refund]) ?? "null") as JsonObject;

    /// <summary>
    /// The clock: card refunds whose call never got an answer (the same refund asked for again: Stripe's record of it by our
    /// id, else the same key) and, each hour, those Stripe said are on their way. How many it asked about.
    /// </summary>
    public async Task<long> RunAsync(DateTimeOffset now)
    {
        var due = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select fee_refunds_pending($1)::text", [now.ToUniversalTime()]) ?? "[]") as JsonArray ?? [];
        var n = 0L;
        foreach (var x in due.OfType<JsonObject>())
        {
            var id = (long)Js.Number(x["id"]);
            try
            {
                if ((string?)x["refund"] is { Length: > 0 } refund)
                {
                    if (!payments.Ready) continue;
                    await RecordAsync(id, await payments.RefundStateAsync(refund));
                }
                else
                {
                    await ToCardAsync(id, (string?)x["intent"] ?? "", (decimal)Js.Number(x["amount"]));
                }
                n++;
            }
            catch (PostgresException e)
            {
                log.LogError(e, "Refund {Id} couldn't be recorded", id);
            }
        }
        return n;
    }

    /// <summary>Whether a refund back to this card payment can be made here: Stripe's set up, or it's a test payment.</summary>
    public bool CanRefund(string? intent) => intent is { Length: > 0 } i && (payments.Ready || i.StartsWith("test_", StringComparison.Ordinal));
}
