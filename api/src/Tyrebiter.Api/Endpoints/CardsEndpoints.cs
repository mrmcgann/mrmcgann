using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Saved cards, the reference site's way (migration 132; register section 80): a member's cards kept with Stripe (the reference site's
/// Payment methods), each shown by its brand, last four digits and expiry, never the number.
///  - GET /api/cards: my_saved_cards() (the one used last first, and how many they can save) and whether a card can be
///    added here now (adding).
///  - POST /api/cards { op }: "add" (Stripe's page in setup mode: { url }, back to `back` with ?saved=; or with app: true,
///    Stripe's card sheet in setup mode: { clientSecret, setupIntent }; in test mode without Stripe, a test Visa saved at
///    once: { added: true, card }); "added" { sessionId | setupIntent } (back from Stripe: kept once, as Stripe's message
///    keeps it too: { ok, card }); "remove" { id } (taken off Stripe, then here).
/// Paying with one is the balance's top-up and the listing fee's (BalanceEndpoints, ListingFees).
/// </summary>
public static partial class CardsEndpoints
{
    public static void MapCardsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/cards", Get);
        app.MapPost("/api/cards", Post).RequireRateLimiting("member");
    }

    internal static async Task<IResult> Get(HttpContext ctx, Db db, IPayments payments, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            var mine = JsonNode.Parse(await db.ScalarAsync(who, "select my_saved_cards()::text") ?? "{}") as JsonObject ?? [];
            mine["adding"] = payments.Ready || site.Value.TestMode;
            // the card AutoPay charges while it's on (migration 133): removing it turns AutoPay off
            mine["autopay"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select card_id::text from autopay where user_id = $1 and status = 'on'", [who.UserId!.Value]) ?? "null");
            return Edge.Json(mine.ToJsonString());
        }
        catch (PostgresException)
        {
            return Members.Fail(SavedCards.Said("notSaved"));
        }
    }

    internal static async Task<IResult> Post(HttpContext ctx, Db db, Limits limits, IPayments payments, IOptions<SiteOptions> site, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var user = who.UserId!.Value;
        if (!await limits.AllowAsync($"cards:{user}", 40, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        var log = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Cards");
        try
        {
            switch (b.TextOrEmpty("op"))
            {
                case "add":
                {
                    // saving cards is a way to test stolen ones: 10 a day a member, and never past the most they can keep
                    if (!await limits.AllowAsync($"card-adds:{user}", 10, 86400)) return Members.Fail("Too many attempts. Try again tomorrow.", 429);
                    var have = int.TryParse(await db.ScalarAsync(Caller.Service, "select count(*) from saved_cards where user_id = $1", [user]), out var n) ? n : 0;
                    if (have >= SavedCards.Limits.Max)
                        return Members.Fail(SavedCards.Said("full", new Dictionary<string, string> { ["max"] = SavedCards.Limits.Max.ToString(System.Globalization.CultureInfo.InvariantCulture) }));
                    var app = Flag(b, "app");
                    if (!payments.Ready)
                    {
                        if (!site.Value.TestMode) return Members.Fail(SavedCards.Said("off"));
                        // test mode without Stripe: a test Visa, saved at once
                        var test = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select saved_card_add($1, $2, null, 'visa', '4242', 12, $3, 'credit', 'AU')::text",
                            [user, $"test_card_{Guid.NewGuid():N}", DateTime.UtcNow.Year + 3]) ?? "null");
                        return Edge.Json(new JsonObject { ["added"] = true, ["card"] = test?["card"]?.DeepClone() }.ToJsonString());
                    }
                    var customer = await CustomerAsync(db, payments, who);
                    if (customer is null) return Members.Fail(SavedCards.Said("notStarted"));
                    var meta = new Dictionary<string, string> { ["kind"] = "saved_card", ["user_id"] = user.ToString() };
                    var bucket = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 600000;
                    if (app)
                    {
                        var sheet = await payments.CardSetupSheetAsync(customer, meta, $"card-setup-{user:N}-{bucket}");
                        return sheet is null ? Members.Fail(SavedCards.Said("notStarted"))
                            : Edge.Json(new JsonObject { ["clientSecret"] = sheet.ClientSecret, ["setupIntent"] = sheet.Id }.ToJsonString());
                    }
                    var back = Words.SafePath(b.Truthy("back") ? Js.String(b["back"]) : "/account/cards", "/account/cards");
                    if (back.Length == 0) back = "/account/cards";
                    var sep = back.Contains('?', StringComparison.Ordinal) ? '&' : '?';
                    var url = await payments.SetupPageAsync(new SetupPage("card", customer, meta, $"{site.Value.SiteUrl}{back}{sep}saved={{CHECKOUT_SESSION_ID}}",
                        $"{site.Value.SiteUrl}{back}", $"card-page-{user:N}-{bucket}"));
                    return url is null ? Members.Fail(SavedCards.Said("notStarted")) : Edge.Json(new JsonObject { ["url"] = url }.ToJsonString());
                }
                case "added":
                {
                    var id = b.Truthy("sessionId") ? Js.String(b["sessionId"]) : b.TextOrEmpty("setupIntent");
                    var card = await RecordAsync(db, payments, id, user);
                    outbox.Kick(ctx);
                    return card is null ? Members.Fail(SavedCards.Said("notSaved")) : Edge.Json(new JsonObject { ["ok"] = true, ["card"] = card }.ToJsonString());
                }
                case "remove":
                {
                    if (Js.Id(b.Number("id")) is not { } id) return Members.Fail(SavedCards.Said("notFound"), 404);
                    var method = await db.ScalarAsync(Caller.Service, "select saved_card_method($1, $2)", [user, id]);
                    if (method is null) return Members.Fail(SavedCards.Said("notFound"), 404);
                    // off Stripe first, so a card the member asked us to remove is never left on their customer
                    if (!method.StartsWith("test_", StringComparison.Ordinal) && payments.Ready && !await payments.DetachCardAsync(method))
                        return Members.Fail(SavedCards.Said("removeFailed"));
                    await db.ScalarAsync(Caller.Service, "select saved_card_remove($1, $2)::text", [user, id]);
                    return Results.Json(new { ok = true });
                }
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, log));
        }
    }

    private static bool Flag(Body b, string key) => b[key] is JsonValue v && v.GetValueKind() == JsonValueKind.True;

    /// <summary>The member's own Stripe customer: the one kept on their profile, or (the first time) a new one, kept.</summary>
    internal static async Task<string?> CustomerAsync(Db db, IPayments payments, Caller who)
    {
        var user = who.UserId!.Value;
        if (await db.ScalarAsync(Caller.Service, "select saved_card_customer($1)", [user]) is { Length: > 0 } kept) return kept;
        var name = await db.ScalarAsync(Caller.Service, "select btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) from profiles where id = $1", [user]);
        var made = await payments.CardCustomerAsync(user, await who.EmailAsync(db), name);
        return made is null ? null : await db.ScalarAsync(Caller.Service, "select saved_card_customer($1, $2)", [user, made]);
    }

    /// <summary>
    /// A card Stripe saved (its page in setup mode, cs_…; the app's card sheet or Stripe's message, seti_…): kept once, if
    /// it's a saved card's, the member's own (when they're asking), under their own customer. The same card saved again
    /// keeps one row, and its old payment method comes off Stripe; one refused here (five saved, expired, the account
    /// closed) comes off Stripe again, and the refusal goes back to whoever asked. Null when it isn't one to keep.
    /// </summary>
    internal static async Task<JsonNode?> RecordAsync(Db db, IPayments payments, string id, Guid? user)
    {
        if (!payments.Ready || !SetupId().IsMatch(id)) return null;
        var f = await payments.SavedCardAsync(id);
        if (f is null || !f.Done || f.PaymentMethodId is null || f.Metadata.GetValueOrDefault("kind") != "saved_card") return null;
        if (!Guid.TryParse(f.Metadata.GetValueOrDefault("user_id"), out var owner) || (user is { } u && u != owner)) return null;
        string? customer;
        try
        {
            customer = await db.ScalarAsync(Caller.Service, "select saved_card_customer($1)", [owner]);
        }
        catch (PostgresException)
        {
            // the account's gone: the card comes off Stripe too
            await payments.DetachCardAsync(f.PaymentMethodId);
            return null;
        }
        if (customer is null || customer != f.CustomerId) return null;
        try
        {
            var kept = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select saved_card_add($1, $2, $3, $4, $5, $6, $7, $8, $9)::text",
                [owner, f.PaymentMethodId, f.Fingerprint, f.Brand, f.Last4, f.ExpMonth, f.ExpYear, f.Funding, f.Country]) ?? "null");
            if ((string?)kept?["replaced"] is { Length: > 0 } old && old != f.PaymentMethodId) await payments.DetachCardAsync(old);
            return kept?["card"]?.DeepClone();
        }
        catch (PostgresException)
        {
            await payments.DetachCardAsync(f.PaymentMethodId);
            if (user is null) return null;
            throw;
        }
    }

    [GeneratedRegex("^(cs|seti)_[A-Za-z0-9_]+\\z")] private static partial Regex SetupId();
}
