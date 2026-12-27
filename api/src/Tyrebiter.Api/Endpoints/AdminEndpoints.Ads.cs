using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Ad campaigns (migration 118; register section 66), the way the reference site sells its display ads: a spot bought by the day or
/// the week, or by the thousand views. GET /api/admin/ads/campaigns/{id} (admin_ad_campaign_view(): it, its banners with
/// their views and clicks, each day it's run, and for one bought by the thousand views the days another booking had its
/// spot to itself) and GET /api/admin-export/ad-campaign?id= (admin_ad_campaign_csv(): its report by day and banner, to
/// send the advertiser), with the actions 'ad-campaign-save' { campaignId?, name, advertiser, contact, spot, buy, starts,
/// ends, views, rate, categories, states, priceMin, priceMax, note } (campaignInput(), then admin_ad_campaign_save(),
/// which checks every part in its own words) and 'ad-campaign' { campaignId, do: "pause" | "resume" | "cancel", why }
/// (admin_ad_campaign()), or do "noted" with what was agreed, for one that's behind or finished short of its views
/// (admin_ad_campaign_noted(), migration 119: it leaves the queue). As the admin, so the database checks too; the
/// campaign is the admin log's target, and the site's list of banners (/api/ads) is forgotten after each change. The
/// campaign's page carries its report's breakdowns (by size and the page's category and state) and whose Tyrebiter
/// account its email is; the download is the advertiser's own sheet.
/// The reports about an ad (migration 121; register section 69): GET /api/admin/ads/complaints/{banner}
/// (admin_ad_complaints(): the ad as it runs, the reports waiting and who said each, and the last 20 dealt with) and the
/// action 'ad-complaint' { bannerId, do: "fine" | "stop", note } (admin_ad_complaint_close(): every report waiting
/// closed, and for "stop" the ad switched off at once); the ad is the admin log's target.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapAds(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/ads/campaigns/{id:long}", CampaignPage);
        app.MapGet("/api/admin-export/ad-campaign", CampaignExport);
        app.MapGet("/api/admin/ads/complaints/{id:long}", ComplaintsPage);
    }

    /// <summary>GET /api/admin/ads/complaints/{banner}: the reports about one ad, or 404.</summary>
    internal static async Task<IResult> ComplaintsPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        try
        {
            return Edge.Json(await db.ScalarAsync(who!.Value, "select admin_ad_complaints($1::bigint)::text", [id], ctx.RequestAborted) ?? "null");
        }
        catch (Npgsql.PostgresException e) when (e.MessageText.Contains("ad_not_found", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = AdminActions.Word("complaintItem") }, statusCode: 404);
        }
    }

    /// <summary>'ad-complaint': the reports about an ad dealt with, saying why: it looks fine, or it comes down.</summary>
    private static async Task<(int Status, JsonObject Answer)> ComplaintActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(b.Number("bannerId")) is not { } banner || banner <= 0) return Refuse(AdminActions.Word("complaintItem"), 404);
        var step = b.Text("do");
        if (step is not ("fine" or "stop")) return Refuse(AdminActions.Word("complaintDo"));
        var outcome = await db.ScalarAsync(who, "select admin_ad_complaint_close($1::bigint, $2::text, $3::text)",
            [banner, step == "stop" ? "stopped" : "fine", AskWords.CutText(Or(b, "note"), 300)], ctx.RequestAborted);
        if (step == "stop") Cache(ctx).Forget("ads");
        return Done(new JsonObject { ["outcome"] = outcome, ["note"] = AdminActions.Word(step == "stop" ? "complaintStopped" : "complaintFine") });
    }

    /// <summary>GET /api/admin/ads/campaigns/{id}: one campaign, or 404.</summary>
    internal static async Task<IResult> CampaignPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        var json = await db.ScalarAsync(who!.Value, "select admin_ad_campaign_view($1::bigint)::text", [id], ctx.RequestAborted);
        return json is null or "null" ? Results.Json(new JsonObject { ["error"] = AdminActions.Word("campaignItem") }, statusCode: 404) : Edge.Json(json);
    }

    /// <summary>GET /api/admin-export/ad-campaign?id=: a campaign's report as a spreadsheet (each day and banner, its views and clicks), or 404.</summary>
    internal static async Task<IResult> CampaignExport(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        var id = Js.Id(Js.StringToNumber(ctx.Request.Query["id"].ToString()));
        await AuditAsync(ctx, db, who!.Value.UserId, "export ad campaign", id is > 0 ? $"campaignId:{id}" : null, new JsonObject { ["id"] = ctx.Request.Query["id"].ToString() }, "ok");
        if (id is not > 0) return Results.Json(new JsonObject { ["error"] = AdminActions.Word("campaignItem") }, statusCode: 404);
        var sheet = JsonNode.Parse(await db.ScalarAsync(who.Value, "select admin_ad_campaign_csv($1::bigint)::text", [id], ctx.RequestAborted) ?? "null") as JsonObject;
        return sheet is null ? Results.Json(new JsonObject { ["error"] = AdminActions.Word("campaignItem") }, statusCode: 404) : Sheets.File(ctx, sheet);
    }

    /// <summary>'ad-campaign-save' and 'ad-campaign': a campaign booked or changed, paused, going again or cancelled.</summary>
    private static async Task<(int Status, JsonObject Answer)> CampaignActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        if (action == "ad-campaign-save")
        {
            var input = AdminActions.CampaignInput(b.Root);
            var id = await db.ScalarAsync(who, "select admin_ad_campaign_save($1::jsonb)::text", [Db.Json(input.ToJsonString())], cancel);
            Cache(ctx).Forget("ads");
            return Done(new JsonObject { ["id"] = id is null ? null : long.Parse(id, System.Globalization.CultureInfo.InvariantCulture) });
        }
        if (Js.Id(Js.StringToNumber(Js.String(b["campaignId"]))) is not { } campaign || campaign <= 0) return Refuse(AdminActions.Word("campaignItem"), 404);
        var step = b.Text("do");
        if (step == "noted")
        {
            var what = await db.ScalarAsync(who, "select admin_ad_campaign_noted($1::bigint, $2::text)", [campaign, AskWords.CutText(Or(b, "why"), 300)], cancel);
            return Done(new JsonObject { ["noted"] = what });
        }
        if (step is not ("pause" or "resume" or "cancel")) return Refuse(AdminActions.Word("campaignDo"));
        var status = await db.ScalarAsync(who, "select admin_ad_campaign($1::bigint, $2::text, $3::text)", [campaign, step, AskWords.CutText(Or(b, "why"), 300)], cancel);
        Cache(ctx).Forget("ads");
        return Done(new JsonObject { ["status"] = status });
    }
}
