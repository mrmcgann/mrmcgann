using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Stripe;
using Stripe.Checkout;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A top-up being paid by card: what it's for, and who's paying.</summary>
public sealed record TopupCharge(long TopupId, decimal Amount, decimal Fee, decimal Total, string Reference, Guid UserId, string? Email);

/// <summary>
/// One payment on Stripe's checkout page: a line, the metadata on both the session and its payment (so the webhook and
/// the return both know what it was for), where Stripe sends them back, and the key that makes a retry the same payment.
/// </summary>
public sealed record PaymentPage(string Name, string Description, long AmountCents, IReadOnlyDictionary<string, string> Metadata, string SuccessUrl,
    string CancelUrl, string IdempotencyKey, string? Email);

/// <summary>A line on Stripe's checkout page for a subscription: by the month, or once with the first month.</summary>
public sealed record SubscriptionLine(string Name, string Description, long AmountCents, bool Monthly);

/// <summary>
/// A subscription on Stripe's checkout page: its lines, the metadata on both the session and the subscription (so its
/// invoices say what they're for), where Stripe sends them back, and the key that makes a retry the same page.
/// </summary>
public sealed record SubscriptionPage(IReadOnlyList<SubscriptionLine> Lines, IReadOnlyDictionary<string, string> Metadata, string SuccessUrl, string CancelUrl,
    string IdempotencyKey, string? Email);

/// <summary>A subscription's line by the month: its item, its product and its price now, in cents.</summary>
public sealed record SubscriptionItemFacts(string ItemId, string ProductId, long AmountCents);

/// <summary>How a new price for a subscription went: done, the card didn't pay the rest of the month (nothing changed), or Stripe refused.</summary>
public enum PriceChange { Done, Declined, Failed }

/// <summary>A Stripe Identity check just started: its id, and the page the member goes to.</summary>
public sealed record IdentityStart(string Id, string? Url);

/// <summary>A Stripe Identity check as Stripe reports it, with what the document says (once verified).</summary>
public sealed record IdentityFacts(string Status, bool HasError, string? UserId, string? FirstName, string? LastName, DateOnly? Dob);

/// <summary>A payment as Stripe reports it: whether it's paid, its metadata, the id recorded against it, and how much came in.</summary>
public sealed record PaymentFacts(bool Paid, IReadOnlyDictionary<string, string> Metadata, string ProviderRef, long AmountCents);

/// <summary>A page of one of Stripe's lists, each item as Stripe sends it (newest first), and whether there's more after it.</summary>
public sealed record StripePage(IReadOnlyList<JsonObject> Data, bool HasMore);

/// <summary>
/// Stripe's own page to save a way to pay for later (monthly invoicing, migration 82): a bank account for BECS Direct
/// Debit, with the Direct Debit Request it shows and records (kind "direct_debit"), or a card ("card"), for a customer.
/// </summary>
public sealed record SetupPage(string Kind, string CustomerId, IReadOnlyDictionary<string, string> Metadata, string SuccessUrl, string CancelUrl, string IdempotencyKey);

/// <summary>A way to pay saved on Stripe's page: done, its metadata, the customer and payment method, its kind, a card's brand, the last digits, and a direct debit's mandate.</summary>
public sealed record SavedMethod(bool Done, IReadOnlyDictionary<string, string> Metadata, string? CustomerId, string? PaymentMethodId, string Kind, string? Brand, string? Last4,
    string? MandateId, string? MandateUrl);

/// <summary>Taking money from a saved way to pay (an account's monthly invoice): how much, from what, and the key that makes a retry the same payment.</summary>
public sealed record SavedCharge(long AmountCents, string Kind, string CustomerId, string PaymentMethodId, string? MandateId, IReadOnlyDictionary<string, string> Metadata,
    string IdempotencyKey, string Description);

/// <summary>How taking it went: "paid", "processing" (a direct debit takes up to two business days), "failed" (and why), or "error" (Stripe didn't answer: try again).</summary>
public sealed record ChargeOutcome(string Status, string? IntentId, string? Failure);

/// <summary>A payment intent's state as Stripe reports it, and why it failed.</summary>
public sealed record IntentState(string Status, string? Failure, long AmountCents, IReadOnlyDictionary<string, string> Metadata);

/// <summary>
/// The card a payment was made with, as Stripe describes it: its code for the card (the same for one card on every
/// account, never the number: migration 99; empty when Stripe gives none), the brand, the last four digits and the
/// country it was issued in; and how risky Stripe Radar rated the payment (migration 100: normal, elevated, highest,
/// not_assessed or unknown, and its score from 0 to 99 where the account has Radar for Fraud Teams).
/// </summary>
public sealed record CardFacts(string Fingerprint, string? Brand, string? Last4, string? Country, string? Risk = null, int? RiskScore = null);

/// <summary>
/// An attempt at a card payment, as Stripe reports it (a charge): what became of it (Stripe's outcome: authorized,
/// issuer_declined, blocked, manual_review or invalid, and why: a block by Stripe Radar's default rule is
/// highest_risk_level, by one of its other rules or block lists rule, and Adaptive Acceptance's is
/// low_probability_of_authorization), Radar's rating (its risk level, and its score where the account has Radar for Fraud
/// Teams), how much in cents and in what currency, when, the payment intent and customer it was for, and the card tried
/// (Stripe's code for it, never the number; its brand, last four digits and country). Migration 147.
/// </summary>
public sealed record ChargeFacts(string Id, string? Type, string? Reason, string? Risk, int? RiskScore, long AmountCents, string? Currency, long Created,
    string? IntentId, string? CustomerId, string? Fingerprint, string? Brand, string? Last4, string? Country);

/// <summary>
/// A card saved for later (migration 132), as Stripe describes it once its page in setup mode or the app's card sheet has
/// it: whether it's done, the metadata it was started with, the customer and payment method, and the card (Stripe's code
/// for it, never the number; its brand, last four digits, expiry, credit or debit, the country it was issued in, and the
/// wallet it came from, if any).
/// </summary>
public sealed record SavedCardFacts(bool Done, IReadOnlyDictionary<string, string> Metadata, string? CustomerId, string? PaymentMethodId, string? Fingerprint,
    string? Brand, string? Last4, int ExpMonth, int ExpYear, string? Funding, string? Country, string? Wallet);

/// <summary>Stripe's card sheet in setup mode (the apps' Add a card): the setup intent's id and its client secret.</summary>
public sealed record CardSetupSheet(string Id, string ClientSecret);

/// <summary>
/// Paying for something of ours with a saved card while the member's there (migration 132): how much, from which card, what
/// it's for (the same metadata Stripe's page carries, so its webhook and matching with Stripe know it), where the website
/// comes back to after the bank's check (an app's own Stripe SDK does the check instead), and the key that makes a retry the
/// same payment.
/// </summary>
public sealed record SavedCardCharge(long AmountCents, string CustomerId, string PaymentMethodId, IReadOnlyDictionary<string, string> Metadata, string Description,
    string? ReturnUrl, bool App, string IdempotencyKey, string? Email);

/// <summary>
/// Something of ours paid for in an app's own card sheet (a listing fee: the apps' plan picker): how much, what it's for
/// (the same metadata Stripe's page carries, so its webhook and matching with Stripe know it), and the key that makes a
/// second try the same payment.
/// </summary>
public sealed record SheetCharge(long AmountCents, IReadOnlyDictionary<string, string> Metadata, string Description, string IdempotencyKey, string? Email);

/// <summary>A payment made for an app's card sheet: its id, and the client secret the sheet takes.</summary>
public sealed record SheetPayment(string IntentId, string ClientSecret);

/// <summary>
/// How paying with a saved card went: "paid"; "action" (the bank wants to check it's them: the website goes to Redirect,
/// an app's Stripe SDK takes ClientSecret); "processing"; "failed" (and Stripe's words why); "down" (Stripe isn't answering, and
/// was never asked: the card wasn't charged); "unknown" (asked, and it never answered: nobody knows yet); or "error".
/// </summary>
public sealed record SavedCardPayment(string Status, string? IntentId, string? ClientSecret, string? Redirect, string? Failure);

/// <summary>A payment found at Stripe by our own name for it: its id, where it's up to, and all of it as Stripe sent it.</summary>
public sealed record FoundPayment(string IntentId, string Status, JsonObject Json);

/// <summary>
/// A saved card checked with the member's bank for later charges (AutoPay, migration 133): a SetupIntent off session on
/// the card's own payment method under the member's customer, confirmed with them there; the website comes back to
/// ReturnUrl after the bank's own page, if it wants one. Its metadata says it's AutoPay's, and the key makes a double
/// press the same check.
/// </summary>
public sealed record CardCheck(string CustomerId, string PaymentMethodId, IReadOnlyDictionary<string, string> Metadata, string ReturnUrl, string IdempotencyKey);

/// <summary>How the bank's check went: "ok", "action" (its own page at Redirect), "failed" (and Stripe's words why), or "error" (Stripe didn't answer).</summary>
public sealed record CardCheckResult(string Status, string? Id, string? Redirect, string? Failure);

/// <summary>
/// Part of a card payment of ours given back (the refund flow, migration 142): the payment, how much, our refund's id (in
/// the refund's metadata, so it's found again) and its key.
/// </summary>
public sealed record FeeRefundRequest(string IntentId, long AmountCents, long RefundId, string IdempotencyKey);

/// <summary>Where a refund is up to: "succeeded", "pending" (the bank's taking its time), "failed" (and Stripe's words why), or "error" (Stripe didn't answer).</summary>
public sealed record FeeRefundOutcome(string Status, string? Id, string? Failure);

/// <summary>Our own account with Stripe: whether it takes payments and pays us, how many things it's waiting for from us (and how many it's been waiting for too long), by when, and why it's stopped if it has.</summary>
public sealed record StripeStanding(bool Charges, bool Payouts, int Waiting, int Overdue, DateTimeOffset? By, string? Why);

/// <summary>
/// Card payments, through Stripe (its own checkout page and card sheet, so the card never reaches us). Behind an interface
/// so tests can stand in for Stripe; without a key it's off (<see cref="Ready"/> false), as the website's getStripe().
/// </summary>
public interface IPayments
{
    bool Ready { get; }

    /// <summary>Stripe's checkout page for a top-up: its address, or null.</summary>
    Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl);

    /// <summary>A payment for the app's card sheet: its client secret, or null.</summary>
    Task<string?> TopupSheetAsync(TopupCharge t);

    /// <summary>A payment for an app's card sheet, for anything of ours but a top-up: its id and client secret, or null.</summary>
    Task<SheetPayment?> PaymentSheetAsync(SheetCharge charge);

    /// <summary>A checkout session, or null if Stripe doesn't know it.</summary>
    Task<PaymentFacts?> CheckoutAsync(string sessionId);

    /// <summary>A payment intent, or null if Stripe doesn't know it.</summary>
    Task<PaymentFacts?> IntentAsync(string intentId);

    /// <summary>Stripe's checkout page for one payment: its address, or null.</summary>
    Task<string?> PaymentPageAsync(PaymentPage page);

    /// <summary>Gives a payment back in full (once: the key makes a retry the same refund). False if Stripe refused.</summary>
    Task<bool> RefundAsync(string intentId, string idempotencyKey);

    /// <summary>A Stripe Identity check, or null if Stripe doesn't know it.</summary>
    Task<IdentityFacts?> IdentityAsync(string sessionId);

    /// <summary>Stripe's checkout page for a subscription: its address, or null.</summary>
    Task<string?> SubscriptionPageAsync(SubscriptionPage page);

    /// <summary>A checkout session as Stripe sends it, or null (unknown, or Stripe didn't answer).</summary>
    Task<JsonObject?> CheckoutJsonAsync(string sessionId);

    /// <summary>An invoice as Stripe sends it, or null.</summary>
    Task<JsonObject?> InvoiceJsonAsync(string invoiceId);

    /// <summary>Ends a subscription when the period paid for ends: the subscription as Stripe sends it, or null if Stripe refused.</summary>
    Task<JsonObject?> CancelAtPeriodEndAsync(string subscriptionId);

    /// <summary>A subscription's line by the month (a store's plan), or null if Stripe doesn't know it.</summary>
    Task<SubscriptionItemFacts?> SubscriptionItemAsync(string subscriptionId);

    /// <summary>
    /// A new price for a subscription's line by the month, its product named again: charging the difference for the rest of
    /// the month straight away (nothing changes if the card doesn't pay it: Stripe's error_if_incomplete), or from the
    /// next month with nothing charged now (dealer packages, migration 75).
    /// </summary>
    Task<PriceChange> ChangeSubscriptionPriceAsync(SubscriptionItemFacts item, long amountCents, string name, bool chargeNow, string idempotencyKey);

    /// <summary>
    /// Starts an ID check: a live photo of the member's own driver licence or passport (no selfie), their email given to
    /// Stripe, their id in the metadata, and where Stripe sends them back.
    /// </summary>
    Task<IdentityStart> IdentityStartAsync(string? email, Guid userId, string returnUrl);

    /// <summary>Removes a customer and their saved card (Stripe keeps payment records for the law); a refusal is ignored.</summary>
    Task DeleteCustomerAsync(string customerId);

    /// <summary>How our own account with Stripe stands, or null when it can't say (Early/Coming.cs).</summary>
    Task<StripeStanding?> StandingAsync() => Task.FromResult<StripeStanding?>(null);

    /// <summary>A page of Stripe's events of these kinds since a time (matching with Stripe), or null if Stripe didn't answer.</summary>
    Task<StripePage?> EventsAsync(IReadOnlyList<string> types, DateTimeOffset since, string? startingAfter);

    /// <summary>A page of the balance's transactions since a time, each with what it's from, or null if Stripe didn't answer.</summary>
    Task<StripePage?> BalanceTransactionsAsync(DateTimeOffset since, string? startingAfter);

    /// <summary>The Stripe invoice a card payment paid (a store's month), or null.</summary>
    Task<string?> InvoiceForIntentAsync(string intentId);

    /// <summary>The payment intent that paid a Stripe invoice (a store's month: migration 130), or null.</summary>
    Task<string?> IntentForInvoiceAsync(string invoiceId);

    /// <summary>A customer to save a member's way to pay under (once: the key makes a retry the same customer), or null.</summary>
    Task<string?> CustomerAsync(Guid userId, string? email, string? name);

    /// <summary>Stripe's checkout page in setup mode, to save a way to pay: its address, or null.</summary>
    Task<string?> SetupPageAsync(SetupPage page);

    /// <summary>A setup session, with the way to pay it saved, or null if Stripe doesn't know it.</summary>
    Task<SavedMethod?> SetupResultAsync(string sessionId);

    /// <summary>Takes money from a saved way to pay, off session.</summary>
    Task<ChargeOutcome> ChargeSavedAsync(SavedCharge charge);

    /// <summary>A payment intent's state, or null if Stripe doesn't know it.</summary>
    Task<IntentState?> IntentStateAsync(string intentId);

    /// <summary>The card a payment intent was paid with and Stripe's rating of it, or null (not a card, or Stripe doesn't know it).</summary>
    Task<CardFacts?> CardAsync(string intentId);

    /// <summary>An attempt at a card payment (a charge), with what became of it and the card tried, or null if Stripe doesn't know it or didn't answer.</summary>
    Task<ChargeFacts?> ChargeAsync(string chargeId);

    /// <summary>The member's own customer to save cards under (migration 132; once: the key makes a retry the same customer), or null.</summary>
    Task<string?> CardCustomerAsync(Guid userId, string? email, string? name);

    /// <summary>Stripe's card sheet in setup mode for a member's customer (the apps' Add a card), or null.</summary>
    Task<CardSetupSheet?> CardSetupSheetAsync(string customerId, IReadOnlyDictionary<string, string> metadata, string idempotencyKey);

    /// <summary>A card saved on Stripe's page in setup mode (cs_…) or in the app's card sheet (seti_…), or null if Stripe doesn't know it.</summary>
    Task<SavedCardFacts?> SavedCardAsync(string id);

    /// <summary>Pays for something of ours with a saved card, the member there to answer their bank's check.</summary>
    Task<SavedCardPayment> PayWithSavedCardAsync(SavedCardCharge charge);

    /// <summary>
    /// The payment one of our tries made, found by our own name for it (its idempotency key, which it carries): null when Stripe
    /// has none. Throws <see cref="StripeNoAnswerException"/> when Stripe can't say.
    /// </summary>
    Task<FoundPayment?> FindPaymentAsync(string customerId, string key, DateTimeOffset since);

    /// <summary>Gives up on a payment that hasn't gone through, so it never can: false when Stripe won't (it has).</summary>
    Task<bool> CancelPaymentAsync(string intentId);

    /// <summary>Takes a saved card off its customer: true once it's off (or Stripe never had it on), false if Stripe didn't answer.</summary>
    Task<bool> DetachCardAsync(string paymentMethodId);

    /// <summary>Has the member's bank check a saved card for charges later, without them there (AutoPay, migration 133).</summary>
    Task<CardCheckResult> CheckCardForLaterAsync(CardCheck check);

    /// <summary>
    /// Gives back part of a payment of ours (the refund flow, migration 142): Stripe's own refund for this one first (by its
    /// metadata), so a call that never got an answer is never made twice; else a new one, with the key.
    /// </summary>
    Task<FeeRefundOutcome> RefundFeeAsync(FeeRefundRequest refund);

    /// <summary>Where a refund Stripe's making is up to (the clock asks each hour).</summary>
    Task<FeeRefundOutcome> RefundStateAsync(string refundId);
}

/// <summary>Stripe itself (Stripe.net), with the same requests, words and idempotency keys as src/lib/balanceServer.ts.</summary>
public sealed class StripePayments(StripeClient client) : IPayments
{
    public bool Ready => true;

    /// <summary>cents(): Math.round(n * 100).</summary>
    internal static long Cents(decimal n) => (long)Math.Floor(n * 100 + 0.5m);

    private static Dictionary<string, string> Meta(TopupCharge t) =>
        new() { ["kind"] = "topup", ["topup_id"] = t.TopupId.ToString(System.Globalization.CultureInfo.InvariantCulture), ["user_id"] = t.UserId.ToString() };

    public async Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl)
    {
        var session = await new SessionService(client).CreateAsync(new SessionCreateOptions
        {
            Mode = "payment",
            CustomerEmail = string.IsNullOrEmpty(t.Email) ? null : t.Email,
            LineItems =
            [
                new() { Quantity = 1, PriceData = new() { Currency = "aud", UnitAmount = Cents(t.Amount), ProductData = new() { Name = "Tyrebiter balance top-up", Description = $"{Wording.ErrorWords.Money((double)t.Amount, true)} onto your Tyrebiter balance ({t.Reference})." } } },
                new() { Quantity = 1, PriceData = new() { Currency = "aud", UnitAmount = Cents(t.Fee), ProductData = new() { Name = "Top-up fee", Description = "Includes GST." } } },
            ],
            PaymentIntentData = new() { Metadata = Meta(t) },
            Metadata = Meta(t),
            SuccessUrl = successUrl,
            CancelUrl = cancelUrl,
        }, new RequestOptions { IdempotencyKey = $"topup-{t.TopupId}" });
        return session.Url;
    }

    public async Task<string?> TopupSheetAsync(TopupCharge t)
    {
        var pi = await new PaymentIntentService(client).CreateAsync(new PaymentIntentCreateOptions
        {
            Amount = Cents(t.Total),
            Currency = "aud",
            // a card top-up: the fee is a card's, and a card never leaves the app for another page
            AllowedPaymentMethodTypes = ["card"],
            Metadata = Meta(t),
            Description = $"{Wording.ErrorWords.Money((double)t.Amount, true)} onto your Tyrebiter balance ({t.Reference}), plus the {Wording.ErrorWords.Money((double)t.Fee, true)} top-up fee including GST",
            ReceiptEmail = string.IsNullOrEmpty(t.Email) ? null : t.Email,
        }, new RequestOptions { IdempotencyKey = $"topup-pi-{t.TopupId}" });
        return pi.ClientSecret;
    }

    public async Task<SheetPayment?> PaymentSheetAsync(SheetCharge charge)
    {
        ArgumentNullException.ThrowIfNull(charge);
        var pi = await new PaymentIntentService(client).CreateAsync(new PaymentIntentCreateOptions
        {
            Amount = charge.AmountCents,
            Currency = "aud",
            // a card (Apple Pay and Google Pay are the card in the phone's wallet): paid without leaving the app
            AllowedPaymentMethodTypes = ["card"],
            Metadata = new Dictionary<string, string>(charge.Metadata),
            Description = charge.Description,
            ReceiptEmail = string.IsNullOrEmpty(charge.Email) ? null : charge.Email,
        }, new RequestOptions { IdempotencyKey = charge.IdempotencyKey });
        return string.IsNullOrEmpty(pi.ClientSecret) ? null : new(pi.Id, pi.ClientSecret);
    }

    public async Task<PaymentFacts?> CheckoutAsync(string sessionId)
    {
        try
        {
            var s = await new SessionService(client).GetAsync(sessionId);
            return new(s.PaymentStatus == "paid", s.Metadata ?? [], s.PaymentIntentId ?? s.Id, s.AmountTotal ?? 0);
        }
        catch (StripeNoAnswerException e)
        {
            throw e.WhileLooking();
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<PaymentFacts?> IntentAsync(string intentId)
    {
        try
        {
            var pi = await new PaymentIntentService(client).GetAsync(intentId);
            return new(pi.Status == "succeeded", pi.Metadata ?? [], pi.Id, pi.AmountReceived > 0 ? pi.AmountReceived : pi.Amount);
        }
        catch (StripeNoAnswerException e)
        {
            throw e.WhileLooking();
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<string?> PaymentPageAsync(PaymentPage page)
    {
        var meta = new Dictionary<string, string>(page.Metadata);
        var session = await new SessionService(client).CreateAsync(new SessionCreateOptions
        {
            Mode = "payment",
            CustomerEmail = string.IsNullOrEmpty(page.Email) ? null : page.Email,
            LineItems = [new() { Quantity = 1, PriceData = new() { Currency = "aud", UnitAmount = page.AmountCents, ProductData = new() { Name = page.Name, Description = page.Description } } }],
            PaymentIntentData = new() { Metadata = meta },
            Metadata = meta,
            SuccessUrl = page.SuccessUrl,
            CancelUrl = page.CancelUrl,
        }, new RequestOptions { IdempotencyKey = page.IdempotencyKey });
        return session.Url;
    }

    public async Task<bool> RefundAsync(string intentId, string idempotencyKey)
    {
        try
        {
            await new RefundService(client).CreateAsync(new RefundCreateOptions { PaymentIntent = intentId }, new RequestOptions { IdempotencyKey = idempotencyKey });
            return true;
        }
        catch (StripeException)
        {
            return false;
        }
    }

    public async Task<FeeRefundOutcome> RefundFeeAsync(FeeRefundRequest refund)
    {
        ArgumentNullException.ThrowIfNull(refund);
        try
        {
            var service = new RefundService(client);
            var ours = refund.RefundId.ToString(CultureInfo.InvariantCulture);
            var made = await service.ListAsync(new RefundListOptions { PaymentIntent = refund.IntentId, Limit = 100 });
            var r = made.Data.FirstOrDefault((x) => x.Metadata?.GetValueOrDefault("fee_refund") == ours)
                ?? await service.CreateAsync(new RefundCreateOptions
                {
                    PaymentIntent = refund.IntentId, Amount = refund.AmountCents, Reason = "requested_by_customer",
                    Metadata = new Dictionary<string, string> { ["kind"] = "fee_refund", ["fee_refund"] = ours },
                }, new RequestOptions { IdempotencyKey = refund.IdempotencyKey });
            return RefundOutcome(r);
        }
        catch (StripeException e) when (e.StripeError?.Type is "invalid_request_error" or "card_error" or "idempotency_error")
        {
            // Stripe said no (more than is left of the payment, a payment it can't refund): it won't change, so it's failed
            return new("failed", null, e.StripeError?.Message is { Length: > 0 } m ? (m.Length > 300 ? m[..300] : m) : "Stripe didn't make the refund");
        }
        catch (StripeException)
        {
            return new("error", null, null);
        }
    }

    public async Task<FeeRefundOutcome> RefundStateAsync(string refundId)
    {
        try
        {
            return RefundOutcome(await new RefundService(client).GetAsync(refundId));
        }
        catch (StripeException)
        {
            return new("error", refundId, null);
        }
    }

    private static FeeRefundOutcome RefundOutcome(Refund r) => r.Status switch
    {
        "succeeded" => new("succeeded", r.Id, null),
        "failed" or "canceled" => new("failed", r.Id, r.FailureReason is { Length: > 0 } why ? $"Stripe: {why.Replace('_', ' ')}" : "Stripe couldn't make the refund"),
        _ => new("pending", r.Id, null),
    };

    public async Task<IdentityFacts?> IdentityAsync(string sessionId)
    {
        try
        {
            var s = await new Stripe.Identity.VerificationSessionService(client).GetAsync(sessionId, new Stripe.Identity.VerificationSessionGetOptions { Expand = ["verified_outputs"] });
            var o = s.VerifiedOutputs;
            DateOnly? dob = o?.Dob is { Year: { } y, Month: { } m, Day: { } d } ? new DateOnly((int)y, (int)m, (int)d) : null;
            return new(s.Status, s.LastError is not null, s.Metadata?.GetValueOrDefault("user_id"), o?.FirstName, o?.LastName, dob);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<string?> SubscriptionPageAsync(SubscriptionPage page)
    {
        var meta = new Dictionary<string, string>(page.Metadata);
        var session = await new SessionService(client).CreateAsync(new SessionCreateOptions
        {
            Mode = "subscription",
            CustomerEmail = string.IsNullOrEmpty(page.Email) ? null : page.Email,
            LineItems = [.. page.Lines.Select((l) => new SessionLineItemOptions
            {
                Quantity = 1,
                PriceData = new()
                {
                    Currency = "aud", UnitAmount = l.AmountCents, Recurring = l.Monthly ? new() { Interval = "month" } : null,
                    ProductData = new() { Name = l.Name, Description = l.Description },
                },
            })],
            SubscriptionData = new() { Metadata = meta },
            Metadata = meta,
            SuccessUrl = page.SuccessUrl,
            CancelUrl = page.CancelUrl,
        }, new RequestOptions { IdempotencyKey = page.IdempotencyKey });
        return session.Url;
    }

    public async Task<StripePage?> EventsAsync(IReadOnlyList<string> types, DateTimeOffset since, string? startingAfter)
    {
        try
        {
            var list = await new EventService(client).ListAsync(new EventListOptions
            {
                Types = [.. types], Created = new DateRangeOptions { GreaterThanOrEqual = since.UtcDateTime }, Limit = 100, StartingAfter = startingAfter,
            });
            return new([.. list.Data.Select(Raw).OfType<JsonObject>()], list.HasMore);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<StripePage?> BalanceTransactionsAsync(DateTimeOffset since, string? startingAfter)
    {
        try
        {
            var list = await new BalanceTransactionService(client).ListAsync(new BalanceTransactionListOptions
            {
                Created = new DateRangeOptions { GreaterThanOrEqual = since.UtcDateTime }, Limit = 100, StartingAfter = startingAfter, Expand = ["data.source"],
            });
            return new([.. list.Data.Select(Raw).OfType<JsonObject>()], list.HasMore);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<string?> InvoiceForIntentAsync(string intentId)
    {
        try
        {
            // the payment's invoice, by Stripe's invoice payments (an invoice no longer names its payment itself)
            var list = await new InvoicePaymentService(client).ListAsync(new InvoicePaymentListOptions
            {
                Limit = 1,
                ExtraParams = new Dictionary<string, object> { ["payment"] = new Dictionary<string, object> { ["type"] = "payment_intent", ["payment_intent"] = intentId } },
            });
            return list.Data.FirstOrDefault()?.InvoiceId;
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<string?> IntentForInvoiceAsync(string invoiceId)
    {
        try
        {
            // the invoice's payments (an invoice no longer names its payment itself): the paid one by a payment intent
            var list = await new InvoicePaymentService(client).ListAsync(new InvoicePaymentListOptions { Invoice = invoiceId, Status = "paid", Limit = 10 });
            return list.Data.Where((p) => p.Payment?.Type == "payment_intent" && !string.IsNullOrEmpty(p.Payment.PaymentIntentId))
                .OrderByDescending((p) => p.IsDefault).Select((p) => p.Payment.PaymentIntentId).FirstOrDefault();
        }
        catch (StripeException)
        {
            return null;
        }
    }

    /// <summary>What Stripe sent, as it sent it (the website works on Stripe's JSON; so does the API).</summary>
    private static JsonObject? Raw(StripeEntity e) => e.RawJsonElement is { } raw ? JsonNode.Parse(raw.GetRawText()) as JsonObject : null;

    public async Task<JsonObject?> CheckoutJsonAsync(string sessionId)
    {
        try
        {
            return Raw(await new SessionService(client).GetAsync(sessionId));
        }
        catch (StripeNoAnswerException e)
        {
            throw e.WhileLooking();
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<JsonObject?> InvoiceJsonAsync(string invoiceId)
    {
        try
        {
            return Raw(await new InvoiceService(client).GetAsync(invoiceId));
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<JsonObject?> CancelAtPeriodEndAsync(string subscriptionId)
    {
        try
        {
            return Raw(await new SubscriptionService(client).UpdateAsync(subscriptionId, new SubscriptionUpdateOptions { CancelAtPeriodEnd = true }));
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<SubscriptionItemFacts?> SubscriptionItemAsync(string subscriptionId)
    {
        try
        {
            var sub = await new SubscriptionService(client).GetAsync(subscriptionId);
            var item = sub.Items?.Data?.FirstOrDefault((i) => i.Price?.Recurring is not null);
            return item?.Price is { } price ? new(item.Id, price.ProductId, price.UnitAmount ?? 0) : null;
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<PriceChange> ChangeSubscriptionPriceAsync(SubscriptionItemFacts item, long amountCents, string name, bool chargeNow, string idempotencyKey)
    {
        ArgumentNullException.ThrowIfNull(item);
        try
        {
            await new SubscriptionItemService(client).UpdateAsync(item.ItemId, new SubscriptionItemUpdateOptions
            {
                PriceData = new() { Currency = "aud", Product = item.ProductId, UnitAmount = amountCents, Recurring = new() { Interval = "month" } },
                Quantity = 1,
                ProrationBehavior = chargeNow ? "always_invoice" : "none",
                PaymentBehavior = chargeNow ? "error_if_incomplete" : null,
                OffSession = chargeNow ? true : null,
            }, new RequestOptions { IdempotencyKey = idempotencyKey });
        }
        catch (StripeException e) when (e.StripeError?.Type == "card_error" || e.HttpStatusCode == System.Net.HttpStatusCode.PaymentRequired)
        {
            return PriceChange.Declined;
        }
        catch (StripeException)
        {
            return PriceChange.Failed;
        }
        try
        {
            // the line's name on Stripe's own invoices follows the plan: not worth undoing the change for
            await new ProductService(client).UpdateAsync(item.ProductId, new ProductUpdateOptions { Name = name });
        }
        catch (StripeException)
        {
        }
        return PriceChange.Done;
    }

    private static readonly Dictionary<string, string> MethodTypes = new(StringComparer.Ordinal) { ["direct_debit"] = "au_becs_debit", ["card"] = "card" };

    public async Task<string?> CustomerAsync(Guid userId, string? email, string? name)
    {
        try
        {
            var c = await new CustomerService(client).CreateAsync(new CustomerCreateOptions
            {
                Email = string.IsNullOrEmpty(email) ? null : email,
                Name = string.IsNullOrEmpty(name) ? null : name,
                Metadata = new() { ["user_id"] = userId.ToString() },
            }, new RequestOptions { IdempotencyKey = $"billing-customer-{userId}" });
            return c.Id;
        }
        catch (StripeException e) when (e is not StripeNoAnswerException)
        {
            return null;
        }
    }

    public async Task<string?> SetupPageAsync(SetupPage page)
    {
        ArgumentNullException.ThrowIfNull(page);
        var meta = new Dictionary<string, string>(page.Metadata);
        var session = await new SessionService(client).CreateAsync(new SessionCreateOptions
        {
            Mode = "setup",
            Customer = page.CustomerId,
            Currency = "aud",
            // the one way chosen (Stripe.net leaves the list to the Dashboard's settings, so it's sent as Stripe's own parameter)
            ExtraParams = new Dictionary<string, object> { ["payment_method_types"] = new List<string> { MethodTypes.GetValueOrDefault(page.Kind, "card") } },
            SetupIntentData = new() { Metadata = meta },
            Metadata = meta,
            SuccessUrl = page.SuccessUrl,
            CancelUrl = page.CancelUrl,
        }, new RequestOptions { IdempotencyKey = page.IdempotencyKey });
        return session.Url;
    }

    public async Task<SavedMethod?> SetupResultAsync(string sessionId)
    {
        try
        {
            var s = await new SessionService(client).GetAsync(sessionId, new SessionGetOptions { Expand = ["setup_intent", "setup_intent.payment_method", "setup_intent.mandate"] });
            var si = s.SetupIntent;
            var pm = si?.PaymentMethod;
            var becs = pm?.Type == "au_becs_debit";
            return new(s.Status == "complete" && si?.Status == "succeeded", s.Metadata ?? [], s.CustomerId, pm?.Id ?? si?.PaymentMethodId,
                becs ? "direct_debit" : "card", becs ? null : pm?.Card?.Brand, becs ? pm?.AuBecsDebit?.Last4 : pm?.Card?.Last4,
                si?.MandateId ?? si?.Mandate?.Id, si?.Mandate?.PaymentMethodDetails?.AuBecsDebit?.Url);
        }
        catch (StripeNoAnswerException e)
        {
            throw e.WhileLooking();
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<ChargeOutcome> ChargeSavedAsync(SavedCharge charge)
    {
        ArgumentNullException.ThrowIfNull(charge);
        var becs = charge.Kind == "direct_debit";
        try
        {
            // a direct debit off the Direct Debit Request the business agreed to (its mandate); a card off session
            var pi = await new PaymentIntentService(client).CreateAsync(new PaymentIntentCreateOptions
            {
                Amount = charge.AmountCents,
                Currency = "aud",
                Customer = charge.CustomerId,
                PaymentMethod = charge.PaymentMethodId,
                ExtraParams = new Dictionary<string, object> { ["payment_method_types"] = new List<string> { becs ? "au_becs_debit" : "card" } },
                Mandate = becs ? charge.MandateId : null,
                OffSession = becs ? null : true,
                Confirm = true,
                Description = charge.Description,
                Metadata = new Dictionary<string, string>(charge.Metadata),
            }, new RequestOptions { IdempotencyKey = charge.IdempotencyKey });
            return pi.Status switch
            {
                "succeeded" => new("paid", pi.Id, null),
                "processing" => new("processing", pi.Id, null),
                _ => new("failed", pi.Id, pi.LastPaymentError?.Message ?? pi.Status),
            };
        }
        catch (StripeException e) when (e.StripeError?.Type == "card_error" || e.HttpStatusCode == System.Net.HttpStatusCode.PaymentRequired)
        {
            return new("failed", e.StripeError?.PaymentIntent?.Id, e.StripeError?.Message ?? "Declined");
        }
        catch (StripeException e) when (e.StripeError?.Type == "invalid_request_error")
        {
            return new("failed", e.StripeError?.PaymentIntent?.Id, e.StripeError?.Message ?? "Stripe refused it");
        }
        catch (StripeException)
        {
            return new("error", null, null);
        }
    }

    public async Task<IntentState?> IntentStateAsync(string intentId)
    {
        try
        {
            var pi = await new PaymentIntentService(client).GetAsync(intentId);
            return new(pi.Status, pi.LastPaymentError?.Message, pi.AmountReceived > 0 ? pi.AmountReceived : pi.Amount, pi.Metadata ?? []);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<CardFacts?> CardAsync(string intentId)
    {
        try
        {
            var pi = await new PaymentIntentService(client).GetAsync(intentId, new PaymentIntentGetOptions { Expand = ["payment_method", "latest_charge"] });
            var card = pi.PaymentMethod?.Card;
            // Radar's rating, read as Stripe sent it: its score is there only with Radar for Fraud Teams
            var outcome = Raw(pi)?["latest_charge"]?["outcome"] as JsonObject;
            var risk = outcome?["risk_level"] is JsonValue level && level.GetValueKind() == JsonValueKind.String ? level.GetValue<string>() : null;
            var score = outcome?["risk_score"] is JsonValue sv && sv.GetValueKind() == JsonValueKind.Number && Js.Number(sv) is var n && n is >= 0 and <= 100 ? (int?)(int)n : null;
            if (card is null && risk is null) return null;
            return new(card?.Fingerprint ?? "", card?.Brand, card?.Last4, card?.Country, risk, score);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<ChargeFacts?> ChargeAsync(string chargeId)
    {
        try
        {
            // read as Stripe sent it (its outcome and the card tried), so a new API version changes nothing here
            var c = Raw(await new ChargeService(client).GetAsync(chargeId));
            if (c is null) return null;
            static string? S(JsonNode? v) => v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : null;
            static long N(JsonNode? v) => v is JsonValue n && n.GetValueKind() == JsonValueKind.Number && Js.Number(n) is var d && double.IsFinite(d) ? (long)d : 0;
            var outcome = c["outcome"] as JsonObject;
            var card = c["payment_method_details"]?["card"] as JsonObject;
            var score = outcome?["risk_score"] is JsonValue sv && sv.GetValueKind() == JsonValueKind.Number && Js.Number(sv) is var n && n is >= 0 and <= 100 ? (int?)(int)n : null;
            return new(S(c["id"]) ?? chargeId, S(outcome?["type"]), S(outcome?["reason"]), S(outcome?["risk_level"]), score, N(c["amount"]), S(c["currency"]), N(c["created"]),
                Tyrebiter.Api.Endpoints.StripeWebhook.IdOf(c["payment_intent"]), Tyrebiter.Api.Endpoints.StripeWebhook.IdOf(c["customer"]),
                S(card?["fingerprint"]), S(card?["brand"]), S(card?["last4"]), S(card?["country"]));
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<string?> CardCustomerAsync(Guid userId, string? email, string? name)
    {
        try
        {
            var c = await new CustomerService(client).CreateAsync(new CustomerCreateOptions
            {
                Email = string.IsNullOrEmpty(email) ? null : email,
                Name = string.IsNullOrEmpty(name) ? null : name,
                Metadata = new() { ["user_id"] = userId.ToString(), ["kind"] = "member" },
            }, new RequestOptions { IdempotencyKey = $"member-customer-{userId}" });
            return c.Id;
        }
        catch (StripeException e) when (e is not StripeNoAnswerException)
        {
            return null;
        }
    }

    public async Task<CardSetupSheet?> CardSetupSheetAsync(string customerId, IReadOnlyDictionary<string, string> metadata, string idempotencyKey)
    {
        try
        {
            // a card for the member to pay with while they're there (never charged without them: register section 80)
            var si = await new SetupIntentService(client).CreateAsync(new SetupIntentCreateOptions
            {
                Customer = customerId, AllowedPaymentMethodTypes = ["card"], Usage = "on_session", Metadata = new Dictionary<string, string>(metadata),
                Description = "A card saved on Tyrebiter",
            }, new RequestOptions { IdempotencyKey = idempotencyKey });
            return string.IsNullOrEmpty(si.ClientSecret) ? null : new(si.Id, si.ClientSecret);
        }
        catch (StripeException e) when (e is not StripeNoAnswerException)
        {
            return null;
        }
    }

    public async Task<SavedCardFacts?> SavedCardAsync(string id)
    {
        try
        {
            SetupIntent? si;
            IReadOnlyDictionary<string, string> meta;
            string? customer;
            bool done;
            if (id.StartsWith("cs_", StringComparison.Ordinal))
            {
                var s = await new SessionService(client).GetAsync(id, new SessionGetOptions { Expand = ["setup_intent", "setup_intent.payment_method"] });
                si = s.SetupIntent;
                meta = s.Metadata ?? [];
                customer = s.CustomerId ?? si?.CustomerId;
                done = s.Status == "complete" && si?.Status == "succeeded";
            }
            else
            {
                si = await new SetupIntentService(client).GetAsync(id, new SetupIntentGetOptions { Expand = ["payment_method"] });
                meta = si.Metadata ?? [];
                customer = si.CustomerId;
                done = si.Status == "succeeded";
            }
            var card = si?.PaymentMethod?.Card;
            return new(done && card is not null, meta, customer, si?.PaymentMethod?.Id ?? si?.PaymentMethodId, card?.Fingerprint, card?.Brand, card?.Last4,
                (int)(card?.ExpMonth ?? 0), (int)(card?.ExpYear ?? 0), card?.Funding, card?.Country, card?.Wallet?.Type);
        }
        catch (StripeException)
        {
            return null;
        }
    }

    public async Task<SavedCardPayment> PayWithSavedCardAsync(SavedCardCharge charge)
    {
        ArgumentNullException.ThrowIfNull(charge);
        try
        {
            // confirmed here, with the member there: the website comes back to ReturnUrl after the bank's check; an app's
            // Stripe SDK answers it (use_stripe_sdk)
            var pi = await new PaymentIntentService(client).CreateAsync(new PaymentIntentCreateOptions
            {
                Amount = charge.AmountCents,
                Currency = "aud",
                Customer = charge.CustomerId,
                PaymentMethod = charge.PaymentMethodId,
                AllowedPaymentMethodTypes = ["card"],
                Confirm = true,
                ReturnUrl = charge.App ? null : charge.ReturnUrl,
                UseStripeSdk = charge.App ? true : null,
                Description = charge.Description,
                // (our own name for it goes with it, so it can be found again if its answer never comes: PaymentWaits)
                Metadata = new Dictionary<string, string>(charge.Metadata) { [PaymentWaits.KeyName] = charge.IdempotencyKey },
                ReceiptEmail = string.IsNullOrEmpty(charge.Email) ? null : charge.Email,
            }, new RequestOptions { IdempotencyKey = charge.IdempotencyKey });
            return pi.Status switch
            {
                "succeeded" => new("paid", pi.Id, null, null, null),
                "requires_action" => new("action", pi.Id, pi.ClientSecret, pi.NextAction?.RedirectToUrl?.Url, null),
                "processing" => new("processing", pi.Id, null, null, null),
                _ => new("failed", pi.Id, null, null, pi.LastPaymentError?.Message),
            };
        }
        catch (StripeException e) when (e.StripeError?.Type == "card_error" || e.HttpStatusCode == System.Net.HttpStatusCode.PaymentRequired)
        {
            return new("failed", e.StripeError?.PaymentIntent?.Id, null, null, e.StripeError?.Message);
        }
        catch (StripeException e) when (e.StripeError?.Type == "invalid_request_error")
        {
            return new("failed", e.StripeError?.PaymentIntent?.Id, null, null, null);
        }
        // never sent: their card wasn't charged. Sent, with no answer (or Stripe's own trouble as the answer): nobody knows yet
        catch (StripeNoAnswerException e) when (!e.Sent)
        {
            return new("down", null, null, null, null);
        }
        catch (StripeException e) when (e is StripeNoAnswerException || e.HttpStatusCode >= System.Net.HttpStatusCode.InternalServerError)
        {
            return new("unknown", null, null, null, null);
        }
        catch (StripeException)
        {
            return new("error", null, null, null, null);
        }
    }

    public async Task<FoundPayment?> FindPaymentAsync(string customerId, string key, DateTimeOffset since)
    {
        // theirs since a moment before we asked, the newest first: one with our own name on it is the one
        var list = await new PaymentIntentService(client).ListAsync(new PaymentIntentListOptions
        {
            Customer = customerId,
            Created = new DateRangeOptions { GreaterThanOrEqual = since.AddMinutes(-2).UtcDateTime },
            Limit = 100,
        });
        if (list.Data.FirstOrDefault((p) => p.Metadata is { } m && m.GetValueOrDefault(PaymentWaits.KeyName) == key) is not { } found) return null;
        var pi = await new PaymentIntentService(client).GetAsync(found.Id);
        return new(pi.Id, pi.Status, Raw(pi) ?? []);
    }

    public async Task<bool> CancelPaymentAsync(string intentId)
    {
        try
        {
            await new PaymentIntentService(client).CancelAsync(intentId, new PaymentIntentCancelOptions { CancellationReason = "abandoned" });
            return true;
        }
        catch (StripeException e) when (e is not StripeNoAnswerException)
        {
            return false;
        }
    }

    public async Task<CardCheckResult> CheckCardForLaterAsync(CardCheck check)
    {
        ArgumentNullException.ThrowIfNull(check);
        try
        {
            // confirmed here with the member there, for charges later without them (off session): their bank may ask them to
            // confirm it on its own page, and the website comes back to ReturnUrl
            var si = await new SetupIntentService(client).CreateAsync(new SetupIntentCreateOptions
            {
                Customer = check.CustomerId,
                PaymentMethod = check.PaymentMethodId,
                AllowedPaymentMethodTypes = ["card"],
                Usage = "off_session",
                Confirm = true,
                ReturnUrl = check.ReturnUrl,
                Metadata = new Dictionary<string, string>(check.Metadata),
                Description = "AutoPay on Tyrebiter: what you owe in fees, each Thursday",
            }, new RequestOptions { IdempotencyKey = check.IdempotencyKey });
            return si.Status switch
            {
                "succeeded" => new("ok", si.Id, null, null),
                "requires_action" => new("action", si.Id, si.NextAction?.RedirectToUrl?.Url, null),
                _ => new("failed", si.Id, null, si.LastSetupError?.Message),
            };
        }
        catch (StripeException e) when (e.StripeError?.Type == "card_error" || e.HttpStatusCode == System.Net.HttpStatusCode.PaymentRequired)
        {
            return new("failed", e.StripeError?.SetupIntent?.Id, null, e.StripeError?.Message);
        }
        catch (StripeException e) when (e.StripeError?.Type == "invalid_request_error")
        {
            return new("failed", e.StripeError?.SetupIntent?.Id, null, null);
        }
        catch (StripeException)
        {
            return new("error", null, null, null);
        }
    }

    public async Task<bool> DetachCardAsync(string paymentMethodId)
    {
        try
        {
            await new PaymentMethodService(client).DetachAsync(paymentMethodId);
            return true;
        }
        catch (StripeException e) when (e.StripeError?.Type == "invalid_request_error")
        {
            // not on a customer any more, or Stripe never had it: it's off either way
            return true;
        }
        catch (StripeException)
        {
            return false;
        }
    }

    public async Task DeleteCustomerAsync(string customerId)
    {
        try
        {
            await new CustomerService(client).DeleteAsync(customerId);
        }
        catch (StripeException)
        {
            // gone already, or Stripe refused: the account is deleted either way
        }
    }

    public async Task<StripeStanding?> StandingAsync()
    {
        var a = await new AccountService(client).GetSelfAsync();
        var r = a.Requirements;
        return new(a.ChargesEnabled, a.PayoutsEnabled, r?.CurrentlyDue?.Count ?? 0, r?.PastDue?.Count ?? 0, r?.CurrentDeadline is { } d ? new DateTimeOffset(DateTime.SpecifyKind(d, DateTimeKind.Utc)) : null, r?.DisabledReason);
    }

    public async Task<IdentityStart> IdentityStartAsync(string? email, Guid userId, string returnUrl)
    {
        var s = await new Stripe.Identity.VerificationSessionService(client).CreateAsync(new Stripe.Identity.VerificationSessionCreateOptions
        {
            Type = "document",
            Options = new() { Document = new() { AllowedTypes = ["driving_license", "passport"], RequireMatchingSelfie = false, RequireLiveCapture = true } },
            ProvidedDetails = new() { Email = string.IsNullOrEmpty(email) ? null : email },
            Metadata = new() { ["user_id"] = userId.ToString() },
            ReturnUrl = returnUrl,
        });
        return new(s.Id, s.Url);
    }
}

/// <summary>No Stripe key: card payments are off.</summary>
public sealed class NoPayments : IPayments
{
    public bool Ready => false;
    public Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl) => Task.FromResult<string?>(null);
    public Task<string?> TopupSheetAsync(TopupCharge t) => Task.FromResult<string?>(null);
    public Task<SheetPayment?> PaymentSheetAsync(SheetCharge charge) => Task.FromResult<SheetPayment?>(null);
    public Task<PaymentFacts?> CheckoutAsync(string sessionId) => Task.FromResult<PaymentFacts?>(null);
    public Task<PaymentFacts?> IntentAsync(string intentId) => Task.FromResult<PaymentFacts?>(null);
    public Task<string?> PaymentPageAsync(PaymentPage page) => Task.FromResult<string?>(null);
    public Task<bool> RefundAsync(string intentId, string idempotencyKey) => Task.FromResult(false);
    public Task<FeeRefundOutcome> RefundFeeAsync(FeeRefundRequest refund) => Task.FromResult(new FeeRefundOutcome("error", null, null));
    public Task<FeeRefundOutcome> RefundStateAsync(string refundId) => Task.FromResult(new FeeRefundOutcome("error", refundId, null));
    public Task<IdentityFacts?> IdentityAsync(string sessionId) => Task.FromResult<IdentityFacts?>(null);
    public Task<string?> SubscriptionPageAsync(SubscriptionPage page) => Task.FromResult<string?>(null);
    public Task<JsonObject?> CheckoutJsonAsync(string sessionId) => Task.FromResult<JsonObject?>(null);
    public Task<JsonObject?> InvoiceJsonAsync(string invoiceId) => Task.FromResult<JsonObject?>(null);
    public Task<JsonObject?> CancelAtPeriodEndAsync(string subscriptionId) => Task.FromResult<JsonObject?>(null);
    public Task<SubscriptionItemFacts?> SubscriptionItemAsync(string subscriptionId) => Task.FromResult<SubscriptionItemFacts?>(null);
    public Task<PriceChange> ChangeSubscriptionPriceAsync(SubscriptionItemFacts item, long amountCents, string name, bool chargeNow, string idempotencyKey) =>
        Task.FromResult(PriceChange.Failed);
    public Task<IdentityStart> IdentityStartAsync(string? email, Guid userId, string returnUrl) => throw new InvalidOperationException("ID checks aren't set up.");
    public Task DeleteCustomerAsync(string customerId) => Task.CompletedTask;
    public Task<StripePage?> EventsAsync(IReadOnlyList<string> types, DateTimeOffset since, string? startingAfter) => Task.FromResult<StripePage?>(null);
    public Task<StripePage?> BalanceTransactionsAsync(DateTimeOffset since, string? startingAfter) => Task.FromResult<StripePage?>(null);
    public Task<string?> InvoiceForIntentAsync(string intentId) => Task.FromResult<string?>(null);
    public Task<string?> IntentForInvoiceAsync(string invoiceId) => Task.FromResult<string?>(null);
    public Task<string?> CustomerAsync(Guid userId, string? email, string? name) => Task.FromResult<string?>(null);
    public Task<string?> SetupPageAsync(SetupPage page) => Task.FromResult<string?>(null);
    public Task<SavedMethod?> SetupResultAsync(string sessionId) => Task.FromResult<SavedMethod?>(null);
    public Task<ChargeOutcome> ChargeSavedAsync(SavedCharge charge) => Task.FromResult(new ChargeOutcome("error", null, null));
    public Task<IntentState?> IntentStateAsync(string intentId) => Task.FromResult<IntentState?>(null);
    public Task<CardFacts?> CardAsync(string intentId) => Task.FromResult<CardFacts?>(null);
    public Task<ChargeFacts?> ChargeAsync(string chargeId) => Task.FromResult<ChargeFacts?>(null);
    public Task<string?> CardCustomerAsync(Guid userId, string? email, string? name) => Task.FromResult<string?>(null);
    public Task<CardSetupSheet?> CardSetupSheetAsync(string customerId, IReadOnlyDictionary<string, string> metadata, string idempotencyKey) => Task.FromResult<CardSetupSheet?>(null);
    public Task<SavedCardFacts?> SavedCardAsync(string id) => Task.FromResult<SavedCardFacts?>(null);
    public Task<SavedCardPayment> PayWithSavedCardAsync(SavedCardCharge charge) => Task.FromResult(new SavedCardPayment("error", null, null, null, null));
    public Task<FoundPayment?> FindPaymentAsync(string customerId, string key, DateTimeOffset since) => Task.FromResult<FoundPayment?>(null);
    public Task<bool> CancelPaymentAsync(string intentId) => Task.FromResult(false);
    public Task<bool> DetachCardAsync(string paymentMethodId) => Task.FromResult(true);
    public Task<CardCheckResult> CheckCardForLaterAsync(CardCheck check) => Task.FromResult(new CardCheckResult("error", null, null, null));
}
