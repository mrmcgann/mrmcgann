using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Background checks on vehicle listings (migration 157; register section 111; src/lib/background.ts). The database says
/// what's waiting (background_take()) and does everything with an answer (background_record()): this asks the supplier
/// (<see cref="IVehicleChecks"/>), says whether what came back is for the vehicle in the listing, and records it. It runs
/// on the clock each minute, straight after a change the API made (a listing that's just gone live), and once more, with
/// the member waiting, as an offer is accepted.
/// </summary>
public sealed class BackgroundChecks(Db db, IVehicleChecks checks, Settings settings, PublicCache cache, IOptions<CheckOptions> options, ILogger<BackgroundChecks> log)
{
    private const int Together = 4;
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(30);
    private int kicked;

    /// <summary>Whether they're on: a supplier's connected, and our team hasn't turned them off (settings "background").</summary>
    public async Task<bool> OnAsync() =>
        checks.Ready && ((await settings.GetAsync("background"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False);

    /// <summary>Whether money owing can be read too.</summary>
    public bool OwingReady => checks.Ready && checks.OwingReady;

    /// <summary>
    /// The clock's: the database told whether a supplier's connected, listings nobody has asked about queued (every ten
    /// minutes), and what's waiting asked, a few at a time while there's time.
    /// </summary>
    public async Task<JsonObject> RunAsync(DateTimeOffset now, TimeSpan budget, CancellationToken cancel = default)
    {
        await db.ScalarAsync(Caller.Service, "select background_mark($1, $2, $3)::text", [checks.Ready, OwingReady, checks.Ready ? checks.Name : null], cancel);
        if (!await OnAsync()) return new JsonObject { ["on"] = false };
        var queued = now.Minute % 10 == 7 ? await db.ScalarAsync(Caller.Service, "select background_sweep(50)::text", null, cancel) : null;
        var (done, failed) = await DrainAsync(budget, cancel);
        return new JsonObject { ["on"] = true, ["queued"] = int.Parse(queued ?? "0", CultureInfo.InvariantCulture), ["done"] = done, ["failed"] = failed };
    }

    /// <summary>After a change the API made: a listing that's just gone live is asked about in a moment, not at the clock's
    /// next minute. A failure waits for the clock.</summary>
    public void Kick()
    {
        if (!checks.Ready || !options.Value.Kick || Interlocked.Exchange(ref kicked, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(500);
                Interlocked.Exchange(ref kicked, 0);
                if (await OnAsync()) await DrainAsync(TimeSpan.FromSeconds(25), default);
            }
            catch (Exception e)
            {
                Interlocked.Exchange(ref kicked, 0);
                log.LogWarning(e, "Background checks: what's waiting is left for the clock");
            }
        });
    }

    private async Task<(int Done, int Failed)> DrainAsync(TimeSpan budget, CancellationToken cancel)
    {
        var clock = Stopwatch.StartNew();
        int done = 0, failed = 0;
        while (clock.Elapsed < budget && !cancel.IsCancellationRequested)
        {
            var batch = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select background_take($1)::text", [Together], cancel) ?? "[]") as JsonArray ?? [];
            if (batch.Count == 0) break;
            var said = await Task.WhenAll(batch.OfType<JsonObject>().Select((item) => OneAsync(item, Longest, cancel)));
            done += said.Count((r) => (string?)r?["status"] == "done");
            failed += said.Count((r) => (string?)r?["status"] != "done");
            if (batch.Count < Together) break;
        }
        return (done, failed);
    }

    /// <summary>
    /// An offer about to be accepted (background_sale_start(): the seller accepting it, or its buyer taking a
    /// counter-offer): stolen and money owing read again, free, while they wait. What's new that the listing hadn't
    /// shown, for the sentence that says why the sale didn't go ahead; nothing when there's nothing new, or the records
    /// can't be read in time (then the clock asks, and both sides are told before it's paid for).
    /// </summary>
    public async Task<IReadOnlyList<string>> BeforeSaleAsync(Caller who, long? lot, long? offer, CancellationToken cancel = default)
    {
        if (!await OnAsync()) return [];
        try
        {
            if (await db.ScalarAsync(Caller.Service, "select background_sale_start($1, $2, $3)::text", [who.UserId, lot, offer], cancel) is not { } json || JsonNode.Parse(json) is not JsonObject item) return [];
            var r = await OneAsync(item, TimeSpan.FromSeconds(Background.Limits.SaleSeconds), cancel);
            return (r?["news"] as JsonArray ?? []).Select((x) => Js.String(x)).ToList();
        }
        catch (PostgresException e)
        {
            // a check that can't be kept never stops a sale the two of them agreed to
            log.LogError(e, "The check before a sale couldn't be kept");
            ErrorReports.Later(new ErrorReport("server", "The check before a sale couldn't be kept", e.MessageText, null, null));
            return [];
        }
    }

    /// <summary>One asked and recorded: background_record()'s answer (its status, and what's new).</summary>
    private async Task<JsonObject?> OneAsync(JsonObject item, TimeSpan wait, CancellationToken cancel)
    {
        string? S(string k) => item[k] is null ? null : Js.String(item[k]);
        var ask = new VehicleAsk((long)Js.Number(item["id"]), S("why") ?? "", S("plate"), S("state"), S("vin"), Js.Truthy(item["records"]), Js.Truthy(item["owing"]),
            S("make"), S("model"), item["year"] is null ? null : (int)Js.Number(item["year"]));
        var p = new JsonObject { ["supplier"] = checks.Name };
        using var late = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        late.CancelAfter(wait);
        try
        {
            var a = await checks.AskAsync(ask, late.Token);
            p["reference"] = a.Reference;
            p["problem"] = a.Problem;
            if (a.Records is { } r) p["records"] = Records(r, S("category") ?? "", ask);
            if (a.Owing is { } o) p["owing"] = new JsonObject { ["any"] = o.Any, ["holders"] = new JsonArray([.. o.Holders.Select((h) => (JsonNode)h)]) };
        }
        catch (Exception e) when (!cancel.IsCancellationRequested && e is not OutOfMemoryException)
        {
            log.LogWarning(e, "Background check {Id} couldn't be read", ask.Id);
            p["problem"] = e is OperationCanceledException or TimeoutException ? "It took too long to answer" : AskWords.CutText(e.Message, 200);
        }
        var json = await db.ScalarAsync(Caller.Service, "select background_record($1, $2)::text", [ask.Id, Db.Json(p.ToJsonString())], cancel);
        cache.Forget($"lot:{S("lot")}");
        return json is null ? null : JsonNode.Parse(json) as JsonObject;
    }

    /// <summary>The records as background_record() keeps them, with whether they're for the vehicle in the listing
    /// (sameVehicle()) and what they say it is (recordIs()).</summary>
    internal static JsonObject Records(VehicleRecords r, string category, VehicleAsk ask)
    {
        static string? Day(DateOnly? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return new JsonObject
        {
            ["matched"] = r.Found && Background.SameVehicle(category, ask.Make, ask.Year, r.Make, r.Year), ["is"] = r.Found ? Background.RecordIs(r.Year, r.Make, r.Model) : null, ["vin"] = r.Vin,
            ["stolen"] = r.Stolen, ["written_off"] = r.WrittenOff, ["written_state"] = r.WrittenState, ["written_on"] = Day(r.WrittenOn),
            ["registered"] = r.Registered, ["rego_state"] = r.RegoState, ["rego_until"] = Day(r.RegoUntil),
        };
    }

    /// <summary>Asked again by its seller (background_again()): their side of the listing, with the check on its way.</summary>
    public async Task<string?> AgainAsync(Caller who, long lot)
    {
        var json = await db.ScalarAsync(who, "select background_again($1)::text", [lot]);
        Kick();
        return json;
    }

    public async Task<int> PruneAsync() => int.Parse(await db.ScalarAsync(Caller.Service, "select background_prune()::text") ?? "0", CultureInfo.InvariantCulture);
}
