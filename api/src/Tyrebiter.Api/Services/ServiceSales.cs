using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// What a member buys on its own (migration 159; register section 113): another background check on their listing, a
/// vehicle history report (migration 160), a courier (migration 162), or 7 days of their business's listings boosted
/// (migration 165). The database makes each one at today's price before anything's paid (background_buy(), report_start(),
/// courier_start(), boost_start(), as the member) and does nothing with it until it's paid for (service_paid()): from the
/// member's balance, on a business's monthly account, or by card, a new one on Stripe's page (in the apps, Stripe's own card
/// sheet) or a saved one. A card payment is recorded once, whoever hears of it first: the member coming back, Stripe's
/// message, or matching with Stripe. A second payment for the same one goes straight back. Test mode without Stripe pretends.
/// </summary>
public sealed partial class ServiceSales(Db db, IPayments payments, IOptions<SiteOptions> site, BackgroundChecks checks, VehicleReports reports, CourierDesk couriers, PublicCache cache, ILogger<ServiceSales> log)
{
    private const string Kind = "service";

    /// <summary>Whether one can be paid for by card.</summary>
    public bool CardsReady => payments.Ready || site.Value.TestMode;

    /// <summary>One about to be bought, as the member: service_doc(), with a report's own id, a courier's booking and the sale it's for,
    /// or a boost's, at the price for as many <paramref name="listings"/> as the page said it lifts. Throws the database's words when it can't be.</summary>
    public async Task<JsonObject> AskAsync(Caller who, string kind, long? lot, string? plate, string? state, string? vin, JsonObject? booking = null, int? listings = null)
    {
        var json = kind == "check" ? await db.ScalarAsync(who, "select background_buy($1)::text", [lot])
            : kind == "courier" ? await db.ScalarAsync(who, "select courier_start($1::jsonb)::text", [Db.Json((booking ?? []).ToJsonString())])
            : kind == "boost" ? await db.ScalarAsync(who, "select boost_start($1)::text", [listings])
            : await db.ScalarAsync(who, "select report_start($1::jsonb)::text",
                [Db.Json((lot is { } l ? new JsonObject { ["lot"] = l } : new JsonObject { ["plate"] = plate, ["state"] = state, ["vin"] = vin }).ToJsonString())]);
        return JsonNode.Parse(json ?? "null") as JsonObject ?? throw new InvalidOperationException("Nothing was made to buy");
    }

    /// <summary>Paid for from the member's balance, or on their business's monthly account (theirs to do: the database checks).</summary>
    public async Task PayAsync(Caller who, long id, bool onAccount)
    {
        await db.ScalarAsync(who, onAccount ? "select pay_service_on_account($1)::text" : "select pay_service_from_balance($1)::text", [id]);
        Paid();
    }

    /// <summary>
    /// Paid for by card: Stripe's page to go to, or with a saved card (migration 132) that card, the member there for their
    /// bank's check. An <paramref name="app"/> never leaves for a page: a new card goes in its own card sheet, and its Stripe
    /// SDK does the bank's check; then it confirms the payment intent.
    /// </summary>
    public async Task<FeeStart> CardAsync(JsonObject sale, Guid user, string? email, long? card, bool app)
    {
        var id = (long)Js.Number(sale["id"]);
        var amount = (decimal)Js.Number(sale["amount"]);
        string kind = (string)sale["kind"]!, name = ServiceWords.Name(kind), what = (string)sale["what"]!, number = id.ToString(CultureInfo.InvariantCulture);
        if (card is { } cardId)
            return await SavedCardAsync(id, user, amount, $"{name}: {what}", BackTo(kind, number), cardId, email, app);
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return FeeStart.Refused(ServiceWords.Said("noCard"));
            var r = await RecordAsync(id, $"test_service_{number}", amount);
            return r.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(r.Error).Text);
        }
        var cents = StripePayments.Cents(amount);
        try
        {
            if (app)
            {
                var sheet = await payments.PaymentSheetAsync(new SheetCharge(cents, Meta(number, user), $"{name}: {what}. On Tyrebiter, including GST", $"service-sheet-{number}", email));
                return sheet is null ? FeeStart.Refused(SavedCards.Said("notStarted")) : new(Intent: sheet.IntentId, Secret: sheet.ClientSecret);
            }
            var url = await payments.PaymentPageAsync(new PaymentPage(name, $"{what}. Includes GST.", cents, Meta(number, user), $"{BackTo(kind, number)}&session={{CHECKOUT_SESSION_ID}}",
                Back(kind, sale), $"service-{number}", email));
            return url is null ? FeeStart.Refused(SavedCards.Said("notStarted")) : new(Url: url);
        }
        catch (Stripe.StripeException e) when (e is not StripeNoAnswerException)
        {
            log.LogError(e, "Stripe refused a payment for a {Kind}", kind);
            return FeeStart.Refused(SavedCards.Said("notStarted"));
        }
    }

    private static Dictionary<string, string> Meta(string id, Guid user) => new() { ["kind"] = Kind, ["service_id"] = id, ["user_id"] = user.ToString() };

    /// <summary>Where the website carries on once it's paid: My listings for a check, their reports for a report, their couriers for a courier, the dealer dashboard for a boost.</summary>
    private string BackTo(string kind, string id) =>
        $"{site.Value.SiteUrl}{kind switch { "check" => "/sell/dashboard", "courier" => "/account/couriers", "boost" => "/dealer/boosts", _ => "/account/reports" }}?service={id}";

    /// <summary>And where it goes back to when they change their mind on Stripe's page: where they were buying it.</summary>
    private string Back(string kind, JsonObject sale) => site.Value.SiteUrl + kind switch
    {
        "check" => "/sell/dashboard",
        "boost" => "/dealer/boosts",
        "courier" => $"/account/couriers/new{((string?)sale["invoice"] is { } invoice ? $"?sale={invoice}" : "")}",
        _ => $"/history-report{(sale["lot"] is { } lot ? $"?lot={Js.String(lot)}" : "")}",
    };

    private async Task<FeeStart> SavedCardAsync(long id, Guid user, decimal amount, string what, string back, long cardId, string? email, bool app)
    {
        JsonObject? card;
        try
        {
            card = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select saved_card_pay($1, $2)::text", [user, cardId]) ?? "null") as JsonObject;
        }
        catch (PostgresException e)
        {
            return FeeStart.Refused(ErrorWords.Friendly(e.MessageText).Text);
        }
        string method = (string?)card?["method"] ?? "", number = id.ToString(CultureInfo.InvariantCulture);
        var customer = (string?)card?["customer"];
        if (method.StartsWith("test_", StringComparison.Ordinal))
        {
            if (!site.Value.TestMode) return FeeStart.Refused(ServiceWords.Said("noCard"));
            await db.ScalarAsync(Caller.Service, "select saved_card_used($1)::text", [method]);
            var t = await RecordAsync(id, $"test_service_card_{number}", amount);
            return t.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(t.Error).Text);
        }
        if (!payments.Ready || string.IsNullOrEmpty(customer)) return FeeStart.Refused(ServiceWords.Said("noCard"));
        // (each press asks for one of its own, so it's any of theirs we don't know the end of)
        if (await PaymentWaits.OpenAsync(db, user, Kind)) return FeeStart.StillChecking;
        var meta = Meta(number, user);
        meta["saved_card"] = "1";
        SavedCardPayment r;
        try
        {
            r = await payments.PayWithSavedCardAsync(new SavedCardCharge(StripePayments.Cents(amount), customer, method, meta, $"{what}. On Tyrebiter, including GST", back, app, $"service-card-{number}", email));
        }
        catch (Stripe.StripeException e)
        {
            log.LogError(e, "Stripe refused a saved card's payment for something bought on its own");
            return FeeStart.Refused(SavedCards.Said("notStarted"));
        }
        if (r.Status is "paid" or "action" or "processing") await db.ScalarAsync(Caller.Service, "select saved_card_used($1)::text", [method]);
        switch (r.Status)
        {
            case "paid":
                var done = await RecordAsync(id, r.IntentId!, amount);
                return done.Ok ? FeeStart.Done : FeeStart.Refused(ErrorWords.Friendly(done.Error).Text);
            case "action" when app && r.ClientSecret is { } secret:
                return new(Intent: r.IntentId, Secret: secret, Authenticate: true);
            case "action" when !app && r.Redirect is { } url && url.StartsWith("https://", StringComparison.Ordinal):
                return new(Url: url);
            case "processing":
                return new(Processing: true);
            case "unknown":
                await PaymentWaits.StartAsync(db, user, Kind, id, $"“{what}”", new Uri(back).AbsolutePath, customer, StripePayments.Cents(amount), $"service-card-{number}");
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
    /// A card payment for one, recorded once however many times we hear of it. A second payment for the same one (two pages open,
    /// say), or for one that's gone, goes straight back to the card.
    /// </summary>
    public async Task<(bool Ok, string? Error)> RecordAsync(long id, string intent, decimal amount)
    {
        try
        {
            await db.ScalarAsync(Caller.Service, "select service_paid($1, $2, $3)::text", [id, intent, amount]);
        }
        catch (PostgresException e)
        {
            if (GaveBack(e.MessageText) && intent.StartsWith("pi_", StringComparison.Ordinal))
                log.LogWarning("A payment for service sale {Id} ({Why}) is given back: {Done}", id, e.MessageText, await payments.RefundAsync(intent, $"service-refund-{intent}"));
            return (false, e.MessageText);
        }
        // the card it was paid with, and Stripe's rating of the payment (migration 130), whichever way it was recorded
        await PaymentCards.RecordAsync(db, payments, Kind, intent);
        Paid();
        return (true, null);
    }

    /// <summary>Straight on to doing it: the clock would too, within a minute.</summary>
    private void Paid()
    {
        checks.Kick();
        reports.Kick();
        couriers.Kick();
    }

    /// <summary>Back from Stripe's page, the bank's check or an app's card sheet: recorded if Stripe says it's paid, it's for one of these, and it's this
    /// member's. Which one it was, or null.</summary>
    public async Task<(long? Id, string? Error)> ConfirmAsync(string? sessionId, string? intentId, Guid user)
    {
        if (!payments.Ready) return (null, null);
        IReadOnlyDictionary<string, string> meta;
        bool paid;
        string intent;
        long cents;
        if (intentId is not null && IntentId().IsMatch(intentId) && await payments.IntentAsync(intentId) is { } p) (meta, paid, intent, cents) = (p.Metadata, p.Paid, p.ProviderRef, p.AmountCents);
        else if (sessionId is not null && SessionId().IsMatch(sessionId) && await payments.CheckoutAsync(sessionId) is { } s) (meta, paid, intent, cents) = (s.Metadata, s.Paid, s.ProviderRef, s.AmountCents);
        else return (null, null);
        if (!paid || meta.GetValueOrDefault("kind") != Kind || meta.GetValueOrDefault("user_id") != user.ToString() || Js.Id(Js.StringToNumber(meta.GetValueOrDefault("service_id") ?? "")) is not { } id) return (null, null);
        var r = await RecordAsync(id, intent, cents / 100m);
        return r.Ok ? (id, null) : (null, r.Error);
    }

    /// <summary>
    /// What the page or app shows once it's paid for: it, and what it bought. A check's listing as its seller sees it (the check
    /// on its way); a report while its buyer waits for it, and where it got to (ready, still coming, or given back); a courier the same;
    /// a boost's page, with it running or lined up.
    /// </summary>
    public async Task<JsonObject> AnswerAsync(Caller who, long id, CancellationToken cancel = default)
    {
        var sale = JsonNode.Parse(await db.ScalarAsync(who, "select my_service($1)::text", [id], cancel) ?? "null") as JsonObject ?? [];
        var answer = new JsonObject { ["ok"] = true, ["paid"] = true };
        if ((string?)sale["kind"] == "check" && sale["lot"] is { } lot)
        {
            answer["background"] = JsonNode.Parse(await db.ScalarAsync(who, "select seller_background($1)::text", [(long)Js.Number(lot)], cancel) ?? "null");
            cache.Forget($"lot:{Js.String(lot)}");
        }
        else if ((string?)sale["kind"] == "report" && await db.ScalarAsync(Caller.Service, "select id::text from vehicle_reports where sale_id = $1", [id], cancel) is { } report)
        {
            // (never cancelled by them closing the page: it's been paid for, and asked for)
            await reports.WaitAsync(Guid.Parse(report), CancellationToken.None);
            answer["report"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('id', id, 'status', status)::text from vehicle_reports where sale_id = $1", [id], cancel) ?? "null");
            // given back while they waited: the sale says so
            sale = JsonNode.Parse(await db.ScalarAsync(who, "select my_service($1)::text", [id], cancel) ?? "null") as JsonObject ?? sale;
        }
        else if ((string?)sale["kind"] == "courier" && await db.ScalarAsync(Caller.Service, "select id::text from courier_bookings where sale_id = $1", [id], cancel) is { } booking)
        {
            var one = long.Parse(booking, CultureInfo.InvariantCulture);
            await couriers.WaitAsync(one, CancellationToken.None);
            answer["courier"] = JsonNode.Parse(await db.ScalarAsync(who, "select my_courier($1)::text", [one], cancel) ?? "null");
            sale = JsonNode.Parse(await db.ScalarAsync(who, "select my_service($1)::text", [id], cancel) ?? "null") as JsonObject ?? sale;
        }
        else if ((string?)sale["kind"] == "boost") answer["boosts"] = JsonNode.Parse(await db.ScalarAsync(who, "select dealer_boosts()::text", [], cancel) ?? "null");
        answer["sale"] = sale;
        return answer;
    }

    public async Task<int> PruneAsync() => int.Parse(await db.ScalarAsync(Caller.Service, "select services_prune()::text") ?? "0", CultureInfo.InvariantCulture);

    /// <summary>Whether a payment was one we didn't want, so it went straight back to the card (service_paid()'s refusals).</summary>
    public static bool GaveBack(string? error) => error is not null && Unwanted().IsMatch(error);

    [GeneratedRegex("service_twice|service_gone|service_amount")] private static partial Regex Unwanted();
    [GeneratedRegex("^cs_[A-Za-z0-9_]+\\z")] private static partial Regex SessionId();
    [GeneratedRegex("^pi_[A-Za-z0-9_]+\\z")] private static partial Regex IntentId();
}
