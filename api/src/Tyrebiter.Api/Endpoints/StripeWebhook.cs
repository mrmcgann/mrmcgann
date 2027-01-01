using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Notes for Site health (health_marks; mark() in src/lib/health.ts): when something last happened, at most once a minute
/// for each kind, so a flood never floods the database.
/// </summary>
public sealed class HealthMarks(Db db, ILogger<HealthMarks> log)
{
    private readonly ConcurrentDictionary<string, long> last = new();

    public async Task MarkAsync(string key, JsonObject? value = null)
    {
        var now = Environment.TickCount64;
        if (last.TryGetValue(key, out var at) && now - at < 60_000) return;
        last[key] = now;
        try
        {
            await db.ScalarAsync(Caller.Service, """
                insert into health_marks (key, at, value) values ($1, now(), $2) on conflict (key) do update set at = excluded.at, value = excluded.value
                """, [key, Db.Json(value?.ToJsonString() ?? "{}")]);
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException)
        {
            log.Log(DbTrouble.Level(e), e, "Couldn't note {Key} for Site health", key);
        }
    }
}

/// <summary>
/// Stripe's messages (src/app/api/stripe/webhook): each is checked against the endpoint's signing secret, then a paid
/// top-up, listing fee, background check, history report or invoice is recorded (once: the member's return records it too), a store's month is recorded
/// or its subscription ended, and an ID check's result is saved. A card payment that failed because Stripe Radar
/// blocked it as too risky is kept for our team (migration 147: <see cref="CardBlocks"/>). Stripe's own shapes are read
/// as JSON, so a new API version changes nothing here.
/// </summary>
public static class StripeWebhook
{
    public static void MapStripeWebhook(this IEndpointRouteBuilder app) => app.MapPost("/api/stripe/webhook", Receive);

    internal static string? IdOf(JsonNode? v) => v switch
    {
        JsonValue s when s.GetValueKind() == JsonValueKind.String => s.GetValue<string>(),
        JsonObject o => (string?)o["id"],
        _ => null,
    } is { Length: > 0 } id ? id : null;

    internal static async Task<IResult> Receive(HttpContext ctx, IPayments payments, IConfiguration config, Db db, ListingFees fees, Outbox outbox,
        HealthMarks health, AutoPay autopay, ServiceSales services)
    {
        var secret = config["Stripe:WebhookSecret"];
        if (!payments.Ready || string.IsNullOrEmpty(secret) || secret == "none") return Results.Text("Not configured", statusCode: 400);
        string body;
        using (var reader = new StreamReader(ctx.Request.Body))
            body = await reader.ReadToEndAsync(ctx.RequestAborted);
        try
        {
            Stripe.EventUtility.ValidateSignature(body, ctx.Request.Headers["Stripe-Signature"].ToString(), secret);
        }
        catch (Stripe.StripeException)
        {
            // anyone can post here, so one bad signature isn't an error; Site health warns if Stripe's own keep being
            // turned away (usually the signing secret isn't this endpoint's)
            await health.MarkAsync("stripe_webhook_bad");
            return Results.Text("Bad signature", statusCode: 400);
        }
        var ev = JsonNode.Parse(body)!;
        var type = (string?)ev["type"] ?? "";
        var obj = ev["data"]?["object"] as JsonObject ?? [];
        await health.MarkAsync("stripe_webhook", new JsonObject { ["type"] = type });
        switch (type)
        {
            // a store's month (migration 49): recorded once, whichever comes first
            case "invoice.paid":
                await RecordStoreInvoiceAsync(db, obj, payments);
                break;
            case "customer.subscription.deleted":
                if ((string?)obj["metadata"]?["kind"] == "store") await StoreEndedAsync(db, obj);
                break;
            case "identity.verification_session.verified" or "identity.verification_session.requires_input" or "identity.verification_session.canceled":
                if ((string?)obj["id"] is { } session) await SyncIdentityAsync(db, payments, ctx.RequestServices.GetRequiredService<Vault>(), session);
                break;
            case "payment_intent.succeeded":
                if (await PaymentSucceededAsync(db, fees, obj, payments, services)) outbox.Kick(ctx);
                break;
            // a card saved in the app's sheet or on Stripe's page (migration 132): kept once, as the member's return keeps it
            case "setup_intent.succeeded":
                if ((string?)obj["metadata"]?["kind"] == "saved_card" && (string?)obj["id"] is { } setup) await CardsEndpoints.RecordAsync(db, payments, setup, null);
                // AutoPay's card check passed (migration 133): on, whether this or the member's return gets there first
                else if ((string?)obj["metadata"]?["kind"] == "autopay" && (string?)obj["id"] is { } check)
                {
                    await autopay.CheckedAsync(null, check);
                    outbox.Kick(ctx);
                }
                break;
            // a saved card's new expiry or number from the bank (Stripe's card updater), and a card Stripe says is gone
            case "payment_method.automatically_updated":
                if ((string?)obj["id"] is { } updated && obj["card"] is JsonObject card)
                    await db.ScalarAsync(Caller.Service, "select saved_card_updated($1, $2, $3, $4, $5, $6)::text",
                        [updated, (string?)card["brand"], (string?)card["last4"], ExpPart(card["exp_month"]), ExpPart(card["exp_year"]), (string?)card["fingerprint"]]);
                break;
            case "payment_method.detached":
                if ((string?)obj["id"] is { } gone) await db.ScalarAsync(Caller.Service, "select saved_card_gone($1)::text", [gone]);
                break;
            // a direct debit (or card) for a business's monthly invoice that didn't go through (migration 82)
            case "payment_intent.payment_failed":
                if ((string?)obj["metadata"]?["kind"] == "billing")
                {
                    await Invoicing.StripeFailedAsync(db, obj["metadata"] as JsonObject ?? [], (string?)obj["id"] ?? "", (string?)obj["last_payment_error"]?["message"]);
                    outbox.Kick(ctx);
                }
                // an AutoPay charge that didn't go through (migration 133): it goes off, and the member's told
                else if (obj["metadata"]?["autopay"] is not null)
                {
                    await AutoPay.StripeSaidAsync(db, obj["metadata"] as JsonObject ?? [], (string?)obj["id"] ?? "", "failed", (string?)obj["last_payment_error"]?["message"]);
                    outbox.Kick(ctx);
                }
                // any card payment to us Stripe Radar blocked as too risky (migration 147): counted in its member's risk score
                await CardBlocks.RecordAsync(db, payments, obj, ctx.RequestAborted);
                break;
            // (whatever else Stripe tells us needs nothing done)
            default:
                break;
        }
        return Results.Text("ok");
    }

    /// <summary>
    /// A card payment Stripe says succeeded (its webhook, or matching with Stripe when the webhook never came): an invoice's,
    /// a listing fee, a top-up, or another background check or a history report (migration 159), each recorded once whoever
    /// gets there first. True when there's a notice waiting to go.
    /// </summary>
    internal static async Task<bool> PaymentSucceededAsync(Db db, ListingFees fees, JsonObject obj, IPayments? payments = null, ServiceSales? services = null)
    {
        var meta = obj["metadata"] as JsonObject ?? [];
        string? M(string key) => (string?)meta[key] is { Length: > 0 } v ? v : null;
        var intent = (string?)obj["id"] ?? "";
        var received = Js.Number(obj["amount_received"]) is var r && double.IsFinite(r) && r != 0 ? (decimal)r / 100 : 0;
        // any payment for an invoice (the old card charges, a pay-now, or one that was "processing")
        if (M("invoice_id") is { } invoice && M("kind") != "cancel_fee" && Guid.TryParse(invoice, out var invoiceId)) await MarkInvoicePaidAsync(db, invoiceId, intent);
        // a seller's listing fee (migration 44): recorded once, whether this or their return from Stripe comes first; and what
        // they paid to list goes live, so closing the page or the app on the way back never leaves it a draft
        if (M("kind") == "listing_fee" && M("lot_id") is { } lot && M("seller_id") is { } seller && Guid.TryParse(seller, out var sellerId))
        {
            var lotId = Js.Id(Js.StringToNumber(lot));
            var recorded = await fees.RecordAsync(lotId, sellerId, received, intent, Plans.FromMeta(M("plan")), atOnce: M("saved_card") is not null);
            if (recorded.Ok && lotId is { } id) await fees.PublishAsync(id, sellerId);
        }
        // a top-up to the balance (migration 50): recorded once, whether this or the member's return comes first
        if (M("kind") == "topup" && M("topup_id") is { } topup && Js.Id(Js.StringToNumber(topup)) is { } topupId)
        {
            await BalanceEndpoints.RecordAsync(db, topupId, intent, received, atOnce: M("saved_card") is not null || M("autopay") is not null);
            if (payments is not null) await BalanceEndpoints.CardAsync(db, payments, topupId, intent);
            // an AutoPay charge's top-up (migration 133): the week's charge is paid too
            if (M("autopay") is not null) await AutoPay.StripeSaidAsync(db, meta, intent, "paid", null);
            return true;
        }
        // another background check, or a history report: done straight away, whether or not its buyer came back to the page
        if (M("kind") == "service" && services is not null && M("service_id") is { } service && Js.Id(Js.StringToNumber(service)) is { } serviceId)
        {
            await services.RecordAsync(serviceId, intent, received);
            return true;
        }
        // a business's account paid (migration 82): its direct debit or card on the due day, or Pay now on Stripe's page; paid
        // by card, the card and Stripe's rating of the payment are kept (migration 130)
        if (M("kind") == "billing")
        {
            await Invoicing.StripePaidAsync(db, meta, intent, received);
            await PaymentCards.RecordAsync(db, payments, "billing", intent);
            return true;
        }
        return false;
    }

    /// <summary>A card's expiry month or year as Stripe sends it (a number), or 0 (the database keeps nothing it can't read).</summary>
    private static int ExpPart(JsonNode? v) => Js.Number(v) is var n && double.IsFinite(n) && n is >= 1 and <= 9999 ? (int)n : 0;

    /// <summary>markInvoicePaid(): an invoice still waiting on its card payment is paid (or its deposit is).</summary>
    private static async Task MarkInvoicePaidAsync(Db db, Guid invoiceId, string intent) => await db.ScalarAsync(Caller.Service, """
        update invoices set status = case when mode = 'card' then 'paid' else 'deposit_paid' end, paid_at = now(), stripe_payment_intent = $2, failure_reason = null
        where id = $1 and status in ('pending_charge', 'charging', 'payment_failed')
        """, [invoiceId, intent]);

    /// <summary>
    /// recordStoreInvoice(): a paid invoice, if it's a store's (any API version's shape: the subscription on the invoice,
    /// or on its parent). The one-off setup is the invoice's lines that don't repeat, kept on its own line. With Stripe,
    /// the card it was paid with and Stripe's rating of the payment are kept too (migration 130: <see cref="PaymentCards"/>).
    /// </summary>
    internal static async Task<bool> RecordStoreInvoiceAsync(Db db, JsonObject inv, IPayments? payments = null)
    {
        var sub = IdOf(inv["subscription"]) ?? IdOf(inv["parent"]?["subscription_details"]?["subscription"]);
        var meta = (inv["parent"]?["subscription_details"]?["metadata"] ?? inv["subscription_details"]?["metadata"]) as JsonObject ?? [];
        var metaStore = meta["store_id"];
        if (sub is null && !Js.Truthy(metaStore)) return false;
        var n = metaStore is null ? double.NaN : Js.Number(metaStore);
        long? storeId = double.IsNaN(n) || n == 0 ? null : (long)n;
        if (storeId is null && sub is not null && await db.ScalarAsync(Caller.Service, "select store_id from store_private where stripe_subscription = $1 limit 1", [sub]) is { } s)
            storeId = long.Parse(s, CultureInfo.InvariantCulture);
        if (storeId is null || (Js.Truthy(meta["kind"]) && (string?)meta["kind"] != "store")) return false;
        var lines = inv["lines"]?["data"] as JsonArray ?? [];
        var period = lines.Count > 0 ? lines[0]?["period"] : null;
        static DateTimeOffset? At(JsonNode? t) => Js.Truthy(t) ? DateTimeOffset.FromUnixTimeSeconds((long)Js.Number(t)) : null;
        var setup = lines.Where((l) => l?["price"] is JsonObject price ? !Js.Truthy(price["recurring"]) : !Js.Truthy(l?["parent"]?["subscription_item_details"]))
            .Sum((l) => Js.Number(l?["amount"]) is var a && double.IsFinite(a) ? (decimal)a : 0) / 100;
        var invoiceId = (string?)inv["id"] ?? "";
        try
        {
            // a dealer package changed to a dearer one charges the rest of the month on its own invoice (migration 75)
            await db.ScalarAsync(Caller.Service, "select record_store_payment($1, $2, $3, $4, $5, $6, $7, $8)::text",
                [storeId, (Js.Number(inv["amount_paid"]) is var p && double.IsFinite(p) ? (decimal)p : 0) / 100, invoiceId,
                 At(period?["start"]) ?? DateTimeOffset.UtcNow, At(period?["end"]) ?? DateTimeOffset.UtcNow.AddDays(31), IdOf(inv["customer"]), sub,
                 (string?)inv["billing_reason"] == "subscription_update"]);
        }
        catch (PostgresException)
        {
            return false;
        }
        if (setup > 0) await db.ScalarAsync(Caller.Service, "update store_payments set setup = $2 where stripe_invoice = $1", [invoiceId, setup]);
        await PaymentCards.RecordAsync(db, payments, "store", invoiceId, InvoiceIntentOf(inv));
        return true;
    }

    /// <summary>
    /// The payment intent that paid an invoice, as Stripe's message names it (an older API version names it on the invoice;
    /// a newer one lists the invoice's payments, when they're included), or null: then Stripe is asked.
    /// </summary>
    internal static string? InvoiceIntentOf(JsonObject inv)
    {
        ArgumentNullException.ThrowIfNull(inv);
        if (IdOf(inv["payment_intent"]) is { } intent) return intent;
        foreach (var p in (inv["payments"] as JsonObject)?["data"] as JsonArray ?? [])
        {
            if ((p as JsonObject)?["payment"] is JsonObject payment && payment["type"] is JsonValue t && t.GetValueKind() == JsonValueKind.String
                && t.GetValue<string>() == "payment_intent" && IdOf(payment["payment_intent"]) is { } paid)
                return paid;
        }
        return null;
    }

    /// <summary>storeSubscriptionEnded(): the store stays up until the end of the month paid for.</summary>
    private static async Task StoreEndedAsync(Db db, JsonObject sub)
    {
        var t = Js.Truthy(sub["ended_at"]) ? sub["ended_at"] : sub["current_period_end"];
        var until = Js.Truthy(t) ? DateTimeOffset.FromUnixTimeSeconds((long)Js.Number(t)) : DateTimeOffset.UtcNow;
        try
        {
            await db.ScalarAsync(Caller.Service, "select store_cancelled($1, $2)::text", [(string?)sub["id"] ?? "", until]);
        }
        catch (PostgresException)
        {
            // an unknown subscription: nothing to end
        }
    }

    /// <summary>
    /// syncIdentity(): an ID check's result, with the document's name and date of birth checked against the member's
    /// own details (verified only when they match). Theirs is only a mark (migration 183), so the document's is marked the same way.
    /// </summary>
    internal static async Task<string?> SyncIdentityAsync(Db db, IPayments payments, Vault vault, string sessionId)
    {
        var s = await payments.IdentityAsync(sessionId);
        if (s?.UserId is not { } user || !Guid.TryParse(user, out var userId)) return null;
        var p = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('first_name', first_name, 'last_name', last_name, 'dob', dob, 'mark', (select mark from member_ages a where a.user_id = profiles.id))::text from profiles where id = $1", [userId]) ?? "{}")!;
        static string Norm(string? v) => new((v ?? "").Trim().ToLowerInvariant().Where((c) => c is >= 'a' and <= 'z').ToArray());
        var status = "pending";
        if (s.Status == "verified")
        {
            var first = Norm((string?)p["first_name"]);
            var nameOk = Norm(s.LastName) == Norm((string?)p["last_name"]) && Norm(s.FirstName).StartsWith(first[..Math.Min(3, first.Length)], StringComparison.Ordinal);
            var dob = s.Dob?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var bornOk = dob is null || ((string?)p["mark"] is { } mark ? vault.Birthday(userId, dob) == mark : dob == (string?)p["dob"]);
            status = nameOk && bornOk ? "verified" : "failed";
        }
        else if (s.Status is "requires_input" or "canceled")
        {
            status = s.HasError ? "failed" : "pending";
        }
        await db.ScalarAsync(Caller.Service, "update profiles set id_status = $2, id_session_id = $3 where id = $1", [userId, status, sessionId]);
        return status;
    }
}
