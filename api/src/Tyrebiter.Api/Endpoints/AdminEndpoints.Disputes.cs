using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Dispute reports (migration 96): the open ones oldest first, or the latest closed (GET /api/admin/disputes?status=:
/// admin_disputes()), and one as our team sees it, with every message (GET /api/admin/disputes/{id}: dispute_view()).
/// Staff write to the buyer, the seller or both ('dispute' { disputeId, do: "message", to, body }), and close one with how
/// it ended, what they found, and whether the sale is cancelled and the seller's account closed ('dispute' { disputeId,
/// do: "close", outcome, body, cancelSale, closeAccount }: admin_dispute()). As the admin, so the database checks too.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapDisputes(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/disputes", DisputesPage);
        app.MapGet("/api/admin/disputes/{id}", DisputePage);
    }

    /// <summary>GET /api/admin/disputes?status=open|closed.</summary>
    internal static Task<IResult> DisputesPage(HttpContext ctx, Db db) =>
        PeopleAsync(ctx, db, "disputes", "select admin_disputes($1::text)::text", [ctx.Request.Query["status"].ToString() == "closed" ? "closed" : "open"]);

    /// <summary>GET /api/admin/disputes/{id}: one report, or null.</summary>
    internal static async Task<IResult> DisputePage(HttpContext ctx, Db db, string id)
    {
        var (who, refused) = await GateAsync(ctx, db, "disputes");
        if (refused is not null) return refused;
        var n = Js.Id(Js.StringToNumber(id)) ?? 0;
        // whose it is, so that who looked is kept about each of them, and their details can be asked for
        var both = await db.ScalarAsync(Caller.Service, "select jsonb_build_object('buyer_id', buyer_id, 'seller_id', seller_id)::text from trade_disputes where id = $1", [n], ctx.RequestAborted);
        var people = both is null ? [] : (JsonObject)JsonNode.Parse(both)!;
        foreach (var (_, one) in people)
            if (Guid.TryParse((string?)one, out var about) && await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", about, $"disputes/{n}") is { } enough) return enough;
        return Edge.Json(await db.ScalarAsync(who!.Value, "select (dispute_view($1::bigint) || $2::jsonb)::text", [n, people.ToJsonString()], ctx.RequestAborted));
    }

    private static async Task<(int Status, JsonObject Answer)> DisputeActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(Js.StringToNumber(Js.String(b["disputeId"]))) is not { } id) return Refuse(Disputes.Words("notFound"), 404);
        var r = await db.ScalarAsync(who, "select admin_dispute($1::bigint, $2::text, $3::text, $4::text, $5::text, $6, $7)::text",
            [id, b.Text("do") ?? "", b.Text("to"), b.Truthy("body") ? Js.String(b["body"]) : "", b.Text("outcome"), IsTrue(b["cancelSale"]), IsTrue(b["closeAccount"])],
            ctx.RequestAborted);
        ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
        return Done(new JsonObject { ["dispute"] = JsonNode.Parse(r ?? "null") });
    }
}
