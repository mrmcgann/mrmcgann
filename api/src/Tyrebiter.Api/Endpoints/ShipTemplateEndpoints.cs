using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Shipping templates, the reference site's way (migration 92; register section 46): a seller's pick-up and shipping under a name,
/// with combined shipping, used on as many of their listings as they like.
///  - GET /api/seller/shipping-templates (?listings=1 adds their open listings a template can go on): my_shipping_templates().
///  - POST /api/seller/shipping-templates { op: "save", template } (its pick-up and shipping checked with List an item's
///    own words, a business member's options as its listings' are (migration 116), then shipping_template_save() with its
///    delivery times (migration 93): every listing on it that can still change changes with it; and what it's sent in,
///    `parcel`: migration 162), { op: "delete",
///    id } (its listings keep their shipping), { op: "apply", id, lots } (shipping_template_apply()).
/// Any member's own, as the member; refusals in the database's words.
/// </summary>
public static class ShipTemplateEndpoints
{
    private const string SignIn = "Log in to see your shipping templates.";

    public static void MapShipTemplateEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/seller/shipping-templates", List).RequireRateLimiting("member");
        app.MapPost("/api/seller/shipping-templates", Change).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.ShipTemplates");

    internal static async Task<IResult> List(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var listings = ctx.Request.Query["listings"].ToString() is "1" or "true";
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select my_shipping_templates($1)::text", [listings], ctx.RequestAborted) ?? "{}");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        if (!await limits.AllowAsync($"ship-templates:{who.UserId}", 120, 3600)) return Members.Fail("Too many changes in an hour. Try again soon.", 429);
        try
        {
            switch (b.Text("op"))
            {
                case "save":
                {
                    // nothing sent: the database refuses it in its words (a name first)
                    var t = b.Object("template") ?? [];
                    // its pick-up and shipping as a listing's are checked and kept (List an item's Shipping step)
                    var form = ListItem.Form.From(new JsonObject
                    {
                        ["pickup"] = t["pickup"]?.DeepClone(), ["shipping"] = t["shipping"]?.DeepClone(), ["ship_free"] = t["ship_free"]?.DeepClone(),
                        ["ship_arrange"] = t["ship_arrange"]?.DeepClone(), ["ship_per"] = t["ship_per"]?.DeepClone(), ["pay_methods"] = new JsonArray("bank"),
                    });
                    // a business member's shipping options say nothing taking away its buyers' rights, as its listings' don't
                    // (migration 116; its membership, migration 87)
                    var business = await db.ScalarAsync(who, "select (coalesce(me()->>'membership', '') = 'business')::text", null, ctx.RequestAborted) == "true";
                    if (ListItem.StepProblem("delivery", form, business) is { } problem) return Members.Fail(problem);
                    var row = ListItem.ListingRow(form);
                    var body = new JsonObject
                    {
                        ["id"] = t["id"] is JsonValue id && Js.Number(id) is var n && double.IsFinite(n) && n > 0 ? (long)n : null,
                        ["name"] = t["name"] is JsonValue nm && nm.GetValueKind() == JsonValueKind.String ? Js.Slice(nm.GetValue<string>(), 200) : "",
                        ["pickup"] = row["pickup"]?.DeepClone(), ["shipping"] = row["shipping"]?.DeepClone(), ["ship_free"] = row["ship_free"]?.DeepClone(),
                        ["ship_arrange"] = row["ship_arrange"]?.DeepClone(), ["ship_per"] = row["ship_per"]?.DeepClone(),
                        // combined shipping: a number, or nothing (none); anything else the database refuses in words
                        ["combine"] = t["combine"] is JsonValue c && c.GetValueKind() != JsonValueKind.Null && !(c.GetValueKind() == JsonValueKind.String && c.GetValue<string>().Trim().Length == 0)
                            ? c.DeepClone() : null,
                        // its delivery times (migration 93): passed as they came, for the database to check in its words
                        ["handling"] = t["handling"]?.DeepClone(), ["cutoff"] = t["cutoff"]?.DeepClone(), ["times"] = t["times"]?.DeepClone(),
                    };
                    // what it's sent in (migration 162), checked first, then kept on it and on the listings on it that can still change
                    if (t["parcel"] is { } parcel) await db.ScalarAsync(who, "select parcel_clean($1::jsonb)::text", [Db.Json(parcel.ToJsonString())], ctx.RequestAborted);
                    var saved = await db.ScalarAsync(who, "select shipping_template_save($1::jsonb)::text", [body.ToJsonString()], ctx.RequestAborted) ?? "{}";
                    if (!t.ContainsKey("parcel") || JsonNode.Parse(saved) is not JsonObject done || done["id"] is not { } made) return Edge.Json(saved);
                    await db.ScalarAsync(who, "select parcel_set('template', $1, $2::jsonb)::text", [(long)Js.Number(made), Db.Json(t["parcel"]?.ToJsonString() ?? "null")], ctx.RequestAborted);
                    done["templates"] = JsonNode.Parse(await db.ScalarAsync(who, "select (my_shipping_templates(false)->'templates')::text", null, ctx.RequestAborted) ?? "[]");
                    return Edge.Json(done.ToJsonString());
                }
                case "delete":
                    return Edge.Json(await db.ScalarAsync(who, "select shipping_template_delete($1)::text", [Js.Id(b.Number("id")) ?? 0], ctx.RequestAborted) ?? "{}");
                case "apply":
                {
                    var lots = (b["lots"] as JsonArray ?? []).Select((x) => Js.Number(x)).Where((x) => double.IsFinite(x) && x > 0 && x == Math.Floor(x))
                        .Select((x) => (long)x).Distinct().Take(300).ToArray();
                    return Edge.Json(await db.ScalarAsync(who, "select shipping_template_apply($1, $2)::text", [Js.Id(b.Number("id")) ?? 0, lots], ctx.RequestAborted) ?? "{}");
                }
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
