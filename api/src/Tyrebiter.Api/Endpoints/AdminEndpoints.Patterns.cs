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
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapPatterns(IEndpointRouteBuilder app) => app.MapGet("/api/admin/members/{id:guid}", MemberPage);

    /// <summary>GET /api/admin/members/{id}: a member's history with their risk, or 404.</summary>
    internal static async Task<IResult> MemberPage(Guid id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "users");
        if (refused is not null) return refused;
        try
        {
            return Edge.Json(await db.ScalarAsync(who!.Value, "select (admin_member($1::uuid) || jsonb_build_object('risk', admin_member_risk($1::uuid)))::text",
                [id], ctx.RequestAborted) ?? "null");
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

    private static async Task<(int Status, JsonObject Answer)> RiskActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (!Guid.TryParse(Js.String(b["userId"]), out var user)) return Refuse(AdminActions.Word("riskMember"), 404);
        if (b.Text("do") != "seen") return Refuse(AdminActions.Word("riskDo"));
        var r = await db.ScalarAsync(who, "select admin_risk_seen($1::uuid, $2::text)::text", [user, b.Text("note")], ctx.RequestAborted);
        return Done(new JsonObject { ["risk"] = JsonNode.Parse(r ?? "null"), ["note"] = AdminActions.Word("riskSeen") });
    }
}
