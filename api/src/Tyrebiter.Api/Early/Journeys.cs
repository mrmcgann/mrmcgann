using System.Collections.Concurrent;
using System.Collections.Frozen;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>
/// What members come here to do, and which of it each address is part of (CLAUDE.md, "Early warning"). Every address the API answers is
/// one of these or named in <see cref="NotPeople"/>: JourneysApiTests says so of a new one.
/// </summary>
public static class JourneyList
{
    // key, name; it's failing; everyone's turned away; nobody has; far fewer; it's slow; what's slow
    public static readonly IReadOnlyList<Journey> All =
    [
        new("visits", "Opening the site", "The site isn't opening", "Nobody can open the site", "Nobody has opened the site", "Far fewer people than usual are on the site", "The site is slow to open", 1_600),
        new("pages", "Pages", "Pages are failing", "Pages aren't being found", "No pages have been opened", "Far fewer pages than usual have been opened", "Pages are slow", 1_600),
        new("files", "The website's own scripts", "Pages can't get their scripts", "", "A page without its scripts looks right, and its buttons do nothing.", "", "", 0, More: true),
        new("blocked", "What browsers wouldn't run", "Browsers are refusing something on our pages", "", "Something's on our pages that isn't ours, or one of our own scripts has broken their rules. Nobody's browser ran it.", "", "", 0, Vital: false, More: true),
        new("crash", "The apps crashing", "An app keeps crashing", "", "It closes by itself while people are using it, or stops answering them.", "", "", 0, More: true),
        new("browse", "Looking round", "Looking round is failing", "Nothing's being found by people looking round", "Nobody has looked round", "Far less looking round than usual", "Looking round is slow", 800),
        new("search", "Searching", "Searches are failing", "Every search is being turned away", "Nobody has searched", "Far fewer searches than usual", "Searching is slow", 400),
        new("listing", "Opening listings", "Listings are failing to open", "Listings aren't being found", "Nobody has opened a listing", "Far fewer listings than usual have been opened", "Listings are slow to open", 400),
        new("bid", "Bidding and buying", "Bids and purchases are failing", "Nobody can bid or buy", "Nobody has bid or bought anything", "Far fewer bids and purchases than usual", "Bidding is slow", 800),
        new("login", "Logging in", "Log-ins are failing", "Nobody can log in", "Nobody has logged in", "Far fewer log-ins than usual", "Logging in is slow", 1_600),
        new("stay", "Staying logged in", "Members can't stay logged in", "Members are being logged out", "Nobody's log-in has been renewed", "Far fewer log-ins than usual have been renewed", "Staying logged in is slow", 800),
        new("join", "Joining", "Joining is failing", "Nobody can join", "Nobody has joined", "Far fewer people than usual have joined", "Joining is slow", 3_200),
        new("code", "Codes to log in and join", "Codes aren't getting through", "Some codes aren't getting through", "sent", "typed in", "", 0, Follows: true),
        new("pay", "Paying us", "Payments to us are failing", "Every payment to us is being turned away", "Nobody has paid us anything", "Far fewer payments to us than usual", "Paying us is slow", 3_200),
        new("paid", "Card payments", "Card payments aren't finishing", "Fewer card payments than usual are finishing", "started", "paid", "", 0, Follows: true),
        new("sell", "Listing something", "Listing something is failing", "Nobody can list anything", "Nobody has worked on a listing", "Far less listing than usual", "Listing something is slow", 3_200),
        new("ask", "Questions, enquiries and chats", "Questions and enquiries are failing", "Every question and enquiry is being turned away", "Nobody has asked a seller anything", "Far fewer questions and enquiries than usual", "Asking a seller something is slow", 1_600),
        new("mine", "Members' own pages", "Members' own pages are failing", "Members can't open their own pages", "No member has opened their own pages", "Far fewer members than usual have opened their own pages", "Members' own pages are slow", 800),
        new("business", "Dealers' tools and software", "Dealers' tools are failing", "Dealers' tools are turning everyone away", "No dealer has used their tools", "Dealers are using their tools far less than usual", "Dealers' tools are slow", 3_200, Vital: false),
        new("team", "Our own team's pages", "Our team's pages are failing", "Our team's pages are turning everyone away", "Nobody on our team has opened a page", "Our team has opened far fewer pages than usual", "Our team's pages are slow", 3_200, Vital: false),
        new("contact", "Writing to us", "More people than usual are writing to us", "", "", "", "", 0, Vital: false, More: true),
    ];

    private static readonly FrozenDictionary<string, Journey> ByKey = All.ToFrozenDictionary((j) => j.Key, StringComparer.Ordinal);

    public static Journey? Of(string? key) => key is not null && ByKey.TryGetValue(key, out var j) ? j : null;

    // the first that fits: how it's asked for (null: any way), what the address starts with, and what it's part of
    private static readonly (string? Method, string Start, string Journey)[] Addresses =
    [
        ("POST", "/api/t", "visits"),
        (null, "/api/bid", "bid"), (null, "/api/buy-now", "bid"), (null, "/api/price-offer", "bid"), (null, "/api/fixed-offer", "bid"), (null, "/api/offer", "bid"),
        ("GET", "/api/lots/search", "search"), (null, "/api/lots/search/photo", "search"), ("GET", "/api/lots/facets", "search"), ("GET", "/api/places", "search"), (null, "/api/places/nearest", "search"),
        (null, "/api/lots/{id:long}/enquiry", "ask"), (null, "/api/lots/{id:long}/phone", "ask"), (null, "/api/lots/{id:long}/me", "mine"), (null, "/api/questions", "ask"), (null, "/api/chats", "ask"), (null, "/api/messages", "mine"), (null, "/api/leads", "ask"),
        (null, "/api/lots", "listing"),
        (null, "/api/auth/signin", "login"), (null, "/api/auth/check", "login"), (null, "/api/auth/passkey", "login"), (null, "/api/auth/callback", "login"), (null, "/api/auth/forgot", "login"),
        (null, "/api/auth/join", "join"), (null, "/api/verify", "join"), (null, "/api/member-name", "join"), (null, "/api/terms", "join"), (null, "/api/profile", "join"),
        (null, "/api/auth/refresh", "stay"), (null, "/api/auth/device", "stay"),
        (null, "/api/auth", "mine"),
        (null, "/api/balance", "pay"), (null, "/api/cards", "pay"), (null, "/api/autopay", "pay"), (null, "/api/listing-fee", "pay"), (null, "/api/services", "pay"), (null, "/api/account/invoicing", "pay"),
        (null, "/api/stores/subscribe", "pay"), (null, "/api/stores/plan", "pay"), (null, "/api/stores/cancel", "pay"), (null, "/api/refunds", "pay"),
        (null, "/api/listings", "sell"), (null, "/api/seller", "sell"), ("GET", "/api/estimate", "sell"),
        (null, "/api/dealer/", "business"), (null, "/api/partner/", "business"), (null, "/api/v1", "business"), (null, "/api/feeds", "business"), (null, "/api/oauth", "business"), (null, "/api/account/api", "business"),
        (null, "/api/account/store", "business"), (null, "/api/stores/image", "business"), ("POST", "/api/stores", "business"), (null, "/api/stores/invoice", "business"), (null, "/api/account/teams", "business"), (null, "/api/account/advertising", "business"),
        (null, "/api/admin", "team"),
        ("POST", "/api/contact", "contact"),
        (null, "/api/me", "mine"), (null, "/api/account", "mine"), (null, "/api/watch", "mine"), (null, "/api/watchlist", "mine"), (null, "/api/purchase", "mine"), (null, "/api/notifications", "mine"), (null, "/api/notify-settings", "mine"), (null, "/api/saved-searches", "mine"),
        (null, "/api/recently-viewed", "mine"), (null, "/api/favourites", "mine"), (null, "/api/suggestions", "mine"), (null, "/api/glance", "mine"), (null, "/api/push", "mine"), (null, "/api/feedback", "mine"), (null, "/api/disputes", "mine"),
        (null, "/api/couriers", "mine"), (null, "/api/identity", "mine"), (null, "/api/unsubscribe", "mine"), (null, "/api/ads/mine", "mine"), (null, "/api/reports", "mine"),
        ("GET", "/api/app/config", "browse"), ("GET", "/api/home", "browse"), ("GET", "/api/stores", "browse"), ("GET", "/api/dealers", "browse"), ("GET", "/api/members", "browse"), ("GET", "/api/articles", "browse"), ("GET", "/api/new-cars", "browse"), ("GET", "/api/value", "browse"), ("POST", "/api/value", "browse"),
        ("GET", "/api/legal", "browse"), ("GET", "/api/mechanics", "browse"), ("GET", "/api/partners", "browse"), ("GET", "/api/status", "browse"), ("GET", "/api/ads", "browse"), (null, "/api/ads/click", "browse"), (null, "/api/ads/report", "browse"), (null, "/go/", "browse"), (null, "/c/", "browse"),
    ];

    /// <summary>What's asked by our own servers and watchers, by other companies, by search engines, or by a page about itself: nobody came here for it.</summary>
    public static readonly IReadOnlyList<string> NotPeople =
    [
        "/healthz", "/api/health", "/api/cron", "/api/watcher", "/api/numbers", "/api/errors", "/api/blocked", "/api/ads/seen", "/api/version", "/api/live", "/api/sitemap", "/api/indexnow-key.txt", "/api/stripe/webhook", "/api/shops/", "/api/oncall/reply", "/api/alarms/cloud",
        "/api/auth/keys", "/openapi", "/api/city",
    ];

    private static readonly ConcurrentDictionary<(string Method, string Pattern), string?> Known = new();

    /// <summary>Which journey an address is part of, by how the API names it ("/api/lots/{id:long}/me"), or null for one nobody came for.</summary>
    public static string? At(string method, string? pattern)
    {
        if (string.IsNullOrEmpty(pattern)) return null;
        if (HttpMethods.IsHead(method)) method = "GET";
        return Known.GetOrAdd((method, pattern[0] == '/' ? pattern : $"/{pattern}"), static (k) =>
        {
            if (NotPeople.Any((n) => Under(k.Pattern, n))) return null;
            foreach (var (how, start, journey) in Addresses)
                if ((how is null || how == k.Method) && Under(k.Pattern, start)) return journey;
            return null;
        });

        static bool Under(string pattern, string start) => pattern.StartsWith(start, StringComparison.Ordinal)
            && (pattern.Length == start.Length || start[^1] == '/' || pattern[start.Length] is '/' or '.' or '-' or 's');
    }
}

/// <summary>
/// Counts what people do here as they do it: each thing asked for, whether it worked, was turned away or failed, and how long it took,
/// apart for the website and each app. Added up here and written every few seconds (journey_save(), migration 180): never who, and never
/// what for.
/// </summary>
public sealed class Journeys(DbPools pools, ILogger<Journeys> log, Cities.InCharge? city = null) : BackgroundService
{
    /// <summary>Where a refusal leaves why (the database's own name for it: Members.Friendly), for the ones that turn everybody away.</summary>
    public const string Why = "tyrebiter.why";
    private const string Fault = "tyrebiter.fault";
    private const string First = "tyrebiter.first", Shut = "tyrebiter.shut";

    /// <summary>Turned away by a door our team's shut (Admin → Alarms): nobody's being told no by anything that's wrong, so it's nobody who came.</summary>
    public static void Held(HttpContext ctx) => ctx.Items[Shut] = true;

    private sealed class Count
    {
        public long Asked, Worked, Refused, Failed, Slow, Crawl, Ms, People;
    }

    private readonly ConcurrentDictionary<(long Minute, string Journey, string Part), Count> counts = new();
    private readonly ConcurrentDictionary<(long Minute, string Journey, string Reason), long> reasons = new();
    private readonly SemaphoreSlim saving = new(1, 1);

    // who it hasn't worked for in the last hour, so each is counted once: in this server's memory only, by a number that means nothing outside it
    private readonly ConcurrentDictionary<(string Journey, int Who), long> hurt = new();

    // whatever's being answered just now, for what's said about it without it to hand
    private static readonly HttpContextAccessor Asked = new();

    /// <summary>A code's been sent, or a card payment started: somebody ought to finish it in a little while.</summary>
    public static void Began(string journey, string part) => Asked.HttpContext?.RequestServices.GetService<Journeys>()?.Started(journey, part, Asked.HttpContext);

    /// <summary>And they have: the code was typed in and was right, the money came.</summary>
    public static void Done(string journey, string part) => Asked.HttpContext?.RequestServices.GetService<Journeys>()?.Finished(journey, part);

    /// <summary>Why somebody's being turned away: the rule's own name (what comes before the colon of what the database said).</summary>
    public static void TurnedAway(string? why)
    {
        if (Asked.HttpContext is not { } ctx || string.IsNullOrEmpty(why)) return;
        var end = 0;
        while (end < why.Length && (char.IsAsciiLetterOrDigit(why[end]) || why[end] == '_')) end++;
        ctx.Items[Why] = end >= 3 && (end == why.Length || why[end] == ':') ? why[..end] : "said in words";
    }

    /// <summary>They're asked for something else first (to show it's them, or a sum for a device we don't know), and the same press comes again by itself: that's the one that's counted.</summary>
    public static void AskedFirst() { if (Asked.HttpContext is { } ctx) ctx.Items[First] = true; }

    /// <summary>It's a fault of ours, or of a company we lean on, however politely they're told: nothing they did, so it isn't them being turned away.</summary>
    public static void Faulty() { if (Asked.HttpContext is { } ctx) ctx.Items[Fault] = true; }

    /// <summary>How an answer's counted: by its number, but that one of ours said politely ("Something went wrong. Please try again.", 400) is ours all the same.</summary>
    internal static int StatusOf(HttpContext ctx) => ctx.Response.StatusCode < 500 && ctx.Items.ContainsKey(Fault) ? 500 : ctx.Response.StatusCode;

    /// <summary>An app says that it crashed, or stopped answering, the last time it was open (POST /api/errors).</summary>
    public static void Crashed(HttpContext ctx, string app) => ctx.RequestServices.GetService<Journeys>()?.Stopped(app, ctx);

    /// <summary>A browser wouldn't do something a page of ours asked of it (POST /api/blocked): what, in a few words.</summary>
    public void Refused(HttpContext ctx, string what)
    {
        Trouble("blocked", "web", ctx);
        Because("blocked", what);
    }

    private void Stopped(string app, HttpContext ctx) => Trouble("crash", app, ctx);

    private void Trouble(string journey, string part, HttpContext ctx)
    {
        var c = At(journey, part);
        Interlocked.Increment(ref c.Asked);
        Interlocked.Increment(ref c.Failed);
        if (FirstThisHour(journey, ctx)) Interlocked.Increment(ref c.People);
    }

    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60;

    private Count At(string journey, string part) => counts.GetOrAdd((Now, journey, part), static (_) => new Count());

    /// <summary>Counts each answer once it's been given.</summary>
    public async Task CountAsync(HttpContext ctx, RequestDelegate next)
    {
        // (read before it's answered: a fault on the way takes the address off it)
        var journey = JourneyList.At(ctx.Request.Method, (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText);
        var from = Stopwatch.GetTimestamp();
        await next(ctx);
        if (journey is null || VersionNumbers.Ours(ctx) || ctx.Items.ContainsKey(First) || ctx.Items.ContainsKey(Shut)) return;
        // other software is a dealer's, on the addresses made for it: anywhere else it's a script of somebody's (trying passwords, say), and nobody came.
        // Nor did anybody when it's a search engine, which reads every page there is on some nights and none on others (the website's server says when a page is for one)
        var part = PartOf(ctx);
        if ((part == "other" && journey != "business") || ctx.Request.Headers["X-For"] == "bot" || (ctx.Request.Headers.UserAgent.ToString() is { } ua && ua.StartsWith("Mozilla/", StringComparison.Ordinal) && Traffic.IsBot(ua))) return;
        var ms = Stopwatch.GetElapsedTime(from).TotalMilliseconds;
        // somebody who went before there was an answer gave up on us, if they'd waited; else they'd only gone somewhere else
        var gone = ctx.RequestAborted.IsCancellationRequested;
        if (gone && ms < JourneyRules.CrawlMs) return;
        var status = gone ? 599 : StatusOf(ctx);
        Add(journey, part, status, ms);
        if (status >= 400 && FirstThisHour(journey, ctx)) Interlocked.Increment(ref At(journey, part).People);
        if (status is >= 400 and < 500) Because(journey, ctx.Items[Why] as string ?? $"answered {status}");
    }

    private static string PartOf(HttpContext ctx)
    {
        var ua = ctx.Request.Headers.UserAgent.ToString();
        if (ua.Contains("CFNetwork", StringComparison.OrdinalIgnoreCase)) return "ios";
        if (ua.Contains("okhttp", StringComparison.OrdinalIgnoreCase) || ua.Contains("Dalvik", StringComparison.OrdinalIgnoreCase)) return "android";
        return ua.StartsWith("Mozilla/", StringComparison.Ordinal) || ua.Length == 0 || ua.StartsWith("Tyrebiter", StringComparison.Ordinal) || ua.StartsWith("node", StringComparison.Ordinal) ? "web" : "other";
    }

    private void Add(string journey, string part, int status, double ms)
    {
        var c = At(journey, part);
        Interlocked.Increment(ref c.Asked);
        if (status >= 500)
        {
            Interlocked.Increment(ref c.Failed);
            return;
        }
        if (status >= 400) Interlocked.Increment(ref c.Refused);
        else Interlocked.Increment(ref c.Worked);
        if (JourneyList.Of(journey) is { SlowMs: > 0 } j && ms > j.SlowMs) Interlocked.Increment(ref c.Slow);
        if (ms > JourneyRules.CrawlMs) Interlocked.Increment(ref c.Crawl);
        Interlocked.Add(ref c.Ms, (long)Math.Clamp(ms, 0, 60_000));
    }

    private void Because(string journey, string reason)
    {
        // (a handful of kinds: anything that's never the same twice would only fill the place up)
        if (reasons.Count > 2_000) return;
        reasons.AddOrUpdate((Now / 10 * 10, journey, reason.Length > 60 ? reason[..60] : reason), 1, static (_, n) => n + 1);
    }

    private bool FirstThisHour(string journey, HttpContext ctx)
    {
        var now = Now;
        if (hurt.Count > 20_000)
            foreach (var (k, at) in hurt) if (now - at >= 60) hurt.TryRemove(k, out _);
        if (hurt.Count > 50_000) return true;
        var key = (journey, HashCode.Combine(Limits.Who(ctx)));
        if (hurt.TryGetValue(key, out var last) && now - last < 60) return false;
        hurt[key] = now;
        return true;
    }

    /// <summary>Something started that somebody finishes later: a code that's been sent, a card payment.</summary>
    public void Started(string journey, string part, HttpContext? by = null)
    {
        var c = At(journey, part);
        Interlocked.Increment(ref c.Asked);
        if (by is null || FirstThisHour(journey, by)) Interlocked.Increment(ref c.People);
    }

    /// <summary>And finished: the code was typed in, the money came.</summary>
    public void Finished(string journey, string part) => Interlocked.Increment(ref At(journey, part).Worked);

    /// <summary>The website's servers' pages, sent with the rest of their numbers (web/src/numbers.ts): [{ at, part, asked, missing, failed, slow, crawl, ms }].</summary>
    public int AddPages(JsonNode? given)
    {
        var n = 0;
        var now = Now;
        foreach (var x in (given as JsonArray ?? []).Take(400).OfType<JsonObject>())
        {
            long Read(string key, long most = 100_000_000) => long.TryParse(x[key]?.ToString(), out var i) && i >= 0 && i < most ? i : 0;
            var minute = Read("at", long.MaxValue) / 60;
            if (minute < now - 60 || minute > now + 1) continue;
            var part = x["part"]?.ToString();
            if (part is not ("home" or "search" or "listing" or "member" or "rest" or "files")) continue;
            var c = counts.GetOrAdd(part == "files" ? (minute, "files", "web") : (minute, "pages", part), static (_) => new Count());
            Interlocked.Add(ref c.Asked, Read("asked"));
            Interlocked.Add(ref c.Worked, Math.Max(0, Read("asked") - Read("missing") - Read("failed")));
            Interlocked.Add(ref c.Refused, Read("missing"));
            Interlocked.Add(ref c.Failed, Read("failed"));
            Interlocked.Add(ref c.Slow, Read("slow"));
            Interlocked.Add(ref c.Crawl, Read("crawl"));
            Interlocked.Add(ref c.Ms, Read("ms"));
            // (the website's servers don't know one from another)
            Interlocked.Add(ref c.People, Read("missing") + Read("failed"));
            n++;
        }
        return n;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken)) await SaveAsync();
        }
        catch (OperationCanceledException)
        {
            // the server's stopping: what's left goes below
        }
        await SaveAsync();
    }

    public override void Dispose()
    {
        base.Dispose();
        saving.Dispose();
    }

    /// <summary>What's been counted so far, written down (one at a time: once this is back, so is anything that was on its way).</summary>
    public async Task SaveAsync()
    {
        await saving.WaitAsync();
        try
        {
            await WriteAsync();
        }
        finally
        {
            saving.Release();
        }
    }

    private async Task WriteAsync()
    {
        // (a city that isn't in charge can't write any: what's been counted there waits, an hour's worth at most)
        if (city is { MayChange: false }) return;
        var taken = new List<((long Minute, string Journey, string Part) Key, Count C)>();
        foreach (var key in counts.Keys)
            if (counts.TryRemove(key, out var c)) taken.Add((key, c));
        var why = new List<((long Minute, string Journey, string Reason) Key, long N)>();
        foreach (var key in reasons.Keys)
            if (reasons.TryRemove(key, out var n)) why.Add((key, n));
        if (taken.Count == 0 && why.Count == 0) return;
        try
        {
            await pools.For(Caller.Service).AskAsync(async (source) =>
            {
                await using var conn = await source.OpenConnectionAsync();
                await using var batch = new NpgsqlBatch(conn);
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
                var save = new NpgsqlBatchCommand("select journey_save($1, $2)");
                save.Parameters.Add(new NpgsqlParameter { Value = JsonSerializer.Serialize(taken.Select((x) => new { at = x.Key.Minute * 60, journey = x.Key.Journey, part = x.Key.Part, asked = x.C.Asked, worked = x.C.Worked, refused = x.C.Refused, failed = x.C.Failed, slow = x.C.Slow, crawl = x.C.Crawl, ms = x.C.Ms, people = x.C.People })), NpgsqlDbType = NpgsqlDbType.Jsonb });
                save.Parameters.Add(new NpgsqlParameter { Value = JsonSerializer.Serialize(why.Select((x) => new { at = x.Key.Minute * 60, journey = x.Key.Journey, reason = x.Key.Reason, n = x.N })), NpgsqlDbType = NpgsqlDbType.Jsonb });
                batch.BatchCommands.Add(save);
                return await batch.ExecuteNonQueryAsync();
            });
        }
        catch (Exception e)
        {
            // (whatever it was, counting never stops a server)
            if (e is not DbBusyException) log.LogWarning(e, "What members were doing couldn't be written down");
            var least = Now - 60;
            foreach (var (key, c) in taken.Where((x) => x.Key.Minute > least))
            {
                var kept = counts.GetOrAdd(key, static (_) => new Count());
                Interlocked.Add(ref kept.Asked, c.Asked);
                Interlocked.Add(ref kept.Worked, c.Worked);
                Interlocked.Add(ref kept.Refused, c.Refused);
                Interlocked.Add(ref kept.Failed, c.Failed);
                Interlocked.Add(ref kept.Slow, c.Slow);
                Interlocked.Add(ref kept.Crawl, c.Crawl);
                Interlocked.Add(ref kept.Ms, c.Ms);
                Interlocked.Add(ref kept.People, c.People);
            }
            foreach (var (key, n) in why.Where((x) => x.Key.Minute > least)) reasons.AddOrUpdate(key, n, (_, was) => was + n);
        }
    }
}
