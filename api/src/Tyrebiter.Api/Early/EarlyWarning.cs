using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>Early warning's settings (Early:…). Our own rounds and the morning look at what's running out are for the live site, unless they're asked for.</summary>
public sealed class EarlyOptions
{
    /// <summary>Whether our robot does its rounds and what's running out is looked at: on for the live site when it isn't said.</summary>
    public bool? On { get; set; }

    /// <summary>The site's address for the rounds, when it isn't the public one (rehearsals).</summary>
    public string Address { get; set; } = "";
}

/// <summary>What members are up to, our rounds and what's coming, as Site health's checks, every minute with the rest of them (Health.RunChecksAsync).</summary>
public sealed class EarlyWarning(Db db, IOptions<EarlyOptions> options, IHostEnvironment env, ILogger<EarlyWarning> log)
{
    private IReadOnlyList<HealthCheck> last = [];

    public bool On => options.Value.On ?? env.IsProduction();

    public async Task<IReadOnlyList<HealthCheck>> ChecksAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        try
        {
            var look = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select (early_look($1) || jsonb_build_object('shut', doors_lately($1)))::text", [now], cancel) ?? "null") as JsonObject;
            var journeys = EarlyLook.Read(look?["journeys"] as JsonObject);
            List<HealthCheck> checks =
            [
                .. EarlyLook.Members(journeys, now, EarlyChecks.Can(look?["rounds"] as JsonArray, now), [.. (look?["shut"] as JsonArray ?? []).Select((d) => d!.ToString())]), EarlyChecks.OfRounds(look?["rounds"] as JsonArray, On, now), EarlyChecks.OfServers(look?["servers"] as JsonArray), EarlyChecks.OfSwitches(look?["off"] as JsonArray),
                .. EarlyChecks.OfComing(look?["coming"] as JsonObject, On, now), EarlyChecks.OfDates(look?["dates"] as JsonArray),
            ];
            var (all, held) = EarlyChecks.Hold(checks, look?["held"] as JsonObject, now);
            if (held.Count > 0 || look?["held"] is JsonObject { Count: > 0 })
                await db.ScalarAsync(Caller.Service, "select early_mark('early', $1::jsonb, $2)::text", [Db.Json(held.ToJsonString()), now], cancel);
            return last = all;
        }
        catch (Exception e) when (e is NpgsqlException or DbBusyException or System.Text.Json.JsonException)
        {
            // (the other checks matter more than these: what was known a minute ago is still the best there is)
            log.LogWarning(e, "What members are doing couldn't be looked at");
            return last;
        }
    }
}
