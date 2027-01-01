using System.Text.Json.Nodes;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>Stands in for Stripe: records what's asked, and answers with the payments and ID checks set up beforehand.</summary>
internal sealed class FakeStripe : IPayments
{
    private static int made;

    /// <summary>
    /// This fake's own mark in the payments it makes up that the database keeps once in all (a top-up's provider_ref is
    /// unique): every test shares one database, so a second fake's first card payment mustn't be the first's.
    /// </summary>
    private readonly int mark = Interlocked.Increment(ref made);

    /// <summary>The id of the nth payment with a saved card this fake made up.</summary>
    public string CardIntent(int n) => $"pi_test_card_{mark}_{n}";

    public List<(TopupCharge Charge, string Success, string Cancel)> Pages { get; } = [];
    public List<TopupCharge> Sheets { get; } = [];
    /// <summary>The payments made for an app's card sheet, in order. One with a key used before is the same payment again.</summary>
    public List<SheetCharge> PaymentSheets { get; } = [];
    public List<PaymentPage> PaymentPages { get; } = [];
    public List<(string Intent, string Key)> Refunds { get; } = [];
    public Dictionary<string, PaymentFacts> Known { get; } = [];
    public Dictionary<string, IdentityFacts> Identities { get; } = [];
    public List<SubscriptionPage> SubscriptionPages { get; } = [];
    public Dictionary<string, JsonObject> Sessions { get; } = [];
    public Dictionary<string, JsonObject> Invoices { get; } = [];
    public Dictionary<string, JsonObject> Subscriptions { get; } = [];
    public List<string> Cancelled { get; } = [];
    public List<(string? Email, Guid User, string ReturnUrl)> IdentityStarts { get; } = [];
    public List<string> DeletedCustomers { get; } = [];
    /// <summary>Stripe's events (newest first, as Stripe lists them), for matching with Stripe.</summary>
    public List<JsonObject> Events { get; } = [];
    /// <summary>Stripe's balance transactions (newest first).</summary>
    public List<JsonObject> BalanceTransactions { get; } = [];
    /// <summary>Which Stripe invoice a card payment paid (and so, the other way round, which payment paid an invoice: migration 130).</summary>
    public Dictionary<string, string> IntentInvoices { get; } = [];
    /// <summary>Each subscription's line by the month, and every new price asked for (dealer packages).</summary>
    public Dictionary<string, SubscriptionItemFacts> Items { get; } = [];
    public List<(SubscriptionItemFacts Item, long Cents, string Name, bool Now, string Key)> PriceChanges { get; } = [];
    /// <summary>The card doesn't pay the rest of the month while this is set.</summary>
    public bool Declines { get; set; }
    /// <summary>Monthly invoicing (migration 82): customers made, setup pages asked for, saved ways to pay by session, debits asked for, and how the next debit goes.</summary>
    public List<Guid> Customers { get; } = [];
    public List<SetupPage> SetupPages { get; } = [];
    public Dictionary<string, SavedMethod> Setups { get; } = [];
    public List<SavedCharge> Charges { get; } = [];
    public ChargeOutcome? NextCharge { get; set; }
    public Dictionary<string, IntentState> Intents { get; } = [];
    /// <summary>The card each payment intent was paid with (migration 99), and each payment Stripe was asked about (migration 130).</summary>
    public Dictionary<string, CardFacts> Cards { get; } = [];
    public List<string> CardsAsked { get; } = [];
    /// <summary>Stripe doesn't answer its lists while this is set.</summary>
    public bool Down { get; set; }
    /// <summary>
    /// Saved cards (migration 132): members' customers made, card sheets in setup mode, the cards Stripe saved (by the page's
    /// session or the sheet's setup intent), payments with a saved card (and how the next goes), and cards taken off.
    /// </summary>
    public List<Guid> CardCustomers { get; } = [];
    public List<(string Customer, IReadOnlyDictionary<string, string> Metadata, string Key)> CardSheets { get; } = [];
    public Dictionary<string, SavedCardFacts> SavedCards { get; } = [];
    public List<SavedCardCharge> CardCharges { get; } = [];
    public SavedCardPayment? NextCardPayment { get; set; }
    public List<string> Detached { get; } = [];
    public bool DetachFails { get; set; }
    /// <summary>
    /// AutoPay (migration 133): each card the bank was asked to check for later charges, and how the next check goes
    /// ("ok" unless set: then "action" to the bank's own page, "failed" with why, or "error"). A check that passed is a
    /// setup intent Stripe knows (SavedCards), as it would be when the member comes back.
    /// </summary>
    public List<CardCheck> CardChecks { get; } = [];
    public CardCheckResult? NextCardCheck { get; set; }
    public bool Ready => true;

    /// <summary>How our own account with Stripe stands (Early/Coming.cs).</summary>
    public StripeStanding? Standing { get; set; }
    public Task<StripeStanding?> StandingAsync() => Task.FromResult(Standing);

    /// <summary>
    /// When something breaks (migration 176). Stripe isn't answering at all while this is set, and isn't being asked: what
    /// the real one says then. Payments it has by our own name for each try (one whose answer never came), and those it was
    /// asked to give up on (it won't, while <see cref="WontGiveUp"/>: they've just gone through).
    /// </summary>
    public bool Gone { get; set; }
    public Dictionary<string, FoundPayment> Found { get; } = [];
    public List<string> GivenUp { get; } = [];
    public bool WontGiveUp { get; set; }

    private void There(bool looking = false)
    {
        if (!Gone) return;
        var none = new StripeNoAnswerException("it isn't answering, so it isn't being asked just now", sent: false);
        throw looking ? none.WhileLooking() : none;
    }

    public Task<FoundPayment?> FindPaymentAsync(string customerId, string key, DateTimeOffset since)
    {
        There();
        return Task.FromResult(Found.GetValueOrDefault(key));
    }

    public Task<bool> CancelPaymentAsync(string intentId)
    {
        There();
        GivenUp.Add(intentId);
        return Task.FromResult(!WontGiveUp);
    }

    public Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl)
    {
        There();
        Pages.Add((t, successUrl, cancelUrl));
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_{t.TopupId}");
    }

    public Task<string?> TopupSheetAsync(TopupCharge t)
    {
        There();
        Sheets.Add(t);
        return Task.FromResult<string?>($"pi_test_{t.TopupId}_secret_x");
    }

    /// <summary>The id of the payment made for the nth card sheet with a key of its own.</summary>
    public string SheetIntent(int n) => $"pi_test_sheet_{mark}_{n}";

    public Task<SheetPayment?> PaymentSheetAsync(SheetCharge charge)
    {
        ArgumentNullException.ThrowIfNull(charge);
        There();
        var at = PaymentSheets.FindIndex((c) => c.IdempotencyKey == charge.IdempotencyKey);
        if (at < 0)
        {
            PaymentSheets.Add(charge);
            at = PaymentSheets.Count - 1;
        }
        return Task.FromResult<SheetPayment?>(new(SheetIntent(at + 1), $"{SheetIntent(at + 1)}_secret_x"));
    }

    public Task<PaymentFacts?> CheckoutAsync(string sessionId)
    {
        There(looking: true);
        return Task.FromResult(Known.GetValueOrDefault(sessionId));
    }

    public Task<PaymentFacts?> IntentAsync(string intentId)
    {
        There(looking: true);
        return Task.FromResult(Known.GetValueOrDefault(intentId));
    }

    public Task<string?> PaymentPageAsync(PaymentPage page)
    {
        There();
        PaymentPages.Add(page);
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_page_{PaymentPages.Count}");
    }

    public Task<bool> RefundAsync(string intentId, string idempotencyKey)
    {
        Refunds.Add((intentId, idempotencyKey));
        return Task.FromResult(true);
    }

    public Task<IdentityFacts?> IdentityAsync(string sessionId) => Task.FromResult(Identities.GetValueOrDefault(sessionId));

    public Task<string?> SubscriptionPageAsync(SubscriptionPage page)
    {
        SubscriptionPages.Add(page);
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_sub_{SubscriptionPages.Count}");
    }

    public Task<JsonObject?> CheckoutJsonAsync(string sessionId) => Task.FromResult(Sessions.GetValueOrDefault(sessionId)?.DeepClone() as JsonObject);

    public Task<JsonObject?> InvoiceJsonAsync(string invoiceId) => Task.FromResult(Invoices.GetValueOrDefault(invoiceId)?.DeepClone() as JsonObject);

    public Task<SubscriptionItemFacts?> SubscriptionItemAsync(string subscriptionId) => Task.FromResult(Items.GetValueOrDefault(subscriptionId));

    public Task<PriceChange> ChangeSubscriptionPriceAsync(SubscriptionItemFacts item, long amountCents, string name, bool chargeNow, string idempotencyKey)
    {
        PriceChanges.Add((item, amountCents, name, chargeNow, idempotencyKey));
        if (chargeNow && Declines) return Task.FromResult(PriceChange.Declined);
        foreach (var (sub, it) in Items.ToList())
            if (it.ItemId == item.ItemId) Items[sub] = it with { AmountCents = amountCents };
        return Task.FromResult(PriceChange.Done);
    }

    public Task<JsonObject?> CancelAtPeriodEndAsync(string subscriptionId)
    {
        Cancelled.Add(subscriptionId);
        return Task.FromResult(Subscriptions.GetValueOrDefault(subscriptionId)?.DeepClone() as JsonObject);
    }

    public Task<IdentityStart> IdentityStartAsync(string? email, Guid userId, string returnUrl)
    {
        IdentityStarts.Add((email, userId, returnUrl));
        return Task.FromResult(new IdentityStart($"vs_test_{IdentityStarts.Count}_{userId:N}", $"https://verify.stripe.example/start/{IdentityStarts.Count}"));
    }

    public Task DeleteCustomerAsync(string customerId)
    {
        DeletedCustomers.Add(customerId);
        return Task.CompletedTask;
    }

    public Task<StripePage?> EventsAsync(IReadOnlyList<string> types, DateTimeOffset since, string? startingAfter) =>
        Task.FromResult(Down ? null : Page(Events.Where((e) => types.Contains((string?)e["type"] ?? "") && (long?)e["created"] >= since.ToUnixTimeSeconds()), startingAfter));

    public Task<StripePage?> BalanceTransactionsAsync(DateTimeOffset since, string? startingAfter) =>
        Task.FromResult(Down ? null : Page(BalanceTransactions.Where((t) => (long?)t["created"] >= since.ToUnixTimeSeconds()), startingAfter));

    public Task<string?> InvoiceForIntentAsync(string intentId) => Task.FromResult(IntentInvoices.GetValueOrDefault(intentId));
    public Task<string?> IntentForInvoiceAsync(string invoiceId) =>
        Task.FromResult(IntentInvoices.Where((x) => x.Value == invoiceId).Select((x) => x.Key).FirstOrDefault());

    public Task<string?> CustomerAsync(Guid userId, string? email, string? name)
    {
        Customers.Add(userId);
        return Task.FromResult<string?>($"cus_test_{userId:N}");
    }

    public Task<string?> SetupPageAsync(SetupPage page)
    {
        SetupPages.Add(page);
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/setup/cs_test_setup_{SetupPages.Count}");
    }

    public Task<SavedMethod?> SetupResultAsync(string sessionId) => Task.FromResult(Setups.GetValueOrDefault(sessionId));

    public Task<ChargeOutcome> ChargeSavedAsync(SavedCharge charge)
    {
        Charges.Add(charge);
        var outcome = NextCharge ?? new ChargeOutcome(charge.Kind == "direct_debit" ? "processing" : "paid", $"pi_test_debit_{Charges.Count}", null);
        return Task.FromResult(outcome with { IntentId = outcome.IntentId ?? $"pi_test_debit_{Charges.Count}" });
    }

    public Task<IntentState?> IntentStateAsync(string intentId) => Task.FromResult(Intents.GetValueOrDefault(intentId));

    public Task<CardFacts?> CardAsync(string intentId)
    {
        CardsAsked.Add(intentId);
        return Task.FromResult(Cards.GetValueOrDefault(intentId));
    }

    /// <summary>Stripe's record of each attempt at a card payment, by its charge (migration 147), and each one asked about.</summary>
    public Dictionary<string, ChargeFacts> Attempts { get; } = [];
    public List<string> AttemptsAsked { get; } = [];

    public Task<ChargeFacts?> ChargeAsync(string chargeId)
    {
        AttemptsAsked.Add(chargeId);
        return Task.FromResult(Down ? null : Attempts.GetValueOrDefault(chargeId));
    }

    public Task<string?> CardCustomerAsync(Guid userId, string? email, string? name)
    {
        There();
        CardCustomers.Add(userId);
        return Task.FromResult<string?>($"cus_member_{userId:N}");
    }

    public Task<CardSetupSheet?> CardSetupSheetAsync(string customerId, IReadOnlyDictionary<string, string> metadata, string idempotencyKey)
    {
        CardSheets.Add((customerId, metadata, idempotencyKey));
        return Task.FromResult<CardSetupSheet?>(new($"seti_test_{CardSheets.Count}", $"seti_test_{CardSheets.Count}_secret_x"));
    }

    public Task<SavedCardFacts?> SavedCardAsync(string id) => Task.FromResult(SavedCards.GetValueOrDefault(id));

    public Task<SavedCardPayment> PayWithSavedCardAsync(SavedCardCharge charge)
    {
        if (Gone) return Task.FromResult(new SavedCardPayment("down", null, null, null, null));
        CardCharges.Add(charge);
        var r = NextCardPayment ?? new SavedCardPayment("paid", null, null, null, null);
        r = r with { IntentId = r.IntentId ?? CardIntent(CardCharges.Count) };
        // Stripe now knows the payment, as it would (the member's return and its webhook read it)
        if (r.Status == "paid") Known[r.IntentId!] = new PaymentFacts(true, new Dictionary<string, string>(charge.Metadata), r.IntentId!, charge.AmountCents);
        return Task.FromResult(r);
    }

    public Task<CardCheckResult> CheckCardForLaterAsync(CardCheck check)
    {
        ArgumentNullException.ThrowIfNull(check);
        CardChecks.Add(check);
        var r = NextCardCheck ?? new CardCheckResult("ok", null, null, null);
        r = r with { Id = r.Id ?? $"seti_test_check_{CardChecks.Count}" };
        if (r.Status == "action") r = r with { Redirect = r.Redirect ?? $"https://hooks.stripe.com/3d_secure/{r.Id}" };
        // Stripe knows the check, as it would (the member's return and its webhook read it): done once it passed
        SavedCards[r.Id!] = new SavedCardFacts(r.Status == "ok", new Dictionary<string, string>(check.Metadata), check.CustomerId, check.PaymentMethodId,
            null, "visa", "4242", 12, DateTime.UtcNow.Year + 3, "credit", "AU", null);
        return Task.FromResult(r);
    }

    public Task<bool> DetachCardAsync(string paymentMethodId)
    {
        if (DetachFails) return Task.FromResult(false);
        Detached.Add(paymentMethodId);
        return Task.FromResult(true);
    }

    /// <summary>
    /// The refund flow (migration 142): each refund asked for, as Stripe would keep it (by our refund's id: asked again, the
    /// same one), and how the next new one goes ("succeeded" unless set: "pending", "failed" with why, or "error"); a pending
    /// one's state once the clock asks (RefundStates, else still pending).
    /// </summary>
    public List<FeeRefundRequest> FeeRefunds { get; } = [];
    public Dictionary<long, FeeRefundOutcome> FeeRefundsMade { get; } = [];
    public FeeRefundOutcome? NextFeeRefund { get; set; }
    public Dictionary<string, FeeRefundOutcome> RefundStates { get; } = [];

    public Task<FeeRefundOutcome> RefundFeeAsync(FeeRefundRequest refund)
    {
        ArgumentNullException.ThrowIfNull(refund);
        FeeRefunds.Add(refund);
        if (FeeRefundsMade.TryGetValue(refund.RefundId, out var had)) return Task.FromResult(had);
        var r = NextFeeRefund ?? new FeeRefundOutcome("succeeded", null, null);
        NextFeeRefund = null;
        if (r.Status == "error") return Task.FromResult(r);
        r = r with { Id = r.Id ?? $"re_test_{mark}_{refund.RefundId}" };
        FeeRefundsMade[refund.RefundId] = r;
        return Task.FromResult(r);
    }

    public Task<FeeRefundOutcome> RefundStateAsync(string refundId) =>
        Task.FromResult(RefundStates.GetValueOrDefault(refundId) ?? new FeeRefundOutcome("pending", refundId, null));

    /// <summary>Stripe's paging: 2 a page here (so paging is tested), newest first, after the one named.</summary>
    private static StripePage? Page(IEnumerable<JsonObject> all, string? startingAfter)
    {
        var list = all.ToList();
        var from = startingAfter is null ? 0 : list.FindIndex((x) => (string?)x["id"] == startingAfter) + 1;
        var page = list.Skip(from).Take(2).Select((x) => (JsonObject)x.DeepClone()).ToList();
        return new StripePage(page, from + page.Count < list.Count);
    }
}
