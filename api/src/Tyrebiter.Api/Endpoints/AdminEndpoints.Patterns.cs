using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Patterns (migration 99): a member's history for our team (GET /api/admin/members/{id}: admin_member(): who they are,
/// who they're linked to and how (never the details themselves), their patterns and those about them, and the latest
/// of what they've listed, bid on, bought, sold, topped up, cashed out and reported, with what staff have done), and what
/// staff say about a pattern ('pattern' { do: "clear" | "remove-bids", patternId, note }: "Looks fine", saying what
/// they checked, admin_pattern(); taking a bidder's bids off the seller's live auctions, saying why (they're told),
/// admin_pattern_remove_bids()). As the admin, so the database checks too; the pattern is the admin log's target.
/// Risk scores (migration 100): the member's page carries their risk, worked out again as it's opened
/// (admin_member_risk(): the reasons with their points, the score, when it went high and what our team said), and staff
/// say a member at elevated or high risk looks fine ('risk' { do: "seen", userId, note }: admin_risk_seen(); the member
/// leaves the queue until their risk goes up). The member is the admin log's target.
/// Staff notes (migration 129): the member's page carries their notes (admin_member_notes(): pinned first, then the
/// newest; a removed one as the record that it was), and staff write one, pin or unpin it, or remove it saying why
/// ('member-note' { do: "add" | "pin" | "unpin" | "remove", userId, noteId, noteText, pin, why }: admin_member_note(),
/// admin_member_note_pin(), admin_member_note_remove()). The member is the admin log's target, and the note's words
/// never go into the log (noteText is one of auditDetail()'s secrets).
/// Card payments (migration 130): the member's page carries their card payments to us, top-ups included
/// (admin_member_cards(): what each paid for, the card's brand, last four digits and country, and Stripe's rating), the
/// card payments Stripe blocked as too risky (migration 147: admin_member_card_blocks(): what each was for, the card
/// tried, why and Stripe's rating), and their saved cards (migration 132: admin_member_saved_cards(), never Stripe's ids).
/// AutoPay (migration 133): the member's page carries theirs (admin_member_autopay(): on or off, its card, the week's
/// charge and the charges so far, who turned it off), and staff turn it off saying why ('autopay-off' { userId, why }:
/// admin_autopay_off(); the member is told). The member is the admin log's target.
/// Price tests (migration 145): the member's page carries the tests they saw or were told of, and those running or
/// planned they're in (admin_member_price_tests(): their group, when they first saw it, whether they were told).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapPatterns(IEndpointRouteBuilder app) => app.MapGet("/api/admin/members/{id:guid}", MemberPage);

    /// <summary>GET /api/admin/members/{id}: a member's history with their risk, or 404.</summary>
    internal static async Task<IResult> MemberPage(Guid id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "users");
        if (refused is not null) return refused;
        // who looked is kept, with a limit nobody's job gets near (Security/OurTeam.cs)
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", id, "users") is { } enough) return enough;
        try
        {
            var o = (JsonObject)JsonNode.Parse(await db.ScalarAsync(who.Value,
                "select (admin_member($1::uuid) || jsonb_build_object('risk', admin_member_risk($1::uuid), 'notes', admin_member_notes($1::uuid), 'cards', admin_member_cards($1::uuid), 'card_blocks', admin_member_card_blocks($1::uuid), 'saved', admin_member_saved_cards($1::uuid), 'autopay', admin_member_autopay($1::uuid), 'fee_refunds', admin_fees($1::uuid, null), 'price_tests', admin_member_price_tests($1::uuid), 'warnings', admin_member_warnings($1::uuid)))::text",
                [id], ctx.RequestAborted) ?? "{}")!;
            // who's looked at them (the owners' and trust & safety's), and their account on its way to another email address
            o["looks"] = JsonNode.Parse(await db.ScalarAsync(who.Value, "select admin_staff_looks($1)::text", [id], ctx.RequestAborted) ?? "[]");
            o["lift"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select signin.lift_of($1)::text", [id], ctx.RequestAborted) ?? "null");
            // and each time they've told us a change to it wasn't them (migration 184)
            o["locks"] = await LocksOfAsync(db, who.Value, id, ctx.RequestAborted);
            return Edge.Json(o.ToJsonString());
        }
        catch (PostgresException e) when (e.MessageText.Contains("member_not_found", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = AdminActions.Word("notFound") }, statusCode: 404);
        }
    }

    private static async Task<(int Status, JsonObject Answer)> PatternActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(Js.StringToNumber(Js.String(b["patternId"]))) is not { } id || id <= 0) return Refuse(AdminActions.Word("patternItem"), 404);
        switch (b.Text("do"))
        {
            case "clear":
            {
                var r = await db.ScalarAsync(who, "select admin_pattern($1, $2)::text", [id, b.Text("note")], ctx.RequestAborted);
                return Done(new JsonObject { ["pattern"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("patternCleared") });
            }
            case "remove-bids":
            {
                var r = JsonNode.Parse(await db.ScalarAsync(who, "select admin_pattern_remove_bids($1, $2)::text", [id, b.Text("note")], ctx.RequestAborted) ?? "null");
                return Done(new JsonObject { ["bids"] = r, ["note"] = AdminActions.BidsRemovedNote(r) });
            }
            default:
                return Refuse(AdminActions.Word("patternDo"));
        }
    }

    private static async Task<(int Status, JsonObject Answer)> NoteActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (!Guid.TryParse(Js.String(b["userId"]), out var user)) return Refuse(AdminActions.Word("noteMember"), 404);
        var todo = b.Text("do");
        if (todo == "add")
        {
            var pin = IsTrue(b["pin"]);
            var r = await db.ScalarAsync(who, "select admin_member_note($1::uuid, $2::text, $3)::text", [user, b.Text("noteText") ?? "", pin], ctx.RequestAborted);
            return Done(new JsonObject { ["memberNote"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word(pin ? "noteAddedPinned" : "noteAdded") });
        }
        if (todo is not ("pin" or "unpin" or "remove")) return Refuse(AdminActions.Word("noteDo"));
        if (Js.Id(Js.StringToNumber(Js.String(b["noteId"]))) is not { } id || id <= 0) return Refuse(AdminActions.Word("noteItem"), 404);
        var done = todo == "remove"
            ? await db.ScalarAsync(who, "select admin_member_note_remove($1, $2::uuid, $3::text)::text", [id, user, b.Text("why")], ctx.RequestAborted)
            : await db.ScalarAsync(who, "select admin_member_note_pin($1, $2::uuid, $3)::text", [id, user, todo == "pin"], ctx.RequestAborted);
        return Done(new JsonObject
        {
            ["memberNote"] = JsonNode.Parse(done ?? "null"),
            ["note"] = AdminActions.Word(todo switch { "remove" => "noteRemoved", "pin" => "notePinned", _ => "noteUnpinned" }),
        });
    }

    private static async Task<(int Status, JsonObject Answer)> AutoPayOffAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (!Guid.TryParse(Js.String(b["userId"]), out var user)) return Refuse(AdminActions.Word("autopayMember"), 404);
        var r = await db.ScalarAsync(who, "select admin_autopay_off($1::uuid, $2::text)::text", [user, b.Text("why")], ctx.RequestAborted);
        return Done(new JsonObject { ["autopay"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("autopayOff") });
    }

    private static async Task<(int Status, JsonObject Answer)> RiskActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (!Guid.TryParse(Js.String(b["userId"]), out var user)) return Refuse(AdminActions.Word("riskMember"), 404);
        if (b.Text("do") != "seen") return Refuse(AdminActions.Word("riskDo"));
        var r = await db.ScalarAsync(who, "select admin_risk_seen($1::uuid, $2::text)::text", [user, b.Text("note")], ctx.RequestAborted);
        return Done(new JsonObject { ["risk"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("riskSeen") });
    }
}
