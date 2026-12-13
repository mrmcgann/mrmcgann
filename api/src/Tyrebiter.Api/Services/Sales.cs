using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A sale once its invoice exists (src/lib/charges.ts, the marketplace's part of it).</summary>
public sealed class Sales(Db db, Notices notices)
{
    /// <summary>
    /// A marketplace sale (pay_method 'direct'): claimed (claim_invoice_charges(), so the clock never does it twice),
    /// marked waiting for the buyer's payment to the seller, and the buyer told how to pay the seller
    /// (finishBankInvoice()). Anything else is left to the clock, which charges it within the minute.
    /// </summary>
    public async Task FinishDirectAsync(Guid invoiceId)
    {
        if (await db.ScalarAsync(Caller.Service, "select pay_method from invoices where id = $1", [invoiceId]) != "direct") return;
        var claimed = await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('title', coalesce(l.title, 'Lot ' || c.lot_id), 'price', c.price, 'due_at', c.due_at)::text
            from claim_invoice_charges(1, $1) c left join lots l on l.id = c.lot_id limit 1
            """, [invoiceId]);
        if (claimed is null) return;
        var inv = JsonNode.Parse(claimed)!;
        var buyer = await db.ScalarAsync(Caller.Service, """
            update invoices set status = case when balance_due <= 0 then 'paid' else 'deposit_paid' end, paid_at = now(), failure_reason = null,
                   balance_paid_at = case when balance_due <= 0 then now() else balance_paid_at end
            where id = $1 and status = 'charging' returning buyer_id
            """, [invoiceId]);
        if (buyer is null) return;
        var title = (string)inv["title"]!;
        var due = inv["due_at"] is { } d ? DateTimeOffset.Parse((string)d!, CultureInfo.InvariantCulture) : (DateTimeOffset?)null;
        await notices.QueueAsync(Guid.Parse(buyer), "won", $"You won the {title}", Words.BuyerWonDirectLine(title, (double)inv["price"]!, due),
            $"/account/invoices/{invoiceId}", $"won:{invoiceId}", invoiceId);
    }
}
