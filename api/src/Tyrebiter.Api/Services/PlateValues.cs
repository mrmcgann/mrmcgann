using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>One number plate to value (plate_value_start(), migration 161): the state it's registered in, and its kilometres when
/// they were given. Never who's asking.</summary>
public sealed record ValueAsk(string Plate, string State, int? Km);

/// <summary>What the valuer says it is and what it's worth, in dollars: the lower and higher prices of ones like it, and the
/// middle. Unknown: it doesn't know the plate. One that can't be given throws.</summary>
public sealed record ValueAnswer(string? Make = null, string? Model = null, string? Variant = null, int? Year = null, double? Low = null, double? Mid = null, double? High = null,
    bool Unknown = false, string? Reference = null);

/// <summary>
/// Whoever values a car by its number plate (register section 115): it finds out what it is, and what ones like it are worth
/// across Australia. Still to be chosen with the background checks' supplier (some do both), so everything goes through this:
/// connecting one is a class of its own here, its key in Secret Manager, and its name in Checks:Valuer. Each answer costs us,
/// so plate_value_start() decides whether one's asked for at all.
/// </summary>
public interface IVehicleValuer
{
    /// <summary>Whether one's connected: without one there's no number plate to type, only a make and model.</summary>
    bool Ready { get; }

    /// <summary>Its name, kept with each answer.</summary>
    string Name { get; }

    Task<ValueAnswer> ValueAsync(ValueAsk ask, CancellationToken cancel = default);
}

/// <summary>Until a valuer's connected.</summary>
public sealed class NoVehicleValuer : IVehicleValuer
{
    public bool Ready => false;
    public string Name => "none";

    public Task<ValueAnswer> ValueAsync(ValueAsk ask, CancellationToken cancel = default) => throw new InvalidOperationException("No valuer is connected.");
}

/// <summary>
/// For development: a made-up answer, the same each time for the same plate and kilometres. NOTFND (it doesn't know the plate), DOWN (no
/// answer), SLOW (longer than we wait) and CX5 (a Mazda) anywhere in the plate do what they say.
/// </summary>
public sealed class TestVehicleValuer : IVehicleValuer
{
    public bool Ready => true;
    public string Name => "Test valuer";

    public async Task<ValueAnswer> ValueAsync(ValueAsk ask, CancellationToken cancel = default)
    {
        bool Says(string word) => ask.Plate.Contains(word, StringComparison.Ordinal);
        if (Says("DOWN")) throw new HttpRequestException("The test valuer is down");
        if (Says("SLOW")) await Task.Delay(TimeSpan.FromMinutes(1), cancel);
        if (Says("NOTFND")) return new(Unknown: true, Reference: $"TEST-{ask.Plate}");
        var (make, model, variant, year, mid) = Says("CX5") ? ("Mazda", "CX-5", "Maxx Sport", 2016, 21_500d) : ("Toyota", "HiLux", "SR5", 2018, 42_000d);
        mid = Math.Max(mid * 0.4, mid - ((ask.Km ?? 100_000) - 100_000) * 0.09);
        return new(make, model, variant, year, mid * 0.9, mid, mid * 1.1, Reference: $"TEST-{ask.Plate}");
    }
}

/// <summary>
/// Valuing a car by its number plate (migration 161). The database decides whether it's asked for (a member who's authenticated,
/// one of their few, within what our team said to spend in a month, and never one it heard about in the last 30 days), and
/// keeps what it cost. Once the valuer's been asked its answer is always kept, even if whoever asked has gone.
/// </summary>
public sealed class PlateValues(Db db, IVehicleValuer valuer, ILogger<PlateValues> log)
{
    /// <summary>The clock's: the database told whether a valuer's connected.</summary>
    public async Task MarkAsync(CancellationToken cancel = default) =>
        await db.ScalarAsync(Caller.Service, "select car_valuer_mark($1, $2)::text", [valuer.Ready, valuer.Ready ? valuer.Name : null], cancel);

    /// <summary>One for a member ({ plate, state, km }): what it's worth ({ status: "ready", … }, with how our own lists name it), or
    /// status "unknown" or "failed". The database's refusals ('car_value:', 'not_authenticated') are thrown.</summary>
    public async Task<JsonObject> AskAsync(Guid member, JsonObject asked, CancellationToken cancel = default)
    {
        var start = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select plate_value_start($1, $2::jsonb)::text", [member, Db.Json(asked.ToJsonString())], cancel) ?? "{}") as JsonObject ?? [];
        if ((string?)start["status"] is "ready") return Named(start);

        var ask = new ValueAsk((string)start["plate"]!, (string)start["state"]!, (int?)start["km"]);
        var p = new JsonObject { ["supplier"] = valuer.Name };
        using var late = new CancellationTokenSource(TimeSpan.FromSeconds(CarValue.Limits.WaitSeconds));
        try
        {
            var a = await valuer.ValueAsync(ask, late.Token);
            p["reference"] = a.Reference;
            if (a.Unknown) p["unknown"] = true;
            else p["content"] = new JsonObject { ["make"] = a.Make, ["model"] = a.Model, ["variant"] = a.Variant, ["year"] = a.Year, ["low"] = a.Low, ["mid"] = a.Mid, ["high"] = a.High };
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            log.LogWarning(e, "A number plate couldn't be valued");
            p["problem"] = e is OperationCanceledException or TimeoutException ? "It took too long to answer" : AskWords.CutText(e.Message, 200);
        }
        var said = await db.ScalarAsync(Caller.Service, "select plate_value_record($1, $2::jsonb)::text", [Guid.Parse((string)start["id"]!), Db.Json(p.ToJsonString())], CancellationToken.None);
        return Named(JsonNode.Parse(said ?? "{}") as JsonObject ?? []);
    }

    /// <summary>With how our own lists name it (<c>list</c>: its category, make and model), so Start a listing can be filled in and ones
    /// like it searched for; null when they don't have it.</summary>
    private static JsonObject Named(JsonObject v)
    {
        if ((string?)v["status"] != "ready") return v;
        var read = Reader.ReadTitle($"{v["year"]} {v["make"]} {v["model"]}");
        v["list"] = read is { Ideas.Count: > 0, Make.Length: > 0 }
            ? new JsonObject { ["cat"] = read.Ideas[0].Category, ["make"] = read.Make, ["model"] = read.Model.Length > 0 ? read.Model : null } : null;
        return v;
    }

    public async Task<int> PruneAsync() => int.Parse(await db.ScalarAsync(Caller.Service, "select plate_values_prune()::text") ?? "0", System.Globalization.CultureInfo.InvariantCulture);
}
