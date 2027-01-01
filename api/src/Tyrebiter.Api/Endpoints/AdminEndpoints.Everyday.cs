using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The staff tools, part 2: the staff's everyday actions in the marketplace (src/app/api/admin/[action]): balances,
/// sales that fell through, stores, feedback, members, ads (with their images), creators, reports, contact messages,
/// questions and partner leads, and the data for their pages and the admin log. Each runs as the website runs it: as the
/// admin where the website used the admin's own session (so the database's is_admin() checks them too), otherwise as
/// the server; every word and rule is the website's (src/lib/adminActions.ts, ads.ts).
/// </summary>
public static partial class AdminEndpoints
{
    /// <summary>Where banner images are kept (the website's public ad-banners bucket).</summary>
    public const string AdImageFolder = "ad-banners";

    private const int YearSeconds = 31536000;
    private static readonly string[] LeadKinds = ["all", "finance", "insurance", "inspection"];
    private static readonly string[] OpenLeads = ["new", "sent", "contacted", "booked"];
    private static readonly string[] ConvertedLeads = ["converted", "completed"];
    private static readonly string[] LostLeads = ["lost", "withdrawn"];
    private static readonly string[] BalanceLists = ["withdrawals_open", "topups_waiting"];

    private static void MapEveryday(IEndpointRouteBuilder app)
    {
        app.MapPost("/api/admin/ad-image", AdImage).RequireRateLimiting("member");
        app.MapPost("/api/admin/ad-video", AdVideo).RequireRateLimiting("member");
        app.MapGet("/api/admin/balances", BalancesPage);
        app.MapGet("/api/admin/sales-problems", SalesProblemsPage);
        app.MapGet("/api/admin/stores", StoresPage);
        app.MapGet("/api/admin/feedback", FeedbackPage);
        app.MapGet("/api/admin/members", MembersPage);
        app.MapGet("/api/admin/ads", AdsPage);
        app.MapGet("/api/admin/creators", CreatorsPage);
        app.MapGet("/api/admin/creators/{id}", CreatorPage);
        app.MapGet("/api/admin/reports", ReportsPage);
        app.MapGet("/api/admin/messages", MessagesPage);
        app.MapGet("/api/admin/questions", QuestionsPage);
        app.MapGet("/api/admin/leads", LeadsPage);
        app.MapGet("/api/admin/security", SecurityPage);
        MapListings(app);
        MapMoney(app);
        MapMonthEnd(app);
        MapCustomers(app);
        MapPrices(app);
        MapCarRatings(app);
        MapArticles(app);
        MapVehicleChecks(app);
        MapCouriers(app);
        MapInvoicing(app);
        MapDisputes(app);
        MapQueue(app);
        MapChecks(app);
        MapPatterns(app);
        MapOnCall(app);
        MapUpdates(app);
        MapCities(app);
        MapEarly(app);
        MapAlarms(app);
        MapAds(app);
        MapStaff(app);
        MapChats(app);
        MapApiApps(app);
    }

    private static bool IsTrue(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.True;

    /// <summary>String(v || "").</summary>
    private static string Or(Body b, string key) => b.Truthy(key) ? Js.String(b[key]) : "";

    /// <summary>String(v): what the website sent the database for an id (undefined reads "undefined", which no uuid is).</summary>
    private static string IdText(Body b, string key) => b.Has(key) ? Js.String(b[key]) : "undefined";

    /// <summary>Number(v) as a JSON argument: a number that isn't finite goes as null, as JSON.stringify sends it.</summary>
    private static double? Num(double n) => double.IsFinite(n) ? n : null;

    /// <summary>A member's id by the email they use, matched exactly (their wildcards read as themselves).</summary>
    private static async Task<string?> MemberByEmailAsync(Db db, string email, CancellationToken cancel) =>
        await db.ScalarAsync(Caller.Service, "select id::text from profiles where email ilike $1 limit 1", [AdminActions.LikeExact(email)], cancel);

    private static PublicCache Cache(HttpContext ctx) => ctx.RequestServices.GetRequiredService<PublicCache>();

    /// <summary>revalidateTag("creators"): whether the creator's link counts is read fresh at once (GoEndpoints.Creator).</summary>
    private static async Task ForgetCreatorAsync(HttpContext ctx, Db db, string? creatorId)
    {
        if (creatorId is null || !Guid.TryParse(creatorId, out var id)) return;
        if (await db.ScalarAsync(Caller.Service, "select code from creators where id = $1", [id]) is { } code) Cache(ctx).Forget($"creator:{code}");
    }

    /// <summary>The everyday actions: (status, answer), or "Unknown action" (404) for one that hasn't moved.</summary>
    private static async Task<(int Status, JsonObject Answer)> EverydayAsync(HttpContext ctx, Db db, Caller who, string action, Body b, Notices notices, ILogger log)
    {
        var cancel = ctx.RequestAborted;
        string Friendly(PostgresException e) => Members.Friendly(e, log);
        try
        {
            switch (action)
            {
                // ---- A marketplace sale that fell through (migration 44): cancel it (a free relist, a ban) or reject the report ----
                case "failed-sale":
                    await db.ScalarAsync(who, "select admin_failed_sale($1::bigint, $2, $3, $4::text)::text",
                        [Js.Id(b.Number("id")), IsTrue(b["approve"]), IsTrue(b["ban"]), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    return Done();

                // ---- Balances (migration 50): a PayID or bank top-up matched, a withdrawal paid or cancelled, a correction ----
                case "topup-record":
                {
                    var received = AdminActions.TopupReceived(b["received"]);
                    if (!(received > 0)) return Refuse(AdminActions.Word("topupAmount"));
                    string? r;
                    try
                    {
                        r = await db.ScalarAsync(who, "select admin_record_topup($1::text, $2::numeric, $3::text)::text", [Or(b, "reference"), received, Or(b, "bankRef")], cancel);
                    }
                    catch (PostgresException e)
                    {
                        return Refuse(AdminActions.TopupProblem(e.MessageText) ?? Friendly(e));
                    }
                    return Done(new JsonObject { ["note"] = AdminActions.TopupNote(JsonNode.Parse(r ?? "null")) });
                }
                case "balance-withdrawal":
                    try
                    {
                        // paid, cancelled, or held while we look into it (migration 99): the member is told why
                        await db.ScalarAsync(who, "select admin_withdrawal($1::bigint, $2::text, $3::text)::text",
                            [Js.Id(b.Number("id")), b.Text("decision") is "cancel" or "hold" ? b.Text("decision") : "paid", Or(b, "note")], cancel);
                    }
                    catch (PostgresException e)
                    {
                        return Refuse(AdminActions.WithdrawalProblem(e.MessageText) ?? Friendly(e));
                    }
                    return Done();
                case "balance-adjust":
                {
                    var amount = AdminActions.AdjustAmount(b["amount"]);
                    if (amount == 0 || double.IsNaN(amount)) return Refuse(AdminActions.Word("adjustAmount"));
                    var member = AdminActions.MemberEmail(b["member"]) is { } email ? await MemberByEmailAsync(db, email, cancel) : null;
                    if (member is null) return Refuse(AdminActions.Word("noMember"));
                    try
                    {
                        await db.ScalarAsync(who, "select admin_balance_adjust($1::uuid, $2::numeric, $3::text)::text", [member, Num(amount), Or(b, "reason")], cancel);
                    }
                    catch (PostgresException e)
                    {
                        return Refuse(AdminActions.AdjustProblem(e.MessageText) ?? Friendly(e));
                    }
                    return Done();
                }

                // ---- Stores (migration 49) and feedback (migration 48) ----
                case "store":
                    await db.ScalarAsync(who, "select admin_store($1::bigint, $2::text, $3::text)::text",
                        [Js.Id(b.Number("id")), Or(b, "decision"), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    return Done();
                case "feedback":
                    await db.ScalarAsync(who, "select admin_feedback($1::bigint, $2::text, $3::text)::text",
                        [Js.Id(b.Number("id")), Or(b, "decision"), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    return Done();

                // ---- A business's dealer software: one connection switched off by our team, saying why (migration 106) ----
                case "software-off":
                    await db.ScalarAsync(who, "select admin_partner_client_off($1::bigint, $2::text)::text",
                        [Js.Id(b.Number("id")), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    return Done(new JsonObject { ["note"] = AdminActions.Word("softwareOff") });

                // ---- A store taken out of its group of locations by our team, saying why (migration 109) ----
                case "location-out":
                {
                    // the pages that change: the store's own and its group's, which this server's copy of each forgets
                    var slugs = await db.ScalarAsync(who, "select admin_store_location_out($1::bigint, $2::text)::text",
                        [Js.Id(b.Number("id")), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    if (JsonNode.Parse(slugs ?? "[]") is JsonArray pages)
                        foreach (var p in pages)
                            if (p is JsonValue v && v.GetValueKind() == JsonValueKind.String) Cache(ctx).Forget($"store:{v.GetValue<string>()}");
                    return Done(new JsonObject { ["note"] = AdminActions.Word("locationOut") });
                }

                // ---- A store's name changed by our team, as its owner asked: it was looked at as the store was approved (migration 185) ----
                case "store-name":
                {
                    var named = JsonNode.Parse(await db.ScalarAsync(who, "select admin_store_name($1::bigint, $2::text)::text",
                        [Js.Id(b.Number("id")), b.Truthy("name") ? Js.String(b["name"]) : null], cancel) ?? "{}");
                    foreach (var k in (string[])["stores", "store-names", "dealers-index", $"store:{(string?)named?["slug"]}"]) Cache(ctx).Forget(k);
                    return Done(new JsonObject { ["note"] = AdminActions.Word("storeNamed") });
                }

                // ---- A business's pin taken off the map by our team, saying why (migration 166) ----
                case "store-pin-off":
                {
                    var off = JsonNode.Parse(await db.ScalarAsync(who, "select admin_store_pin_off($1::bigint, $2::text)::text",
                        [Js.Id(b.Number("id")), b.Truthy("note") ? Js.String(b["note"]) : null], cancel) ?? "{}");
                    if (off?["slug"] is JsonValue pinSlug && pinSlug.GetValueKind() == JsonValueKind.String) Cache(ctx).Forget($"store:{pinSlug.GetValue<string>()}");
                    return Done(new JsonObject { ["note"] = AdminActions.Word("pinOff") });
                }

                // ---- A make a business asked us to show, checked on the maker's own dealer list (migration 111) ----
                case "store-make":
                {
                    var made = JsonNode.Parse(await db.ScalarAsync(who, "select admin_store_make($1::bigint, $2::text, $3::text)::text",
                        [Js.Id(b.Number("id")), Or(b, "do"), b.Truthy("note") ? Js.String(b["note"]) : null], cancel) ?? "{}");
                    // its store's page and the directory show it, or stop
                    if (made?["slug"] is JsonValue slug && slug.GetValueKind() == JsonValueKind.String) Cache(ctx).Forget($"store:{slug.GetValue<string>()}");
                    Cache(ctx).Forget("dealers-index");
                    var said = Or(b, "do") switch { "approve" => "makeApproved", "decline" => "makeDeclined", "confirm" => "makeConfirmed", _ => "makeRemoved" };
                    return Done(new JsonObject { ["note"] = AdminActions.Word(said) });
                }

                // ---- A business's lender, checked on ASIC's register before its finance offers show, and an offer of its own
                // taken off its listings, saying why (migration 163) ----
                case "store-lender":
                {
                    await db.ScalarAsync(who, "select admin_store_lender($1::bigint, $2::text, $3::text)::text",
                        [Js.Id(b.Number("id")), Or(b, "do"), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    var said = Or(b, "do") switch { "approve" => "lenderApproved", "decline" => "lenderDeclined", "confirm" => "lenderConfirmed", _ => "lenderRemoved" };
                    return Done(new JsonObject { ["note"] = AdminActions.Word(said) });
                }
                case "listing-offer-off":
                    await db.ScalarAsync(who, "select admin_listing_offer_off($1::bigint, $2::text)::text",
                        [Js.Id(b.Number("id")), b.Truthy("note") ? Js.String(b["note"]) : null], cancel);
                    return Done(new JsonObject { ["note"] = AdminActions.Word("listingOfferOff") });

                // ---- Boosts for dealers (migration 165): whether they're for sale, and for cars too ----
                case "boost-settings":
                {
                    static bool? Said(Body b, string key) => b[key] is JsonValue v && v.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? b.Truthy(key) : null;
                    var page = await db.ScalarAsync(who, "select admin_boosts_set($1::boolean, $2::boolean)::text", [Said(b, "on"), Said(b, "cars")], cancel);
                    return Done(new JsonObject { ["boosts"] = JsonNode.Parse(page ?? "null"), ["note"] = AdminActions.Word("boostSettings") });
                }

                // ---- Members ----
                case "ban":
                {
                    var reason = Js.Trim(Or(b, "reason"));
                    if (reason.Length < 3) return Refuse(AdminActions.Word("banWhy"));
                    if (await TeamOnlyOwnerAsync(db, who, IdText(b, "userId"), cancel) is { } ownerOnly) return ownerOnly;
                    var r = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('removed', ban_member($1::uuid, $2::text), 'user', $1::uuid)::text",
                        [IdText(b, "userId"), AskWords.CutText(reason, 300)], cancel) ?? "{}")!;
                    var (title, body) = AdminActions.BanNotice(reason);
                    await notices.QueueAsync(Guid.Parse(Js.String(r["user"])), "account", title, body, "/account");
                    return Done(new JsonObject { ["note"] = AdminActions.BanNote(r["removed"]?.DeepClone()) });
                }
                case "member":
                {
                    var (unban, suspend, role, idStatus) = AdminActions.MemberChange(b.Root);
                    var user = IdText(b, "userId");
                    // staff access is given and taken away with its roles, on the Staff page (migration 128)
                    if (role is not null) return Refuse(StaffRoles.Word("useStaffPage"));
                    if (await TeamOnlyOwnerAsync(db, who, user, cancel) is { } ownerOnly) return ownerOnly;
                    // lifting a suspension also lifts a ban (and forgets the identity codes kept for it)
                    if (unban) await db.ScalarAsync(Caller.Service, "select unban_member($1::uuid)::text", [user], cancel);
                    var suspending = suspend && !unban;
                    if (suspending || role is not null || idStatus is not null)
                        await db.ScalarAsync(Caller.Service, """
                            update profiles set
                              suspended = case when $2 then true else suspended end,
                              suspended_at = case when $2 then now() else suspended_at end,
                              suspended_reason = case when $2 then $3 else suspended_reason end,
                              role = coalesce($4, role), id_status = coalesce($5, id_status)
                             where id = $1::uuid
                            """, [user, suspending, AdminActions.Word("suspendedByUs"), role, idStatus], cancel);
                    return Done();
                }

                // ---- Personal and business memberships (migration 87): a business one where it's clear someone sells in trade
                // (the reference site's discretion), back to personal only when nothing was sold as a business; the member is told why ----
                case "membership":
                    await db.ScalarAsync(who, "select admin_membership($1::uuid, $2::text, $3::text)::text", [IdText(b, "userId"), Or(b, "to"), AskWords.CutText(Or(b, "why"), 300)], cancel);
                    return Done();

                // ---- Our ad spots (migration 43), and native ads among the listings (migration 120: their words go too) ----
                case "ad-save":
                {
                    var input = AdminActions.BannerInput(b.Root);
                    if (AdminActions.BannerProblem(input) is { } problem) return Refuse(problem);
                    var v = AdminActions.BannerSave(b.Root, input);
                    static string[] List(JsonNode? a) => [.. (a as JsonArray ?? []).Select((x) => (string)x!)];
                    var id = await db.ScalarAsync(who, """
                        select admin_ad_save($1::bigint, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text[], $8::jsonb, $9::timestamptz, $10::timestamptz, $11, $12::text[], $13::text, $14::text, $15::bigint, $16::jsonb, $17::text)::text
                        """, [v["id"] is null ? null : (long)v["id"]!, (string)v["kind"]!, (string)v["name"]!, (string?)v["advertiser"], (string)v["link"]!, (string)v["alt"]!, List(v["spots"]),
                        Db.Json(v["images"]!.ToJsonString()), (string?)v["starts"], (string?)v["ends"], (bool)v["active"]!, List(v["checks"]), (string?)v["deal"], (string?)v["note"],
                        v["campaign"] is null ? null : (long)v["campaign"]!, v["native"] is null ? null : Db.Json(v["native"]!.ToJsonString()), (string?)v["video"]], cancel);
                    Cache(ctx).Forget("ads");
                    return Done(new JsonObject { ["id"] = id is null ? null : long.Parse(id, CultureInfo.InvariantCulture) });
                }
                case "ad-stop":
                    await db.ScalarAsync(who, "select admin_ad_stop($1::bigint)::text", [Js.Id(b.Number("bannerId"))], cancel);
                    Cache(ctx).Forget("ads");
                    return Done();

                // ---- Ad campaigns: booked, changed, paused, going again or cancelled (migration 118; AdminEndpoints.Ads.cs) ----
                case "ad-campaign-save" or "ad-campaign":
                    return await CampaignActionAsync(ctx, db, who, action, b);
                // ---- The reports about an ad: it looks fine, or it comes down (migration 121; AdminEndpoints.Ads.cs) ----
                case "ad-complaint":
                    return await ComplaintActionAsync(ctx, db, who, b);

                // ---- Creators (migration 42): their details, the members counted for them, corrections and payments ----
                case "creator-save":
                {
                    var (v, error) = AdminActions.CreatorInput(b.Root);
                    if (error is not null) return Refuse(error);
                    var id = await db.ScalarAsync(who, """
                        select admin_creator_save($1::uuid, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8, $9, $10::numeric, $11::date, $12::text, $13::text)::text
                        """, [(string?)v!["id"], (string)v["code"]!, (string)v["name"]!, (string?)v["handle"], (string?)v["email"], (string?)v["abn"], (string?)v["business"], (bool)v["gst"]!,
                        (bool)v["noAbnStatement"]!, (double?)v["rate"], (string?)v["signedOn"], (string?)v["version"], (string?)v["note"]], cancel);
                    await ForgetCreatorAsync(ctx, db, id);
                    return Done(new JsonObject { ["id"] = id });
                }
                case "creator-end":
                    await db.ScalarAsync(who, "select admin_creator_end($1::uuid, $2::text)::text", [IdText(b, "creatorId"), AskWords.CutText(Or(b, "reason"), 500)], cancel);
                    await ForgetCreatorAsync(ctx, db, IdText(b, "creatorId"));
                    return Done();
                case "creator-reinstate":
                    await db.ScalarAsync(who, "select admin_creator_reinstate($1::uuid)::text", [IdText(b, "creatorId")], cancel);
                    await ForgetCreatorAsync(ctx, db, IdText(b, "creatorId"));
                    return Done();
                case "creator-attach":
                case "creator-detach":
                {
                    // the member by their account email, as they or the creator told us (or by id, from a list)
                    var (member, email, error) = AdminActions.CreatorMember(b.Root);
                    if (error is not null) return Refuse(error);
                    member ??= await MemberByEmailAsync(db, email!, cancel);
                    if (member is null) return Refuse(AdminActions.Word("memberNotFound"));
                    var reason = AskWords.CutText(Or(b, "reason"), 500);
                    if (action == "creator-attach") await db.ScalarAsync(who, "select admin_creator_attach($1::uuid, $2::uuid, $3::text)::text", [member, IdText(b, "creatorId"), reason], cancel);
                    else await db.ScalarAsync(who, "select admin_creator_detach($1::uuid, $2::text)::text", [member, reason], cancel);
                    return Done();
                }
                case "creator-adjust":
                    await db.ScalarAsync(who, "select admin_creator_adjust($1::uuid, $2::numeric, $3::text)::text",
                        [IdText(b, "creatorId"), Num(b.Number("amount")), AskWords.CutText(Or(b, "reason"), 300)], cancel);
                    return Done();
                case "creator-pay":
                {
                    var creator = IdText(b, "creatorId");
                    var paid = JsonNode.Parse(await db.ScalarAsync(who, "select admin_creator_pay($1::uuid, $2::text)::text", [creator, AskWords.CutText(Or(b, "ref"), 80)], cancel) ?? "null");
                    var user = await db.ScalarAsync(Caller.Service, "select user_id::text from creators where id = $1::uuid", [creator], cancel);
                    if (user is not null)
                    {
                        var (title, body, dedupe) = AdminActions.CreatorPaidNotice(paid);
                        await notices.QueueAsync(Guid.Parse(user), "creator", title, body, "/account/creator", dedupe);
                    }
                    return Done(new JsonObject { ["payment"] = paid });
                }

                // ---- Reports, contact messages, questions (nothing happens for an id that isn't one, as on the website) ----
                case "report":
                    if (Guid.TryParse(Js.String(b["reportId"]), out var report))
                        await db.ScalarAsync(Caller.Service, "update reports set status = 'reviewed' where id = $1", [report], cancel);
                    return Done();
                case "contact-done":
                    if (Guid.TryParse(Js.String(b["id"]), out var message))
                        await db.ScalarAsync(Caller.Service, "update contact_messages set status = 'done' where id = $1", [message], cancel);
                    return Done();
                case "hide-question":
                    if (Guid.TryParse(Js.String(b["questionId"]), out var question))
                        await db.ScalarAsync(Caller.Service, "update lot_questions set status = 'hidden', public = false where id = $1", [question], cancel);
                    return Done();

                // ---- The partners editor and the staff's tools for listings (migration 58; AdminEndpoints.Listings.cs) ----
                case "partner-save" or "listing-withdraw" or "listing-correct" or "listing-fee-refund" or "listing-give" or "listing-video-off" or "spin-spot-off" or "background" or "remove-bidder":
                    return await ListingToolsAsync(ctx, db, who, action, b, Friendly);

                // ---- A car's safety and fuel ratings: one listing's taken off or put back, and what they're worked out on (migration 158; AdminEndpoints.CarRatings.cs) ----
                case "listing-ratings" or "car-ratings":
                    return await CarRatingsActionAsync(ctx, db, who, action, b);

                // ---- Reviews & advice, publishers' feeds and the New Car Showroom (migration 168; AdminEndpoints.Articles.cs) ----
                case "article-preview" or "article-save" or "article-do" or "article-starters" or "article-feed-save" or "article-feed-end" or "article-feed-read" or "new-cars-set":
                    return await ArticleActionAsync(ctx, db, who, action, b);

                // ---- Vehicle checks: what they cost us, and turning them on and off (migrations 159 and 160; AdminEndpoints.VehicleChecks.cs) ----
                case "vehicle-costs" or "vehicle-switch":
                    return await VehicleActionAsync(ctx, db, who, action, b);

                // ---- Couriers: one that needs a hand, and what goes on top of the courier's price (migration 162; AdminEndpoints.Couriers.cs) ----
                case "courier" or "courier-settings":
                    return await CourierActionAsync(ctx, db, who, action, b);

                // ---- Money: an account's Xero code, the ledger's check, matching with Stripe (migrations 71 and 72; AdminEndpoints.Money.cs) ----
                case "ledger-account" or "ledger-check" or "stripe-match" or "stripe-resolve" or "bank-statement" or "bank-resolve":
                    return await MoneyActionAsync(ctx, db, who, action, b);

                // ---- Prices: the catalogue, a change planned or cancelled, the settings held to it (migration 74; AdminEndpoints.Prices.cs) ----
                case "price-plan" or "price-cancel" or "prices-restore" or "prices-check" or "price-test-plan" or "price-test-stop":
                    return await PricesActionAsync(ctx, db, who, action, b);

                // ---- Invoicing: businesses' monthly invoicing decided, held, paid, debited again, a store moved (migration 82; AdminEndpoints.Invoicing.cs) ----
                case "billing" or "billing-payment" or "billing-retry" or "billing-store":
                    return await InvoicingActionAsync(ctx, db, who, action, b);

                // ---- Dispute reports: a message to either side, or closing one with how it ended (migration 96; AdminEndpoints.Disputes.cs) ----
                case "dispute":
                    return await DisputeActionAsync(ctx, db, who, b);

                // ---- The queue: "I'm on it", taking one over, letting it go (migration 97; AdminEndpoints.Queue.cs) ----
                case "queue":
                    return await QueueActionAsync(ctx, db, who, b);

                // ---- The automatic checks: "Looks fine", "It was right" and "Check again" (migration 98), and what a person found in some of
                // what they passed (migration 170; AdminEndpoints.Checks.cs) ----
                case "screen":
                    return await ScreenActionAsync(ctx, db, who, b);
                // ---- Month-end: closing a month, opening one again, how GST is reported (migration 172; AdminEndpoints.MonthEnd.cs) ----
                case "month-close" or "month-reopen" or "month-settings":
                    return await MonthEndActionAsync(ctx, db, who, action, b);
                case "screen-sample" or "screen-settings":
                    return await CheckingActionAsync(ctx, db, who, action, b);

                // ---- Patterns: "Looks fine", and a bidder's bids taken off the seller's live auctions (migration 99; AdminEndpoints.Patterns.cs) ----
                case "pattern":
                    return await PatternActionAsync(ctx, db, who, b);

                // ---- Risk scores: "Looks fine" on a member at elevated or high risk (migration 100; AdminEndpoints.Patterns.cs) ----
                case "risk":
                    return await RiskActionAsync(ctx, db, who, b);

                // ---- Refunds of our fees: any fee, in part or in full, back the way it was paid (migration 142; AdminEndpoints.Refunds.cs) ----
                case "fee-refund":
                    return await FeeRefundActionAsync(ctx, db, who, b);

                // ---- AutoPay: turned off on a member's account, saying why (migration 133; AdminEndpoints.Patterns.cs) ----
                case "autopay-off":
                    return await AutoPayOffAsync(ctx, db, who, b);

                // ---- Live chat: a chat someone reported, dealt with (migration 137; AdminEndpoints.Chats.cs) ----
                case "chat":
                    return await ChatActionAsync(ctx, db, who, b);

                // ---- API applications: approved, declined, suspended or set going again (migration 140; AdminEndpoints.ApiApps.cs) ----
                case "api-app":
                    return await ApiAppActionAsync(ctx, db, who, b);

                // ---- Staff notes on a member: written, pinned, unpinned or removed (migration 129; AdminEndpoints.Patterns.cs) ----
                case "member-note":
                    return await NoteActionAsync(ctx, db, who, b);

                // ---- On call and the status page: the rota, "I'm on it", posts, and moving closes later (migration 101; AdminEndpoints.OnCall.cs) ----
                case "oncall-shift":
                    return await ShiftActionAsync(ctx, db, who, b);
                case "incident-ack":
                    return await IncidentAckAsync(ctx, db, who, b);
                case "status-post":
                    return await StatusPostAsync(ctx, db, who, b);
                case "extend-closing":
                    return await ExtendClosingAsync(ctx, db, who, b);
                case "status-notice":
                    return await StatusNoticeAsync(ctx, b);
                case "outages":
                    return await OutagesAsync(ctx, db, who, b);

                // ---- Updates: held, sent now or put back (migration 178; AdminEndpoints.Updates.cs) ----
                case "update-hold" or "update-now" or "update-undo":
                    return await UpdateActionAsync(ctx, db, who, action, b);

                // ---- The backup city: everyone moved to it, or not after all (migration 179; AdminEndpoints.Cities.cs) ----
                case "city-move" or "city-cancel":
                    return await CityActionAsync(ctx, db, who, action, b);

                // ---- Early warning: the dates we keep, a part turned off in a hurry, and why something went wrong (migration 180; AdminEndpoints.Early.cs) ----
                case "kept-date" or "switch" or "cause-again" or "cause-verdict":
                    return await EarlyActionAsync(ctx, db, who, action, b);

                // ---- Alarms, the doors that can be shut in a hurry, and one member's account locked (migration 184; AdminEndpoints.Alarms.cs) ----
                case "alarm-close" or "door" or "account-lock" or "account-lock-seen":
                    return await AlarmActionAsync(ctx, db, who, action, b);

                // ---- The Staff page: adding someone, their roles, taking access away, confirming it (migration 128; AdminEndpoints.Staff.cs) ----
                // ---- our own team (migration 182; Security/OurTeam.cs) ----
                case "show" or "staff-key" or "staff-ask" or "staff-out" or "account-email" or "account-email-stop":
                    return await OurTeamActionAsync(ctx, db, who, action, b);
                case "leads-file":
                    return Done(); // (only its passkey: the file itself is /api/admin-export/leads)
                case "staff-add" or "staff-roles" or "staff-remove" or "staff-confirm":
                    return await StaffActionAsync(ctx, db, who, action, b);

                // ---- Partner leads (finance, insurance, mobile inspections) ----
                case "lead-update":
                {
                    var (patch, error) = AdminActions.LeadPatch(b.Root);
                    if (error is not null) return Refuse(error);
                    if (!Guid.TryParse(Js.String(b["leadId"]), out var leadId)) return Refuse(AdminActions.Word("notFound"), 404);
                    bool Has(string k) => patch!.ContainsKey(k);
                    var lead = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                        update partner_leads set updated_at = now(),
                          status = case when $2 then $3 else status end,
                          revenue = case when $4 then $5::numeric else revenue end,
                          admin_note = case when $6 then $7 else admin_note end,
                          report_url = case when $8 then $9 else report_url end
                         where id = $1
                        returning jsonb_build_object('kind', kind, 'user_id', user_id, 'lot_id', lot_id, 'report_url', report_url)::text
                        """, [leadId, Has("status"), (string?)patch!["status"], Has("revenue"), (double?)patch["revenue"], Has("admin_note"), (string?)patch["admin_note"],
                        Has("report_url"), (string?)patch["report_url"]], cancel) ?? "null") as JsonObject;
                    if (lead is null) return Refuse(AdminActions.Word("notFound"), 404);
                    if (Js.String(lead["kind"]) == "inspection" && Has("report_url") && lead["user_id"] is { } u && Js.Truthy(u))
                    {
                        var (title, body) = AdminActions.ReportNotice(lead["lot_id"], Js.String(lead["report_url"]));
                        await notices.QueueAsync(Guid.Parse(Js.String(u)), "account", title, body, $"/lot/{OrEmpty(lead["lot_id"])}", $"insp-report:{leadId}");
                    }
                    return Done();
                }
            }
        }
        catch (PostgresException e)
        {
            return Refuse(Friendly(e));
        }
        return Refuse(AdminWords.Word("unknownAction"), 404);
    }

    private static string OrEmpty(JsonNode? n) => n is null ? "" : Js.String(n);

    /// <summary>
    /// Banning, suspending or changing someone on the team is an owner's to do (migration 128): anyone else's role would
    /// otherwise reach past its own, as far as locking an owner out. Null when it can go ahead.
    /// </summary>
    private static async Task<(int, JsonObject)?> TeamOnlyOwnerAsync(Db db, Caller who, string? user, CancellationToken cancel)
    {
        if (who.Roles.Contains("owner") || !Guid.TryParse(user, out var id)) return null;
        var staff = await db.ScalarAsync(Caller.Service, "select (role = 'admin')::text from profiles where id = $1", [id], cancel);
        return staff == "true" ? Refuse(StaffRoles.Word("ownerOnly"), 403) : null;
    }

    /// <summary>
    /// POST /api/admin/ad-image (form data: size, file): a banner image for one size: exactly that size (or twice it), a
    /// JPEG, PNG, WebP or GIF of 300 KB or less, everything but the picture removed, kept under a new name. The banner is
    /// saved separately ('ad-save') with the path this returns.
    /// </summary>
    internal static async Task<IResult> AdImage(HttpContext ctx, Db db, IMediaStore media)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        if (await RefusedActionAsync(ctx, db, who!.Value, "ad-image", null) is { } notYours) return notYours;
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        var size = form is not null && form.TryGetValue("size", out var s) ? s.FirstOrDefault() ?? "" : "";
        var file = form?.Files.GetFile("file");
        // the size it's for and how heavy it is first (before it's read), then its shape, from its bytes (never its name)
        if (AdminActions.AdImageProblem(size, file?.Length, null, read: false) is { } before) return Members.Fail(before);
        if (file is null) return Members.Fail(AdminActions.Word("imageChoose"));
        byte[] bytes;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            bytes = ms.ToArray();
        }
        var info = Stores.ImageInfo(bytes);
        if (AdminActions.AdImageProblem(size, bytes.LongLength, info) is { } problem) return Members.Fail(problem);
        var clean = info!.Kind == "gif" ? AdminActions.StripGif(bytes) : ImageMetadata.Strip(bytes)?.Bytes;
        if (clean is null) return Members.Fail(AdminActions.Word("imageUnreadable"));
        var path = $"banners/{Guid.NewGuid()}.{Stores.ImageExt(info.Kind)}";
        if (!await media.PutAsync(AdImageFolder, path, clean, Stores.ImageMime(info.Kind), YearSeconds)) return Members.Fail(AdminActions.Word("imageNotStored"));
        await AuditAsync(ctx, db, who!.Value.UserId, "ad image", $"ad-image:{path}",
            new JsonObject { ["size"] = size, ["width"] = info.Width, ["height"] = info.Height, ["bytes"] = clean.Length }, "ok");
        return Answer(new JsonObject { ["ok"] = true, ["path"] = path, ["width"] = info.Width, ["height"] = info.Height });
    }

    /// <summary>
    /// POST /api/admin/ad-video (form data: file): a large banner's video (migration 146; register section 95), the way
    /// the reference site asks for its own: an MP4 of one H.264 picture with AAC sound or none, 16:9 from 640 x 360 to 1920 x 1080,
    /// 1 to 30 seconds and 4,000 kbps at most, 16 MB at most, read from its bytes (Mp4.Check), never its name. It's kept
    /// made to start playing at once, with everything but its picture and sound taken out (where a phone recorded it, the
    /// camera, the software), under a new name beside the banners' images, and what was read is recorded (ad_video_record)
    /// so a banner can use it ('ad-save' with its path) and its reports can say how much of it was watched.
    /// </summary>
    internal static async Task<IResult> AdVideo(HttpContext ctx, Db db, IMediaStore media)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        if (await RefusedActionAsync(ctx, db, who!.Value, "ad-video", null) is { } notYours) return notYours;
        var max = AdminActions.VideoLimits;
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = max.Bytes + (1 << 20);
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                // too big for the request; else a form with nothing in it to read
                if (ctx.Request.ContentLength > max.Bytes) return Members.Fail(AdminActions.VideoWord("tooBig"));
                form = null;
            }
        }
        var file = form?.Files.GetFile("file");
        if (file is null || file.Length == 0) return Members.Fail(AdminActions.VideoWord("choose"));
        if (file.Length > max.Bytes) return Members.Fail(AdminActions.VideoWord("tooBig"));
        byte[] bytes;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            bytes = ms.ToArray();
        }
        var (video, problem) = Mp4.Check(bytes, max);
        if (video is null) return Members.Fail(AdminActions.VideoWord(problem ?? "unreadable"));
        var path = $"videos/{Guid.NewGuid()}.mp4";
        if (!await media.PutAsync(AdImageFolder, path, video.Bytes, "video/mp4", YearSeconds)) return Members.Fail(AdminActions.VideoWord("notStored"));
        var kept = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select ad_video_record($1, $2, $3, $4, $5, $6, $7, $8)::text",
            [path, (decimal)Math.Round(video.Seconds, 3), video.Width, video.Height, (long)video.Bytes.Length, video.Kbps, video.Audio, who.Value.UserId], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        await AuditAsync(ctx, db, who.Value.UserId, "ad video", $"ad-video:{path}",
            new JsonObject { ["seconds"] = kept["seconds"]?.DeepClone(), ["width"] = video.Width, ["height"] = video.Height, ["kbps"] = video.Kbps, ["audio"] = video.Audio, ["bytes"] = video.Bytes.Length }, "ok");
        return Answer(new JsonObject
        {
            ["ok"] = true, ["path"] = path, ["seconds"] = kept["seconds"]?.DeepClone(), ["width"] = video.Width, ["height"] = video.Height, ["kbps"] = video.Kbps,
            ["audio"] = video.Audio, ["bytes"] = video.Bytes.Length,
        });
    }

    private static async Task<IResult> PageAsync(HttpContext ctx, Db db, string page, string sql, object?[] args, Caller? caller = null)
    {
        var (who, refused) = await GateAsync(ctx, db, page);
        if (refused is not null) return refused;
        return Edge.Json(await db.ScalarAsync(caller ?? Caller.Service, sql, args, ctx.RequestAborted) ?? "{}");
    }

    /// <summary>GET /api/admin/balances: what's held, top-ups to match and withdrawals to pay (balance_totals()), the latest 60 entries, and who each is.</summary>
    internal static async Task<IResult> BalancesPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "balances");
        if (refused is not null) return refused;
        var cancel = ctx.RequestAborted;
        var totals = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select balance_totals()::text", ct: cancel) ?? "null") as JsonObject
            ?? new JsonObject { ["held"] = 0, ["members"] = 0, ["in_debt"] = 0, ["topup_fees_30d"] = 0, ["withdrawal_fees_30d"] = 0, ["withdrawals_open"] = new JsonArray(), ["topups_waiting"] = new JsonArray() };
        var ids = BalanceLists.SelectMany((k) => (totals[k] as JsonArray ?? []).OfType<JsonObject>().Select((x) => Js.String(x["user_id"])))
            .Where((x) => Guid.TryParse(x, out _)).Distinct().Select(Guid.Parse).ToArray();
        var rest = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'recent', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email) order by e.created_at desc, e.id desc)
                from (select * from balance_entries order by created_at desc, id desc limit 60) e left join profiles p on p.id = e.user_id), '[]'),
              'people', coalesce((select jsonb_object_agg(p.id, jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email)) from profiles p where p.id = any($1)), '{}'))::text
            """, [ids], cancel) ?? "{}") as JsonObject ?? [];
        rest["totals"] = totals;
        // (every cash-out's stopped for now, or not: Admin, Alarms, migration 184)
        rest["cashouts_shut"] = ctx.RequestServices.GetRequiredService<Security.EndedSessions>().Shut("cashouts");
        return Answer(rest);
    }

    /// <summary>
    /// GET /api/admin/sales-problems: the latest 200 sales the seller told us fell through (migration 142: with whether it was
    /// paid, when it's cancelled if the buyer doesn't answer, the buyer's answer and how it ended), their invoice and listing,
    /// and the seller and buyer (name and mobile).
    /// </summary>
    internal static Task<IResult> SalesProblemsPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "sales-problems", """
        with sp as (select * from sale_problems order by created_at desc, id desc limit 200)
        select jsonb_build_object(
          'rows', coalesce((select jsonb_agg(to_jsonb(sp) || jsonb_build_object(
              'invoices', (select to_jsonb(i) from (select ref, price, due_at, buyer_id, buyer_says_paid_at, balance_paid_at, status from invoices where id = sp.invoice_id) i),
              'lots', (select jsonb_build_object('title', title) from lots where id = sp.lot_id)) order by sp.created_at desc, sp.id desc) from sp), '[]'),
          'people', coalesce((select jsonb_object_agg(p.id, jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'mobile', p.mobile)) from profiles p
            where p.id in (select reported_by from sp union select i.buyer_id from sp join invoices i on i.id = sp.invoice_id)), '{}'))::text
        """, []);

    /// <summary>
    /// GET /api/admin/stores: every store (latest 500) with how our decision on it went (migration 66), its private details
    /// (the licence to check, a cancellation, staff notes, why we declined it), and its dealer package (migration 75): the
    /// plan, how many listings it covers and how many it covers now, a change waiting, and whether staff cleared it;
    /// whether our team has stopped its watchlist offers, when and why (migration 105); its dealer software's
    /// connections (never a secret), with those our team switched off in the last 90 days and why (migration 106); the
    /// other locations it's linked with (migration 109), by name; and the makes it asked us to show (migration 111): each
    /// waiting or shown, with when it was last checked and how, and those that ended in the last 90 days, with why; and its
    /// lenders and its special and finance offers (migration 163), the same way. And dealers' boosts (migration 165): whether
    /// they're for sale, for cars too or not, and who's boosted; and its pin on the map with the address it's for (migration 166).
    /// </summary>
    internal static Task<IResult> StoresPage(HttpContext ctx, Db db, IOptions<SiteOptions> site) => PageAsync(ctx, db, "stores", $"""
        select jsonb_build_object('boosts', boosts_staff(), 'rows', coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc), '[]'))::text from (
          select s.id, s.slug, s.name, s.status, s.approval, s.asked_at, s.decided_at, s.paid_until, s.abn, s.licence, s.owner_id, s.created_at,
                 s.street, s.suburb, s.state, s.postcode, s.lat, s.lng,
                 (select to_jsonb(v) from (select dealer_licence, dealer_licence_state, licence_checked_at, cancel_at, note, declined_why, plan, listing_limit,
                    next_plan, next_limit, next_from, dealer_ok_at, dealer_ok_why, offers_stopped_at, offers_stopped_why from store_private where store_id = s.id) v) store_private,
                 (select count(*) from lots l where l.seller_id = s.owner_id and l.dealer_tier is not null and l.status in ('draft', 'scheduled', 'live'))::int dealer_used,
                 (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'client_id', c.client_id, 'scopes', to_jsonb(c.scopes), 'made_at', c.made_at,
                    'used_at', c.used_at, 'revoked_at', c.revoked_at, 'revoked_why', c.revoked_why) order by c.revoked_at nulls first, c.id), '[]'::jsonb)
                    from partner_clients c where c.store_id = s.id and (c.revoked_at is null or (c.revoked_why is not null and c.revoked_at > now() - interval '90 days'))) software,
                 (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug) order by lower(o.name), o.id), '[]'::jsonb)
                    from store_group_members m join store_group_members g on g.group_id = m.group_id and g.store_id <> m.store_id
                    join stores o on o.id = g.store_id where m.store_id = s.id) locations,
                 (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'category', k.category, 'make', k.make, 'slug', k.make_slug, 'status', k.status,
                    'link', k.link, 'asked_at', k.asked_at, 'checked_at', k.checked_at, 'note', k.note, 'ended_at', k.ended_at, 'ours', k.ended_by_us, 'why', k.why,
                    'due', case when k.status = 'approved' then k.checked_at + interval '1 year' end)
                    order by case k.status when 'asked' then 0 when 'approved' then 1 else 2 end, lower(k.make), k.category, k.id), '[]'::jsonb)
                    from store_makes k where k.store_id = s.id
                     and (k.status in ('asked', 'approved') or (k.status in ('declined', 'removed') and k.ended_at > now() - interval '90 days'))) makes,
                 (select v || jsonb_build_object('offers', (select coalesce(jsonb_agg(o || jsonb_build_object('picture_url', {StoreEndpoints.Picture("o->>'picture'")}) order by n), '[]'::jsonb)
                    from jsonb_array_elements(v->'offers') with ordinality w(o, n))) from (select store_offers_staff(s.id) v) y where v is not null) offers
            from stores s order by s.created_at desc, s.id desc limit 500) x
        """, [site.Value.PhotoBase]);

    /// <summary>GET /api/admin/feedback: reports waiting to be decided (oldest first), the latest 50, and each member's name.</summary>
    internal static Task<IResult> FeedbackPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "feedback", """
        with reported as (select id, rating, comment, reply, created_at, reported_at, report_note, report_done_at, removed_at, removed_reason, from_role, lot_id, from_id, to_id
                            from member_feedback where reported_at is not null and report_done_at is null order by reported_at, id limit 200),
             recent as (select id, rating, comment, reply, created_at, reported_at, report_note, report_done_at, removed_at, removed_reason, from_role, lot_id, from_id, to_id
                          from member_feedback order by created_at desc, id desc limit 50)
        select jsonb_build_object(
          'reported', coalesce((select jsonb_agg(to_jsonb(r) order by r.reported_at, r.id) from reported r), '[]'),
          'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id desc) from recent r), '[]'),
          'names', coalesce((select jsonb_object_agg(n.user_id, n.name) from member_names n
            where n.user_id in (select from_id from reported union select to_id from reported union select from_id from recent union select to_id from recent)), '{}'))::text
        """, []);

    /// <summary>
    /// GET /api/admin/members?q=: the latest 200 members, or those whose email, surname or mobile has the search in it (or
    /// whose payment reference is it), each with their member name, membership (and its business's name), balance, bidding
    /// deposit, whether they're banned, their risk while it's elevated or high (migration 100), and how many notes our team
    /// has on them and how many are pinned (migration 129). ?risk=1: the riskiest 200 now, the highest first (not those
    /// we've closed or that are deleted).
    /// </summary>
    internal static Task<IResult> MembersPage(HttpContext ctx, Db db)
    {
        var safe = Js.Trim(Unsafe().Replace(ctx.Request.Query["q"].ToString(), ""));
        if (ctx.Request.Query["risk"].ToString() == "1")
            return PeopleAsync(ctx, db, "users", $$"""
                with m as (select p.*, r.score as risk_score from member_risks r join profiles p on p.id = r.user_id
                            where p.deleted_at is null and not coalesce(p.suspended, false)
                            order by r.score desc, r.worked_at desc, p.id limit 200)
                select jsonb_build_object('q', '', 'risky', true, 'rows', coalesce((select jsonb_agg(jsonb_build_object({{MemberRow}}) order by m.risk_score desc, m.id) from m), '[]'))::text
                """, []);
        return PeopleAsync(ctx, db, "users", $$"""
            with m as (select * from profiles p
                        where $1 = '' or p.email ilike '%' || $1 || '%' or p.last_name ilike '%' || $1 || '%' or p.mobile ilike '%' || $1 || '%' or p.deposit_ref = $2
                        order by p.created_at desc, p.id limit 200)
            select jsonb_build_object('q', $1, 'risky', false, 'rows', coalesce((select jsonb_agg(jsonb_build_object({{MemberRow}}) order by m.created_at desc, m.id) from m), '[]'))::text
            """, [safe, NotRef().Replace(safe.ToUpperInvariant(), "")]);
    }

    /// <summary>A member as the members list shows them.</summary>
    private const string MemberRow = """
        'id', m.id, 'first_name', m.first_name, 'last_name', m.last_name, 'email', m.email, 'mobile', m.mobile, 'mobile_verified', m.mobile_verified,
        'details_done', m.details_done, 'role', m.role, 'suspended', m.suspended, 'suspended_reason', m.suspended_reason, 'id_status', m.id_status,
        'authenticated_at', m.authenticated_at, 'card_brand', m.card_brand, 'card_last4', m.card_last4, 'deposit_ref', m.deposit_ref, 'created_at', m.created_at,
        'membership', m.membership, 'company_name', m.company_name, 'abn', m.abn, 'business_since', m.business_since,
        'member_name', (select name from member_names where user_id = m.id),
        'balance', (select coalesce(sum(amount), 0) from balance_entries where user_id = m.id),
        'deposit', (select coalesce(sum(amount), 0) from bidder_deposits where user_id = m.id and status <> 'cancelled'),
        'banned', exists (select 1 from banned_identities where user_id = m.id),
        'risk', (select jsonb_build_object('score', r.score, 'level', r.level, 'top', r.reasons->0->>'key') from member_risks r where r.user_id = m.id),
        'notes', (select count(*) from member_notes n where n.user_id = m.id and n.removed_at is null),
        'pinned', (select count(*) from member_notes n where n.user_id = m.id and n.pinned)
        """;

    /// <summary>
    /// GET /api/admin/ads: the spots' settings, every banner (latest 500) with its private details and, for a large
    /// banner's video, what was read from it (`video_facts`: migration 146), each one's views and clicks over 30 days
    /// (Brisbane), every campaign (admin_ad_campaigns(), as the admin: migration 118), and the stores on show (migration
    /// 149: the businesses Dealer Ads can be booked for, A to Z).
    /// </summary>
    internal static async Task<IResult> AdsPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "ads");
        if (refused is not null) return refused;
        var page = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'settings', (select value from settings where key = 'ads'),
              'banners', coalesce((select jsonb_agg(to_jsonb(b) || jsonb_build_object('ad_banner_private', (select to_jsonb(p) from ad_banner_private p where p.banner_id = b.id),
                    'video_facts', (select jsonb_build_object('seconds', v.seconds, 'width', v.width, 'height', v.height, 'kbps', v.kbps, 'audio', v.audio) from ad_videos v where v.path = b.video))
                  order by b.created_at desc, b.id desc) from (select * from ad_banners order by created_at desc, id desc limit 500) b), '[]'),
              'totals', coalesce((select jsonb_object_agg(t.banner_id, jsonb_build_object('views', t.views, 'clicks', t.clicks)) from (
                  select banner_id, sum(views) views, sum(clicks) clicks from ad_stats where day >= (now() at time zone 'Australia/Brisbane')::date - 30 group by banner_id) t), '{}'),
              'stores', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug) order by lower(s.name), s.id)
                  from (select * from stores x where store_live(x) order by lower(x.name), x.id limit 2000) s), '[]'))::text
            """, [], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        page["campaigns"] = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_ad_campaigns()::text", [], ctx.RequestAborted) ?? "[]");
        return Edge.Json(page.ToJsonString());
    }

    /// <summary>GET /api/admin/creators: every creator (latest 2,000), what's owed for the months that have ended, each one's numbers, and the creator settings.</summary>
    internal static Task<IResult> CreatorsPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "creators", """
        select jsonb_build_object(
          'creators', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc, c.id) from (select * from creators order by created_at desc, id limit 2000) c), '[]'),
          'due', coalesce((select jsonb_agg(to_jsonb(d)) from creator_payments_due() d), '[]'),
          'overview', coalesce((select jsonb_agg(to_jsonb(o)) from creator_overview() o), '[]'),
          'settings', coalesce((select value from settings where key = 'creators'), '{}'))::text
        """, []);

    /// <summary>
    /// GET /api/admin/creators/{id}: one creator's staff panel: them, their numbers (creator_overview()), the members
    /// counted for them now (the latest 50, with who each is: staff only, creators never see it), their latest 30 lines,
    /// 24 payments, and the months they have a statement for.
    /// </summary>
    internal static async Task<IResult> CreatorPage(string id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "creators");
        if (refused is not null) return refused;
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", null, $"creators/{(Guid.TryParse(id, out var one) ? one.ToString() : "?")}") is { } enough) return enough;
        var json = Guid.TryParse(id, out var creator) ? await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'creator', to_jsonb(c),
              'stats', (select to_jsonb(o) from creator_overview() o where o.creator_id = c.id),
              'members', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'member_id', r.member_id, 'via', r.via, 'reason', r.reason,
                  'created_at', r.created_at, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email) order by r.created_at desc, r.id desc)
                from (select * from creator_referrals where creator_id = c.id and ended_at is null order by created_at desc, id desc limit 50) r
                left join profiles p on p.id = r.member_id), '[]'),
              'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at desc, l.id desc) from (
                select m.id, m.kind, m.sale_at, m.earned_at, m.base, m.rate, m.amount, m.gst, m.status, m.month, m.note, m.created_at,
                       (select title from lots where id = m.lot_id) title
                  from creator_commissions m where m.creator_id = c.id order by m.created_at desc, m.id desc limit 30) l), '[]'),
              'payments', coalesce((select jsonb_agg(to_jsonb(x) order by x.paid_at desc) from (
                select number, paid_at, amount, withheld, paid, ref from creator_payments where creator_id = c.id order by paid_at desc limit 24) x), '[]'),
              'months', coalesce((select jsonb_agg(m order by m desc) from (select distinct to_char(month, 'YYYY-MM') m from creator_commissions
                where creator_id = c.id and status in ('earned', 'paid') and month is not null) ms), '[]'))::text
              from creators c where c.id = $1
            """, [creator], ctx.RequestAborted) : null;
        if (json is null or "null") return Results.Json(new JsonObject { ["error"] = AdminActions.Word("notFound") }, statusCode: 404);
        // (their own contact details are what the page is for; the members counted for them are members like any other)
        var page = (JsonObject)JsonNode.Parse(json)!;
        Security.OurTeam.Hide(page["members"]);
        return Answer(page);
    }

    /// <summary>GET /api/admin/reports: the latest 200 reports about listings, with who sent each.</summary>
    internal static Task<IResult> ReportsPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "reports", """
        select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('profiles',
            (select to_jsonb(p) from (select id, first_name, last_name, email from profiles where id = r.user_id) p)) order by r.created_at desc, r.id), '[]'))::text
          from (select * from reports order by created_at desc, id limit 200) r
        """, []);

    /// <summary>GET /api/admin/messages: the latest 200 contact messages.</summary>
    internal static Task<IResult> MessagesPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "messages", """
        select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc, m.id), '[]'))::text
          from (select * from contact_messages order by created_at desc, id limit 200) m
        """, []);

    /// <summary>GET /api/admin/questions?status=open|answered|hidden|all&amp;id=: questions on listings (open ones oldest first), with the listing,
    /// who asked and what the automatic checks found; or the one from the queue.</summary>
    internal static Task<IResult> QuestionsPage(HttpContext ctx, Db db)
    {
        var status = ctx.Request.Query["status"].ToString() is { Length: > 0 } s ? s : "open";
        // opened from the queue (?id=): just that one, whatever it's at
        Guid? one = Guid.TryParse(ctx.Request.Query["id"].ToString(), out var id) ? id : null;
        // each with what the automatic checks found, while it's waiting on a person (migration 98)
        return PageAsync(ctx, db, "questions", """
            select jsonb_build_object('status', $1::text, 'rows', coalesce(jsonb_agg(to_jsonb(q) || jsonb_build_object(
                'lots', (select to_jsonb(l) from (select id, title, status from lots where id = q.lot_id) l),
                'profiles', (select to_jsonb(p) from (select first_name, last_name from profiles where id = q.user_id) p),
                'check', (select jsonb_build_object('id', c.id, 'status', c.status, 'verdict', c.verdict, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                                                    'checked_at', c.checked_at)
                            from screen_checks c
                           where c.kind = 'question' and c.item = q.id::text and c.current and c.cleared_at is null
                             and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed')))
                order by case when $1 = 'open' then q.created_at end, q.created_at desc, q.id), '[]'))::text
              from (select * from lot_questions where case when $2::uuid is not null then id = $2 else $1 = 'all' or status = $1 end
                     order by case when $1 = 'open' then created_at end, created_at desc, id limit 200) q
            """, [status, one]);
    }

    /// <summary>GET /api/admin/leads?kind=&amp;status=: partner leads (latest 300) by kind and by open, converted or lost, with their partner's name.</summary>
    internal static Task<IResult> LeadsPage(HttpContext ctx, Db db)
    {
        var kind = ctx.Request.Query["kind"].ToString() is { Length: > 0 } k ? k : "all";
        var status = ctx.Request.Query["status"].ToString() is { Length: > 0 } s ? s : "open";
        string[]? statuses = status switch { "open" => OpenLeads, "converted" => ConvertedLeads, "lost" => LostLeads, _ => null };
        return PageAsync(ctx, db, "leads", """
            select jsonb_build_object('kind', $1::text, 'status', $3::text, 'rows', coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('partners',
                (select jsonb_build_object('name', name) from partners where id = l.partner_id)) order by l.created_at desc, l.id), '[]'))::text
              from (select id, ref, kind, status, name, email, phone, postcode, details, revenue, price, admin_note, report_url, created_at, lot_id, partner_id from partner_leads
                     where ($1 = 'all' or kind = $1) and ($2::text[] is null or status = any($2)) order by created_at desc, id limit 300) l
            """, [LeadKinds.Contains(kind) ? kind : "all", statuses, status]);
    }

    /// <summary>GET /api/admin/security: who has admin access and whether each has two-step sign-in, and the latest 200 lines of the admin log.</summary>
    internal static async Task<IResult> SecurityPage(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "security");
        if (refused is not null) return refused;
        var page = (JsonObject)JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'security', admin_security(),
              'log', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc, a.id desc) from (
                  select id, at, actor_email, action, target, detail, outcome, ip from admin_audit order by at desc, id desc limit 200) a), '[]'))::text
            """, [], ctx.RequestAborted) ?? "{}")!;
        // and who's looked at members, and how many (migration 182): an owner's to see, as an owner
        page["looks"] = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_staff_looks(null)::text", [], ctx.RequestAborted) ?? "null");
        page["own"] = Security.OurTeam.Ours(ctx);
        return Answer(page);
    }

    // the search's own characters only: letters, numbers, @ . + ' space and -
    [GeneratedRegex(@"[^\p{L}\p{N}@.+' -]")]
    private static partial Regex Unsafe();

    [GeneratedRegex("[^A-Z0-9]")]
    private static partial Regex NotRef();
}
