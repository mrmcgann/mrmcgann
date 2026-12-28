using System.Globalization;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Matching with Stripe (migration 72; the money engine, part 2), every hour from the clock and on Admin → Money:
/// <list type="number">
/// <item>Stripe's own record of the card payments it took over the last three days: one we haven't recorded (its webhook
/// never came) is recorded the way its webhook records it (<see cref="StripeWebhook.PaymentSucceededAsync"/>, a store's
/// month by <see cref="StripeWebhook.RecordStoreInvoiceAsync"/>).</item>
/// <item>Stripe's balance transactions from a day before the last one kept (so nothing is missed), oldest first, each
/// kept and posted once by the database (stripe_line(): Stripe's fee, a payout, a card payment matched to what we
/// recorded, or left for a person with why). A payment that isn't a top-up's or a listing fee's is asked after its
/// invoice (a store's month).</item>
/// <item>Card payments Stripe Radar blocked as too risky over the last few hours whose own message never came, kept once
/// (<see cref="CardBlocks"/>, migration 147).</item>
/// <item>What it found, for Site health and Admin → Money (stripe_mark()).</item>
/// </list>
/// Nothing from the last ten minutes (<see cref="Settle"/>: a webhook takes a moment), and nothing without a Stripe key.
/// </summary>
public sealed class StripeMatching(Db db, IPayments payments, ListingFees fees, ServiceSales services, ILogger<StripeMatching> log)
{
    /// <summary>The events that mean a card payment succeeded.</summary>
    public static readonly string[] PaidEvents = ["payment_intent.succeeded", "invoice.paid"];

    /// <summary>How far back a payment is looked for again (Stripe keeps events for 30 days).</summary>
    public static readonly TimeSpan HealWindow = TimeSpan.FromDays(3);

    /// <summary>The event that means a card payment failed (one Stripe Radar blocked is kept: migration 147).</summary>
    public static readonly string[] FailedEvents = ["payment_intent.payment_failed"];

    /// <summary>
    /// How far back a failed payment is looked at again: each run reads the last few hours (Stripe's own message is how a
    /// block is usually kept, and a run every hour reads each one about three times), so Stripe isn't asked about every
    /// failed payment of three days, every hour.
    /// </summary>
    public static readonly TimeSpan BlockWindow = TimeSpan.FromHours(3);

    /// <summary>How far back the first run reads Stripe's balance.</summary>
    public static readonly TimeSpan FirstWindow = TimeSpan.FromDays(35);

    /// <summary>
    /// What's newer than this waits for the next run: a webhook takes a moment, and a payment it's still on its way
    /// about would otherwise be recorded twice over (or left for a person) for nothing.
    /// </summary>
    public static readonly TimeSpan Settle = TimeSpan.FromMinutes(10);

    private const int MaxPages = 50;

    /// <summary>One run: what Stripe's mark now says (null without Stripe, or when Stripe didn't answer).</summary>
    public async Task<JsonObject?> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        if (!payments.Ready) return null;
        var healed = 0;
        string? after = null;
        for (var page = 0; page < MaxPages; page++)
        {
            var events = await payments.EventsAsync(PaidEvents, now - HealWindow, after);
            if (events is null) return null;
            foreach (var ev in events.Data.Where((e) => Settled(e, now)))
            {
                if (await HealAsync(ev, cancel)) healed++;
            }
            if (!events.HasMore || events.Data.Count == 0) break;
            after = (string?)events.Data[^1]["id"];
        }

        // card payments Stripe Radar blocked whose message never came (migration 147), kept once whoever gets there first
        var blocks = 0;
        after = null;
        for (var page = 0; page < MaxPages; page++)
        {
            var failed = await payments.EventsAsync(FailedEvents, now - BlockWindow, after);
            if (failed is null) break;
            foreach (var ev in failed.Data.Where((e) => Settled(e, now)))
            {
                if (ev["data"]?["object"] is JsonObject intent && await CardBlocks.RecordAsync(db, payments, intent, cancel)) blocks++;
            }
            if (!failed.HasMore || failed.Data.Count == 0) break;
            after = (string?)failed.Data[^1]["id"];
        }
        if (blocks > 0) log.LogWarning("Kept {Blocks} card payments Stripe blocked from Stripe's events: their webhook never came", blocks);

        var last = await db.ScalarAsync(Caller.Service, "select extract(epoch from max(created))::bigint::text from stripe_lines", [], cancel);
        var since = last is null ? now - FirstWindow : DateTimeOffset.FromUnixTimeSeconds(long.Parse(last, CultureInfo.InvariantCulture)).AddDays(-1);
        var lines = new List<JsonObject>();
        after = null;
        for (var page = 0; page < MaxPages; page++)
        {
            var txns = await payments.BalanceTransactionsAsync(since, after);
            if (txns is null) return null;
            lines.AddRange(txns.Data.Where((t) => Settled(t, now)));
            if (!txns.HasMore || txns.Data.Count == 0) break;
            if (page == MaxPages - 1) log.LogWarning("Matching with Stripe read {Pages} pages of its balance and stopped: the oldest wait", MaxPages);
            after = (string?)txns.Data[^1]["id"];
        }
        var read = 0;
        foreach (var t in lines.OrderBy((x) => Js.Number(x["created"])).ThenBy((x) => (string?)x["id"], StringComparer.Ordinal))
        {
            if (await KeepAsync(t, cancel)) read++;
        }
        return JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select stripe_mark($1::jsonb)::text",
            [Db.Json(new JsonObject { ["healed"] = healed, ["read"] = read, ["blocks"] = blocks }.ToJsonString())], cancel) ?? "null") as JsonObject;
    }

    /// <summary>Whether something Stripe sent happened long enough ago to act on (<see cref="Settle"/>).</summary>
    private static bool Settled(JsonObject x, DateTimeOffset now) => Js.Number(x["created"]) is var t && double.IsFinite(t) && t <= (now - Settle).ToUnixTimeSeconds();

    /// <summary>One of Stripe's events: a card payment recorded now if it wasn't (true), else nothing.</summary>
    private async Task<bool> HealAsync(JsonObject ev, CancellationToken cancel)
    {
        if (ev["data"]?["object"] is not JsonObject obj) return false;
        try
        {
            switch ((string?)ev["type"])
            {
                case "payment_intent.succeeded":
                {
                    var meta = obj["metadata"] as JsonObject ?? [];
                    var kind = (string?)meta["kind"];
                    var intent = (string?)obj["id"] ?? "";
                    var waiting = kind switch
                    {
                        "topup" when Js.Id(Js.StringToNumber(Js.String(meta["topup_id"]))) is { } topup =>
                            await db.ScalarAsync(Caller.Service, "select status from balance_topups where id = $1", [topup], cancel) == "pending",
                        "listing_fee" => await db.ScalarAsync(Caller.Service, "select id::text from listing_fees where stripe_payment_intent = $1 limit 1", [intent], cancel) is null,
                        // another background check or a history report (migration 159): made to be paid for, and nothing's come in
                        "service" when Js.Id(Js.StringToNumber(Js.String(meta["service_id"]))) is { } service =>
                            await db.ScalarAsync(Caller.Service, "select status from service_sales where id = $1", [service], cancel) == "started",
                        // a business's account (migration 82): not yet recorded as in
                        "billing" => await db.ScalarAsync(Caller.Service, "select id::text from billing_payments where stripe_payment_intent = $1 and status = 'paid' limit 1", [intent], cancel) is null,
                        _ => false,
                    };
                    if (!waiting) return false;
                    await StripeWebhook.PaymentSucceededAsync(db, fees, obj, payments, services);
                    log.LogWarning("Recorded {Kind} payment {Intent} from Stripe's events: its webhook never came", kind, intent);
                    return true;
                }
                case "invoice.paid":
                {
                    var id = (string?)obj["id"] ?? "";
                    if (await db.ScalarAsync(Caller.Service, "select id::text from store_payments where stripe_invoice = $1", [id], cancel) is not null) return false;
                    if (!await StripeWebhook.RecordStoreInvoiceAsync(db, obj, payments)) return false;
                    log.LogWarning("Recorded store invoice {Invoice} from Stripe's events: its webhook never came", id);
                    return true;
                }
            }
        }
        catch (PostgresException e)
        {
            log.LogWarning(e, "A payment from Stripe's events couldn't be recorded");
        }
        return false;
    }

    /// <summary>
    /// One of Stripe's balance transactions, kept and posted once (stripe_line()). One already settled is left alone; a
    /// payment or refund that isn't a top-up's or a listing fee's is asked after its invoice first. True when it was read.
    /// </summary>
    private async Task<bool> KeepAsync(JsonObject t, CancellationToken cancel)
    {
        var line = Line(t);
        var id = (string?)line["id"];
        if (string.IsNullOrEmpty(id)) return false;
        var intent = (string?)line["intent"];
        var state = await db.ScalarAsync(Caller.Service, """
            select case when exists (select 1 from stripe_lines where id = $1 and (problem is null or resolved_at is not null)) then 'settled'
                        when $2::text is null or exists (select 1 from stripe_payment_of($2, null)) then 'ours' else 'ask' end
            """, [id, intent], cancel);
        if (state == "settled") return false;
        var category = (string?)line["category"];
        if (state == "ask" && intent is not null && category is "charge" or "refund") line["invoice"] = await payments.InvoiceForIntentAsync(intent);
        try
        {
            await db.ScalarAsync(Caller.Service, "select stripe_line($1::jsonb)::text", [Db.Json(line.ToJsonString())], cancel);
            return true;
        }
        catch (PostgresException e)
        {
            log.LogWarning(e, "Stripe's balance line {Id} couldn't be kept", id);
            return false;
        }
    }

    /// <summary>
    /// What the database keeps of a balance transaction: its id, when, what kind, its amounts in cents (the GST in Stripe's
    /// fee from the fee's tax lines), what it's from, and the card payment it's for (a charge's, or a refund's).
    /// </summary>
    public static JsonObject Line(JsonObject t)
    {
        var source = t["source"];
        var gst = (t["fee_details"] as JsonArray ?? []).Where((d) => (string?)d?["type"] == "tax").Sum((d) => Js.Number(d?["amount"]) is var a && double.IsFinite(a) ? a : 0);
        return new JsonObject
        {
            ["id"] = t["id"]?.DeepClone(),
            ["created"] = t["created"]?.DeepClone(),
            ["type"] = t["type"]?.DeepClone(),
            ["category"] = t["reporting_category"]?.DeepClone(),
            ["amount"] = t["amount"]?.DeepClone(),
            ["fee"] = t["fee"]?.DeepClone(),
            ["fee_gst"] = gst,
            ["net"] = t["net"]?.DeepClone(),
            ["currency"] = t["currency"]?.DeepClone(),
            ["source"] = StripeWebhook.IdOf(source),
            ["intent"] = source is JsonObject s ? StripeWebhook.IdOf(s["payment_intent"]) : null,
            ["description"] = t["description"]?.DeepClone(),
        };
    }
}
