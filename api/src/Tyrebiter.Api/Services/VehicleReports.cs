using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>One vehicle to get the whole record of (report_take(), migration 160): by its number plate and state, or its VIN or
/// chassis number (both when a listing gives both). Never who's buying the report, or who's selling the vehicle.</summary>
public sealed record HistoryAsk(Guid Id, string? Plate, string? State, string? Vin);

/// <summary>What the records said of a vehicle (VehicleReport in src/lib/vehicleReport.ts): anything they left out is null. States are
/// one of our eight; Built and Complied "2016-03"; a write-off's Kind "repairable", "statutory", "inspected" or "other";
/// a registration's Status "registered", "unregistered" or "suspended".</summary>
public sealed record VehicleHistory(HistoryVehicle? Vehicle, HistoryStolen? Stolen, IReadOnlyList<HistoryWriteOff>? WrittenOff, HistoryOwing? Owing, HistoryRegistration? Registration, IReadOnlyList<HistoryReading>? Odometer);
public sealed record HistoryVehicle(int? Year = null, string? Make = null, string? Model = null, string? Body = null, string? Colour = null, string? Engine = null, string? Vin = null, string? Plate = null, string? PlateState = null, string? Built = null, string? Complied = null);
public sealed record HistoryStolen(bool? Now, DateOnly? On = null, string? State = null);
public sealed record HistoryWriteOff(string Kind, DateOnly? On = null, string? State = null, string? Why = null);
public sealed record HistoryOwing(bool? Any, IReadOnlyList<HistoryClaim> Items, string? Certificate = null);
public sealed record HistoryClaim(string Holder, string? What = null, DateOnly? Since = null);
public sealed record HistoryRegistration(string? Status, string? State = null, DateOnly? Until = null);
public sealed record HistoryReading(int Km, DateOnly On, string? From = null);

/// <summary>An answer: what the records said (none when they don't know the plate or VIN: Unknown), the PPSR's own search certificate as
/// a PDF, and the supplier's reference. One that can't be given throws, and is tried again.</summary>
public sealed record HistoryAnswer(VehicleHistory? History, byte[]? Certificate = null, bool Unknown = false, string? Reference = null);

/// <summary>
/// The supplier of vehicle history reports (register section 114): the same company as the background checks' or another, allowed to
/// give the whole record of a vehicle and a PPSR search certificate. Still to be chosen, so everything goes through this:
/// connecting one is a class of its own here, its key in Secret Manager, and its name in Checks:Reports.
/// </summary>
public interface IVehicleReports
{
    /// <summary>Whether one's connected: without one nobody can buy a report.</summary>
    bool Ready { get; }

    /// <summary>Its name, kept with each report.</summary>
    string Name { get; }

    Task<HistoryAnswer> AskAsync(HistoryAsk ask, CancellationToken cancel = default);
}

/// <summary>Until a supplier's connected.</summary>
public sealed class NoVehicleReports : IVehicleReports
{
    public bool Ready => false;
    public string Name => "none";

    public Task<HistoryAnswer> AskAsync(HistoryAsk ask, CancellationToken cancel = default) => throw new InvalidOperationException("No supplier of history reports is connected.");
}

/// <summary>
/// For development: a made-up record, the same each time for the same plate or VIN. STOLEN, WOFF (written off twice), OWING, WOUND
/// (the kilometres go down), NOTFND (the records don't know it), DOWN (no answer) and SLOW (half a minute) anywhere in the
/// plate or VIN do what they say.
/// </summary>
public sealed class TestVehicleReports : IVehicleReports
{
    public bool Ready => true;
    public string Name => "Test records";

    public async Task<HistoryAnswer> AskAsync(HistoryAsk ask, CancellationToken cancel = default)
    {
        var by = $"{ask.Plate}{ask.Vin}".ToUpperInvariant();
        bool Says(string word) => by.Contains(word, StringComparison.Ordinal);
        if (Says("DOWN")) throw new HttpRequestException("The test records are down");
        if (Says("SLOW")) await Task.Delay(TimeSpan.FromSeconds(30), cancel);
        var reference = $"TEST-{ask.Id:N}"[..13].ToUpperInvariant();
        if (Says("NOTFND")) return new(null, Unknown: true, Reference: reference);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var history = new VehicleHistory(
            new(2016, "Mazda", "CX-5 Maxx Sport", "Wagon", "Red", "2.5 L petrol", ask.Vin is { Length: 17 } ? ask.Vin : "TESTVEHCLE0123456", ask.Plate, ask.State, "2016-03", "2016-05"),
            Says("STOLEN") ? new(true, today.AddDays(-20), "VIC") : new(false),
            Says("WOFF") ? [new("repairable", new(2018, 2, 1), "NSW", "Impact: front left"), new("inspected", new(2018, 7, 19), "NSW")] : [],
            Says("OWING") ? new(true, [new("Sample Finance Pty Ltd", "Motor vehicle", new(2023, 4, 12))], "0000 0000 0000 0000") : new(false, [], "0000 0000 0000 0000"),
            new("registered", ask.State ?? "QLD", today.AddMonths(6)),
            Says("WOUND") ? [new(184_300, new(2021, 5, 4), "Registration"), new(96_000, new(2024, 8, 9), "Inspection")] : [new(24_150, new(2018, 5, 14), "Registration"), new(118_900, new(2024, 11, 19), "Registration")]);
        return new(history, "%PDF-1.4\n% a made-up certificate, for development\n%%EOF\n"u8.ToArray(), Reference: reference);
    }
}

/// <summary>
/// Vehicle history reports (migration 160): each is paid for first (<see cref="ServiceSales"/>), then got from the supplier while its
/// buyer waits, or by the clock when the records are slow. The database keeps what they said and does everything with an
/// answer (report_record()): it's ready, it's tried again, or what was paid is given back.
/// </summary>
public sealed class VehicleReports(Db db, IVehicleReports supplier, IOptions<CheckOptions> options, ILogger<VehicleReports> log)
{
    private const int Together = 3;
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(60);
    private int kicked;
    private static readonly JsonSerializerOptions Kept = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower, DefaultIgnoreCondition = JsonIgnoreCondition.Never };

    /// <summary>The clock's: the database told whether a supplier's connected, and what's paid for and waiting got, a few at a time
    /// while there's time (whether or not they're still for sale: these were paid for).</summary>
    public async Task<JsonObject> RunAsync(TimeSpan budget, CancellationToken cancel = default)
    {
        await db.ScalarAsync(Caller.Service, "select reports_mark($1, $2)::text", [supplier.Ready, supplier.Ready ? supplier.Name : null], cancel);
        var (ready, other) = supplier.Ready ? await DrainAsync(budget, cancel) : (0, 0);
        return new JsonObject { ["on"] = supplier.Ready, ["ready"] = ready, ["other"] = other };
    }

    /// <summary>Straight after one's paid for, however that was (Stripe's message comes with nobody waiting). A failure waits for the clock.</summary>
    public void Kick()
    {
        if (!supplier.Ready || !options.Value.Kick || Interlocked.Exchange(ref kicked, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(500);
                Interlocked.Exchange(ref kicked, 0);
                await DrainAsync(TimeSpan.FromSeconds(25), default);
            }
            catch (Exception e)
            {
                Interlocked.Exchange(ref kicked, 0);
                log.LogWarning(e, "History reports: what's waiting is left for the clock");
            }
        });
    }

    private async Task<(int Ready, int Other)> DrainAsync(TimeSpan budget, CancellationToken cancel)
    {
        var clock = Stopwatch.StartNew();
        int ready = 0, other = 0;
        while (clock.Elapsed < budget && !cancel.IsCancellationRequested)
        {
            var batch = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select report_take($1)::text", [Together], cancel) ?? "[]") as JsonArray ?? [];
            if (batch.Count == 0) break;
            var said = await Task.WhenAll(batch.OfType<JsonObject>().Select((item) => OneAsync(item, Longest, cancel)));
            ready += said.Count((x) => x == "ready");
            other += said.Count((x) => x != "ready");
            if (batch.Count < Together) break;
        }
        return (ready, other);
    }

    /// <summary>One its buyer has just paid for, while they wait for it (up to WaitSeconds): where it got to. The clock carries on with
    /// one that isn't ready.</summary>
    public async Task<string> WaitAsync(Guid id, CancellationToken cancel = default)
    {
        if (!supplier.Ready) return "waiting";
        var clock = Stopwatch.StartNew();
        var longest = TimeSpan.FromSeconds(VehicleReport.Limits.WaitSeconds);
        try
        {
            while (true)
            {
                var item = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select report_take(1, $1)::text", [id], cancel) ?? "[]") as JsonArray)?.OfType<JsonObject>().FirstOrDefault();
                if (item is not null) return await OneAsync(item, longest - clock.Elapsed, cancel) ?? "waiting";
                // got already, not due yet after a try that failed, or being got by whoever heard it was paid for first: that one's waited for
                var now = await db.ScalarAsync(Caller.Service, "select case when status = 'waiting' and lease_until > now() then 'busy' else status end from vehicle_reports where id = $1", [id], cancel);
                if (now != "busy" || clock.Elapsed > longest - TimeSpan.FromSeconds(1)) return now is null or "busy" ? "waiting" : now;
                await Task.Delay(500, cancel);
            }
        }
        catch (NpgsqlException e)
        {
            // paid for, and the clock gets it: never a failure on the page
            log.LogError(e, "A history report's answer couldn't be kept");
            return "waiting";
        }
    }

    private async Task<string?> OneAsync(JsonObject item, TimeSpan wait, CancellationToken cancel)
    {
        string? S(string k) => item[k] is null ? null : Js.String(item[k]);
        var ask = new HistoryAsk(Guid.Parse(S("id")!), S("plate"), S("state"), S("vin"));
        var p = new JsonObject { ["supplier"] = supplier.Name };
        byte[]? certificate = null;
        using var late = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        late.CancelAfter(wait);
        try
        {
            var a = await supplier.AskAsync(ask, late.Token);
            p["reference"] = a.Reference;
            if (a.Unknown) p["unknown"] = true;
            else if (a.History is { } h)
            {
                p["content"] = JsonSerializer.SerializeToNode(h, Kept);
                certificate = a.Certificate;
            }
        }
        catch (Exception e) when (!cancel.IsCancellationRequested && e is not OutOfMemoryException)
        {
            log.LogWarning(e, "History report {Id} couldn't be read", ask.Id);
            p["problem"] = e is OperationCanceledException or TimeoutException ? "It took too long to answer" : AskWords.CutText(e.Message, 200);
        }
        var json = await db.ScalarAsync(Caller.Service, "select report_record($1, $2, $3)::text", [ask.Id, Db.Json(p.ToJsonString()), certificate], cancel);
        return json is null ? null : (string?)JsonNode.Parse(json)?["status"];
    }

    public async Task<int> PruneAsync() => int.Parse(await db.ScalarAsync(Caller.Service, "select reports_prune()::text") ?? "0", CultureInfo.InvariantCulture);
}
