using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Early;

/// <summary>
/// Our own rounds: every five minutes, day and night, our own robot comes in by the front door and does what anybody would. It opens the
/// site and its scripts, searches, opens a listing, looks at its photo and its live price; then (once we sign members in ourselves) it logs
/// in, opens its own account, tries a bid that has to be refused, and logs out. With nobody about at three in the morning it's the only
/// thing that would notice. Something that doesn't work is tried again at once, and a round that goes wrong is done again a minute later;
/// twice running, and somebody's told (EarlyChecks.OfRounds).
/// </summary>
public sealed partial class Rounds(HttpClient http, Db db, IOptions<SiteOptions> site, IOptions<EarlyOptions> options, ISignIn signIn, SignInKeys? keys, IHostEnvironment env, InCharge city, ILogger<Rounds> log) : BackgroundService
{
    /// <summary>How it's known: never counted with the people who come here (VersionNumbers.Ours).</summary>
    public const string Agent = "Tyrebiter-Rounds/1.0";

    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(12);

    /// <summary>Past this, what hasn't been tried yet is left: what's gone wrong has been seen (seconds).</summary>
    private const int Enough = 80;

    public bool On => options.Value.On ?? env.IsProduction();

    /// <summary>What it does, in order, as "our own robot can't …".</summary>
    private static readonly Dictionary<string, string> Steps = new(StringComparer.Ordinal)
    {
        ["home"] = "open the site", ["script"] = "load the site's scripts", ["search"] = "search", ["listing"] = "open a listing", ["photo"] = "see a listing's photo", ["live"] = "follow a price as it changes",
        ["login"] = "log in", ["me"] = "open its own account", ["bid"] = "get as far as bidding", ["logout"] = "log out",
    };

    public static string Can(string? step) => step is not null && Steps.TryGetValue(step, out var s) ? s : "get round the site";

    /// <summary>A step that didn't go as it should, and why, in a few words our team will read.</summary>
    private sealed class NoGood(string why) : Exception(why);

    /// <summary>Any of the API's servers does the next one, whichever gets to it first when it's time (round_take()): so it goes on whatever else is stuck.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!On) return;
        using var lane = DbPools.AsClock();
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(15 + Random.Shared.NextDouble() * 10), stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            if (stoppingToken.IsCancellationRequested || !city.Yes) continue;
            try
            {
                if (await db.ScalarAsync(Caller.Service, "select round_take()::text", ct: stoppingToken) == "true") await GoAsync(stoppingToken);
            }
            catch (Exception e) when (e is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
            {
                // (with the database away there's nowhere to write it, and Site health already says so)
                log.LogWarning(e, "Our own rounds couldn't be done");
            }
        }
    }

    /// <summary>One round, written down. The answer: whether everything worked, and how many steps there were.</summary>
    public async Task<(bool Ok, int Steps)> GoAsync(CancellationToken ct = default)
    {
        var steps = new JsonArray();
        var from = Stopwatch.GetTimestamp();
        var ok = true;
        var selling = long.TryParse(await db.ScalarAsync(Caller.Service, "select count(*)::text from live_lots", ct: ct), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0;
        string script = "", photo = "";
        long lot = 0;

        async Task<bool> Try(string key, Func<Task> step)
        {
            if (Stopwatch.GetElapsedTime(from).TotalSeconds > Enough) return false;
            var began = Stopwatch.GetTimestamp();
            string? why = null;
            // (once more, a moment later: a line that's dropped once is nobody's trouble)
            for (var go = 1; go <= 2; go++)
            {
                began = Stopwatch.GetTimestamp();
                try
                {
                    await step();
                    why = null;
                    break;
                }
                catch (NoGood e)
                {
                    why = e.Message;
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    why = $"no answer in {(int)Longest.TotalSeconds} seconds";
                }
                catch (Exception e) when (e is HttpRequestException or IOException)
                {
                    why = "couldn't get through";
                    log.LogWarning(e, "Our own rounds couldn't get through ({Step})", key);
                }
                catch (JsonException)
                {
                    why = "the answer made no sense";
                }
                if (go == 1) await Task.Delay(TimeSpan.FromSeconds(3), ct);
            }
            var step1 = new JsonObject { ["key"] = key, ["ok"] = why is null, ["ms"] = (long)Stopwatch.GetElapsedTime(began).TotalMilliseconds };
            if (why is not null) step1["why"] = why;
            steps.Add(step1);
            if (why is not null) ok = false;
            return why is null;
        }

        if (await Try("home", async () =>
        {
            var html = await TextAsync(await AskAsync(HttpMethod.Get, "/", ct), ct);
            if (Script().Match(html) is not { Success: true } m) throw new NoGood("the page came without its scripts");
            script = m.Groups[1].Value;
        }))
            await Try("script", async () =>
            {
                var body = await TextAsync(await AskAsync(HttpMethod.Get, $"/{script}", ct), ct);
                if (body.Length < 1_000) throw new NoGood("there was nothing in it");
            });
        if (await Try("search", async () =>
        {
            var found = await JsonAsync(await AskAsync(HttpMethod.Get, $"/api/lots/search?sort=newest&look={DateTimeOffset.UtcNow.ToUnixTimeSeconds()}", ct), ct);
            var first = (found["lots"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault();
            if (first is null && selling > 0) throw new NoGood($"it found nothing, and {selling} {(selling == 1 ? "is" : "are")} for sale");
            if (first is null) return;
            lot = (long)first["id"]!;
            photo = first["cover_url"]?.ToString() ?? "";
        }) && lot > 0)
        {
            await Try("listing", async () =>
            {
                var html = await TextAsync(await AskAsync(HttpMethod.Get, $"/lot/{lot}", ct), ct);
                if (!html.Contains($"/lot/{lot}\"", StringComparison.Ordinal)) throw new NoGood("the page wasn't that listing's");
            });
            if (photo.StartsWith(Address, StringComparison.Ordinal) || photo.StartsWith('/'))
                await Try("photo", async () =>
                {
                    using var r = await AskAsync(HttpMethod.Get, photo.StartsWith('/') ? photo : photo[Address.Length..], ct, "width=320");
                    if (r.Content.Headers.ContentType?.MediaType?.StartsWith("image/", StringComparison.Ordinal) != true) throw new NoGood("it wasn't a picture");
                    if ((await r.Content.ReadAsByteArrayAsync(ct)).Length < 200) throw new NoGood("there was nothing in it");
                });
            await Try("live", async () =>
            {
                // (a copy with no number is older than any, so there's always something newer to say at once)
                var said = await JsonAsync(await AskAsync(HttpMethod.Get, $"/api/live?l={lot}.0", ct), ct);
                if ((said["lots"] as JsonArray)?.Count is not > 0) throw new NoGood("it said nothing was newer");
            });
        }
        if (signIn is OwnSignIn && keys is not null) await MemberAsync(Try, lot, ct);

        await db.ScalarAsync(Caller.Service, "select round_save($1::jsonb)::text", [Db.Json(new JsonObject { ["ok"] = ok, ["ms"] = (long)Stopwatch.GetElapsedTime(from).TotalMilliseconds, ["steps"] = steps }.ToJsonString())], ct);
        return (ok, steps.Count);
    }

    // ---- as a member

    private async Task MemberAsync(Func<string, Func<Task>, Task<bool>> attempt, long lot, CancellationToken ct)
    {
        var email = $"rounds@{new Uri(site.Value.SiteUrl).Host.Replace("www.", "", StringComparison.Ordinal)}";
        // (worked out from our own key each time, never kept anywhere)
        string password = Convert.ToHexStringLower(keys!.Hmac("rounds", "password"))[..40], device = Convert.ToHexStringLower(keys.Hmac("rounds", "device"));
        string token = "", refresh = "";

        async Task<JsonObject> LogInAsync() =>
            await JsonAsync(await AskAsync(HttpMethod.Post, "/api/auth/signin", ct, body: new JsonObject { ["email"] = email, ["password"] = password }, device: device, refusedToo: true), ct);

        if (!await attempt("login", async () =>
        {
            var said = await LogInAsync();
            if (said["session"] is null)
            {
                // the first time it's needed, or our key's been changed: it's given its account (or its new password) and tries again
                await db.ScalarAsync(Caller.Service, "select rounds_robot($1, $2, $3)::text", [email, await PasswordHashes.HashAsync(password, ct), SHA256.HashData(Encoding.UTF8.GetBytes(device))], ct);
                said = await LogInAsync();
            }
            if (said["session"] is not JsonObject session) throw new NoGood(said["check"] is not null ? "it was asked for a code" : said["error"]?.ToString() ?? "it wasn't let in");
            token = session["access_token"]!.ToString();
            refresh = session["refresh_token"]!.ToString();
        })) return;
        await attempt("me", async () =>
        {
            var me = await JsonAsync(await AskAsync(HttpMethod.Get, "/api/me", ct, token: token), ct);
            if (!me.ToJsonString().Contains(email, StringComparison.OrdinalIgnoreCase)) throw new NoGood("it wasn't its own account");
        });
        if (lot > 0)
            await attempt("bid", async () =>
            {
                // (its account's suspended, so it's always told no, by the database's own rules for bidding)
                using var r = await AskAsync(HttpMethod.Post, "/api/bid", ct, body: new JsonObject { ["lotId"] = lot, ["max"] = 1, ["auto"] = false }, token: token, refusedToo: true);
                if (r.IsSuccessStatusCode) throw new NoGood("a bid that has to be refused went in: see to it now");
                if (r.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.NotFound or HttpStatusCode.TooManyRequests) throw new NoGood($"it was answered {(int)r.StatusCode}");
                if ((await JsonAsync(r, ct))["error"] is null) throw new NoGood("it wasn't told why not");
            });
        await attempt("logout", async () =>
        {
            using var r = await AskAsync(HttpMethod.Post, "/api/auth/signout", ct, body: new JsonObject { ["refresh_token"] = refresh }, token: token, device: device);
        });
    }

    // ---- asking

    private string Address => (options.Value.Address is { Length: > 0 } a ? a : site.Value.SiteUrl).TrimEnd('/');

    private async Task<HttpResponseMessage> AskAsync(HttpMethod how, string path, CancellationToken ct, string? query = null, JsonObject? body = null, string? token = null, string? device = null, bool refusedToo = false)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(Longest);
        using var ask = new HttpRequestMessage(how, $"{Address}{path}{(query is null ? "" : $"{(path.Contains('?') ? '&' : '?')}{query}")}");
        ask.Headers.TryAddWithoutValidation("User-Agent", Agent);
        if (token is not null) ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (device is not null) ask.Headers.TryAddWithoutValidation(AuthEndpoints.DeviceHeader, device);
        if (body is not null) ask.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        var r = await http.SendAsync(ask, HttpCompletionOption.ResponseContentRead, limit.Token);
        if (r.IsSuccessStatusCode || (refusedToo && (int)r.StatusCode < 500)) return r;
        var status = (int)r.StatusCode;
        r.Dispose();
        throw new NoGood($"it was answered {status}");
    }

    private static async Task<string> TextAsync(HttpResponseMessage r, CancellationToken ct)
    {
        using (r) return await r.Content.ReadAsStringAsync(ct);
    }

    private static async Task<JsonObject> JsonAsync(HttpResponseMessage r, CancellationToken ct) => JsonNode.Parse(await TextAsync(r, ct)) as JsonObject ?? throw new JsonException();

    [GeneratedRegex("<script[^>]* src=\"/?(main-[A-Za-z0-9_-]{8}\\.js)\"")] private static partial Regex Script();
}
