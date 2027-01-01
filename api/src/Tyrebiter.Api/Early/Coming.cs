using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Early;

/// <summary>The certificate somebody's shown at an address: its last moment, and whether a browser would take it.</summary>
public sealed record Certificate(DateTimeOffset Ends, bool Good);

public interface ICertificates
{
    /// <summary>What's shown there, or null when nobody could be reached.</summary>
    Task<Certificate?> ShownAsync(string host, CancellationToken ct = default);
}

public sealed class Certificates : ICertificates
{
    public Task<Certificate?> ShownAsync(string host, CancellationToken ct = default) => ShownAsync(host, 443, ct);

    internal static async Task<Certificate?> ShownAsync(string host, int port, CancellationToken ct = default)
    {
        Certificate? shown = null;
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(10));
            using var line = new TcpClient();
            await line.ConnectAsync(host, port, limit.Token);
            // (one that's no good is turned down here as it would be anywhere, once it's been seen what it was)
            await using var tls = new SslStream(line.GetStream(), false, (_, given, _, wrong) =>
            {
                if (given is X509Certificate2 c) shown = new(new DateTimeOffset(c.NotAfter.ToUniversalTime(), TimeSpan.Zero), wrong == SslPolicyErrors.None);
                return wrong == SslPolicyErrors.None;
            });
            await tls.AuthenticateAsClientAsync(new SslClientAuthenticationOptions { TargetHost = host }, limit.Token);
        }
        catch (Exception e) when (e is SocketException or IOException or System.Security.Authentication.AuthenticationException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            // what was seen before it went wrong is what there is
        }
        return shown;
    }
}

/// <summary>What the morning look asks each company with.</summary>
public sealed record ComingSetup(string SiteHost, string StatusHost, MessageOptions Messages, string MailFrom, string GitHubToken, string GitHubApi, string AnthropicKey, string AnthropicBase, IReadOnlyList<string> Models, IReadOnlyList<Part>? Parts = null);

/// <summary>
/// Each morning, what's going to run out or be turned off if nobody does anything, while there's still time to do it: the certificates the
/// site can't open without, what's left with the company that sends texts, whether our emails are still allowed to be sent as us, what
/// Stripe's waiting for, GitHub's pass, whether anybody else could pass for us by email (OurName.cs), and that each of the Claude models we ask is still there. Left in health_marks 'coming' for Site
/// health to say (EarlyChecks.OfComing). A date only a person knows is in kept_dates.
/// </summary>
public sealed class Coming(HttpClient http, Db db, ICertificates certificates, IPayments payments, ComingSetup setup, ILogger<Coming> log, Alarms? alarms = null)
{
    private sealed record Item(string Key, string Status, string Title, string? Detail = null, string? Fix = null)
    {
        /// <param name="at">When it was asked.</param>
        public JsonObject Json(DateTimeOffset at, JsonNode? kept = null) =>
            new() { ["key"] = Key, ["status"] = Status, ["title"] = Title, ["detail"] = Detail, ["fix"] = Fix, ["kept"] = kept, ["at"] = at.UtcDateTime.ToString("o", CultureInfo.InvariantCulture) };
    }

    /// <summary>How long between tries of an address that doesn't answer.</summary>
    internal TimeSpan Pause { get; init; } = TimeSpan.FromSeconds(3);

    /// <summary>Everything looked at once. The answer: how many need seeing to.</summary>
    public async Task<int> LookAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        var before = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce((select value from health_marks where key = 'coming'), '{}'::jsonb)::text", ct: ct) ?? "{}") as JsonObject ?? [];
        JsonObject? Was(string key) => (before["items"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault((x) => x["key"]?.ToString() == key);
        var items = new JsonArray();
        var wrong = 0;
        // (what: what it is, for when nobody can say how it is)
        async Task Look(string key, string what, Func<JsonObject?, Task<(Item? Item, JsonNode? Kept)>> look)
        {
            JsonObject? said;
            try
            {
                var (item, kept) = await look(Was(key));
                said = item?.Json(now, kept);
            }
            catch (Exception e) when (!ct.IsCancellationRequested)
            {
                // whatever it was, the rest are still asked
                log.LogWarning(e, "What's coming up couldn't be asked about ({What})", key);
                said = Unasked(key, what, Was(key)?.DeepClone() as JsonObject, now);
            }
            if (said is null) return;
            if (said["status"]?.ToString() is "warn" or "fail") wrong++;
            items.Add(said);
        }

        if (setup.SiteHost.Length > 0) await Look("certificate", "the site's certificate", async (_) => (Certificate("certificate", "The site's certificate", await ShownAsync(setup.SiteHost, ct), now, "Nobody can open the site the day it runs out. Fastly makes a new one by itself a month before: see what it says about it (Fastly → Security → TLS certificates)."), null));
        if (setup.StatusHost.Length > 0)
            await Look("status_certificate", "the status page's certificate", async (_) => (Certificate("status_certificate", "The status page's certificate", await ShownAsync(setup.StatusHost, ct), now, "Google makes a new one by itself: see what it says about it (Google Cloud → Certificate Manager)."), null));
        if (setup.Messages.TwilioAccountSid.Length > 0 && setup.Messages.TwilioAuthToken.Length > 0) await Look("texts", "what's left for texts", (was) => TextsAsync(was, now, ct));
        if (OurName.Domain(setup.SiteHost) is { } domain) await Look("name", "our domain's own records", (was) => NameAsync(domain, was, ct));
        if (setup.Messages.ResendApiKey.Length > 0) await Look("emails", "whether our emails may be sent as us", async (_) => (await EmailsAsync(ct), null));
        if (payments.Ready) await Look("stripe", "what Stripe's waiting for", async (_) => (await StripeAsync(now), null));
        if (setup.GitHubToken.Length > 0) await Look("github", "our pass for GitHub", async (_) => (await GitHubAsync(now, ct), null));
        if (setup.AnthropicKey.Length > 0) await Look("claude", "the Claude models we ask", async (_) => (await ModelsAsync(ct), null));
        if (setup.Parts is { Count: > 0 } parts) await Look("parts", "what's known against anything we're built from", async (_) => (await PartsAsync(parts, ct), null));
        await db.ScalarAsync(Caller.Service, "select early_mark('coming', $1::jsonb, $2)::text", [Db.Json(new JsonObject { ["items"] = items }.ToJsonString()), now], ct);
        return wrong;
    }

    /// <summary>
    /// One that couldn't be asked this morning: what it said last still stands. When nobody's been able to ask for three days, that's said
    /// instead of "all's well", since it could be anything by now.
    /// </summary>
    private static JsonObject Unasked(string key, string what, JsonObject? was, DateTimeOffset now)
    {
        var said = was ?? new Item(key, "ok", $"{char.ToUpperInvariant(what[0])}{what[1..]}", "It couldn't be checked this morning.").Json(now);
        if (said["status"]?.ToString() != "ok" || !DateTimeOffset.TryParse(said["at"]?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) || now - at < TimeSpan.FromDays(2.5)) return said;
        said["status"] = "warn";
        said["title"] = $"We haven't been able to check {what} since {Say(at)}";
        said["detail"] = "It's asked about each morning.";
        said["fix"] = "The API's log says why it couldn't be (Google Cloud → Logging: “couldn't be asked about”).";
        return said;
    }

    /// <summary>The certificate shown there; one that doesn't answer is tried three times, as it's only looked at once a day.</summary>
    private async Task<Certificate?> ShownAsync(string host, CancellationToken ct)
    {
        for (var tries = 1; ; tries++)
        {
            if (await certificates.ShownAsync(host, ct) is { } shown) return shown;
            if (tries == 3) return null;
            await Task.Delay(Pause, ct);
        }
    }

    // ---- each of them

    private static Item? Certificate(string key, string what, Certificate? shown, DateTimeOffset now, string fix)
    {
        if (shown is null) return new(key, "warn", $"{what} couldn't be looked at", "Nothing answered at its address.", fix);
        var days = (int)Math.Floor((shown.Ends - now).TotalDays);
        return days < 0 ? new(key, "fail", $"{what} has run out", $"It ran out {EarlyChecks.In(Math.Min(-1, days))}.", fix)
            : !shown.Good ? new(key, "fail", $"{what} isn't one that browsers take", "It hasn't run out: it's for another address, or from somebody they don't know.", fix)
            : days <= 3 ? new(key, "fail", $"{what} runs out {EarlyChecks.In(days)}", "It should have been made again weeks ago.", fix)
            : days <= 21 ? new(key, "warn", $"{what} runs out {EarlyChecks.In(days)}", "It should have been made again by now.", fix)
            : new(key, "ok", what, $"It runs out {EarlyChecks.In(days)}, and is made again by itself before then.");
    }

    /// <summary>What's left with Twilio, and how long that lasts at what's been spent lately (what it was each morning is kept for a fortnight).</summary>
    private async Task<(Item?, JsonNode?)> TextsAsync(JsonObject? was, DateTimeOffset now, CancellationToken ct)
    {
        using var ask = new HttpRequestMessage(HttpMethod.Get, $"https://api.twilio.com/2010-04-01/Accounts/{setup.Messages.TwilioAccountSid}/Balance.json");
        ask.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{setup.Messages.TwilioAccountSid}:{setup.Messages.TwilioAuthToken}")));
        var said = await JsonAsync(ask, ct);
        var left = decimal.Parse(said["balance"]!.ToString(), NumberStyles.Number, CultureInfo.InvariantCulture);
        var money = said["currency"]?.ToString() ?? "USD";
        var kept = (was?["kept"] as JsonArray ?? []).OfType<JsonObject>().Select((k) => (At: DateTimeOffset.Parse(k["at"]!.ToString(), CultureInfo.InvariantCulture), Left: (decimal)k["left"]!))
            .Where((k) => now - k.At < TimeSpan.FromDays(15) && now - k.At > TimeSpan.FromHours(12)).ToList();
        kept.Add((now, left));
        // what's gone out each day (more than the day before is somebody topping it up)
        decimal spent = 0;
        for (var i = 1; i < kept.Count; i++) spent += Math.Max(0, kept[i - 1].Left - kept[i].Left);
        var days = Math.Max(1, (decimal)(now - kept[0].At).TotalDays);
        var each = kept.Count > 1 ? spent / days : 0;
        var lasts = each > 0 ? (int)Math.Min(999, Math.Floor(left / each)) : 999;
        var keep = new JsonArray([.. kept.Select((k) => (JsonNode)new JsonObject { ["at"] = k.At.UtcDateTime.ToString("o", CultureInfo.InvariantCulture), ["left"] = k.Left })]);
        var amount = $"{money} {left.ToString("N2", CultureInfo.InvariantCulture)}";
        const string Fix = "Top it up, or turn on Auto recharge (Twilio → Billing): without it nobody can get a code to join or log in, and nobody on call gets a text.";
        return (left <= 5 || lasts <= 2 ? new("texts", "fail", $"The texts are about to run out: {amount} left with Twilio", each > 0 ? $"About {Days(lasts)} at what's being spent." : null, Fix)
            : left <= 20 || lasts <= 10 ? new("texts", "warn", $"The texts will run out soon: {amount} left with Twilio", each > 0 ? $"About {Days(lasts)} at what's being spent." : null, Fix)
            : new("texts", "ok", "Credit for texts", $"{amount} left with Twilio{(each > 0 && lasts < 999 ? $", about {Days(lasts)} at what's being spent" : "")}."), keep);
    }

    private static string Days(int n) => n == 1 ? "a day" : $"{n} days";

    /// <summary>Whether Resend still lets us send as our own address: it stops when the domain's records are changed.</summary>
    private async Task<Item?> EmailsAsync(CancellationToken ct)
    {
        using var ask = new HttpRequestMessage(HttpMethod.Get, "https://api.resend.com/domains");
        ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", setup.Messages.ResendApiKey);
        using var r = await http.SendAsync(ask, ct);
        // (a key that can only send, which is all it needs to be, isn't told: nothing's said of it then)
        if (r.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) return null;
        r.EnsureSuccessStatusCode();
        var all = (JsonNode.Parse(await r.Content.ReadAsStringAsync(ct))?["data"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var ours = setup.MailFrom[(setup.MailFrom.LastIndexOf('@') + 1)..].Trim('>', ' ');
        var domain = all.Where((d) => d["name"]?.ToString() is { } name && (ours == name || ours.EndsWith($".{name}", StringComparison.OrdinalIgnoreCase))).OrderByDescending((d) => d["name"]!.ToString().Length).FirstOrDefault();
        const string Fix = "Resend → Domains says which record is missing or wrong. Put it back where the domain's kept.";
        return domain is null ? new("emails", "warn", $"Resend doesn't know {ours}", "Our emails are sent from an address there.", Fix)
            : domain["status"]?.ToString() is "verified" ? new("emails", "ok", "Sending email as ourselves", $"Resend's happy with {ours}.")
            : new("emails", "fail", "Our emails aren't allowed to be sent as us any more", $"Resend says {ours} is “{domain["status"]}”.", Fix);
    }

    /// <summary>Our name (OurName.cs). A domain that's moved since yesterday is an alarm: it stays until somebody says it was us.</summary>
    private async Task<(Item? Item, JsonNode? Kept)> NameAsync(string domain, JsonObject? was, CancellationToken ct)
    {
        async Task<IReadOnlyList<string>> Ask(string name, string what, int type)
        {
            using var r = await http.GetAsync(new Uri($"https://dns.google/resolve?name={Uri.EscapeDataString(name)}&type={what}"), ct);
            r.EnsureSuccessStatusCode();
            return OurName.Read(JsonNode.Parse(await r.Content.ReadAsStringAsync(ct)), type);
        }
        var said = OurName.Of(domain, await Ask(domain, "TXT", 16), await Ask($"_dmarc.{domain}", "TXT", 16), await Ask(domain, "CAA", 257), await Ask(domain, "NS", 2), was?["kept"]?["servers"]?.ToString());
        if (said.Moved && alarms is not null) await alarms.RingAsync("domain.moved", Alarms.Now, said.Title, $"{said.Detail} {said.Fix}", ct: ct);
        return (new("name", said.Status, said.Title, said.Detail, said.Fix), new JsonObject { ["servers"] = said.Servers });
    }

    /// <summary>What Stripe's waiting for from us, and by when: it stops paying out, then stops taking payments.</summary>
    private async Task<Item?> StripeAsync(DateTimeOffset now)
    {
        if (await payments.StandingAsync() is not { } s) return null;
        const string Fix = "Stripe's dashboard says what it needs at the top of the page.";
        if (!s.Charges || !s.Payouts)
            return new("stripe", "fail", s.Charges ? "Stripe has stopped paying us" : "Stripe has stopped taking payments for us", s.Why is null ? null : $"It says: {s.Why}.", Fix);
        if (s.Overdue > 0 || s.By is { } by && (by - now).TotalDays <= 3) return new("stripe", "fail", "Stripe's about to stop: it's been waiting for something from us", s.By is { } d ? $"By {Say(d)}." : null, Fix);
        if (s.Waiting > 0) return new("stripe", "warn", $"Stripe's waiting for {(s.Waiting == 1 ? "something" : $"{s.Waiting} things")} from us{(s.By is { } b ? $", by {Say(b)}" : "")}", null, Fix);
        return new("stripe", "ok", "Our account with Stripe", "Nothing's waiting.");
    }

    private static string Say(DateTimeOffset at) => TimeZoneInfo.ConvertTime(at, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).ToString("d MMMM yyyy", CultureInfo.InvariantCulture);

    /// <summary>The pass Site health's fixes and Ask Claude use: GitHub says when it runs out with everything it answers.</summary>
    private async Task<Item?> GitHubAsync(DateTimeOffset now, CancellationToken ct)
    {
        using var ask = new HttpRequestMessage(HttpMethod.Get, $"{setup.GitHubApi.TrimEnd('/')}/rate_limit");
        ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", setup.GitHubToken);
        ask.Headers.TryAddWithoutValidation("User-Agent", "Tyrebiter");
        using var r = await http.SendAsync(ask, ct);
        const string Fix = "Make a new one on GitHub (Settings → Developer settings), and put it in Secret Manager's github-token (infra/README.md).";
        if (r.StatusCode == HttpStatusCode.Unauthorized) return new("github", "warn", "Our pass for GitHub has run out", "Site health's fixes and Ask Claude can't read the code without it.", Fix);
        r.EnsureSuccessStatusCode();
        if (!r.Headers.TryGetValues("github-authentication-token-expiration", out var given) || !DateTimeOffset.TryParse(given.First().Replace(" UTC", "Z", StringComparison.Ordinal), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var ends))
            return new("github", "ok", "Our pass for GitHub", "It has no last day.");
        var days = (int)Math.Floor((ends - now).TotalDays);
        return days <= 21 ? new("github", "warn", $"Our pass for GitHub runs out {EarlyChecks.In(Math.Max(0, days))}", "Site health's fixes and Ask Claude can't read the code without it.", Fix) : new("github", "ok", "Our pass for GitHub", $"It runs out {EarlyChecks.In(days)}.");
    }

    /// <summary>Each Claude model we ask is there: Anthropic turns old ones off, about a year after a newer one, and what asked them just stops.</summary>
    private async Task<Item?> ModelsAsync(CancellationToken ct)
    {
        var gone = new List<string>();
        foreach (var model in setup.Models.Distinct(StringComparer.Ordinal))
        {
            using var ask = new HttpRequestMessage(HttpMethod.Get, $"{setup.AnthropicBase.TrimEnd('/')}/v1/models/{Uri.EscapeDataString(model)}");
            ask.Headers.Add("x-api-key", setup.AnthropicKey);
            ask.Headers.Add("anthropic-version", "2023-06-01");
            using var r = await http.SendAsync(ask, ct);
            if (r.StatusCode == HttpStatusCode.NotFound) gone.Add(model);
            else r.EnsureSuccessStatusCode();
        }
        return gone.Count == 0 ? new("claude", "ok", "The Claude models we ask", "Every one's still there.")
            : new("claude", "warn", $"{string.Join(" and ", gone)} {(gone.Count == 1 ? "has" : "have")} been turned off", "What asked it (the automatic checks, search by photo, writing a listing, Ask Claude) has stopped working.", "Give the API a newer one (Anthropic__…Model), or have Claude Code change the one it starts with.");
    }

    /// <summary>
    /// Whether anything in the version that's running has turned out to have a hole in it, or to be a trap (Security/BuiltFrom.cs). What runs in
    /// front of people matters; of what only builds it, only a trap does.
    /// </summary>
    private async Task<Item?> PartsAsync(IReadOnlyList<Part> parts, CancellationToken ct)
    {
        var all = (await BuiltFrom.KnownAsync(parts, http, ct)).Where(BuiltFrom.Matters).ToList();
        static string Say(IGrouping<(string Name, string Version), Hole> g) =>
            $"{g.Key.Name} {g.Key.Version} ({g.First().Part.In}): {g.First().What.TrimEnd('.')}{(g.SelectMany((h) => h.Fixed).Distinct(StringComparer.Ordinal).ToList() is { Count: > 0 } f ? $". Fixed in {string.Join(" or ", f)}" : "")} ({string.Join(", ", g.Select((h) => h.Id).Take(3))}).";
        var traps = all.Where((h) => h.Bad == "trap").GroupBy((h) => (h.Part.Name, h.Part.Version)).ToList();
        if (traps.Count > 0)
            return new("parts", "fail", traps.Count == 1 ? $"Something we're built from is a trap: {traps[0].Key.Name} {traps[0].Key.Version}" : $"{traps.Count} of the parts we're built from are traps", string.Join(" ", traps.Take(5).Select(Say)),
                "Put back the last version that hadn't got it (Admin → Updates), then follow the plan for a break-in (docs/break-in.md): what it was in could have read whatever that could.");
        var holes = all.GroupBy((h) => (h.Part.Name, h.Part.Version)).ToList();
        return holes.Count > 0
            ? new("parts", "warn", holes.Count == 1 ? $"A hole has been found in something we're built from: {holes[0].Key.Name} {holes[0].Key.Version}" : $"Holes have been found in {holes.Count} of the parts we're built from", string.Join(" ", holes.Take(5).Select(Say)),
                "GitHub has a pull request with the newer one in it, or will have by tomorrow: merge it once its checks have passed.")
            : new("parts", "ok", "What we're built from", $"Nothing's known against any of its {parts.Count.ToString("N0", CultureInfo.InvariantCulture)} parts.");
    }

    private async Task<JsonObject> JsonAsync(HttpRequestMessage ask, CancellationToken ct)
    {
        using var r = await http.SendAsync(ask, ct);
        r.EnsureSuccessStatusCode();
        return JsonNode.Parse(await r.Content.ReadAsStringAsync(ct)) as JsonObject ?? throw new JsonException();
    }
}
