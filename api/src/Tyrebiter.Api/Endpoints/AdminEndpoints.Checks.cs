using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The automatic checks (migration 98): a listing's for its staff page (GET /api/admin/listings/{id}/checks:
/// admin_screen_checks(): the one that counts now, the earlier ones, and its questions' that are waiting on a person),
/// and what staff say about one ('screen' { do: "clear" | "again", checkId, note }: "Looks fine", with what they checked,
/// admin_screen_clear(); "It was right", saying what was done about it; "Check again", admin_screen_again()). As the admin,
/// so the database checks too; the check is the admin log's target. And how good they are (migration 170; GET
/// /api/admin/checks: admin_checks()): some of what Claude passed, picked at random, for a person to say whether it was
/// right ('screen-sample' { sampleId, right, reasons, note }: admin_screen_sample()), how many a week we look at, and the
/// checks themselves on or off ('screen-settings' { sample, on, photos }: admin_screen_settings(), the last two an owner's).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapChecks(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/listings/{id:long}/checks", ChecksPage);
        app.MapGet("/api/admin/checks", CheckingPage);
    }

    /// <summary>GET /api/admin/checks: the ones to look at, and how good the checks have been.</summary>
    internal static Task<IResult> CheckingPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "checks", "select admin_checks()::text", []);

    /// <summary>GET /api/admin/listings/{id}/checks.</summary>
    internal static Task<IResult> ChecksPage(HttpContext ctx, Db db, long id) => AsAdminAsync(ctx, db, "listings", "select admin_screen_checks($1)::text", [id]);

    private static async Task<(int Status, JsonObject Answer)> ScreenActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(Js.StringToNumber(Js.String(b["checkId"]))) is not { } id || id <= 0) return Refuse(AdminActions.Word("screenItem"), 404);
        var r = b.Text("do") switch
        {
            "clear" => await db.ScalarAsync(who, "select admin_screen_clear($1, $2, false)::text", [id, b.Text("note")], ctx.RequestAborted),
            "right" => await db.ScalarAsync(who, "select admin_screen_clear($1, $2, true)::text", [id, b.Text("note")], ctx.RequestAborted),
            "again" => await db.ScalarAsync(who, "select admin_screen_again($1)::text", [id], ctx.RequestAborted),
            _ => null,
        };
        return r is null ? Refuse(AdminActions.Word("screenDo")) : Done(new JsonObject { ["check"] = JsonNode.Parse(r) });
    }

    private static async Task<(int Status, JsonObject Answer)> CheckingActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        if (action == "screen-settings")
        {
            var p = new JsonObject();
            foreach (var key in (string[])["sample", "on", "photos"]) if (b.Has(key)) p[key] = b[key]?.DeepClone();
            var saved = await db.ScalarAsync(who, "select admin_screen_settings($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted);
            ctx.RequestServices.GetRequiredService<Settings>().Forget("screening");
            return Done(new JsonObject { ["settings"] = JsonNode.Parse(saved ?? "null") });
        }
        if (Js.Id(Js.StringToNumber(Js.String(b["sampleId"]))) is not { } id || id <= 0) return Refuse(AdminActions.Word("sampleItem"), 404);
        if (b["right"] is not JsonValue v || !v.TryGetValue<bool>(out var right)) return Refuse(AdminActions.Word("sampleRight"));
        var reasons = b["reasons"] is JsonArray list ? list.Take(12).Select((x) => Js.String(x)).ToArray() : [];
        var r = await db.ScalarAsync(who, "select admin_screen_sample($1, $2::boolean, $3::text[], $4::text)::text", [id, right, reasons, b.Text("note")], ctx.RequestAborted);
        return Done(new JsonObject { ["sample"] = JsonNode.Parse(r ?? "null") });
    }
}
