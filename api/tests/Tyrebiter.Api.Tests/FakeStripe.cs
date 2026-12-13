using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>Stands in for Stripe: records what's asked, and answers with the payments and ID checks set up beforehand.</summary>
internal sealed class FakeStripe : IPayments
{
    public List<(TopupCharge Charge, string Success, string Cancel)> Pages { get; } = [];
    public List<TopupCharge> Sheets { get; } = [];
    public List<PaymentPage> PaymentPages { get; } = [];
    public List<(string Intent, string Key)> Refunds { get; } = [];
    public Dictionary<string, PaymentFacts> Known { get; } = [];
    public Dictionary<string, IdentityFacts> Identities { get; } = [];
    public bool Ready => true;

    public Task<string?> TopupCheckoutAsync(TopupCharge t, string successUrl, string cancelUrl)
    {
        Pages.Add((t, successUrl, cancelUrl));
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_{t.TopupId}");
    }

    public Task<string?> TopupSheetAsync(TopupCharge t)
    {
        Sheets.Add(t);
        return Task.FromResult<string?>($"pi_test_{t.TopupId}_secret_x");
    }

    public Task<PaymentFacts?> CheckoutAsync(string sessionId) => Task.FromResult(Known.GetValueOrDefault(sessionId));

    public Task<PaymentFacts?> IntentAsync(string intentId) => Task.FromResult(Known.GetValueOrDefault(intentId));

    public Task<string?> PaymentPageAsync(PaymentPage page)
    {
        PaymentPages.Add(page);
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_page_{PaymentPages.Count}");
    }

    public Task<bool> RefundAsync(string intentId, string idempotencyKey)
    {
        Refunds.Add((intentId, idempotencyKey));
        return Task.FromResult(true);
    }

    public Task<IdentityFacts?> IdentityAsync(string sessionId) => Task.FromResult(Identities.GetValueOrDefault(sessionId));
}
