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
/// Autobiller (migration 133; register section 81), the way the reference site's works: "a post-paid option" for the balance. The
/// database keeps who has it on, each week's charge and the rules, and decides everything; this is what talks to Stripe.
/// Turning it on, or changing its card, has the member's bank check their saved card for later charges first (a
/// SetupIntent off session on the card's own payment method, the member there: on the website, the bank's own page when
/// it wants one, back to /account/autobiller). Then the clock, every five minutes: Wednesday's email of what Thursday's
/// charge will be (autobiller_notices()), Thursday's charges (autobiller_take(), each off session with the same key every
/// try, so it's never taken twice), and how each went (autobiller_result()). Stripe's messages finish both too. Test mode
/// without Stripe, or a test card: the check passes and the charge is paid at once.
/// </summary>
public sealed partial class Autobiller(Db db, IPayments payments, IOptions<SiteOptions> site, ILogger<Autobiller> log)
{
    /// <summary>The member's page: my_autobiller(), and whether Autobiller can be turned on here now (Stripe, or test mode).</summary>
    public async Task<JsonObject> PageAsync(Caller who, CancellationToken cancel = default)
    {
        var mine = JsonNode.Parse(await db.ScalarAsync(who, "select my_autobiller()::text", [], cancel) ?? "{}") as JsonObject ?? [];
        mine["ready"] = payments.Ready || site.Value.TestMode;
        return mine;
    }

    /// <summary>
    /// Turning it on with one of the member's saved cards, or changing its card: the database's checks first (their own card,
    /// in date, the terms agreed, nothing owed to turn it on), then the bank's check. On at once (Doc), or the bank's own page
    /// (Redirect), or why not (Error and its status). The database's refusals come back as PostgresException.
    /// </summary>
    public async Task<(JsonObject? Doc, string? Redirect, string? Error, int Status)> TurnOnAsync(Caller who, long card, string version)
    {
        var user = who.UserId!.Value;
        var start = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_check_start($1, $2, $3)::text", [user, card, version]) ?? "null") as JsonObject;
        var method = (string?)start?["method"] ?? "";
        var customer = (string?)start?["customer"];
        if (method.StartsWith("test_", StringComparison.Ordinal) || !payments.Ready)
        {
            if (!site.Value.TestMode)
            {
                await FailedAsync(user, null);
                return (null, null, AutobillerWords.Said("off"), 400);
            }
            // test mode without Stripe, or a test card: the bank's check passes at once
            var test = $"test_autobiller_{user:N}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
            return (await DoneAsync(user, test), null, null, 200);
        }
        if (string.IsNullOrEmpty(customer))
        {
            await FailedAsync(user, null);
            return (null, null, AutobillerWords.Said("notStarted"), 400);
        }
        var meta = new Dictionary<string, string>
        {
            ["kind"] = "autobiller", ["user_id"] = user.ToString(), ["card_id"] = card.ToString(CultureInfo.InvariantCulture),
        };
        CardCheckResult r;
        try
        {
            r = await payments.CheckCardForLaterAsync(new CardCheck(customer, method, meta, $"{site.Value.SiteUrl}/account/autobiller",
                $"autobiller-check-{user:N}-{card}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 10000}"));
        }
        catch (Stripe.StripeException e)
        {
            log.LogError(e, "Stripe refused Autobiller's card check");
            r = new CardCheckResult("error", null, null, null);
        }
        switch (r.Status)
        {
            case "ok" when r.Id is { } id:
                return (await DoneAsync(user, id), null, null, 200);
            case "action" when r.Id is { } id && r.Redirect is { } url && url.StartsWith("https://", StringComparison.Ordinal):
                await db.ScalarAsync(Caller.Service, "select autobiller_check_intent($1, $2)::text", [user, id]);
                return (null, url, null, 200);
            case "failed":
                await FailedAsync(user, null);
                return (null, null, AutobillerWords.Declined(r.Failure), 402);
            default:
                await FailedAsync(user, null);
                return (null, null, AutobillerWords.Said("notStarted"), 400);
        }
    }

    private async Task<JsonObject?> DoneAsync(Guid user, string intent)
    {
        await db.ScalarAsync(Caller.Service, "select autobiller_check_intent($1, $2)::text", [user, intent]);
        return JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_check_done($1, $2)::text", [user, intent]) ?? "null") as JsonObject;
    }

    private async Task FailedAsync(Guid user, string? intent) =>
        await db.ScalarAsync(Caller.Service, "select autobiller_check_failed($1, $2)::text", [user, (object?)intent ?? DBNull.Value]);

    /// <summary>
    /// Back from the bank's page (the member's return, with Stripe's setup_intent), or Stripe's message: Autobiller's on with
    /// the card if Stripe says the check passed, it's an Autobiller check, the member's own (when they're asking) and the card
    /// one of their saved cards under their own customer; once, whoever gets there first. The bank said no: the check ends,
    /// and why comes back. Null and no words when it isn't one to finish.
    /// </summary>
    public async Task<(JsonObject? Doc, string? Error)> CheckedAsync(Guid? user, string setupIntent)
    {
        if (!payments.Ready || !SetupIntentId().IsMatch(setupIntent)) return (null, null);
        var f = await payments.SavedCardAsync(setupIntent);
        if (f is null || f.Metadata.GetValueOrDefault("kind") != "autobiller" || !Guid.TryParse(f.Metadata.GetValueOrDefault("user_id"), out var owner)
            || (user is { } u && u != owner)) return (null, null);
        if (!f.Done)
        {
            await FailedAsync(owner, setupIntent);
            return (null, AutobillerWords.Declined(null));
        }
        var customer = await db.ScalarAsync(Caller.Service, "select stripe_customer_id from profiles where id = $1", [owner]);
        var mine = f.PaymentMethodId is { } pm
            && await db.ScalarAsync(Caller.Service, "select id from saved_cards where user_id = $1 and method = $2", [owner, pm]) is not null;
        if (!mine || customer is null || customer != f.CustomerId) return (null, null);
        try
        {
            return (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_check_done($1, $2)::text", [owner, setupIntent]) ?? "null") as JsonObject, null);
        }
        catch (PostgresException e)
        {
            return (null, user is null ? null : ErrorWords.Friendly(e.MessageText).Text);
        }
    }

    /// <summary>
    /// The clock's part, every five minutes: Wednesday's emails from 9 am Brisbane (autobiller_notices()), then Thursday's
    /// charges from 9 am (autobiller_take(): each one, or one Stripe didn't answer about, tried again), then Site health's
    /// mark. What it did.
    /// </summary>
    public async Task<JsonObject> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        // the database takes the time in UTC
        now = now.ToUniversalTime();
        var done = new JsonObject
        {
            ["told"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_notices($1)::text", [now], cancel) ?? "0"),
        };
        var due = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_take($1, 20)::text", [now], cancel) ?? "[]") as JsonArray ?? [];
        long taken = 0;
        foreach (var c in due.OfType<JsonObject>())
        {
            if (cancel.IsCancellationRequested) break;
            if (await ChargeAsync(c) != "error") taken++;
        }
        done["charged"] = taken;
        done["mark"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select autobiller_mark($1)::text", [now], cancel) ?? "null");
        return done;
    }

    /// <summary>
    /// One week's charge: off session, the member not there (the bank checked the card for this when Autobiller went on), its
    /// key the charge's own so every try is the same payment. Test mode without Stripe, or a test card: paid at once. Paid,
    /// the card and Stripe's rating of it are kept (migration 130, as for any card top-up).
    /// </summary>
    public async Task<string> ChargeAsync(JsonObject c)
    {
        ArgumentNullException.ThrowIfNull(c);
        var id = (long)Js.Number(c["id"]);
        var topup = (long)Js.Number(c["topup"]);
        var method = (string?)c["method"] ?? "";
        var customer = (string?)c["customer"];
        var total = (decimal)Js.Number(c["total"]);
        if (method.StartsWith("test_", StringComparison.Ordinal) || !payments.Ready)
            return site.Value.TestMode ? await ResultAsync(id, $"test_autobiller_charge_{id}", "paid", null) : "error";
        if (string.IsNullOrEmpty(customer)) return await ResultAsync(id, null, "failed", "There's no card on file");
        var meta = new Dictionary<string, string>
        {
            ["kind"] = "topup", ["topup_id"] = topup.ToString(CultureInfo.InvariantCulture), ["user_id"] = Js.String(c["user"]),
            ["autobiller"] = id.ToString(CultureInfo.InvariantCulture),
        };
        var description = $"Tyrebiter fees ({(string?)c["reference"]}): {ErrorWords.Money(Js.Number(c["amount"]), true)}, plus the {ErrorWords.Money(Js.Number(c["fee"]), true)} top-up fee including GST (Autobiller)";
        ChargeOutcome outcome;
        try
        {
            outcome = await payments.ChargeSavedAsync(new SavedCharge(StripePayments.Cents(total), "card", customer, method, null, meta, $"autobiller-{id}", description));
        }
        catch (Stripe.StripeException e)
        {
            log.LogError(e, "Stripe refused an Autobiller charge");
            outcome = new ChargeOutcome("error", null, null);
        }
        var result = await ResultAsync(id, outcome.IntentId, outcome.Status, outcome.Failure);
        if (outcome.Status == "paid" && outcome.IntentId is { } paid) await BalanceEndpoints.CardAsync(db, payments, topup, paid);
        return outcome.Status == "error" ? "error" : result;
    }

    private async Task<string> ResultAsync(long id, string? intent, string status, string? failure) =>
        await db.ScalarAsync(Caller.Service, "select autobiller_result($1, $2, $3, $4)", [id, status, (object?)intent ?? DBNull.Value, (object?)failure ?? DBNull.Value]) ?? status;

    /// <summary>Stripe says a payment succeeded or failed (its message): an Autobiller charge's, by its metadata.</summary>
    public static async Task StripeSaidAsync(Db db, JsonObject meta, string intent, string status, string? failure)
    {
        ArgumentNullException.ThrowIfNull(meta);
        if (Js.Id(Js.StringToNumber(Js.String(meta["autobiller"]))) is not { } charge) return;
        try
        {
            await db.ScalarAsync(Caller.Service, "select autobiller_result($1, $2, $3, $4)", [charge, status, intent, (object?)failure ?? DBNull.Value]);
        }
        catch (PostgresException)
        {
            // a charge we don't have, or one already done: nothing to do
        }
    }

    [GeneratedRegex("^seti_[A-Za-z0-9_]+\\z")] private static partial Regex SetupIntentId();
}
