using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Who's trying to get in, and what's been shut because of it, as Site health's checks, every minute with the rest of them
/// (Health.RunChecksAsync). An alarm that's open and can't wait fails, so it wakes whoever's on call; it's over when somebody says what it was.
/// </summary>
public sealed class SecurityWatch(Db db, IHostEnvironment env, IOptions<SiteOptions> site, IOptions<AlarmOptions> alarms, IConfiguration config, ISignIn signIn, ILogger<SecurityWatch> log)
{
    /// <summary>As the checks beside them have it (src/lib/healthChecks.ts).</summary>
    public const string Area = "Security";

    private IReadOnlyList<HealthCheck> last = [];

    public async Task<IReadOnlyList<HealthCheck>> ChecksAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        try
        {
            var look = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select security_look($1)::text", [now], cancel) ?? "null") as JsonObject;
            return last = [.. Of(look, now), .. env.IsProduction() && !site.Value.TestMode ? [Setup(look, signIn is OwnSignIn, alarms.Value.Ready, config["Stripe:SecretKey"])] : Array.Empty<HealthCheck>()];
        }
        catch (Exception e) when (e is NpgsqlException or DbBusyException or System.Text.Json.JsonException)
        {
            // (what was known a minute ago is still the best there is)
            log.LogWarning(e, "Who's trying to get in couldn't be looked at");
            return last;
        }
    }

    private static readonly Dictionary<string, string> Doors = new(StringComparer.Ordinal)
    {
        ["cashouts"] = "Cash-outs are stopped", ["software"] = "Other companies' software is shut out", ["changes"] = "The site isn't taking anything new", ["team"] = "The staff pages are shut to everyone but owners",
    };

    /// <summary>How long something can be shut before it's said that it still is.</summary>
    private static readonly TimeSpan Long = TimeSpan.FromHours(4);

    internal static IReadOnlyList<HealthCheck> Of(JsonObject? look, DateTimeOffset now)
    {
        if (look is null) return [];
        var open = (look["alarms"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var urgent = open.Where((a) => Text(a["level"]) == Alarms.Now).ToList();
        var checks = new List<HealthCheck>();
        const string Key = "security.alarms";
        if ((urgent.Count > 0 ? urgent[0] : open.FirstOrDefault()) is { } first)
        {
            var more = open.Count - 1;
            checks.Add(new(Key, Area, urgent.Count > 0 ? "fail" : "warn", Cut($"{Text(first["title"])}{(more == 0 ? "" : $", and {more} more")}", 160), Text(first["detail"]),
                urgent.Count > 0 ? "docs/break-in.md says what to do first, in order. When you know what it was, say so on Admin → Alarms: until then it stays here." : "When you know what it was, say so on Admin → Alarms.", Value: open.Count));
        }
        else checks.Add(new(Key, Area, "ok", "No alarms", "Nothing's been touched that only a thief would touch."));

        var shut = (look["doors"] as JsonObject ?? []).Where((d) => Doors.ContainsKey(d.Key)).Select((d) => (d.Key, At: When((d.Value as JsonObject)?["at"]) ?? now, Why: Text((d.Value as JsonObject)?["why"]))).OrderBy((d) => d.At).ToList();
        if (shut.Count > 0)
            checks.Add(new("security.doors", Area, now - shut[0].At > Long ? "warn" : "ok", $"{string.Join(". ", shut.Select((d) => Doors[d.Key]))}", $"Since {Early.EarlyChecks.Clock(shut[0].At)}{(shut[0].Why is { } why ? $": {why}" : "")}.", "An owner can open it again on Admin → Alarms.", Value: shut.Count));

        var locks = Number(look["locks"]);
        checks.Add(locks == 0 ? new("security.locks", Area, "ok", "Nobody's told us somebody's in their account")
            : new("security.locks", Area, "ok", locks == 1 ? "1 member says somebody was in their account" : $"{locks} members say somebody was in their accounts", "Their accounts are locked, and they're in the queue.", Value: locks));
        return checks;
    }

    /// <summary>What's weaker than it could be on the live site, however well it's running: said until it's seen to.</summary>
    internal static HealthCheck Setup(JsonObject? look, bool ours, bool cloud, string? stripe)
    {
        var weak = new List<(string What, string Fix)>();
        if (stripe?.StartsWith("sk_live", StringComparison.Ordinal) == true)
            weak.Add(("our key for Stripe can do everything there is to do there, which is more than we ever ask of it", "make one that can only do what we do (infra/README.md, step 17)"));
        if (!cloud) weak.Add(("Google Cloud has no way of telling us when somebody's in it", "put up the settings Terraform makes for it (infra/README.md, step 32)"));
        if (ours && Number(look?["owners"]) is var owners && owners < 2)
            weak.Add((owners == 0 ? "no owner has a passkey that opens the staff pages" : "only one owner could open the staff pages, so nobody could if they lost their passkey", "make somebody else an owner, each with a passkey (Admin, Staff)"));
        if (ours && Number(look?["waiting"]) is > 0 and var waiting) weak.Add((waiting == 1 ? "a passkey's been waiting more than a day for an owner to say yes or no to it" : $"{waiting} passkeys have been waiting more than a day for an owner to say yes or no to them", "ask whose it is, then say so on Admin, Staff"));
        const string Key = "security.setup";
        if (weak.Count == 0) return new(Key, Area, "ok", "Locked as well as we know how");
        static string Said(IEnumerable<string> all) => string.Join(", and ", all) is var s ? $"{char.ToUpperInvariant(s[0])}{s[1..]}." : "";
        return new(Key, Area, "warn", weak.Count == 1 ? "One thing could be locked better" : $"{weak.Count} things could be locked better", Said(weak.Select((w) => w.What)), Said(weak.Select((w) => w.Fix)), Value: weak.Count);
    }

    private static string? Text(JsonNode? n) => n?.ToString() is { Length: > 0 } s ? s : null;
    private static int Number(JsonNode? n) => int.TryParse(n?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v : 0;
    private static DateTimeOffset? When(JsonNode? n) => DateTimeOffset.TryParse(n?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at) ? at : null;
    private static string Cut(string s, int most) => s.Length > most ? s[..most] : s;
}
