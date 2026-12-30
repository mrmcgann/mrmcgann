using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// What anyone can read: the home page's rows, search, a listing and its live price. The same answers (and JSON shapes)
/// the first website's /api routes gave, so the website and both apps move across without changing what they read.
/// Each is cached for a few seconds here and at the edge (Fastly), and read as the public (role anon), so the
/// database's own rules decide what's public.
/// </summary>
public static class PublicEndpoints
{
    public const int PageSize = 48;

    // mobile checks by SMS need all three (Twilio Verify)
    private static readonly string[] TwilioVerify = ["Twilio:AccountSid", "Twilio:AuthToken", "Twilio:VerifyServiceSid"];

    /// <summary>A photo's address: a full URL or a site path as it is, otherwise in the public photo store ($1).</summary>
    internal static string Photo(string col) => $"case when {col} is null then null when {col} ~ '^(https?:|/)' then {col} else $1 || '/lot-photos/' || {col} end";

    /// <summary>
    /// A listing for a card: the listing, its cover photo's address, its subtitle as buyers see it (its own, else its
    /// business's standard one while its store is on show: <c>lot_subtitle()</c>, migration 86), whether it shows a
    /// 360° spin (the 360° tag: <c>lot_spin_shown()</c>, migration 88), and its business's store while it's on show: its
    /// name and logo, under the listing on its card, as the reference site's dealer logo "appears under your vehicles on the search
    /// cards" (<c>store</c>, null otherwise). Never who's in front or who won: an account number is the same on every listing, so
    /// anyone could follow somebody's bids from one to the next. They're the made-up names the bid history has for them there
    /// (<c>lot_live_doc()</c>, and <c>lot_names()</c> in a member's own lists: migration 177).
    /// </summary>
    internal static string Card(string alias) =>
        $"(to_jsonb({alias}) - '{{ordinality,leader_id,winner_id}}'::text[] || jsonb_build_object('cover_url', {Photo(alias + ".cover_path")}, 'subtitle', lot_subtitle({alias}.subtitle, {alias}.seller_id), " +
        $"'spin', lot_spin_shown({alias}.id, {alias}.seller_id), " +
        $"'store', (select jsonb_build_object('name', st.name, 'logo_url', {StoreEndpoints.Picture("st.logo_path")}) from stores st " +
        $"where st.owner_id = {alias}.seller_id and store_live(st))))";

    /// <summary>What a card in a list needs of a listing (CARD_FIELDS in src/lib/cardFields.ts, through shared.json "listCards").</summary>
    private static readonly string[] CardFields = LoadCardFields();

    private static string[] LoadCardFields()
    {
        using var stream = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)?["listCards"]?["fields"] is JsonArray a ? [.. a.Select((x) => (string)x!).Where((x) => x != "subtitle")]
            : throw new InvalidOperationException("shared.json has no listCards: run api/tools/export-shared.mjs");
    }

    /// <summary>
    /// A listing's card in a list (search, the home page, a store's page, "Other listings you might like"): only what a card
    /// shows, a third of what the whole listing is, with what <see cref="Card"/> adds to it; and on a live Premium listing its next
    /// two photos (<c>more</c>), for the larger card with three photos that the reference site gives Premium in search. Usually
    /// from <see cref="ListCards"/>, which keeps them. Its own page, Compare, the watchlist and My listings get the whole listing.
    /// </summary>
    internal static string ListCard(string alias) =>
        $"(select to_jsonb(c) from (select {string.Join(", ", CardFields.Select((f) => $"{alias}.{f}"))}, lot_subtitle({alias}.subtitle, {alias}.seller_id) subtitle, " +
        $"{Photo(alias + ".cover_path")} cover_url, lot_spin_shown({alias}.id, {alias}.seller_id) spin, " +
        $"(select jsonb_build_object('name', st.name, 'logo_url', {StoreEndpoints.Picture("st.logo_path")}) from stores st where st.owner_id = {alias}.seller_id and store_live(st)) store, " +
        $"case when {alias}.status = 'live' and {alias}.package = 'premium' then " +
        $"(select coalesce(jsonb_agg({Photo("p.path")} order by p.sort, p.created_at), '[]'::jsonb) from (select path, sort, created_at " +
        $"from lot_photos where lot_id = {alias}.id and path is distinct from {alias}.cover_path order by sort, created_at limit 2) p) end more) c)";

    /// <summary>A 360° spin's pictures' addresses, in order (migration 88): spins/&lt;key&gt;/00.jpg … in the public photo store ($1).</summary>
    internal static string SpinUrls(string key, string frames) =>
        $"(select jsonb_agg($1 || '/lot-photos/spins/' || ({key}) || '/' || lpad(g::text, 2, '0') || '.jpg' order by g) from generate_series(0, ({frames})::int - 1) g)";

    /// <summary>A 360° photo of the inside's picture's address (migration 136): insides/&lt;key&gt;/large.jpg or small.jpg in the public photo store ($1).</summary>
    internal static string InsideUrl(string key, string which) => $"($1 || '/lot-photos/insides/' || ({key}) || '/{which}.jpg')";

    public static void MapPublicEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/home", Home);
        app.MapGet("/api/lots/search", SearchLots);
        app.MapGet("/api/lots/search/read", ReadSearch);
        app.MapGet("/api/lots/search/suggest", SuggestSearch);
        app.MapGet("/api/lots/{id:long}", Lot);
        app.MapGet("/api/lots/{id:long}/live", Live);
        app.MapGet("/api/lots/live", LiveEndpoints.Look);
        app.MapGet("/api/lots/{id:long}/history", History);
        app.MapGet("/api/lots/facets", Facets);
        app.MapGet("/api/lots/cards", Cards);
        app.MapPost("/api/lots/{id:long}/view", View);
        app.MapGet("/api/app/config", AppSettings);
        app.MapGet("/api/sitemap", Sitemap);
    }

    /// <summary>How many days a sold listing stays in the sitemap (SOLD_WINDOW_DAYS, through shared.json "sitemap").</summary>
    private static readonly int SitemapSoldDays = LoadSoldDays();

    private static int LoadSoldDays()
    {
        using var stream = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (int?)JsonNode.Parse(stream)?["sitemap"]?["soldDays"] ?? throw new InvalidOperationException("shared.json has no sitemap: run api/tools/export-shared.mjs");
    }

    /// <summary>
    /// GET /api/sitemap: what the sitemap lists (sitemap_rows(), migration 58): every listing that's open or sold in the
    /// last SOLD_WINDOW_DAYS, and every live store; and since migration 168 our own articles and the showroom's models
    /// (articles_sitemap(), new_cars_sitemap()). The new website's server turns it into /sitemap.xml with the website's
    /// own rules (src/lib/sitemap.ts). Read as the public, kept here and at the edge for 10 minutes.
    /// </summary>
    internal static async Task<IResult> Sitemap(HttpContext ctx, Db db, PublicCache cache)
    {
        var json = await cache.GetAsync("sitemap", TimeSpan.FromMinutes(10), async () =>
        {
            var rows = await db.ScalarAsync(Caller.Anon, "select sitemap_rows($1::int)::text", [SitemapSoldDays]);
            var read = await db.ScalarAsync(Caller.Service, "select jsonb_build_object('reading', articles_sitemap(), 'showroom', new_cars_sitemap())::text");
            if (JsonNode.Parse(rows ?? "null") is not JsonObject all || JsonNode.Parse(read ?? "null") is not JsonObject more) return rows;
            foreach (var (k, v) in more) all[k] = v?.DeepClone();
            return all.ToJsonString();
        });
        Edge.Public(ctx, 600, 3600);
        return Edge.Json(json ?? """{"listings":[],"stores":[]}""");
    }

    internal static async Task<string> FeesAsync(Db db, PublicCache cache) =>
        await cache.GetAsync("fees", TimeSpan.FromMinutes(5), () => db.ScalarAsync(Caller.Service, "select platform_fees()::text")) ?? "{}";

    /// <summary>The home page: closing soonest, just listed, the paid home page spots, and how many are live in each category.</summary>
    internal static async Task<IResult> Home(HttpContext ctx, PublicCache cache, SearchService search)
    {
        var json = await cache.GetBytesAsync("home", TimeSpan.FromSeconds(15), async () =>
        {
            var (soon, late, paid) = await search.HomeAsync();
            // the paid spots take turns, hour by hour
            var turn = paid.Length == 0 ? 0 : (int)(DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 3600 % paid.Length);
            var ending = await search.CardsAsync(soon);
            var facets = JsonNode.Parse(await FacetsAsync(search, cache, new SortedDictionary<string, string>(StringComparer.Ordinal)) ?? "{}"u8.ToArray()) as JsonObject;
            return new JsonParts()
                .Add("ending", ending)
                .Add("featured", ending.Count > 0 ? ending[0] : null)
                .Add("fresh", await search.CardsAsync(late))
                .Add("promoted", await search.CardsAsync([.. paid.Skip(turn).Concat(paid.Take(turn)).Take(8)]))
                .Add("cats", facets?["cats"]?.ToJsonString() ?? "{}")
                .Add("cheap", facets?["cheap"]?.ToJsonString() ?? "0")
                .Add("total", facets?["total"]?.ToJsonString() ?? "0")
                .Add("live", "[]").Done();
        });
        Edge.Public(ctx, 15, 60);
        return Edge.Json(json);
    }

    /// <summary>
    /// What someone typed, read the way the website's search bar reads it (parseQuery()): the filters ("f"), each in words
    /// ("parts"), and the words it didn't know ("rest"). The apps ask as people type; the same words always read the same,
    /// so Fastly keeps the answer.
    /// </summary>
    // what's been typed, at most 200 characters (never half of one)
    private static string Typed(HttpContext ctx)
    {
        var text = ctx.Request.Query["text"].ToString();
        return text.Length <= 200 ? text : char.IsHighSurrogate(text[199]) ? text[..199] : text[..200];
    }

    internal static async Task<IResult> ReadSearch(HttpContext ctx, PlaceList places)
    {
        var read = Reader.Parse(Typed(ctx), book: await places.GetAsync());
        Edge.Public(ctx, 3600, 86400);
        return Edge.Json(new JsonObject
        {
            ["f"] = new JsonObject(read.F.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value))),
            ["parts"] = new JsonArray([.. read.Parts.Select((x) => (JsonNode?)x)]),
            ["rest"] = read.Rest,
        }.ToJsonString());
    }

    /// <summary>
    /// A search as it was meant: the words typed read into filters (TypedSearch). When nothing's for sale that way but something
    /// is by the words themselves, the words are left as they are: "supreme" is a caravan's make, and a polish.
    /// </summary>
    private static async Task<SortedDictionary<string, string>> MeantAsync(SortedDictionary<string, string> filters, SearchService search, PublicCache cache, PlaceList places)
    {
        if (!filters.ContainsKey("q") || TypedSearch.Read(filters, await places.GetAsync()) is not { } read) return filters;
        return await TotalAsync(search, cache, read) == 0 && await TotalAsync(search, cache, filters) > 0 ? filters : read;
    }

    private static async Task<int> TotalAsync(SearchService search, PublicCache cache, IReadOnlyDictionary<string, string> filters) =>
        await FacetsAsync(search, cache, filters) is { } json && JsonNode.Parse(json)?["total"] is JsonValue n && n.TryGetValue<int>(out var total) ? total : 0;

    /// <summary>
    /// Search: a page of listings (48), whether there's another page, and the counts beside every filter, with the filters as
    /// they were understood: what every screen shows, and asks the next page with.
    /// </summary>
    internal static async Task<IResult> SearchLots(HttpContext ctx, Db db, PublicCache cache, SearchService search, PlaceList places)
    {
        var q = ctx.Request.Query;
        var filters = await MeantAsync(SearchFilters.Clean(FromAddress(q)), search, cache, places);
        var page = Math.Clamp(int.TryParse(q["page"], NumberStyles.None, CultureInfo.InvariantCulture, out var p) ? p : 1, 1, 100);
        var counts = q["facets"] != "0";
        var f = System.Text.Json.JsonSerializer.Serialize(filters);
        // the whole answer's kept as it's sent, so the same search asked again costs nothing to put together
        // (how old results can be when they're seen is counted: SAVED_SEARCH_LIMITS.graceSeconds, unit test savedsearches)
        var json = await cache.GetBytesAsync($"search:{f}:{page}:{(counts ? 1 : 0)}", TimeSpan.FromSeconds(10), async () =>
        {
            var (lots, more) = await search.PageAsync(f, page, PageSize);
            return new JsonParts()
                .Add("lots", lots)
                .Add("hasMore", more)
                .Add("page", page)
                .Add("facets", counts ? await FacetsAsync(search, cache, filters) : null)
                .Add("filters", f)
                .Add("parts", new JsonArray([.. Words.DescribeParts(filters).Select((x) => (JsonNode?)x)]).ToJsonString())
                .Add("heading", System.Text.Json.JsonSerializer.Serialize(Words.SearchHeading(filters)))
                .Add("chips", new JsonArray([.. Words.SearchChips(filters).Select((c) => (JsonNode?)new JsonArray(c.Key, c.Label))]).ToJsonString())
                .Add("fees", await FeesAsync(db, cache)).Done();
        });
        Edge.Public(ctx, 15, 60);
        return Edge.Json(json);
    }

    /// <summary>Everything public about one listing, for its page (the same bundle the apps read).</summary>
    internal static async Task<IResult> Lot(long id, HttpContext ctx, Db db, PublicCache cache, Partners partners, Settings settings, IOptions<SiteOptions> site, StoreMaps maps, SearchService search)
    {
        if (id <= 0) return NotFound(ctx);
        var json = await cache.GetBytesAsync($"lot:{id}", TimeSpan.FromSeconds(15), async () => await WholeAsync(await WithPartnersAsync(await db.ScalarAsync(Caller.Anon, $"""
            select case when l.id is null then null else jsonb_build_object(
              'lot', {Card("l")} || coalesce((select d::jsonb - 'bids' from live_docs(array[l.id]) d), jsonb_build_object()),
              'photos', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('url', {Photo("p.path")}) order by p.sort) from lot_photos p where p.lot_id = l.id), '[]'),
              'flaws', coalesce((select jsonb_agg(to_jsonb(f) || jsonb_build_object('url', {Photo("f.photo_path")}) order by f.sort) from lot_flaws f where f.lot_id = l.id), '[]'),
              'questions', coalesce((select jsonb_agg(jsonb_build_object('question', q.question, 'answer', q.answer, 'answered_at', q.answered_at) order by q.created_at)
                 from (select question, answer, answered_at, created_at from lot_questions where lot_id = l.id and public and status = 'answered' order by created_at limit 50) q), '[]'),
              'watchers', lot_watchers(l.id),
              'videos', coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object('url', case when v.public_path ~ '^https?:' then v.public_path else $2 || '/lot-videos/' || v.public_path end)) from lot_videos_public(l.id) v), '[]'),
              -- its pictures as buyers see them (the blurred ones while its background is blurred: migration 144) and its
              -- hotspots, each with its photo's address and its YouTube video's id
              'spin', (select jsonb_build_object('frames', s.frames, 'width', s.width, 'height', s.height, 'reverse', s.reverse,
                   'urls', {SpinUrls("coalesce(s.blur_key, s.key)::text", "s.frames")},
                   'spots', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'label', h.label, 'note', h.note, 'photo', {Photo("ph.path")},
                       'video', h.video, 'frame', h.frame, 'track', h.track) order by h.id)
                     from lot_spin_spots h left join lot_photos ph on ph.id = h.photo_id where h.lot_id = l.id and h.place = 'outside'), '[]'),
                   'inside', (select jsonb_build_object('url', {InsideUrl("i.key::text", "large")}, 'small', {InsideUrl("i.key::text", "small")}, 'heading', i.heading,
                       'spots', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'label', h.label, 'note', h.note, 'photo', {Photo("ph.path")},
                           'video', h.video, 'yaw', h.yaw::float8, 'pitch', h.pitch::float8) order by h.id)
                         from lot_spin_spots h left join lot_photos ph on ph.id = h.photo_id where h.lot_id = l.id and h.place = 'inside'), '[]'))
                      from lot_spin_insides i where i.lot_id = l.id))
                 from lot_spins s where s.lot_id = l.id and lot_spin_shown(l.id, l.seller_id)),
              'corrections', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at) from (select field, label, before, after, created_at from lot_corrections where lot_id = l.id order by created_at limit 100) c), '[]'),
              'seller', (select case when jsonb_typeof(x.c->'store') = 'object' then jsonb_set(x.c, array['store'], (x.c->'store')
                    || jsonb_build_object('logo_url', {StoreEndpoints.Picture("x.c->'store'->>'logo_path'")})
                    || case when (x.c->'store'->>'branded')::boolean then jsonb_build_object('banner_url', {StoreEndpoints.Picture("x.c->'store'->>'banner_path'")},
                         'promos', coalesce((select jsonb_agg(e || jsonb_build_object('url', {StoreEndpoints.Picture("e->>'path'")}))
                           from jsonb_array_elements(coalesce(x.c->'store'->'promos', '[]'::jsonb)) e), '[]'::jsonb)) else jsonb_build_object() end)
                  else x.c end from (select lot_seller_card(l.id) c) x),
              -- the seller's other listings (their numbers: WholeAsync() puts the cards in)
              '_more', case when exists (select 1 from stores st where st.owner_id = l.seller_id and store_live(st)) then coalesce((select jsonb_agg(m.id order by m.promo_rank desc, m.ends_at)
                  from (select id, promo_rank, ends_at from live_lots where seller_id = l.seller_id and id <> l.id and direct order by promo_rank desc, ends_at limit 4) m), '[]') else '[]' end,
              'history', coalesce((select jsonb_agg(jsonb_build_object('amount', h.amount, 'created_at', h.created_at, 'bidder_tag', h.bidder_tag, 'bidder_mask', h.bidder_mask, 'is_auto', h.is_auto)) from bid_history(l.id, 10) h), '[]'),
              'relist', (select jsonb_build_object('id', r.id, 'sale', null) from lots r where l.status in ('passed', 'cancelled') and r.relisted_from = l.id and r.status in ('live', 'scheduled') order by r.id desc limit 1),
              'delivery', lot_delivery_choices(l),
              -- a vehicle's background check (migration 157), as buyers see it: null for anything else
              'background', lot_background(l.id),
              -- a vehicle history report to buy for it (migration 160): its price while they're for sale and it gives what to
              -- look up, else null
              'report', lot_report(l.id),
              -- a car's safety and fuel ratings (migration 158): null for anything else
              'ratings', lot_ratings(l.id),
              -- its business's special offer and finance offer (migration 163), as figures: ListingOffers.Shown() says them
              'offers', lot_listing_offers_shown(l.id),
              'consultant', null, 'depot', null, 'sale', null, 'finance', null, 'inspector', null, 'insurers', false, 'warranty', false, 'transporter', null)::text end
            from (select 1) one left join lots l on l.id = $3 and l.status not in ('draft', 'scheduled', 'cancelled')
            """, [site.Value.PhotoBase, site.Value.VideoBase, id]), id, db, partners, settings, site.Value.PhotoBase), id, db, cache, maps, search));
        if (json is null) return NotFound(ctx);
        Edge.Public(ctx, 15, 60);
        return Edge.Json(json);
    }

    /// <summary>
    /// The rest of a listing's page: the fees, where its business is on the map (migration 166; null without a pin), the
    /// seller's other listings, and others like it (migration 134: the same make and model first, then the same make, kind, year
    /// and price, never the seller's own).
    /// </summary>
    private static async Task<byte[]?> WholeAsync(JsonObject? body, long id, Db db, PublicCache cache, StoreMaps maps, SearchService search)
    {
        if (body is null) return null;
        if (body["seller"] is JsonObject seller && seller["store"] is JsonObject store)
            store["map"] = await maps.ShownAsync((store["slug"] as JsonValue)?.GetValue<string>(), store["pin"]?["lat"], store["pin"]?["lng"]);
        var more = (body["_more"] as JsonArray ?? []).Select((x) => (long)x!).ToArray();
        body.Remove("_more");
        // one that isn't for sale any more is asked of the database, once in a while: what it was like doesn't change
        var similar = await search.SimilarAsync(id, SimilarShown) ?? System.Text.Json.JsonSerializer.Deserialize<long[]>(
            await cache.GetAsync($"similar:{id}", TimeSpan.FromMinutes(10), () => db.ScalarAsync(Caller.Anon, "select to_json(lot_similar($1, $2))::text", [id, SimilarShown])) ?? "[]") ?? [];
        return new JsonParts(body.ToJsonString())
            .Add("similar", await search.CardsAsync(similar))
            .Add("more", await search.CardsAsync(more))
            .Add("fees", await FeesAsync(db, cache)).Done();
    }

    /// <summary>How many others like it a listing's page shows (SUGGEST_LIMITS.similar: suggest_limits()).</summary>
    private const int SimilarShown = 8;

    private static readonly string[] OpenStatuses = ["live", "scheduled", "offers", "referred"];

    /// <summary>
    /// A listing's partner parts, as the website's /api/lots/[id] gives them: the lender-neutral repayment estimate on the
    /// price the buyer pays (an open listing only: Finance.ListingEstimate), the inspection and transport partners taking
    /// enquiries, and whether there are insurers and warranties to compare; and its business's own offers (migration 163), said
    /// and worked out as buyers see them.
    /// </summary>
    private static async Task<JsonObject?> WithPartnersAsync(string? json, long id, Db db, Partners partners, Settings settings, string photoBase)
    {
        if (json is null) return null;
        var body = JsonNode.Parse(json)!.AsObject();
        var lot = body["lot"]!.AsObject();
        var all = await partners.ActiveAsync();
        JsonObject? Kind(string kind, bool leads) => all.OfType<JsonObject>().FirstOrDefault((p) => (string?)p["kind"] == kind && (!leads || Js.Truthy(p["accepts_leads"])));
        static double Or0(JsonNode? n) => Js.Truthy(n) ? Js.Number(n) : 0;
        JsonObject? estimate = null;
        if (OpenStatuses.Contains((string?)lot["status"]))
        {
            var price = Js.Truthy(lot["buy_now_price"]) ? Js.Number(lot["buy_now_price"]) : Math.Max(Or0(lot["current_bid"]), Or0(lot["start_price"]));
            var allIn = price != 0 && !double.IsNaN(price)
                ? Js.StringToNumber(await db.ScalarAsync(Caller.Service, "select (lot_price_breakdown($1, $2::numeric)->>'total')", [id, price]) ?? "0") : 0;
            estimate = Finance.ListingEstimate(allIn, all, await settings.GetAsync("finance") as JsonObject, Js.Truthy(lot["buy_now_price"]));
            // on an asking price (migration 64), the price it's worked out on is the asking price
            if (estimate is not null) estimate["asking"] = (string?)lot["method"] == "classified";
        }
        body["finance"] = estimate;
        body["offers"] = ListingOffers.Shown(body["offers"] as JsonObject, (path) => $"{photoBase}/{StoreEndpoints.ImageFolder}/{path}");
        body["inspector"] = Kind("inspection", true)?.DeepClone();
        // somebody to book an inspection of it with (migration 160): an open listing of a kind and in a state one of them covers
        body["inspect"] = (string?)lot["status"] == "live" && PartnerWords.For(all, "inspection", (string?)lot["state"], (string?)lot["category"]).Any();
        body["insurers"] = Kind("insurance", false) is not null;
        body["warranty"] = Kind("warranty", false) is not null;
        body["transporter"] = Kind("transport", true)?.DeepClone();
        return body;
    }

    /// <summary>
    /// One listing's live price and its last ten bids (<c>lot_live_doc()</c>), for whoever isn't being told of them as they change
    /// (<see cref="LiveEndpoints"/>): edge-cached for a second, so thousands watching it cost one read a second. <c>rev</c> goes up
    /// by one each time any of it changes (migrations 152 and 177), so a screen can tell an older copy from the one it has. The time
    /// is this server's as it's sent, never when the price was read: with the database away the last price is given (nobody
    /// can bid, so it's still the price), and every countdown would go back to when that was.
    /// </summary>
    internal static async Task<IResult> Live(long id, HttpContext ctx, Db db, PublicCache cache)
    {
        var json = await cache.GetAsync($"live:{id}", TimeSpan.FromSeconds(1), () => db.ScalarAsync(Caller.Anon, "select live_docs(array[$1::bigint])", [id]));
        if (json is null) return NotFound(ctx);
        ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=1";
        ctx.Response.Headers["Surrogate-Control"] = "max-age=1, stale-while-revalidate=2";
        return Edge.Json($"{json[..^1]}, \"server_time\": \"{DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.ffffff'+00:00'", System.Globalization.CultureInfo.InvariantCulture)}\"}}");
    }

    /// <summary>The address's values, a key given twice keeping its last (Object.fromEntries(searchParams), as the website reads them).</summary>
    private static IEnumerable<KeyValuePair<string, string?>> FromAddress(IQueryCollection q) =>
        q.Select((kv) => new KeyValuePair<string, string?>(kv.Key, kv.Value.LastOrDefault()));

    /// <summary>The counts beside every filter. They don't depend on the order, so one entry serves every order.</summary>
    internal static Task<byte[]?> FacetsAsync(SearchService search, PublicCache cache, IReadOnlyDictionary<string, string> filters)
    {
        var key = System.Text.Json.JsonSerializer.Serialize(filters.Where((kv) => kv.Key != "sort").ToDictionary());
        return cache.GetBytesAsync($"facets:{key}", TimeSpan.FromSeconds(30), () => search.FacetsAsync(key));
    }

    /// <summary>A listing's last ten bids, by made-up bidder names (bid_history()); kept for two seconds.</summary>
    internal static async Task<IResult> History(long id, HttpContext ctx, Db db, PublicCache cache)
    {
        var json = await cache.GetAsync($"history:{id}", TimeSpan.FromSeconds(2), () => db.ScalarAsync(Caller.Anon, """
            select coalesce(jsonb_agg(jsonb_build_object('amount', h.amount, 'created_at', h.created_at, 'bidder_tag', h.bidder_tag, 'bidder_mask', h.bidder_mask,
                     'is_auto', h.is_auto) order by h.n), '[]')::text
            from bid_history($1, 10) with ordinality h(amount, created_at, bidder_tag, is_me, is_auto, bidder_mask, n)
            """, [id]));
        Edge.Public(ctx, 2, 4);
        return Edge.Json(json ?? "[]");
    }

    /// <summary>
    /// The search bar's suggestions as someone types (suggest() in src/lib/search.ts), with the live counts beside them
    /// (every live listing's, as the website's search bar shows them); kept at the edge as long as the counts are.
    /// </summary>
    internal static async Task<IResult> SuggestSearch(HttpContext ctx, Db db, PublicCache cache, SearchService search, PlaceList places)
    {
        var counts = await FacetsAsync(search, cache, new SortedDictionary<string, string>(StringComparer.Ordinal));
        var facets = counts is null ? null : JsonNode.Parse(counts) as JsonObject;
        // the stores on show by name (migration 66): the search bar suggests them too
        if (facets is not null) facets["stores"] = JsonNode.Parse(await StoreNamesAsync(db, cache));
        var lines = Reader.Suggest(Typed(ctx), facets, book: await places.GetAsync());
        Edge.Public(ctx, 30, 120);
        return Edge.Json(new JsonArray([.. lines.Select((x) => (JsonNode?)x.ToJson())]).ToJsonString());
    }

    /// <summary>
    /// The counts for a search ("Show 1,284 listings"), for the search bar and the home page's search; asked with nothing,
    /// the stores on show by name too (migration 66: the search bar suggests them), as the website's route answers. Words typed
    /// are read as the results read them, so the count is the results'.
    /// </summary>
    internal static async Task<IResult> Facets(HttpContext ctx, Db db, PublicCache cache, SearchService search, PlaceList places)
    {
        var filters = await MeantAsync(SearchFilters.Clean(FromAddress(ctx.Request.Query)), search, cache, places);
        var json = await FacetsAsync(search, cache, filters);
        if (json is not null && ctx.Request.QueryString.Value is null or "" or "?" && JsonNode.Parse(json) is JsonObject all)
        {
            all["stores"] = JsonNode.Parse(await StoreNamesAsync(db, cache));
            json = System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(all);
        }
        Edge.Public(ctx, 30, 120);
        return Edge.Json(json ?? "{}"u8.ToArray());
    }

    /// <summary>store_names(): the stores on show by name, with what each has live, read as the public and kept a minute.</summary>
    internal static async Task<string> StoreNamesAsync(Db db, PublicCache cache) =>
        await cache.GetAsync("store-names", TimeSpan.FromSeconds(60), () => db.ScalarAsync(Caller.Anon, "select store_names()::text")) ?? "[]";

    /// <summary>Up to 12 listings by id, in the order asked ("Recently viewed"), with the fees for their all-in prices.</summary>
    internal static async Task<IResult> Cards(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var ids = (ctx.Request.Query["ids"].FirstOrDefault() ?? "").Split(',').Select((x) => Js.Id(Js.StringToNumber(x)))
            .Where((n) => n > 0).Select((n) => n!.Value).Distinct().Take(12).ToArray();
        if (ids.Length == 0) return Results.Json(new { lots = Array.Empty<object>(), fees = (object?)null });
        var key = string.Join(',', ids);
        var lots = await cache.GetAsync($"cards:{key}", TimeSpan.FromSeconds(30), () => db.ScalarAsync(Caller.Anon,
            $"select coalesce(jsonb_agg({Card("l")} order by array_position($2::bigint[], l.id)), '[]')::text from lots l where l.id = any($2) and l.status not in ('draft', 'cancelled')",
            [site.Value.PhotoBase, ids]));
        Edge.Public(ctx, 30, 120);
        return Edge.Json($"{{\"lots\":{lots ?? "[]"},\"fees\":{await FeesAsync(db, cache)}}}");
    }

    /// <summary>
    /// A view, counted once per visitor per listing per day (the tb_seen cookie, as the website counts them) and at most
    /// 120 an hour from one address. A member logged in has it kept in their Recently viewed every time they look
    /// (migration 122: recent_view_core(), which keeps nothing while their switch is off, and never their own
    /// listing), 600 an hour at most. Always 204: nothing to show. Nothing's written while they wait: this server adds up
    /// what it's counted and writes it together each second (Services/Tally.cs).
    /// </summary>
    internal static async Task<IResult> View(long id, HttpContext ctx, Tally tally)
    {
        if (id > 0 && ctx.Member() is { UserId: { } member } && !RecentLooks.Limited(member.ToString())) await tally.RecentAsync(member, id);
        var seen = (ctx.Request.Cookies["tb_seen"] ?? "").Split('.').Where((s) => s.Length > 0).ToList();
        if (id <= 0 || seen.Contains(id.ToString(CultureInfo.InvariantCulture))) return Results.NoContent();
        await tally.LookAsync(id, Limits.ClientIp(ctx));
        seen.Add(id.ToString(CultureInfo.InvariantCulture));
        ctx.Response.Cookies.Append("tb_seen", string.Join('.', seen.TakeLast(200)), new CookieOptions
        {
            MaxAge = TimeSpan.FromDays(1), HttpOnly = true, SameSite = SameSiteMode.Lax, Path = "/", Secure = ctx.Request.IsHttps,
        });
        return Results.NoContent();
    }

    /// <summary>A member's looks kept in their Recently viewed: 600 an hour, far beyond anyone looking.</summary>
    private static readonly HitCounter RecentLooks = new(600, TimeSpan.FromHours(1));

    /// <summary>
    /// What the apps read at start-up (AppConfig, as src/lib/appConfig.ts): the public settings as the marketplace means
    /// them, the business's details, the status page kept apart from the site once it's set up (the apps keep it, to send
    /// members there when they can't reach us), whether searching with a photo is (register section 82) and writing a
    /// listing's description with Claude (section 92). Apps keep it
    /// for a minute, the edge for five.
    /// </summary>
    internal static async Task<IResult> AppSettings(HttpContext ctx, Settings settings, IOptions<SiteOptions> site, IPayments payments, IConfiguration config,
        StatusSite statusSite, IClaudeChat chat, VehicleState vehicle, ReadingState reading)
    {
        var s = site.Value;
        var on = await vehicle.NowAsync();
        var read = await reading.NowAsync();
        var env = new AppEnv(s.SiteUrl, s.Phone, s.SupportEmail, s.LegalName, s.Abn, s.TestMode,
            Stripe: payments.Ready && !string.IsNullOrEmpty(config["Stripe:PublishableKey"]),
            Sms: TwilioVerify.All((k) => !string.IsNullOrEmpty(config[k])),
            s.IosStoreUrl, s.AndroidStoreUrl,
            Status: statusSite.Ready ? statusSite.Url : null,
            Photo: await PhotoSearchEndpoints.ReadyAsync(chat, settings),
            Describe: await ListingHelpEndpoints.ReadyAsync(chat, settings),
            Background: on.Checks, Owing: on.Owing, Check: on.CheckPrice, Report: on.ReportPrice, Inspections: on.Inspections, Mechanics: on.Mechanics,
            Value: on.Value, ValueShown: on.ValueShown, ValuePlates: on.ValuePlates, Couriers: on.Couriers,
            Reading: read.Reading, Showroom: read.Showroom);
        ctx.Response.Headers.CacheControl = "public, max-age=60, s-maxage=300";
        ctx.Response.Headers["Surrogate-Control"] = "max-age=300, stale-while-revalidate=600, stale-if-error=86400";
        return Edge.Json(AppConfig.Build(await settings.AllAsync(), env).ToJsonString());
    }

    private static IResult NotFound(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=30";
        return Results.Json(new { error = "Not found" }, statusCode: 404);
    }
}
