using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The card a payment to us was made with, and how risky Stripe Radar rated the payment (migration 130), for each card
/// payment that isn't a top-up (a top-up's is kept with it: <see cref="Tyrebiter.Api.Endpoints.BalanceEndpoints.CardAsync"/>): a
/// listing fee or promotion ("listing_fee", by its payment intent), another background check or a history report ("service",
/// by its payment intent: migration 159), a store's month ("store", by its Stripe invoice, paid
/// by the payment intent Stripe's message names or Stripe says paid it) and a business's monthly invoicing paid by card
/// ("billing", by its payment intent). Stripe is asked only while the database doesn't know it yet (payment_card_due()),
/// and it's kept once (payment_card()): our team sees it on the member's page, two accounts paying with one card are
/// linked, and an elevated or highest rating adds to the member's risk score. The payment stands whether or not this works.
/// </summary>
public static partial class PaymentCards
{
    public static async Task RecordAsync(Db db, IPayments? payments, string kind, string reference, string? intent = null, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (payments is not { Ready: true } || string.IsNullOrEmpty(reference)) return;
        try
        {
            if (await db.ScalarAsync(Caller.Service, "select payment_card_due($1, $2)::text", [kind, reference], cancel) != "true") return;
            intent ??= kind == "store" ? await payments.IntentForInvoiceAsync(reference) : reference;
            if (intent is null || !IntentId().IsMatch(intent)) return;
            if (await payments.CardAsync(intent) is { } card)
                await db.ScalarAsync(Caller.Service, "select payment_card($1, $2, $3, $4, $5, $6, $7, $8, $9)::text",
                    [kind, reference, intent, card.Fingerprint, card.Brand, card.Last4, card.Country, card.Risk, card.RiskScore], cancel);
        }
        catch (PostgresException)
        {
            // the payment stands; its card is only something our team looks at
        }
    }

    [GeneratedRegex("^pi_[A-Za-z0-9_]+\\z")] private static partial Regex IntentId();
}
