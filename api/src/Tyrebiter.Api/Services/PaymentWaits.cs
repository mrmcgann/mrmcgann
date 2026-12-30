using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Card payments nobody knows the end of (payment_waits, migration 176): a saved card was charged by one call to Stripe, and
/// its answer never came. It's kept, the member's told we're finding out (and not to pay again), and
/// <see cref="PaymentFinder"/> asks Stripe what became of it.
/// </summary>
public static class PaymentWaits
{
    /// <summary>Our own name for each try, carried by the payment itself, so it can be found.</summary>
    public const string KeyName = "tyrebiter_key";

    /// <summary>One to find out about: what it's for ("topup", "listing_fee", "service"), which, in words, and where they'd try again.</summary>
    public static Task StartAsync(Db db, Guid user, string kind, long item, string what, string link, string customer, long cents, string key) =>
        db.ScalarAsync(Caller.Service, "select payment_wait_start($1, $2, $3, $4, $5, $6, $7, $8)::text", [user, kind, item, what.Length > 200 ? what[..199] + "…" : what, link, customer, cents, key]);

    /// <summary>Whether we're still finding out about one of theirs, so they don't pay twice.</summary>
    public static async Task<bool> OpenAsync(Db db, Guid user, string kind, long? item = null) =>
        await db.ScalarAsync(Caller.Service, "select payment_wait_open($1, $2, $3)::text", [user, kind, (object?)item ?? DBNull.Value]) == "true";
}

/// <summary>
/// The clock, each minute: what became of each payment Stripe didn't answer about. It went through: recorded as Stripe's own
/// message would (whoever gets there first), and the member's told as they always are. It never got there, was declined, or
/// is waiting for the bank to check it's them with nobody there: it's given up on, so it never can, and they're told their
/// card wasn't charged.
/// </summary>
public sealed class PaymentFinder(Db db, IPayments payments, ListingFees fees, ServiceSales services, ILogger<PaymentFinder> log)
{
    /// <summary>How long one still on its way to Stripe could take to get there: until then, none there means nothing.</summary>
    private static readonly TimeSpan OnItsWay = TimeSpan.FromMinutes(3);

    public async Task<int> RunAsync(DateTimeOffset now)
    {
        if (!payments.Ready) return 0;
        var due = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb)::text from payment_waits_due(20) w") ?? "[]") as JsonArray ?? [];
        var settled = 0;
        var from = Environment.TickCount64;
        foreach (var w in due.OfType<JsonObject>())
        {
            // (the rest next minute: closing auctions is waiting on this lane too)
            if (Environment.TickCount64 - from > 30_000) break;
            var id = (long)w["id"]!;
            var started = DateTimeOffset.Parse((string)w["started_at"]!, CultureInfo.InvariantCulture);
            try
            {
                var p = await payments.FindPaymentAsync((string)w["customer"]!, (string)w["key"]!, started);
                switch (p?.Status)
                {
                    case null when now - started < OnItsWay:
                    case "processing":
                        break;
                    case "succeeded":
                        await StripeWebhook.PaymentSucceededAsync(db, fees, p.Json, payments, services);
                        await CloseAsync(id, "paid", p.IntentId);
                        settled++;
                        break;
                    case null:
                    case "canceled":
                        await CloseAsync(id, "not_taken", p?.IntentId);
                        settled++;
                        break;
                    default:
                        // (when Stripe won't, it's just gone through: found paid next time)
                        if (!await payments.CancelPaymentAsync(p.IntentId)) break;
                        await CloseAsync(id, "not_taken", p.IntentId);
                        settled++;
                        break;
                }
            }
            catch (StripeNoAnswerException)
            {
                // still not answering: each is asked about again later
                break;
            }
            catch (Stripe.StripeException e)
            {
                log.LogWarning(e, "Stripe wouldn't say what became of payment {Id}", id);
            }
        }
        // for Site health (nothing until there's been one)
        await db.ScalarAsync(Caller.Service, """
            insert into health_marks (key, at, value)
              select 'payment_waits', now(), jsonb_build_object('open', count(*) filter (where status = 'waiting'), 'oldest', extract(epoch from now() - min(started_at) filter (where status = 'waiting'))::int)
              from payment_waits having count(*) > 0
              on conflict (key) do update set at = excluded.at, value = excluded.value
            """);
        return settled;
    }

    private Task<string?> CloseAsync(long id, string status, string? intent) =>
        db.ScalarAsync(Caller.Service, "select payment_wait_close($1, $2, $3)::text", [id, status, (object?)intent ?? DBNull.Value]);
}
