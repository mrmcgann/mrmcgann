using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Invoicing (migration 82): businesses invoiced monthly. The list (GET /api/admin/invoicing: admin_billing_list(), the
/// ones to decide first) and one account (GET /api/admin/invoicing/{id}: admin_billing_account(): its invoices,
/// payments, this month so far and its store). Staff approve one with a limit, decline it, change its limit, put it on
/// hold or take it off, or turn it off ('billing' { id, do, limit?, why? }: admin_billing(); approving a business whose
/// store is paid by card moves its store onto the account: Stripe's subscription stops at the end of its month, and the
/// clock renews it on the account from then); record money that came another way ('billing-payment' { id, amount, note });
/// try the direct debit again once the business has said to ('billing-retry' { id }); and move its store onto the account
/// ('billing-store' { id }). Each is as the admin, so the database checks them too.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapInvoicing(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/invoicing", InvoicingPage);
        app.MapGet("/api/admin/invoicing/{id}", InvoicingAccount);
    }

    /// <summary>GET /api/admin/invoicing: every business that has asked.</summary>
    internal static Task<IResult> InvoicingPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "invoicing", "select admin_billing_list()::text", []);

    /// <summary>GET /api/admin/invoicing/{id}: one account.</summary>
    internal static Task<IResult> InvoicingAccount(HttpContext ctx, Db db, string id) =>
        AsAdminAsync(ctx, db, "invoicing", "select admin_billing_account($1::bigint)::text", [Js.Id(Js.StringToNumber(id)) ?? 0]);

    /// <summary>A store paid by card moves onto its owner's account: Stripe stops the subscription at the end of its month first.</summary>
    internal static async Task<bool> MoveStoreAsync(Db db, IPayments payments, long storeId, CancellationToken cancel)
    {
        var sub = await db.ScalarAsync(Caller.Service, "select stripe_subscription from store_private where store_id = $1 and billing = 'card'", [storeId], cancel);
        if (sub is null) return false;
        if (payments.Ready && !sub.StartsWith("test_", StringComparison.Ordinal) && await payments.CancelAtPeriodEndAsync(sub) is null) return false;
        return await db.ScalarAsync(Caller.Service, "select billing_store_move($1)::text", [storeId], cancel) == "true";
    }

    private static async Task<(int Status, JsonObject Answer)> InvoicingActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (Js.Id(Js.StringToNumber(Js.String(b["id"]))) is not { } id) return Refuse(ErrorWords.Friendly("billing_status").Text);
        var payments = ctx.RequestServices.GetRequiredService<IPayments>();
        var outbox = ctx.RequestServices.GetRequiredService<Outbox>();
        switch (action)
        {
            case "billing":
            {
                decimal? limit = b.Has("limit") && b["limit"] is not null && double.IsFinite(b.Number("limit")) ? (decimal)b.Number("limit") : null;
                var r = JsonNode.Parse(await db.ScalarAsync(who, "select admin_billing($1::bigint, $2::text, $3::numeric, $4::text)::text",
                    [id, b.Text("do") ?? "", limit, b.Truthy("why") ? Js.String(b["why"]) : null], cancel) ?? "null") as JsonObject ?? [];
                // approved: its store paid by card moves onto the account from the end of its month
                if (Js.Id(Js.Number(r["move_store"])) is { } store) r["store_moved"] = await MoveStoreAsync(db, payments, store, cancel);
                outbox.Kick(ctx);
                return Done(new JsonObject { ["account"] = r });
            }
            case "billing-payment":
            {
                var amount = b.Number("amount");
                var r = await db.ScalarAsync(who, "select admin_billing_payment($1::bigint, $2::numeric, $3::text)::text",
                    [id, double.IsFinite(amount) && Math.Abs(amount) < 1e9 ? (decimal)amount : 0m, b.Truthy("note") ? Js.String(b["note"]) : ""], cancel);
                outbox.Kick(ctx);
                return Done(new JsonObject { ["payment"] = JsonNode.Parse(r ?? "null") });
            }
            case "billing-retry":
            {
                var debit = JsonNode.Parse(await db.ScalarAsync(who, "select admin_billing_retry($1::bigint)::text", [id], cancel) ?? "null") as JsonObject;
                var invoicing = ctx.RequestServices.GetRequiredService<Invoicing>();
                var status = debit is null ? "error" : await invoicing.DebitAsync(debit);
                outbox.Kick(ctx);
                return Done(new JsonObject { ["debit"] = status });
            }
        }
        // billing-store: the account's store moved onto it now
        var storeId = await db.ScalarAsync(who, "select (admin_billing_account($1::bigint)->'store'->>'id')", [id], cancel);
        if (storeId is null) return Refuse(ErrorWords.Friendly("no_store").Text);
        return Done(new JsonObject { ["store_moved"] = await MoveStoreAsync(db, payments, long.Parse(storeId, System.Globalization.CultureInfo.InvariantCulture), cancel) });
    }
}
