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
/// A business with monthly invoicing on (migration 82) pays for its store on its account instead: its months go on the
/// account (billing_store_start(), renewed by the clock), a dearer plan's rest of the month too (billing_store_change()),
/// and cancelling stops the renewals; Stripe isn't involved.
/// A store's plan (migration 75) sets the price: the store on its own, or a dealer package (a level and how many listings
/// it covers at once). Changing it while paying: Stripe first (dearer charges the rest of the month now, and only goes
/// ahead if the card pays; cheaper is Stripe's price from the next month), then the database (store_plan_change()).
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

    private async Task<JsonObject?> PrivateAsync(long storeId) => JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
        select jsonb_build_object('stripe_subscription', stripe_subscription, 'cancel_at', cancel_at, 'plan', plan, 'listing_limit', listing_limit,
          'next_plan', next_plan)::text from store_private where store_id = $1
        """, [storeId]) ?? "null") as JsonObject;

    /// <summary>A store's one-off setup, GST included (the settings as they're saved).</summary>
    private async Task<double> SetupNowAsync() =>
        Stores.StoreSetup(JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select value::text from settings where key = 'selling'") ?? "null"));

    /// <summary>store_plan_price(): a plan by the month, GST included.</summary>
    private async Task<double> PlanPriceAsync(string plan, int? limit) =>
        Js.Number(JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(store_plan_price($1, $2))::text", [plan, limit]) ?? "null"));

    private static int? Limit(JsonNode? v) => Js.Truthy(v) ? (int)Js.Number(v) : null;

    private static string? IsoOf(JsonNode? t) => Js.Truthy(t) ? Iso(DateTimeOffset.Parse((string)t!, CultureInfo.InvariantCulture)) : null;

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
        // monthly invoicing on: the store's months go on the account (a store paid for that was stopped carries on)
        if (await db.ScalarAsync(Caller.Service, "select billing_on($1)::text", [ownerId]) == "true")
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select billing_store_start($1)::text", [id]);
                return new(Live: true);
            }
            catch (PostgresException e)
            {
                return new(Error: ErrorWords.Friendly(e.MessageText).Text);
            }
        }
        // the plan chosen (migration 75): a dealer package is priced by its listings, with no setup
        var plan = (string?)pv?["plan"] is { } chosen && Dealers.IsPlan(chosen) ? chosen : "store";
        var limit = Limit(pv?["listing_limit"]);
        var price = await PlanPriceAsync(plan, limit);
        var setupFee = plan == "store" ? await SetupNowAsync() : 0;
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
        var (lineName, lineAbout) = Dealers.Line(plan, limit, (string?)st["name"] ?? "");
        List<SubscriptionLine> lines = [new(lineName, lineAbout, Cents(price), true)];
        if (setup > 0) lines.Add(new("Store setup", "Once, with your first month. Includes GST.", Cents(setup), false));
        var url = await payments.SubscriptionPageAsync(new(lines, meta, $"{site.Value.SiteUrl}/account/store?session={{CHECKOUT_SESSION_ID}}",
            $"{site.Value.SiteUrl}/account/store", $"store-{id}-{plan}-{limit ?? 0}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}", email));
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
        return await StripeWebhook.RecordStoreInvoiceAsync(db, inv, payments);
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
        if (payments.Ready && sub is not null && !sub.StartsWith("test_", StringComparison.Ordinal) && !sub.StartsWith("account:", StringComparison.Ordinal))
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

    /// <summary>
    /// The plan a store pays for (migration 75). With no month running: the next payment's (store_plan_set(), the
    /// owner's own). With one running: what a change would do (dry), else Stripe's price first, then the database
    /// (store_plan_change()). A refusal from the database comes through as it is, for its words.
    /// </summary>
    public async Task<(JsonObject? Result, string? Error)> ChangeAsync(Caller who, string plan, int? limit, bool dry)
    {
        var ownerId = who.UserId!.Value;
        if (await StoreAsync(ownerId) is not { } st) return (null, ErrorWords.Friendly("no_store").Text);
        var id = (long)st["id"]!;
        var lim = plan == "store" ? null : limit;
        if (!Js.Truthy(st["paid_ahead"]))
        {
            if (dry) return (new JsonObject { ["when"] = "set", ["price"] = await PlanPriceAsync(plan, lim) }, null);
            var set = JsonNode.Parse(await db.ScalarAsync(who, "select store_plan_set($1, $2)::text", [plan, lim]) ?? "{}") as JsonObject ?? [];
            set["when"] = "set";
            return (set, null);
        }
        var preview = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select store_plan_change($1, $2, $3, true)::text", [id, plan, lim]) ?? "{}") as JsonObject ?? [];
        preview["until"] = IsoOf(preview["until"]);
        if (dry) return (preview, null);
        var when = (string?)preview["when"];
        var price = Js.Number(preview["price"]);
        var fromPrice = Js.Number(preview["from_price"]);
        var pv = await PrivateAsync(id);
        var sub = Js.Truthy(pv?["stripe_subscription"]) ? (string?)pv!["stripe_subscription"] : null;
        // on the business's account (migration 82): the rest of the month goes on it, then the plan, in one go
        if (sub is not null && sub.StartsWith("account:", StringComparison.Ordinal))
        {
            try
            {
                var onAccount = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_store_change($1, $2, $3)::text", [id, plan, lim]) ?? "{}") as JsonObject ?? [];
                onAccount["until"] = IsoOf(onAccount["until"]);
                return (onAccount, null);
            }
            catch (PostgresException e)
            {
                return (null, ErrorWords.Friendly(e.MessageText).Text);
            }
        }
        var stripe = payments.Ready && sub is not null && !sub.StartsWith("test_", StringComparison.Ordinal);
        if (stripe)
        {
            if (await payments.SubscriptionItemAsync(sub!) is not { } item) return (null, Dealers.Words("stripeFailed"));
            var name = (string?)st["name"] ?? "";
            var key = $"store-plan-{id}-{Guid.NewGuid():N}";
            if (when == "now" && Js.Truthy(pv?["next_plan"]))
            {
                // a cheaper plan waiting has Stripe on its price already: back to the one paid for this month first, so the
                // difference charged is from what was paid
                var back = await payments.ChangeSubscriptionPriceAsync(item, Cents(fromPrice),
                    Dealers.Line((string?)pv!["plan"] ?? "store", Limit(pv["listing_limit"]), name).Name, false, key + "-back");
                if (back != PriceChange.Done) return (null, Dealers.Words("stripeFailed"));
                item = item with { AmountCents = Cents(fromPrice) };
            }
            var changed = await payments.ChangeSubscriptionPriceAsync(item, Cents(price), Dealers.Line(plan, lim, name).Name, when == "now", key);
            if (changed == PriceChange.Declined) return (null, Dealers.Words("declined"));
            if (changed != PriceChange.Done) return (null, Dealers.Words("stripeFailed"));
        }
        else if (!site.Value.TestMode)
        {
            return (null, Dealers.Words("noCards"));
        }
        var done = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select store_plan_change($1, $2, $3)::text", [id, plan, lim]) ?? "{}") as JsonObject ?? [];
        done["until"] = IsoOf(done["until"]);
        if (when == "now" && !stripe)
        {
            // test mode: the rest of the month, as Stripe would charge it, recorded straight away
            var now = DateTimeOffset.UtcNow;
            var until = Js.Truthy(done["until"]) ? DateTimeOffset.Parse((string)done["until"]!, CultureInfo.InvariantCulture) : now;
            var share = Math.Clamp((until - now).TotalDays / 30, 0, 1);
            var amount = Math.Round((price - fromPrice) * share, 2, MidpointRounding.AwayFromZero);
            if (amount > 0)
                await db.ScalarAsync(Caller.Service, "select record_store_payment($1, $2::numeric, $3, $4, $5, null, $6, true)::text",
                    [id, amount, $"test_store_part_{id}_{now.ToUnixTimeMilliseconds()}", now, until, sub]);
        }
        return (done, null);
    }

    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex CheckoutId();
}
