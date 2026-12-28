using Microsoft.Extensions.Options;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The seller's side (src/app/api/listing-fee, listing-fee/options, seller/questions, seller/reserve, seller/sale,
/// seller/decide): paying for a listing and putting it live, how long it runs, answering questions, the reserve,
/// referred bids and offers, and the sale itself. The database checks every listing is the seller's own.
/// </summary>
public static class SellingEndpoints
{
    private static readonly string[] Decisions = ["accept_referral", "decline_referral", "accept_offer", "decline_offer"];

    public static void MapSellingEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/listing-fee", PlanPicker);
        app.MapPost("/api/listing-fee", PayForListing).RequireRateLimiting("member");
        app.MapPost("/api/listing-fee/options", ListingOptions).RequireRateLimiting("member");
        app.MapGet("/api/seller/questions", Questions);
        app.MapPost("/api/seller/questions", Answer).RequireRateLimiting("member");
        app.MapGet("/api/seller/reserve", Reserve);
        app.MapPost("/api/seller/reserve", SetReserve).RequireRateLimiting("member");
        app.MapPost("/api/seller/sale", Sale).RequireRateLimiting("member");
        app.MapPost("/api/seller/sale-price", SalePrice).RequireRateLimiting("member");
        app.MapPost("/api/seller/decide", Decide).RequireRateLimiting("member");
        app.MapGet("/api/seller/report", Report);
        app.MapGet("/api/seller/listings", Listings);
        app.MapPost("/api/seller/background", CheckAgain).RequireRateLimiting("member");
    }

    /// <summary>
    /// POST { lotId }: the seller has a vehicle's background check done again (background_again(), migration 157), after a
    /// record's been put right: 3 times a listing, a day apart. Answers with their side of it, the check on its way.
    /// </summary>
    internal static async Task<IResult> CheckAgain(HttpContext ctx, Db db, BackgroundChecks checks, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Positive(b.Number("lotId")) is not { } lot) return Members.Fail("Which listing?");
        try
        {
            var json = await checks.AgainAsync(who, lot);
            cache.Forget($"lot:{lot}");
            return Edge.Json(json ?? "null");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// GET: the seller's own listings as a spreadsheet (my_listings_report(), migration 58): how each went on its own clock,
    /// and the fees it paid. Nothing of the price passes through us in the marketplace, so there are no payouts in it.
    /// </summary>
    internal static async Task<IResult> Report(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Text("Log in first", "text/plain; charset=utf-8", statusCode: 401);
        return Sheets.File(ctx, JsonNode.Parse(await db.ScalarAsync(who, "select my_listings_report()::text", ct: ctx.RequestAborted) ?? "null") as JsonObject);
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Selling");

    /// <summary>A positive whole number, as Number.isInteger(n) and n > 0.</summary>
    private static long? Positive(double n) => Js.Id(n) is > 0 and var id ? id : null;

    /// <summary>
    /// GET: My listings, everything the seller's dashboard shows (their latest 50, as the first website's does), each as a
    /// listing's card with their side of it: how many watch it, its bids (names hidden), offers below the reserve, the sale
    /// (who bought it and whether they've paid; from a Buy Now only listing every purchase, `sales`), whether the listing fee is paid, its tax invoices, the feedback both ways
    /// and the listing it was relisted as; for an asking price that's live and not on sale, when it can go on sale
    /// (migration 67: `sale_from`), and whether the seller has a store on show (`store`: sale prices are a store's). A
    /// relist they said no to, and a draft they deleted, aren't theirs to show. Read as the seller, so a member only ever
    /// gets their own.
    /// </summary>
    internal static async Task<IResult> Listings(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to see your listings.");
        var json = await db.ScalarAsync(who, $"""
            with mine as (
              select l.* from lots l
               where l.seller_id = auth.uid() and not (l.status = 'cancelled' and (l.relisted_from is not null or l.starts_at is null))
               order by l.created_at desc limit 50)
            select jsonb_build_object('listings', coalesce((select jsonb_agg({PublicEndpoints.Card("l")} || jsonb_build_object(
                'watchers', lot_watchers(l.id),
                'bids', case when l.bid_count > 0 and l.status in ('live', 'referred', 'offers', 'sold', 'passed')
                  then (select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) from (select * from seller_lot_bids(l.id) limit 50) b) end,
                'offers', case when l.status in ('referred', 'offers')
                  then (select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at), '[]'::jsonb) from seller_lot_offers(l.id) o) end,
                -- a sale, or one the buyer or our team cancelled (migration 96: the refund the seller owes)
                'sale', case when l.status in ('sold', 'passed') then seller_lot_sale(l.id) end,
                -- each purchase from a Buy Now only listing (migration 89), newest first, with its payment, problem and feedback
                'sales', case when l.method = 'buynow' then seller_lot_sales(l.id) end,
                'fee_paid', case when l.status in ('draft', 'scheduled') then listing_fee_ok(l.id) else true end,
                'fees', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'status', f.status, 'raised', coalesce(f.plan->'raised' = 'true'::jsonb, false),
                             -- on the seller's account (migration 82): its tax invoice is the month's, once it's issued
                             'account', coalesce(f.stripe_payment_intent like 'account:%', false),
                             'invoice', billing_invoice_of(f.stripe_payment_intent)) order by f.id), '[]'::jsonb)
                           from listing_fees f where f.lot_id = l.id and f.seller_id = auth.uid() and f.kind = 'fee'),
                -- a free promotion our team gave it (migration 83): what, and why
                'given', (select coalesce(jsonb_agg(jsonb_build_object('name', listing_plan_name(f.plan), 'why', regexp_replace(coalesce(f.reason, ''), '^Given by Tyrebiter: ', ''))
                             order by f.id), '[]'::jsonb)
                           from listing_fees f where f.lot_id = l.id and f.seller_id = auth.uid() and f.given_by is not null and f.status = 'paid'),
                'feedback', case when l.status in ('sold', 'passed') then seller_lot_feedback(l.id) end,
                'ended', case when l.status = 'cancelled' then seller_lot_ended(l.id) end,
                'relist', (select jsonb_build_object('id', x.id, 'status', x.status) from lots x
                             where x.relisted_from = l.id and x.status <> 'cancelled' order by x.id desc limit 1),
                'sale_from', case when l.method = 'classified' and l.status = 'live' and l.was_price is null then lot_sale_from(l) end,
                -- a closed auction or Buy Now listing (migration 131): whether it can have a Fixed Price Offer, to how many, how
                -- many asked for one, and the offer once it's sent
                'fixed_offer', fixed_offer_brief(l),
                -- the offers on one that takes them, or has had one (migration 150): each by the buyer's member name and feedback
                'price_offers', price_offers_for(l.id),
                -- a vehicle's background check (migration 157), with its seller's side: what doesn't match, who's owed, asking again
                'background', seller_background(l.id))
                order by l.created_at desc) from mine l), '[]'::jsonb),
              'store', exists (select 1 from stores s where s.owner_id = auth.uid() and store_live(s)))::text
            """, [site.Value.PhotoBase], ctx.RequestAborted);
        return Edge.Json(json ?? """{"listings":[],"store":false}""");
    }

    /// <summary>
    /// GET ?lotId=: the seller's own listing as the plan picker needs it (planPickerProps()): its band and the band's
    /// words, the prices (the member's own, with a price test's, migration 145, and the usual ones beside them while a
    /// test changes any), what it has, what's been paid, how long it runs, and the seller's balance.
    /// </summary>
    internal static async Task<IResult> PlanPicker(HttpContext ctx, Db db, Settings settings, ListingFees fees)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Positive(Js.StringToNumber(ctx.Request.Query["lotId"].FirstOrDefault() ?? "")) is not { } lotId) return Members.Fail("Which listing?");
        // row level security: a seller reads their own listings, drafts included
        if (await db.ScalarAsync(who, "select seller_id from lots where id = $1", [lotId]) != who.UserId.ToString())
            return Members.Fail("We couldn't find that listing in your account.", 404);
        var me = JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null");
        var q = await fees.QuoteAsync(lotId, null);
        var lot = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
            "select jsonb_build_object('status', status, 'state', state, 'run_days', run_days, 'end_hour', end_hour, 'subtitle', subtitle, 'asking', method = 'classified', 'owing', background_offered(category), 'checked', category = any (background_categories()) and (background_state()->>'on')::boolean)::text from lots where id = $1", [lotId]) ?? "null");
        if (q is null || lot is null) return Members.Fail("We couldn't work out the price. Try again.");
        var raw = await settings.AllAsync();
        var selling = AppConfig.Overlay(raw)["selling"];
        var balance = Js.Number(me?["balance"] ?? JsonValue.Create(0));
        // its own prices, for the apps' plan picker: each package and each extra in its band at the member's own prices
        // (listing_price_lot(): the usual ones, with a price test's written in for its test group, migration 145), the
        // usual ones beside them, the member's own settings for the website's picker, and what the picker says of a test
        // (price_test_saw(), which counts the member in their test's group, once). A vehicle has the money owing check
        // among its extras while it can be done (migration 157).
        var extras = Plans.AllExtras.Where((e) => e != "owing" || Js.Truthy(lot["owing"])).ToArray();
        var priced = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'packagePrices', (select jsonb_object_agg(k, listing_price_lot($2, jsonb_build_object('package', k), $1)) from unnest(array['basic', 'standard', 'premium']) k),
              'extraPrices', (select jsonb_object_agg(e, listing_price_lot($2, jsonb_build_object('package', 'basic', 'extras', jsonb_build_array(e)), $1)
                                - listing_price_lot($2, '{"package":"basic"}'::jsonb, $1)) from unnest($3::text[]) e),
              'usualPackagePrices', (select jsonb_object_agg(k, listing_price(jsonb_build_object('package', k), $1)) from unnest(array['basic', 'standard', 'premium']) k),
              'usualExtraPrices', (select jsonb_object_agg(e, listing_price(jsonb_build_object('package', 'basic', 'extras', jsonb_build_array(e)), $1)
                                - listing_price('{"package":"basic"}'::jsonb, $1)) from unnest($3::text[]) e),
              'mine', (select listing_selling_for(l.seller_id, l.category, $1) from lots l where l.id = $2 and l.dealer_tier is null and dealer_cover(l.id) is null),
              'test', price_test_saw($2))::text
            """, [q.Band, lotId, extras]) ?? "{}")!;
        // a price test changes some of the member's prices: their own settings, and the usual ones beside them
        var testing = !SamePrices(priced["packagePrices"], priced["usualPackagePrices"]) || !SamePrices(priced["extraPrices"], priced["usualExtraPrices"]);
        var prices = selling;
        if (testing && priced["mine"] is JsonObject mine)
        {
            var own = (JsonObject)raw.DeepClone();
            own["selling"] = mine.DeepClone();
            prices = AppConfig.Overlay(own)["selling"];
        }
        return Edge.Json(new JsonObject
        {
            ["lotId"] = lotId, ["status"] = lot["status"]?.DeepClone(), ["state"] = lot["state"]?.DeepClone(), ["band"] = q.Band,
            ["bandText"] = Plans.BandLabel(q.Band, selling), ["prices"] = prices?.DeepClone() ?? new JsonObject(), ["current"] = q.Current.ToJson(),
            ["paid"] = q.Paid, ["hasPaid"] = q.HasPaid, ["runDays"] = lot["run_days"]?.DeepClone(), ["endHour"] = lot["end_hour"]?.DeepClone(),
            ["subtitle"] = lot["subtitle"]?.DeepClone(), ["balance"] = double.IsFinite(balance) && balance != 0 ? balance : 0,
            ["authenticated"] = Js.Truthy(me?["authenticated"]),
            // an asking price (migration 64): it runs its set days, so there's nothing to choose but how it's shown
            ["asking"] = lot["asking"] is JsonValue a && a.GetValueKind() == JsonValueKind.True,
            ["packagePrices"] = priced["packagePrices"]?.DeepClone(), ["extraPrices"] = priced["extraPrices"]?.DeepClone(),
            // a price test (migration 145): the usual prices beside the member's, and what the picker says of it
            ["usualPrices"] = testing ? selling?.DeepClone() : null,
            ["usualPackagePrices"] = testing ? priced["usualPackagePrices"]?.DeepClone() : null,
            ["usualExtraPrices"] = testing ? priced["usualExtraPrices"]?.DeepClone() : null,
            ["test"] = priced["test"]?.DeepClone(),
            // a vehicle's background check (migration 157): whether they're on, and whether money owing can be checked, for
            // what each package says it has and the money owing check among its extras
            ["background"] = Js.Truthy(lot["checked"]) ? new JsonObject { ["owing"] = Js.Truthy(lot["owing"]) } : null,
            // a dealer package covering it (migration 75): its level, how much of it is in use, and whether it's this listing's now
            ["covered"] = q.Covered?.DeepClone(),
            // the seller's saved cards (migration 132), to pay with in a tap: the one used last first, never Stripe's ids
            ["cards"] = JsonNode.Parse(await db.ScalarAsync(who, "select (my_saved_cards()->'cards')::text") ?? "[]"),
            // AutoPay (migration 133): while it's on, how far a fee paid from the balance can take it below zero
            ["autopay"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
                "select case when autopay_room($1) > 0 then jsonb_build_object('on', true, 'room', autopay_room($1)) end::text", [who.UserId!.Value]) ?? "null"),
            // monthly invoicing (migration 82): whether what's due can go on the seller's account (on hold, and the room left)
            ["account"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                select jsonb_build_object('hold', a.hold is not null, 'room', billing_numbers(a.id)->'room')::text
                  from billing_accounts a where a.user_id = $1 and a.status = 'open'
                """, [who.UserId!.Value]) ?? "null"),
        }.ToJsonString());
    }

    /// <summary>Two sets of prices by name are the same, to the cent (a price test changes none of them).</summary>
    private static bool SamePrices(JsonNode? a, JsonNode? b)
    {
        if (a is not JsonObject x || b is not JsonObject y) return a is null && b is null;
        if (x.Count != y.Count) return false;
        foreach (var (k, v) in x)
        {
            if (!y.TryGetPropertyValue(k, out var w) || Math.Round(Js.Number(v) * 100) != Math.Round(Js.Number(w) * 100)) return false;
        }
        return true;
    }

    /// <summary>The seller's own choices before paying: how long it runs and the hour it closes (before it's live), the subtitle.</summary>
    private static async Task<IResult?> SaveOptionsAsync(Db db, Caller who, long lotId, JsonObject o, bool fromPay)
    {
        if (Plans.OptionsProblem(o) is { } problem) return Members.Fail(problem);
        static int? Opt(JsonObject o, string key) =>
            !o.TryGetPropertyValue(key, out var v) || v is null || (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0) ? null : (int)Js.Number(v);
        var subtitle = o.TryGetPropertyValue("subtitle", out var sv) && sv is not null ? Js.String(sv) : null;
        try
        {
            await db.ScalarAsync(who, "select seller_listing_options($1, $2, $3, $4)::text", [lotId, Opt(o, "run_days"), Opt(o, "end_hour"), subtitle]);
            return null;
        }
        catch (PostgresException e)
        {
            var m = e.MessageText;
            if (m.Contains("already_listed", StringComparison.Ordinal)) return Members.Fail("It's live now, so how long it runs stays as it is.");
            if (!fromPay && m.Contains("no_contact_details", StringComparison.Ordinal))
                return Members.Fail("A subtitle can't include a phone number, email or website. Buyers contact you through Tyrebiter.");
            // the subtitle's words (migration 112) say what's wrong either way
            if ((fromPay && (m.Contains("no_contact_details", StringComparison.Ordinal) || m.Contains("bad_days", StringComparison.Ordinal) || m.Contains("bad_hour", StringComparison.Ordinal)))
                || m.Contains("subtitle_long", StringComparison.Ordinal) || m.Contains("listing_words", StringComparison.Ordinal))
            {
                var words = string.Join(':', m.Split(':').Skip(1)).Trim();
                return Members.Fail(words.Length > 0 ? $"{char.ToUpperInvariant(words[0])}{words[1..]}{(words[^1] is '.' or '!' or '?' ? "" : ".")}" : "Check what you chose.");
            }
            return Members.Fail("We couldn't find that listing in your account.", 404);
        }
    }

    /// <summary>
    /// POST: { sessionId } back from Stripe (recorded, then live); { lotId, publish: true } puts a paid draft live;
    /// { lotId, plan, options?, method? } saves the options, then pays what's due: from the balance (method "balance"),
    /// on the seller's account (method "account": monthly invoicing, migration 82), on Stripe's page, or nothing (then
    /// live at once). By card with a saved one (card: its id): paid at once, or the bank's check first. An app says so (app:
    /// true) and never leaves for a page: it gets { clientSecret, intentId } for its own card sheet, or with authenticate
    /// for its Stripe SDK to do the bank's check, then sends { intentId, lotId }. A payment the bank's still taking comes
    /// back { processing, said }: Stripe's message records it, and it goes live then.
    /// </summary>
    internal static async Task<IResult> PayForListing(HttpContext ctx, Limits limits, ListingFees fees, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var me = who.UserId!.Value;
        if (!await limits.AllowAsync($"listing-fee:{me}", 30, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        if (b.Truthy("sessionId") || b.Truthy("intentId"))
        {
            // back from Stripe's page, from the bank's check on a saved card's payment (migration 132), or from an app's card sheet
            var ok = b.Truthy("intentId") ? await fees.ConfirmIntentAsync(Js.String(b["intentId"]), me) : await fees.ConfirmAsync(Js.String(b["sessionId"]), me);
            var lotBack = Positive(b.Number("lotId"));
            (bool Ok, string? Error)? live = ok && lotBack is { } l ? await fees.PublishAsync(l, me) : null;
            var answer = new JsonObject { ["ok"] = ok, ["live"] = live?.Ok ?? false };
            if (live?.Error is { } err) answer["liveError"] = err;
            return Edge.Json(answer.ToJsonString());
        }
        if (Positive(b.Number("lotId")) is not { } lotId) return Members.Fail("Choose the listing to pay for.");
        if (b["publish"] is JsonValue pub && pub.GetValueKind() == JsonValueKind.True)
        {
            var (ok, error) = await fees.PublishAsync(lotId, me);
            return ok ? Results.Json(new { ok = true, live = true }) : Members.Fail(error ?? "It couldn't go live.");
        }
        if (b["options"] is JsonObject options && await SaveOptionsAsync(db, who, lotId, options, fromPay: true) is { } refused) return refused;
        if (b.Text("method") is "balance" or "account")
        {
            try
            {
                // from the balance, or (monthly invoicing, migration 82) on the seller's account
                await db.ScalarAsync(who, b.Text("method") == "account" ? "select pay_listing_on_account($1, $2::jsonb)::text" : "select pay_listing_from_balance($1, $2::jsonb)::text",
                    [lotId, Db.Json(Plans.Clean(b["plan"]).ToJson().ToJsonString())]);
            }
            catch (PostgresException e)
            {
                return Members.Fail(Members.Friendly(e, Log(ctx)));
            }
            outbox.Kick(ctx);
            return Paid(await fees.PublishAsync(lotId, me));
        }
        // with a saved card (migration 132): that card, the seller there for their bank's check
        long? card = b.Truthy("card") ? Js.Id(b.Number("card")) ?? 0 : null;
        if (card == 0) return Members.Fail(SavedCards.Said("notFound"), 404);
        var r = await fees.StartAsync(lotId, me, Plans.Clean(b["plan"]), who.Email, card, b.Truthy("app"));
        if (r.Error is not null) return Members.Fail(r.Error);
        if (r.Paid) return Paid(await fees.PublishAsync(lotId, me));
        // the bank's taking its time: Stripe tells us once it's through, and it goes live then
        if (r.Processing) return Results.Json(new { processing = true, said = SavedCards.Said("processing") });
        // in an app: its card sheet or its Stripe SDK takes it from here, then { intentId, lotId } above
        if (r.Secret is not null) return r.Authenticate ? Results.Json(new { clientSecret = r.Secret, intentId = r.Intent, authenticate = true }) : Results.Json(new { clientSecret = r.Secret, intentId = r.Intent });
        return Results.Json(new { url = r.Url });
    }

    private static IResult Paid((bool Ok, string? Error) live)
    {
        var answer = new JsonObject { ["paid"] = true, ["live"] = live.Ok };
        if (live.Error is { } e) answer["liveError"] = e;
        return Edge.Json(answer.ToJsonString());
    }

    /// <summary>The seller's own choices with nothing to pay: POST { lotId, run_days?, end_hour?, subtitle? }.</summary>
    internal static async Task<IResult> ListingOptions(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"listing-options:{who.UserId}", 60, 3600)) return Members.Fail("Too many changes. Try again in a while.", 429);
        if (Positive(b.Number("lotId")) is not { } lotId) return Members.Fail("Choose the listing.");
        return await SaveOptionsAsync(db, who, lotId, b.Root, fromPay: false) ?? Results.Json(new { ok = true });
    }

    /// <summary>The seller's questions: the open ones and the last 30 days' answers.</summary>
    internal static async Task<IResult> Questions(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            return Edge.Json($"{{\"questions\":{await db.ScalarAsync(who, "select coalesce(seller_questions(), '[]'::jsonb)::text")}}}");
        }
        catch (PostgresException)
        {
            return Members.Fail("We couldn't load your questions.");
        }
    }

    /// <summary>POST { id, answer }: answered on the listing for everyone, and the asker is told.</summary>
    internal static async Task<IResult> Answer(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"answer:{who.UserId}", 60, 3600)) return Members.Fail("Too many answers in an hour. Try again soon.", 429);
        try
        {
            await db.ScalarAsync(who, "select seller_answer_question($1::uuid, $2)::text", [b.TextOrEmpty("id"), b.TextOrEmpty("answer")]);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
        outbox.Kick(ctx);
        return Results.Json(new { ok = true });
    }

    /// <summary>GET ?lot=: the seller's reserve on their own listing.</summary>
    internal static async Task<IResult> Reserve(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select seller_lot_reserve($1)::text", [Js.Id(Js.StringToNumber(ctx.Request.Query["lot"].FirstOrDefault() ?? ""))]) ?? "null");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)), 403);
        }
    }

    /// <summary>POST { lotId, reserve }: lowers the reserve, or removes it (reserve: null), until the close.</summary>
    internal static async Task<IResult> SetReserve(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        double? amount = null;
        if (!(b.Has("reserve") && b["reserve"] is null))
        {
            var raw = b.Has("reserve") ? Js.String(b["reserve"]) : "";
            amount = Js.Round(Js.StringToNumber(System.Text.RegularExpressions.Regex.Replace(raw, "[^0-9.]", "")));
            if (!(amount > 0)) return Members.Fail("Enter the new reserve in whole dollars.");
        }
        try
        {
            var data = await db.ScalarAsync(who, "select seller_set_reserve($1, $2::numeric)::text", [Js.Id(b.Number("lotId")), amount]);
            var answer = new JsonObject { ["ok"] = true };
            if (JsonNode.Parse(data ?? "null") is JsonObject o)
                foreach (var (k, v) in o) answer[k] = v?.DeepClone();
            return Edge.Json(answer.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>
    /// A store's sale price on its own asking-price listing (migration 67; src/app/api/seller/sale-price): { lotId, price,
    /// days } puts it on sale (or lower during a sale), { lotId, end: true } ends the sale. The database decides it all
    /// (seller_sale_price(), seller_sale_end()); the listing's page here shows it straight away.
    /// </summary>
    internal static async Task<IResult> SalePrice(HttpContext ctx, Db db, Limits limits, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"sale-price:{who.UserId}", 30, 3600)) return Members.Fail("Too many changes. Try again in a while.", 429);
        if (Js.Id(b.Number("lotId")) is not { } lot || lot <= 0) return Members.Fail("Which listing?");
        var end = b["end"] is JsonValue e && e.GetValueKind() == JsonValueKind.True;
        try
        {
            string json;
            if (end)
            {
                var ended = await db.ScalarAsync(who, "select seller_sale_end($1)::text", [lot]);
                json = $"{{\"ok\":true,\"sale\":null,\"ended\":{(ended == "true" ? "true" : "false")}}}";
            }
            else
            {
                var price = b.Number("price");
                var days = Js.Id(b.Number("days"));
                var sale = await db.ScalarAsync(who, "select seller_sale_price($1, $2::numeric, $3::int)::text",
                    [lot, double.IsFinite(price) ? price : null, days is { } d && d is >= int.MinValue and <= int.MaxValue ? (int)d : null]);
                json = $"{{\"ok\":true,\"sale\":{sale ?? "null"}}}";
            }
            cache.Forget($"lot:{lot}");
            return Edge.Json(json);
        }
        catch (PostgresException ex)
        {
            return Members.Fail(Members.Friendly(ex, Log(ctx)));
        }
    }

    /// <summary>
    /// The seller's side of a marketplace sale: { action: "confirm_paid", invoiceId } (the money is in their account),
    /// { action: "report", invoiceId, reason, note } (the sale fell through), { action: "relist", lotId } (list it again),
    /// { action: "end", lotId, reason } (take it down, migration 64: an asking price any time, an auction before a bid),
    /// { action: "shipping", invoiceId, amount, note? } (the shipping cost for shipping they arrange after the sale, migration
    /// 90: the reference site's "Send shipping costs", answering the sale as it is now), { action: "sent", invoiceId, courier?, number? }
    /// (it's sent, with its tracking if it has one, migration 93: the buyer is told), { action: "refunded", invoiceId } (a
    /// cancelled sale's refund is sent back, migration 96: the buyer is told to check), { action: "withdraw", problemId } (the
    /// sale's going ahead after all, migration 142: the buyer is told it stands).
    /// </summary>
    internal static async Task<IResult> Sale(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"seller-sale:{who.UserId}", 30, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        try
        {
            switch (b.Text("action"))
            {
                case "confirm_paid":
                    await db.ScalarAsync(who, "select seller_confirm_paid($1::uuid)::text", [b.TextOrEmpty("invoiceId")]);
                    return Results.Json(new { ok = true });
                case "report":
                    var note = b.TextOrEmpty("note");
                    var id = await db.ScalarAsync(who, "select seller_report_failed_sale($1::uuid, $2, $3)", [b.TextOrEmpty("invoiceId"), b.TextOrEmpty("reason"), note.Length > 1000 ? note[..1000] : note]);
                    outbox.Kick(ctx);
                    return Edge.Json($"{{\"ok\":true,\"id\":{id ?? "null"}}}");
                case "withdraw":
                    await db.ScalarAsync(who, "select seller_withdraw_failed_sale($1::bigint)::text", [Js.Id(b.Number("problemId"))]);
                    outbox.Kick(ctx);
                    return Results.Json(new { ok = true });
                case "end":
                    await db.ScalarAsync(who, "select seller_end_listing($1, $2)::text", [Js.Id(b.Number("lotId")), b.TextOrEmpty("reason")]);
                    return Results.Json(new { ok = true });
                case "relist":
                    var lot = await db.ScalarAsync(who, "select seller_relist($1)", [Js.Id(b.Number("lotId"))]);
                    return Edge.Json($"{{\"ok\":true,\"lotId\":{lot ?? "null"}}}");
                case "shipping":
                    var amount = b.Number("amount");
                    var shipNote = b.TextOrEmpty("note");
                    var sale = await db.ScalarAsync(who, "select seller_send_shipping($1::uuid, $2::numeric, $3)::text",
                        [b.TextOrEmpty("invoiceId"), double.IsFinite(amount) ? amount : -1, shipNote.Length > 200 ? shipNote[..200] : shipNote]);
                    outbox.Kick(ctx);
                    return Edge.Json($"{{\"ok\":true,\"sale\":{sale ?? "null"}}}");
                case "sent":
                    var courier = b.TextOrEmpty("courier");
                    var number = b.TextOrEmpty("number");
                    var sent = await db.ScalarAsync(who, "select seller_mark_sent($1::uuid, $2, $3)::text",
                        [b.TextOrEmpty("invoiceId"), courier.Length > 80 ? courier[..80] : courier, number.Length > 80 ? number[..80] : number]);
                    outbox.Kick(ctx);
                    return Edge.Json($"{{\"ok\":true,\"sale\":{sent ?? "null"}}}");
                case "refunded":
                    await db.ScalarAsync(who, "select seller_mark_refunded($1::uuid)::text", [b.TextOrEmpty("invoiceId")]);
                    outbox.Kick(ctx);
                    return Results.Json(new { ok = true });
                default:
                    return Members.Fail("Choose what to do.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(ErrorWords.Marketplace(e.MessageText) ?? Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>The seller accepts or declines a referred bid or an offer; an accepted one becomes a sale.</summary>
    internal static async Task<IResult> Decide(HttpContext ctx, Db db, Sales sales, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (b.Text("action") is not { } action || !Decisions.Contains(action)) return Members.Fail("Unknown action.");
        string? invoiceId;
        try
        {
            invoiceId = await db.ScalarAsync(who, "select seller_decide($1, $2, $3::uuid)::text",
                [Js.Id(b.Number("lotId")), action, b.Truthy("offerId") ? Js.String(b["offerId"]) : null]);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
        if (invoiceId is not null) await sales.FinishDirectAsync(Guid.Parse(invoiceId));
        outbox.Kick(ctx);
        return Results.Json(new { ok = true, invoiceId });
    }
}
