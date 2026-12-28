using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Card payments Stripe blocked as too risky (migration 147): a card payment to us that failed (Stripe's message
/// payment_intent.payment_failed, or matching with Stripe when that message never came) is looked up once by the attempt
/// Stripe made (its charge), and kept when Stripe Radar blocked it, by its default rule (the highest risk) or one of its
/// rules (card_block()): with whose it was, what it was for, the card tried (Stripe's code for it, never the number) and
/// Radar's rating. It counts in the member's risk score, links the accounts the card was tried on, and our team sees it on
/// the member's page. Nothing else is kept: a bank's decline, or Stripe's Adaptive Acceptance (a payment the bank's
/// unlikely to approve), isn't about fraud. Whatever this does, the payment's own failure is handled as before.
/// </summary>
public static partial class CardBlocks
{
    /// <summary>The blocks that are Stripe Radar's (card_block_limits()'s reasons).</summary>
    public static readonly string[] Reasons = ["highest_risk_level", "rule"];

    /// <summary>Whether Stripe's record of an attempt is a block by Stripe Radar.</summary>
    public static bool IsRadarBlock(ChargeFacts c) => c is { Type: "blocked" } && Reasons.Contains(c.Reason);

    /// <summary>
    /// A payment intent Stripe says failed: its latest attempt kept if Stripe Radar blocked it (true), else nothing. Stripe is
    /// asked about an attempt only once it's known not to be kept already. A payment of ours names its member and what it
    /// was for in its metadata (a top-up, a listing fee, a background check or history report, or monthly invoicing); a store's month carries nothing of ours, so
    /// one Stripe can't tie to a store by its customer is looked up by its invoice's subscription.
    /// </summary>
    public static async Task<bool> RecordAsync(Db db, IPayments? payments, JsonObject intent, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(intent);
        if (payments is not { Ready: true }) return false;
        var id = (string?)intent["id"];
        if (id is null || !IntentId().IsMatch(id)) return false;
        var error = intent["last_payment_error"] as JsonObject;
        // only an attempt Stripe made with a card (a charge): one that never got that far can't have been blocked
        if (error?["payment_method"] is JsonObject method && (string?)method["type"] is { } type && type != "card") return false;
        var charge = StripeWebhook.IdOf(error?["charge"]) ?? StripeWebhook.IdOf(intent["latest_charge"]);
        if (charge is null || !ChargeId().IsMatch(charge)) return false;
        try
        {
            if (await db.ScalarAsync(Caller.Service, "select card_block_known($1)::text", [charge], cancel) == "true") return false;
            if (await payments.ChargeAsync(charge) is not { } c || !IsRadarBlock(c)) return false;
            var meta = intent["metadata"] as JsonObject ?? [];
            string? M(string key) => (string?)meta[key] is { Length: > 0 } v ? v : null;
            var kind = M("kind");
            var item = kind switch
            {
                "topup" => M("topup_id"),
                "listing_fee" => M("lot_id"),
                "service" => M("service_id"),
                "billing" => M("payment_id"),
                "store" => M("store_id"),
                _ => null,
            };
            var user = M("user_id") ?? M("seller_id") ?? M("owner_id");
            // a store's month: its subscription's metadata says whose, when its customer isn't known to us yet (its first month)
            if (kind is null && await payments.InvoiceForIntentAsync(id) is { } invoice && await payments.InvoiceJsonAsync(invoice) is { } inv)
            {
                var sub = (inv["parent"]?["subscription_details"]?["metadata"] ?? inv["subscription_details"]?["metadata"]) as JsonObject;
                if ((string?)sub?["kind"] == "store")
                {
                    kind = "store";
                    item = (string?)sub["store_id"];
                    user ??= (string?)sub["owner_id"];
                }
            }
            var body = new JsonObject
            {
                ["charge"] = c.Id, ["intent"] = c.IntentId ?? id, ["type"] = c.Type, ["reason"] = c.Reason, ["kind"] = kind, ["item"] = item, ["user"] = user,
                ["customer"] = c.CustomerId ?? StripeWebhook.IdOf(intent["customer"]), ["amount"] = c.AmountCents, ["currency"] = c.Currency, ["at"] = c.Created,
                ["risk"] = c.Risk, ["score"] = c.RiskScore, ["fingerprint"] = c.Fingerprint, ["brand"] = c.Brand, ["last4"] = c.Last4, ["country"] = c.Country,
            };
            return await db.ScalarAsync(Caller.Service, "select card_block($1::jsonb)::text", [Db.Json(body.ToJsonString())], cancel) == "true";
        }
        catch (PostgresException)
        {
            // the payment failed either way; a block is only something our team looks at
            return false;
        }
    }

    [GeneratedRegex("^pi_[A-Za-z0-9_]+\\z")] private static partial Regex IntentId();
    [GeneratedRegex("^ch_[A-Za-z0-9_]+\\z")] private static partial Regex ChargeId();
}
