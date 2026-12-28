using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// What's on, for buyers and sellers (migrations 159 to 162): background checks on vehicles (and whether money owing can be
/// read), history reports, what each costs, whether there's anyone to book an inspection or a mechanic with, Value my car,
/// and couriers (courier_state()). The database decides whether checks and reports can be on (background_state(), reports_state()): a supplier's
/// connected, our team hasn't turned them off, and every price that has one built in covers what it costs us; and what
/// Value my car can do (car_value_state()). Kept half a minute here, and read again straight after our team changes any of
/// it.
/// </summary>
public sealed class VehicleState(Db db, PublicCache cache, Partners partners)
{
    /// <summary>Prices are null while there's nothing to buy. Value: Value my car is on; ValueShown: and in the menus; ValuePlates: and
    /// number plates can be valued.</summary>
    public sealed record Now(bool Checks, bool Owing, double? CheckPrice, bool Reports, double? ReportPrice, bool Inspections, bool Mechanics, bool Workshops,
        bool Value, bool ValueShown, bool ValuePlates, bool Couriers);

    private const string Key = "vehicle-state";

    public void Forget() => cache.Forget(Key);

    public async Task<Now> NowAsync(bool fresh = false)
    {
        if (fresh) Forget();
        var json = await cache.GetAsync(Key, TimeSpan.FromSeconds(30), () => db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('checks', b.s->'on', 'owing', b.s->'owing', 'check', case when (b.s->>'on')::boolean then service_price('check') end,
                'reports', r.s->'on', 'report', case when (r.s->>'on')::boolean then r.s->'price' end, 'workshops', workshops_any(), 'value', car_value_state(),
                'couriers', courier_state()->'on')::text
              from (select background_state() as s) b, (select reports_state() as s) r
            """));
        var v = JsonNode.Parse(json ?? "{}")!;
        static bool Yes(JsonNode? n) => n is JsonValue x && x.GetValueKind() == System.Text.Json.JsonValueKind.True;
        static double? Price(JsonNode? n) => n is null ? null : (double)n;
        var all = await partners.ActiveAsync();
        bool Any(string kind) => PartnerWords.For(all, kind, null, null).Any();
        var workshops = Yes(v["workshops"]);
        return new(Yes(v["checks"]), Yes(v["owing"]), Price(v["check"]), Yes(v["reports"]), Price(v["report"]), Any("inspection"), workshops || Any("mechanic"), workshops,
            Yes(v["value"]?["on"]), Yes(v["value"]?["shown"]), Yes(v["value"]?["plates"]), Yes(v["couriers"]));
    }
}
