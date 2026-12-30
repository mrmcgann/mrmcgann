using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>A test on a full-size database (tests/load): TEST_SCALE_PG says where; skipped without one.</summary>
public sealed class ScaleFactAttribute : FactAttribute
{
    public static string? Database => Environment.GetEnvironmentVariable("TEST_SCALE_PG") is { Length: > 0 } s ? s : null;

    public ScaleFactAttribute()
    {
        if (Database is null) Skip = "No full-size database here: set TEST_SCALE_PG (tests/load/README.md).";
    }
}

/// <summary>
/// Each server's own copy of what's for sale (LiveIndex, LiveFeed: migration 175): the same listings in the same order, with
/// the same counts, as the database's search, on hundreds of searches made up at random over listings made up to be awkward;
/// and kept up to date with everything that changes, whenever it's committed.
/// </summary>
[Collection("api")]
public sealed class LiveIndexTests(ApiFactory api)
{
    /// <summary>Numbers no other test's listings have.</summary>
    private const long First = 9_000_000_001;

    private sealed class Copy : IAsyncDisposable
    {
        public required DbPools Pools { get; init; }
        public required LiveIndex Index { get; init; }
        public required LiveFeed Feed { get; init; }
        public required MemoryCache Kept { get; init; }

        public static async Task<Copy> OfAsync(string cs)
        {
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Database"] = cs }).Build();
            var pools = new DbPools(config, Options.Create(new DbOptions()));
            var kept = new MemoryCache(new MemoryCacheOptions());
            var live = Options.Create(new LiveOptions { EveryMs = 0 });
            var index = new LiveIndex();
            var cards = new ListCards(new Db(pools), kept, Options.Create(new SiteOptions()), live);
            var copy = new Copy { Pools = pools, Kept = kept, Index = index, Feed = new LiveFeed(pools, index, cards, live, NullLogger<LiveFeed>.Instance) };
            await copy.Feed.LookAsync(CancellationToken.None);
            return copy;
        }

        public async ValueTask DisposeAsync()
        {
            Feed.Dispose();
            Index.Dispose();
            Kept.Dispose();
            await Pools.DisposeAsync();
        }
    }

    private static readonly string[] States = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];

    /// <summary>A search at random, of listings like these.</summary>
    private static JsonObject Made(Random r, List<(string? Cat, string? Kind, string? Make, string? Model, string? State, string? District, long Id)> of, string[] towns)
    {
        T One<T>(params T[] of) => of[r.Next(of.Length)];
        bool Maybe(double p) => r.NextDouble() < p;
        var m = of[r.Next(of.Count)];
        var f = new JsonObject();
        if (Maybe(0.6)) f["cat"] = Maybe(0.08) ? "cheap" : m.Cat;
        if (Maybe(0.2)) f["type"] = m.Kind;
        if (Maybe(0.4)) f["make"] = Maybe(0.7) ? m.Make : Maybe(0.5) ? m.Make?.ToUpperInvariant() : $" {m.Make?.ToLowerInvariant()} ";
        if (Maybe(0.3)) f["model"] = Maybe(0.6) ? m.Model : Maybe(0.5) ? m.Model?[..Math.Min(3, m.Model.Length)] : One("%", "_a", "x\\", "zzz");
        if (Maybe(0.35))
        {
            f["state"] = Maybe(0.7) ? m.State : One("qld", "Nowhere");
            if (Maybe(0.4)) f["district"] = m.District;
        }
        else if (Maybe(0.25))
        {
            f["near"] = Maybe(0.15) ? One("Nowhere, QLD 0000", "4350", "nonsense") : One(towns);
            if (Maybe(0.8)) f["within"] = One("10", "25", "100", "250", "500", "7");
        }
        if (Maybe(0.2)) f["fuel"] = One("petrol", "Diesel", "electric", "hybrid");
        if (Maybe(0.2)) f["trans"] = One("auto", "MANUAL");
        if (Maybe(0.15)) f["drive"] = One("4WD", "2wd", "AWD");
        if (Maybe(0.25)) f["max"] = One("5000", "20000", "12500.50", " 900 ", "abc");
        if (Maybe(0.2)) f["min"] = One("3000", "0", "999.9");
        if (Maybe(0.15)) f["ymin"] = One("2012", "1999");
        if (Maybe(0.1)) f["ymax"] = One("2015", "2024");
        if (Maybe(0.1)) f["km"] = One("100000", "250000");
        if (Maybe(0.05)) f["hrs"] = "2500";
        if (Maybe(0.06)) f["ccmin"] = "600";
        if (Maybe(0.06)) f["ccmax"] = "1200";
        if (Maybe(0.05)) f["berths"] = "4";
        if (Maybe(0.05)) f["lenmin"] = "5.5";
        if (Maybe(0.05)) f["lenmax"] = "8";
        if (Maybe(0.03)) f["sale"] = "7";
        if (Maybe(0.05)) f["lic"] = One("C", "lr", "HR", "HC", "ZZ");
        if (Maybe(0.2)) f["q"] = One("toyota", "one owner", "hilux white", $"{m.Id}", "#1000005", "a", "  low KMS  \"tidy\" ", $"{m.Make} {m.Model}", "100% ok_", "one two three four five six seven eight");
        if (Maybe(0.08)) f["view"] = One("live", "");
        if (Maybe(0.12)) f["how"] = One("auction", "classified", "timed", "live", "tender", "odd");
        if (Maybe(0.1)) f["seller"] = One("private", "business", "odd");
        if (Maybe(0.1)) f["cond"] = One("new", "used", "demo");
        if (Maybe(0.06)) f["safety"] = One("3", "4", "5", "9");
        if (Maybe(0.06)) f["wo"] = One("clear", "writeoff");
        if (Maybe(0.06)) f["ending"] = One("1h", "today", "3d");
        if (Maybe(0.06)) f["rego"] = One("registered", "unregistered");
        if (Maybe(0.05)) f["grade"] = One("A", "c", "E", "F");
        if (Maybe(0.05)) f["runs"] = "drives";
        foreach (var k in new[] { "buynow", "nores", "free", "pickup", "lams", "inspected" }) if (Maybe(0.05)) f[k] = One("1", "1", "0");
        if (Maybe(0.6)) f["sort"] = One("price", "price_desc", "newest", "buynow", "buynow_desc", "km", "km_desc", "year", "year_asc", "bids", "ending", "near", "odd");
        foreach (var k in f.Where((kv) => kv.Value is null).Select((kv) => kv.Key).ToList()) f.Remove(k);
        return f;
    }

    /// <summary>Counts told apart from their order, and the most common makes and models by how many alone where the list's cut (either of two the same may be left out).</summary>
    private static string Tidy(string json)
    {
        var o = JsonNode.Parse(json)!.AsObject();
        return string.Join(";", o.OrderBy((kv) => kv.Key, StringComparer.Ordinal).Select((kv) => kv.Value is not JsonObject counts ? $"{kv.Key}={kv.Value}"
            : counts.Count >= (kv.Key == "models" ? 400 : kv.Key == "makes" ? 120 : int.MaxValue) ? $"{kv.Key}:{string.Join(",", counts.Select((x) => (long)x.Value!).OrderDescending())}"
            : $"{kv.Key}:{string.Join(",", counts.OrderBy((x) => x.Key, StringComparer.Ordinal).Select((x) => $"{x.Key}={x.Value}"))}"));
    }

    /// <summary>Asks both the same searches and says where they differ.</summary>
    private static async Task<List<string>> HeldAsync(string owner, string login, int searches, int seed)
    {
        await using var copy = await Copy.OfAsync(login);
        await using var db = new NpgsqlConnection(owner);
        await db.OpenAsync();
        async Task<T> One<T>(string sql, params object[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db) { CommandTimeout = 120 };
            foreach (var a in args) cmd.Parameters.Add(a is NpgsqlParameter p ? p : new NpgsqlParameter { Value = a });
            return (T)(await cmd.ExecuteScalarAsync())!;
        }
        Assert.Equal(await One<long>("select count(*) from live_lots"), copy.Index.Count);
        var of = new List<(string?, string?, string?, string?, string?, string?, long)>();
        await using (var cmd = new NpgsqlCommand("select category, kind, make, model, state, district, id from live_lots order by md5(id::text || $1) limit 400", db) { Parameters = { new() { Value = seed.ToString(CultureInfo.InvariantCulture) } } })
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync())
            {
                string? S(int i) => r.IsDBNull(i) ? null : r.GetString(i);
                of.Add((S(0), S(1), S(2), S(3), S(4), S(5), r.GetInt64(6)));
            }
        var towns = await One<string[]>("select array(select name || ', ' || state || ' ' || postcode from places where not po order by md5(id::text || $1) limit 60)", seed.ToString(CultureInfo.InvariantCulture));
        var random = new Random(seed);
        var wrong = new List<string>();
        for (var i = 0; i < searches && wrong.Count < 8; i++)
        {
            var f = Made(random, of, towns);
            var json = f.ToJsonString();
            var points = new Dictionary<string, (decimal, decimal)?>();
            if ((string?)f["near"] is { } near && await One<object>("select coalesce(to_json(place_point($1))::text, '')", near) is string { Length: > 0 } p)
                points[near] = JsonNode.Parse(p) is JsonArray a ? ((decimal)a[0]!, (decimal)a[1]!) : null;
            // the same moment for both, for what's closing soon
            var now = await One<DateTime>("select now()");
            var q = LiveQuery.From(f, (x) => points.GetValueOrDefault(x));
            if (q is null)
            {
                wrong.Add($"{json}\n   isn't read here");
                continue;
            }
            var offset = random.Next(3) * 25;
            var there = await One<string>("select coalesce(json_agg(json_build_array(id, km) order by n), '[]')::text from search_ids($1, 49, $2)", Db.Json(json), offset);
            var (ids, km) = copy.Index.Search(q, 49, offset, now);
            var here = JsonSerializer.Serialize(ids.Select((id, n) => new object?[] { id, km[n] }));
            if (JsonNode.Parse(there)!.ToJsonString() != here) wrong.Add($"{json}\n   list {here[..Math.Min(400, here.Length)]}\n   was  {there[..Math.Min(400, there.Length)]}");
            var counts = Tidy(System.Text.Encoding.UTF8.GetString(copy.Index.Facets(q, now)));
            var were = Tidy(await One<string>("select lot_facets($1)::text", Db.Json(json)));
            if (counts != were) wrong.Add($"{json}\n   counts {counts[..Math.Min(700, counts.Length)]}\n   were   {were[..Math.Min(700, were.Length)]}");
            var since = now.AddHours(-random.Next(1, 400));
            f.Remove("sort");
            var fresh = copy.Index.CountSince(LiveQuery.From(f, (x) => points.GetValueOrDefault(x))!, since, 100, now);
            var was = await One<int>("select search_count_since($1, $2, 100)", Db.Json(f.ToJsonString()), since);
            if (fresh != was) wrong.Add($"{json}\n   new since {since:O}: {fresh}, was {was}");
        }
        // listings like it
        await using var some = new NpgsqlCommand("select l.id, lot_similar(l.id, 8) from live_lots x join lots l on l.id = x.id order by md5(l.id::text || $1) limit $2", db)
        {
            Parameters = { new() { Value = seed.ToString(CultureInfo.InvariantCulture) }, new() { Value = searches / 2 } }, CommandTimeout = 300,
        };
        await using var rows = await some.ExecuteReaderAsync();
        while (await rows.ReadAsync() && wrong.Count < 8)
        {
            var (id, was) = (rows.GetInt64(0), rows.GetFieldValue<long[]>(1));
            var alike = copy.Index.Similar(id, 8);
            if (alike is null || !alike.SequenceEqual(was)) wrong.Add($"like {id}: {string.Join(",", alike ?? [])}\n   was {string.Join(",", was)}");
        }
        return wrong;
    }

    /// <summary>Listings in the live table alone, made up to have a bit of everything missing or odd about them.</summary>
    private const string Awkward = """
        insert into live_lots (id, seller_id, category, kind, make, model, year, state, district, lat, lng, fuel_group, trans_group, drive, odometer, hours, engine_cc, berths, length_m, licence_class, lams, method, seller_type, condition,
            safety, registration, runs, write_off_status, visual_grade, live_state, sale_id, pickup, ship_free, inspected_at, has_reserve, reserve_met, current_bid, start_price, buy_now_price, bid_count, boosted, promo_rank, top_at, home_feature,
            published_at, ends_at, search, direct)
        select x.id, md5((x.id % 90)::text)::uuid, x.cat, x.kind, x.make, x.model, x.year, p.state, p.district, p.lat, p.lng, x.fuel, x.trans, x.drive, case when x.r < 0.8 then (random() * 300000)::int end, case when x.r > 0.7 then (random() * 5000)::int end,
            case when x.r < 0.3 then (random() * 2000)::int end, case when x.r > 0.9 then (random() * 7)::int end, case when x.r > 0.6 then round((random() * 12)::numeric, 2) end, (array['C','LR','MR','HR','HC','MC',null])[1 + floor(random() * 7)::int],
            (array[true,false,null])[1 + floor(random() * 3)::int], (array['auction','auction','classified','buynow','tender'])[1 + floor(random() * 5)::int], (array['private','business'])[1 + floor(random() * 2)::int], (array['new','demo','used',null])[1 + floor(random() * 4)::int],
            (array[null,1,2,3,4,5])[1 + floor(random() * 6)::int], (array['registered','unregistered',null])[1 + floor(random() * 3)::int], (array['drives','starts',null])[1 + floor(random() * 3)::int],
            (array['none','none','unknown','repairable','inspected','statutory'])[1 + floor(random() * 6)::int], (array['A','B','C','D','E',null])[1 + floor(random() * 6)::int], case when random() < 0.05 then 'open' end, case when random() < 0.05 then 7 end,
            (array['allowed','must','none'])[1 + floor(random() * 3)::int], random() < 0.2, case when random() < 0.1 then current_date end, random() < 0.5, random() < 0.5,
            case when random() < 0.5 then 0 else round((random() * 30000)::numeric, 2) end, case when random() < 0.05 then 0 else floor(random() * 40) * 500 end, case when random() < 0.3 then floor(random() * 60) * 500 end,
            floor(random() * 30)::int, random() < 0.04, floor(random() * 6)::int, case when random() < 0.7 then now() - floor(random() * 20) * interval '1 day' end, random() < 0.1,
            case when random() < 0.97 then now() - floor(random() * 500) * interval '1 hour' end, now() + floor(random() * 900) * interval '10 minutes',
            lower(concat_ws(' ', x.make, x.model, x.year, (array['one owner','Low KMs, tidy','White','100% ok_','café racer'])[1 + floor(random() * 5)::int], p.name, p.state, x.id)), random() < 0.9
          from (select g.id, random() r, c.cat, (array['suv','ute','hatch','road','cruiser',null])[1 + floor(random() * 6)::int] kind, m.make, m.model, case when random() < 0.95 then 1990 + floor(random() * 37)::int end as year,
                  (array['petrol','diesel','hybrid','electric',null])[1 + floor(random() * 5)::int] fuel, (array['auto','manual',null])[1 + floor(random() * 3)::int] trans, (array['4WD','2WD','AWD',null])[1 + floor(random() * 4)::int] as drive,
                  1 + floor(random() * 18000)::int place
                from generate_series($1::bigint, $1::bigint + 2999) g(id)
                cross join lateral (select (array['cars','motorbikes','boats','caravans','car-parts'])[1 + floor(random() * 5 + g.id * 0)::int] cat) c
                cross join lateral (select * from (values ('Toyota','HiLux'),('TOYOTA','Hilux SR5'),('Toyota','Corolla'),('Mazda','CX-5'),('Citroën','C4'),('Ford','Ranger'),('Ford',null),(null,null),(null,'Mystery'),('Can-Am','Spyder'),('Honda','CB_500%x'),('','')) v(make, model)
                    order by md5(v.make || coalesce(v.model, '') || g.id::text) limit 1) m) x
          left join lateral (select * from places where id = x.place) p on true
        """;

    [Fact]
    public async Task TheCopyInMemoryAnswersEverySearchAsTheDatabaseDoes()
    {
        try
        {
            await api.Database.RunAsync(Awkward, First);
            var wrong = await HeldAsync(TestDatabase.ConnectionString, TestDatabase.ApiConnectionString, 700, 23);
            Assert.True(wrong.Count == 0, string.Join("\n", wrong));
        }
        finally
        {
            await api.Database.RunAsync("delete from live_lots where id >= $1", First);
        }
    }

    [ScaleFact]
    public async Task AndOnAFullSizeOne()
    {
        var owner = ScaleFactAttribute.Database!;
        var wrong = await HeldAsync(owner, owner, int.TryParse(Environment.GetEnvironmentVariable("TEST_SCALE_SEARCHES"), CultureInfo.InvariantCulture, out var n) ? n : 200, 7);
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    [Fact]
    public async Task ItFollowsWhatChangesWheneverItsCommitted()
    {
        await using var copy = await Copy.OfAsync(TestDatabase.ApiConnectionString);
        var before = copy.Index.Count;
        long[] Boats() => copy.Index.Search(LiveQuery.From(new JsonObject { ["q"] = "followed boat", ["sort"] = "price" }, (_) => null)!, 100, 0).Ids;
        try
        {
            // two transactions open at once: the first to begin commits last
            await using var early = new NpgsqlConnection(TestDatabase.ConnectionString);
            await using var late = new NpgsqlConnection(TestDatabase.ConnectionString);
            await early.OpenAsync();
            await late.OpenAsync();
            async Task Put(NpgsqlConnection on, long id, int price)
            {
                await using var cmd = new NpgsqlCommand("""
                    with x as (insert into live_lots (id, category, method, seller_type, write_off_status, pickup, ship_free, has_reserve, reserve_met, current_bid, start_price, bid_count, boosted, ends_at, search, direct)
                      values ($1, 'boats', 'auction', 'private', 'none', 'allowed', false, false, false, 0, $2, 0, false, now() + interval '1 day', 'a followed boat', true)
                      on conflict (id) do update set start_price = excluded.start_price returning id)
                    insert into live_changes (id) select id from x
                    """, on) { Parameters = { new() { Value = id }, new() { Value = (decimal)price } } };
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var first = await early.BeginTransactionAsync())
            {
                await Put(early, First + 5000, 300);
                await using (var second = await late.BeginTransactionAsync())
                {
                    await Put(late, First + 5001, 200);
                    await second.CommitAsync();
                }
                await copy.Feed.LookAsync(CancellationToken.None);
                Assert.Equal([First + 5001], Boats());
                // looked at again while the first is still open: nothing's lost and nothing's doubled
                await Put(late, First + 5002, 100);
                await copy.Feed.LookAsync(CancellationToken.None);
                Assert.Equal([First + 5002, First + 5001], Boats());
                await first.CommitAsync();
            }
            await copy.Feed.LookAsync(CancellationToken.None);
            Assert.Equal([First + 5002, First + 5001, First + 5000], Boats());
            // a price changes, and one closes
            await Put(late, First + 5000, 50);
            await api.Database.RunAsync("with x as (delete from live_lots where id = $1 returning id) insert into live_changes (id) select id from x", First + 5001);
            await copy.Feed.LookAsync(CancellationToken.None);
            Assert.Equal([First + 5000, First + 5002], Boats());
            Assert.Equal(before + 2, copy.Index.Count);
        }
        finally
        {
            await api.Database.RunAsync("delete from live_lots where id >= $1", First);
        }
    }

    [Fact]
    public void ASearchOnlyTheDatabaseShouldReadIsLeftToIt()
    {
        static LiveQuery? Read(string json) => LiveQuery.From(JsonNode.Parse(json)!.AsObject(), (_) => null);
        // what's closed, and letters the two might not put into capitals the same way
        Assert.Null(Read("""{"view":"closed"}"""));
        Assert.Null(Read("""{"view":"offers"}"""));
        Assert.Null(Read("""{"q":"Škoda"}"""));
        Assert.Null(Read("""{"make":"İkarus"}"""));
        Assert.NotNull(Read("""{"make":"Citroën"}"""));
        // a filter that's new, and not read here yet
        Assert.Null(Read("""{"make":"Toyota","towbar":"1"}"""));
        Assert.NotNull(Read("""{"make":"Toyota","towbar":null}"""));
        Assert.Equal(["tidy", "low", "kms"], Read("""{"q":" “Tidy” low  KMS% "}""")!.Words.Select(System.Text.Encoding.UTF8.GetString));
        Assert.Equal(1_000_005, Read("""{"q":"#1000005"}""")!.Lot);
        Assert.True(Read("""{"near":"Nowhere, QLD 0000"}""")!.Nowhere);
        Assert.Equal((1250050L, (long?)null, (long?)null), (Read("""{"max":"12500.50"}""")!.Max ?? 0, Read("""{"max":"1234567890"}""")!.Max, Read("""{"max":"12.345"}""")!.Max));
    }
}
