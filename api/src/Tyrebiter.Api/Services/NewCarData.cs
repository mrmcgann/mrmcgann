using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One version of a new model, as a data company has it (NewCarVersion in src/lib/newCars.ts): its drive-away price where
/// they have one, the whole of it, in dollars, and what it's like. What they don't say is left out.
/// </summary>
public sealed record NewCarVersion(string Name, int? Price = null, string? Engine = null, string? Fuel = null, string? Trans = null, string? Drive = null, int? PowerKw = null, int? TorqueNm = null,
    decimal? Litres = null, decimal? Kwh = null, int? Co2 = null, int? RangeKm = null, int? Seats = null, int? TowKg = null, string? Warranty = null);

/// <summary>A new model (new_car_models, migration 168): our kind of car, and the state its prices are worked out for.</summary>
public sealed record NewCarModel(string Id, string Make, string Model, int Year, string? Kind, string? PriceState, IReadOnlyList<NewCarVersion> Variants);

/// <summary>
/// Whoever gives us every new car on sale in Australia, with its versions and drive-away prices (register section 122): AutoGrab,
/// JATO and RedBook each sell it. Until there's one the showroom is made from what businesses list here. Connecting one is a
/// class of its own here, its key in Secret Manager, and its name in NewCars:Supplier.
/// </summary>
public interface INewCarData
{
    bool Ready { get; }

    /// <summary>Who it is, as the showroom says under their prices.</summary>
    string Name { get; }

    /// <summary>Every model they have. Anything that goes wrong throws: a part of it is never taken for all of it.</summary>
    IAsyncEnumerable<NewCarModel> ReadAsync(CancellationToken cancel = default);
}

/// <summary>Until there's one.</summary>
public sealed class NoNewCarData : INewCarData
{
    public bool Ready => false;

    public string Name => "";

    public IAsyncEnumerable<NewCarModel> ReadAsync(CancellationToken cancel = default) => throw new InvalidOperationException("Nobody gives us new cars yet.");
}

/// <summary>For development (NewCars:Supplier "test", never on the live site): two models nobody makes, and made-up prices.</summary>
public sealed class TestNewCarData : INewCarData
{
    private static readonly NewCarModel[] Models =
    [
        new("TEST-1", "Bilby", "Outback", 2027, "suv", "QLD",
        [
            new("Outback GX", 42990, "2.0L turbo petrol", "Petrol", "Automatic", "2WD", 140, 300, 7.2m, null, 164, null, 5, 1800, "7 years, unlimited km"),
            new("Outback GXL", 48990, "2.0L turbo petrol", "Petrol", "Automatic", "AWD", 140, 300, 7.8m, null, 178, null, 7, 2000, "7 years, unlimited km"),
            new("Outback Electric", 59990, null, "Electric", "Automatic", "AWD", 230, 420, null, 17.4m, 0, 480, 5, 1600, "7 years, unlimited km"),
        ]),
        new("TEST-2", "Bilby", "Digger", 2027, "ute", "QLD",
        [
            new("Digger Work", null, "2.4L turbo diesel", "Diesel", "Manual", "4WD", 150, 450, 7.9m, null, 208, null, 5, 3500, "7 years, unlimited km"),
            new("Digger Tour", 64990, "2.4L turbo diesel", "Diesel", "Automatic", "4WD", 150, 500, 8.1m, null, 213, null, 5, 3500, "7 years, unlimited km"),
        ]),
    ];

    public bool Ready => true;

    public string Name => "Sample Car Data";

    public async IAsyncEnumerable<NewCarModel> ReadAsync([EnumeratorCancellation] CancellationToken cancel = default)
    {
        foreach (var m in Models) { cancel.ThrowIfCancellationRequested(); yield return m; }
        await Task.CompletedTask;
    }
}

/// <summary>
/// The clock's: every new car read again each day, a batch at a time (new_car_load(), migration 168), and what they no longer
/// have taken away at the end. A read that stops part way, or comes back with less than half of what we had, takes nothing away.
/// </summary>
public sealed class NewCars(Db db, INewCarData data, ReadingState state)
{
    private const int Batch = 200;
    private static readonly TimeSpan Every = TimeSpan.FromHours(20);
    private static readonly JsonSerializerOptions Snake = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    public bool Ready => data.Ready;

    /// <summary>How many models it brought in, or 0 when they were read within the day.</summary>
    public async Task<long> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        if (!data.Ready) return 0;
        var last = await db.ScalarAsync(Caller.Service, "select extract(epoch from at)::bigint::text from health_marks where key = 'new_cars'", null, cancel);
        if (last is not null && now - DateTimeOffset.FromUnixTimeSeconds(long.Parse(last, CultureInfo.InvariantCulture)) < Every) return 0;
        var run = now.ToUnixTimeMilliseconds();
        var batch = new List<NewCarModel>(Batch);
        await foreach (var m in data.ReadAsync(cancel))
        {
            batch.Add(m);
            if (batch.Count < Batch) continue;
            await LoadAsync(batch, run, false, cancel);
            batch.Clear();
        }
        var answer = await LoadAsync(batch, run, true, cancel);
        state.Forget();
        return (long?)answer?["models"] ?? 0;
    }

    private async Task<JsonNode?> LoadAsync(List<NewCarModel> rows, long run, bool done, CancellationToken cancel) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select new_car_load($1::jsonb, $2::bigint, $3, $4::boolean)::text", [Db.Json(JsonSerializer.Serialize(rows, Snake)), run, data.Name, done], cancel) ?? "null");
}
