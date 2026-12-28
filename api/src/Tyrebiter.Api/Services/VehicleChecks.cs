using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One vehicle to look up (background_ask_doc(), migration 157): by its number plate and state, or its VIN or chassis
/// number (both when a listing gives both), and which parts are wanted. Make, Model and Year are what the listing says,
/// for us to hold the answer to: a supplier is never sent them, nor anything about who's selling.
/// </summary>
public sealed record VehicleAsk(long Id, string Why, string? Plate, string? State, string? Vin, bool Records, bool Owing, string? Make = null, string? Model = null, int? Year = null);

/// <summary>What the national vehicle and police records say. Found is false when they don't know the plate or VIN. WrittenOff
/// is "none", "repairable", "statutory", "inspected" or "other", Registered "registered", "unregistered" or "suspended", a
/// state one of our eight; anything the records left out is null.</summary>
public sealed record VehicleRecords(bool Found, string? Make = null, string? Model = null, int? Year = null, string? Vin = null, bool? Stolen = null,
    string? WrittenOff = null, string? WrittenState = null, DateOnly? WrittenOn = null, string? Registered = null, string? RegoState = null, DateOnly? RegoUntil = null);

/// <summary>What the PPSR says: whether anyone has a claim on it, and who.</summary>
public sealed record MoneyOwing(bool Any, IReadOnlyList<string> Holders);

/// <summary>An answer: the parts that came back (one that didn't is asked for again), the supplier's own reference, and what
/// went wrong when something did (never a plate, a VIN or a key).</summary>
public sealed record VehicleAnswer(VehicleRecords? Records, MoneyOwing? Owing, string? Reference = null, string? Problem = null);

/// <summary>
/// The supplier of background checks (register section 111): the company that may read NEVDIS (stolen, written off,
/// registered) and the PPSR (money owing) for us. Which one is still to be chosen, so everything else goes through this:
/// connecting one is a class of its own here, its key in Secret Manager, and its name in Checks:Supplier. An answer it
/// can't give throws, and is tried again (background_record()).
/// </summary>
public interface IVehicleChecks
{
    /// <summary>Whether one's connected: without one nothing's asked for, sold or shown.</summary>
    bool Ready { get; }

    /// <summary>Whether it reads the PPSR too, so money owing can be offered.</summary>
    bool OwingReady { get; }

    /// <summary>Its name, for our team's record of each check.</summary>
    string Name { get; }

    Task<VehicleAnswer> AskAsync(VehicleAsk ask, CancellationToken cancel = default);
}

/// <summary>Until a supplier's connected.</summary>
public sealed class NoVehicleChecks : IVehicleChecks
{
    public bool Ready => false;
    public bool OwingReady => false;
    public string Name => "none";

    public Task<VehicleAnswer> AskAsync(VehicleAsk ask, CancellationToken cancel = default) => throw new InvalidOperationException("No supplier of background checks is connected.");
}

/// <summary>Checks:Supplier ("test", never on the live site; a supplier's own name once one's chosen), Checks:Reports the same for
/// history reports (<see cref="IVehicleReports"/>), and Checks:Kick, off in tests so what's paid for waits for the clock.</summary>
public sealed class CheckOptions
{
    public string Supplier { get; set; } = "";
    public string Reports { get; set; } = "";
    public string Valuer { get; set; } = "";
    public bool Kick { get; set; } = true;
}

/// <summary>
/// For development: made-up answers, the same each time for the same plate or VIN, which is always the listing's own unless
/// it says otherwise. STOLEN, WOFF (a repairable write-off), STAT (a statutory one), OWING, NOREGO, OTHER (it's for
/// something else), NOTFND (the records don't know it) and DOWN (no answer) anywhere in the plate or VIN do what they
/// say, and LATER has money owing only once an offer's being accepted.
/// </summary>
public sealed class TestVehicleChecks : IVehicleChecks
{
    public bool Ready => true;
    public bool OwingReady => true;
    public string Name => "Test records";

    public Task<VehicleAnswer> AskAsync(VehicleAsk ask, CancellationToken cancel = default)
    {
        var by = $"{ask.Plate}{ask.Vin}".ToUpperInvariant();
        bool Says(string word) => by.Contains(word, StringComparison.Ordinal);
        if (Says("DOWN")) throw new HttpRequestException("The test records are down");
        var reference = $"TEST-{ask.Id.ToString(CultureInfo.InvariantCulture)}";
        var owing = !ask.Owing ? null : Says("OWING") || (Says("LATER") && ask.Why == "sale")
            ? new MoneyOwing(true, ["Sample Finance Pty Ltd"]) : new MoneyOwing(false, []);
        if (!ask.Records) return Task.FromResult(new VehicleAnswer(null, owing, reference));
        if (Says("NOTFND")) return Task.FromResult(new VehicleAnswer(new VehicleRecords(false), owing, reference));
        var records = new VehicleRecords(true,
            Says("OTHER") ? "HOLDEN" : ask.Make?.ToUpperInvariant(), Says("OTHER") ? "COMMODORE" : ask.Model?.ToUpperInvariant(), Says("OTHER") ? 2009 : ask.Year,
            ask.Vin is { Length: 17 } vin ? vin : SampleVin(by), Says("STOLEN"),
            Says("WOFF") ? "repairable" : Says("STAT") ? "statutory" : "none", Says("WOFF") || Says("STAT") ? "VIC" : null, Says("WOFF") || Says("STAT") ? new DateOnly(2021, 3, 9) : null,
            ask.Plate is null || Says("NOREGO") ? "unregistered" : "registered", ask.Plate is null || Says("NOREGO") ? null : ask.State,
            ask.Plate is null || Says("NOREGO") ? null : DateOnly.FromDateTime(DateTime.UtcNow).AddMonths(8));
        return Task.FromResult(new VehicleAnswer(records, owing, reference));
    }

    /// <summary>A VIN's 17 characters that no vehicle has: the letters a VIN can use and numbers, from the plate.</summary>
    private static string SampleVin(string by)
    {
        const string Letters = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(by));
        return "TEST" + string.Concat(hash.Take(7).Select((b) => Letters[b % Letters.Length])) + string.Concat(hash.Skip(7).Take(6).Select((b) => (char)('0' + (b % 10))));
    }
}
