using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Refunds of our fees (migration 142; register section 91): 'fee-refund' { kind, feeId, amount?, why, to?, dry? }, any
/// fee we took (a listing fee, a success fee, a store's month, a background check or history report bought on its own, a top-up's or a withdrawal's fee, a monthly invoice's
/// charge), in part or (with no amount) all that's left of it, back the way it was paid unless to is "balance" (a card
/// payment onto the balance instead). admin_fee_refund() checks it first (dry: what it would do, changing nothing, as
/// "check"), then makes it; one back to a card goes to Stripe straight away (FeeRefunds: done, on its way, or Stripe's
/// words why not). The answer: the refund and staff's note in words (feeRefundNote()). The data is on the listing's and
/// the member's staff pages as fee_refunds (admin_fees(): each fee with what's left of it, and the refunds made).
/// </summary>
public static partial class AdminEndpoints
{
    private static readonly string[] FeeKinds = ["listing_fee", "success_fee", "store", "service", "topup_fee", "cashout_fee", "billing"];

    private static async Task<(int Status, JsonObject Answer)> FeeRefundActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        var kind = b.Text("kind");
        if (kind is null || !FeeKinds.Contains(kind) || Js.Id(b.Number("feeId")) is not { } fee) return Refuse(AdminActions.Word("feeRefundWhat"));
        // nothing (or empty): all that's left; anything else as a number, for the database to check
        object amount = b["amount"] is null || (b["amount"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String && Js.Trim((string)v!).Length == 0)
            ? DBNull.Value : b.Number("amount") is var n && double.IsFinite(n) ? n : -1;
        object to = b.Text("to") is "balance" or "card" ? b.Text("to")! : DBNull.Value;
        object why = b.Text("why") is { } w ? w : DBNull.Value;
        const string Sql = "select admin_fee_refund($1, $2::bigint, $3::numeric, $4, $5, $6)::text";
        var check = JsonNode.Parse(await db.ScalarAsync(who, Sql, [kind, fee, amount, why, to, true], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        var refunds = ctx.RequestServices.GetRequiredService<FeeRefunds>();
        // back to a card, only where Stripe can make it (or a test payment)
        if ((string?)check["to"] == "card" && !refunds.CanRefund((string?)check["intent"])) return Refuse(AdminActions.Word("feeRefundNoCard"), 409);
        if (b.Truthy("dry")) return Done(new JsonObject { ["check"] = check });
        var made = JsonNode.Parse(await db.ScalarAsync(who, Sql, [kind, fee, amount, why, to, false], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        if ((string?)made["status"] == "pending" && (string?)made["to"] == "card" && (string?)made["intent"] is { Length: > 0 } intent)
        {
            var (status, result) = await refunds.ToCardAsync((long)Js.Number(made["id"]), intent, (decimal)Js.Number(made["amount"]));
            made["status"] = status;
            if (status == "done") made["note"] = result?["note"]?.DeepClone();
            if (status == "failed") made["failure"] = result?["failure"]?.DeepClone();
        }
        return Done(new JsonObject { ["refund"] = made.DeepClone(), ["note"] = AdminActions.FeeRefundNote(made) });
    }
}
