using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A sale once its invoice exists (src/lib/charges.ts: the parts that don't charge a card).</summary>
public sealed class Sales(Db db, Notices notices)
{
    /// <summary>Invoices claimed for finishing (claim_invoice_charges(): each by one finisher only), with their listing's title.</summary>
    private const string Claim = """
        select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('title', l.title)), '[]')::text
        from claim_invoice_charges($1, $2) c left join lots l on l.id = c.lot_id
        """;

    private async Task<List<JsonObject>> ClaimAsync(int limit, Guid? id) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, Claim, [limit, id]) ?? "[]")!.AsArray().OfType<JsonObject>().ToList();

    /// <summary>
    /// A marketplace sale (pay_method 'direct') straight after it's made: claimed, marked waiting for the buyer's
    /// payment to the seller, and the buyer told how to pay the seller. Anything else is left to the clock.
    /// </summary>
    public async Task FinishDirectAsync(Guid invoiceId)
    {
        if (await db.ScalarAsync(Caller.Service, "select pay_method from invoices where id = $1", [invoiceId]) != "direct") return;
        foreach (var inv in await ClaimAsync(1, invoiceId)) await FinishTransferAsync(inv);
    }

    /// <summary>
    /// processCharges(), for invoices paid by transfer (to the seller in the marketplace, or to us): every one waiting,
    /// ten at a time, until the deadline. A card invoice (the old way, kept for old invoices) is the website's: its claim
    /// is handed back untouched, the attempt not counted, so the website's clock charges it with the same Stripe key.
    /// </summary>
    public async Task<int> ProcessAsync(TimeSpan deadline)
    {
        var until = Environment.TickCount64 + (long)deadline.TotalMilliseconds;
        var n = 0;
        while (Environment.TickCount64 < until)
        {
            var batch = await ClaimAsync(10, null);
            if (batch.Count == 0) break;
            var mine = 0;
            foreach (var inv in batch)
            {
                if ((string?)inv["pay_method"] is "bank" or "direct")
                {
                    mine++;
                    try
                    {
                        await FinishTransferAsync(inv);
                    }
                    catch (NpgsqlException)
                    {
                        // left 'charging': the claim lapses after 10 minutes and it's finished then
                    }
                }
                else
                {
                    await db.ScalarAsync(Caller.Service, """
                        update invoices set status = 'pending_charge', charge_attempts = charge_attempts - 1 where id = $1::uuid and status = 'charging'
                        """, [(string)inv["id"]!]);
                }
            }
            n += mine;
            if (mine == 0) break;
        }
        return n;
    }

    private static string Text(JsonNode? v) => v is null ? "undefined" : Js.String(v);

    private static DateTimeOffset? When(JsonNode? v) => v is null ? null : DateTimeOffset.Parse((string)v!, CultureInfo.InvariantCulture);

    /// <summary>
    /// finishBankInvoice(): nothing is charged; the win is confirmed and the buyer told exactly how to pay: the seller
    /// in the marketplace (no tax invoice of ours: nothing of the price passes through us), or us by transfer.
    /// </summary>
    public async Task<string> FinishTransferAsync(JsonObject inv)
    {
        var id = (string)inv["id"]!;
        var title = Js.Truthy(inv["title"]) ? Js.String(inv["title"]) : $"Lot {Text(inv["lot_id"])}";
        var balance = Js.Number(inv["balance_due"]);
        var full = balance <= 0;
        var buyer = await db.ScalarAsync(Caller.Service, """
            update invoices set status = $2, paid_at = now(), failure_reason = null, balance_paid_at = case when $3 then now() else balance_paid_at end
            where id = $1::uuid and status = 'charging' returning buyer_id::text
            """, [id, full ? "paid" : "deposit_paid", full]);
        if (buyer is null) return "skipped";
        var link = $"/account/invoices/{id}";
        if ((string?)inv["pay_method"] == "direct")
        {
            // its email (only) carries the seller's name, mobile and email, and a reply goes straight to them (migration 64)
            var sale = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                select jsonb_build_object('meta', case when l.seller_id is not null then sale_contact_meta(l.seller_id, 'seller') end, 'arrange', sale_arranged(l))::text
                  from invoices i join lots l on l.id = i.lot_id where i.id = $1::uuid
                """, [id]) ?? "{}");
            var meta = sale?["meta"]?.ToJsonString();
            // one the two of them arrange (migration 150): an asking price, or neither a bank transfer nor PayID taken
            var arrange = Js.Truthy(sale?["arrange"]);
            // how they're getting it (migration 90): chosen as they bought, pick-up when it's the only way, or theirs to choose
            var delivery = inv["delivery"] is JsonObject d && d["kind"] is JsonValue k && k.GetValueKind() == JsonValueKind.String ? k.GetValue<string>() : null;
            double? shipping = inv["shipping"] is JsonValue sv && sv.GetValueKind() == JsonValueKind.Number ? sv.GetValue<double>() : null;
            // from a Buy Now only listing (migration 89), by a Fixed Price Offer (migration 131) or by an offer (migration
            // 150): bought, not won, and how many
            if (inv["unit_price"] is not null || (string?)inv["sold_via"] is "fixed_offer" or "offer")
            {
                var quantity = (int)Js.Number(inv["quantity"] ?? 1);
                await notices.QueueAsync(Guid.Parse(buyer), "won", quantity > 1 ? $"You've bought {quantity} × {title}" : $"You've bought the {title}",
                    Words.BuyerBoughtDirectLine(title, quantity, Js.Number(inv["price"]), When(inv["due_at"]), delivery, shipping, arrange), link, $"won:{id}", meta: meta);
                return "paid";
            }
            await notices.QueueAsync(Guid.Parse(buyer), "won", $"You won the {title}",
                Words.BuyerWonDirectLine(title, Js.Number(inv["price"]), When(inv["due_at"]), delivery, shipping, arrange), link, $"won:{id}", meta: meta);
            return "paid";
        }
        var deposit = Js.Number(inv["deposit_applied"] ?? 0);
        // the hold on their card (pay mode "hold", migration 40): placed by the website's clock straight after this
        var hold = await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('amount', h.amount, 'brand', p.card_brand, 'last4', p.card_last4)::text
            from card_holds h join invoices i on i.id = h.invoice_id left join profiles p on p.id = i.buyer_id where h.invoice_id = $1::uuid
            """, [id]);
        var holdText = "";
        if (hold is not null && JsonNode.Parse(hold) is { } h)
        {
            var amount = ErrorWords.Money(Js.Number(h["amount"]), true);
            var card = Js.Truthy(h["last4"]) ? $"your {(Js.Truthy(h["brand"]) ? Js.String(h["brand"]) : "card")} ending {Js.String(h["last4"])}" : "your card";
            holdText = $"We're holding {amount} on {card} until your payment clears (it isn't a charge). If it isn't paid, we take the {amount} and keep it. ";
        }
        var due = When(inv["due_at"]);
        var body = full
            ? $"You've bought the {title}. It's paid in full from your bidding deposit, and your tax invoice is attached. Next, transfer the ownership into your name (the steps are on your invoice) while our transport partner brings it to our depot. Then you book a time to collect it there with your release code."
            : $"You've bought the {title}. {(deposit > 0 ? $"{ErrorWords.Money(deposit, true)} of your bidding deposit has gone towards it. " : "")}Pay the {ErrorWords.Money(balance, true)}{(deposit > 0 ? " balance" : "")} by PayID or bank transfer {(due is null ? "within 3 business days" : $"by {Words.DateLong(due)}")}, reference {Text(inv["ref"])}, to the account on your invoice page, from an account in your name (or your lender can pay us). {holdText}We release the vehicle once it has cleared. If it isn't paid, the sale is cancelled and your account closed. We never change our bank details by email or text.";
        // bought after the auction by agreement (migration 26): nobody "won" it
        var after = (string?)inv["sold_via"] == "after_auction";
        await notices.QueueAsync(Guid.Parse(buyer), "won", after ? $"You've bought the {title}" : $"You won the {title}", body, link, $"won:{id}", Guid.Parse(id));
        return "paid";
    }
}
