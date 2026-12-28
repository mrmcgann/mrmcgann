using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One variant of a car as the Green Vehicle Guide has it, in our own words (fuel_figures, migration 158): the years it was
/// sold, our kind of car, fuel (petrol, diesel, hybrid, electric or lpg), what it's filled with (91, 95, 98, diesel, lpg,
/// electric), gearbox (auto or manual) and driven wheels (2WD, 4WD or AWD) where the guide says, then litres and kilowatt
/// hours every 100 km, grams of CO2 a kilometre and how far a full charge goes.
/// </summary>
public sealed record FuelFigure(string Id, string Make, string Model, string? Variant, int FirstYear, int LastYear, string? Kind, string Fuel, string? Grade = null,
    string? Trans = null, string? Drive = null, int? EngineCc = null, decimal? Litres = null, decimal? Kwh = null, int? Co2 = null, int? RangeKm = null);

/// <summary>
/// The Australian Government's Green Vehicle Guide (register section 112): fuel use and emissions of every light vehicle sold
/// here since 2004, given to businesses once they've agreed to the Department's licence. Until that's done there's none, so
/// no listing shows a figure; connecting it is a class of its own here, its key in Secret Manager, and "guide" in Fuel:Guide.
/// </summary>
public interface IFuelGuide
{
    bool Ready { get; }

    /// <summary>Every variant it has. Anything that goes wrong throws: a part of the guide is never taken for all of it.</summary>
    IAsyncEnumerable<FuelFigure> ReadAsync(CancellationToken cancel = default);
}

/// <summary>Until it's connected.</summary>
public sealed class NoFuelGuide : IFuelGuide
{
    public bool Ready => false;

    public IAsyncEnumerable<FuelFigure> ReadAsync(CancellationToken cancel = default) => throw new InvalidOperationException("The Green Vehicle Guide isn't connected.");
}

/// <summary>For development (Fuel:Guide "test", never on the live site): made-up figures for a few cars.</summary>
public sealed class TestFuelGuide : IFuelGuide
{
    private static readonly FuelFigure[] Figures =
    [
        new("TEST-1", "Toyota", "Corolla", "Ascent", 2007, 2013, "hatch", "petrol", "91", "manual", "2WD", 1798, 7.3m, null, 173),
        new("TEST-2", "Toyota", "Corolla", "Ascent", 2007, 2013, "hatch", "petrol", "91", "auto", "2WD", 1798, 7.7m, null, 182),
        new("TEST-3", "Toyota", "HiLux", "SR5", 2016, 2020, "ute", "diesel", "diesel", "auto", "4WD", 2755, 8.5m, null, 224),
        new("TEST-4", "Ford", "Ranger", "XLT", 2015, 2022, "ute", "diesel", "diesel", "auto", "4WD", 3198, 8.9m, null, 234),
        new("TEST-5", "Mazda", "CX-5", null, 2012, 2017, "suv", "petrol", "91", "auto", "2WD", 1998, 6.4m, null, 149),
        new("TEST-6", "Tesla", "Model 3", null, 2019, 2030, "sedan", "electric", "electric", "auto", "2WD", null, null, 14.9m, 0, 491),
    ];

    public bool Ready => true;

    public async IAsyncEnumerable<FuelFigure> ReadAsync([EnumeratorCancellation] CancellationToken cancel = default)
    {
        foreach (var f in Figures) { cancel.ThrowIfCancellationRequested(); yield return f; }
        await Task.CompletedTask;
    }
}

/// <summary>
/// The clock's: the guide read again each week, a batch at a time (fuel_load(), migration 158), and what it no longer has
/// taken away at the end. A read that stops part way, or comes back with less than half of what we had, changes nothing that
/// was there; it's tried again the next day.
/// </summary>
public sealed class FuelFigures(Db db, IFuelGuide guide)
{
    private const int Batch = 500;
    private static readonly TimeSpan Every = TimeSpan.FromDays(6.5);
    private static readonly JsonSerializerOptions Snake = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };

    public bool Ready => guide.Ready;

    /// <summary>How many variants it brought in, or 0 when it was read within the week.</summary>
    public async Task<long> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        if (!guide.Ready) return 0;
        var last = await db.ScalarAsync(Caller.Service, "select extract(epoch from at)::bigint::text from health_marks where key = 'fuel_guide'", null, cancel);
        if (last is not null && now - DateTimeOffset.FromUnixTimeSeconds(long.Parse(last, CultureInfo.InvariantCulture)) < Every) return 0;
        var run = now.ToUnixTimeMilliseconds();
        var batch = new List<FuelFigure>(Batch);
        await foreach (var f in guide.ReadAsync(cancel))
        {
            batch.Add(f);
            if (batch.Count < Batch) continue;
            await LoadAsync(batch, run, false, cancel);
            batch.Clear();
        }
        var answer = await LoadAsync(batch, run, true, cancel);
        return (long?)answer?["models"] ?? 0;
    }

    private async Task<JsonNode?> LoadAsync(List<FuelFigure> rows, long run, bool done, CancellationToken cancel) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select fuel_load($1::jsonb, $2::bigint, $3::boolean)::text", [Db.Json(JsonSerializer.Serialize(rows, Snake)), run, done], cancel) ?? "null");
}
