using System.Globalization;

namespace Tyrebiter.Api.Services;

/// <summary>Where something's picked up or goes, as far as a price needs: never whose it is.</summary>
public sealed record CourierSpot(string Suburb, string State, string Postcode, bool Business);

/// <summary>What it's in: each side in centimetres, its weight in kilograms, and how many the same.</summary>
public sealed record CourierParcel(string Kind, int Length, int Width, int Height, double Weight, int Count);

/// <summary>One price asked for.</summary>
public sealed record CourierAsk(CourierSpot From, CourierSpot To, CourierParcel Parcel);

/// <summary>
/// One courier's price: what it charges us, GST included; the business days it takes; the days it can pick it up, and between when
/// ("09:00" to "17:00", on the clock there); whether someone has to sign for it; and whether there's a label to print. Key is the
/// company's own name for it, given back to it when it's booked.
/// </summary>
public sealed record CourierPrice(string Key, string Carrier, string? Service, decimal Cost, int? DaysFrom, int? DaysTo, IReadOnlyList<DateOnly> Pickup, string? From, string? To, bool Signed = false, bool Print = true);

/// <summary>Who and where, for the label and the driver. Never an email address: the company's given ours.</summary>
public sealed record CourierParty(string Name, string? Company, string Line1, string? Line2, string Phone, CourierSpot Spot);

/// <summary>One to book: our own reference (CB-00012), the price's key, the day, both ends, the parcel, what's in it, and a note to the driver.</summary>
public sealed record CourierOrder(string Ref, string Key, DateOnly Day, string? DayFrom, string? DayTo, CourierParty From, CourierParty To, CourierParcel Parcel, string Contents, string? Note);

/// <summary>One the company has ready to book: its reference, and what it costs us now.</summary>
public sealed record CourierReady(string Reference, decimal Cost);

public sealed record CourierEvent(DateTimeOffset? At, string What);

/// <summary>
/// Where one is: "draft" (it isn't booked), "booked", "collected", "moving", "out", "delivered", "problem" or "cancelled"; its tracking
/// number; what the courier says; each scan; and what's been charged on top so far, with why.
/// </summary>
public sealed record CourierNews(string State, string? Number = null, string? Said = null, IReadOnlyList<CourierEvent>? Events = null, decimal? Extra = null, string? ExtraWhy = null);

/// <summary>It can't be booked, and asking again won't help (the address, the parcel or the day): said in words, and given back.</summary>
public sealed class CourierRefusedException : Exception
{
    public CourierRefusedException() { }
    public CourierRefusedException(string words) : base(words) { }
    public CourierRefusedException(string words, Exception inner) : base(words, inner) { }
}

/// <summary>
/// The courier company (register section 116): one that books several couriers from any address in Australia on one account of ours.
/// Still to be chosen, so everything goes through this: connecting one is a class of its own here, its key in Secret Manager, and its
/// name in Couriers:Supplier. Asking for prices costs nothing. Booking is in two steps, so one that's asked twice is only booked once:
/// <see cref="PrepareAsync"/> gives a reference we keep before <see cref="ConfirmAsync"/>, which can be asked again for the same one.
/// Anything thrown but a <see cref="CourierRefusedException"/> is tried again.
/// </summary>
public interface ICourier
{
    /// <summary>Whether one's connected: without one there are no estimates and nobody can book a courier.</summary>
    bool Ready { get; }

    /// <summary>Its name, kept with each booking.</summary>
    string Name { get; }

    /// <summary>What it costs between two places, courier by courier; none when nobody takes it.</summary>
    Task<IReadOnlyList<CourierPrice>> PricesAsync(CourierAsk ask, CancellationToken cancel = default);

    Task<CourierReady> PrepareAsync(CourierOrder order, CancellationToken cancel = default);

    Task ConfirmAsync(string reference, CourierOrder order, CancellationToken cancel = default);

    Task<CourierNews> NewsAsync(string reference, CancellationToken cancel = default);

    /// <summary>True once it's cancelled, false when it's too late, null while they look at it (<paramref name="again"/>: they said that before).</summary>
    Task<bool?> CancelAsync(string reference, string why, bool again, CancellationToken cancel = default);

    /// <summary>Its label as a PDF, or null while there isn't one yet.</summary>
    Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default);
}

/// <summary>Settings "Couriers": Supplier ("transdirect", "test" for made-up answers in development, nothing until one's chosen), its ApiKey, Demo
/// (its own practice mode, which charges nothing and sends nobody), and Kick, off in tests so what's paid for waits for the clock.</summary>
public sealed class CourierOptions
{
    public string Supplier { get; set; } = "";
    public string ApiKey { get; set; } = "";
    public bool Demo { get; set; }
    /// <summary>Members pay with real money here (Stripe's live key): a practice courier is never booked with that.</summary>
    public bool RealMoney { get; set; }
    public bool Kick { get; set; } = true;
}

/// <summary>Until a courier company's connected.</summary>
public sealed class NoCourier : ICourier
{
    public bool Ready => false;
    public string Name => "none";
    private static InvalidOperationException None() => new("No courier company is connected.");

    public Task<IReadOnlyList<CourierPrice>> PricesAsync(CourierAsk ask, CancellationToken cancel = default) => throw None();
    public Task<CourierReady> PrepareAsync(CourierOrder order, CancellationToken cancel = default) => throw None();
    public Task ConfirmAsync(string reference, CourierOrder order, CancellationToken cancel = default) => throw None();
    public Task<CourierNews> NewsAsync(string reference, CancellationToken cancel = default) => throw None();
    public Task<bool?> CancelAsync(string reference, string why, bool again, CancellationToken cancel = default) => throw None();
    public Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default) => throw None();
}

/// <summary>
/// For development: two made-up couriers whose prices go up with the distance, the size and the weight, and who pick things up from
/// tomorrow. A booking is picked up on its day, on the road the next, and there the day after. In what's in it, REFUSE (they won't take
/// it), DEARER (it's gone up by $50 since it was paid for), DOWN (no answer) and LATE (too late to cancel) do what they say.
/// </summary>
public sealed class TestCourier(TimeProvider? clock = null) : ICourier
{
    private readonly TimeProvider clock = clock ?? TimeProvider.System;
    private static readonly string[] Cities = ["2000", "3000", "4000", "5000", "6000", "7000", "0800", "2601"];

    public bool Ready => true;
    public string Name => "Test courier";

    private DateOnly Today => DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime.AddHours(10));

    private static decimal Cost(CourierAsk ask, decimal start)
    {
        var p = ask.Parcel;
        // what a courier charges by: its weight, or the space it takes at 250 kg to the cubic metre
        var kg = Math.Ceiling(Math.Max((decimal)p.Weight, p.Length * p.Width * p.Height / 4000m));
        var far = ask.From.State == ask.To.State ? 0m : ask.To.State is "WA" or "NT" or "TAS" || ask.From.State is "WA" or "NT" or "TAS" ? 9.5m : 3.2m;
        var country = Cities.Contains(ask.To.Postcode) || ask.From.State == ask.To.State && ask.To.Postcode[..2] == ask.From.Postcode[..2] ? 0m : 6.4m;
        return Math.Round((start + far + country + kg * 0.38m + (ask.To.Business ? 0m : 1.1m)) * p.Count, 2);
    }

    public Task<IReadOnlyList<CourierPrice>> PricesAsync(CourierAsk ask, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(ask);
        var days = new List<DateOnly>();
        for (var d = Today.AddDays(1); days.Count < 5; d = d.AddDays(1)) if (d.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday)) days.Add(d);
        var near = ask.From.State == ask.To.State;
        return Task.FromResult<IReadOnlyList<CourierPrice>>(
        [
            new("sample_road", "Sample Road", "Road", Cost(ask, 7.1m), near ? 1 : 3, near ? 2 : 6, days, "09:00", "17:00"),
            new("sample_express", "Sample Express", "Overnight", Cost(ask, 14.6m), 1, near ? 1 : 2, days, "12:00", "17:00", Signed: true),
        ]);
    }

    public async Task<CourierReady> PrepareAsync(CourierOrder order, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(order);
        if (order.Contents.Contains("DOWN", StringComparison.Ordinal)) throw new HttpRequestException("The test courier is down");
        if (order.Contents.Contains("REFUSE", StringComparison.Ordinal)) throw new CourierRefusedException("The courier won't take that");
        var price = (await PricesAsync(new(order.From.Spot, order.To.Spot, order.Parcel), cancel)).First((p) => p.Key == order.Key);
        var late = order.Contents.Contains("LATE", StringComparison.Ordinal) ? "L" : "T";
        return new(string.Create(CultureInfo.InvariantCulture, $"{late}-{order.Ref}-{order.Day:yyyyMMdd}"), price.Cost + (order.Contents.Contains("DEARER", StringComparison.Ordinal) ? 50 : 0));
    }

    public Task ConfirmAsync(string reference, CourierOrder order, CancellationToken cancel = default) => Task.CompletedTask;

    public Task<CourierNews> NewsAsync(string reference, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(reference);
        var number = "SR" + reference[5..10] + "AU";
        var on = DateOnly.ParseExact(reference[^8..], "yyyyMMdd", CultureInfo.InvariantCulture);
        DateTimeOffset At(int day, int hour) => new(on.AddDays(day).ToDateTime(new TimeOnly(hour, 0)), TimeSpan.FromHours(10));
        var since = Today.DayNumber - on.DayNumber;
        CourierEvent[] all = [new(At(0, 13), "Picked up from the sender"), new(At(1, 6), "On its way"), new(At(2, 7), "On board for delivery"), new(At(2, 11), "Delivered")];
        return Task.FromResult(since switch
        {
            < 0 => new CourierNews("booked", number, "Booked, waiting to be picked up", []),
            0 => new CourierNews("collected", number, "Picked up", all[..1]),
            1 => new CourierNews("moving", number, "On its way", all[..2]),
            _ => new CourierNews("delivered", number, "Delivered", all),
        });
    }

    public Task<bool?> CancelAsync(string reference, string why, bool again, CancellationToken cancel = default) => Task.FromResult<bool?>(!(reference ?? "").StartsWith('L'));

    public Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default) =>
        Task.FromResult<byte[]?>("%PDF-1.4\n% a made-up label, for development\n%%EOF\n"u8.ToArray());
}
