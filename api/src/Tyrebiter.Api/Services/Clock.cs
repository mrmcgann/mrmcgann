using System.Globalization;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A database step that refused (recorded as the website's "DatabaseError": the function's name and its words).</summary>
public sealed class DatabaseErrorException : Exception
{
    public DatabaseErrorException() { }

    public DatabaseErrorException(string message) : base(message) { }

    public DatabaseErrorException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>
/// The clock (src/app/api/cron/process and src/app/api/cron/send), every minute. Every step works in batches and is
/// safe to run twice at once (rows are locked and skipped), so a slow minute never double-closes an auction or
/// double-sends an alert. Each step is guarded: one that fails is recorded (Admin → Site health) and the rest still
/// run. The information machine runs here too: the numbers, the search engines (IndexNow every 10 minutes, the SEO
/// audit and Search Console nightly), the morning insights and the briefings, Site health every minute and Claude
/// Code's fixes every 5. Only the agent model's card holds and video clean-up stay with the website's clock. Site
/// health belongs to one clock at a time: once this one runs it, the website's stops (the two would word the setup
/// checks for different hosts).
/// </summary>
public sealed class Clock(Db db, Sales sales, Sender sender, Newsletter newsletter, ErrorReports reports, SeoEngine seo, Insights insights, Health health, Fixes fixes, SearchIndexer indexer,
    StripeMatching stripe, Settings settings, StockImport stock, Invoicing invoicing, SpinStore spins, Screening screening, StatusSite statusSite, AutoPay autopay, SuggestEmails suggestEmails,
    ShopSync shops, FeeRefunds feeRefunds, DiscoverEmails discoverEmails, BackgroundChecks background, FuelFigures fuel, ArticleFeeds articles, NewCars newCars,
    VehicleReports vehicleReports, ServiceSales services, PlateValues plateValues, CourierDesk couriers, ListingOfferDesk listingOffers, StoreMaps maps, PaymentFinder payments,
    OutsideWatch outside, UpdateStarter updates, Cities.CityStarter cities, Early.EarlyWarning early, Early.Coming coming, Security.KeptDesk kept, Security.Alarms alarms, ISignIn signIn)
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    private static readonly Dictionary<string, string> StepLabels = new(StringComparer.Ordinal)
    {
        ["metrics"] = "today's numbers", ["metricsYesterday"] = "overnight numbers", ["indexNow"] = "search engine ping", ["seoAudit"] = "SEO audit",
        ["searchConsole"] = "Google Search Console", ["insights"] = "insights", ["health"] = "health checks", ["claudeCode"] = "Claude Code updates",
        ["updates"] = "new versions", ["updatesPrune"] = "new versions tidy-up", ["cities"] = "backup city and backups", ["cityPrune"] = "backup city tidy-up", ["healthPrune"] = "health tidy-up", ["storeStats"] = "stores' monthly numbers", ["ledgerCheck"] = "money check", ["prices"] = "price changes",
        ["dealerNumbers"] = "dealer numbers", ["marketInsights"] = "market insights", ["stockPrune"] = "stock files tidy-up", ["leadsPrune"] = "leads inbox tidy-up",
        ["entitlements"] = "what's on show check", ["offersPrune"] = "watchlist offers tidy-up", ["spinsPrune"] = "360° spins tidy-up",
        ["successDue"] = "success fees still to take", ["disputesPrune"] = "dispute reports tidy-up", ["queuePrune"] = "queue tidy-up", ["waitsPrune"] = "waiting times tidy-up", ["monthEnd"] = "month-end check", ["memberGroups"] = "who comes back", ["memberWeeksPrune"] = "who comes back tidy-up",
        ["samplesPick"] = "picking what Claude passed for a person to check",
        ["screenPrune"] = "automatic checks tidy-up", ["patternsPrune"] = "patterns tidy-up", ["breaksPrune"] = "what broke tidy-up", ["riskSweep"] = "risk scores", ["oncallPrune"] = "on call tidy-up",
        ["locationsPrune"] = "other locations tidy-up",
        ["makesPrune"] = "authorised makes tidy-up",
        ["listingOffersPrune"] = "special and finance offers tidy-up",
        ["notesPrune"] = "staff notes tidy-up",
        ["staffPrune"] = "our own team's records tidy-up",
        ["keptPrune"] = "what we keep tidy-up",
        ["suggestEmailsPrune"] = "listings you might like emails tidy-up",
        ["promotionsPrune"] = "dealer promotions tidy-up",
        ["backgroundPrune"] = "background checks tidy-up",
        ["reportsPrune"] = "history reports tidy-up",
        ["carValue"] = "what years and kilometres are worth", ["plateValuesPrune"] = "number plate values tidy-up",
        ["courierPrune"] = "couriers tidy-up",
        ["fuelGuide"] = "fuel figures",
        ["newCars"] = "new cars",
        ["usual"] = "what's usual", ["earlyTell"] = "words of warning", ["coming"] = "what's running out", ["earlyPrune"] = "early warning tidy-up",
    };

    /// <summary>
    /// sendStoreStats(): each store on show that wants it gets last month's numbers by email (store_stats_due(), the words
    /// StoreStats.Body(), queue_store_stats(): once a store a month). How many were queued.
    /// </summary>
    public async Task<long> StoreStatsAsync(string month)
    {
        var first = $"{month}-01";
        var due = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select store_stats_due($1::date)::text", [first]) ?? "[]") as JsonArray ?? [];
        long queued = 0;
        foreach (var store in due.OfType<JsonObject>())
        {
            if (await db.ScalarAsync(Caller.Service, "select queue_store_stats($1, $2::date, $3, $4)::text",
                    [(long)store["id"]!, first, StoreStats.Title(month), StoreStats.Body(store["stats"] as JsonObject, month)]) == "true")
                queued++;
        }
        return queued;
    }

    private async Task<long?> BeginRunAsync(string job)
    {
        try
        {
            return long.Parse(await db.ScalarAsync(Caller.Service, "insert into clock_runs (job) values ($1) returning id::text", [job]) ?? "", CultureInfo.InvariantCulture);
        }
        catch (Exception e) when (e is NpgsqlException or FormatException)
        {
            return null;
        }
    }

    private async Task EndRunAsync(long? run, long ms, List<string> failed, JsonObject stats)
    {
        if (run is null) return;
        try
        {
            await db.ScalarAsync(Caller.Service, "update clock_runs set ms = $2, ok = $3, failed = $4, stats = $5 where id = $1",
                [run, (int)Math.Min(int.MaxValue, ms), failed.Count == 0, failed.Take(20).ToArray(), Db.Json(stats.ToJsonString())]);
        }
        catch (NpgsqlException)
        {
            // the run's row stays as it started
        }
    }

    /// <summary>markRun(): the failures so far on a run that's still going (so this minute's checks already see them).</summary>
    private async Task MarkRunAsync(long? run, List<string> failed)
    {
        if (run is null || failed.Count == 0) return;
        try
        {
            await db.ScalarAsync(Caller.Service, "update clock_runs set ok = false, failed = $2 where id = $1", [run, failed.Take(20).ToArray()]);
        }
        catch (NpgsqlException)
        {
            // recorded at the end
        }
    }

    private Task<JsonNode?> ReportAsync(Exception e, string route, string path) => reports.ReportAsync(new ErrorReport("clock", e is DatabaseErrorException ? "DatabaseError" : e.GetType().Name,
        e.Message, e.StackTrace, path, route));

    /// <summary>A database step: its answer as text (a refusal becomes a <see cref="DatabaseErrorException"/>).</summary>
    private async Task<string?> CallAsync(string fn, string args = "", params object?[] values)
    {
        try
        {
            return await db.ScalarAsync(Caller.Service, $"select {fn}({args})::text", values);
        }
        catch (PostgresException e)
        {
            throw new DatabaseErrorException($"{fn}: {e.MessageText}", e);
        }
    }

    private async Task<long> CountAsync(string fn, string args = "", params object?[] values) =>
        long.TryParse(await CallAsync(fn, args, values), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0;

    /// <summary>
    /// What can't wait: closing listings, telling people, the watch on ourselves. Quick, and done every minute whatever the rest
    /// is up to. Everything else (the night's sums and tidying, and anything that asks an outside company) is the "chores" lane.
    /// </summary>
    private static readonly HashSet<string> Prompt = new(StringComparer.Ordinal)
    {
        "close auctions", "live auctions", "after-auction sales", "charge winners", "weekly auctions", "status alerts", "flaw corrections", "ending reminders", "transfer reminders",
        "sending reminders", "offers' last days", "sales that fell through", "sale prices", "fixed price offers", "offers", "live chat", "dealer packages", "boosts", "looks", "search index",
        "status page", "viewings", "inspections", "seller payouts", "payment reminders", "prices", "health", "send messages",
        "time to bid", "payments being checked", "outside companies",
    };

    /// <summary>How many looks in a row at whether people could bid have failed on this server.</summary>
    private int unseen;

    /// <summary>How long each lane is ours for before another server may take it over (each step starts the time again).</summary>
    private static int LeaseSeconds(string lane) => lane == "chores" ? 900 : 180;

    /// <summary>This server's name in the lanes' record.</summary>
    private readonly string holder = $"{Environment.MachineName}:{Guid.NewGuid():N}";

    /// <summary>
    /// GET/POST /api/cron/process: one minute of the clock. With <paramref name="lane"/> "prompt" or "chores", that half of it
    /// (Cloud Scheduler starts both each minute: infra/jobs.tf), never while the same half is still going anywhere
    /// (clock_lane_take(), migration 175); without, all of it in order.
    /// </summary>
    public async Task<JsonObject> ProcessAsync(DateTimeOffset? at = null, string? lane = null)
    {
        // its own few connections, and as long as each statement takes
        using var clockLane = DbPools.AsClock();
        if (lane is not null && await db.ScalarAsync(Caller.Service, "select clock_lane_take($1, $2, $3)::text", [lane, holder, LeaseSeconds(lane)]) != "true")
            return new JsonObject { ["ok"] = true, ["busy"] = true, ["failed"] = new JsonArray() };
        try
        {
            return await ProcessLaneAsync(at, lane);
        }
        finally
        {
            if (lane is not null)
                try
                {
                    await db.ScalarAsync(Caller.Service, "select clock_lane_free($1, $2)::text", [lane, holder]);
                }
                catch (NpgsqlException)
                {
                    // it's free when its time runs out
                }
        }
    }

    private async Task<JsonObject> ProcessLaneAsync(DateTimeOffset? at, string? lane)
    {
        const string Path = "/api/cron/process";
        var started = Environment.TickCount64;
        var budget = lane == "chores" ? 840_000 : 280_000;
        long Left() => budget - (Environment.TickCount64 - started);
        var now = at ?? DateTimeOffset.UtcNow;
        var minute = now.UtcDateTime.Minute;
        var s = new JsonObject();
        var took = new JsonObject();
        var failed = new List<string>();
        var run = await BeginRunAsync(lane == "chores" ? "chores" : "process");
        bool Mine(string name) => lane is null || Prompt.Contains(name) == (lane == "prompt");
        var leased = started;
        // the lane's still ours: said again as each step starts, at most every half a minute
        async Task KeepAsync()
        {
            if (lane is null || Environment.TickCount64 - leased < 30_000) return;
            leased = Environment.TickCount64;
            await db.ScalarAsync(Caller.Service, "select clock_lane_take($1, $2, $3)::text", [lane, holder, LeaseSeconds(lane)]);
        }
        void Timed(string name, long from)
        {
            if (Environment.TickCount64 - from >= 100) took[name] = Environment.TickCount64 - from;
        }
        async Task Guard(string name, Func<Task> step)
        {
            if (!Mine(name)) return;
            var from = Environment.TickCount64;
            try
            {
                await KeepAsync();
                await step();
                Timed(name, from);
            }
            catch (Exception e)
            {
                failed.Add(name);
                await ReportAsync(e, $"clock: {name}", Path);
            }
        }

        // 0. whether people could bid (migration 176). Nothing closes while they can't, nor until the auctions that were due
        //    while they couldn't have been given more time. One look that fails holds things a minute or two, in case that's
        //    why it failed; after that listings close whatever it says
        var hold = false;
        await Guard("time to bid", async () =>
        {
            unseen++;
            hold = unseen <= 2;
            var look = JsonNode.Parse(await CallAsync("outage_check") ?? "{}") as JsonObject ?? [];
            var moving = Js.Truthy(look["moving"]);
            for (long moved = 0; moving && Left() > 180_000;)
            {
                var some = JsonNode.Parse(await CallAsync("outage_move") ?? "{}") as JsonObject ?? [];
                moving = !Js.Truthy(some["done"]);
                s["movedLater"] = moved += (long)Js.Number(some["moved"]);
            }
            unseen = 0;
            hold = moving || Js.Truthy(look["hold"]);
            if (hold) s["held"] = true;
        });

        // 1. auctions whose time is up, that none of the servers got to on the second (Services/Closer.cs): 50 a pass
        s["closed"] = 0;
        if (!hold) await Guard("close auctions", async () =>
        {
            for (long n = 1, total = 0; n > 0 && Left() > 200_000;)
            {
                n = await CountAsync("close_due_lots", "p_limit => 50");
                s["closed"] = total += n;
            }
        });
        // 1b. live auctions (the agent model's room); 1c. offers after the auction that nobody answered, or whose cooling-off ended
        await Guard("live auctions", async () => s["live"] = await CountAsync("live_sweep"));
        await Guard("after-auction sales", async () => s["afterSales"] = await CountAsync("finish_after_offers", "p_limit => 200"));

        // 2. new invoices: a marketplace sale is confirmed and the buyer told to pay the seller
        await Guard("charge winners", async () => s["charged"] = await sales.ProcessAsync(TimeSpan.FromMilliseconds(Math.Min(90_000, Left() - 150_000))));
        // 2c. the weekly auctions for the coming weeks (once an hour; none in the marketplace)
        if (minute == 4) await Guard("weekly auctions", async () => s["weeklySales"] = await CountAsync("ensure_weekly_sales", "p_weeks => null"));

        // 3. sold, passed, referred and offers alerts (buyers, watchers, losing bidders, sellers)
        s["statusNotices"] = 0;
        await Guard("status alerts", async () =>
        {
            for (long n = 1, total = 0; n > 0 && Left() > 120_000;)
            {
                n = await CountAsync("queue_status_notices", "p_limit => 50");
                s["statusNotices"] = total += n;
            }
        });
        // 3b. damage and flaw edits on live listings: one correction once the editing stops
        await Guard("flaw corrections", async () => s["flawCorrections"] = await CountAsync("announce_flaw_changes"));

        // 4. watchlist reminders, and the buyer's own registration transfer (the agent model's)
        await Guard("ending reminders", async () => s["reminders"] = await CountAsync("queue_ending_reminders", "p_limit => 50000"));
        await Guard("transfer reminders", async () => s["transferNudges"] = await CountAsync("queue_transfer_reminders", "p_limit => 2000"));
        // 4a. sending it on time (migration 95): a seller reminded at 8 am on their own clock on the day a sale's due to be
        //     sent, and told the next business day if it's late (every five minutes, at the clock's own time)
        if (minute % 5 == 3)
            await Guard("sending reminders", async () => s["sendReminders"] = await CountAsync("ship_send_reminders", "p_now => $1", now.ToUniversalTime()));

        // 4a. special and finance offers (migration 163): a business reminded, once, three days before one's last day
        if (minute % 10 == 6)
            await Guard("offers' last days", async () => s["offerReminders"] = await listingOffers.RemindAsync(now));

        // 4a. the companies we ask things of (migration 176): one that isn't answering is asked whether it's back, and what members
        //     can't do because of it goes on the status page by itself, and comes off
        await Guard("outside companies", async () =>
        {
            s["companiesBack"] = await outside.LookAsync();
            s["companiesTold"] = await CountAsync("outside_tell", "$1", Db.Json(OutsideWords.Posts));
        });
        // and card payments Stripe never told us the end of: found, or given up on, and whoever made it told
        await Guard("payments being checked", async () => s["paymentsFound"] = await payments.RunAsync(now));

        // 4b. a sale the seller told us isn't going ahead (migration 142): cancelled once the buyer's 3 days to answer are up
        //     without an answer (the reference site's), at once when we've closed the buyer's account
        await Guard("sales that fell through", async () => s["fellThrough"] = await CountAsync("failed_sales_due", "p_now => $1", now.ToUniversalTime()));
        // and refunds of our fees back to a card (migration 142): one whose call to Stripe never got an answer, asked again
        // with the same refund, and each hour one Stripe said is on its way
        await Guard("refunds to cards", async () => s["feeRefunds"] = await feeRefunds.RunAsync(now));

        // 4b. a store's sale price that has run its time goes back to the listing's price (migration 67)
        await Guard("sale prices", async () => s["salesEnded"] = await CountAsync("end_due_sales"));
        // 4b. a Fixed Price Offer that has run its time ends, and its seller hears (migration 131)
        if (!hold) await Guard("fixed price offers", async () => s["fixedOffers"] = await CountAsync("fixed_offers_sweep"));
        // 4b. an offer nobody answered in its 24 hours runs out, and its buyer hears; a counter-offer, its seller (migration 150)
        if (!hold) await Guard("offers", async () => s["priceOffers"] = await CountAsync("price_offers_sweep"));
        // 4b. live chat (migration 137): whoever's away hears about a message a minute after it's sent (the team about a
        //     buyer's, the buyer about an answer), at most every 10 minutes a chat; a chat with nothing written in it for 30
        //     days ends by itself
        await Guard("live chat", async () => s["chat"] = JsonNode.Parse(await CallAsync("chat_notices", "p_now => $1", now.ToUniversalTime()) ?? "null"));

        // 4b. and dealer packages (migration 75): a cheaper plan on its day, a package that ended, covered asking prices kept up
        await Guard("dealer packages", async () => s["dealers"] = JsonNode.Parse(await CallAsync("dealer_sweep") ?? "null"));
        // dealers' boosts (migration 165): one that's over, the next one, and every listing due back at the top of its level
        await Guard("boosts", async () => s["boosts"] = JsonNode.Parse(await CallAsync("boost_sweep") ?? "null"));

        // 4c. the search engine's index (migration 69): every listing that changed this minute (closed, bid on, edited, sold)
        //     sent to it; without an engine the queue is only emptied
        // looks at listings counted since the last minute, added to each listing's own count a few at a time (Services/Tally.cs)
        await Guard("looks", async () =>
        {
            for (long n = 1, total = 0; n > 0 && total < 20_000 && Left() > 100_000; s["looks"] = total += n) n = await CountAsync("looks_fold", "100");
        });
        // the record of changes to live listings that every server has read by now
        if (minute % 5 == 2) await Guard("live listings' record", async () => s["liveChanges"] = await CountAsync("live_changes_prune"));
        await Guard("search index", async () =>
        {
            var sent = await indexer.DrainAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 30_000)));
            if (sent > 0) s["searchIndexed"] = sent;
        });

        // 4d. stock files (migration 77): what's left of a file being brought in, each feed's file (hourly), and the photos
        //     coming in (a new listing goes live once its photos are in)
        await Guard("stock files", async () =>
        {
            var n = await stock.ContinueAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 30_000)));
            if (n > 0) s["stockFiles"] = n;
        });
        await Guard("dealer feeds", async () =>
        {
            var n = await stock.PullAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (n > 0) s["stockFeeds"] = n;
        });
        // a business's own online shop (migration 139): each connection that wants it (just connected, changed, a webhook,
        // a sale to send, or an hour since the last), its products read and its listings brought in as a stock file's are
        await Guard("online shops", async () =>
        {
            var r = await shops.RunAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (Js.Number(r["links"]) > 0) s["shops"] = r;
        });
        // publishers' feeds (migration 168), each read once an hour: what's new in them, and what they've changed
        await Guard("publishers' feeds", async () =>
        {
            var n = await articles.RunAsync(now, TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 30_000)));
            if (n > 0) s["articles"] = n;
        });
        await Guard("stock photos", async () =>
        {
            var n = await stock.PhotosAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (n > 0) s["stockPhotos"] = n;
        });
        // the automatic checks (migration 98): listings, their photos, questions and answers that changed, by Claude;
        // anything doubtful to the queue for a person (Site health is told how they're going every minute)
        await Guard("listing checks", async () =>
        {
            var r = await screening.RunAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 45_000)));
            if (Js.Number(r["checked"]) + Js.Number(r["failed"]) > 0) s["checks"] = r;
        });
        // background checks on vehicles (migration 157): the listings waiting for one asked about, once a supplier's connected
        // (Site health is told every minute whether one is, and what's waiting)
        await Guard("background checks", async () =>
        {
            var r = await background.RunAsync(now, TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (Js.Number(r["queued"]) + Js.Number(r["done"]) + Js.Number(r["failed"]) > 0) s["background"] = r;
        });
        // vehicle history reports (migration 160): any that's been paid for and isn't there yet (its buyer waits for it on the
        // page, so these are the ones the records were slow with)
        await Guard("history reports", async () =>
        {
            var r = await vehicleReports.RunAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (Js.Number(r["ready"]) + Js.Number(r["other"]) > 0) s["vehicleReports"] = r;
        });
        // couriers (migration 162): the database told every minute whether a courier company's connected, and what's next with each
        // booking done: made, once it's paid for; where it's got to; or cancelled (a sale that's cancelled takes its courier with it)
        await Guard("couriers", async () =>
        {
            var r = await couriers.RunAsync(TimeSpan.FromMilliseconds(Math.Clamp(Left() - 200_000, 1_000, 40_000)));
            if (Js.Number(r["done"]) > 0) s["couriers"] = r;
            // whoever's handing one over is reminded on the morning it's picked up
            var told = await CountAsync("courier_reminders", "p_now => $1", now.ToUniversalTime());
            if (told > 0) s["courierReminders"] = told;
        });
        // Value my car by number plate (migration 161): the database told every minute whether a valuer's connected
        await Guard("number plate values", () => plateValues.MarkAsync());
        // our own map (migration 166): whether it can be drawn and how old it is, for Site health
        if (minute % 15 == 8) await Guard("maps", maps.MarkAsync);
        // the status page kept apart from the site (status.<domain>): what's posted, written there when it changes and every
        // few minutes besides (so the page can tell if this stops), and the page's own files once each time the API starts
        await Guard("status page", async () =>
        {
            if (await statusSite.PublishAsync()) s["statusPage"] = 1;
        });

        // 5. saved-search alerts (every 15 minutes)
        if (minute % 15 == 0)
            await Guard("saved-search alerts", async () =>
            {
                // the listings that have gone live since, 2,000 at a time (migration 175)
                for (long total = 0; Left() > 120_000;)
                {
                    s["searchAlerts"] = total += await CountAsync("queue_search_alerts");
                    if (await db.ScalarAsync(Caller.Service, "select exists (select 1 from search_alert_lots)::text") != "true") break;
                }
            });

        // 6. the agent model's sweeps (viewings, inspections, payouts, creators): nothing to do in the marketplace
        await Guard("viewings", async () => s["viewings"] = await CountAsync("viewing_sweep"));
        await Guard("inspections", async () => s["inspections"] = await CountAsync("inspection_sweep"));
        await Guard("seller payouts", async () => s["payoutsReady"] = await CountAsync("release_payouts"));
        await Guard("creator commissions", async () => s["creators"] = await CountAsync("creator_commission_sweep"));

        // 7. reminders for payments to us (never a marketplace sale: the buyer pays the seller)
        await Guard("payment reminders", () => PaymentRemindersAsync(now));

        // 8. lookups and favourite-seller marks no longer needed
        if (minute == 7) await Guard("lookup clean-up", async () => s["lookupsPruned"] = await CountAsync("prune_rego_lookups"));
        if (minute == 9) await Guard("favourite alerts clean-up", async () => s["favouritesPruned"] = await CountAsync("prune_favourite_alerts", "p_limit => 50000"));
        // what presses were answered with (migration 176), kept a day
        if (minute == 17) await Guard("answers tidy-up", async () => s["answersPruned"] = await CountAsync("once_prune"));
        // our own sign-in's finished codes, ended sessions and long-unused devices (migration 70), wrong passwords and what's been changed (181)
        // second steps that were lost, and accounts moved to a new email address, when their few days are up (migration 181)
        if (signIn is OwnSignIn own) await Guard("lost log-ins", async () => s["lifts"] = await own.LiftsAsync());
        if (minute == 11)
        {
            await Guard("sign-in clean-up", async () => s["signinPruned"] = JsonNode.Parse(await CallAsync("signin.prune") ?? "null"));
            await Guard("sign-in clean-up, part 2", async () => s["locksPruned"] = JsonNode.Parse(await CallAsync("signin.prune_locks") ?? "null"));
        }
        // monthly invoicing (migration 82), every five minutes: the month's invoices on the 1st, overdue accounts on hold and
        // stores renewed on their accounts, the debits due from 9 am on the 20th, and (hourly) Stripe asked about any still
        // on its way after five days
        if (minute % 5 == 2 && Left() > 120_000)
            await Guard("monthly invoicing", async () => s["invoicing"] = await invoicing.RunAsync(now, askStripe: minute == 22));
        // AutoPay (migration 133), every five minutes: Wednesday's emails of what Thursday's charge will be, from 9 am
        // Brisbane, and Thursday's charges from 9 am (each tried again, the same payment, when Stripe didn't answer)
        if (minute % 5 == 1 && Left() > 120_000)
            await Guard("autopay", async () => s["autopay"] = await autopay.RunAsync(now));
        // Listings you might like by email (migration 135), every five minutes: on Saturdays from 9 am on each member's own
        // clock, to members who ticked for it, at most once a week (nothing to do on other days: the database says so first)
        if (minute % 5 == 0 && Left() > 120_000)
            await Guard("listings you might like emails", async () =>
                s["suggestEmails"] = await suggestEmails.RunAsync(now, TimeSpan.FromMilliseconds(Math.Min(20_000, Left() - 100_000))));
        // Emails about a dealer (migration 148), every five minutes: the emails about a business with a Premium or Ultimate package
        // to members who watched one of its listings or kept looking at it, an hour on, from 9 am to 8 pm on their own clock
        if (minute % 5 == 3 && Left() > 120_000)
            await Guard("emails about a business", async () =>
                s["discoverEmails"] = await discoverEmails.RunAsync(now, TimeSpan.FromMilliseconds(Math.Min(20_000, Left() - 100_000))));
        // waiting times (migration 171), every minute: what's come into the staff queue since, and when what's left it did
        await Guard("waiting times", async () => s["queueWaits"] = JsonNode.Parse(await CallAsync("queue_waits_sweep") ?? "null"));
        // matching with Stripe (migration 72): payments its webhook never told us about, and its fees and payouts, hourly
        if (minute == 17 && Left() > 120_000)
            await Guard("matching with Stripe", async () => s["stripeMatched"] = (await stripe.RunAsync(now))?["read"]?.DeepClone());
        // ad campaigns (migration 119), every five minutes: each one bought by the thousand views measured against its pace
        // (behind, for our team to talk to the advertiser before it ends), and the report sent the morning after one ends
        if (minute % 5 == 4)
            await Guard("ad campaigns", async () => s["adCampaigns"] = JsonNode.Parse(await CallAsync("ad_campaign_sweep", "p_now => $1", now.ToUniversalTime()) ?? "null"));
        // what we keep (migration 183), every five minutes: anything private that isn't sealed yet is (Security/KeptDesk.cs)
        if (minute % 5 == 4 && Left() > 120_000)
            await Guard("sealing what we keep", async () =>
            {
                if (await kept.SealAsync(() => Left()) is > 0 and var n) s["sealed"] = n;
            });
        // everybody logged out at once (migration 184): whatever's left of the writing down of it
        await Guard("everybody logged out", async () =>
        {
            if (await alarms.EveryoneOutAsync(() => Left() > 60_000) is > 0 and var n) s["loggedOut"] = n;
        });
        // and hourly, that what's there for a thief to find is there (Security/Alarms.cs)
        if ((minute == 52 || !alarms.Left) && Left() > 120_000) await Guard("what's there to be found", async () => await alarms.LeaveAsync());
        // patterns (migration 99), hourly: bidding circles, bids withdrawn at the last minute, and accounts linked to one
        // we've closed since (bids between linked accounts are found as they're made), each for a person to look at
        if (minute == 33 && Left() > 120_000)
            await Guard("patterns", async () => s["patterns"] = JsonNode.Parse(await CallAsync("pattern_sweep") ?? "null"));

        // 9. the weekly newsletter (only when it's switched on, at its day and hour, once a week; the marketplace's)
        if (minute < 5)
            await Guard("newsletter", async () =>
            {
                var (queued, _) = await newsletter.SendAsync(now);
                if (queued > 0) s["newsletter"] = queued;
            });

        // 10. the numbers (Brisbane time): daily jobs run once at or after their hour, and record the day they ran
        var b = TimeZoneInfo.ConvertTime(now, Brisbane);
        var bday = b.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        async Task<bool> Step(string name, Func<Task<JsonNode?>> step)
        {
            if (!Mine(name)) return false;
            var from = Environment.TickCount64;
            try
            {
                await KeepAsync();
                var r = await step();
                Timed(name, from);
                s[name] = r is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.Number ? r : 1;
                return true;
            }
            catch (Exception e)
            {
                s[$"{name}Failed"] = 1;
                failed.Add(StepLabels.GetValueOrDefault(name, name));
                await ReportAsync(e, $"clock: {name}", Path);
                return false;
            }
        }
        var jobs = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select value::text from settings where key = 'jobs'") ?? "null") as JsonObject ?? [];
        bool Due(string name, int hour, int min = 0) => (string?)jobs[name] != bday && (b.Hour > hour || (b.Hour == hour && b.Minute >= min));
        async Task Done(string name)
        {
            jobs[name] = bday;
            // merged into what's there, so the website's clock running beside this one keeps its own marks
            await db.ScalarAsync(Caller.Service, """
                insert into settings (key, value) values ('jobs', $1) on conflict (key) do update set value = settings.value || excluded.value
                """, [Db.Json(new JsonObject { [name] = bday }.ToJsonString())]);
        }

        // today's numbers every 15 minutes
        if (b.Minute % 15 == 3 && Left() > 150_000)
            await Step("metrics", async () => await CountAsync("compute_daily_metrics", "p_day => $1::date, p_traffic => true", bday));
        // after midnight: yesterday with its traffic, the business numbers of the 35 days before that again (late
        // payments, cancellations: a day a call), and traffic rows over 90 days old deleted
        if (Due("metrics_backfill", 0, 20) && Left() > 150_000)
        {
            string Day(int k) => b.AddDays(-k).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var ok = await Step("metricsYesterday", async () => await CountAsync("compute_daily_metrics", "p_day => $1::date, p_traffic => true", Day(1)));
            for (var k = 2; k <= 35 && ok && Left() > 120_000; k++)
            {
                try
                {
                    await CallAsync("compute_daily_metrics", "p_day => $1::date, p_traffic => false", Day(k));
                }
                catch (DatabaseErrorException)
                {
                    ok = false;
                }
            }
            long pruned = 0;
            for (long n = 50_000; n == 50_000 && Left() > 100_000; pruned += n)
            {
                try
                {
                    n = await CountAsync("prune_web_events", "p_days => 90");
                }
                catch (DatabaseErrorException)
                {
                    n = 0;
                }
            }
            s["eventsPruned"] = pruned;
            if (ok) await Done("metrics_backfill");
        }

        // the search engines: IndexNow every 10 minutes; the audit and Search Console's numbers each night
        if (b.Minute % 10 == 1 && Left() > 120_000) await Step("indexNow", async () => (await seo.PingIndexNowAsync(now))["sent"]?.DeepClone());
        if (Due("seo_audit", 3, 10) && Left() > 180_000)
        {
            var audited = await Step("seoAudit", async () => (await seo.AuditAsync(now, deadline: TimeSpan.FromSeconds(90))).Issues);
            await Step("searchConsole", async () => await seo.SyncSearchConsoleAsync(now));
            if (audited) await Done("seo_audit");
        }
        // the morning's insights, and the briefings at their hour (weekly on its day unless it's off, daily if it's on)
        if (Due("insights", 6, 30) && Left() > 120_000)
        {
            if (await Step("insights", async () => (await insights.RunAsync(now)).Count)) await Done("insights");
        }
        if (Left() > 120_000)
        {
            var cfg = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select value::text from settings where key = 'insights'") ?? "null") as JsonObject;
            var hour = Insights.BriefingHour(cfg);
            foreach (var kind in Insights.BriefingsDue(cfg, b))
            {
                var mark = $"briefing_{kind}";
                if ((string?)jobs[mark] == bday || !(b.Hour > hour || b.Hour == hour)) continue;
                await Done(mark); // marked first: an overlapping minute can't send it twice
                try
                {
                    s[$"{kind}Briefing"] = (await insights.SendBriefingAsync(kind, now)).Queued;
                }
                catch (Exception e)
                {
                    failed.Add($"{kind} briefing");
                    await ReportAsync(e, "clock: briefing", Path);
                    s[$"{kind}Briefing"] = 0;
                }
            }
        }

        // a new version whose time has come, one whose updater stopped half way, or one to put back: the updater's sent for
        // (migration 178; it's a job of its own, so nothing it does can be stopped by what it's changing)
        if (Left() > 60_000) await Step("updates", async () => await updates.CheckAsync());
        // the other city looked at each day, everyone moved to it when an owner's asked for that, and the backups: made, and put back to
        // see that they can be (migration 179; jobs of their own too). And what Site health goes by
        if (cities.Ready && Left() > 60_000) await Step("cities", async () =>
        {
            await CallAsync("city_mark");
            return await cities.CheckAsync();
        });

        // 11. Site health: every check, every minute (admins hear when something breaks); the site loaded from outside
        // every 5 minutes; Claude Code's fixes in progress every 5; old rows tidied nightly
        if (Left() > 60_000)
        {
            await MarkRunAsync(run, failed);
            await Step("health", async () => (await health.RunAsync(now)).Alerts);
        }
        // early warning (migration 180): what's usual about now, for what people are doing to be held to; a word to whoever's on call about
        // what isn't a problem yet; and each morning, what's going to run out
        if (b.Minute % 10 == 2 && Left() > 60_000) await Step("usual", async () => JsonValue.Create(await CountAsync("journey_usual_fill")));
        if (b.Minute % 5 == 2 && Left() > 60_000) await Step("earlyTell", async () => JsonValue.Create(await CountAsync("early_tell")));
        if (early.On && Due("coming", 9, 15) && Left() > 90_000)
        {
            if (await Step("coming", async () => JsonValue.Create(await coming.LookAsync(now)))) await Done("coming");
        }
        if (Due("early_prune", 2, 35) && Left() > 60_000)
        {
            if (await Step("earlyPrune", async () => JsonValue.Create(await CountAsync("early_prune")))) await Done("early_prune");
        }
        if (b.Minute % 5 == 4 && Left() > 60_000) await Step("claudeCode", async () => await fixes.SyncOpenAsync(now));
        // each store's numbers for last month, by email (migration 67): once a month, from 9 am Brisbane time (marked
        // first: an overlapping minute can't queue it twice, and each store's email counts once anyway)
        var statsMonth = StoreStats.MonthFor(now);
        if (Mine("storeStats") && (string?)jobs["store_stats"] != statsMonth && b.Hour >= 9 && Left() > 120_000)
        {
            jobs["store_stats"] = statsMonth;
            await db.ScalarAsync(Caller.Service, """
                insert into settings (key, value) values ('jobs', $1) on conflict (key) do update set value = settings.value || excluded.value
                """, [Db.Json(new JsonObject { ["store_stats"] = statsMonth }.ToJsonString())]);
            await Step("storeStats", async () => await StoreStatsAsync(statsMonth));
        }
        if (Due("health_prune", 1, 5) && Left() > 60_000)
        {
            if (await Step("healthPrune", async () => JsonNode.Parse(await CallAsync("prune_health") ?? "null"))) await Done("health_prune");
        }
        // the catalogue (migration 74): a price change planned for today goes into the settings just after midnight, and
        // the settings are checked against the catalogue for Site health (Admin → Prices runs it too)
        if (Due("prices", 0, 1) && Left() > 60_000)
        {
            if (await Step("prices", async () =>
            {
                var mark = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select catalogue_apply($1::date)::text", [bday]) ?? "null");
                if (Js.Number(mark?["applied"]) > 0)
                {
                    settings.Forget("selling");
                    settings.Forget("balance");
                }
                return mark?["applied"]?.DeepClone();
            })) await Done("prices");
        }
        // the money ledger's check (migration 71): once a day after 2 am, kept for Site health (Admin → Money runs it too)
        if (Due("ledger_check", 2, 5) && Left() > 60_000)
        {
            if (await Step("ledgerCheck", async () => JsonNode.Parse(await CallAsync("ledger_check_mark") ?? "null"))) await Done("ledger_check");
        }
        // month-end (migration 172): whether a month that's over is still to be closed, and that every closed one is as it was, for Site health
        if (Due("month_end", 2, 10) && Left() > 60_000)
        {
            if (await Step("monthEnd", async () => JsonNode.Parse(await CallAsync("month_end_mark") ?? "null")?["open"]?.DeepClone())) await Done("month_end");
        }
        // what's on show (migration 83): no live listing shows more than was paid for or given, and no store is on show past
        // what's been paid for; once a day after 2 am, kept for Site health
        if (Due("entitlements", 2, 15) && Left() > 60_000)
        {
            if (await Step("entitlements", async () => JsonNode.Parse(await CallAsync("entitlement_check_mark") ?? "null")?["listings"]?.DeepClone())) await Done("entitlements");
        }
        // the dealer dashboard (migration 76): similar listings and what buyers looked at, worked out each night for the
        // day before (and the oldest days tidied away)
        if (Due("dealer_numbers", 1, 20) && Left() > 60_000)
        {
            if (await Step("dealerNumbers", async () => JsonNode.Parse(await CallAsync("dealer_numbers_fill") ?? "null")?["benchmarks"]?.DeepClone())) await Done("dealer_numbers");
        }
        // market insights (migration 141, the reference site's market insights): the month's figures for the market, worked out each night
        // for the night before (this month's are the latest night's; 25 months kept)
        if (Due("market_insights", 1, 35) && Left() > 60_000)
        {
            if (await Step("marketInsights", async () => JsonNode.Parse(await CallAsync("market_months_fill") ?? "null")?["rows"]?.DeepClone())) await Done("market_insights");
        }
        // Value my car (migration 161): what a year and 10,000 km have been worth in our own sales, and how many models it can
        // price (so whether it's in the menus)
        if (Due("car_value", 1, 45) && Left() > 60_000)
        {
            if (await Step("carValue", async () => JsonNode.Parse(await CallAsync("value_steps_fill") ?? "null")?["models"]?.DeepClone())) await Done("car_value");
        }
        // stock files (migration 77): finished files' actions, old files and old photos' records tidied away
        if (Due("stock_prune", 3, 40) && Left() > 60_000)
        {
            if (await Step("stockPrune", async () => JsonNode.Parse(await CallAsync("stock_prune") ?? "null")?["files"]?.DeepClone())) await Done("stock_prune");
        }
        // the leads inbox (migration 78): emails kept for 12 months
        if (Due("leads_prune", 3, 50) && Left() > 60_000)
        {
            if (await Step("leadsPrune", async () => JsonNode.Parse(await CallAsync("dealer_leads_prune") ?? "null"))) await Done("leads_prune");
        }
        // watchlist offers (migration 84): who got one, 30 days after it ends; the offers themselves after a year
        if (Due("offers_prune", 3, 55) && Left() > 60_000)
        {
            if (await Step("offersPrune", async () => JsonNode.Parse(await CallAsync("watch_offers_prune") ?? "null"))) await Done("offers_prune");
        }
        // other locations (migration 109): asks that ran out marked so, and an ask deleted 12 months after it was answered
        if (Due("locations_prune", 4, 20) && Left() > 60_000)
        {
            if (await Step("locationsPrune", async () => JsonNode.Parse(await CallAsync("store_locations_prune") ?? "null"))) await Done("locations_prune");
        }
        // authorised makes (migration 111): one declined, taken back or taken off, deleted 12 months after
        if (Due("makes_prune", 4, 10) && Left() > 60_000)
        {
            if (await Step("makesPrune", async () => JsonNode.Parse(await CallAsync("store_makes_prune") ?? "null"))) await Done("makes_prune");
        }
        // special and finance offers (migration 163): one taken away, and each earlier version of one, 2 years after
        if (Due("listing_offers_prune", 5, 55) && Left() > 60_000)
        {
            if (await Step("listingOffersPrune", async () => JsonValue.Create(await listingOffers.PruneAsync()))) await Done("listing_offers_prune");
        }
        // 360° spins (migration 88): 90 days after their listing ends, and their pictures once no listing has them
        if (Due("spins_prune", 4, 5) && Left() > 60_000)
        {
            if (await Step("spinsPrune", async () => JsonValue.Create(await spins.PruneAsync()))) await Done("spins_prune");
        }
        // dispute reports (migration 96): 2 years after one's closed, it goes with what was said and its pictures
        if (Due("disputes_prune", 4, 25) && Left() > 60_000)
        {
            if (await Step("disputesPrune", async () => JsonNode.Parse(await CallAsync("disputes_prune") ?? "null"))) await Done("disputes_prune");
        }
        // staff notes (migration 129): a closed account's 2 years after it was deleted, and a removed note's record 2 years
        // after it was removed
        if (Due("notes_prune", 4, 30) && Left() > 60_000)
        {
            if (await Step("notesPrune", async () => JsonNode.Parse(await CallAsync("member_notes_prune") ?? "null"))) await Done("notes_prune");
        }
        // our own team (migration 182): who looked at whom a year ago, and what was asked that takes two people two years ago
        if (Due("staff_prune", 4, 32) && Left() > 60_000)
        {
            if (await Step("staffPrune", async () => JsonNode.Parse(await CallAsync("staff_prune") ?? "null"))) await Done("staff_prune");
        }
        // what we keep (migration 183): what was only needed for a while, once it's over (docs/what-we-keep.md)
        if (Due("kept_prune", 4, 34) && Left() > 60_000)
        {
            // (and whatever an older key sealed, with the one there is now: Security/KeptDesk.cs)
            if (await Step("keptPrune", async () => { await kept.SealAsync(() => Left(), again: true); return await kept.TidyAsync(() => Left()); })) await Done("kept_prune");
        }
        // the queue (migration 97): who was on things that aren't waiting any more
        if (Due("queue_prune", 4, 35) && Left() > 60_000)
        {
            if (await Step("queuePrune", async () => JsonNode.Parse(await CallAsync("queue_claims_prune") ?? "null"))) await Done("queue_prune");
        }
        // who comes back (migration 173): each night's totals, then the weeks more than 25 months old go
        if (Due("member_groups", 3, 5) && Left() > 90_000)
        {
            if (await Step("memberGroups", async () => JsonNode.Parse(await CallAsync("member_groups_fill") ?? "null"))) await Done("member_groups");
        }
        if (Due("member_weeks_prune", 3, 15) && Left() > 60_000)
        {
            if (await Step("memberWeeksPrune", async () => JsonNode.Parse(await CallAsync("member_weeks_prune") ?? "null"))) await Done("member_weeks_prune");
        }
        // waiting times (migration 171): what each was goes 90 days after it left the queue, and the time itself 25 months after
        if (Due("waits_prune", 4, 37) && Left() > 60_000)
        {
            if (await Step("waitsPrune", async () => JsonNode.Parse(await CallAsync("queue_waits_prune") ?? "null"))) await Done("waits_prune");
        }
        // a few of the listings and questions Claude passed (migration 170), picked at random each working morning, for a person to look at
        if (Due("samples_pick", 7, 5) && Left() > 60_000)
        {
            if (await Step("samplesPick", async () => JsonNode.Parse(await CallAsync("screen_samples_pick") ?? "null"))) await Done("samples_pick");
        }
        // the automatic checks (migration 98): earlier versions 90 days after they were checked, the rest 12 months after,
        // once the listing isn't open
        if (Due("screen_prune", 4, 40) && Left() > 60_000)
        {
            if (await Step("screenPrune", async () => JsonValue.Create(await screening.PruneAsync()))) await Done("screen_prune");
        }
        // background checks (migration 157): a year after a listing ends, what was recorded about it goes
        if (Due("background_prune", 5, 35) && Left() > 60_000)
        {
            if (await Step("backgroundPrune", async () => JsonValue.Create(await background.PruneAsync()))) await Done("background_prune");
        }
        // history reports (migration 160): 7 years after they were bought; and checks and reports never paid for, after 30 days
        if (Due("reports_prune", 5, 40) && Left() > 60_000)
        {
            if (await Step("reportsPrune", async () => JsonValue.Create(await vehicleReports.PruneAsync() + await services.PruneAsync()))) await Done("reports_prune");
        }
        // number plates valued (migration 161): the plate and who asked go after 30 days, what each cost us after 2 years
        if (Due("plate_values_prune", 5, 45) && Left() > 60_000)
        {
            if (await Step("plateValuesPrune", async () => JsonValue.Create(await plateValues.PruneAsync()))) await Done("plate_values_prune");
        }
        // couriers (migration 162): prices nobody used, and a year after one's done, the names, addresses and phones on it
        if (Due("courier_prune", 5, 50) && Left() > 60_000)
        {
            if (await Step("courierPrune", async () => JsonValue.Create(await couriers.PruneAsync()))) await Done("courier_prune");
        }
        // cars' fuel figures (migration 158), once the Green Vehicle Guide's connected: read again each week, tried again the
        // next day when it didn't work
        if (fuel.Ready && Due("fuel_guide", 4, 3) && Left() > 120_000)
        {
            await Step("fuelGuide", async () => JsonValue.Create(await fuel.RunAsync(now)));
            await Done("fuel_guide");
        }
        // every new car's versions and prices (migration 168), once someone gives them to us: read again each day
        if (newCars.Ready && Due("new_cars", 4, 8) && Left() > 120_000)
        {
            await Step("newCars", async () => JsonValue.Create(await newCars.RunAsync(now)));
            await Done("new_cars");
        }
        // patterns (migration 99): what our team dealt with, 2 years after (and the details of a deleted account we didn't close)
        if (Due("patterns_prune", 4, 45) && Left() > 60_000)
        {
            if (await Step("patternsPrune", async () => JsonNode.Parse(await CallAsync("patterns_prune") ?? "null"))) await Done("patterns_prune");
        }
        // risk scores (migration 100): each one kept worked out again, so what's run its time (a year, 90 days, a new
        // account's first 30) comes off
        if (Due("risk_sweep", 4, 50) && Left() > 60_000)
        {
            if (await Step("riskSweep", async () => JsonNode.Parse(await CallAsync("risk_sweep") ?? "null"))) await Done("risk_sweep");
        }
        // on call and the status page (migration 101): problems, posts and closes moved 2 years after, shifts a year after
        if (Due("breaks_prune", 5, 45) && Left() > 60_000)
        {
            if (await Step("breaksPrune", async () => await CountAsync("site_minutes_prune") + await CountAsync("outside_prune") + await CountAsync("payment_waits_prune"))) await Done("breaks_prune");
        }
        if (Due("oncall_prune", 4, 55) && Left() > 60_000)
        {
            if (await Step("oncallPrune", async () => JsonNode.Parse(await CallAsync("oncall_prune") ?? "null"))) await Done("oncall_prune");
        }
        // a business's success fee on a part still waiting a week on for how its buyer's getting it (migration 92): taken
        // on the price
        if (Due("success_due", 4, 15) && Left() > 60_000)
        {
            if (await Step("successDue", async () => JsonNode.Parse(await CallAsync("parts_success_due") ?? "null"))) await Done("success_due");
        }
        // ads in the apps (migration 121): the reports about an ad, a year after our team dealt with them
        if (Due("ad_complaints_prune", 4, 0) && Left() > 60_000)
        {
            if (await Step("adComplaintsPrune", async () => JsonNode.Parse(await CallAsync("ad_complaints_prune") ?? "null"))) await Done("ad_complaints_prune");
        }
        // Fixed Price Offers (migration 131): who got one, 90 days after it closed, and the members who asked, 90 days on
        if (Due("fixed_offers_prune", 5, 0) && Left() > 60_000)
        {
            if (await Step("fixedOffersPrune", async () => JsonNode.Parse(await CallAsync("fixed_offers_prune") ?? "null"))) await Done("fixed_offers_prune");
        }
        // offers (migration 150): 90 days after each was over, once its listing's closed
        if (Due("price_offers_prune", 5, 35) && Left() > 60_000)
        {
            if (await Step("priceOffersPrune", async () => JsonValue.Create(await CountAsync("price_offers_prune")))) await Done("price_offers_prune");
        }
        // price tests (migration 145): who saw a test, and who was told of one, 2 years after it ended (the test stays)
        if (Due("price_tests_prune", 5, 25) && Left() > 60_000)
        {
            if (await Step("priceTestsPrune", async () => JsonValue.Create(await CountAsync("price_tests_prune")))) await Done("price_tests_prune");
        }
        // new versions (migration 178): what each answered, three days on, and what happened as one went up, two years on
        if (Due("city_prune", 5, 45) && Left() > 60_000)
        {
            if (await Step("cityPrune", async () => JsonNode.Parse(await CallAsync("city_prune") ?? "null"))) await Done("city_prune");
        }
        if (Due("updates_prune", 5, 35) && Left() > 60_000)
        {
            if (await Step("updatesPrune", async () => JsonNode.Parse(await CallAsync("updates_prune") ?? "null"))) await Done("updates_prune");
        }
        // online shops (migration 139): sales sent to a shop, a year on; a shop disconnected 30 days ago, with its products
        if (Due("shops_prune", 5, 10) && Left() > 60_000)
        {
            if (await Step("shopsPrune", async () => JsonNode.Parse(await CallAsync("shops_prune") ?? "null"))) await Done("shops_prune");
        }
        // the API for businesses (migration 140): codes and tokens that ran out, access unused for six months (the reference site's),
        // and a deleted application's record two years on
        if (Due("api_prune", 5, 15) && Left() > 60_000)
        {
            if (await Step("apiPrune", async () => JsonNode.Parse(await CallAsync("api_prune") ?? "null"))) await Done("api_prune");
        }
        // live chat (migration 137): a chat 12 months after its last message, unless a report on it is still waiting
        if (Due("chats_prune", 5, 5) && Left() > 60_000)
        {
            if (await Step("chatsPrune", async () => JsonNode.Parse(await CallAsync("chats_prune") ?? "null"))) await Done("chats_prune");
        }
        // which messages read like a scam (migration 186): a year after each
        if (Due("message_warnings_prune", 5, 50) && Left() > 60_000)
        {
            if (await Step("messageWarningsPrune", async () => JsonValue.Create(await CountAsync("message_warnings_prune")))) await Done("message_warnings_prune");
        }
        // card payments Stripe blocked as too risky (migration 147): 2 years after each
        if (Due("card_blocks_prune", 5, 20) && Left() > 60_000)
        {
            if (await Step("cardBlocksPrune", async () => JsonValue.Create(await CountAsync("card_blocks_prune")))) await Done("card_blocks_prune");
        }
        // saved cards (migration 132): the reminder 30 days before one expires, once a card, in the morning
        if (Due("cards_expiry", 9, 10) && Left() > 60_000)
        {
            if (await Step("cardsExpiry", async () => JsonValue.Create(await CountAsync("saved_cards_expiring")))) await Done("cards_expiry");
        }
        // recently viewed (migration 122): a member's looks, 90 days after the latest
        if (Due("recent_prune", 3, 45) && Left() > 60_000)
        {
            if (await Step("recentPrune", async () => JsonNode.Parse(await CallAsync("recently_viewed_prune") ?? "null"))) await Done("recent_prune");
        }
        // Listings you might like by email (migration 135): when we looked at and sent a deleted account's, and its record
        // of saying yes or no to our emails 2 years after it was deleted
        if (Due("suggest_emails_prune", 3, 35) && Left() > 60_000)
        {
            if (await Step("suggestEmailsPrune", async () => JsonNode.Parse(await CallAsync("suggest_emails_prune") ?? "null"))) await Done("suggest_emails_prune");
        }
        // dealer promotions (migration 148): one waiting a week is dropped, who got one 90 days after, the counts 2 years after
        if (Due("promotions_prune", 5, 30) && Left() > 60_000)
        {
            if (await Step("promotionsPrune", async () => JsonNode.Parse(await CallAsync("promotions_prune") ?? "null"))) await Done("promotions_prune");
        }

        // 12. the rest of the minute: send what's queued (when this server can send)
        if (sender.CanSend)
            await Guard("send messages", async () =>
            {
                var (sent, notSent) = await sender.DrainAsync(max: 5000, deadline: TimeSpan.FromMilliseconds(Math.Max(0, Math.Min(40_000, Left() - 20_000))));
                s["sent"] = sent;
                s["sendFailed"] = notSent;
            });
        var ms = Environment.TickCount64 - started;
        s["ms"] = ms;
        // which steps took the time (a tenth of a second or more), for Site health and Ask Claude
        if (took.Count > 0) s["took"] = took;
        await EndRunAsync(run, ms, failed, s);
        var answer = new JsonObject { ["ok"] = failed.Count == 0, ["failed"] = new JsonArray(failed.Select((f) => (JsonNode?)f).ToArray()) };
        foreach (var (k, v) in s) answer[k] = v?.DeepClone();
        return answer;
    }

    /// <summary>
    /// The reminders the Terms of sale promise for payments to us: the balance due tomorrow, then overdue; collecting
    /// by tomorrow, then storage. Never for a marketplace sale (pay_method 'direct').
    /// </summary>
    private async Task PaymentRemindersAsync(DateTimeOffset now)
    {
        static string T(JsonNode? v) => v is null ? "undefined" : Js.String(v);
        static DateTimeOffset? When(JsonNode? v) => v is null ? null : DateTimeOffset.Parse((string)v!, CultureInfo.InvariantCulture);
        async Task<List<JsonObject>> Rows(string where) => (JsonNode.Parse(await db.ScalarAsync(Caller.Service, $"""
            select coalesce(jsonb_agg(x), '[]')::text from (
              select i.id, i.ref, i.buyer_id, i.balance_due, i.due_at, i.collect_by, l.title from invoices i left join lots l on l.id = i.lot_id
              where i.pay_method <> 'direct' and {where} limit 500) x
            """, [now, now.AddHours(26)]) ?? "[]") as JsonArray ?? []).OfType<JsonObject>().ToList();
        async Task Notice(JsonObject i, string title, string body, string dedupe)
        {
            try
            {
                await db.ScalarAsync(Caller.Service, "select queue_notice($1::uuid, 'account', $2, $3, $4, $5, '{}'::jsonb, null)::text",
                    [(string)i["buyer_id"]!, title, body, $"/account/invoices/{i["id"]}", dedupe]);
            }
            catch (PostgresException)
            {
                // as the website: one that didn't queue doesn't stop the rest
            }
        }
        foreach (var i in await Rows("i.status = 'deposit_paid' and i.due_at <= $2"))
            await Notice(i, $"Balance due for the {T(i["title"])}",
                $"Please pay the {ErrorWords.Money(Js.Number(i["balance_due"]), true)} balance by PayID or bank transfer by {Words.DateLong(When(i["due_at"]))}, reference {T(i["ref"])}, from an account in your name. Details are on your invoice. We never change our bank details by email.",
                $"balance-due:{i["id"]}");
        foreach (var i in await Rows("i.status = 'deposit_paid' and i.due_at < $1"))
            await Notice(i, $"Your balance for the {T(i["title"])} is overdue",
                $"Please pay the {ErrorWords.Money(Js.Number(i["balance_due"]), true)} balance within 1 business day, reference {T(i["ref"])}. If it isn't paid, we may cancel the sale (you'd lose the amount held on your card, or the deposit that went towards it) and offer it at a later auction. Call us if something's holding you up.",
                $"balance-overdue:{i["id"]}");
        var today = now.UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        foreach (var i in await Rows("i.status = 'paid' and i.collected_at is null and i.collect_by is not null and i.collect_by <= $2"))
        {
            var by = When(i["collect_by"]);
            var overdue = by < now;
            await Notice(i, overdue ? $"Storage is now being charged for the {T(i["title"])}" : $"Collect the {T(i["title"])} by {Words.DateLong(by)}",
                overdue ? "The collection window has passed, so daily storage now applies (see your invoice). Book a collection time today." : "Book a collection time from your invoice if you haven't already.",
                overdue ? $"storage:{i["id"]}:{today}" : $"collect-soon:{i["id"]}");
        }
    }

    /// <summary>
    /// GET/POST /api/cron/send: a minute of sending (?kick=1: just what's queued now, as kickOutbox() sends it). It also
    /// watches the clock: if the health checks haven't run for 3 minutes (the clock has stopped, or keeps running out of
    /// time before it gets to them), it runs them itself, so admins still hear about it.
    /// </summary>
    public async Task<JsonObject> SendAsync(bool kick, DateTimeOffset? at = null)
    {
        if (kick)
        {
            if (!sender.CanSend) return new JsonObject { ["ok"] = false, ["sent"] = 0, ["failed"] = 0, ["error"] = "This server can't send email yet (no Resend key): the website's sender sends." };
            var (s, f) = await sender.DrainAsync(max: 200, deadline: TimeSpan.FromSeconds(20));
            return new JsonObject { ["ok"] = true, ["sent"] = s, ["failed"] = f, ["kick"] = true };
        }
        using var clockLane = DbPools.AsClock();
        var started = Environment.TickCount64;
        var run = await BeginRunAsync("send");
        var failed = new List<string>();
        var watched = false;
        try
        {
            var age = await health.ChecksAgeAsync();
            if (age is null || age > 3 * 60_000)
            {
                watched = true;
                await health.RunAsync(at ?? DateTimeOffset.UtcNow);
            }
        }
        catch (Exception e)
        {
            failed.Add("health checks");
            await ReportAsync(e, "clock: health checks (sender)", "/api/cron/send");
        }
        int sent = 0, notSent = 0;
        string? error = null;
        if (!sender.CanSend) error = "This server can't send email yet (no Resend key): the website's sender sends.";
        else
        {
            try
            {
                (sent, notSent) = await sender.DrainAsync(max: 50_000, deadline: TimeSpan.FromMilliseconds(270_000 - (Environment.TickCount64 - started)));
            }
            catch (Exception e)
            {
                failed.Add("send messages");
                await ReportAsync(e, "clock: send messages", "/api/cron/send");
            }
        }
        await EndRunAsync(run, Environment.TickCount64 - started, failed, new JsonObject { ["sent"] = sent, ["failed"] = notSent, ["watched"] = watched ? 1 : 0 });
        var answer = new JsonObject { ["ok"] = failed.Count == 0 && error is null, ["sent"] = sent, ["failed"] = notSent, ["watched"] = watched };
        if (error is not null) answer["error"] = error;
        return answer;
    }
}
