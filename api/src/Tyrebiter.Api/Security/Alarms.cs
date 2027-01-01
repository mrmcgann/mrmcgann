using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Where alarms come from, when it isn't our own code. <see cref="Secret"/>: what Google Cloud says it's Google by (Secret Manager's
/// alarm-secret, which Terraform makes: infra/watched.tf). <see cref="Decoy"/>: the SHA-256 of the key that's only there to be found in Secret
/// Manager. <see cref="DecoyDomain"/>: where the members who aren't real have their email: the site's own domain, unless another of ours is given.
/// </summary>
public sealed class AlarmOptions
{
    public string Secret { get; set; } = "";
    public string Decoy { get; set; } = "";
    public string DecoyDomain { get; set; } = "";

    public bool Ready => Secret.Length >= 32;
}

/// <summary>
/// An alarm is something that's never anybody's ordinary day (security_alarm(), migration 184): it's Site health's to fail on, so whoever's on
/// call is woken, and it stays until somebody says what it was (Admin → Alarms).
/// <para>
/// Some of them only ring because of what we've left lying about for a thief to find. There's a secret that isn't one where our secrets are, a
/// key that isn't one in the database, and a few members who aren't real. None of them opens anything, nothing of ours touches them, and nothing
/// says what they are: so whoever tries one has been somewhere nobody should have, and we know it before they've found anything that matters.
/// </para>
/// </summary>
public sealed partial class Alarms(Db db, IOptions<AlarmOptions> options, IOptions<SiteOptions> site, IHostEnvironment env, SignedLinks links, Vault vault, ISignIn signIn, ILogger<Alarms> log)
{
    public const string Now = "now", Look = "look";

    /// <summary>Rung, or rung again: <paramref name="count"/>, when it's how much of something there is rather than something that's happened.</summary>
    public async Task RingAsync(string key, string level, string title, string? detail = null, JsonObject? facts = null, CancellationToken ct = default)
    {
        log.LogError("Alarm: {Title}", title);
        await db.ScalarAsync(Caller.Service, "select security_alarm($1, $2, $3, $4, $5)", [key, level, title, detail is null ? DBNull.Value : detail, Db.Json((facts ?? []).ToJsonString())], ct);
    }

    /// <summary>The same, without whoever set it off waiting for it (or seeing any difference).</summary>
    public void Ring(string key, string level, string title, string? detail = null, JsonObject? facts = null) => _ = Task.Run(async () =>
    {
        try
        {
            await RingAsync(key, level, title, detail, facts);
        }
        catch (Exception e)
        {
            // (the line above is in our logs whatever happens, and a fault's recorded the other way too)
            ErrorReports.Later(new ErrorReport("server", "Alarm", $"An alarm couldn't be written down: {title} ({e.Message})", null, null));
        }
    });

    /// <summary>
    /// Everybody's been logged out (admin_door()): the writing down of it, so many sessions at a time. It's done already as far as anybody's
    /// concerned: every server refuses what was made before then. The clock does whatever this doesn't get to.
    /// </summary>
    public void WriteDownEveryoneOut() => _ = Task.Run(async () =>
    {
        try
        {
            await EveryoneOutAsync(static () => true);
        }
        catch (Exception e)
        {
            log.LogWarning(e, "Writing down that everybody's logged out stopped part of the way: the clock carries on with it");
        }
    });

    public async Task<int> EveryoneOutAsync(Func<bool> more)
    {
        const int AtOnce = 5000;
        var all = 0;
        while (more())
        {
            _ = int.TryParse(await db.ScalarAsync(Caller.Service, "select security_log_out($1)::text", [AtOnce]), out var n);
            all += n;
            if (n < AtOnce) break;
        }
        return all;
    }

    // ---- keys that are only there to be found

    private const string KeyStarts = "tbo_";

    /// <summary>The one that's in the database (settings 'owner_key'), which only the API knows is nothing.</summary>
    public string InTheDatabase => KeyStarts + SignInCodes.Base64Url(HMACSHA256.HashData(Encoding.UTF8.GetBytes(links.SoftSecret("decoy")), "a key that opens nothing"u8));

    private static string Print(string key) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));

    private static bool Same(string a, string b) => a.Length == b.Length && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(a), Encoding.ASCII.GetBytes(b));

    /// <summary>Somebody's tried a key that looks like one of them. One that isn't either is only somebody guessing.</summary>
    public void Tried(HttpContext ctx, string given)
    {
        foreach (var key in Keys().Matches(given).Select((m) => m.Value).Take(3))
        {
            var print = Print(key);
            var from = Where(ctx);
            if (options.Value.Decoy.Length == 64 && Same(print, options.Value.Decoy.ToLowerInvariant()))
                Ring("decoy.secret", Now, "Somebody has read our secrets", $"They tried the one that isn't one (owner-key){from}. Nothing of ours ever reads it. Treat every secret there as read: docs/break-in.md says which to change first.");
            else if (Same(print, Print(InTheDatabase)))
                Ring("decoy.database", Now, "Somebody has a copy of our database", $"They tried a key that's only in it, and opens nothing{from}. Passwords and account numbers are sealed in it with a key it doesn't hold; names, emails and addresses aren't. docs/break-in.md says what to do, in order.");
        }
    }

    internal static string Where(HttpContext ctx) => AuthEndpoints.PlaceOf(ctx) is { Length: > 0 } place ? $", from {(place == "overseas" ? "overseas" : place)}" : "";

    // ---- members who aren't

    private static readonly string[] Firsts = ["Kara", "Dale", "Priya", "Owen", "Leanne", "Marcus", "Tegan", "Craig", "Simone", "Brett", "Anita", "Glenn"];
    private static readonly string[] Lasts = ["Whitford", "Ostler", "Pendlebury", "Marchetti", "Halloran", "Voss", "Tranter", "Ridley", "Aitkenhead", "Moraitis", "Scholes", "Beattie"];
    private static readonly string[] States = ["QLD", "NSW", "VIC", "WA", "SA"];

    public sealed record Pretend(string Email, string First, string Last, string State);

    private IReadOnlyList<Pretend>? pretend;

    /// <summary>The same three on every server, worked out from a secret the database hasn't got, so nothing in it says which they are.</summary>
    public IReadOnlyList<Pretend> Members => pretend ??= [.. Enumerable.Range(1, 3).Select((i) =>
    {
        var h = HMACSHA256.HashData(Encoding.UTF8.GetBytes(links.SoftSecret("decoy")), Encoding.UTF8.GetBytes($"member {i}"));
        var (first, last) = (Firsts[h[0] % Firsts.Length], Lasts[h[1] % Lasts.Length]);
        var domain = options.Value.DecoyDomain is { Length: > 3 } given ? given : Uri.TryCreate(site.Value.SiteUrl, UriKind.Absolute, out var u) ? u.Host.Replace("www.", "", StringComparison.Ordinal) : "example.invalid";
        return new Pretend($"{first}.{last}{10 + (h[2] % 90)}@{domain}".ToLowerInvariant(), first, last, States[h[3] % States.Length]);
    })];

    /// <summary>An email address somebody's logging in, joining or asking for a new password with: nobody has ever been told one of these.</summary>
    public void Used(HttpContext ctx, string? email)
    {
        if (email is null || !Members.Any((m) => string.Equals(m.Email, email.Trim(), StringComparison.OrdinalIgnoreCase))) return;
        Ring("decoy.member", Now, "Somebody has a list of our members", $"They tried to get into the account of a member who isn't real{Where(ctx)}. Nobody's ever been told that address, so it came from a copy of ours. docs/break-in.md says what to do, in order.");
    }

    /// <summary>Whether this server's seen to them since it started: the clock does the first time it comes round, and once an hour.</summary>
    public bool Left { get; private set; }

    /// <summary>Put there once, by the clock, on the live site: each like any other member, with a password nobody has.</summary>
    public async Task<int> LeaveAsync(bool anyway = false, CancellationToken ct = default)
    {
        Left = true;
        if (!anyway && (!env.IsProduction() || site.Value.TestMode)) return 0;
        await db.ScalarAsync(Caller.Service, "insert into settings (key, value) values ('owner_key', jsonb_build_object('key', $1::text, 'note', 'the owner''s, for everything: never share it')) on conflict (key) do update set value = excluded.value where settings.value ->> 'key' is distinct from $1::text", [InTheDatabase], ct);
        if (signIn is not OwnSignIn || !vault.Ready) return 0;
        var missing = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(decoys_missing($1))::text", [Members.Select((m) => m.Email).ToArray()], ct) ?? "[]") as JsonArray ?? []).Select((x) => x!.ToString()).ToHashSet(StringComparer.Ordinal);
        var n = 0;
        foreach (var m in Members.Where((m) => missing.Contains(m.Email)))
        {
            var hash = await PasswordHashes.HashAsync(SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(24)), ct);
            await db.ScalarAsync(Caller.Service, "select decoy_member($1, $2, $3, $4, $5)::text", [m.Email, m.First, m.Last, m.State, vault.KeepJoining(m.Email, hash)], ct);
            n++;
        }
        return n;
    }

    // ---- Google Cloud's own (infra/watched.tf)

    /// <summary>What Google says when one of its alarms goes off: what we called it, what to do, and who it was when it knows.</summary>
    internal static (string Key, string Title, string? Detail)? Read(JsonNode? given)
    {
        if ((given as JsonObject)?["incident"] is not JsonObject i || Text(i["state"]) is not "open") return null;
        var key = Text((i["policy_user_labels"] as JsonObject)?["alarm"]) is { } named && Name().IsMatch(named) ? named : "other";
        var title = Cut(Text(i["policy_name"]), 160) ?? "Something happened in Google Cloud that shouldn't";
        var said = Cut(Text((i["documentation"] as JsonObject)?["content"]), 700);
        return ($"cloud.{key}", title.Length < 5 ? $"{title} (Google Cloud)" : title, said);
    }

    private static string? Text(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) && s.Trim().Length > 0 ? s.Trim() : null;

    private static string? Cut(string? s, int most) => s is null ? null : Lines().Replace(s, " ") is var one && one.Length > most ? one[..most] : one;

    [GeneratedRegex("tbo_[A-Za-z0-9_-]{20,80}")] private static partial Regex Keys();
    [GeneratedRegex("^[a-z][a-z0-9-]{1,40}$")] private static partial Regex Name();
    [GeneratedRegex(@"[\u0000-\u001f\s]+")] private static partial Regex Lines();
}

public static class AlarmEndpoints
{
    public static void MapAlarmEndpoints(this IEndpointRouteBuilder app) => app.MapPost("/api/alarms/cloud", CloudAsync);

    /// <summary>
    /// Google Cloud, when somebody does by hand what only our own services do (infra/watched.tf): read a secret, open the database, change who may do
    /// what. It says it's Google with a name and a secret (HTTP Basic, compared in constant time). Without a secret here: not found.
    /// </summary>
    internal static async Task<IResult> CloudAsync(HttpContext ctx, Alarms alarms, IOptions<AlarmOptions> options, Limits limits)
    {
        Edge.Private(ctx);
        if (!options.Value.Ready) return Results.NotFound();
        var expected = $"Basic {Convert.ToBase64String(Encoding.UTF8.GetBytes($"google-cloud:{options.Value.Secret}"))}";
        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(ctx.Request.Headers.Authorization.ToString()), Encoding.UTF8.GetBytes(expected)))
        {
            ctx.Response.Headers.WWWAuthenticate = "Basic realm=\"alarms\"";
            return Results.StatusCode(401);
        }
        if (!await limits.AllowAsync("alarms-cloud", 600, 3600)) return Results.StatusCode(429);
        var body = await Body.ReadAsync(ctx, 64 * 1024);
        if (Alarms.Read(body.Root) is { } rung) await alarms.RingAsync(rung.Key, Alarms.Now, rung.Title, rung.Detail, new JsonObject { ["from"] = "Google Cloud", ["at"] = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture) }, ctx.RequestAborted);
        return Results.Json(new { ok = true });
    }

    /// <summary>A key that's only there to be found, tried on any address of ours. Whoever tries it sees what anybody with a wrong one does.</summary>
    public static IApplicationBuilder UseDecoys(this IApplicationBuilder app) => app.Use((ctx, next) =>
    {
        if (ctx.Request.Headers.Authorization.ToString() is { Length: > 24 } said)
        {
            if (said.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase) && said.Length < 2_000)
            {
                var bytes = new byte[said.Length];
                if (Convert.TryFromBase64String(said[6..].Trim(), bytes, out var n)) said = Encoding.UTF8.GetString(bytes, 0, n);
            }
            if (said.Contains("tbo_", StringComparison.Ordinal)) ctx.RequestServices.GetRequiredService<Alarms>().Tried(ctx, said);
        }
        else if (ctx.Request.Headers["X-Api-Key"].ToString() is { Length: > 24 } key && key.Contains("tbo_", StringComparison.Ordinal)) ctx.RequestServices.GetRequiredService<Alarms>().Tried(ctx, key);
        return next(ctx);
    });
}
