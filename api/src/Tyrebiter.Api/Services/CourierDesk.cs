using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Couriers (migration 162; register section 116), through whichever company's connected (<see cref="ICourier"/>). Estimates and prices
/// are asked for as a member asks, and cost nothing. A booking is paid for first (<see cref="ServiceSales"/>), then made while its member
/// waits, or by the clock when the company's slow; the database says what to do next with each (courier_take()) and does everything with
/// the answer (courier_record()): it's booked, it's given back, its sale is marked as sent, or it's asked about again.
/// </summary>
public sealed class CourierDesk(Db db, ICourier courier, IOptions<CourierOptions> options, ILogger<CourierDesk> log)
{
    private const int Together = 4;
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(60);
    private int kicked;

    public bool Ready => courier.Ready;

    private static CourierSpot Spot(JsonNode? p) => new(Js.String(p?["suburb"]), Js.String(p?["state"]), Js.String(p?["postcode"]), Js.Truthy(p?["business"]));

    private static CourierParcel Parcel(JsonNode? p) => new(Js.String(p?["kind"]), (int)Js.Number(p?["length"]), (int)Js.Number(p?["width"]), (int)Js.Number(p?["height"]), Js.Number(p?["weight"]), p?["count"] is null ? 1 : (int)Js.Number(p["count"]));

    /// <summary>What each courier charges us between two places (courier_ask()'s answer), for courier_quote_put() to put our prices on.</summary>
    public async Task<JsonArray> PricesAsync(JsonObject ask, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(ask);
        var prices = await courier.PricesAsync(new(Spot(ask["from"]), Spot(ask["to"]), Parcel(ask["parcel"])), cancel);
        return new JsonArray([.. prices.Where((p) => p.Cost > 0 && p.Pickup.Count > 0).Select((p) => (JsonNode)new JsonObject
        {
            ["key"] = p.Key, ["carrier"] = p.Carrier, ["service"] = p.Service, ["cost"] = p.Cost, ["days"] = p.DaysFrom is { } a ? new JsonArray(a, p.DaysTo ?? a) : null,
            ["pickup"] = new JsonArray([.. p.Pickup.Order().Take(5).Select((d) => (JsonNode)d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))]), ["from"] = p.From, ["to"] = p.To, ["signed"] = p.Signed, ["print"] = p.Print,
        })]);
    }

    /// <summary>
    /// What a courier costs from a place to each state's main city and a regional one (COURIER_PLACES), for a parcel, at our prices: kept a week,
    /// so the next seller with the same parcel is answered at once. The cheapest courier to each. One that isn't answered is asked once more;
    /// then the whole estimate waits for another try, rather than say nobody goes there.
    /// </summary>
    public async Task<JsonObject> EstimateAsync(JsonObject from, JsonObject parcel, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(from);
        ArgumentNullException.ThrowIfNull(parcel);
        var spot = Spot(from);
        var box = Parcel(parcel);
        var sides = new[] { box.Length, box.Width, box.Height }.OrderDescending().ToArray();
        var key = string.Create(CultureInfo.InvariantCulture, $"{spot.State}|{spot.Postcode}|{spot.Suburb.ToUpperInvariant()}|{(spot.Business ? "b" : "h")}|{box.Kind}|{sides[0]}x{sides[1]}x{sides[2]}|{box.Weight}|{box.Count}");
        if (key.Length > 200) key = key[..200];
        if (await db.ScalarAsync(Caller.Service, "select courier_estimate($1)::text", [key], cancel) is { } kept) return JsonNode.Parse(kept)!.AsObject();
        var spots = CourierWords.Places.SelectMany((p) => new[] { (p.State, Which: "city", Spot: p.City), (p.State, Which: "region", Spot: p.Region!) }).Where((x) => x.Spot is not null).ToList();
        using var room = new SemaphoreSlim(Together);
        async Task<(string State, string Which, JsonObject? Cost)> Ask(string state, string which, CourierWords.Spot to)
        {
            await room.WaitAsync(cancel);
            try
            {
                var ask = new CourierAsk(spot, new(to.Suburb, state, to.Postcode, false), box);
                IReadOnlyList<CourierPrice> prices;
                try { prices = await courier.PricesAsync(ask, cancel); }
                catch (Exception e) when (!cancel.IsCancellationRequested && e is HttpRequestException or TimeoutException or TaskCanceledException) { prices = await courier.PricesAsync(ask, cancel); }
                var best = prices.Where((p) => p.Cost > 0).MinBy((p) => p.Cost);
                return (state, which, best is null ? null : new JsonObject { ["cost"] = best.Cost, ["days"] = best.DaysFrom is { } a ? new JsonArray(a, best.DaysTo ?? a) : null });
            }
            finally { room.Release(); }
        }
        var said = await Task.WhenAll(spots.Select((x) => Ask(x.State, x.Which, x.Spot)));
        var costs = new JsonArray([.. CourierWords.Places.Select((p) => (JsonNode)new JsonObject
        {
            ["state"] = p.State, ["city"] = said.First((x) => x.State == p.State && x.Which == "city").Cost, ["region"] = said.FirstOrDefault((x) => x.State == p.State && x.Which == "region").Cost,
        })]);
        return JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select courier_estimate($1, $2::jsonb)::text", [key, Db.Json(costs.ToJsonString())], cancel) ?? "null") as JsonObject
            ?? throw new InvalidOperationException("The estimate wasn't kept");
    }

    /// <summary>A booking's label (courier_label()'s reference), or null while there isn't one yet.</summary>
    public Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default) => courier.LabelAsync(reference, cancel);

    /// <summary>The clock's: the database told whether a company's connected, and what's next with each booking done, a few at a time while
    /// there's time (whether or not they can still be booked: these were paid for).</summary>
    public async Task<JsonObject> RunAsync(TimeSpan budget, CancellationToken cancel = default)
    {
        await db.ScalarAsync(Caller.Service, "select courier_mark($1, $2)::text", [courier.Ready, courier.Name == "none" ? null : courier.Name], cancel);
        return new JsonObject { ["on"] = courier.Ready, ["done"] = courier.Ready ? await DrainAsync(budget, cancel) : 0 };
    }

    /// <summary>Straight after one's paid for or cancelled, however that was heard. A failure waits for the clock.</summary>
    public void Kick()
    {
        if (!courier.Ready || !options.Value.Kick || Interlocked.Exchange(ref kicked, 1) == 1) return;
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
                log.LogWarning(e, "Couriers: what's waiting is left for the clock");
            }
        });
    }

    private async Task<int> DrainAsync(TimeSpan budget, CancellationToken cancel)
    {
        var clock = Stopwatch.StartNew();
        var done = 0;
        while (clock.Elapsed < budget && !cancel.IsCancellationRequested)
        {
            var batch = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select courier_take($1)::text", [Together], cancel) ?? "[]") as JsonArray ?? [];
            if (batch.Count == 0) break;
            await Task.WhenAll(batch.OfType<JsonObject>().Select((item) => OneAsync(item, Longest, cancel)));
            done += batch.Count;
            if (batch.Count < Together) break;
        }
        return done;
    }

    /// <summary>One its member has just paid for or cancelled, while they wait for it (20 seconds at most). The clock carries on with one that isn't done.</summary>
    public async Task WaitAsync(long id, CancellationToken cancel = default)
    {
        if (!courier.Ready) return;
        var clock = Stopwatch.StartNew();
        var longest = TimeSpan.FromSeconds(20);
        try
        {
            while (clock.Elapsed < longest)
            {
                var item = (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select courier_take(1, $1)::text", [id], cancel) ?? "[]") as JsonArray)?.OfType<JsonObject>().FirstOrDefault();
                if (item is not null)
                {
                    await OneAsync(item, longest - clock.Elapsed, cancel);
                    return;
                }
                // being done by whoever heard it was paid for first: that one's waited for
                if (await db.ScalarAsync(Caller.Service, "select (lease_until > now())::text from courier_bookings where id = $1", [id], cancel) != "true") return;
                await Task.Delay(500, cancel);
            }
        }
        catch (NpgsqlException e)
        {
            // it's been paid for, and the clock carries on: never a failure on the page
            log.LogError(e, "A courier booking's answer couldn't be kept");
        }
    }

    private static CourierParty Party(JsonNode? p) => new(Js.String(p?["name"]), (string?)p?["company"], Js.String(p?["line1"]), (string?)p?["line2"], Js.String(p?["phone"]), Spot(p));

    private static CourierOrder Order(JsonObject i) => new(Js.String(i["ref"]), Js.String(i["key"]), DateOnly.ParseExact(Js.String(i["day"]), "yyyy-MM-dd", CultureInfo.InvariantCulture), (string?)i["day_from"], (string?)i["day_to"],
        Party(i["from"]), Party(i["to"]), Parcel(i["parcel"]), Js.String(i["contents"]), (string?)i["note"]);

    private static JsonObject Told(CourierNews n) => new()
    {
        ["state"] = n.State, ["number"] = n.Number, ["said"] = n.Said, ["extra"] = n.Extra, ["extra_why"] = n.ExtraWhy,
        ["events"] = n.Events is null ? null : new JsonArray([.. n.Events.Select((e) => (JsonNode)new JsonObject { ["at"] = e.At?.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture), ["what"] = e.What })]),
    };

    /// <summary>What courier_take() says to do with one, and the answer kept. Null: there was nothing to keep (its price had gone up, or it
    /// was cancelled meanwhile).</summary>
    private async Task OneAsync(JsonObject item, TimeSpan wait, CancellationToken cancel)
    {
        var id = (long)Js.Number(item["id"]);
        var reference = (string?)item["reference"];
        using var late = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        late.CancelAfter(wait > TimeSpan.FromSeconds(1) ? wait : TimeSpan.FromSeconds(1));
        var p = new JsonObject { ["supplier"] = courier.Name };
        try
        {
            switch ((string?)item["do"])
            {
                case "book":
                    if (await BookAsync(id, item, reference, late.Token) is not { } booked) return;
                    foreach (var (k, v) in booked) p[k] = v?.DeepClone();
                    break;
                case "cancel":
                    p["cancelled"] = await courier.CancelAsync(reference!, "The sender cancelled it", Js.Truthy(item["again"]), late.Token);
                    break;
                default:
                    p["progress"] = Told(await courier.NewsAsync(reference!, late.Token));
                    break;
            }
        }
        catch (CourierRefusedException e)
        {
            log.LogWarning("Courier booking {Id} was refused: {Why}", id, e.Message);
            p["refused"] = AskWords.CutText(e.Message, 200);
        }
        catch (Exception e) when (!cancel.IsCancellationRequested && e is not OutOfMemoryException and not PostgresException)
        {
            log.LogWarning(e, "Courier booking {Id}: no answer", id);
            p["problem"] = e is OperationCanceledException or TimeoutException ? "It took too long to answer" : AskWords.CutText(e.Message, 200);
        }
        await db.ScalarAsync(Caller.Service, "select courier_record($1, $2::jsonb)::text", [id, Db.Json(p.ToJsonString())], cancel);
    }

    private async Task<JsonObject?> BookAsync(long id, JsonObject item, string? reference, CancellationToken cancel)
    {
        var order = Order(item);
        CourierNews? news = null;
        // tried before: it may have been booked without us hearing
        if (reference is not null) news = await courier.NewsAsync(reference, cancel);
        if (reference is null || news!.State == "draft")
        {
            // they've changed their mind, and it isn't booked: it never is
            if (Js.Truthy(item["cancel"])) return new JsonObject { ["draft"] = true };
            if (reference is null)
            {
                var ready = await courier.PrepareAsync(order, cancel);
                reference = ready.Reference;
                if (await db.ScalarAsync(Caller.Service, "select courier_prepared($1, $2, $3)", [id, reference, ready.Cost], cancel) != "ok") return null;
            }
            await courier.ConfirmAsync(reference, order, cancel);
            news = null;
        }
        else if (news.State == "cancelled") throw new CourierRefusedException("The courier company cancelled it");
        // its number usually comes a little later: the clock looks again
        try { news ??= await courier.NewsAsync(reference, cancel); }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or TimeoutException) { log.LogInformation("Courier booking {Id} is booked; its number comes later ({Why})", id, e.Message); }
        return new JsonObject { ["booked"] = true, ["number"] = news?.Number };
    }

    public async Task<int> PruneAsync() => int.Parse(await db.ScalarAsync(Caller.Service, "select courier_prune()::text") ?? "0", CultureInfo.InvariantCulture);
}
