using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>One of Site health's checks (a row of health_checks).</summary>
public sealed record HealthCheck(string Key, string Area, string Status, string Title, string? Detail = null, string? Fix = null, string? Action = null, double? Value = null)
{
    public JsonObject ToJson()
    {
        var o = new JsonObject { ["key"] = Key, ["area"] = Area, ["status"] = Status, ["title"] = Title };
        if (Detail is not null) o["detail"] = Detail;
        if (Fix is not null) o["fix"] = Fix;
        if (Action is not null) o["action"] = Action;
        if (Value is { } v) o["value"] = v;
        return o;
    }
}

/// <summary>What the checks know about how this copy of the site is set up (never a secret, only whether it's there).</summary>
public sealed record HealthSetup(string? Host, bool Production, bool TestMode, string SiteUrl, string Stripe, bool StripeWebhook, bool Email, bool Sms, bool SmsVerify,
    bool CronSecret, bool LinkSecret, IReadOnlyList<string>? Business = null, string? SmsSender = null, string? SignIn = null, bool Watch = false, bool? Replies = null,
    HealthCities? Cities = null);

/// <summary>What's set up of the backup city and the backups (migration 179; infra/cities.tf); null, nothing's said of them.</summary>
public sealed record HealthCities(bool Two, bool Copies, bool Sealed, bool Restores);

/// <summary>Brisbane's time now (for the nightly jobs).</summary>
public sealed record HealthClock(string Day, int Hour, int Minute);

/// <summary>
/// Site health's rules (src/lib/healthChecks.ts), word for word: from the database's measurements (health_snapshot()),
/// the setup and the latest self-test, what's fine, what to watch and what's broken, each with what to do. Each fix says
/// where it's done: the website on Vercel and Supabase, or here on Google Cloud (the host's words come from the website's
/// own list, Search/shared.json). Exported cases hold every check to the website's answers on both.
/// </summary>
public static partial class HealthChecks
{
    private const double Min = 60_000;

    /// <summary>How long an update may take before somebody should look, in minutes (UPDATE_LIMITS.stuck in src/lib/updateWords.ts).</summary>
    private const double UpdateStuck = 240;
    private static readonly JsonObject HostWords = Metrics.Shared["hostWords"]!.AsObject();

    private static string Word(string? host, string name) => (string)HostWords[host == "cloud" ? "cloud" : "vercel"]![name]!;

    /// <summary>HOST_WORDS[host][name]: where something is done on each host (the website on Vercel, or the API on Google Cloud).</summary>
    public static string HostWord(string? host, string name) => Word(host, name);

    /// <summary>ago(): how long, in words ("40 seconds", "3 minutes", "5 hours", "2 days").</summary>
    public static string Ago(double ms)
    {
        if (ms < 90_000) return $"{Js.NumberToString(Math.Max(0, Js.Round(ms / 1000)))} seconds";
        if (ms < 90 * Min) return $"{Js.NumberToString(Js.Round(ms / Min))} minutes";
        if (ms < 36 * 60 * Min) return $"{Js.NumberToString(Js.Round(ms / (60 * Min)))} hours";
        return $"{Js.NumberToString(Js.Round(ms / (24 * 60 * Min)))} days";
    }

    private static readonly string[] MapMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    private static string Plural(double n, string one, string? many = null) => $"{Js.Locale(n)} {(n == 1 ? one : many ?? one + "s")}";

    /// <summary>notCovered(): why vehicle checks or reports can't be on (background_why_off(), reports_why_off()): we haven't said what
    /// they cost us, or a price doesn't cover it.</summary>
    private static (string Detail, string Fix)? NotCovered(JsonNode? off)
    {
        var o = off as JsonObject;
        var why = TextOf(o?["why"]);
        if (why == "costs") return ("What the supplier charges us isn't filled in, so nothing's asked for: every check has to be paid for by a price that covers it.", "Fill it in on Admin → Vehicle checks.");
        if (why != "price") return null;
        var names = o!["prices"] is JsonArray a ? string.Join("; ", a.Select((x) => ErrorTrack.Scrub(x is null ? "null" : Js.String(x), 80))) : "";
        return ($"What they cost us is more than these prices cover: {(names.Length > 0 ? names : "a listing's")}.", "Raise the prices on Admin → Prices, or correct what they cost us on Admin → Vehicle checks.");
    }

    private static string Gb(double bytes) => $"{Js.ToFixed(bytes / Math.Pow(1024, 3), bytes < Math.Pow(1024, 3) ? 2 : 1)} GB";

    private static string S(double n) => Js.NumberToString(n);

    // x || 0: a number that's there and not 0 (or NaN), else 0
    private static double Num(JsonNode? n) => Js.Truthy(n) ? Js.Number(n) : 0;

    // since(): how long ago a time was, or null when there's none
    private static double? Since(JsonNode? iso, double now) => Js.Truthy(iso) ? now - Js.DateMs(Js.String(iso)) : null;

    private static bool Truthy(double? d) => d is { } x && x != 0 && !double.IsNaN(x);

    private static string Join(JsonNode? list, string sep, int take = int.MaxValue) => list is JsonArray a
        ? string.Join(sep, a.Take(take).Select((x) => x is null ? "" : Js.String(x))) : "";

    /// <summary>evaluate(): every check, in the order they're shown.</summary>
    public static List<HealthCheck> Evaluate(JsonObject s, HealthSetup setup, JsonObject? probe, HealthClock clock, double? dbMs = null, double? nowMs = null, JsonObject? dbSpeed = null)
    {
        ArgumentNullException.ThrowIfNull(s);
        ArgumentNullException.ThrowIfNull(setup);
        ArgumentNullException.ThrowIfNull(clock);
        var now = nowMs ?? (Js.Truthy(s["now"]) ? Js.DateMs(Js.String(s["now"])) : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        string W(string name) => Word(setup.Host, name);
        var cloud = setup.Host == "cloud";
        // the site runs as the marketplace (s.market === true): members pay each other, so no winner is charged
        var market = s["market"] is JsonValue mk && mk.GetValueKind() == System.Text.Json.JsonValueKind.True;
        var output = new List<HealthCheck>();
        void Add(HealthCheck c) => output.Add(c);

        // ---- The auction clock (closes listings, ends offer periods, sends alerts and, in the agent model, charges winners;
        // runs every minute)
        var proc = (s["clock"] as JsonObject)?["process"] as JsonObject;
        var procAge = Since(proc?["started_at"], now);
        const string AreaClock = "Auction clock";
        if (procAge is not { } pa)
        {
            Add(new("clock.running", AreaClock, setup.Production ? "fail" : "warn", "The auction clock hasn't run yet",
                market ? "Nothing closes listings, ends offer periods or sends alerts until it runs." : "Nothing closes auctions, charges winners or sends alerts until it runs.",
                setup.Production ? W("clockNeverLive") : W("clockNeverHere"), "run-clock"));
        }
        else if (pa > 5 * Min)
        {
            Add(new("clock.running", AreaClock, "fail", $"The auction clock has stopped (last ran {Ago(pa)} ago)",
                market ? "Listings aren't closing, offer periods aren't ending and alerts aren't going out." : "Auctions aren't closing, winners aren't being charged and alerts aren't going out.",
                W("clockStopped"), "run-clock", Js.Round(pa / 1000)));
        }
        else if (pa > 2.5 * Min)
        {
            Add(new("clock.running", AreaClock, "warn", $"The auction clock is late (last ran {Ago(pa)} ago)", null, "It normally catches up by itself. If this stays, press Run the clock now.", "run-clock", Js.Round(pa / 1000)));
        }
        else
        {
            Add(new("clock.running", AreaClock, "ok", $"The auction clock is running (last ran {Ago(pa)} ago)", Value: Js.Round(pa / 1000)));
        }

        var unfinished = Num(s["clock_unfinished"]);
        var lastFailed = Js.Truthy(proc?["failed"]) ? proc!["failed"] : null;
        var lastFailedCount = lastFailed is JsonArray lf ? lf.Count : 0;
        var failedHour = Num(s["clock_failed_hour"]);
        var slow = Num(s["clock_slow_ms"]);
        if (unfinished >= 3)
        {
            Add(new("clock.finishing", AreaClock, "fail", $"{Plural(unfinished, "clock run")} in the last hour didn't finish", "They ran out of time or crashed part-way, so some work may be waiting.", W("clockUnfinished")));
        }
        else if (unfinished > 0 || lastFailedCount > 0 || failedHour > 0)
        {
            Add(new("clock.finishing", AreaClock, "warn",
                lastFailedCount > 0 ? $"Part of the last clock run failed: {Join(lastFailed, ", ")}" : unfinished != 0 ? $"{Plural(unfinished, "clock run")} in the last hour didn't finish" : $"{Plural(failedHour, "clock run")} in the last hour had a step fail",
                "The rest of the run carried on.", "The error is listed under Errors (source: Clock). Ask Claude about it, or send it to Claude Code to fix."));
        }
        else if (slow > 200_000)
        {
            Add(new("clock.finishing", AreaClock, "warn", $"Clock runs are slow (up to {S(Js.Round(slow / 1000))} seconds of 300)", null,
                "Usually a big backlog (many listings closing or messages at once). If it stays slow, ask Claude to look.", Value: slow));
        }
        else
        {
            Add(new("clock.finishing", AreaClock, procAge is null ? "off" : "ok", procAge is null ? "No clock runs yet" : "Every clock run in the last hour finished"));
        }

        // the clock's other half (migration 175): the night's sums and anything that asks another company, once it runs apart
        var chores = (s["clock"] as JsonObject)?["chores"] as JsonObject;
        if (Since(chores?["started_at"], now) is { } choresAge)
        {
            const double Min = 60_000;
            var part = Js.Truthy(chores!["failed"]) ? chores["failed"] as JsonArray : null;
            Add(choresAge > 60 * Min
                ? new("clock.chores", AreaClock, "fail", $"The clock's longer jobs have stopped (last ran {Ago(choresAge)} ago)",
                    "Listings still close and alerts still go out, but emails about saved searches, invoices, checks and the night's numbers don't.", W("clockStopped"), Value: Js.Round(choresAge / 1000))
                : choresAge > 20 * Min
                    ? new("clock.chores", AreaClock, "warn", $"The clock's longer jobs are late (last ran {Ago(choresAge)} ago)", null,
                        "One of them is taking a long time, which is usual in the early morning. If this stays, ask Claude.", Value: Js.Round(choresAge / 1000))
                    : part is { Count: > 0 }
                        ? new("clock.chores", AreaClock, "warn", $"Part of the clock's longer jobs failed: {Join(part, ", ")}", "The rest of them carried on.",
                            "The error is listed under Errors (source: Clock). Ask Claude about it, or send it to Claude Code to fix.")
                        : new("clock.chores", AreaClock, "ok", $"The clock's longer jobs are running (last ran {Ago(choresAge)} ago)", Value: Js.Round(choresAge / 1000)));
        }

        var overdue = Num(s["auctions_overdue"]);
        var overdueFor = Since(s["auctions_overdue_since"], now);
        // while nobody can bid, nothing's closed on purpose (outage_check(), migration 176)
        var held = WholeOf(((s["marks"] as JsonObject)?["site_minutes"] as JsonObject)?["value"] is JsonObject minutes ? minutes["bad"] : null);
        Add(held > 0
            ? new("auctions.closing", AreaClock, held >= 3 ? "fail" : "warn", $"Nothing's closing: nobody could bid for the last {(held == 1 ? "minute" : $"{Js.Locale(held)} minutes")}",
                "That's on purpose. Auctions due to close while people can't bid, or in the half hour after, get at least an hour more by themselves once it's over, and everyone's told.",
                "See what else is failing here: once that's fixed they carry on by themselves.", Value: held)
            : overdue > 0
            ? new("auctions.closing", AreaClock, "fail", $"{Plural(overdue, "auction")} past {(overdue == 1 ? "its" : "their")} end time {(overdue == 1 ? "hasn't" : "haven't")} closed",
                Truthy(overdueFor) ? $"The oldest ended {Ago(overdueFor!.Value)} ago. Bidders are waiting for a result." : null, "Press Run the clock now. If they still don't close, ask Claude.", "run-clock", overdue)
            : new("auctions.closing", AreaClock, "ok", "Auctions are closing on time", Value: 0));
        // and on the second they say (migration 177): every server says so each minute that it's there to, once any has been
        if (Since(MarkOf(s, "closer")?["at"], now) is { } closer)
        {
            var last = MarkOf(s, "closed");
            var how = last?["value"] as JsonObject;
            var n = WholeOf(how?["closed"]);
            var secs = Math.Ceiling(WholeOf(how?["ms"]) / 1000d);
            Add(closer > 5 * Min
                ? new("auctions.second", AreaClock, "warn", $"Auctions aren't closing on the second (the servers stopped watching for it {Ago(closer)} ago)",
                    "They still close, up to a minute late: the clock does it each minute. Until then their pages say the result's being worked out.",
                    "Every API server closes them, so look at the errors below and at the API's logs, or ask Claude.", Value: Js.Round(closer / 1000))
                : n != 0 && secs > 60 && Since(last?["at"], now) is { } lastAt && lastAt < 60 * Min
                    ? new("auctions.second", AreaClock, "warn", $"{Plural(n, "listing")} took {Ago(secs * 1000)} to close",
                        "Thousands closing at once take a little while, the ones with bids first. Bids in the meantime don't count.", "If it keeps happening on the hour, ask Claude to look at what's slow.", Value: secs)
                    : new("auctions.second", AreaClock, "ok", n != 0 ? $"Auctions close on the second (the last {(n == 1 ? "one" : Js.Locale(n))} within {Plural(secs, "second")})" : "Auctions close on the second", Value: secs));
        }
        var offers = Num(s["offers_overdue"]);
        Add(offers > 0
            ? new("offers.closing", AreaClock, "warn", $"{Plural(offers, "listing")} still in offers after {(offers == 1 ? "its" : "their")} decision time", null, "Press Run the clock now.", "run-clock", offers)
            : new("offers.closing", AreaClock, "ok", "Offer periods are ending on time", Value: 0));

        var sendAge = Since(((s["clock"] as JsonObject)?["send"] as JsonObject)?["started_at"], now);
        Add(sendAge is not { } sa
            ? new("clock.sender", AreaClock, setup.Production ? "warn" : "off", "The message sender hasn't run yet", "The clock also sends messages, so they still go out, just more slowly.",
                setup.Production ? W("senderNever") : null)
            : sa > 5 * Min
                ? new("clock.sender", AreaClock, "warn", $"The message sender stopped (last ran {Ago(sa)} ago)", "The clock also sends messages, so they still go out, just more slowly.", W("senderStopped"))
                : new("clock.sender", AreaClock, "ok", "The message sender is running"));

        // ---- Payments: winners' cards charged by the clock (the agent model's; in the marketplace buyers pay sellers directly,
        // and members' own card payments go through Stripe's checkout, which the webhook check below watches)
        const string AreaPay = "Payments";
        if (!market)
        {
            var waiting = Num(s["charges_waiting"]);
            var stuck = Num(s["charges_stuck"]);
            if (waiting != 0 || stuck != 0)
            {
                Add(new("payments.charging", AreaPay, "fail", waiting != 0 ? $"{Plural(waiting, "winner")} not charged yet (waiting over 10 minutes)" : $"{Plural(stuck, "charge")} stuck part-way for over 20 minutes",
                    "Winners are normally charged within a minute of the auction closing.", W("charging"), "run-clock", waiting + stuck));
            }
            else
            {
                Add(new("payments.charging", AreaPay, "ok", "Winners are being charged straight away", Value: 0));
            }
            var inv = Num(s["invoices_day"]);
            var declined = Num(s["invoices_failed_day"]);
            Add(inv >= 5 && declined / inv > 0.3
                ? new("payments.declines", AreaPay, "warn", $"{S(declined)} of {S(inv)} charges in the last day were declined",
                    "More than usual. It can be buyers' cards, but a lot at once can mean a Stripe setting.", "Open Invoices to see the reasons, and check the Stripe dashboard → Payments.", Value: declined / inv)
                : new("payments.declines", AreaPay, "ok", inv != 0 ? $"{S(declined)} of {Plural(inv, "charge")} declined in the last day" : "No charges in the last day", Value: inv != 0 ? declined / inv : 0));
        }

        // ---- Messages (email, SMS, app notifications)
        const string AreaMsg = "Messages";
        var late = Num(s["outbox_late"]);
        var oldest = Since(s["outbox_oldest"], now);
        Add(late > 0
            ? new("messages.queue", AreaMsg, oldest is { } od && od > 30 * Min ? "fail" : "warn", $"{Plural(late, "message")} waiting more than 10 minutes to send",
                oldest is { } o2 ? $"The oldest has waited {Ago(o2)}." : null, "Press Run the clock now to send them. If they keep waiting, check the email and SMS checks below.", "run-clock", late)
            : new("messages.queue", AreaMsg, "ok", "Messages are going out on time", Value: 0));
        foreach (var (ch, label, provider) in new[] { ("email", "Emails", "Resend"), ("sms", "Text messages", "Twilio"), ("push", "App notifications", "Expo") })
        {
            var h = (s["outbox_hour"] as JsonObject)?[ch] as JsonObject;
            var failed = Num(h?["failed"]);
            var bad = failed + Num(h?["retrying"]);
            var sent = Num(h?["sent"]);
            var total = bad + sent;
            var reason = Js.Truthy(h?["error"]) ? $"The latest reason: {ErrorTrack.Scrub(Js.String(h!["error"]), 240)}" : null;
            var retry = failed > 0 ? "retry-messages" : null;
            if (bad >= 5 && bad / Math.Max(1, total) > 0.2)
                Add(new($"messages.{ch}", AreaMsg, "fail", $"{label} are failing ({S(bad)} of {S(total)} in the last hour)", reason,
                    $"Check your {provider} account (and its key {W("keyAt")}). Then press Retry failed messages.", retry, bad / Math.Max(1, total)));
            else if (bad > 0 && bad / Math.Max(1, total) > 0.05)
                Add(new($"messages.{ch}", AreaMsg, "warn", $"Some {Js.Lower(label)} are failing ({S(bad)} of {S(total)} in the last hour)", reason,
                    "A few failures are normal (a wrong address or number). Many at once means a problem with the provider.", retry, bad / Math.Max(1, total)));
            else
                Add(new($"messages.{ch}", AreaMsg, "ok", total != 0 ? $"{label}: {Js.Locale(sent)} sent in the last hour" : $"{label}: none in the last hour", Value: total != 0 ? bad / total : 0));
        }
        var stuckMsgs = Num(s["outbox_stuck"]);
        Add(stuckMsgs != 0
            ? new("messages.stuck", AreaMsg, "fail", $"{Plural(stuckMsgs, "message")} stuck part-way through sending", "The sender stopped mid-send and hasn't run since.", "Press Run the clock now.", "run-clock", stuckMsgs)
            : new("messages.stuck", AreaMsg, "ok", "No messages stuck part-way through sending", Value: 0));

        // ---- Database
        const string AreaDb = "Database";
        if (dbMs is { } ms)
        {
            Add(ms > 3000
                ? new("db.speed", AreaDb, "fail", $"The database is very slow ({Js.ToFixed(ms / 1000, 1)} s to answer)", null, W("dbVerySlow"), Value: ms)
                : ms > 1000
                    ? new("db.speed", AreaDb, "warn", $"The database is slow ({Js.ToFixed(ms / 1000, 1)} s to answer)", null, W("dbSlow"), Value: ms)
                : Num(dbSpeed?["slow"]) >= 2
                    ? new("db.speed", AreaDb, "warn", $"The database is slower to answer than usual ({S(Js.Round(ms))} ms; it's usually about {S(Math.Max(1, Js.Round(Num(dbSpeed?["usual"]))))})", null, W("dbSlow"), Value: ms)
                    : new("db.speed", AreaDb, "ok", $"The database answers in {S(Js.Round(ms))} ms", Value: ms));
        }
        var conns = Num(s["db_connections"]);
        var maxConns = Num(s["db_max_connections"]);
        if (maxConns != 0)
        {
            var r = conns / maxConns;
            Add(r > 0.9
                ? new("db.connections", AreaDb, "fail", $"The database is almost out of connections ({S(conns)} of {S(maxConns)})", null, W("connsFull"), Value: r)
                : r > 0.75
                    ? new("db.connections", AreaDb, "warn", $"Database connections are getting full ({S(conns)} of {S(maxConns)})", null, W("connsFilling"), Value: r)
                    : new("db.connections", AreaDb, "ok", $"Database connections: {S(conns)} of {S(maxConns)} in use", Value: r));
        }
        var longQ = Num(s["db_long_queries"]);
        var idle = Num(s["db_idle_tx"]);
        Add(longQ != 0 || idle != 0
            ? new("db.queries", AreaDb, "warn", longQ != 0 ? $"{Plural(longQ, "database query", "database queries")} running over 2 minutes" : $"{Plural(idle, "database connection")} left half-way through a change",
                longQ != 0 ? $"The longest has run for {Ago(Num(s["db_longest_s"]) * 1000)}." : "They hold locks other work may be waiting on.", W("longQueries"), Value: longQ + idle)
            : new("db.queries", AreaDb, "ok", "No long-running database queries", Value: 0));
        // what's been opened by hand and left, or is taking an age, with others waiting behind it: a bid can't go in until it's let go
        if (s["db_held"] is JsonArray holding)
        {
            var behind = holding.Sum((x) => Num((x as JsonObject)?["waiting"]));
            var open = holding.Count > 0 && holding[0] is JsonObject first && Js.Truthy(first["idle"]);
            Add(holding.Count > 0 && holding[0] is JsonObject h
                ? new("db.held", AreaDb, "fail", $"Something {(open ? "left open" : "slow")} in the database is holding others up ({S(behind)} waiting)",
                    $"{(TextOf(h["who"]) is { Length: > 0 } who ? who : "Somebody")}{(TextOf(h["app"]) is { Length: > 0 } app ? $" ({ErrorTrack.Scrub(app, 60)})" : "")} began it {Ago(Num(h["seconds"]) * 1000)} ago{(open ? $", and it's done nothing for {Ago(Num(h["still"]) * 1000)}" : "")}. The last it asked: {ErrorTrack.ScrubSql(TextOf(h["last"]) is { Length: > 0 } last ? last : "nothing we can see", 160)}",
                    "Press Let the others past. It's ended, and only what it had begun and not finished is undone.", "let-go", behind)
                : new("db.held", AreaDb, "ok", "Nothing in the database is holding anything else up", Value: 0));
        }
        var limit = (Num((s["settings"] as JsonObject)?["db_limit_gb"]) is var g && g != 0 ? g : 8) * Math.Pow(1024, 3);
        if (s["db_bytes"] is { } dbBytesNode)
        {
            var bytes = Js.Number(dbBytesNode);
            var r = bytes / limit;
            // Supabase's disk is a fixed size on the plan; AlloyDB adds storage as it needs it, so there's nothing to fill up
            Add(cloud
                ? new("db.size", AreaDb, "ok", $"Database size {Gb(bytes)}", "AlloyDB adds storage by itself as it grows.", Value: r)
                : r > 0.9
                    ? new("db.size", AreaDb, "fail", $"The database is nearly full ({Gb(bytes)} of {Gb(limit)})", null, "Upgrade the disk in Supabase → Settings → Compute and disk, or change the limit here if your plan is bigger.", Value: r)
                    : r > 0.75
                        ? new("db.size", AreaDb, "warn", $"The database is {S(Js.Round(r * 100))}% full ({Gb(bytes)} of {Gb(limit)})", null, "Plan an upgrade in Supabase → Settings → Compute and disk.", Value: r)
                        : new("db.size", AreaDb, "ok", $"Database size {Gb(bytes)} of {Gb(limit)}", Value: r));
        }

        // ---- Security: tables or views anyone could read through the public API
        const string AreaSec = "Security";
        var noRls = s["no_rls"] as JsonArray ?? [];
        var views = s["open_views"] as JsonArray ?? [];
        Add(noRls.Count > 0
            ? new("security.rls", AreaSec, "fail", $"{Plural(noRls.Count, "table")} without row-level security: {Join(noRls, ", ", 6)}{(noRls.Count > 6 ? "…" : "")}",
                "Anyone with the public key could read or change them.", "Send it to Claude Code: it adds a migration that turns row-level security on with the right rules.")
            : new("security.rls", AreaSec, "ok", "Every table has row-level security"));
        Add(views.Count > 0
            ? new("security.views", AreaSec, "fail", $"{Plural(views.Count, "database view")} readable by anyone: {Join(views, ", ", 6)}",
                "Views skip row-level security unless they're made with security_invoker.", "Send it to Claude Code to make them security_invoker or move them out of the public schema.")
            : new("security.views", AreaSec, "ok", "No database views open to the public"));
        var openFns = s["open_functions"] as JsonArray ?? [];
        Add(openFns.Count > 0
            ? new("security.functions", AreaSec, "fail", $"{Plural(openFns.Count, "privileged database function")} anyone can run: {Join(openFns, ", ", 6)}{(openFns.Count > 6 ? "…" : "")}",
                "They run with full rights, so a signed-out visitor could call them through the public API.", "Send it to Claude Code: it adds a migration that revokes them from anon (or adds a reviewed one to the public list).")
            : new("security.functions", AreaSec, "ok", "Privileged database functions are closed to the public"));
        if (s.ContainsKey("admin_mfa"))
        {
            var without = Num(s["admins_no_two_step"]);
            Add(!Js.Truthy(s["admin_mfa"])
                ? new("security.mfa", AreaSec, "warn", "Admins can sign in without two-step", "A stolen or guessed admin password would be enough to get into Admin.", "Turn it on in Admin → Security.")
                : without != 0
                    ? new("security.mfa", AreaSec, "ok", $"Two-step sign-in is on ({Plural(without, "admin")} still to set it up)", "They'll be asked the first time they open Admin; until then they have no admin rights.", Value: without)
                    : new("security.mfa", AreaSec, "ok", "Two-step sign-in is on for every admin"));
            var added = Num(s["admins_added_day"]);
            var refused = Num(s["admin_refused_hour"]);
            var admins = Num(s["admins"]);
            Add(added != 0
                ? new("security.admins", AreaSec, "warn", $"{Plural(added, "new admin")} in the last day ({Plural(admins, "admin")} now)", "Every admin was told when it happened.",
                    "If you didn't expect it, take their access away on Admin → Staff and change your password. The log is in Admin → Security.", Value: added)
                : refused >= 20
                    ? new("security.admins", AreaSec, "warn", $"{Plural(refused, "refused admin request")} in the last hour", "Someone is trying admin actions without the rights or without two-step.", W("blockNetwork"), Value: refused)
                    : new("security.admins", AreaSec, "ok", $"{Plural(admins, "admin")}, none added in the last day"));
        }
        // staff roles (migration 128): someone who can give and take away access, and access that pauses unused or unchecked
        // (the Essential Eight's rule for privileged access); an owner's never pauses, so an unused one is worth a look
        if (s.ContainsKey("staff"))
        {
            var staff = Num(s["staff"]);
            var owners = Num(s["staff_owners"]);
            var paused = Num(s["staff_paused"]);
            var pausing = Num(s["staff_pausing"]);
            var ownersIdle = Num(s["staff_owners_idle"]);
            static string People(double n, string one, string many) => n == 1 ? one : $"{Js.String(JsonValue.Create(n))} {many}";
            Add(staff != 0 && owners == 0
                ? new("security.staff", AreaSec, "warn", "Nobody on the team is an owner", "Only an owner can give staff access, change someone's roles or take access away.",
                    "Make someone an admin straight in the database: they become an owner.")
                : paused != 0
                    ? new("security.staff", AreaSec, "warn", $"{People(paused, "1 person's", "people's")} staff access is paused",
                        "Access pauses after 45 days without opening Admin, or a year since an owner last confirmed it's needed, as the Essential Eight asks of privileged access.",
                        "Confirm the ones who still need it on Admin → Staff (Still needs it), and take away the rest.", Value: paused)
                    : ownersIdle != 0
                        ? new("security.staff", AreaSec, "warn", $"{People(ownersIdle, "An owner hasn't", "owners haven't")} opened Admin in 45 days",
                            "An owner's access never pauses, so the business always keeps its keys: one that isn't used is still an open door.",
                            "If they don't need it any more, another owner changes their roles or takes it away on Admin → Staff.", Value: ownersIdle)
                        : pausing != 0
                            ? new("security.staff", AreaSec, "ok", $"{People(pausing, "1 person's", "people's")} staff access pauses within 14 days",
                                "Unless they open Admin, or an owner confirms it on Admin → Staff.", Value: pausing)
                            : new("security.staff", AreaSec, "ok", $"{People(staff, "1 person", "people")} on the team, {People(owners, "1 owner", "owners")}"));
        }

        // ---- Errors
        const string AreaErr = "Errors";
        var recent = Num(s["errors_recent"]);
        var hours = Js.Truthy(s["errors_recent_hours"]) ? Js.Number(s["errors_recent_hours"]) : 1;
        var @base = Num(s["errors_base_hourly"]);
        var rate = recent / hours;
        var bySource = s["errors_by_source"] as JsonObject;
        var server = Num(bySource?["server"]) + Num(bySource?["clock"]);
        var spike = recent >= 20 && rate > 5 * Math.Max(@base, 1);
        Add(spike && server >= 20
            ? new("errors.spike", AreaErr, "fail", $"Errors jumped: {Plural(recent, "error")} in the last {(hours > 1.5 ? "2 hours" : "hour")}",
                $"About {S(Js.Round(rate))} an hour, against {S(Js.Round(@base))} an hour normally. Often a deploy that broke something.", W("rollBack"), Value: rate)
            : spike || (recent >= 10 && rate > 3 * Math.Max(@base, 1))
                ? new("errors.spike", AreaErr, "warn", $"More errors than usual ({S(recent)} recently, about {S(Js.Round(@base))} an hour normally)",
                    server != 0 ? null : "All from browsers or the app. Often one visitor's device, but look in case a page broke.", "Look at the newest errors below.", Value: rate)
                : new("errors.spike", AreaErr, "ok", recent != 0 ? $"{Plural(recent, "error")} recently (normal)" : "No errors recently", Value: rate));
        Add(server >= 25
            ? new("errors.server", AreaErr, "fail", $"{Plural(server, "server error")} recently", "People are seeing \"Something went wrong\" pages or failed actions.",
                "Open the errors below (source: Server or Clock) and ask Claude, or send one to Claude Code.", Value: server)
            : server > 0
                ? new("errors.server", AreaErr, "warn", $"{Plural(server, "server error")} recently", null, "Open the errors below (source: Server or Clock).", Value: server)
                : new("errors.server", AreaErr, "ok", "No server errors recently", Value: 0));
        var fresh = Num(s["errors_new_hour"]);
        var back = Num(s["errors_regressed"]);
        Add(fresh != 0 || back != 0
            ? new("errors.new", AreaErr, "warn",
                string.Join("; ", new[] { fresh != 0 ? $"{Plural(fresh, "new kind")} of error in the last hour" : "", back != 0 ? $"{Plural(back, "error")} came back after being fixed" : "" }.Where((x) => x.Length > 0)),
                null, "They're at the top of the errors list.", Value: fresh + back)
            : new("errors.new", AreaErr, "ok", "No new kinds of error in the last hour", Value: 0));

        // ---- The website, tested from the outside every 5 minutes
        const string AreaWeb = "Website";
        if (probe?["results"] is JsonArray { Count: > 0 } results)
        {
            // a missing status or time compares as JavaScript's undefined does (never true)
            static double Field(JsonObject r, string k) => r.ContainsKey(k) ? Js.Number(r[k]) : double.NaN;
            var rs = results.OfType<JsonObject>().Select((r) => (Path: Js.String(r["path"]), Status: Field(r, "status"), Ms: Field(r, "ms"),
                Error: Js.Truthy(r["error"]) ? Js.String(r["error"]) : null)).ToList();
            var bad = rs.Where((r) => r.Error is not null || r.Status >= 500 || r.Status == 0).ToList();
            var slowPages = rs.Where((r) => r.Error is null && r.Status < 500 && r.Ms > 4000).ToList();
            var age = Since(probe["at"], now) is { } a && !double.IsNaN(a) && a != 0 ? a : 0;
            Add(bad.Count > 0
                ? new("website.up", AreaWeb, "fail", $"{string.Join(" and ", bad.Select((r) => r.Path))} didn't load ({string.Join(", ", bad.Select((r) => r.Error ?? $"error {S(r.Status)}"))})",
                    $"Tested {Ago(age)} ago.", W("siteDown"))
                : slowPages.Count > 0
                    ? new("website.up", AreaWeb, "warn", $"Pages are slow: {string.Join(", ", slowPages.Select((r) => $"{r.Path} {Js.ToFixed(r.Ms / 1000, 1)} s"))}", $"Tested {Ago(age)} ago.",
                        "Usually the database or a slow outside service. Check the database checks above.")
                    : new("website.up", AreaWeb, "ok", $"The site loads ({string.Join(", ", rs.Select((r) => $"{r.Path} {S(Js.Round(r.Ms))} ms"))})", $"Tested {Ago(age)} ago."));
        }

        // live prices (migration 177): the live service says each minute whether it's hearing of changes; nothing until it first has. Every
        // screen looks for itself when it isn't, so nobody's paged for it
        var toldAt = Since(MarkOf(s, "live")?["at"], now);
        var deafAt = Since(MarkOf(s, "live_deaf")?["at"], now);
        if (toldAt is not null || deafAt is not null)
        {
            var heardAt = Math.Min(toldAt ?? double.PositiveInfinity, deafAt ?? double.PositiveInfinity);
            var round = WholeOf((MarkOf(s, "live")?["value"] as JsonObject)?["ms"]);
            Add(heardAt > 5 * Min
                ? new("website.live", AreaWeb, "warn", $"Live prices have stopped (the live service last said so {Ago(heardAt)} ago)",
                    "Prices still change on every screen, a few seconds late: each one looks for itself.",
                    "In Google Cloud → Cloud Run, look at the live service and its logs. If the database's in trouble, that's why: see the checks above.", Value: Js.Round(heardAt / 1000))
                : deafAt is { } d && d < 2 * Min
                    ? new("website.live", AreaWeb, "warn", "A live server isn't hearing of new prices", "It's asking the database for them instead, so they're about a second late on the screens that follow it.",
                        "It opens its line to the database again by itself. If this stays, ask Claude to look at the live service's logs.", Value: WholeOf((MarkOf(s, "live_deaf")?["value"] as JsonObject)?["seconds"]))
                    : round > 2000
                        ? new("website.live", AreaWeb, "warn", $"Live prices are slow ({Js.ToFixed(round / 1000, 1)} s to get round)", "That's from a bid being in to every screen hearing of it.",
                            "Usually the database is busy: see the checks above.", Value: round)
                        : new("website.live", AreaWeb, "ok", $"Live prices are working ({S(round)} ms to get round)", Value: round));
        }

        // a new version going up (migration 178): nothing until the first has. One nobody's looking after, or that's slow to be put back, leaves
        // people on a version that may be worse, so whoever's on call hears; anything else about it can wait for the morning
        double? Past(JsonNode? v) => TextOf(v) is not null && Since(v, now) is { } t && double.IsFinite(t) ? t : null;
        var updates = MarkOf(s, "updates")?["value"] as JsonObject;
        var (going, undoing, queued, lastOne) = (updates?["going"] as JsonObject, updates?["undoing"] as JsonObject, updates?["waiting"] as JsonObject, updates?["last"] as JsonObject);
        if (going is not null || undoing is not null || queued is not null || lastOne is not null)
        {
            const string By = "In GitHub, Actions → Put it live → Run workflow → Put the version before back does it from outside. In Google Cloud → Cloud Run → Jobs, the log of \"update\" says what's stopping it.";
            string Version(JsonObject? x) => $"version {TextOf(x?["release"]) ?? "(which, it doesn't say)"}";
            var (backFor, quiet, goingFor) = (Past(undoing?["since"]), Past(going?["seen"]) ?? Past(going?["since"]), Past(going?["since"]));
            var (waited, ended, onHold) = (Past(queued?["since"]), Past(lastOne?["at"]), Past(updates?["hold"]));
            var share = WholeOf(going?["share"]);
            var on = share > 0 ? $"{(share >= 100 ? "Everyone's" : $"{S(share)} in a hundred people are")} on it." : "Nobody's been sent to it.";
            var how = TextOf(lastOne?["status"]);
            Add(undoing is not null && backFor > 10 * Min
                ? new("website.updates", AreaWeb, "fail", $"Putting {Version(undoing)} back has taken {Ago(backFor.Value)}", "It should take a minute or two. Until it's done, people are still on it.", By, Value: Js.Round(backFor.Value / 1000))
                : going is not null && quiet > 10 * Min
                    ? new("website.updates", AreaWeb, "fail", $"Nobody's looking after the update to {Version(going)} (the updater last said so {Ago(quiet.Value)} ago)",
                        $"{on} The clock starts another updater when one stops, so something's keeping it from starting.", By, Value: Js.Round(quiet.Value / 1000))
                    : going is not null && goingFor > UpdateStuck * Min
                        ? new("website.updates", AreaWeb, "warn", $"The update to {Version(going)} has taken {Ago(goingFor.Value)}", on, "Admin → Updates says what it's waiting for. It can be put back from there.", Value: Js.Round(goingFor.Value / 1000))
                        : going is null && how is "undone" or "stopped" && ended < 24 * 60 * Min
                            ? new("website.updates", AreaWeb, "warn", how == "undone" ? $"An update was put back {Ago(ended.Value)} ago ({Version(lastOne)})" : $"An update couldn't go up {Ago(ended.Value)} ago ({Version(lastOne)})",
                                "Everyone's on the version before it.", "Admin → Updates says why. Once it's fixed, the next version goes up by itself.", Value: Js.Round(ended.Value / 1000))
                            : onHold > 48 * 60 * Min
                                ? new("website.updates", AreaWeb, "warn", $"Updates have been on hold for {Ago(onHold.Value)}", "Nothing new goes up until they're let go, fixes included.", "Admin → Updates says who held them, and why. Let them go there.", Value: Js.Round(onHold.Value / 1000))
                                : queued is not null && waited > 5 * 24 * 60 * Min
                                    ? new("website.updates", AreaWeb, "warn", $"V{Version(queued)[1..]} has been waiting {Ago(waited.Value)} to go up", "Updates go up on working days, 9 am to 3 pm in Brisbane, when nothing's wrong and few auctions are closing.",
                                        "Admin → Updates says what it's waiting for, and can send it up now.", Value: Js.Round(waited.Value / 1000))
                                    : new("website.updates", AreaWeb, "ok", going is not null ? $"The update to {Version(going)} is on its way ({S(share)} in a hundred people are on it)"
                                        : undoing is not null ? $"The update to {Version(undoing)} is being put back"
                                        : queued is not null ? $"The update to {Version(queued)} is waiting for its time"
                                        : how == "done" ? $"The last update went well ({Version(lastOne)}{(ended is { } w1 ? $", {Ago(w1)} ago" : "")})"
                                        : $"No update since {Version(lastOne)} was {(how == "stopped" ? "stopped" : "put back")}{(ended is { } w2 ? $" {Ago(w2)} ago" : "")}"));
        }

        // ---- The backup city and the backups (migration 179): only what's set up. Nobody using the site is touched by any of it today, so only what
        // could leave us with nothing to go back to, or everyone half way, pages whoever's on call
        if (setup.Cities is { } has)
        {
            const string AreaBack = "Backups";
            var told = MarkOf(s, "city")?["value"] as JsonObject;
            var runs = told?["backups"] as JsonObject;
            if (has.Two)
            {
                static string Name(string city) => city.Length == 0 ? "" : char.ToUpperInvariant(city[0]) + city[1..];
                static string Or(string? a, string b) => a is { Length: > 0 } ? a : b;
                var look = MarkOf(s, "city_check")?["value"] as JsonObject;
                var looked = Past(MarkOf(s, "city_check")?["at"]);
                var m = told?["move"] as JsonObject;
                var here = Or(TextOf(look?["city"]), Or(TextOf((told?["city"] as JsonObject)?["city"]), "sydney"));
                var there = Name(Or(TextOf(look?["other"]), here == "sydney" ? "melbourne" : "sydney"));
                var problems = (look?["problems"] as JsonArray ?? []).Select(TextOf).OfType<string>().ToList();
                var moving = TextOf(m?["status"]) is "asked" or "going" ? Past(m?["asked_at"]) : null;
                var weren = TextOf(m?["status"]) == "stopped" && Past(m?["began_at"]) is not null ? Past(m?["ended_at"]) : null;
                const string GitHub = "In GitHub, Actions → Backup city → Run workflow → check does it now.";
                var from = Past(look?["backup"]);
                double? behind = look?["behind"] is JsonValue bv && bv.GetValueKind() == System.Text.Json.JsonValueKind.Number ? Js.Number(bv) : null;
                var to = Name(TextOf(m?["to_city"]) ?? "");
                Add(moving > CityWords.Asked * Min
                    ? new("backups.city", AreaBack, "fail", $"Moving everyone to {to} has taken {Ago(moving.Value)}", "It should take a few minutes.",
                        "Admin → Backup city says where it's up to. In GitHub, Actions → Backup city → Run workflow → over carries on from there.", Value: Js.Round(moving.Value / 1000))
                    : weren < 24 * 60 * Min
                        ? new("backups.city", AreaBack, "warn", $"Everyone was to be moved to {to} {Ago(weren.Value)} ago, and weren't", "They're where they were, and nothing was lost.",
                            "Admin → Backup city says why. Once that's put right, ask for it again.", Value: Js.Round(weren.Value / 1000))
                        : looked is null
                            ? new("backups.city", AreaBack, "warn", "Nobody's looked at the backup city yet", "It's looked at once a day, between 10 am and 4 pm in Brisbane. Until it has been, nobody can be moved to it.", GitHub)
                            : looked > CityWords.Check * 60 * Min
                                ? new("backups.city", AreaBack, "warn", $"The backup city hasn't been looked at for {Ago(looked.Value)}", "It's looked at once a day, so something's keeping that from happening.",
                                    $"{GitHub} In Google Cloud → Cloud Run → Jobs, the log of \"city\" says what it found.", Value: Js.Round(looked.Value / 1000))
                                : problems.Count > 0
                                    ? new("backups.city", AreaBack, "warn", $"{there} isn't ready to take over", $"{string.Join(". ", problems)}.", $"infra/README.md, \"The backup city\", says what to do about each. {GitHub}", Value: problems.Count)
                                    : new("backups.city", AreaBack, "ok", $"{(here == "sydney" ? "" : $"Everyone's in {Name(here)}, and ")}{there}'s ready to take {(here == "sydney" ? "over" : "them back")}"
                                        + (behind is { } by ? $" (its copy is {CityWords.BehindBy(by)} behind)" : from is { } f ? $", from a backup taken {Ago(f)} ago" : ""), Value: Js.Round(looked.Value / 1000)));
            }
            foreach (var (kind, isOn, most) in ((string, bool, double)[])[("copied", has.Copies, CityWords.Copy * 60 * Min), ("sealed", has.Sealed, CityWords.Sealed * 60 * Min),
                ("restored", has.Restores, CityWords.Restored * 24 * 60 * Min), ("opened", has.Sealed && has.Restores, CityWords.Restored * 24 * 60 * Min)])
            {
                if (!isOn) continue;
                var nightly = kind is "copied" or "sealed";
                var log = $"In Google Cloud → Cloud Run → Jobs, the log of \"backup\" says why. The clock tries again the next {(nightly ? "night" : "Tuesday, Wednesday or Thursday")}.";
                var it = runs?[kind] as JsonObject;
                var last = it?["last"] as JsonObject;
                var good = Past((it?["good"] as JsonObject)?["ended_at"]);
                var bad = last?["ok"] is JsonValue okv && okv.GetValueKind() == System.Text.Json.JsonValueKind.False ? Past(last["ended_at"]) : null;
                var (key, words) = ($"backups.{kind}", TextOf(last?["words"]) is { } lw ? ErrorTrack.Scrub(lw, 300) : null);
                string T(string how, double was) => CityWords.Said(kind, how).Replace("{t}", Ago(was), StringComparison.Ordinal);
                Add(bad is not null && (!nightly || (good ?? double.PositiveInfinity) > 3 * most)
                    ? new(key, AreaBack, "fail", T("wrong", bad.Value), words, log, Value: Js.Round(bad.Value / 1000))
                    : good is not null && nightly && good > 3 * most
                        ? new(key, AreaBack, "fail", T("late", good.Value), "If the database were lost now, that's how much would go with it.", log, Value: Js.Round(good.Value / 1000))
                        : bad is not null
                            ? new(key, AreaBack, "warn", T("wrong", bad.Value), words, log, Value: Js.Round(bad.Value / 1000))
                            : good is null
                                ? new(key, AreaBack, "warn", CityWords.Said(kind, "never"), nightly ? "It's done every night." : "It's done once a month, on a Tuesday, Wednesday or Thursday.",
                                    "If it stays like this for a week, look in Google Cloud → Cloud Run → Jobs at the log of \"backup\".")
                                : good > most
                                    ? new(key, AreaBack, "warn", T("late", good.Value), null, log, Value: Js.Round(good.Value / 1000))
                                    : new(key, AreaBack, "ok", T("good", good.Value), Value: Js.Round(good.Value / 1000)));
            }
        }

        // ---- Setup (the live site only)
        const string AreaSet = "Setup";
        if (!setup.Production)
        {
            Add(new("setup.mode", AreaSet, "off", "Setup is checked on the live site only", setup.TestMode ? "This copy is in test mode (no real payments, SMS or ID checks)." : null));
        }
        else
        {
            var mode = new List<string>();
            if (setup.TestMode) mode.Add(W("testMode"));
            if (setup.Stripe == "test") mode.Add(W("stripeTest"));
            if (LocalSite().IsMatch(setup.SiteUrl)) mode.Add(W("localSite"));
            Add(mode.Count > 0
                ? new("setup.mode", AreaSet, "fail", mode[0].Split(':')[0], string.Join(". ", mode) + ".", W("changeSetting"))
                : new("setup.mode", AreaSet, "ok", "Live mode, with live payments"));
            var missing = new List<string>();
            if (setup.Stripe == "missing") missing.Add(W("noStripe"));
            if (setup.Stripe != "missing" && !setup.StripeWebhook) missing.Add(W("noWebhook"));
            if (!setup.Email) missing.Add(W("noEmail"));
            if (!setup.SmsVerify) missing.Add(W("noVerify"));
            if (!setup.Sms) missing.Add(W("noSms"));
            if (!setup.CronSecret) missing.Add(W("noClock"));
            Add(missing.Count > 0
                ? new("setup.keys", AreaSet, "fail", $"{Plural(missing.Count, "service")} not connected", string.Join(". ", missing) + ".", W("addKeys"))
                : new("setup.keys", AreaSet, "ok", "Payments, email and SMS are all connected"));
            var marks = s["marks"] as JsonObject;
            var good = (marks?["stripe_webhook"] as JsonObject)?["at"];
            var badAge = Since((marks?["stripe_webhook_bad"] as JsonObject)?["at"], now);
            var rejected = badAge is { } ba && ba < 24 * 60 * Min && (!Js.Truthy(good) || Js.DateMs(Js.String(good)) < now - (24 * 60 * Min));
            if (setup.Stripe != "missing" && setup.StripeWebhook)
            {
                Add(rejected
                    ? new("setup.stripe_webhook", AreaSet, "warn", "Stripe's messages are being turned away",
                        $"The last one was {Ago(Truthy(badAge) ? badAge!.Value : 0)} ago and none has been accepted in the last day, so ID checks and some payments won't update.", W("webhookSecret"))
                    : new("setup.stripe_webhook", AreaSet, "ok", Js.Truthy(good) ? $"Stripe's messages arrive (last {Ago(now - Js.DateMs(Js.String(good)))} ago)" : "No Stripe messages turned away"));
            }
            // The Terms, every invoice and the footer print these: an invoice without the real legal name and ABN isn't a
            // valid tax invoice, and "[1300 XXX XXX]" on the scam warning tells people to call nobody.
            var placeholders = setup.Business ?? [];
            Add(placeholders.Count > 0
                ? new("setup.business", AreaSet, "fail", "Business details still show placeholders",
                    $"{string.Join(", ", placeholders)} {(placeholders.Count == 1 ? "still shows its" : "still show their")} placeholder in the Terms, invoices, emails and the footer.", W("business"))
                : new("setup.business", AreaSet, "ok", "Business details are filled in"));
            // A sender name is at most 11 characters, and since 1 July 2026 it must be on the ACMA's SMS Sender ID Register
            // or phones show "Unverified" (a scam signal, on the very messages that carry release codes).
            var sender = setup.SmsSender ?? "";
            if (sender.Length > 0 && AsciiLetter().IsMatch(sender))
            {
                Add(sender.Length > 11 || !SenderName().IsMatch(sender)
                    ? new("setup.sms_sender", AreaSet, "warn", "The SMS sender name won't work", $"\"{sender}\" is {sender.Length} characters; a sender name can have at most 11 letters, numbers and spaces.",
                        $"Register a name of 11 characters or fewer (for example Tyrebiter) on the ACMA's SMS Sender ID Register through Twilio, then set it as {W("smsFrom")}, or send from a number.")
                    : new("setup.sms_sender", AreaSet, "ok", $"Texts come from \"{sender}\"", "Check it's on the ACMA's SMS Sender ID Register, or phones show \"Unverified\"."));
            }
            // The website falls back to the clock's secret; the API has no fallback on the live site, so without its own
            // secret an email with an unsubscribe link can't be sent at all.
            Add(setup.LinkSecret
                ? new("setup.secrets", AreaSet, "ok", "Email links have their own secret")
                : cloud
                    ? new("setup.secrets", AreaSet, "fail", "Email links can't be signed", "Without the link secret, emails that carry an unsubscribe or alert-settings link can't be sent.",
                        "Terraform makes it (link-secret in Secret Manager): run terraform apply in infra/ again, then deploy.")
                    : new("setup.secrets", AreaSet, "warn", "Email links are signed with the clock's secret", null,
                        "Add a separate LINK_SECRET (any long random text) in Vercel. Existing unsubscribe links will stop working, so do it before launch."));
            // Signing in through the API: Supabase limits sign-ins, codes and refreshes per address. With a secret key and
            // IP forwarding on, that's each member's own; with any other key every member counts as the API's one address,
            // and a busy evening turns people away. Our own sign-in (from the data move) keeps its limits itself, per person.
            if (setup.SignIn is { Length: > 0 } signIn)
                Add(signIn == "own"
                    ? new("setup.signin", AreaSet, "ok", "Members log in through our own sign-in", "Passwords, second steps and sessions are kept in our own database, and logging in is limited per person.")
                    : signIn == "missing"
                    ? new("setup.signin", AreaSet, "fail", "Members can't sign in", "The API has no sign-in service, so joining, signing in and resetting a password through it don't work.",
                        "Add Supabase's secret key (sb_secret_…) as supabase-secret-key in Secret Manager and supabase_url in terraform.tfvars (infra/README.md, step 4), then run terraform apply.")
                    : signIn == "shared"
                        ? new("setup.signin", AreaSet, "warn", "Every sign-in counts as one address", "Supabase limits sign-ins per address. With this key they all come from the API's address, so at busy times members are turned away.",
                            "Put a secret key (sb_secret_…) in supabase-secret-key, then turn on Authentication → Rate Limits → Enable IP address forwarding in Supabase.")
                        : new("setup.signin", AreaSet, "ok", "Sign-ins count each member's own address", "Check that Authentication → Rate Limits → Enable IP address forwarding is on in Supabase."));
        }

        // ---- Public holidays (business days: a sale's pay-by date, the 2 business days before a seller can say their buyer
        // hasn't answered and, in the agent model, a buyer's cooling-off period after an auction): running out is
        // silent, so it's a check
        if (s["holidays"] is JsonObject hol)
        {
            var untilText = Js.Truthy(hol["until"]) ? Js.String(hol["until"]) : null;
            double? until = untilText is null ? null : Js.DateMs(untilText + "T00:00:00+10:00");
            var daysLeft = until is not { } u ? -1 : RoundKeepingSign((u - now) / (24 * 60 * Min));
            // a missing count is never under 5 (undefined < 5 is false in JavaScript); a null one is 0
            var states = hol.ContainsKey("states") ? Js.Number(hol["states"]) : double.NaN;
            Add(daysLeft < 0
                ? new("setup.holidays", AreaSet, "fail", "No public holidays are listed",
                    market
                        ? "The date a buyer pays the seller by, and the 2 business days before a seller can tell us their buyer hasn't answered, count business days. With nothing listed, both count public holidays as ordinary working days."
                        : "Payment due dates and the cooling-off period after an auction count business days. With nothing listed, both count public holidays as ordinary working days, so a cooling-off period can end before the buyer's right to cancel does.",
                    "Add next year's dates to the public_holidays table, with the state each one applies in ('' means every state). Fair Work publishes them per state.")
                : daysLeft < 90
                    ? new("setup.holidays", AreaSet, "warn", $"Public holidays run out in {Plural(daysLeft, "day")}",
                        $"The last one listed is {Js.String(hol["until"])}. After that, business days{(market ? "" : " and cooling-off periods")} stop skipping holidays.",
                        "Add next year's dates to the public_holidays table, with the state each one applies in. Fair Work publishes them per state.")
                    : new("setup.holidays", AreaSet, "ok", $"Public holidays listed to {Js.String(hol["until"])}",
                        !market && states < 5 ? $"Only {Plural(states, "state")} has its own dates; the cooling-off period after an auction is counted in the buyer's state." : null));
        }

        // ---- The money ledger (migration 71): checked once a day by the clock (and on Admin → Money); nothing shows until it
        // has been checked once
        if ((s["marks"] as JsonObject)?["ledger"] is JsonObject lg && Js.Truthy(lg["at"]))
        {
            const string AreaMoney = "Money";
            var wrong = LedgerProblems(lg["value"] as JsonObject);
            var age = now - Js.DateMs(Js.String(lg["at"]));
            Add(wrong.Count > 0
                ? new("money.ledger", AreaMoney, "fail", "The money ledger doesn't add up", string.Join(" ", wrong),
                    "Open Admin → Money to see the books, and ask Claude about it. Something moved money without the ledger knowing.")
                : !(age <= 50 * 3600_000)
                    ? new("money.ledger", AreaMoney, "warn", $"The money ledger hasn't been checked for {Ago(age)}", "The clock checks it once a day, after 2 am.",
                        "Press Check now on Admin → Money. If the clock is running, look for its errors below.")
                    : new("money.ledger", AreaMoney, "ok", "The money ledger adds up",
                        $"Checked {Ago(age)} ago: every journal balances, every money row is posted, and each member's ledger is their balance."));
        }

        // ---- Matching with Stripe (migration 72): the clock reads Stripe's own record every hour (and on Admin → Money);
        // nothing shows until it has run once
        if ((s["marks"] as JsonObject)?["stripe"] is JsonObject sm && Js.Truthy(sm["at"]))
        {
            const string AreaMoney = "Money";
            var v = sm["value"] as JsonObject;
            double N(string k)
            {
                var x = Js.Number(v?[k]);
                return double.IsNaN(x) ? 0 : Math.Max(0, Js.Round(x));
            }
            double open = N("problems"), healed = N("healed");
            var age = now - Js.DateMs(Js.String(sm["at"]));
            Add(open != 0
                ? new("money.stripe", AreaMoney, "fail", $"{Plural(open, "line")} from Stripe {(open == 1 ? "needs" : "need")} a person",
                    "Each one says what it is: a card payment we haven't recorded or that doesn't match, a card refund, a dispute, or something else Stripe did that isn't in the books.",
                    "Open Admin → Money. Put each one right (on Stripe or here), then mark it dealt with and say how.")
                : !(age <= 3 * 3600_000)
                    ? new("money.stripe", AreaMoney, "warn", $"We haven't matched with Stripe for {Ago(age)}", "The clock matches with Stripe every hour.",
                        "Press Match with Stripe now on Admin → Money. If Stripe doesn't answer, check its key; if the clock is running, look for its errors below.")
                    : healed != 0
                        ? new("money.stripe", AreaMoney, "warn", $"Stripe's webhook missed {Plural(healed, "card payment")}",
                            $"We recorded {(healed == 1 ? "it" : "them")} from Stripe's own record when we matched {Ago(age)} ago, so nobody is out of pocket, but they waited up to an hour.",
                            W("webhookSecret"))
                        : new("money.stripe", AreaMoney, "ok", "Stripe matches our books",
                            $"Matched {Ago(age)} ago: every card payment Stripe took is recorded, and its fees and payouts are in the books."));
        }

        // ---- Matching the bank statement (migration 73): staff upload it on Admin → Money; nothing shows until the first upload
        if ((s["marks"] as JsonObject)?["bank"] is JsonObject bk && Js.Truthy(bk["at"]))
        {
            const string AreaMoney = "Money";
            var x = Js.Number((bk["value"] as JsonObject)?["problems"]);
            var open = double.IsNaN(x) ? 0 : Math.Max(0, Js.Round(x));
            var age = now - Js.DateMs(Js.String(bk["at"]));
            Add(open != 0
                ? new("money.bank", AreaMoney, "fail", $"{Plural(open, "line")} on the bank statement {(open == 1 ? "needs" : "need")} a person",
                    "Each one says what it is: money in that names no top-up or doesn't fit one, a payment out we can't match to a cash-out, or something else the bank did.",
                    "Open Admin → Money. Put each one right (a top-up recorded on Balances, a word with the member), then mark it dealt with and say how.")
                : !(age <= 4 * 24 * 3600_000)
                    ? new("money.bank", AreaMoney, "warn", $"The bank statement hasn't been uploaded for {Ago(age)}",
                        "PayID and bank top-ups wait for the statement, unless someone records them by hand on Balances.",
                        "Download the latest statement from internet banking as a CSV file and upload it on Admin → Money.")
                    : new("money.bank", AreaMoney, "ok", "The bank statement matches our books",
                        $"Uploaded {Ago(age)} ago: every line is matched to a top-up, a cash-out or one of Stripe's payouts, or dealt with."));
        }

        // ---- The prices (migration 74): the clock writes a planned change into the settings just after midnight and checks
        // the settings hold the catalogue's prices; nothing shows until it has run once
        if ((s["marks"] as JsonObject)?["catalogue"] is JsonObject pc && Js.Truthy(pc["at"]))
        {
            const string AreaMoney = "Money";
            var wrong = PricesProblems(pc["value"] as JsonObject);
            var age = now - Js.DateMs(Js.String(pc["at"]));
            Add(wrong.Count != 0
                ? new("money.prices", AreaMoney, "fail", $"{Plural(wrong.Count, "price")} changed outside Prices",
                    string.Join(" ", wrong.Take(3)) + (wrong.Count > 3 ? $" And {Js.NumberToString(wrong.Count - 3)} more." : ""),
                    "Members weren't told as the Terms promise. Open Admin → Prices and put the catalogue's prices back, then plan the change there.")
                : !(age <= 50 * 3600_000)
                    ? new("money.prices", AreaMoney, "warn", $"The prices haven't been checked for {Ago(age)}",
                        "The clock checks them just after midnight, when it starts any planned change.",
                        "Press Check now on Admin → Prices. If the clock is running, look for its errors below.")
                    : new("money.prices", AreaMoney, "ok", "Every price is what Prices says",
                        $"Checked {Ago(age)} ago: members are charged the catalogue's prices, and every change was planned with its notice."));
        }

        // ---- What's on show (migration 83): each night the clock checks that no live listing shows more than was paid for
        // or given, and no store is on show past what's been paid for; nothing shows until it has run once
        if ((s["marks"] as JsonObject)?["entitlements"] is JsonObject en && Js.Truthy(en["at"]))
        {
            const string AreaMoney = "Money";
            var v = en["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var listings = Count("listings");
            var stores = Count("stores");
            var shown = EntitlementProblems(v).Take(3).ToList();
            var more = listings + stores - shown.Count;
            var age = now - Js.DateMs(Js.String(en["at"]));
            Add(listings != 0 || stores != 0
                ? new("money.entitlements", AreaMoney, "fail",
                    $"{string.Join(" and ", new[] { listings != 0 ? Plural(listings, "listing") : "", stores != 0 ? Plural(stores, "store") : "" }.Where((x) => x.Length > 0))} on show beyond what was paid for or given",
                    string.Join(" ", shown) + (more > 0 ? $" And {Js.NumberToString(more)} more." : ""),
                    "Open each listing on Admin → Listings and give it what it shows (saying why), or put it back. For a store, check its payments on Admin → Stores.")
                : !(age <= 50 * 3600_000)
                    ? new("money.entitlements", AreaMoney, "warn", $"What's on show hasn't been checked for {Ago(age)}",
                        "The clock checks every live listing and every store on show each night.",
                        "If the clock is running, look for its errors below.")
                    : new("money.entitlements", AreaMoney, "ok", "Everything on show was paid for or given",
                        $"Checked {Ago(age)} ago: every live listing's package and extras, and every store on show, has a payment or a free promotion behind it."));
        }

        // ---- Month-end (migration 172): each night the clock looks for a month that's been over for a while and isn't closed,
        // and holds every closed month to the books as they are now (nothing we have can change one, so a difference is a fault).
        // Nothing shows until the first month's been closed
        if ((s["marks"] as JsonObject)?["month_end"] is JsonObject mb && Js.Truthy(mb["at"]) && mb["value"] is JsonObject mv
            && mv["used"] is JsonValue used && used.GetValueKind() == JsonValueKind.True)
        {
            const string AreaMoney = "Money";
            static string Name(JsonNode? m) => MonthOf().Match(m is null ? "" : Js.String(m)) is { Success: true } x
                && int.Parse(x.Groups[2].ValueSpan, CultureInfo.InvariantCulture) is >= 1 and <= 12 and var k ? $"{MonthNames[k - 1]} {x.Groups[1].Value}" : "A month";
            var changed = mv["changed"] as JsonArray ?? [];
            var since = Js.Number(mv["days"]) is var dn && double.IsNaN(dn) ? 0 : Math.Max(0, Js.Round(dn));
            var age = now - Js.DateMs(Js.String(mb["at"]));
            var isOpen = Js.Truthy(mv["open"]);
            Add(changed.Count > 0
                ? new("money.month_end", AreaMoney, "fail", $"{Name(changed[0])} has changed since it was closed",
                    $"{(changed.Count > 1 ? $"So have {Js.NumberToString(changed.Count - 1)} more. " : "")}What's in the books now isn't what was closed, and what your accountant was given.",
                    "Ask Claude about it. Nothing on the site can change a closed month, so something reached the books another way.")
                : !(age <= 50 * 3600_000)
                    ? new("money.month_end", AreaMoney, "warn", $"Month-end hasn't been checked for {Ago(age)}",
                        "The clock checks the closed months each night.", "If the clock is running, look for its errors below.")
                    : isOpen && since >= 15
                        ? new("money.month_end", AreaMoney, "warn", $"{Name(mv["open"])} hasn't been closed",
                            $"It ended {Plural(since, "day")} ago.", "Open Admin → Month-end: it says what's left to do.")
                        : new("money.month_end", AreaMoney, "ok", "Month-end is up to date",
                            $"Checked {Ago(age)} ago: every closed month is as it was closed{(isOpen ? $", and {Name(mv["open"])} is next" : "")}."));
        }

        // ---- AutoPay (migration 133): every five minutes the clock emails Wednesday's charges and takes Thursday's. One
        // not taken on time is a failure (its member was told what we'd charge), one too late to take a warning; nothing
        // shows until it has run once
        if ((s["marks"] as JsonObject)?["autopay"] is JsonObject ab && Js.Truthy(ab["at"]))
        {
            const string AreaMoney = "Money";
            var v = ab["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var notTaken = Count("overdue");
            var tooLate = Count("late");
            var age = now - Js.DateMs(Js.String(ab["at"]));
            Add(notTaken != 0
                ? new("money.autopay", AreaMoney, "fail", $"{Plural(notTaken, "AutoPay charge")} not taken on time",
                    "Their members were emailed the day before with what we'd charge on Thursday from 9 am Brisbane, and it hasn't been taken.",
                    "If the clock is running, look for its errors below. A charge more than two days late is never taken, and its member is told again before the next one.")
                : tooLate != 0
                    ? new("money.autopay", AreaMoney, "warn", $"{Plural(tooLate, "AutoPay charge")} too late to take this week",
                        "The clock wasn't running when they were due, so they weren't taken. Their members still owe it, and they're told again before next week's charge.",
                        "Look at the clock's last hour below to see when it stopped.")
                    : !(age <= 30 * Min)
                        ? new("money.autopay", AreaMoney, "warn", $"AutoPay hasn't run for {Ago(age)}",
                            "The clock runs it every five minutes: the emails on Wednesday and the charges on Thursday.",
                            "If the clock is running, look for its errors below.")
                        : new("money.autopay", AreaMoney, "ok", "AutoPay is up to date",
                            $"{Plural(Count("on"), "member")} with it on. In the last week, {Plural(Count("paid"), "charge")} paid and {Plural(Count("failed"), "charge")} didn't go through."));
        }

        // ---- Card payments Stripe never told us the end of (migration 176)
        if ((s["marks"] as JsonObject)?["payment_waits"] is JsonObject pw && Js.Truthy(pw["at"])) Add(PaymentWaitsCheck(pw["value"] as JsonObject));

        // ---- Sellers' appointment form (Queensland Form 9, the agent model's): it prints our motor dealer licence number
        // and its expiry (the runner leaves this out in the marketplace, where we hold no licence)
        if (s["form9"] is JsonObject f9)
        {
            var expiry = Js.String(f9["expiry"]);
            double? exp = DayOnly().IsMatch(expiry) ? Js.DateMs(expiry + "T23:59:59+10:00") : null;
            double? days = exp is not { } e ? null : Math.Floor((e - now) / (24 * 60 * Min));
            Add(Js.Trim(Js.String(f9["no"])).Length == 0 || days is null
                ? new("setup.form9", AreaSet, setup.Production ? "fail" : "warn", "Sellers can't sign their appointment yet",
                    "Queensland's appointment form (Form 9) prints our motor dealer licence number and its expiry date, and they aren't set. Until they are, sellers can't sign and nothing can be listed.",
                    "Add them in Admin → Settings, under Sellers' appointment form.")
                : days < 0
                    ? new("setup.form9", AreaSet, "fail", "Our motor dealer licence has expired",
                        $"The expiry date in Settings is {expiry}. We can't take appointments or sell for anyone without a current licence.",
                        "Renew the licence with the Office of Fair Trading, then update the expiry date in Admin → Settings.")
                    : days <= 60
                        ? new("setup.form9", AreaSet, "warn", $"Our motor dealer licence expires in {Plural(days.Value, "day")}",
                            $"The expiry date in Settings is {expiry}, and every new seller's appointment form prints it.",
                            "Renew it with the Office of Fair Trading, then update the expiry date in Admin → Settings.")
                        : new("setup.form9", AreaSet, "ok", "Sellers' appointment forms carry our licence details"));
        }

        // ---- Nightly jobs (each one is due at a Brisbane time and records the day it ran)
        var jobs = s["jobs"] as JsonObject;
        var lateJobs = new[] { ("metrics_backfill", "Overnight numbers", 0, 20), ("seo_audit", "SEO audit", 3, 10), ("insights", "Morning insights", 6, 30) }
            .Where((j) => (Js.Truthy(jobs?[j.Item1]) ? Js.String(jobs![j.Item1]) : "") != clock.Day && (clock.Hour * 60) + clock.Minute >= ((j.Item3 + 2) * 60) + j.Item4).ToList();
        Add(lateJobs.Count > 0
            ? new("jobs.daily", "Background jobs", "warn", $"{string.Join(", ", lateJobs.Select((j) => j.Item2))} didn't run today",
                "They run from the clock after their time each night; if the clock is fine, one of them is failing.", "Look for clock errors below, or press the job's button on Insights or SEO.")
            : new("jobs.daily", "Background jobs", "ok", "Last night's jobs all ran"));

        // ---- The automatic checks (migration 98): the API's clock says how they're going every minute; nothing shows
        // until it has said once
        if ((s["marks"] as JsonObject)?["screening"] is JsonObject sc && Js.Truthy(sc["at"]))
        {
            const string AreaJobs = "Background jobs";
            var v = sc["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var age = now - Js.DateMs(Js.String(sc["at"]));
            var waited = Count("oldest");
            var failed = Count("failed");
            var ready = v?["ready"] is JsonValue r && r.GetValueKind() == System.Text.Json.JsonValueKind.True;
            Add(!ready
                ? new("jobs.screening", AreaJobs, "warn", "The automatic checks are off",
                    "Claude isn't looking over new listings, photos, questions and answers, so only what members report comes to the queue.",
                    $"Set {W("askKey")}, or switch the checks back on (the screening setting).")
                : !(age <= 15 * Min)
                    ? new("jobs.screening", AreaJobs, "warn", $"The automatic checks haven't run for {Ago(age)}",
                        "The clock runs them every minute.", "If the clock is running, look for its errors below.")
                    : waited > 3600
                        ? new("jobs.screening", AreaJobs, "warn", $"The automatic checks are behind: {Plural(Count("waiting"), "listing or question", "listings or questions")} waiting",
                            $"The oldest has waited {Ago(waited * 1000)}. New listings, photos and questions go unchecked until they catch up.",
                            "Look for the clock's errors below. If Claude is answering slowly, they catch up by themselves.")
                        : failed != 0
                            ? new("jobs.screening", AreaJobs, "warn", $"Claude couldn't do {Plural(failed, "check")}",
                                "Each is in the queue for one of us to look at instead.",
                                "Open them from Admin → Queue, under Automatic checks: say it looks fine, or check it again. If many fail, look at the clock's errors below.")
                            : new("jobs.screening", AreaJobs, "ok", "Claude is checking new listings, photos and questions",
                                $"{Plural(Count("checked"), "check")} in the last day, {Js.Locale(Count("flagged"))} flagged for the team."));
        }
        // ---- Background checks on vehicles (migration 157): the API's clock says every minute whether a supplier's
        // connected and what's waiting; nothing shows until it has said once
        if ((s["marks"] as JsonObject)?["background"] is JsonObject bg && Js.Truthy(bg["at"]))
        {
            const string AreaJobs = "Background jobs";
            var v = bg["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var age = now - Js.DateMs(Js.String(bg["at"]));
            var waited = Count("oldest");
            var failed = Count("failed");
            var said = TextOf(v?["problem"]) is { Length: > 0 } problem ? $" The last one said: “{ErrorTrack.Scrub(problem, 160)}”." : "";
            Add(!IsTrue(v?["ready"])
                ? new("jobs.background", AreaJobs, "warn", "Background checks on vehicles are off",
                    "No supplier is connected, so listings don't say whether a vehicle is recorded as stolen or written off, or has money owing.",
                    "Choose a supplier and connect it (infra/README.md, step 21).")
                : IsTrue(v?["off"])
                    ? new("jobs.background", AreaJobs, "warn", "Background checks on vehicles are switched off",
                        "A supplier is connected, but our team turned the checks off.", "Switch them back on in Admin → Vehicle checks.")
                    : NotCovered(v?["why_off"]) is { } why
                        ? new("jobs.background", AreaJobs, "warn", "Background checks on vehicles are off", why.Detail, why.Fix)
                    : !(age <= 15 * Min)
                        ? new("jobs.background", AreaJobs, "warn", $"Background checks haven't run for {Ago(age)}",
                            "The clock runs them every minute.", "If the clock is running, look for its errors below.")
                        : waited > 3600
                            ? new("jobs.background", AreaJobs, "warn", $"Background checks are behind: {Plural(Count("waiting"), "vehicle")} waiting",
                                $"The oldest has waited {Ago(waited * 1000)}.{said}",
                                "They catch up by themselves once the supplier answers. If it goes on, look at the supplier's own status page.")
                            : failed != 0
                                ? new("jobs.background", AreaJobs, "warn", $"{Plural(failed, "background check")} couldn't be done",
                                    $"Each was tried 5 times in the last day, so its listing says the records couldn't be read.{said}",
                                    "Check the supplier's own status page and its key, then check each one again from its listing's staff page.")
                                : new("jobs.background", AreaJobs, "ok", "Background checks on vehicles are running",
                                    $"{Plural(Count("done"), "check")} in the last day{(IsTrue(v?["owing"]) ? "" : ", without money owing: the supplier isn't set up for it")}."));
        }
        // ---- Vehicle history reports (migration 160): bought ones, read as they're paid for. Off without a supplier is said
        // above already, so this shows once there's one, or once somebody has bought one
        if (s["marks"]?["vehicle_reports"] is JsonObject vr && Js.Truthy(vr["at"]) && (IsTrue((vr["value"] as JsonObject)?["ready"]) || Js.Number((vr["value"] as JsonObject)?["waiting"]) > 0))
        {
            const string AreaJobs = "Background jobs";
            var v = vr["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var age = now - Js.DateMs(Js.String(vr["at"]));
            var waited = Count("oldest");
            var failed = Count("failed");
            var ready = IsTrue(v?["ready"]);
            var said = TextOf(v?["problem"]) is { Length: > 0 } problem ? $" The last one said: “{ErrorTrack.Scrub(problem, 160)}”." : "";
            var uncovered = NotCovered(v?["why_off"]);
            var team = TextOf((v?["why_off"] as JsonObject)?["why"]) == "team";
            Add(!(age <= 15 * Min)
                ? new("jobs.reports", AreaJobs, "warn", $"History reports haven't run for {Ago(age)}",
                    "The clock looks for paid ones every minute.", "If the clock is running, look for its errors below.")
                : waited > 900
                    ? new("jobs.reports", AreaJobs, "fail", $"{Plural(Count("waiting"), "history report")} paid for and not delivered",
                        $"The oldest has waited {Ago(waited * 1000)}. Each is given back by itself after 5 tries.{said}", "Check the supplier's own status page and its key.")
                    : !ready || uncovered is not null || team
                        ? new("jobs.reports", AreaJobs, "warn", "History reports are off",
                            uncovered?.Detail ?? (ready ? "Our team turned them off, so nobody can buy one." : "No supplier is connected, so nobody can buy one."),
                            uncovered?.Fix ?? (ready ? "Switch them back on in Admin → Vehicle checks." : "Connect one (infra/README.md, step 21)."))
                        : failed != 0
                            ? new("jobs.reports", AreaJobs, "warn", $"{Plural(failed, "history report")} couldn't be done",
                                $"Each was tried 5 times in the last day, and its buyer has their money back.{said}", "Check the supplier's own status page and its key.")
                            : new("jobs.reports", AreaJobs, "ok", "History reports are being delivered", $"{Plural(Count("done"), "report")} in the last day."));
        }
        // ---- Value my car by number plate (migration 161): shown once a valuer's connected (by make and model it needs nobody)
        if (s["marks"]?["car_valuer"] is JsonObject cv && Js.Truthy(cv["at"]) && IsTrue((cv["value"] as JsonObject)?["ready"]))
        {
            const string AreaJobs = "Background jobs";
            var v = cv["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var (failed, done, off) = (Count("failed"), Count("done"), TextOf(v?["why_off"]));
            var said = TextOf(v?["problem"]) is { Length: > 0 } problem ? $" The last one said: “{ErrorTrack.Scrub(problem, 160)}”." : "";
            Add(off is "costs" or "budget"
                ? new("jobs.valuer", AreaJobs, "warn", "Number plates can't be valued yet",
                    off == "costs" ? "A valuer is connected, but what each one costs us isn't filled in." : "A valuer is connected, but the most to spend on it in a month isn't filled in.",
                    "Fill it in on Admin → Vehicle checks.")
                : failed != 0 && failed >= done
                    ? new("jobs.valuer", AreaJobs, "warn", $"{Plural(failed, "number plate")} couldn't be valued",
                        $"{(done == 0 ? "None" : Js.Locale(done))} could be, in the last day.{said}", "Check the valuer's own status page and its key.")
                    : new("jobs.valuer", AreaJobs, "ok",
                        off == "spent" ? "This month's money for valuing number plates is spent" : off is "team" or "page" ? "Valuing number plates is switched off" : "Number plates can be valued",
                        $"{Plural(done, "number plate")} in the last day.{(off == "spent" ? " It's back on the 1st, and by make and model it carries on." : "")}"));
        }
        // ---- Couriers (migration 162): shown once a courier company's connected, while one's only practising on a site that takes
        // real money (it sends nobody, so none is booked), or while a booking someone's paid for waits for one
        var courierMark = (s["marks"]?["courier"] as JsonObject)?["value"] as JsonObject;
        var practising = courierMark is not null && !IsTrue(courierMark["ready"]) && TextOf((courierMark["why_off"] as JsonObject)?["why"]) == "practice";
        if (s["marks"]?["courier"] is JsonObject cr && Js.Truthy(cr["at"]) && (IsTrue((cr["value"] as JsonObject)?["ready"]) || practising || Js.Number((cr["value"] as JsonObject)?["waiting"]) > 0))
        {
            const string AreaJobs = "Background jobs";
            var v = cr["value"] as JsonObject;
            double Count(string k) { var x = Js.Number(v?[k]); return double.IsNaN(x) ? 0 : Math.Max(0, Math.Round(x, MidpointRounding.AwayFromZero)); }
            var age = now - Js.DateMs(Js.String(cr["at"]));
            var (waited, failed, done, behind, ready) = (Count("oldest"), Count("failed"), Count("done"), Count("late"), IsTrue(v?["ready"]));
            var why = TextOf((v?["why_off"] as JsonObject)?["why"]);
            var said = TextOf(v?["problem"]) is { Length: > 0 } problem ? $" The last one said: “{ErrorTrack.Scrub(problem, 160)}”." : "";
            const string Look = "Check the courier company's own status page, our credit account with it, and its key.";
            Add(!(age <= 15 * Min)
                ? new("jobs.courier", AreaJobs, "warn", $"Courier bookings haven't run for {Ago(age)}",
                    "The clock looks at them every minute.", "If the clock is running, look for its errors below.")
                : practising && Count("waiting") == 0
                    ? new("jobs.courier", AreaJobs, "warn", "Couriers are off: the courier company's in its practice mode",
                        "It sends nobody, so none is booked while members pay with real money.", "Take it out of its practice mode once you've tried it (infra/README.md, step 26).")
                : !ready || waited > 900
                    ? new("jobs.courier", AreaJobs, "fail", $"{Plural(Count("waiting"), "courier")} paid for and not booked",
                        practising ? "The courier company's in its practice mode, which sends nobody. Each is given back by itself after a day."
                            : !ready ? "No courier company is connected any more. Each is given back by itself after a day." : $"The oldest has waited {Ago(waited * 1000)}. Each is given back by itself after 5 tries.{said}",
                        practising ? "Take it out of its practice mode (infra/README.md, step 26)." : !ready ? "Connect one (infra/README.md, step 26)." : Look)
                    : why is "team" or "price"
                        ? new("jobs.courier", AreaJobs, "warn", "Couriers can't be booked",
                            why == "team" ? "Our team turned them off." : "What goes on top of the courier's price isn't filled in, or is too little to cover a card payment.", "Put it right on Admin → Couriers.")
                        : failed != 0 && failed >= done
                            ? new("jobs.courier", AreaJobs, "warn", $"{Plural(failed, "courier")} couldn't be booked",
                                $"{(done == 0 ? "None" : Js.Locale(done))} could be, in the last day. Whoever paid has their money back.{said}", Look)
                            : behind != 0
                                ? new("jobs.courier", AreaJobs, "warn", $"{Plural(behind, "courier booking")} not looked at for 3 hours",
                                    "Each is asked about every hour or two once it's due to be picked up, so its sender and its buyer can be told where it is.",
                                    "It catches up by itself once the courier company answers. If it goes on, look at its status page.")
                                : new("jobs.courier", AreaJobs, "ok", "Couriers are being booked", $"{Plural(done, "booking")} in the last day."));
        }
        // ---- Our own map (build 16, migration 166), drawn on businesses' pages and listings: shown once there's somewhere to
        // keep one. Without it their addresses and directions still show, so nobody's paged.
        if (s["marks"]?["maps"] is JsonObject mp && Js.Truthy(mp["at"]))
        {
            const string AreaJobs = "Background jobs";
            const string Again = "Run the workflow “Map data” on GitHub, which makes a new map and puts it in place (infra/README.md, step 27).";
            var v = mp["value"] as JsonObject;
            var age = now - Js.DateMs(Js.String(mp["at"]));
            var day = TextOf(v?["day"]) is { } d && DayOnly().IsMatch(d) && d.StartsWith("20", StringComparison.Ordinal) ? d : null;
            var old = day is not null && DateTimeOffset.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var made) ? now - made.ToUnixTimeMilliseconds() : double.NaN;
            var from = day is null ? "" : $" of {int.Parse(day[8..], CultureInfo.InvariantCulture)} {MapMonths.ElementAtOrDefault(int.Parse(day[5..7], CultureInfo.InvariantCulture) - 1) ?? ""} {day[..4]}";
            var said = TextOf(v?["problem"]) is { Length: > 0 } problem ? $" It said: “{ErrorTrack.Scrub(problem, 160)}”." : "";
            Add(!(age <= 120 * Min)
                ? new("jobs.maps", AreaJobs, "warn", $"The map hasn't been looked at for {Ago(age)}",
                    "The clock looks every 15 minutes.", "If the clock is running, look for its errors below, and check the API still has the map's bucket (infra/README.md, step 27).")
                : !IsTrue(v?["ready"])
                    ? new("jobs.maps", AreaJobs, "warn", "Businesses' maps can't be drawn", $"Their addresses and directions still show.{said}", Again)
                    : said.Length > 0
                        ? new("jobs.maps", AreaJobs, "warn", "The newest map can't be opened", $"The one before it, from OpenStreetMap's data{from}, is still drawn.{said}", Again)
                        : old > 400.0 * 24 * 60 * Min
                            ? new("jobs.maps", AreaJobs, "warn", "The map's over a year old", $"It's from OpenStreetMap's data{from}, so new streets are missing.", Again)
                            : new("jobs.maps", AreaJobs, "ok", "Businesses' maps are being drawn", $"From OpenStreetMap's data{from}."));
        }
        // ---- Publishers' articles (migration 168): shown while we read any of their feeds, each once an hour. One that hasn't
        // come through for six hours says whose it is and why.
        if (s["marks"]?["article_feeds"] is JsonObject af && Js.Truthy(af["at"]) && Js.Number((af["value"] as JsonObject)?["running"]) > 0)
        {
            const string AreaJobs = "Background jobs";
            var v = af["value"] as JsonObject;
            var age = now - Js.DateMs(Js.String(af["at"]));
            var waiting = WholeOf(v?["waiting"]);
            var failing = (v?["failing"] as JsonArray ?? []).OfType<JsonObject>().Where((f) => TextOf(f["name"]) is { Length: > 0 })
                .Select((f) => (Name: ErrorTrack.Scrub(TextOf(f["name"])!, 60), Problem: TextOf(f["problem"]) is { } why ? ErrorTrack.Scrub(why, 160) : "")).ToList();
            Add(!(age <= 180 * Min)
                ? new("jobs.feeds", AreaJobs, "warn", $"Publishers' articles haven't been read for {Ago(age)}", "Each feed is read every hour.", "If the clock is running, look for its errors below.")
                : failing.Count > 0
                    ? new("jobs.feeds", AreaJobs, "warn", failing.Count == 1 ? $"Articles from {failing[0].Name} aren't coming through" : $"Articles from {failing.Count} publishers aren't coming through",
                        string.Join(" ", failing.Take(3).Select((f) => f.Problem.Length > 0 ? $"{f.Name}: {f.Problem}" : $"{f.Name}.")), "Ring them, or turn theirs off on Admin → Articles.")
                    : new("jobs.feeds", AreaJobs, "ok", "Publishers' articles are coming through",
                        waiting > 0 ? $"{Plural(waiting, "article")} waiting for one of you to read and put up." : "None are waiting for one of you."));
        }
        // ---- New cars' versions and prices (migration 168), from whoever gives them to us: read each day, and gone from the
        // showroom once they're a week old. Shown until a month after the last time they came.
        if (s["marks"]?["new_cars"] is JsonObject nc && Js.Truthy(nc["at"]))
        {
            const string AreaJobs = "Background jobs";
            var v = nc["value"] as JsonObject;
            var age = now - Js.DateMs(Js.String(nc["at"]));
            var source = TextOf(v?["source"]) is { Length: > 0 } by ? ErrorTrack.Scrub(by, 60) : "whoever sends them";
            if (age <= 30.0 * 24 * 60 * Min)
                Add(age > 48 * 60 * Min
                    ? new("jobs.new_cars", AreaJobs, "warn", $"New cars' prices haven't been updated for {Ago(age)}",
                        "A price a week old comes off the New Car Showroom by itself. What businesses list here still shows.", $"Check with {source}, and our key with them.")
                    : new("jobs.new_cars", AreaJobs, "ok", "New cars' prices are up to date", $"{Plural(WholeOf(v?["models"]), "model")} from {source}."));
        }
        // ---- The companies we ask things of (migration 176)
        if ((s["marks"] as JsonObject)?["outside"] is JsonObject away && Js.Truthy(away["at"])) Add(OutsideCheck(away["value"] as JsonObject, now));

        // ---- On call (migration 101): each Site health run says who's on call (oncall_tick()); nothing shows until the
        // rota has been used
        if ((s["marks"] as JsonObject)?["oncall"] is JsonObject oc && Js.Truthy(oc["at"]) && IsTrue((oc["value"] as JsonObject)?["used"]))
        {
            const string AreaOnCall = "On call";
            var v = oc["value"] as JsonObject;
            Add(!IsTrue(v?["primary"])
                ? new("oncall.cover", AreaOnCall, "warn", "Nobody's on call right now",
                    "If something breaks, everyone on the team is texted instead.", "Add someone to the rota in Admin → On call.")
                : !IsTrue(v?["texts"])
                    ? new("oncall.cover", AreaOnCall, "warn", "The person on call can't get texts",
                        "Their mobile isn't checked, so a problem only reaches them by email.",
                        "They check their mobile in My Tyrebiter, or someone else goes on call in Admin → On call.")
                    : IsTrue(v?["backup"])
                        ? new("oncall.cover", AreaOnCall, "ok", "Someone's on call, with a backup")
                        : new("oncall.cover", AreaOnCall, "ok", "Someone's on call",
                            "There's no backup, so if they don't say they're on it, it goes to everyone on the team."));
        }
        // ---- The status page kept apart from the site (status.<domain>): the API's clock says every minute how keeping it
        // up to date went ('status_site', or 'status_site_error' when it couldn't); nothing shows until it has said once
        var apart = (s["marks"] as JsonObject)?["status_site"] as JsonObject;
        var apartFailed = (s["marks"] as JsonObject)?["status_site_error"] as JsonObject;
        var keptAt = Js.Truthy(apart?["at"]) ? Js.DateMs(Js.String(apart!["at"])) : double.NaN;
        var failedAt = Js.Truthy(apartFailed?["at"]) ? Js.DateMs(Js.String(apartFailed!["at"])) : double.NaN;
        if (!double.IsNaN(keptAt) || !double.IsNaN(failedAt))
        {
            const string AreaApart = "On call";
            var v = apart?["value"] as JsonObject;
            var failedValue = apartFailed?["value"] as JsonObject;
            var url = TextOf(v?["url"]) is { Length: > 0 } kept ? kept : TextOf(failedValue?["url"]) ?? "";
            var name = url.Length > 0 ? StatusHost(url) : "The status page kept apart from the site";
            var failing = !double.IsNaN(failedAt) && !(failedAt <= keptAt);
            var age = now - keptAt;
            var stale = StatusSiteTimes.StaleMinutes * Min;
            var said = TextOf(failedValue?["error"]) is { Length: > 0 } error ? $"The last try said: “{ErrorTrack.Scrub(error, 240)}”." : "";
            Add(!failing && v?["ready"] is JsonValue ready && ready.GetValueKind() == System.Text.Json.JsonValueKind.False
                ? new("oncall.status_site", AreaApart, "warn", "The status page isn't kept apart from the site yet",
                    "Members can only see it on the site itself, so they can't when Tyrebiter is down.",
                    "Set it up (infra/README.md, step 13), then point its address at it.")
                : failing && !(age <= stale)
                    ? new("oncall.status_site", AreaApart, "fail", double.IsNaN(keptAt) ? $"{name} can't be updated" : $"{name} hasn't been updated for {Ago(age)}",
                        said.Length > 0 ? $"So it tells members Tyrebiter may not be working properly. {said}" : "So it tells members Tyrebiter may not be working properly.",
                        "The API's service account needs to be able to write to the status page's bucket (Terraform gives it that): look at the API's logs for the status page.")
                    : failing
                        ? new("oncall.status_site", AreaApart, "warn", $"{name} couldn't be updated just now",
                            said.Length > 0 ? $"{said} The clock tries again every minute." : "The clock tries again every minute.")
                        : !(age <= stale)
                            ? new("oncall.status_site", AreaApart, "warn", $"{name} hasn't been updated for {Ago(age)}",
                                "The clock updates it every minute, so members are being told Tyrebiter may not be working properly.",
                                "If the clock is running, look for its errors below.")
                            : TextOf(v?["notice"]) is { Length: > 0 } notice
                                ? new("oncall.status_site", AreaApart, "warn", $"A notice is still up on {name}",
                                    $"“{notice}”, put up from GitHub while the site couldn't be used.", "Once everything's working again, take it down in Admin → Site status.")
                                : new("oncall.status_site", AreaApart, "ok", $"{name} is up to date",
                                    "Members can see what's happening there even when the site is down."));
        }
        // ---- The outside watchers (register sections 57 and 133): what GitHub's and Cloudflare's each said last (the mark 'watcher', its 'seen');
        // nothing shows until one has checked in, unless the live API is waiting for it. The website failing from outside while the API answers is
        // a failure here, so On call pages about it, and Cloudflare's says so while it's looking
        var watcher = (s["marks"] as JsonObject)?["watcher"] as JsonObject;
        var watchedAt = Js.Truthy(watcher?["at"]) ? Js.DateMs(Js.String(watcher!["at"])) : double.NaN;
        if (!double.IsNaN(watchedAt))
        {
            var v = watcher!["value"] as JsonObject;
            var age = now - watchedAt;
            var people = v?["people"] is JsonValue pv && pv.GetValueKind() == System.Text.Json.JsonValueKind.Number && double.IsFinite(Js.Number(pv)) ? Js.Number(pv) : 0;
            var seen = v?["seen"] as JsonObject;
            (double Age, bool Key, double Down, bool Met)? Look(string who)
            {
                if (seen is null && who == "github") return (age, IsTrue(v?["key"]), v?["failing"] is JsonArray f && f.Any((x) => TextOf(x) == "web") ? 1 : 0, true);
                var x = seen?[who] as JsonObject;
                var at = TextOf(x?["at"]) is string t ? Js.DateMs(t) : double.NaN;
                return double.IsNaN(at) ? null : (now - at, IsTrue(x!["key"]), x["down"] is JsonValue d && d.GetValueKind() == System.Text.Json.JsonValueKind.Number ? Js.Number(d) : 0,
                    !(x["met"] is JsonValue t2 && t2.GetValueKind() == System.Text.Json.JsonValueKind.False));
            }

            var hub = Look("github");
            var minute = Look("cloudflare");
            var hubOn = hub is { } h && h.Age <= WatchLimits.SilentMinutes * Min;
            var minuteOn = minute is { } m && m.Age <= WatchLimits.MinuteSilent * Min;
            var looking = minute is { } l && l.Age <= WatchLimits.MinuteFresh * Min;
            var failing = looking ? minute!.Value.Down >= 2 : hub is { } once && once.Age <= WatchLimits.FreshMinutes * Min && once.Down >= 1;
            void Watch(string status, string title, string detail, string? fix = null) => Add(new("oncall.watcher", "On call", status, title, detail, fix));
            const string SwitchOn = "In GitHub: Actions → Watch from outside. If it's switched off, switch it on (GitHub switches off scheduled jobs in a public repository after 60 days without changes). If its runs fail, their logs say why.";
            if (!hubOn && !minuteOn)
                Watch("warn", $"Nothing has watched the site from outside for {Ago(age)}",
                    minute is not null ? "Cloudflare's looks every minute and GitHub's every 5, and each checks in here as it does, so they've both stopped, or they can't get in."
                        : "GitHub checks it every 5 minutes and checks in here each time, so it has stopped, or it can't get in.", SwitchOn);
            else if (failing)
                Watch("fail", "The website can't be reached from outside", $"{(looking ? "Cloudflare" : "GitHub")} couldn't load it through Fastly, though the API answered.",
                    "Look at the website's service in Cloud Run (tyrebiter-web), and at Fastly's status for it.");
            else if (!(hubOn && hub!.Value.Key) && !(minuteOn && minute!.Value.Key))
                Watch("warn", "The outside watcher can't text anyone",
                    $"{(hub is { Key: true } ? "Cloudflare's has no Twilio key, and GitHub's has stopped" : "The Twilio key isn't in GitHub's secrets")}, so if the whole site goes down, nobody is texted.", "Add it (infra/README.md, step 14).");
            else if (!(people > 0))
                Watch("warn", "The outside watcher has nobody to text", "Nobody on the team has a checked mobile.", "Check your mobile in My Tyrebiter, then go on call in Admin → On call.");
            else if (minute is not null && !minuteOn)
                Watch("warn", $"Cloudflare's watcher hasn't looked for {Ago(minute.Value.Age)}", "GitHub's is still watching, every 5 minutes at best, so a text about the whole site being down would take longer to come.",
                    "In Cloudflare: Workers → tyrebiter-watcher, whose logs say why. Or put it up again: in GitHub, Actions → Watcher at Cloudflare (infra/README.md, step 31).");
            else if (minute is { Key: false })
                Watch("warn", "Cloudflare's watcher can't text anyone", "It has no Twilio key of its own, so GitHub's does the texting, which takes longer.", "Add it (infra/README.md, step 31).");
            else if (minute is not null && !hubOn)
                Watch("warn", hub is not null ? $"GitHub's watcher hasn't run for {Ago(hub.Value.Age)}" : "GitHub's watcher hasn't checked in yet",
                    "Cloudflare's is still watching, every minute. GitHub's keeps the record of what happened, and does the texting if Cloudflare's stops.", SwitchOn);
            else if (minute is not null && !hub!.Value.Met)
                Watch("warn", "The two watchers outside can't find each other", "GitHub's doesn't know where Cloudflare's is, so if the whole site went down they'd each text, and neither would know who's on it.",
                    "Put its address in the repository's Actions variable WATCH_WORKER (infra/README.md, step 31).");
            else if (minute is not null)
                Watch("ok", "The site's watched from outside, every minute",
                    $"Cloudflare last checked {Ago(minute.Value.Age)} ago, and GitHub, its backup, {Ago(hub!.Value.Age)} ago. If nothing inside the site can text anyone, they text whoever's on call.");
            else
                Watch("ok", "GitHub watches the site from outside", $"It last checked {Ago(age)} ago. If nothing inside the site can text anyone, it texts whoever's on call.");
        }
        else if (setup.Watch && setup.Production)
        {
            Add(new("oncall.watcher", "On call", "warn", "Nothing's watching the site from outside yet",
                "If the whole site goes down, nothing inside it can text anyone.", "Switch on GitHub's watcher (infra/README.md, step 14)."));
        }
        // ---- Replying to say you're on it (register section 58): on-call texts from a number of their own, and Twilio's
        // signature on each reply (the mark 'oncall_reply'); only the API knows, and nothing shows until the rota has been
        // used, or on the live site
        var rotaUsed = (s["marks"] as JsonObject)?["oncall"] is JsonObject rota && Js.Truthy(rota["at"]) && IsTrue((rota["value"] as JsonObject)?["used"]);
        if (setup.Replies is bool replies && (rotaUsed || setup.Production))
        {
            const string AreaReply = "On call";
            var rv = ((s["marks"] as JsonObject)?["oncall_reply"] as JsonObject)?["value"] as JsonObject;
            var last = TextOf(rv?["last"]) is { } l ? Js.DateMs(l) : double.NaN;
            var turnedAway = TextOf(rv?["refused"]) is { } r ? Js.DateMs(r) : double.NaN;
            Add(!replies
                ? new("oncall.replies", AreaReply, "warn", "Whoever's texted can't reply to say they're on it",
                    "On-call texts don't come from a number of their own, so they have to open On call and press “I'm on it”.",
                    "Give on-call texts a number (infra/README.md, step 15).")
                : !double.IsNaN(turnedAway) && now - turnedAway <= 24 * 60 * Min && !(last > turnedAway)
                    ? new("oncall.replies", AreaReply, "warn", "Replies to on-call texts are being turned away",
                        "A reply came in, but Twilio's signature didn't match, so it wasn't read.",
                        $"Check that the Twilio auth token in Secret Manager (twilio-auth-token) is the account's current one, and that the on-call number's incoming messages go to {setup.SiteUrl}/api/oncall/reply (infra/README.md, step 15).")
                    : new("oncall.replies", AreaReply, "ok", "Whoever's texted can reply to say they're on it",
                        double.IsNaN(last) ? "Nobody has replied yet: text TEST to the on-call number to try it." : $"The last reply came in {Ago(now - last)} ago."));
        }
        return output;
    }

    // a JSON string as it is (typeof v === "string"), else null
    /// <summary>A count as the marks keep it: whole, and never under nothing (anything else is none).</summary>
    /// <summary>Card payments Stripe never told us the end of, asked about each minute: shown once there's been one.</summary>
    private static HealthCheck PaymentWaitsCheck(JsonObject? v)
    {
        double open = WholeOf(v?["open"]), oldest = WholeOf(v?["oldest"]) * 1000;
        return open != 0 && oldest > 15 * Min
            ? new("money.payment_waits", "Money", oldest > 60 * Min ? "fail" : "warn", $"{Plural(open, "card payment")} we don't know the end of, the oldest for {Ago(oldest)}",
                "Stripe didn't answer when they were made. Whoever made them was told we'd let them know within a few minutes whether their card was charged.",
                "We ask Stripe again by ourselves. If Stripe's answering and they're still here, look each one up on Stripe's own site by the member's email.", Value: open)
            : new("money.payment_waits", "Money", "ok", "Every card payment's accounted for",
                open != 0 ? $"{Plural(open, "payment")} Stripe didn't answer about {(open == 1 ? "is" : "are")} being checked with them now." : "None are waiting for Stripe to say how they went.", Value: open);
    }

    /// <summary>
    /// The companies we ask things of (src/lib/outside.ts): one that isn't answering is left alone, so nothing else waits on it,
    /// and tried again by itself. It can be us (a key, an account), so somebody's told once it's gone on for half an hour, when
    /// it stops something members do. Shown once any of them ever has.
    /// </summary>
    private static HealthCheck OutsideCheck(JsonObject? v, double now)
    {
        const string Area = "Other companies";
        var gone = (v?["down"] as JsonArray ?? []).OfType<JsonObject>().Select((x) => (Who: OutsideWords.Of(TextOf(x["company"])), From: now - Js.DateMs(Js.String(x["from"])), Why: TextOf(x["why"])))
            .Where((x) => x.Who is not null).Select((x) => (x.Who!.Value.Name, x.Who.Value.Stops, x.Who.Value.Members, Ms: double.IsNaN(x.From) ? 0 : Math.Max(0, x.From), Why: x.Why is null ? "" : ErrorTrack.Scrub(x.Why, 160))).ToList();
        return gone.Count == 0
            ? new("outside.companies", Area, "ok", "Every company we use is answering", Value: 0)
            : new("outside.companies", Area, gone.Any((x) => x.Members && x.Ms > 30 * Min) ? "fail" : "warn",
                gone.Count == 1 ? $"{gone[0].Name} isn't answering" : $"{gone.Count} companies we use aren't answering",
                string.Join(" ", gone.Take(4).Select((x) => $"{x.Name}, for {Ago(x.Ms)}{(x.Why.Length > 0 ? $" ({x.Why})" : "")}. What stops: {x.Stops}.")),
                "We've stopped asking, so nothing else waits on it, and look every minute for it to come back. Check its own status page. If it says it's fine, it's us: check our account with it, and its key.",
                Value: gone.Count);
    }

    /// <summary>One of <c>health_marks</c> as the snapshot has it: when (<c>at</c>) and what (<c>value</c>).</summary>
    private static JsonObject? MarkOf(JsonObject s, string key) => (s["marks"] as JsonObject)?[key] as JsonObject;

    private static double WholeOf(JsonNode? v) => Js.Number(v) is var n && !double.IsNaN(n) ? Math.Max(0, Js.Round(n)) : 0;

    private static string? TextOf(JsonNode? v) => v is JsonValue j && j.GetValueKind() == System.Text.Json.JsonValueKind.String ? (string?)j : null;

    /// <summary>statusHost() in src/lib/statusWords.ts: an address without its "https://" or the slashes after it.</summary>
    public static string StatusHost(string url) => Regex.Replace(Regex.Replace(url, "^https?://", "", RegexOptions.IgnoreCase), @"/+\z", "");

    // v === true
    private static bool IsTrue(JsonNode? v) => v is JsonValue j && j.GetValueKind() == System.Text.Json.JsonValueKind.True;

    // Math.round(), keeping the sign of a negative that rounds to nothing (-0, which toLocaleString writes "-0")
    private static double RoundKeepingSign(double d)
    {
        var r = Js.Round(d);
        return r == 0 && d < 0 ? -0.0 : r;
    }

    private static readonly string[] Ranks = ["fail", "warn", "ok", "off"];

    /// <summary>RANK: fail first, then warn, ok, off.</summary>
    public static int Rank(string status) => Array.IndexOf(Ranks, status);

    /// <summary>
    /// pricesProblems(): the prices the settings hold that aren't the catalogue's (catalogue_check(), kept by the clock),
    /// a sentence each: "Highlight: $12 in the settings, $9 on Prices."
    /// </summary>
    public static List<string> PricesProblems(JsonObject? v) => v?["products"] is JsonArray list
        ? [.. list.OfType<JsonObject>().Select((x) =>
            $"{(x["name"] is null ? "A price" : Js.String(x["name"]))}: {(x["settings"] is null ? "nothing" : Js.String(x["settings"]))} in the settings, {(x["catalogue"] is null ? "nothing" : Js.String(x["catalogue"]))} on Prices.")]
        : [];

    /// <summary>
    /// entitlementProblems(): what's on show beyond what was paid for or given (entitlement_check(), kept by the clock), a
    /// sentence each: "Listing 10842 (2019 Toyota Corolla) shows Premium, but Standard was paid for or given."
    /// </summary>
    public static List<string> EntitlementProblems(JsonObject? v)
    {
        static string Words(JsonNode? x, string none) => x is null ? none : Js.String(x);
        return v?["examples"] is JsonArray list
            ? [.. list.OfType<JsonObject>().Select((x) => x["kind"] is JsonValue k && k.GetValueKind() == System.Text.Json.JsonValueKind.String && k.GetValue<string>() == "store"
                ? $"The store {(x["name"] is null ? $"#{Words(x["id"], "?")}" : Js.String(x["name"]))} is on show past what's been paid for."
                : $"Listing {Words(x["id"], "?")}{(x["title"] is null ? "" : $" ({Js.String(x["title"])})")} shows {Words(x["shows"], "a promotion")}, but {Words(x["has"], "nothing")} was paid for or given.")]
            : [];
    }

    /// <summary>ledgerProblems(): what doesn't add up in the money ledger's check (ledger_check()), a sentence each.</summary>
    public static List<string> LedgerProblems(JsonObject? v)
    {
        double N(string k)
        {
            var x = Js.Number(v?[k]);
            return double.IsNaN(x) ? 0 : Math.Max(0, Js.Round(x));
        }
        var output = new List<string>();
        double unbalanced = N("unbalanced"), unposted = N("unposted"), members = N("members_off");
        var total = Js.Number(v?["total"]);
        if (unbalanced != 0) output.Add($"{Plural(unbalanced, "journal")} {(unbalanced == 1 ? "doesn't" : "don't")} balance.");
        else if (total != 0 && !double.IsNaN(total)) output.Add("The books don't add up to nothing.");
        if (unposted != 0) output.Add($"{Plural(unposted, "money row")} {(unposted == 1 ? "isn't" : "aren't")} posted.");
        if (members != 0) output.Add(members == 1 ? "1 member's ledger isn't their balance." : $"{Plural(members, "member")}' ledgers aren't their balance.");
        return output;
    }

    /// <summary>overall(): one line for the top of the page.</summary>
    public static (string Status, string Title) Overall(IReadOnlyCollection<HealthCheck> checks)
    {
        ArgumentNullException.ThrowIfNull(checks);
        var fail = checks.Count((c) => c.Status == "fail");
        var warn = checks.Count((c) => c.Status == "warn");
        if (fail > 0) return ("fail", $"{Plural(fail, "problem")} {(fail == 1 ? "needs" : "need")} you now");
        if (warn > 0) return ("warn", $"Running, with {Plural(warn, "thing")} to keep an eye on");
        return ("ok", "Everything's running normally");
    }

    /// <summary>directAlert(): the one email sent straight out when the database itself can't be reached.</summary>
    public static (string Subject, string Text, string Html) DirectAlert(string reason, string siteUrl, string? host)
    {
        ArgumentNullException.ThrowIfNull(reason);
        var where = Word(host, "database");
        return ("Tyrebiter problem: the database isn't answering",
            $"The site's health check couldn't reach the database: {reason}\n\n{where} Site health: {siteUrl}/admin/health",
            $"<p>The site's health check couldn't reach the database: {Unsafe().Replace(reason, "")}</p><p>{where} <a href=\"{siteUrl}/admin/health\">Site health</a></p>");
    }

    [GeneratedRegex("localhost|127\\.0\\.0\\.1")]
    private static partial Regex LocalSite();

    [GeneratedRegex("[A-Za-z]")]
    private static partial Regex AsciiLetter();

    [GeneratedRegex("^[A-Za-z0-9 ]+\\z")]
    private static partial Regex SenderName();

    [GeneratedRegex("^[0-9]{4}-[0-9]{2}-[0-9]{2}\\z")]
    private static partial Regex DayOnly();

    [GeneratedRegex("[<>&]")]
    private static partial Regex Unsafe();

    private static readonly string[] MonthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    [GeneratedRegex(@"^([0-9]{4})-([0-9]{2})\z")]
    private static partial Regex MonthOf();
}
