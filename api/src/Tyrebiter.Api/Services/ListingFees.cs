using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>What a plan costs a listing now (listing_quote()): its band, price, what's been paid, what's due, and the dealer package covering it.</summary>
public sealed record ListingQuote(Plan Plan, int Band, decimal Price, decimal Paid, decimal Due, bool HasPaid, bool More, string Status, Plan Current, JsonObject? Covered = null);

/// <summary>
/// How paying for a listing by card started: paid already; Stripe's page to go to (Url); in an app, the payment its own card
/// sheet takes (Intent, Secret) or, with Authenticate, a saved card's payment its Stripe SDK does the bank's check for; still
/// going through at the bank (Processing: Stripe's message records it once it's through); or why it didn't (Error).
/// </summary>
public sealed record FeeStart(string? Url = null, bool Paid = false, string? Error = null, string? Intent = null, string? Secret = null, bool Authenticate = false,
    bool Processing = false, string? Said = null, bool Down = false)
{
    public static FeeStart Refused(string error) => new(Error: error);
    public static readonly FeeStart Done = new(Paid: true);

    /// <summary>Stripe isn't answering, so there's no paying by card: nothing was charged.</summary>
    public static FeeStart CardsDown => new(Error: OutsideWords.Said("notCharged"), Down: true);

    /// <summary>Stripe never answered: whether it went through is being found out, and they're told not to pay again.</summary>
    public static FeeStart Checking => new(Processing: true, Said: OutsideWords.Said("checking"));

    /// <summary>And pressed again before we know.</summary>
    public static FeeStart StillChecking => new(Error: OutsideWords.Said("stillChecking"));
}

/// <summary>
/// The seller's listing fee (migrations 44 and 47; src/lib/listingFees.ts and publish.ts): a package and extras, priced by
/// the listing's band, paid on Stripe's own checkout page (in the apps, in their own card sheet) and recorded once Stripe says
/// it's paid (the return to the dashboard and the webhook both record it; the same payment counts once). Promoting a live
/// listing later pays only the difference; a plan already paid for needs no payment. Test mode without Stripe pretends.
/// </summary>
public sealed partial class ListingFees(Db db, IPayments payments, Notices notices, IOptions<SiteOptions> site, ILogger<ListingFees> log)
{
    private static decimal Dec(JsonNode? n) => n is null ? 0 : decimal.Parse(n.ToJsonString().Trim('"'), NumberStyles.Float, CultureInfo.InvariantCulture);

    public async Task<ListingQuote?> QuoteAsync(long lotId, Plan? plan)
    {
        string? json;
        try
        {
            json = await db.ScalarAsync(Caller.Service, "select listing_quote($1, $2::jsonb)::text", [lotId, plan is null ? DBNull.Value : Db.Json(plan.ToJson().ToJsonString())]);
        }
        catch (PostgresException)
        {
            return null;
        }
        if (JsonNode.Parse(json ?? "null") is not JsonObject q) return null;
        return new(new((string)q["package"]!, q["extras"]!.AsArray().Select((e) => (string)e!).ToList()), (int)Js.Number(q["band"]), Dec(q["price"]), Dec(q["paid"]),
            Dec(q["due"]), Js.Truthy(q["has_paid"]), Js.Truthy(q["more"]), (string?)q["status"] ?? "", Plans.Clean(q["current"]), q["covered"]?.DeepClone() as JsonObject);
    }

    /// <summary>
    /// Records a paid fee (once per payment) with the plan it bought, and tells the seller. Paid for something the listing
    /// already has (two payments at once), or for a listing that has since closed: the money goes straight back. A card
    /// payment's card and Stripe's rating of it are kept too (<see cref="PaymentCards"/>).
    /// </summary>
    public async Task<(bool Ok, string? Error)> RecordAsync(long? lotId, Guid sellerId, decimal amount, string intent, Plan? plan, bool atOnce = false)
    {
        var before = await db.ScalarAsync(Caller.Service, "select id from listing_fees where stripe_payment_intent = $1 limit 1", [intent]);
        try
        {
            await db.ScalarAsync(Caller.Service, "select record_listing_fee($1, $2, $3, $4, $5::jsonb)::text",
                [lotId, sellerId, amount, intent, plan is null ? DBNull.Value : Db.Json(plan.ToJson().ToJsonString())]);
        }
        catch (PostgresException e)
        {
            if (AlreadyHad().IsMatch(e.MessageText) && intent.StartsWith("pi_", StringComparison.Ordinal) && lotId is { } lot) await RefundAsync(intent, sellerId, amount, lot);
            return (false, e.MessageText);
        }
        if (before is null)
        {
            // (somebody went off to pay it, and has: `atOnce` is a saved card, paid where they were)
            if (!atOnce && intent.StartsWith("pi_", StringComparison.Ordinal)) Early.Journeys.Done("paid", "fee");
            var lot = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('title', title, 'status', status, 'package', package, 'extras', extras)::text from lots where id = $1", [lotId]) ?? "{}")!;
            var what = Plans.Name(new JsonObject { ["package"] = lot["package"]?.DeepClone(), ["extras"] = lot["extras"]?.DeepClone() });
            var title = (string?)lot["title"] is { Length: > 0 } t ? t : $"lot {lotId}";
            var paid = ErrorWords.Money((double)amount);
            // (its own "is live" notice follows as it goes live, straight away)
            await notices.QueueAsync(sellerId, "seller", $"Listing paid: {title}", (string?)lot["status"] == "live"
                    ? $"Thanks: we've received {paid} (including GST), and your listing is now {what}. Your tax invoice is in your seller dashboard."
                    : $"Thanks: we've received {paid} (including GST) for {what}. Your tax invoice is in your seller dashboard.",
                "/sell/dashboard", $"listing-fee:{intent}");
        }
        // the card it was paid with, and Stripe's rating of the payment (migration 130), whichever way it was recorded
        await PaymentCards.RecordAsync(db, payments, "listing_fee", intent);
        return (true, null);
    }

    private async Task RefundAsync(string intent, Guid sellerId, decimal amount, long lotId)
    {
        if (!await payments.RefundAsync(intent, $"listing-fee-refund-{intent}")) return;
        await notices.QueueAsync(sellerId, "seller", "We've refunded a payment",
            $"Your listing already had what you paid for (or had closed), so we've refunded {ErrorWords.Money((double)amount)} to your card. It usually shows within 5 to 14 business days, depending on your bank.",
            "/sell/dashboard", $"listing-fee-refund:{intent}:{lotId}");
    }

    /// <summary>
    /// Starts paying for a plan: Stripe's page for what's due, or with a saved card (migration 132) that card, the seller
    /// there for their bank's check (Stripe's page for it, back to My listings with ?fee= and Stripe's payment_intent), or
    /// (nothing due, or test mode without Stripe) applies it now. An <paramref name="app"/> never leaves for a page: a new
    /// card goes in its own card sheet, and its Stripe SDK does the bank's check; then it confirms the payment intent.
    /// </summary>
    public async Task<FeeStart> StartAsync(long lotId, Guid sellerId, Plan plan, string? email, long? card = null, bool app = false)
    {
        var lot = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('title', title, 'status', status, 'seller_id', seller_id)::text from lots where id = $1", [lotId]) ?? "null");
        if (lot is null || (string?)lot["seller_id"] != sellerId.ToString()) return FeeStart.Refused("We couldn't find that listing in your account.");
        var status = (string?)lot["status"];
        if (status is not ("draft" or "scheduled" or "live")) return FeeStart.Refused("This listing has closed.");
        if (await QuoteAsync(lotId, plan) is not { } q) return FeeStart.Refused("We couldn't price that. Try again.");
        if (status == "live" && !q.More) return FeeStart.Refused("Your listing already has all of that.");
        var want = q.Plan;
        if (q.Due <= 0)
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select apply_listing_plan($1, $2, $3::jsonb)::text", [lotId, sellerId, Db.Json(want.ToJson().ToJsonString())]);
                return FeeStart.Done;
            }
            catch (PostgresException)
            {
                return FeeStart.Refused("We couldn't change the listing. Try again.");
            }
        }
        if (card is { } cardId) return await SavedCardAsync(lotId, sellerId, want, q, (string?)lot["title"] ?? "", cardId, email, app);
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return FeeStart.Refused("Card payments aren't set up yet. Call us and we'll take the fee over the phone.");
            var r = await RecordAsync(lotId, sellerId, q.Due, $"test_listing_{lotId}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", want);
            return r.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(r.Error).Text);
        }
        var title = (string?)lot["title"] ?? "";
        var name = Plans.Name(want);
        var meta = new Dictionary<string, string>
        {
            ["kind"] = "listing_fee", ["lot_id"] = lotId.ToString(CultureInfo.InvariantCulture), ["seller_id"] = sellerId.ToString(), ["plan"] = want.ToJson().ToJsonString(),
        };
        var siteUrl = site.Value.SiteUrl;
        var dueCents = StripePayments.Cents(q.Due);
        try
        {
            if (app)
            {
                // the same plan at the same price within ten minutes is the same payment, so closing the sheet and opening it
                // again never leaves a second one behind; one that went through already (its word lost on the way) is recorded
                var sheet = await payments.PaymentSheetAsync(new SheetCharge(dueCents, meta, $"{(q.HasPaid ? "Listing upgrade" : "Listing")}: {title}. {name} on Tyrebiter, including GST",
                    $"listing-fee-sheet-{lotId}-{NotWord().Replace(name, "-")}-{dueCents}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}", email));
                if (sheet is null) return FeeStart.Refused("Stripe didn't start the payment. Try again.");
                if (await ConfirmIntentAsync(sheet.IntentId, sellerId)) return FeeStart.Done;
                Early.Journeys.Began("paid", "fee");
                return new(Intent: sheet.IntentId, Secret: sheet.ClientSecret);
            }
            var url = await payments.PaymentPageAsync(new PaymentPage(
                $"{(q.HasPaid ? "Listing upgrade" : "Listing")}: {title}",
                $"{name} on Tyrebiter{(q.Paid > 0 ? $" ({ErrorWords.Money((double)q.Price)}, less {ErrorWords.Money((double)q.Paid)} already paid)" : "")}. Includes GST.",
                dueCents, meta, $"{siteUrl}/sell/dashboard?fee={lotId}&session={{CHECKOUT_SESSION_ID}}", $"{siteUrl}/sell/dashboard?fee={lotId}",
                $"listing-fee-{lotId}-{NotWord().Replace(name, "-")}-{dueCents}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}", email));
            if (url is not null) Early.Journeys.Began("paid", "fee");
            return url is null ? FeeStart.Refused("Stripe didn't start the payment. Try again.") : new(Url: url);
        }
        catch (Stripe.StripeException e) when (e is not StripeNoAnswerException)
        {
            log.LogError(e, "Stripe refused a listing fee");
            return FeeStart.Refused("Stripe didn't start the payment. Try again.");
        }
    }

    /// <summary>
    /// What's due paid with the seller's saved card (migration 132): theirs and in date (saved_card_pay()), the same metadata
    /// as Stripe's page carries, so Stripe's message and matching with Stripe record it too (once).
    /// </summary>
    private async Task<FeeStart> SavedCardAsync(long lotId, Guid sellerId, Plan want, ListingQuote q, string title, long cardId, string? email, bool app)
    {
        JsonObject? card;
        try
        {
            card = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select saved_card_pay($1, $2)::text", [sellerId, cardId]) ?? "null") as JsonObject;
        }
        catch (PostgresException e)
        {
            return FeeStart.Refused(ErrorWords.Friendly(e.MessageText).Text);
        }
        var method = (string?)card?["method"] ?? "";
        var customer = (string?)card?["customer"];
        if (method.StartsWith("test_", StringComparison.Ordinal))
        {
            if (!site.Value.TestMode) return FeeStart.Refused(SavedCards.Said("payOff"));
            await db.ScalarAsync(Caller.Service, "select saved_card_used($1)::text", [method]);
            var t = await RecordAsync(lotId, sellerId, q.Due, $"test_listing_card_{lotId}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", want);
            return t.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(t.Error).Text);
        }
        if (!payments.Ready || string.IsNullOrEmpty(customer)) return FeeStart.Refused(SavedCards.Said("payOff"));
        if (await PaymentWaits.OpenAsync(db, sellerId, "listing_fee", lotId)) return FeeStart.StillChecking;
        var name = Plans.Name(want);
        var dueCents = StripePayments.Cents(q.Due);
        var meta = new Dictionary<string, string>
        {
            ["kind"] = "listing_fee", ["lot_id"] = lotId.ToString(CultureInfo.InvariantCulture), ["seller_id"] = sellerId.ToString(), ["plan"] = want.ToJson().ToJsonString(),
            ["saved_card"] = "1",
        };
        var key = $"listing-fee-card-{lotId}-{NotWord().Replace(name, "-")}-{dueCents}-{cardId}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}";
        SavedCardPayment r;
        try
        {
            r = await payments.PayWithSavedCardAsync(new SavedCardCharge(dueCents, customer, method, meta,
                $"{(q.HasPaid ? "Listing upgrade" : "Listing")}: {title}. {name} on Tyrebiter, including GST",
                $"{site.Value.SiteUrl}/sell/dashboard?fee={lotId}", app, key, email));
        }
        catch (Stripe.StripeException e)
        {
            log.LogError(e, "Stripe refused a saved card listing fee");
            return FeeStart.Refused(SavedCards.Said("notStarted"));
        }
        if (r.Status is "paid" or "action" or "processing") await db.ScalarAsync(Caller.Service, "select saved_card_used($1)::text", [method]);
        if (r.Status == "action") Early.Journeys.Began("paid", "fee");
        switch (r.Status)
        {
            case "paid":
                var done = await RecordAsync(lotId, sellerId, q.Due, r.IntentId!, want, atOnce: true);
                return done.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(done.Error).Text);
            case "action" when app && r.ClientSecret is { } secret:
                return new(Intent: r.IntentId, Secret: secret, Authenticate: true);
            case "action" when !app && r.Redirect is { } url && url.StartsWith("https://", StringComparison.Ordinal):
                return new(Url: url);
            case "processing":
                return new(Processing: true);
            case "unknown":
                await PaymentWaits.StartAsync(db, sellerId, "listing_fee", lotId, $"listing “{title}”", "/sell/dashboard", customer, dueCents, key);
                return FeeStart.Checking;
            case "down":
                return FeeStart.CardsDown;
            case "failed":
                return FeeStart.Refused(SavedCards.Declined(r.Failure));
            default:
                return FeeStart.Refused(SavedCards.Said("notStarted"));
        }
    }

    /// <summary>
    /// Back from the bank's check on a saved card's payment (migration 132), or an app's card sheet: records the fee if Stripe
    /// says the payment intent is paid, is a listing fee, and is this seller's.
    /// </summary>
    public async Task<bool> ConfirmIntentAsync(string intentId, Guid sellerId)
    {
        if (!payments.Ready || !IntentId().IsMatch(intentId)) return false;
        var p = await payments.IntentAsync(intentId);
        if (p is null || !p.Paid || p.Metadata.GetValueOrDefault("kind") != "listing_fee" || p.Metadata.GetValueOrDefault("seller_id") != sellerId.ToString()) return false;
        var lot = Js.Id(Js.StringToNumber(p.Metadata.GetValueOrDefault("lot_id") ?? ""));
        return (await RecordAsync(lot, sellerId, p.AmountCents / 100m, p.ProviderRef, Plans.FromMeta(p.Metadata.GetValueOrDefault("plan")))).Ok;
    }

    /// <summary>Back from Stripe: records the fee if the session is paid, is a listing fee, and is this seller's.</summary>
    public async Task<bool> ConfirmAsync(string sessionId, Guid sellerId)
    {
        if (!payments.Ready || !SessionId().IsMatch(sessionId)) return false;
        var s = await payments.CheckoutAsync(sessionId);
        if (s is null || !s.Paid || s.Metadata.GetValueOrDefault("kind") != "listing_fee" || s.Metadata.GetValueOrDefault("seller_id") != sellerId.ToString()) return false;
        var lot = Js.Id(Js.StringToNumber(s.Metadata.GetValueOrDefault("lot_id") ?? ""));
        return (await RecordAsync(lot, sellerId, s.AmountCents / 100m, s.ProviderRef, Plans.FromMeta(s.Metadata.GetValueOrDefault("plan")))).Ok;
    }

    /// <summary>
    /// Puts a paid listing live straight away (publishListing(); register section 27): the database checks everything as
    /// it goes live (lot_00_market_rules, lot_publish_check), so it's done as the server, never by a function that would
    /// skip them.
    /// </summary>
    public async Task<(bool Ok, string? Error)> PublishAsync(long lotId, Guid sellerId)
    {
        var lot = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('status', status, 'seller_id', seller_id)::text from lots where id = $1", [lotId]) ?? "null");
        if (lot is null || (string?)lot["seller_id"] != sellerId.ToString()) return (false, "We couldn't find that listing in your account.");
        var status = (string?)lot["status"];
        if (status == "live") return (true, null);
        if (status is not ("draft" or "scheduled")) return (false, "This listing has closed.");
        try
        {
            await db.ScalarAsync(Caller.Service, "update lots set status = 'live' where id = $1 and status in ('draft', 'scheduled')", [lotId]);
            return (true, null);
        }
        catch (PostgresException e)
        {
            return (false, Endpoints.Members.Friendly(e, log));
        }
    }

    [GeneratedRegex("already_paid|already_listed")] private static partial Regex AlreadyHad();
    [GeneratedRegex("[^A-Za-z0-9_]+")] private static partial Regex NotWord();
    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex SessionId();
    [GeneratedRegex("^pi_[A-Za-z0-9_]+\\z")] private static partial Regex IntentId();
}
