using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Stores (migration 49; src/app/api/stores): every store on show and a store's own page (public), a business's own store
/// to set up (its details, payments and what it still needs), its logo and banner, paying by the month and cancelling;
/// and the ID check a store needs (src/app/api/identity: Stripe Identity, a live photo of the member's own driver
/// licence or passport, the name and date of birth checked against their details). The store's monthly tax invoice
/// comes with the other PDFs.
/// </summary>
public static partial class StoreEndpoints
{
    public const string ImageFolder = "store-images";
    internal const long MaxImageBytes = 1024 * 1024;
    internal const int YearSeconds = 31536000;
    private static readonly string[] Pictures = ["logo_path", "banner_path"];

    public static void MapStoreEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/stores", List);
        app.MapGet("/api/stores/{slug}", Page);
        app.MapGet("/api/account/store", Mine);
        app.MapPost("/api/stores", Save).RequireRateLimiting("member");
        app.MapPost("/api/stores/image", Image).RequireRateLimiting("member");
        app.MapPost("/api/stores/subscribe", Subscribe).RequireRateLimiting("member");
        app.MapPost("/api/stores/cancel", Cancel).RequireRateLimiting("member");
        app.MapPost("/api/stores/plan", Plan).RequireRateLimiting("member");
        app.MapPost("/api/identity/start", IdentityStart).RequireRateLimiting("member");
        app.MapPost("/api/identity/refresh", IdentityRefresh).RequireRateLimiting("member");
    }

    /// <summary>A store's logo or banner: a full URL or a site path as it is, otherwise in the public store-images folder ($1).</summary>
    internal static string Picture(string col) =>
        $"case when coalesce(({col}), '') = '' then null when ({col}) ~ '^(https?:|/)' then ({col}) else $1 || '/{ImageFolder}/' || ({col}) end";

    /// <summary>
    /// GET /api/stores: every store on show (paid for and not suspended: the table's own rule, read as the public), newest
    /// first (the first website's getStoresCached()). A minute here and at the edge.
    /// </summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var json = await cache.GetAsync("stores", TimeSpan.FromSeconds(60), () => db.ScalarAsync(Caller.Anon, $"""
            select coalesce(jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name, 'tagline', s.tagline, 'logo_path', s.logo_path,
                'logo_url', {Picture("s.logo_path")}, 'colour', s.colour, 'suburb', s.suburb, 'state', s.state, 'licence', s.licence) order by s.created_at desc), '[]')::text
              from (select * from stores order by created_at desc limit 500) s
            """, [site.Value.PhotoBase]));
        Edge.Public(ctx, 60, 300);
        return Edge.Json(json ?? "[]");
    }

    /// <summary>
    /// GET /api/stores/{slug}: a store's page (store_page(): its branding and words, its record) and what it has live as
    /// cards, best placed first, with the fees for their prices, its top picks (migration 108) as cards in its own order,
    /// and its other locations (migration 109: the stores on show it's linked with, by name, each with its logo's address),
    /// and its pin on the map with the pictures' addresses (migration 166: store.map, null without a pin).
    /// Not found unless it's on show. A minute here and at the edge.
    /// </summary>
    internal static async Task<IResult> Page(string slug, HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site, StoreMaps maps, SearchService search)
    {
        var key = Stores.Lower(Js.Trim(slug));
        var json = key.Length is < 3 or > 40 ? null : await cache.GetBytesAsync($"store:{key}", TimeSpan.FromSeconds(60), async () => await WholeAsync(await db.ScalarAsync(Caller.Anon, $"""
            select case when x.p is null then null else (x.p || jsonb_build_object(
                'store', (x.p->'store') || jsonb_build_object('logo_url', {Picture("x.p->'store'->>'logo_path'")}, 'banner_url', {Picture("x.p->'store'->>'banner_path'")},
                  'promos', coalesce((select jsonb_agg(e || jsonb_build_object('url', {Picture("e->>'path'")})) from jsonb_array_elements(x.p->'store'->'promos') e), '[]')),
                -- what's for sale and its top picks, by their numbers (WholeAsync() puts the cards in)
                '_lots', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at)
                  from (select v.id, v.promo_rank, v.ends_at from unnest(array(select (jsonb_array_elements_text(x.p->'listings'))::bigint)) t(id) join live_lots v on v.id = t.id
                         order by v.promo_rank desc, v.ends_at limit 96) l), '[]'),
                '_picks', coalesce((select jsonb_agg(l.id order by t.n)
                  from jsonb_array_elements_text(coalesce(x.p->'top_picks', '[]')) with ordinality t(id, n)
                  join live_lots l on l.id = t.id::bigint), '[]'),
                'locations', coalesce((select jsonb_agg(e || jsonb_build_object('logo_url', {Picture("e->>'logo_path'")}) order by n)
                  from jsonb_array_elements(coalesce(x.p->'locations', '[]')) with ordinality o(e, n)), '[]')))::text end
              from (select store_page($2) p) x
            """, [site.Value.PhotoBase, key]), key, db, cache, maps, search));
        if (json is null)
        {
            ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=30";
            return Results.Json(new { error = "Not found" }, statusCode: 404);
        }
        Edge.Public(ctx, 60, 300);
        return Edge.Json(json);
    }

    /// <summary>The rest of a store's page: its pin on the map, the cards of what it has for sale and its top picks, and the fees.</summary>
    private static async Task<byte[]?> WholeAsync(string? json, string slug, Db db, PublicCache cache, StoreMaps maps, SearchService search)
    {
        if (json is null) return null;
        var body = JsonNode.Parse(json)!.AsObject();
        if (body["store"] is JsonObject s) s["map"] = await maps.ShownAsync(slug, s["lat"], s["lng"]);
        long[] Taken(string name)
        {
            var ids = (body[name] as JsonArray ?? []).Select((x) => (long)x!).ToArray();
            body.Remove(name);
            return ids;
        }
        var (lots, picks) = (Taken("_lots"), Taken("_picks"));
        return new JsonParts(body.ToJsonString())
            .Add("lots", await search.CardsAsync(lots))
            .Add("picks", await search.CardsAsync(picks))
            .Add("fees", await PublicEndpoints.FeesAsync(db, cache)).Done();
    }

    /// <summary>
    /// GET /api/account/store: the member's own store to set up (the first website's /account/store): the store (draft or
    /// not), what only they see of it (the licence they gave, when it was checked, a cancellation, our note), the last 24
    /// payments, what a store costs and whether the setup is still due, what a store needs of them (a business's name
    /// and ABN, their ID checked), and whether there's a map to put its pin on (maps).
    /// </summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db, IOptions<SiteOptions> site, StoreMaps maps)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var json = await db.ScalarAsync(who, $"""
            select jsonb_build_object(
              'store', (select to_jsonb(s) - 'owner_id' || jsonb_build_object('logo_url', {Picture("s.logo_path")}, 'banner_url', {Picture("s.banner_path")},
                  'promos', coalesce((select jsonb_agg(e || jsonb_build_object('url', {Picture("e->>'path'")})) from jsonb_array_elements(s.promos) e), '[]'),
                  'live', store_live(s)) from stores s where s.owner_id = (select auth.uid())),
              'private', (select jsonb_build_object('dealer_licence', p.dealer_licence, 'dealer_licence_state', p.dealer_licence_state,
                  'licence_checked_at', p.licence_checked_at, 'cancel_at', p.cancel_at, 'note', p.note, 'declined_why', p.declined_why,
                  'plan', p.plan, 'listing_limit', p.listing_limit, 'next_plan', p.next_plan, 'next_limit', p.next_limit, 'next_from', p.next_from,
                  'cleared', p.licence_checked_at is not null or p.dealer_ok_at is not null, 'billing', p.billing)
                  from store_private p join stores s on s.id = p.store_id where s.owner_id = (select auth.uid())),
              'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'setup', x.setup, 'period_start', x.period_start,
                  'period_end', x.period_end, 'paid_at', x.paid_at, 'status', x.status, 'plan', x.plan, 'listing_limit', x.listing_limit, 'part', x.part,
                  -- on the business's account (migration 82): its tax invoice is the month's, once it's issued
                  'account', coalesce(x.stripe_invoice like 'account:%', false), 'invoice', billing_invoice_of(x.stripe_invoice))
                  order by x.paid_at desc)
                  from (select y.* from store_payments y join stores s on s.id = y.store_id where s.owner_id = (select auth.uid()) order by y.paid_at desc limit 24) x), '[]'),
              'setup_due', not exists (select 1 from store_payments y join stores s on s.id = y.store_id where s.owner_id = (select auth.uid())),
              'business', (select jsonb_build_object('company_name', company_name, 'abn', abn, 'id_status', id_status, 'first_name', first_name,
                  'last_name', last_name, 'details_done', details_done) from profiles where id = (select auth.uid())),
              'prices', (select jsonb_build_object('store_price', value->'store_price', 'store_setup', value->'store_setup',
                  'dealer_packages', value->'dealer_packages', 'dealer_limits', value->'dealer_limits') from settings where key = 'selling'))::text
            """, [site.Value.PhotoBase]);
        var body = JsonNode.Parse(json ?? "{}")!.AsObject();
        var prices = body["prices"] as JsonObject;
        body["price"] = Stores.StorePrice(prices);
        body["setup"] = Stores.StoreSetup(prices);
        // dealer packages (migration 75): each level's price a listing, the fewest and most listings, and how many the
        // package covers now
        var used = await db.ScalarAsync(Caller.Service, "select dealer_used($1)", [who.UserId!.Value]);
        body["dealer"] = new JsonObject
        {
            ["packages"] = prices?["dealer_packages"]?.DeepClone(), ["limits"] = prices?["dealer_limits"]?.DeepClone(),
            ["used"] = int.TryParse(used, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0,
        };
        body.Remove("prices");
        body["maps"] = await maps.ReadyAsync();
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>
    /// POST /api/stores/plan { plan, limit, dry }: the plan a store pays for (migration 75): the store on its own, or a
    /// dealer package's level and how many listings it covers at once. dry: what it would do and cost, changing nothing.
    /// </summary>
    internal static async Task<IResult> Plan(HttpContext ctx, Db db, Limits limits, StoreBilling billing, PublicCache cache, ILogger<StoreBilling> log)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var plan = Js.String(b["plan"]);
        if (!Dealers.IsPlan(plan)) return Members.Fail(ErrorWords.Friendly("plan_unknown").Text);
        var limitNumber = Js.Number(b["limit"]);
        int? limit = plan == "store" ? null : double.IsFinite(limitNumber) && limitNumber == Math.Floor(limitNumber) && limitNumber is >= 0 and <= 100000 ? (int)limitNumber : -1;
        var dry = b.Truthy("dry");
        if (!await limits.AllowAsync($"store-plan:{who.UserId}", dry ? 120 : 20, 3600)) return Members.Fail("Too many changes. Try again in a while.", 429);
        try
        {
            var (result, error) = await billing.ChangeAsync(who, plan, limit, dry);
            if (error is not null) return Members.Fail(error);
            if (!dry) await ForgetAsync(db, cache, who.UserId!.Value);
            return Edge.Json(result!.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, log));
        }
    }

    private static bool IsText(JsonNode? v, out string text)
    {
        text = v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : "";
        return v is JsonValue t && t.GetValueKind() == JsonValueKind.String;
    }

    /// <summary>POST the store's details: checked here and again by store_save(), which decides who may have a store.</summary>
    /// <summary>A store has changed (saved, or put live): this server shows it straight away (the others within a minute).</summary>
    private static async Task ForgetAsync(Db db, PublicCache cache, Guid owner)
    {
        cache.Forget("stores");
        cache.Forget("store-names");
        cache.Forget("dealers-index");
        if (await db.ScalarAsync(Caller.Service, "select slug from stores where owner_id = $1", [owner]) is { } slug) cache.Forget($"store:{slug}");
    }

    private static readonly string[] AddressFields = ["street", "postcode"];

    internal static async Task<IResult> Save(HttpContext ctx, Db db, Limits limits, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store:{who.UserId}", 30, 3600)) return Members.Fail("Too many changes. Try again in a while.", 429);
        if (Stores.StoreProblem(b.Root) is { } problem) return Members.Fail(problem);
        var clean = new JsonObject
        {
            ["slug"] = Stores.Lower(Js.Trim(Js.String(b["slug"]))), ["name"] = Js.Trim(Js.String(b["name"])),
            ["tagline"] = b["tagline"]?.DeepClone(), ["about"] = b["about"]?.DeepClone(), ["colour"] = b["colour"]?.DeepClone(),
            ["phone"] = b["phone"]?.DeepClone(), ["website"] = b["website"]?.DeepClone(), ["suburb"] = b["suburb"]?.DeepClone(), ["state"] = b["state"]?.DeepClone(),
            ["dealer_licence"] = b["dealer_licence"]?.DeepClone(), ["dealer_licence_state"] = b["dealer_licence_state"]?.DeepClone(),
        };
        // its street address and postcode (migration 110), when they're sent: a form that doesn't send them keeps them
        foreach (var k in AddressFields) if (b.Has(k)) clean[k] = b[k]?.DeepClone();
        // its pin on the map (migration 166), when it's sent: null takes it off, and left out it stays with the same address
        if (b.Has("pin")) clean["pin"] = b["pin"]?.DeepClone();
        // the store's own pages and banners, when they come as lists (store_save() keeps them as they are otherwise, and
        // takes only banners from the owner's own uploads)
        if (b["pages"] is JsonArray pages) clean["pages"] = pages.DeepClone();
        if (b["promos"] is JsonArray promos) clean["promos"] = promos.DeepClone();
        // the monthly stats email (migration 67), when it's said
        if (b["stats_email"] is JsonValue stats && stats.GetValueKind() is JsonValueKind.True or JsonValueKind.False) clean["stats_email"] = stats.GetValueKind() == JsonValueKind.True;
        // pictures only from our own upload (the path it gave back), or none
        var mine = $"{who.UserId}/";
        foreach (var k in Pictures)
        {
            if (!b.Has(k)) continue;
            var isText = IsText(b[k], out var v);
            if (b[k] is null || (isText && v.Length == 0)) clean[k] = "";
            else if (isText && v.StartsWith(mine, StringComparison.Ordinal) && PictureName().IsMatch(v[mine.Length..])) clean[k] = v;
        }
        try
        {
            var id = await db.ScalarAsync(who, "select store_save(p => $1)::text", [Db.Json(clean.ToJsonString())]);
            await ForgetAsync(db, cache, who.UserId!.Value);
            return Edge.Json($"{{\"ok\":true,\"id\":{id ?? "null"}}}");
        }
        catch (PostgresException e)
        {
            return Members.Fail(e, Stores.StoreError(e.MessageText));
        }
    }

    /// <summary>
    /// POST (form data: kind "logo", "banner" or "promo", file): a JPEG, PNG or WebP of 1 MB or less, the right size for
    /// its place (a promo is one of the banners that take turns above the store's listings, migration 66), everything but
    /// the picture removed, stored under a new name. The store is saved separately with the path.
    /// </summary>
    internal static async Task<IResult> Image(HttpContext ctx, Limits limits, IMediaStore media, Outside outside)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store-image:{who.UserId}", 30, 3600)) return Members.Fail("Too many uploads. Try again in a while.", 429);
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
        var kind = form is not null && form.TryGetValue("kind", out var k) ? k.FirstOrDefault() ?? "" : "";
        var file = form?.Files.GetFile("file");
        if (kind is not ("logo" or "banner" or "promo") || file is null) return Members.Fail("Choose an image.");
        if (file.Length > MaxImageBytes) return Members.Fail("The image must be 1 MB or less. Save it smaller, or as a JPEG or WebP.");
        byte[] bytes;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            bytes = ms.ToArray();
        }
        var info = Stores.ImageInfo(bytes);
        if (info is null || info.Kind == "gif") return Members.Fail("Use a JPEG, PNG or WebP image.");
        if (kind == "logo" && (info.Width < 120 || info.Height < 120)) return Members.Fail("The logo needs to be at least 120 × 120.");
        if (kind == "banner" && (info.Width < 960 || info.Width < info.Height * 2))
            return Members.Fail("The banner needs to be wide: at least 960 pixels across, and twice as wide as it is tall.");
        if (kind == "promo" && !Stores.PromoSizeOk(info.Width, info.Height)) return Members.Fail(Stores.ServerWords("promoSize"));
        if (ImageMetadata.Strip(bytes) is not { } clean) return Members.Fail("We couldn't read that image. Save it again and try again.");
        var path = $"{who.UserId}/{kind}-{Guid.NewGuid()}.{Stores.ImageExt(info.Kind)}";
        if (!await media.PutAsync(ImageFolder, path, clean.Bytes, Stores.ImageMime(info.Kind), YearSeconds)) return Members.Fail(outside.Said("photos") ?? "Couldn't store the image. Please try again.");
        return Results.Json(new { ok = true, path, width = info.Width, height = info.Height });
    }

    /// <summary>POST {} starts paying by the month (Stripe's page, or test mode); POST { sessionId } confirms it on the way back.</summary>
    internal static async Task<IResult> Subscribe(HttpContext ctx, Db db, Limits limits, StoreBilling billing, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store-pay:{who.UserId}", 20, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        if (b.Truthy("sessionId"))
        {
            var ok = await billing.ConfirmAsync(Js.String(b["sessionId"]), who.UserId!.Value);
            await ForgetAsync(db, cache, who.UserId!.Value);
            return Results.Json(new { ok });
        }
        var r = await billing.StartAsync(who.UserId!.Value, await who.EmailAsync(db));
        if (r.Error is not null) return Members.Fail(r.Error);
        if (r.Url is not null) return Results.Json(new { url = r.Url });
        await ForgetAsync(db, cache, who.UserId!.Value);
        return Results.Json(new { live = true });
    }

    /// <summary>The owner stops paying: it stays up until the end of the month paid for.</summary>
    internal static async Task<IResult> Cancel(HttpContext ctx, StoreBilling billing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var (until, error) = await billing.CancelAsync(who.UserId!.Value);
        return error is not null ? Members.Fail(error) : Results.Json(new { ok = true, until });
    }

    /// <summary>
    /// POST { returnTo? }: starts an ID check on Stripe's page (or, in test mode without Stripe, passes it). A flood of
    /// them is a sign of someone testing stolen documents, and each costs money: six a day.
    /// </summary>
    internal static async Task<IResult> IdentityStart(HttpContext ctx, Db db, Limits limits, IPayments payments, Outside outside, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var back = IsText(b["returnTo"], out var to) && to.StartsWith('/') && !to.StartsWith("//", StringComparison.Ordinal) ? to : "/join?step=5&identity=return";
        if (ctx.Member() is not { } who || JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null") is not JsonObject profile) return Members.SignInFirst();
        if (!Js.Truthy(profile["details_done"])) return Members.Fail("Add your details first.");
        // (a try while Stripe isn't answering isn't one of their six)
        if (outside.Down("stripe")) return Members.Fail(OutsideWords.Said("identity"));
        if (!await limits.AllowAsync($"identity:{who.UserId}", 6, 86400)) return Members.Fail("Too many ID checks today. Try again tomorrow, or call us.", 429);
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return Members.Fail("ID checks aren't set up yet.");
            await db.ScalarAsync(Caller.Service, "update profiles set id_status = 'verified' where id = $1", [who.UserId]);
            return Results.Json(new { test = true });
        }
        var email = string.IsNullOrEmpty(who.Email) ? (Js.Truthy(profile["email"]) ? Js.String(profile["email"]) : "") : who.Email;
        IdentityStart s;
        try
        {
            s = await payments.IdentityStartAsync(email, who.UserId!.Value, $"{site.Value.SiteUrl}{back}");
        }
        catch (StripeNoAnswerException)
        {
            return Members.Fail(OutsideWords.Said("identity"));
        }
        await db.ScalarAsync(Caller.Service, "update profiles set id_status = 'pending', id_session_id = $2 where id = $1", [who.UserId, s.Id]);
        return Results.Json(new { url = s.Url });
    }

    /// <summary>POST: the ID check's result now (read from Stripe), or what's on the member's account.</summary>
    internal static async Task<IResult> IdentityRefresh(HttpContext ctx, Db db, IPayments payments)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who || JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null") is not JsonObject profile) return Members.SignInFirst();
        var kept = profile["id_status"]?.DeepClone();
        var status = Js.Truthy(profile["id_session_id"]) ? await StripeWebhook.SyncIdentityAsync(db, payments, ctx.RequestServices.GetRequiredService<Security.Vault>(), Js.String(profile["id_session_id"])) : null;
        return Results.Json(new JsonObject { ["status"] = string.IsNullOrEmpty(status) ? kept : status });
    }

    [GeneratedRegex(@"^(logo|banner)-[0-9a-f-]{36}\.(jpg|png|webp)\z")] private static partial Regex PictureName();
}
