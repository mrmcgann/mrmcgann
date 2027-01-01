using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Where Site health emails when the database itself isn't answering (Health__AlertEmail, the website's HEALTH_ALERT_EMAIL).</summary>
/// <summary>One run of the checks: how many alerts went, every check's result, and how many changed.</summary>
public sealed record HealthRun(int Alerts, IReadOnlyList<HealthCheck> Checks, int Changes);

public sealed class HealthOptions
{
    public string AlertEmail { get; set; } = "";
}

/// <summary>
/// Site health (src/lib/health.ts), every minute from the clock (and from the sender when the clock has stopped): the
/// database's measurements, this copy's setup, and the site loaded from outside, through the website's
/// rules (HealthChecks.cs, worded for Google Cloud); saved, every change logged, and admins told when something breaks
/// or recovers (one alert per check per half hour). If the database itself can't be reached, one email goes straight out.
/// </summary>
public sealed partial class Health(Db db, IOptions<SiteOptions> site, IOptions<HealthOptions> options, IOptions<CronOptions> cron, IOptions<SignedLinkOptions> links,
    MessageOptions messages, IConfiguration config, IHostEnvironment env, ISiteFetch fetch, IEmail email, ISignIn signIn, IOptions<WatchOptions> watch, Early.EarlyWarning early, Security.SecurityWatch security, ILogger<Health> log)
{
    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");
    private static readonly string[] ProbePaths = ["/", "/api/home"];

    /// <summary>How it's known as it looks at our own pages: never counted with the people who come here (VersionNumbers.Ours).</summary>
    public const string Agent = "TyrebiterHealthCheck/1.0";

    private long lastDirect = long.MinValue;

    // a secret that's set: "none" is how a service not used yet is left in Secret Manager
    private static string Set(string? value) => value is { Length: > 0 } && value != "none" ? value : "";

    /// <summary>setupNow(): how this copy is set up (whether each key is there, never the key).</summary>
    public HealthSetup SetupNow()
    {
        var s = site.Value;
        var stripeKey = Set(config["Stripe:SecretKey"]);
        var c = cron.Value;
        var business = new[] { ("The legal name", s.LegalName), ("The ABN", s.Abn), ("The business address", s.Address), ("The phone number", s.Phone) }
            .Where((b) => Placeholder().IsMatch(Js.Trim(b.Item2 ?? ""))).Select((b) => b.Item1).ToList();
        return new HealthSetup("cloud", env.IsProduction(), s.TestMode, s.SiteUrl,
            stripeKey.Length == 0 ? "missing" : TestKey().IsMatch(stripeKey) ? "test" : "live",
            Set(config["Stripe:WebhookSecret"]).Length > 0, messages.ResendApiKey.Length > 0,
            messages.TwilioAccountSid.Length > 0 && messages.TwilioAuthToken.Length > 0
                && (messages.TwilioMessagingServiceSid.Length > 0 || messages.TwilioFrom.Length > 0 || messages.OnCallNumber.Length > 0),
            messages.TwilioAccountSid.Length > 0 && messages.TwilioAuthToken.Length > 0 && messages.TwilioVerifySid.Length > 0,
            // Cloud Scheduler's Google-signed token, or a cron secret long enough to be accepted (CronAuth)
            c.Secret.Length >= 16 || (c.Audience.Length > 0 && c.Invoker.Length > 0),
            links.Value.Secret.Length > 0, business, messages.TwilioFrom, signIn.Addresses, watch.Value.Ready, messages.RepliesReady, CitiesSet());
    }

    /// <summary>What's set up of the backup city and the backups (infra/cities.tf), or null where none of it is.</summary>
    private HealthCities? CitiesSet()
    {
        if (config.GetSection("City").Get<Cities.CityOptions>() is not { Project.Length: > 0 } c) return null;
        var two = c.Here.Length > 0;
        return new HealthCities(two, two && c.Copies, c.Sealed, c.Restores);
    }

    /// <summary>brisbaneClock(): Brisbane's day, hour and minute.</summary>
    public static HealthClock ClockAt(DateTimeOffset now)
    {
        var b = TimeZoneInfo.ConvertTime(now, Brisbane);
        return new(b.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), b.Hour, b.Minute);
    }

    private static string Iso(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    /// <summary>probeSite(): the home page and the apps' home feed loaded the way a visitor would, kept as the "probe" mark.</summary>
    public async Task<JsonObject> ProbeAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        var pages = await Task.WhenAll(ProbePaths.Select(async (path) =>
        {
            var r = await fetch.GetAsync(path, Agent, TimeSpan.FromSeconds(10), readHtml: false, cancel);
            var o = new JsonObject { ["path"] = path, ["status"] = r.Status, ["ms"] = Math.Round(r.Ms) };
            if (r.Error is not null) o["error"] = r.Error;
            return o;
        }));
        var probe = new JsonObject { ["at"] = Iso(now), ["results"] = new JsonArray([.. pages]) };
        await db.ScalarAsync(Caller.Service, """
            insert into health_marks (key, at, value) values ('probe', $1, $2) on conflict (key) do update set at = excluded.at, value = excluded.value
            """, [now, Db.Json(probe.ToJsonString())], cancel);
        // whether people could get in at all, for auctions due to close now (migration 176)
        await db.ScalarAsync(Caller.Service, "select site_door($1)::text", [pages.All((p) => (int)p["status"]! is >= 200 and < 400)], cancel);
        return probe;
    }

    /// <summary>When the database can't be reached nothing can be queued, so one email goes straight out (at most every half hour).</summary>
    private async Task DirectAlertAsync(string reason)
    {
        var to = options.Value.AlertEmail;
        var tick = Environment.TickCount64;
        if (to.Length == 0 || (lastDirect != long.MinValue && tick - lastDirect < 30 * 60_000)) return;
        lastDirect = tick;
        var (subject, text, html) = HealthChecks.DirectAlert(reason, site.Value.SiteUrl, "cloud");
        try
        {
            await email.SendMailAsync(new Mail(to, subject, text, html));
        }
        catch (Exception e) when (e is HttpRequestException or InvalidOperationException or TaskCanceledException)
        {
            log.LogError(e, "Couldn't email that the database isn't answering");
        }
    }

    /// <summary>runHealth(): every check run, saved, and admins told of what broke or recovered.</summary>
    public async Task<(int Alerts, int Checks, int Changes)> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        var r = await RunChecksAsync(now, null, cancel);
        return (r.Alerts, r.Checks.Count, r.Changes);
    }

    /// <summary>
    /// runHealth() with its choice of probing our own pages from outside: always (an admin pressed Run checks now), never
    /// (Site health opened with checks already there), or when the last probe is most of a minute old (null): each minute, so
    /// one that's gone on is known for what it is.
    /// </summary>
    public async Task<HealthRun> RunChecksAsync(DateTimeOffset now, bool? probe = null, CancellationToken cancel = default)
    {
        JsonObject snapshot;
        double dbMs;
        try
        {
            // how fast the database answers a tiny question (the snapshot itself does real work, so it isn't the measure)
            var started = Stopwatch.GetTimestamp();
            await db.ScalarAsync(Caller.Service, "select key from settings limit 1", ct: cancel);
            dbMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            snapshot = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select (health_snapshot() || jsonb_build_object('db_held', db_held()))::text", ct: cancel) ?? "null") as JsonObject
                ?? throw new InvalidOperationException("no data");
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException or TimeoutException)
        {
            await DirectAlertAsync(e.Message);
            throw new InvalidOperationException($"The database didn't answer the health check: {e.Message}", e);
        }
        // Asked separately, and never fatal: the holidays check, and our motor dealer licence as sellers' appointment
        // forms print it (the agent model's: in the marketplace we hold no licence, so there's nothing to check, and the
        // checks speak the marketplace: market, no winners charged)
        try
        {
            var extra = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                select jsonb_build_object('holidays', holidays_ahead(), 'business', (select value from settings where key = 'business'), 'market', platform_mode())::text
                """, ct: cancel) ?? "{}") as JsonObject ?? [];
            if (extra["holidays"] is JsonObject holidays) snapshot["holidays"] = holidays.DeepClone();
            if (Js.Truthy(extra["market"])) snapshot["market"] = true;
            else
            {
                var biz = extra["business"] as JsonObject ?? [];
                snapshot["form9"] = new JsonObject
                {
                    ["no"] = Js.Truthy(biz["qld_licence_no"]) ? Js.String(biz["qld_licence_no"]) : "",
                    ["expiry"] = Js.Truthy(biz["qld_licence_expiry"]) ? Js.String(biz["qld_licence_expiry"]) : "",
                };
            }
        }
        catch (NpgsqlException e)
        {
            log.LogWarning(e, "The holidays and licence checks were skipped");
        }
        var last = (snapshot["marks"] as JsonObject)?["probe"]?["value"] as JsonObject;
        if (probe != false && (probe == true || last is null || !Js.Truthy(last["at"]) || now.ToUnixTimeMilliseconds() - Js.DateMs(Js.String(last["at"])) > 45_000))
        {
            try
            {
                last = await ProbeAsync(now, cancel);
            }
            catch (NpgsqlException)
            {
                // keep the last one
            }
        }
        // (how long it usually takes: twice as slow as that says more than any number could by itself)
        var speed = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select db_speed_mark($1, $2)::text", [Math.Round((decimal)dbMs, 2), now], cancel) ?? "null") as JsonObject;
        // how the machines are, and first of all whether somebody's got in who shouldn't have (migration 184), and how members are getting on,
        // with what's going to run out (migration 180)
        IReadOnlyList<HealthCheck> checks = [.. await security.ChecksAsync(now, cancel), .. await early.ChecksAsync(now, cancel), .. HealthChecks.Evaluate(snapshot, SetupNow(), last, ClockAt(now), dbMs, dbSpeed: speed)];
        var payload = SeoEngine.Clean(new JsonArray([.. checks.Select((c) => (JsonNode)c.ToJson())])).ToJsonString();
        var changes = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select save_health($1::jsonb)::text", [Db.Json(payload)], cancel) ?? "[]") as JsonArray ?? [])
            .OfType<JsonObject>().ToList();
        // what's failing becomes the problem the person on call is paged about (then the backup, then everyone), and
        // "Fixed" once nothing fails (oncall_tick(), migration 101)
        var tick = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select oncall_tick($1)::text", [now], cancel) ?? "{}") as JsonObject;
        var paged = Js.Number(tick?["paged"]);
        var alerts = double.IsNaN(paged) ? 0 : (int)paged;
        return new HealthRun(alerts, checks, changes.Count);
    }

    /// <summary>checksAge(): how long since the checks last ran (null if they never have).</summary>
    public async Task<double?> ChecksAgeAsync(CancellationToken cancel = default)
    {
        var ms = await db.ScalarAsync(Caller.Service, "select (extract(epoch from now() - max(checked_at)) * 1000)::text from health_checks", ct: cancel);
        return double.TryParse(ms, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : null;
    }

    // /^\[.*\]$/: JavaScript's "." is anything but a line ending
    [GeneratedRegex("^\\[[^\\n\\r\u2028\u2029]*\\]\\z")]
    private static partial Regex Placeholder();

    [GeneratedRegex("^(sk|rk)_test")]
    private static partial Regex TestKey();
}
