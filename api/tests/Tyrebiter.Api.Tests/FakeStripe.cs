using System.Text.Json.Nodes;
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
    public List<SubscriptionPage> SubscriptionPages { get; } = [];
    public Dictionary<string, JsonObject> Sessions { get; } = [];
    public Dictionary<string, JsonObject> Invoices { get; } = [];
    public Dictionary<string, JsonObject> Subscriptions { get; } = [];
    public List<string> Cancelled { get; } = [];
    public List<(string? Email, Guid User, string ReturnUrl)> IdentityStarts { get; } = [];
    public List<string> DeletedCustomers { get; } = [];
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

    public Task<string?> SubscriptionPageAsync(SubscriptionPage page)
    {
        SubscriptionPages.Add(page);
        return Task.FromResult<string?>($"https://checkout.stripe.example/c/pay/cs_test_sub_{SubscriptionPages.Count}");
    }

    public Task<JsonObject?> CheckoutJsonAsync(string sessionId) => Task.FromResult(Sessions.GetValueOrDefault(sessionId)?.DeepClone() as JsonObject);

    public Task<JsonObject?> InvoiceJsonAsync(string invoiceId) => Task.FromResult(Invoices.GetValueOrDefault(invoiceId)?.DeepClone() as JsonObject);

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
}
