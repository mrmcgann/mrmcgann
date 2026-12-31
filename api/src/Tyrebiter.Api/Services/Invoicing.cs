using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Monthly invoicing for businesses (migration 82; register section 36), the way the reference site invoices its dealers: the
/// database keeps the accounts, their charges, the month's invoices and the payments, and decides everything; this is
/// what talks to Stripe. A way to pay is saved on Stripe's own page (setup mode: a bank account with the Direct Debit
/// Request Stripe shows and records, or a card), under the business's own Stripe customer. On the due day the clock
/// takes what's owing from it (billing_debits_due(), then Stripe, then billing_debit_result(); a direct debit is on its
/// way for up to two business days, and its webhook says how it went), and asks Stripe after any still on its way after
/// five days. A business can pay sooner by card on Stripe's page (Pay now), or by bank transfer naming the invoice
/// (matched from the bank statement). Test mode without Stripe pretends: a way to pay saved, and every payment in.
/// </summary>
public sealed partial class Invoicing(Db db, IPayments payments, IOptions<SiteOptions> site, ILogger<Invoicing> log)
{
    /// <summary>Our bank account for paying by transfer, as the invoice and the page show it (null until it's set).</summary>
    public JsonObject? Bank()
    {
        var s = site.Value;
        return s.BankBsb.Length > 0 && s.BankAccount.Length > 0
            ? new JsonObject { ["name"] = s.BankName.Length > 0 ? s.BankName : s.LegalName, ["bsb"] = s.BankBsb, ["account"] = s.BankAccount, ["payid"] = s.BankPayId.Length > 0 ? s.BankPayId : null }
            : null;
    }

    /// <summary>The business's page: my_invoicing(), with our bank account, the terms' version and whether payments are on.</summary>
    public async Task<JsonObject> PageAsync(Caller who, CancellationToken cancel = default)
    {
        var mine = JsonNode.Parse(await db.ScalarAsync(who, "select my_invoicing()::text", [], cancel) ?? "{}") as JsonObject ?? [];
        mine["bank"] = Bank();
        mine["version"] = ListItem.TermsVersion;
        mine["payments_on"] = payments.Ready || site.Value.TestMode;
        return mine;
    }

    private async Task<JsonObject?> NumbersAsync(Guid user) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_numbers(id)::text from billing_accounts where user_id = $1", [user]) ?? "null") as JsonObject;

    /// <summary>
    /// Starts saving a way to pay: Stripe's page (its address), or in test mode without Stripe, one saved straight away.
    /// Its own Stripe customer is made the first time.
    /// </summary>
    public async Task<(string? Url, bool Saved, string? Error)> MethodStartAsync(Caller who, string payBy, string? email, string? name)
    {
        var user = who.UserId!.Value;
        if (payBy is not ("direct_debit" or "card")) return (null, false, Billing.Said("payBy"));
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return (null, false, Billing.Page("noCards"));
            await db.ScalarAsync(Caller.Service, "select billing_method_saved($1, $2, $3, $4, $5, $6, $7, $8)::text",
                [user, payBy, $"cus_test_{user:N}", $"pm_test_{payBy}_{user:N}", payBy == "direct_debit" ? $"mandate_test_{user:N}" : DBNull.Value,
                 DBNull.Value, payBy == "card" ? "visa" : DBNull.Value, payBy == "card" ? "4242" : "3456"]);
            return (null, true, null);
        }
        var customer = await db.ScalarAsync(Caller.Service, "select billing_customer_of($1)", [user]) ?? await payments.CustomerAsync(user, email, name);
        if (customer is null) return (null, false, Billing.Said("stripePage"));
        var meta = new Dictionary<string, string> { ["kind"] = "billing_setup", ["user_id"] = user.ToString(), ["pay_by"] = payBy };
        try
        {
            var url = await payments.SetupPageAsync(new SetupPage(payBy, customer, meta, $"{site.Value.SiteUrl}/account/invoicing?setup={{CHECKOUT_SESSION_ID}}",
                $"{site.Value.SiteUrl}/account/invoicing", $"billing-setup-{user:N}-{payBy}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}"));
            return url is null ? (null, false, Billing.Said("stripePage")) : (url, false, null);
        }
        catch (Stripe.StripeException e) when (e is not StripeNoAnswerException)
        {
            log.LogError(e, "Stripe refused a setup page");
            return (null, false, Billing.Said("stripePage"));
        }
    }

    /// <summary>Back from Stripe's page: saves the way to pay if the session is complete and is this member's.</summary>
    public async Task<bool> MethodDoneAsync(Caller who, string sessionId)
    {
        if (!payments.Ready || !SessionId().IsMatch(sessionId)) return false;
        var s = await payments.SetupResultAsync(sessionId);
        var user = who.UserId!.Value.ToString();
        if (s is null || !s.Done || s.PaymentMethodId is null || s.CustomerId is null || s.Metadata.GetValueOrDefault("kind") != "billing_setup"
            || s.Metadata.GetValueOrDefault("user_id") != user) return false;
        await db.ScalarAsync(Caller.Service, "select billing_method_saved($1, $2, $3, $4, $5, $6, $7, $8)::text",
            [who.UserId!.Value, s.Kind, s.CustomerId, s.PaymentMethodId, (object?)s.MandateId ?? DBNull.Value,
             (object?)(s.MandateUrl is { } u && u.StartsWith("https://", StringComparison.Ordinal) ? u : null) ?? DBNull.Value,
             (object?)s.Brand ?? DBNull.Value, (object?)s.Last4 ?? DBNull.Value]);
        return true;
    }

    /// <summary>
    /// Pay now: what's owing on its invoices (less any on its way), on Stripe's own page by card; or in test mode without
    /// Stripe, paid straight away.
    /// </summary>
    public async Task<(string? Url, bool Paid, string? Error)> PayNowAsync(Caller who, string? email)
    {
        var user = who.UserId!.Value;
        if (await NumbersAsync(user) is not { } n) return (null, false, ErrorWords.Friendly("billing_off").Text);
        var owing = Math.Round((decimal)Js.Number(n["owing"]) - (decimal)Js.Number(n["pending"]), 2);
        if (owing <= 0) return (null, false, Billing.Page("nothing"));
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return (null, false, Billing.Page("noCards"));
            await db.ScalarAsync(Caller.Service, "select billing_stripe_paid($1, $2, $3, 'card')::text", [$"test_pay_{user:N}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", user, owing]);
            return (null, true, null);
        }
        var meta = new Dictionary<string, string> { ["kind"] = "billing", ["user_id"] = user.ToString() };
        var cents = StripePayments.Cents(owing);
        try
        {
            var url = await payments.PaymentPageAsync(new PaymentPage("Your Tyrebiter account", $"What's owing on your monthly invoices: {ErrorWords.Money((double)owing)}, including GST.",
                cents, meta, $"{site.Value.SiteUrl}/account/invoicing?paid={{CHECKOUT_SESSION_ID}}", $"{site.Value.SiteUrl}/account/invoicing",
                $"billing-pay-{user:N}-{cents}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000}", email));
            return url is null ? (null, false, Billing.Said("stripePage")) : (url, false, null);
        }
        catch (Stripe.StripeException e) when (e is not StripeNoAnswerException)
        {
            log.LogError(e, "Stripe refused a payment page");
            return (null, false, Billing.Said("stripePage"));
        }
    }

    /// <summary>Back from paying on Stripe's page: recorded if the session is paid, is for an account, and is this member's.</summary>
    public async Task<bool> PaidAsync(Caller who, string sessionId)
    {
        if (!payments.Ready || !SessionId().IsMatch(sessionId)) return false;
        var s = await payments.CheckoutAsync(sessionId);
        if (s is null || !s.Paid || s.Metadata.GetValueOrDefault("kind") != "billing" || s.Metadata.GetValueOrDefault("user_id") != who.UserId!.Value.ToString()) return false;
        await db.ScalarAsync(Caller.Service, "select billing_stripe_paid($1, $2, $3, 'card')::text", [s.ProviderRef, who.UserId!.Value, s.AmountCents / 100m]);
        await PaymentCards.RecordAsync(db, payments, "billing", s.ProviderRef);
        return true;
    }

    /// <summary>
    /// One debit (the clock's, or staff trying again): Stripe takes it from the saved way to pay, and the database is told
    /// how it went. Test mode without Stripe: in straight away. Stripe not answering leaves it to be tried again (its key
    /// makes the next try the same payment).
    /// </summary>
    public async Task<string> DebitAsync(JsonObject d)
    {
        ArgumentNullException.ThrowIfNull(d);
        var id = (long)Js.Number(d["id"]);
        var amount = (decimal)Js.Number(d["amount"]);
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return "error";
            return await ResultAsync(id, $"test_debit_{id}", "paid", null);
        }
        // (named for the account and the day, never the payment's own number: if a city's lost with the last of what it did, that day's debit is
        // made again here with another number, and Stripe must know it for the same one: migration 179)
        var key = Js.String(d["key"]) is { Length: > 0 } named ? $"billing-{named}" : $"billing-debit-{id}";
        var outcome = await payments.ChargeSavedAsync(new SavedCharge(StripePayments.Cents(amount), Js.String(d["method"]), Js.String(d["customer"]), Js.String(d["payment_method"]),
            Js.Truthy(d["mandate"]) ? Js.String(d["mandate"]) : null,
            new Dictionary<string, string> { ["kind"] = "billing", ["payment_id"] = id.ToString(CultureInfo.InvariantCulture), ["user_id"] = Js.String(d["user"]) },
            key, "Tyrebiter monthly invoice"));
        if (outcome.Status == "error") return "error";
        var result = await ResultAsync(id, outcome.IntentId, outcome.Status, outcome.Failure);
        // a card taken: the card and Stripe's rating of the payment (migration 130; a direct debit has no card)
        if (outcome.Status == "paid" && outcome.IntentId is { } paid) await PaymentCards.RecordAsync(db, payments, "billing", paid);
        return result;
    }

    private async Task<string> ResultAsync(long id, string? intent, string status, string? failure) =>
        await db.ScalarAsync(Caller.Service, "select billing_debit_result($1, $2, $3, $4)", [id, (object?)intent ?? DBNull.Value, status, (object?)failure ?? DBNull.Value]) ?? status;

    /// <summary>
    /// The clock's part, every few minutes: the month's invoices on the 1st (billing_issue()), overdue accounts on hold and
    /// stores renewed (billing_sweep()), from 9 am Brisbane the debits due, and (hourly) Stripe asked about any debit still
    /// on its way after five days. What it did.
    /// </summary>
    public async Task<JsonObject> RunAsync(DateTimeOffset now, bool askStripe, CancellationToken cancel = default)
    {
        // the database takes the time in UTC
        now = now.ToUniversalTime();
        var done = new JsonObject
        {
            ["invoices"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_issue($1)::text", [now], cancel) ?? "0"),
            ["sweep"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_sweep($1)::text", [now], cancel) ?? "null"),
        };
        var brisbane = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane"));
        if (brisbane.Hour >= 9)
        {
            var debits = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_debits_due($1)::text", [now], cancel) ?? "[]") as JsonArray ?? [];
            long taken = 0;
            foreach (var d in debits.OfType<JsonObject>())
            {
                if (cancel.IsCancellationRequested) break;
                if (await DebitAsync(d) != "error") taken++;
            }
            done["debits"] = taken;
        }
        if (askStripe && payments.Ready)
        {
            var stale = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select billing_processing_stale($1)::text", [now], cancel) ?? "[]") as JsonArray ?? [];
            long settled = 0;
            foreach (var p in stale.OfType<JsonObject>())
            {
                if (await payments.IntentStateAsync(Js.String(p["intent"])) is not { } st) continue;
                var status = st.Status switch { "succeeded" => "paid", "requires_payment_method" or "canceled" => "failed", _ => null };
                if (status is null) continue;
                await ResultAsync((long)Js.Number(p["id"]), null, status, st.Failure);
                settled++;
            }
            done["stale"] = settled;
        }
        return done;
    }

    /// <summary>A payment Stripe says succeeded (its webhook, or matching with Stripe): a debit's, or one from Stripe's page.</summary>
    public static async Task StripePaidAsync(Db db, JsonObject meta, string intent, decimal received)
    {
        ArgumentNullException.ThrowIfNull(meta);
        if (Js.Id(Js.StringToNumber(Js.String(meta["payment_id"]))) is { } payment)
            await db.ScalarAsync(Caller.Service, "select billing_debit_result($1, $2, 'paid')", [payment, intent]);
        else if (Guid.TryParse(Js.String(meta["user_id"]), out var user) && received > 0)
            await db.ScalarAsync(Caller.Service, "select billing_stripe_paid($1, $2, $3, 'card')::text", [intent, user, received]);
    }

    /// <summary>A debit Stripe says failed (its webhook): the business is told, and it can go on hold.</summary>
    public static async Task StripeFailedAsync(Db db, JsonObject meta, string intent, string? failure)
    {
        ArgumentNullException.ThrowIfNull(meta);
        if (Js.Id(Js.StringToNumber(Js.String(meta["payment_id"]))) is not { } payment) return;
        try
        {
            await db.ScalarAsync(Caller.Service, "select billing_debit_result($1, $2, 'failed', $3)", [payment, intent, (object?)failure ?? DBNull.Value]);
        }
        catch (PostgresException)
        {
            // a payment we don't have: nothing to do
        }
    }

    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex SessionId();
}
