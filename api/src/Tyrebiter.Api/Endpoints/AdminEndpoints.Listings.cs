using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The staff tools' last pieces (migration 58), which the old website wrote straight to the database from the browser:
/// the partners editor ('partner-save'), and the staff's tools for listings: take one down ('listing-withdraw', the seller
/// told why and its bidders that nothing was sold), correct an open one on the seller's word ('listing-correct', with
/// List an item's own checks), refund its fees to the seller's balance ('listing-fee-refund'), give it a promotion free
/// ('listing-give', migration 83) and remove a bidder's bids ('remove-bidder'). The pages' data: the admin home's numbers (/api/admin/home), finding listings and one listing
/// (/api/admin/listings), the partners (/api/admin/partners), and the leads spreadsheet (/api/admin-export/leads). Every
/// rule and word is the website's (src/lib/adminActions.ts); each action runs as the admin, so the database checks them.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapListings(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/home", HomePage);
        app.MapGet("/api/admin/listings", ListingsPage);
        app.MapGet("/api/admin/listings/{id:long}", ListingPage);
        app.MapGet("/api/admin/partners", PartnersPage);
        app.MapGet("/api/admin-export/leads", LeadsExport);
    }

    private static readonly string[] ListingStatuses = ["", "live", "referred", "offers", "sold", "passed", "cancelled", "draft"];

    /// <summary>The page's data as the admin (the database's own admin check runs too).</summary>
    private static async Task<IResult> AsAdminAsync(HttpContext ctx, Db db, string page, string sql, object?[] args)
    {
        var (who, refused) = await GateAsync(ctx, db, page);
        if (refused is not null) return refused;
        return Edge.Json(await db.ScalarAsync(who!.Value, sql, args, ctx.RequestAborted) ?? "null");
    }

    /// <summary>GET /api/admin/home: what's waiting on the team and the latest marketplace sales (admin_today()).</summary>
    internal static Task<IResult> HomePage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "", "select admin_today()::text", []);

    /// <summary>GET /api/admin/listings?q=&amp;status=: listings by number, title, or the seller's member name or email (admin_listings()).</summary>
    internal static Task<IResult> ListingsPage(HttpContext ctx, Db db)
    {
        var status = ctx.Request.Query["status"].ToString();
        return AsAdminAsync(ctx, db, "listings", "select admin_listings($1::text, $2::text)::text",
            [ctx.Request.Query["q"].ToString(), ListingStatuses.Contains(status) ? status : ""]);
    }

    /// <summary>GET /api/admin/listings/{id}: one listing as staff see it (admin_listing()), or 404.</summary>
    internal static async Task<IResult> ListingPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "listings");
        if (refused is not null) return refused;
        // who looked is kept: it's about its seller, and whoever's bid on it (Security/OurTeam.cs)
        var seller = Guid.TryParse(await db.ScalarAsync(Caller.Service, "select seller_id::text from lots where id = $1", [id], ctx.RequestAborted), out var s) ? s : (Guid?)null;
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", seller, $"listings/{id}") is { } enough) return enough;
        // with its fees, what's been given back of each and its refunds (migration 142), the hotspots on its spin and its
        // inside (migration 144), each for staff to take down, every offer on it, with who made it (migration 150), and a
        // vehicle's background check, each time we asked with it (migration 157), and a car's safety and fuel ratings
        // (migration 158)
        var json = await db.ScalarAsync(who!.Value, """
            select (admin_listing($1::bigint) || jsonb_build_object('fee_refunds', admin_fees(null, $1::bigint), 'price_offers', admin_price_offers($1::bigint),
              'background', admin_background($1::bigint), 'ratings', admin_listing_ratings($1::bigint),
              'spin_spots', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'place', h.place, 'kind', h.kind, 'label', h.label, 'note', h.note, 'video', h.video)
                order by h.place desc, h.id) from lot_spin_spots h where h.lot_id = $1::bigint), '[]'::jsonb)))::text
            """, [id], ctx.RequestAborted);
        if (json is null or "null") return Results.Json(new JsonObject { ["error"] = AdminActions.Word("notFound") }, statusCode: 404);
        // (and only what this role's work needs)
        return Edge.Json(Security.OurTeam.ListingFor((JsonObject)JsonNode.Parse(json)!, who!.Value.Roles).ToJsonString());
    }

    /// <summary>A staff page about members: who looked is kept, with a limit nobody's job gets near (Security/OurTeam.cs).</summary>
    private static async Task<IResult> PeopleAsync(HttpContext ctx, Db db, string page, string sql, object?[] args, string? one = null)
    {
        var (who, refused) = await GateAsync(ctx, db, page);
        if (refused is not null) return refused;
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", null, one is null ? page : $"{page}/{one}") is { } enough) return enough;
        return Edge.Json(await db.ScalarAsync(page == "users" ? Caller.Service : who.Value, sql, args, ctx.RequestAborted));
    }

    /// <summary>GET /api/admin/partners: every partner with its private details, and its clicks, leads and fees over 30 days and all time (partner_stats()).</summary>
    internal static Task<IResult> PartnersPage(HttpContext ctx, Db db) => PageAsync(ctx, db, "partners", """
        select jsonb_build_object(
          'partners', coalesce((select jsonb_agg(to_jsonb(p) order by p.kind, p.sort, p.id) from partners p), '[]'),
          'private', coalesce((select jsonb_agg(to_jsonb(x) order by x.partner_id) from partner_private x), '[]'),
          'last30', coalesce((select jsonb_agg(to_jsonb(s)) from partner_stats(now() - interval '30 days') s), '[]'),
          'all', coalesce((select jsonb_agg(to_jsonb(s)) from partner_stats('2000-01-01'::timestamptz) s), '[]'))::text
        """, []);

    /// <summary>GET /api/admin-export/leads?kind=: the partner leads as a spreadsheet (admin_leads_csv()), for invoicing partners.</summary>
    internal static async Task<IResult> LeadsExport(HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "leads");
        if (refused is not null) return refused;
        // everybody's details at once: their passkey, there and then ('leads-file' asks for it before the page starts the download), and it's kept
        if (await Security.OurTeam.TouchAsync(ctx, db) is { } touch) return touch;
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "file", null, "leads") is { } enough) return enough;
        var detail = new JsonObject();
        foreach (var (k, v) in ctx.Request.Query) detail[k] = v.ToString();
        await AuditAsync(ctx, db, who!.Value.UserId, "export leads", null, detail, "ok");
        var kind = ctx.Request.Query["kind"].ToString();
        var sheet = JsonNode.Parse(await db.ScalarAsync(who.Value, "select admin_leads_csv($1::text)::text", [kind.Length > 0 ? kind : null], ctx.RequestAborted) ?? "null") as JsonObject;
        return Sheets.File(ctx, sheet);
    }

    /// <summary>A listing's cached public answers, forgotten here at once (other servers' within 15 seconds).</summary>
    private static void ForgetListing(HttpContext ctx, long lot)
    {
        var cache = ctx.RequestServices.GetRequiredService<PublicCache>();
        cache.Forget($"lot:{lot}");
        cache.Forget($"live:{lot}");
    }

    /// <summary>The partners editor and the staff's tools for listings: (status, answer). A refusal of the database's is worded by EverydayAsync.</summary>
    private static async Task<(int Status, JsonObject Answer)> ListingToolsAsync(HttpContext ctx, Db db, Caller who, string action, Body b, Func<PostgresException, string> friendly)
    {
        var cancel = ctx.RequestAborted;
        switch (action)
        {
            case "partner-save":
            {
                var (p, error) = AdminActions.PartnerInput(b.Root);
                if (error is not null) return Refuse(error);
                // only what the editor sent, as the website's update and insert write it; an existing partner keeps its kind
                var row = p!.Row;
                string? id;
                try
                {
                    if (p.Id is null)
                    {
                        var cols = string.Join(", ", row.Select((kv) => kv.Key));
                        id = await db.ScalarAsync(who, $"insert into partners ({cols}) select {cols} from jsonb_populate_record(null::partners, $1::jsonb) returning id::text",
                            [Db.Json(row.ToJsonString())], cancel);
                    }
                    else
                    {
                        var sets = string.Join(", ", row.Where((kv) => kv.Key != "kind").Select((kv) => $"{kv.Key} = r.{kv.Key}"));
                        id = await db.ScalarAsync(who, $"update partners p set {sets}, updated_at = now() from jsonb_populate_record(null::partners, $2::jsonb) r where p.id = $1::uuid returning p.id::text",
                            [p.Id, Db.Json(row.ToJsonString())], cancel);
                    }
                }
                catch (PostgresException e)
                {
                    return Refuse(AdminActions.PartnerProblem(e.MessageText) ?? friendly(e));
                }
                if (id is null) return Refuse(AdminActions.Word("notFound"), 404);
                await db.ScalarAsync(who, """
                    insert into partner_private (partner_id, lead_email, contact_name, notes) values ($1::uuid, $2, $3, $4)
                    on conflict (partner_id) do update set lead_email = excluded.lead_email, contact_name = excluded.contact_name, notes = excluded.notes
                    returning partner_id::text
                    """, [id, (string?)p.Priv["lead_email"], (string?)p.Priv["contact_name"], (string?)p.Priv["notes"]], cancel);
                ctx.RequestServices.GetRequiredService<Partners>().Forget();
                return Done(new JsonObject { ["id"] = id });
            }

            case "listing-withdraw":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                if (AdminActions.StaffReason(b.Root, "reason") is not { } reason) return Refuse(AdminActions.Word("withdrawWhy"));
                var r = await db.ScalarAsync(who, "select admin_withdraw_listing($1::bigint, $2::text)::text", [lot, reason], cancel);
                ForgetListing(ctx, lot);
                return Done(new JsonObject { ["note"] = AdminActions.WithdrawnNote(JsonNode.Parse(r ?? "null")) });
            }

            case "listing-correct":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(l)::text from lots l where id = $1", [lot], cancel) ?? "null") is not JsonObject row)
                    return Refuse(AdminActions.Word("notFound"), 404);
                var (fix, note, _, error) = AdminActions.CorrectionInput(row, b.Root);
                if (error is not null) return Refuse(error);
                var r = await db.ScalarAsync(who, "select admin_correct_listing($1::bigint, $2::jsonb, $3::text)::text", [lot, Db.Json(fix!.ToJsonString()), note], cancel);
                ForgetListing(ctx, lot);
                return Done(new JsonObject { ["note"] = AdminActions.CorrectedNote(JsonNode.Parse(r ?? "null")) });
            }

            case "listing-fee-refund":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                if (AdminActions.StaffReason(b.Root, "reason") is not { } reason) return Refuse(AdminActions.Word("refundWhy"));
                var r = await db.ScalarAsync(who, "select admin_refund_listing_fee($1::bigint, $2::text)::text", [lot, reason], cancel);
                return Done(new JsonObject { ["note"] = AdminActions.RefundedNote(JsonValue.Create(Js.StringToNumber(r ?? "0"))) });
            }

            // a free promotion (migration 83): a package or extras on top of what it has, the seller told why
            case "listing-give":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                if (AdminActions.StaffReason(b.Root, "why") is not { } why) return Refuse(AdminActions.Word("giveWhy"));
                var r = await db.ScalarAsync(who, "select admin_give_listing($1::bigint, $2::jsonb, $3::text)::text",
                    [lot, Db.Json(AdminActions.GivePlan(b.Root).ToJsonString()), why], cancel);
                ForgetListing(ctx, lot);
                return Done(new JsonObject { ["note"] = AdminActions.GivenNote(JsonNode.Parse(r ?? "null")) });
            }

            // a listing's video that breaks the rules (migration 124): taken off, the seller told why
            case "listing-video-off":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                if (AdminActions.StaffReason(b.Root, "why") is not { } why) return Refuse(AdminActions.Word("videoOffWhy"));
                await db.ScalarAsync(who, "select admin_listing_video_off($1::bigint, $2::text)::text", [lot, why], cancel);
                ForgetListing(ctx, lot);
                return Done(new JsonObject { ["note"] = AdminActions.Word("videoOff") });
            }

            // a hotspot on a 360° spin that breaks the rules (migration 144): taken off, the seller told why
            case "spin-spot-off":
            {
                if (b["spotId"] is not JsonValue v || !v.TryGetValue<double>(out var spot) || spot != Math.Floor(spot) || spot <= 0 || spot > 9e15)
                    return Refuse(AdminActions.Word("spotNumber"));
                if (AdminActions.StaffReason(b.Root, "why") is not { } why) return Refuse(AdminActions.Word("spotOffWhy"));
                var off = await db.ScalarAsync(who, "select (admin_spin_spot_off($1::bigint, $2::text)->>'lot')", [(long)spot, why], cancel);
                if (Js.Id(Js.StringToNumber(off ?? "")) is { } l) ForgetListing(ctx, l);
                return Done(new JsonObject { ["note"] = AdminActions.Word("spotOff") });
            }

            // a vehicle's background check (migration 157): asked again now, said to be the right vehicle (its make written
            // another way, say), or dealt with, each with why
            case "background":
            {
                if (AdminActions.ListingNumber(b.Root) is not { } lot) return Refuse(AdminActions.Word("listingNumber"));
                var act = b.Text("do");
                if (act is not ("again" or "match" or "dealt")) return Refuse(AdminActions.Word("backgroundDo"));
                var note = Js.Trim(b.Text("note") ?? "");
                if (act != "again" && note.EnumerateRunes().Count() is var n && (n < Background.Limits.NoteMin || n > Background.Limits.NoteMax)) return Refuse(AdminActions.Word("backgroundWhy"));
                var now = await db.ScalarAsync(who, "select admin_background_do($1::bigint, $2::text, $3::text)::text", [lot, act, note], cancel);
                if (act == "again") ctx.RequestServices.GetRequiredService<BackgroundChecks>().Kick();
                ForgetListing(ctx, lot);
                return Done(new JsonObject { ["background"] = JsonNode.Parse(now ?? "null"),
                    ["note"] = AdminActions.Word(act switch { "again" => "backgroundAgain", "match" => "backgroundMatch", _ => "backgroundDealt" }) });
            }

            // shill bidding, or a bidder who asked out after a correction: the price worked out again, the bidder told why
            case "remove-bidder":
            {
                var lot = Js.Id(b.Number("lotId"));
                var r = await db.ScalarAsync(who, "select admin_remove_bidder($1::bigint, $2::uuid, $3::text)::text",
                    [lot, IdText(b, "userId"), b.Truthy("reason") ? Js.String(b["reason"]) : ""], cancel);
                if (lot is { } l) ForgetListing(ctx, l);
                return Done(new JsonObject { ["result"] = JsonNode.Parse(r ?? "null") });
            }
        }
        return Refuse(AdminWords.Word("unknownAction"), 404);
    }
}
