using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Paying for a store by the month (migration 49; src/lib/storesServer.ts): Stripe's subscriptions on Stripe's own
/// checkout page. Each paid month is recorded once (the return from Stripe and invoice.paid both record it; the invoice
/// counts once) and keeps the store on show until the month ends, plus a few days' grace for the next payment.
/// Cancelling stops the next month; the store stays up until the end of the one paid for. Test mode pretends.
/// </summary>
public sealed partial class StoreBilling(Db db, IPayments payments, IOptions<SiteOptions> site)
{
    /// <summary>Where starting went: Stripe's page, the store already live, or why not.</summary>
    public sealed record Started(string? Url = null, bool Live = false, string? Error = null);

    /// <summary>new Date(…).toISOString(): to the millisecond, in UTC.</summary>
    public static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    /// <summary>cents(): Math.round(n * 100), as JavaScript works it out.</summary>
    private static long Cents(double n) => (long)Js.Round(n * 100);

    private async Task<JsonObject?> StoreAsync(Guid ownerId) => JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
        select jsonb_build_object('id', id, 'name', name, 'status', status, 'approval', approval, 'paid_until', paid_until, 'paid_ahead', paid_until > now())::text
        from stores where owner_id = $1 limit 1
        """, [ownerId]) ?? "null") as JsonObject;

    private async Task<JsonObject?> PrivateAsync(long storeId) => JsonNode.Parse(await db.ScalarAsync(Caller.Service,
        "select jsonb_build_object('stripe_subscription', stripe_subscription, 'cancel_at', cancel_at)::text from store_private where store_id = $1", [storeId]) ?? "null") as JsonObject;

    /// <summary>A store by the month and its one-off setup, GST included (the settings as they're saved).</summary>
    private async Task<(double Price, double Setup)> PriceNowAsync()
    {
        var selling = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select value::text from settings where key = 'selling'") ?? "null");
        return (Stores.StorePrice(selling), Stores.StoreSetup(selling));
    }

    /// <summary>The one-off setup is on a store's first payment only (migration 51 keeps it on its own line).</summary>
    private async Task<bool> SetupDueAsync(long storeId) =>
        await db.ScalarAsync(Caller.Service, "select count(*) from store_payments where store_id = $1", [storeId]) is null or "0";

    /// <summary>startStore(): Stripe's checkout page, or (test mode, no Stripe) a month straight away.</summary>
    public async Task<Started> StartAsync(Guid ownerId, string? email)
    {
        if (await StoreAsync(ownerId) is not { } st) return new(Error: "Set up your store first.");
        if ((string?)st["status"] == "suspended") return new(Error: "Your store is suspended. Call us to sort it out.");
        // our team approves a store before it goes live (migration 66): nobody pays for one we haven't
        if ((string?)st["approval"] != "approved") return new(Error: Stores.ServerWords("notApproved"));
        var id = (long)st["id"]!;
        var pv = await PrivateAsync(id);
        if (Js.Truthy(st["paid_ahead"]) && Js.Truthy(pv?["stripe_subscription"]) && !Js.Truthy(pv?["cancel_at"])) return new(Live: true);
        var (price, setupFee) = await PriceNowAsync();
        var setup = setupFee > 0 && await SetupDueAsync(id) ? setupFee : 0;
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return new(Error: "Card payments aren't set up yet. Call us and we'll set up your store.");
            var now = DateTimeOffset.UtcNow;
            var invoice = $"test_store_{id}_{now.ToUnixTimeMilliseconds()}";
            try
            {
                await db.ScalarAsync(Caller.Service, "select record_store_payment($1, $2::numeric, $3, $4, $5, null, $6)::text",
                    [id, price + setup, invoice, now, now.AddMilliseconds(30 * 86400000L), $"test_sub_{id}"]);
            }
            catch (PostgresException)
            {
                return new(Error: "That didn't work. Try again.");
            }
            if (setup > 0) await db.ScalarAsync(Caller.Service, "update store_payments set setup = $2::numeric where stripe_invoice = $1", [invoice, setup]);
            return new(Live: true);
        }
        var meta = new Dictionary<string, string> { ["kind"] = "store", ["store_id"] = id.ToString(CultureInfo.InvariantCulture), ["owner_id"] = ownerId.ToString() };
        List<SubscriptionLine> lines = [new($"Tyrebiter store: {(string?)st["name"]}", "Your store page on Tyrebiter, by the month. Includes GST.", Cents(price), true)];
        if (setup > 0) lines.Add(new("Store setup", "Once, with your first month. Includes GST.", Cents(setup), false));
        var url = await payments.SubscriptionPageAsync(new(lines, meta, $"{site.Value.SiteUrl}/account/store?session={{CHECKOUT_SESSION_ID}}",
            $"{site.Value.SiteUrl}/account/store", $"store-{id}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}", email));
        return url is not null ? new(Url: url) : new(Error: "Stripe didn't start the payment. Try again.");
    }

    /// <summary>confirmStore(): back from Stripe, records the first month if the session is paid and is this owner's.</summary>
    public async Task<bool> ConfirmAsync(string sessionId, Guid ownerId)
    {
        if (!payments.Ready || !CheckoutId().IsMatch(sessionId)) return false;
        var s = await payments.CheckoutJsonAsync(sessionId);
        var meta = s?["metadata"] as JsonObject;
        if (s is null || (string?)s["mode"] != "subscription" || (string?)meta?["kind"] != "store" || (string?)meta?["owner_id"] != ownerId.ToString()
            || (string?)s["payment_status"] != "paid") return false;
        if (StripeWebhook.IdOf(s["invoice"]) is not { } invoiceId) return false;
        if (await payments.InvoiceJsonAsync(invoiceId) is not { } inv) return false;
        inv["subscription_details"] = new JsonObject { ["metadata"] = meta!.DeepClone() };
        return await StripeWebhook.RecordStoreInvoiceAsync(db, inv);
    }

    /// <summary>cancelStore(): no more months; the store stays up until the end of the one paid for.</summary>
    public async Task<(string? Until, string? Error)> CancelAsync(Guid ownerId)
    {
        if (await StoreAsync(ownerId) is not { } st) return (null, "You don't have a store.");
        var pv = await PrivateAsync((long)st["id"]!);
        var sub = Js.Truthy(pv?["stripe_subscription"]) ? (string?)pv!["stripe_subscription"] : null;
        // the end of the month paid for: paid_until less the few days' grace, or now
        var until = st["paid_until"] is { } paid && Js.Truthy(paid)
            ? Iso(DateTimeOffset.Parse((string)paid!, CultureInfo.InvariantCulture).AddMilliseconds(-3 * 86400000L))
            : Iso(DateTimeOffset.UtcNow);
        if (payments.Ready && sub is not null && !sub.StartsWith("test_", StringComparison.Ordinal))
        {
            if (await payments.CancelAtPeriodEndAsync(sub) is not { } r) return (null, "We couldn't cancel it with Stripe. Try again, or call us.");
            var t = Js.Truthy(r["current_period_end"]) ? r["current_period_end"] : (r["items"]?["data"] as JsonArray)?.FirstOrDefault()?["current_period_end"];
            if (Js.Truthy(t)) until = Iso(DateTimeOffset.FromUnixTimeMilliseconds((long)(Js.Number(t) * 1000)));
        }
        if (sub is not null)
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select store_cancelled($1, $2::timestamptz)::text", [sub, until]);
            }
            catch (PostgresException)
            {
                // the website carries on the same way
            }
        }
        return (until, null);
    }

    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex CheckoutId();
}
