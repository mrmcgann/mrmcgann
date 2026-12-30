using System.Runtime.InteropServices;
using System.Runtime.Intrinsics;
using System.Text;
using System.Text.Json;

namespace Tyrebiter.Api.Search;

/// <summary>
/// Everything that's for sale, small enough to keep in each API server's memory and quick enough to look through whole: what
/// searching, counting and "listings like this one" read of a listing (live_lots, migration 175), a row of numbers each and
/// the words it's found by. A search of all of it takes a millisecond or two of one processor where the database took a
/// hundred, so a rush of people searching never reaches the database at all.
/// <para>
/// <see cref="LiveFeed"/> fills it and keeps it up to date, a second behind the database. The rules are the database's
/// (search_lots(), lot_facets(), search_count_since(), lot_similar()), held to them by LiveIndexTests.
/// </para>
/// </summary>
public sealed class LiveIndex : IDisposable
{
    internal const int None = int.MinValue;
    internal const long Never = long.MinValue;

    /// <summary>What one listing is, in numbers. Words are kept once each (<see cref="Names"/>) and told apart by their number; money's in cents, times in ticks.</summary>
    [StructLayout(LayoutKind.Auto)]
    internal struct Row
    {
        public long Id;
        public Guid Seller;
        public long Bid, Start, BuyNow;
        public long Ends, Published, Top;
        public long Sale;
        public int Cat, Kind, Make, MakeKey, Model, MakeModel, State, StateKey, District, Fuel, Trans, Drive;
        public int Year, Km, Hours, Cc, Berths, Length;
        public int Lat, Lng;
        public int Bids;
        public short Promo;
        public sbyte Licence, Safety;
        public Method How;
        public byte SellerType, Condition, Rego, WriteOff;
        public char Grade;
        public bool Lams, Drives, LiveState, NoPickup, Free, Inspected, HasReserve, ReserveMet, Boosted, Home, Direct;

        /// <summary>What a buyer sees it at (search_price()): the bidding, or where it starts; <see cref="Never"/> for one that doesn't say.</summary>
        public readonly long Price => Math.Max(Bid, Start) is var p and not 0 ? p : Never;
    }

    internal enum Method : byte { Other, Auction, Tender, Classified, BuyNow }

    /// <summary>A column's words, each kept once: its number, and back.</summary>
    internal sealed class Names
    {
        private readonly Dictionary<string, int> numbers = new(StringComparer.Ordinal);
        public readonly List<string> All = [];

        public int Of(string? name)
        {
            if (name is null) return -1;
            if (numbers.TryGetValue(name, out var n)) return n;
            All.Add(name);
            return numbers[name] = All.Count - 1;
        }

        /// <summary>A word's number, or -2 when no listing has ever said it (so nothing matches it).</summary>
        public int Find(string name) => numbers.TryGetValue(name, out var n) ? n : -2;

        private int[] order = [];

        /// <summary>Every word's number, in the order the database writes an answer's names: the shortest first, then by letter.</summary>
        public int[] InOrder()
        {
            var last = Volatile.Read(ref order);
            if (last.Length == All.Count) return last;
            last = [.. Enumerable.Range(0, All.Count).OrderBy((i) => Encoding.UTF8.GetByteCount(All[i])).ThenBy((i) => All[i], StringComparer.Ordinal)];
            Volatile.Write(ref order, last);
            return last;
        }
    }

    /// <summary>One whole set of listings: what a full load makes, and changes are put into.</summary>
    internal sealed class Shelf
    {
        public Row[] Rows = new Row[1024];
        public byte[][] Words = new byte[1024][];
        public Vector256<ulong>[] Marks = new Vector256<ulong>[1024];
        public int Count;
        public readonly Dictionary<long, int> Where = [];
        public readonly Names Cats = new(), Kinds = new(), Makes = new(), MakeKeys = new(), Models = new(), MakeModels = new(), States = new(), StateKeys = new(), Districts = new(), Fuels = new(), Trans = new(), Drives = new();

        public void Put(in Row row, byte[] words)
        {
            ref var at = ref CollectionsMarshal.GetValueRefOrAddDefault(Where, row.Id, out var there);
            if (!there)
            {
                if (Count == Rows.Length)
                {
                    Array.Resize(ref Rows, Count * 2);
                    Array.Resize(ref Words, Count * 2);
                    Array.Resize(ref Marks, Count * 2);
                }
                at = Count++;
            }
            Rows[at] = row;
            Words[at] = words;
            Marks[at] = MarksOf(words);
        }

        public void Remove(long id)
        {
            if (!Where.Remove(id, out var at)) return;
            // the last one moves into its place
            var last = --Count;
            if (at != last)
            {
                Rows[at] = Rows[last];
                Words[at] = Words[last];
                Marks[at] = Marks[last];
                Where[Rows[at].Id] = at;
            }
            Words[last] = [];
        }
    }

    private readonly ReaderWriterLockSlim gate = new(LockRecursionPolicy.NoRecursion);
    private Shelf shelf = new();
    private long loadedAt = long.MinValue / 2;
    private long lookedAt = long.MinValue / 2;

    /// <summary>Whether it's been filled at all.</summary>
    public bool Loaded => Volatile.Read(ref loadedAt) > 0;

    /// <summary>How long ago it last matched the database.</summary>
    public TimeSpan Behind => Loaded ? TimeSpan.FromMilliseconds(Environment.TickCount64 - Volatile.Read(ref lookedAt)) : TimeSpan.MaxValue;

    public int Count
    {
        get
        {
            gate.EnterReadLock();
            try { return shelf.Count; }
            finally { gate.ExitReadLock(); }
        }
    }

    /// <summary>A whole new set in place of the last.</summary>
    internal void Replace(Shelf with, long asOf)
    {
        gate.EnterWriteLock();
        try { shelf = with; }
        finally { gate.ExitWriteLock(); }
        Volatile.Write(ref lookedAt, asOf);
        Volatile.Write(ref loadedAt, Math.Max(1, asOf));
    }

    /// <summary>What's changed since: each listing as it is now, or gone. <paramref name="fill"/> puts them in.</summary>
    internal void Change(Action<Shelf> fill, long asOf)
    {
        gate.EnterWriteLock();
        try { fill(shelf); }
        finally { gate.ExitWriteLock(); }
        Volatile.Write(ref lookedAt, asOf);
    }

    /// <summary>Nothing changed: it matches the database as it was then.</summary>
    internal void Same(long asOf) => Volatile.Write(ref lookedAt, asOf);

    internal void Empty() => Volatile.Write(ref loadedAt, long.MinValue / 2);

    public void Dispose() => gate.Dispose();

    // ---- which listings match

    /// <summary>A search with its words looked up on the shelf it's asked of.</summary>
    private sealed class Asked
    {
        public readonly LiveQuery Q;
        public readonly int Cat = -1, Kind = -1, Make = -1, State = -1, District = -1, Fuel = -1, Trans = -1, Drive = -1;
        public readonly bool[]? Models;
        public readonly long EndsBy = long.MaxValue;
        /// <summary>The place, in ten-thousandths of a degree as each listing's is, and the band of latitude it's within.</summary>
        private readonly int lat, lng, latFrom, latTo;
        public readonly Vector256<ulong>[] Marks;

        /// <summary>The parts of Refine that are chosen: each a bit (the counts beside a part ignore its own).</summary>
        public const int CatPart = 1, MakePart = 2, StatePart = 4, FuelPart = 8, TransPart = 16, DrivePart = 32;

        public Asked(LiveQuery q, Shelf on, DateTimeOffset now)
        {
            Q = q;
            if (q.Cat is { } c) Cat = on.Cats.Find(c);
            if (q.Kind is { } k) Kind = on.Kinds.Find(k);
            if (q.Make is { } m) Make = on.MakeKeys.Find(m);
            if (q.Model is { } start)
            {
                // which of the models there are start that way (none said: no)
                Models = new bool[on.Models.All.Count];
                for (var i = 0; i < Models.Length; i++) Models[i] = on.Models.All[i].StartsWith(start, StringComparison.Ordinal);
            }
            if (q.State is { } s) State = on.States.Find(s);
            if (q.District is { } d) District = on.Districts.Find(d);
            if (q.Fuel is { } f) Fuel = on.Fuels.Find(f);
            if (q.Trans is { } t) Trans = on.Trans.Find(t);
            if (q.Drive is { } w) Drive = on.Drives.Find(w);
            if (q.Ending is { } by) EndsBy = (now + by).UtcTicks;
            if (q.IsNear && !q.Nowhere)
            {
                (lat, lng) = ((int)Math.Round(q.Lat * 10_000m), (int)Math.Round(q.Lng * 10_000m));
                (latFrom, latTo) = ((int)Math.Ceiling((q.Lat - q.Within / 111.0m) * 10_000m), (int)Math.Floor((q.Lat + q.Within / 111.0m) * 10_000m));
            }
            Marks = [.. q.Words.Select(MarksOf)];
        }

        /// <summary>Which chosen parts of Refine a listing doesn't match (0: all of them do).</summary>
        public int Parts(in Row r)
        {
            var not = 0;
            if ((Cat != -1 && r.Cat != Cat) || (Kind != -1 && r.Kind != Kind) || (Q.Cheap && !(r.Price != Never && r.Price < 500_000))) not |= CatPart;
            if ((Make != -1 && r.MakeKey != Make) || (Models is not null && (r.Model < 0 || !Models[r.Model]))) not |= MakePart;
            if ((State != -1 && r.State != State) || (District != -1 && r.District != District) || (Q.IsNear && !Near(r))) not |= StatePart;
            if (Fuel != -1 && r.Fuel != Fuel) not |= FuelPart;
            if (Trans != -1 && r.Trans != Trans) not |= TransPart;
            if (Drive != -1 && r.Drive != Drive) not |= DrivePart;
            return not;
        }

        private bool Near(in Row r) => !Q.Nowhere && r.Lat != None && r.Lng != None && r.Lat >= latFrom && r.Lat <= latTo && Away(r) <= Q.Within;

        /// <summary>earth_km(): how far it is, on the great circle.</summary>
        public double Away(in Row r)
        {
            const double Rad = Math.PI / 180;
            double lat1 = lat / 10_000.0, lat2 = r.Lat / 10_000.0;
            double dLat = (r.Lat - lat) / 10_000.0, dLng = (r.Lng - lng) / 10_000.0;
            var a = Math.Pow(Math.Sin(dLat * Rad / 2), 2) + Math.Cos(lat1 * Rad) * Math.Cos(lat2 * Rad) * Math.Pow(Math.Sin(dLng * Rad / 2), 2);
            return 6371.0088 * 2 * Math.Asin(Math.Min(1.0, Math.Sqrt(a)));
        }

        /// <summary>Everything else a search can ask for (search_pred()'s 'rest').</summary>
        public bool Rest(in Row r, Shelf on, int at)
        {
            var q = Q;
            if (q.Lot is { } lot && r.Id != lot) return false;
            for (var i = 0; i < Marks.Length; i++)
                if ((on.Marks[at] & Marks[i]) != Marks[i]) return false;
            if (q.Min is { } min && !(r.Price != Never && r.Price >= min)) return false;
            if (q.Max is { } max && !(r.Price != Never && r.Price <= max)) return false;
            if (!AtLeast(r.Year, q.YearMin) || !AtMost(r.Year, q.YearMax) || !AtMost(r.Km, q.Km) || !AtMost(r.Hours, q.Hours)) return false;
            if (!AtLeast(r.Cc, q.CcMin) || !AtMost(r.Cc, q.CcMax) || !AtLeast(r.Berths, q.Berths)) return false;
            if (q.LengthMin is { } lf && !(r.Length != None && r.Length >= lf)) return false;
            if (q.LengthMax is { } lt && !(r.Length != None && r.Length <= lt)) return false;
            if (q.Sale is { } sale && !(r.Sale != Never && r.Sale * 100 == sale)) return false;
            if (q.Licence >= 0 && !(r.Licence >= 0 && r.Licence <= q.Licence)) return false;
            if ((q.Lams && !r.Lams) || (q.NoReserve && r.HasReserve && !r.ReserveMet) || (q.Free && !r.Free) || (q.Pickup && r.NoPickup) || (q.Drives && !r.Drives) || (q.Inspected && !r.Inspected)) return false;
            if (q.BuyNow && !(r.BuyNow != Never && r.Bid < r.BuyNow)) return false;
            if (q.Condition is { } cond && r.Condition != (cond == "new" ? 1 : cond == "demo" ? 2 : 3)) return false;
            if (q.Safety > 0 && r.Safety < q.Safety) return false;
            if (q.Rego is { } rego && r.Rego != (rego == "registered" ? 1 : 2)) return false;
            if (q.WriteOff is { } wo && r.WriteOff != (wo == "clear" ? 1 : 2)) return false;
            if (q.How is { } how && !(how switch
                {
                    "timed" => r.How == Method.Auction && !r.LiveState, "live" => r.LiveState, "tender" => r.How == Method.Tender,
                    "auction" => r.How == Method.Auction, _ => r.How == Method.Classified,
                })) return false;
            if (q.Seller is { } seller && r.SellerType != (seller == "private" ? 1 : 2)) return false;
            if (q.Grade != '\0' && !(r.Grade != '\0' && r.Grade <= q.Grade)) return false;
            if (EndsBy != long.MaxValue && !(r.Ends != Never && r.Ends <= EndsBy)) return false;
            // the words themselves last: only for what could have them all
            foreach (var w in q.Words)
                if (on.Words[at].AsSpan().IndexOf(w) < 0) return false;
            return true;
        }

        private static bool AtLeast(int value, long? least) => least is not { } n || (value != None && value * 100L >= n);
        private static bool AtMost(int value, long? most) => most is not { } n || (value != None && value * 100L <= n);
    }

    /// <summary>Marks for a word's or a listing's every three letters, so most listings are passed over without reading theirs.</summary>
    private static Vector256<ulong> MarksOf(byte[] text)
    {
        Span<ulong> marks = stackalloc ulong[4];
        for (var i = 0; i + 2 < text.Length; i++)
        {
            var h = (uint)(text[i] | (text[i + 1] << 8) | (text[i + 2] << 16)) * 2654435761u >> 24;
            marks[(int)(h >> 6)] |= 1UL << (int)(h & 63);
        }
        return Vector256.Create<ulong>(marks);
    }

    // ---- a page of results

    /// <summary>What a listing's place in the results goes by: the smallest first, then its own number.</summary>
    [StructLayout(LayoutKind.Auto)]
    private readonly record struct Place(long A, long B, long C, long D, long Id) : IComparable<Place>
    {
        public int CompareTo(Place o)
        {
            var c = A.CompareTo(o.A);
            if (c != 0) return c;
            c = B.CompareTo(o.B);
            if (c != 0) return c;
            c = C.CompareTo(o.C);
            if (c != 0) return c;
            c = D.CompareTo(o.D);
            return c != 0 ? c : Id.CompareTo(o.Id);
        }
    }

    private static long Up(long v) => v == Never ? long.MaxValue : v;
    private static long Down(long v) => v == Never ? long.MaxValue : -v;
    private static long Up(int v) => v == None ? long.MaxValue : v;
    private static long Down(int v) => v == None ? long.MaxValue : -(long)v;

    private static Place PlaceOf(in Row r, Asked a) => a.Q.Sort switch
    {
        LiveQuery.Order.Price => new(Up(r.Price), 0, 0, 0, r.Id),
        LiveQuery.Order.PriceDown => new(Down(r.Price), 0, 0, 0, r.Id),
        LiveQuery.Order.Newest => new(Down(r.Published), 0, 0, 0, r.Id),
        LiveQuery.Order.BuyNow => new(Up(r.BuyNow), 0, 0, 0, r.Id),
        LiveQuery.Order.BuyNowDown => new(Down(r.BuyNow), 0, 0, 0, r.Id),
        LiveQuery.Order.Km => new(Up(r.Km != None ? r.Km : r.Hours), 0, 0, 0, r.Id),
        LiveQuery.Order.KmDown => new(Down(r.Km != None ? r.Km : r.Hours), 0, 0, 0, r.Id),
        LiveQuery.Order.Year => new(Down(r.Year), 0, 0, 0, r.Id),
        LiveQuery.Order.YearUp => new(Up(r.Year), 0, 0, 0, r.Id),
        LiveQuery.Order.Bids => new(-(long)r.Bids, 0, 0, 0, r.Id),
        LiveQuery.Order.Ending => new(Up(r.Ends), 0, 0, 0, r.Id),
        // a distance is never less than nothing, so its bits are in its own order
        LiveQuery.Order.Near => new(r.Lat == None || r.Lng == None ? long.MaxValue : BitConverter.DoubleToInt64Bits(a.Away(r)), Up(r.Ends), 0, 0, r.Id),
        // what sellers paid for: boosts, then each level, the last put at the top of its level first; then the soonest to close
        // (a level that isn't known comes first: Postgres puts nulls first going down)
        _ => new(r.Boosted ? 0 : 1, r.Promo == short.MinValue ? long.MinValue : -(long)r.Promo, r.Promo > 0 ? Down(r.Top) : long.MaxValue, Up(r.Ends), r.Id),
    };

    /// <summary>A page of a search (search_lots()): the listings' numbers in order, and how far each is when it's near a place (whole kilometres).</summary>
    internal (long[] Ids, int?[] Km) Search(LiveQuery q, int limit, int offset, DateTimeOffset? now = null)
    {
        limit = Math.Clamp(limit, 1, 100);
        offset = Math.Clamp(offset, 0, 5000);
        gate.EnterReadLock();
        try
        {
            var on = shelf;
            var a = new Asked(q, on, now ?? DateTimeOffset.UtcNow);
            var most = offset + limit;
            // the best so far, the worst of them on top
            var best = new PriorityQueue<int, Place>(Math.Min(most, 256) + 1, Comparer<Place>.Create(static (x, y) => y.CompareTo(x)));
            var rows = on.Rows.AsSpan(0, on.Count);
            for (var i = 0; i < rows.Length; i++)
            {
                ref readonly var r = ref rows[i];
                if (a.Parts(r) != 0 || !a.Rest(r, on, i)) continue;
                var place = PlaceOf(r, a);
                if (best.Count < most) best.Enqueue(i, place);
                else if (best.TryPeek(out _, out var worst) && place.CompareTo(worst) < 0) best.DequeueEnqueue(i, place);
            }
            var count = Math.Max(0, best.Count - offset);
            var ids = new long[count];
            var km = new int?[count];
            for (var i = count - 1; i >= 0; i--)
            {
                ref readonly var r = ref rows[best.Dequeue()];
                ids[i] = r.Id;
                if (q.IsNear && !q.Nowhere && r.Lat != None && r.Lng != None) km[i] = (int)Math.Round(a.Away(r), MidpointRounding.ToEven);
            }
            return (ids, km);
        }
        finally
        {
            gate.ExitReadLock();
        }
    }

    /// <summary>How many match and went live after a time, counting no further than <paramref name="most"/> (search_count_since()).</summary>
    internal int CountSince(LiveQuery q, DateTimeOffset since, int most, DateTimeOffset? now = null)
    {
        if (most <= 0) return 0;
        gate.EnterReadLock();
        try
        {
            var on = shelf;
            var a = new Asked(q, on, now ?? DateTimeOffset.UtcNow);
            var from = since.UtcTicks;
            var n = 0;
            var rows = on.Rows.AsSpan(0, on.Count);
            for (var i = 0; i < rows.Length; i++)
            {
                ref readonly var r = ref rows[i];
                if (r.Published == Never || r.Published <= from || a.Parts(r) != 0 || !a.Rest(r, on, i)) continue;
                if (++n == most) break;
            }
            return n;
        }
        finally
        {
            gate.ExitReadLock();
        }
    }

    /// <summary>The home page's: closing soonest (nothing with an asking price), just listed, and the paid spots on it, soonest to close first.</summary>
    internal (long[] Ending, long[] Fresh, long[] Promoted) Home(int ending = 8, int fresh = 4, int promoted = 48)
    {
        gate.EnterReadLock();
        try
        {
            var rows = shelf.Rows.AsSpan(0, shelf.Count);
            Nearest soon = new(ending), late = new(fresh, downId: true), paid = new(promoted);
            for (var i = 0; i < rows.Length; i++)
            {
                ref readonly var r = ref rows[i];
                if (r.How != Method.Classified) soon.Offer(Up(r.Ends), r.Id, i);
                late.Offer(Down(r.Published), r.Id, i);
                if (r.Home) paid.Offer(Up(r.Ends), r.Id, i);
            }
            return (soon.Ids(), late.Ids(), paid.Ids());
        }
        finally
        {
            gate.ExitReadLock();
        }
    }

    // ---- the counts beside every filter

    /// <summary>
    /// lot_facets(): each part of Refine counted as if it weren't chosen (the makes stay there to change to), all in one look
    /// through: a listing that matches everything counts everywhere, one that misses on a single part counts in that part only.
    /// </summary>
    internal byte[] Facets(LiveQuery q, DateTimeOffset? now = null)
    {
        gate.EnterReadLock();
        try
        {
            var on = shelf;
            var a = new Asked(q, on, now ?? DateTimeOffset.UtcNow);
            int total = 0, cheap = 0;
            int[] cats = new int[on.Cats.All.Count], kinds = new int[on.Kinds.All.Count], makes = new int[on.Makes.All.Count], models = new int[on.MakeModels.All.Count];
            int[] states = new int[on.States.All.Count], districts = new int[on.Districts.All.Count], fuels = new int[on.Fuels.All.Count], trans = new int[on.Trans.All.Count], drives = new int[on.Drives.All.Count];
            var rows = on.Rows.AsSpan(0, on.Count);
            for (var i = 0; i < rows.Length; i++)
            {
                ref readonly var r = ref rows[i];
                var not = a.Parts(r);
                if ((not & (not - 1)) != 0 || !a.Rest(r, on, i)) continue;
                if (not == 0) total++;
                if ((not & ~Asked.CatPart) == 0)
                {
                    cats[r.Cat]++;
                    if (r.Price != Never && r.Price < 500_000) cheap++;
                    if (a.Cat >= 0 && r.Cat == a.Cat && r.Kind >= 0) kinds[r.Kind]++;
                }
                if ((not & ~Asked.MakePart) == 0)
                {
                    if (r.Make >= 0) makes[r.Make]++;
                    if (r.MakeModel >= 0 && (a.Make == -1 || r.MakeKey == a.Make)) models[r.MakeModel]++;
                }
                if ((not & ~Asked.StatePart) == 0)
                {
                    if (r.State >= 0) states[r.State]++;
                    if (a.State >= 0 && r.State == a.State && r.District >= 0) districts[r.District]++;
                }
                if ((not & ~Asked.FuelPart) == 0 && r.Fuel >= 0) fuels[r.Fuel]++;
                if ((not & ~Asked.TransPart) == 0 && r.Trans >= 0) trans[r.Trans]++;
                if ((not & ~Asked.DrivePart) == 0 && r.Drive >= 0) drives[r.Drive]++;
            }
            using var stream = new MemoryStream(4096);
            using (var w = new Utf8JsonWriter(stream))
            {
                w.WriteStartObject();
                w.WriteNumber("total", total);
                Counts(w, "cats", on.Cats, cats);
                w.WriteNumber("cheap", cheap);
                Counts(w, "types", on.Kinds, kinds);
                Counts(w, "makes", on.Makes, makes, 120);
                Counts(w, "models", on.MakeModels, models, 400);
                Counts(w, "states", on.States, states);
                Counts(w, "districts", on.Districts, districts);
                Counts(w, "fuels", on.Fuels, fuels);
                Counts(w, "trans", on.Trans, trans);
                Counts(w, "drives", on.Drives, drives);
                w.WriteEndObject();
            }
            return stream.ToArray();
        }
        finally
        {
            gate.ExitReadLock();
        }
    }

    private static void Counts(Utf8JsonWriter w, string name, Names names, int[] counts, int most = int.MaxValue)
    {
        // the most there are of, when there's a limit (the same number: by name, so the answer's the same each time)
        var chosen = most == int.MaxValue ? null
            : Enumerable.Range(0, counts.Length).Where((i) => counts[i] > 0).OrderByDescending((i) => counts[i]).ThenBy((i) => names.All[i], StringComparer.Ordinal).Take(most).ToHashSet();
        w.WriteStartObject(name);
        foreach (var i in names.InOrder())
            if (counts[i] > 0 && chosen?.Contains(i) != false) w.WriteNumber(names.All[i], counts[i]);
        w.WriteEndObject();
    }

    // ---- listings like this one

    /// <summary>
    /// lot_similar(): what's most like a live listing in its category: the same make and model nearest its price, the same make,
    /// the same kind, the soonest closing, then the most alike first; never its own seller's. Null when it isn't here.
    /// </summary>
    internal long[]? Similar(long id, int limit)
    {
        limit = Math.Clamp(limit, 1, 24);
        gate.EnterReadLock();
        try
        {
            var on = shelf;
            if (!on.Where.TryGetValue(id, out var mine)) return null;
            var rows = on.Rows.AsSpan(0, on.Count);
            var me = rows[mine];
            var price = Math.Max(me.Bid, me.Start);
            // what it doesn't say, nothing's alike in
            int make = Said(on.MakeKeys, me.MakeKey), model = Said(on.Models, me.Model), kind = Said(on.Kinds, me.Kind);
            Nearest same = new(120), brand = new(120), kinds = new(120), soon = new(60);
            for (var i = 0; i < rows.Length; i++)
            {
                ref readonly var r = ref rows[i];
                if (r.Cat != me.Cat || r.Id == id) continue;
                var off = Math.Abs(Math.Max(r.Bid, r.Start) - price);
                if (make >= 0 && r.MakeKey == make)
                {
                    if (model >= 0 && r.Model == model) same.Offer(off, r.Id, i);
                    brand.Offer(off, r.Id, i);
                }
                if (kind >= 0 && r.Kind == kind) kinds.Offer(Up(r.Ends), r.Id, i);
                soon.Offer(Up(r.Ends), r.Id, i);
            }
            var found = new HashSet<int>();
            foreach (var x in new[] { same, brand, kinds, soon }) x.Into(found);
            int fuel = Said(on.Fuels, me.Fuel), trans = Said(on.Trans, me.Trans), state = Said(on.StateKeys, me.StateKey);
            var alike = new List<(decimal V, long Ends, long Id)>(found.Count);
            foreach (var i in found)
            {
                ref readonly var c = ref rows[i];
                if (c.Seller == me.Seller) continue;
                double v = 10;
                if (make >= 0 && c.MakeKey == make) v += model >= 0 && c.Model == model ? 60 : 30;
                if (kind >= 0 && c.Kind == kind) v += 12;
                if (c.Year != None && me.Year != None) v += Math.Max(0, 10 - 2 * Math.Abs(me.Year - c.Year));
                var cp = Math.Max(c.Bid, c.Start) / 100.0;
                if (cp > 0 && price > 0) v += 20 * Math.Max(0, 1 - Math.Abs(Math.Log(cp / (price / 100.0))) / Math.Log(2.0));
                if (c.Km != None && me.Km != None) v += 6 * Math.Max(0, 1 - Math.Abs(me.Km - c.Km) / 100000.0);
                if (fuel >= 0 && c.Fuel == fuel) v += 3;
                if (trans >= 0 && c.Trans == trans) v += 2;
                if (state >= 0 && c.StateKey == state) v += 5;
                alike.Add((Math.Round((decimal)v, 3, MidpointRounding.AwayFromZero), Up(c.Ends), c.Id));
            }
            return [.. alike.OrderByDescending((x) => x.V).ThenBy((x) => x.Ends).ThenBy((x) => x.Id).Take(limit).Select((x) => x.Id)];
        }
        finally
        {
            gate.ExitReadLock();
        }
    }

    /// <summary>A word's number, or -1 for one that says nothing.</summary>
    private static int Said(Names names, int n) => n >= 0 && names.All[n].Length > 0 ? n : -1;

    /// <summary>The few with the smallest number of all those offered, then the smallest listing number (or, with <paramref name="downId"/>, the biggest).</summary>
    private sealed class Nearest(int most, bool downId = false)
    {
        private readonly PriorityQueue<int, (long Off, long Id)> kept = new(Comparer<(long, long)>.Create(static (x, y) => y.CompareTo(x)));

        public void Offer(long off, long id, int at)
        {
            if (downId) id = -id;
            if (kept.Count < most) kept.Enqueue(at, (off, id));
            else if (kept.TryPeek(out _, out var worst) && (off, id).CompareTo(worst) < 0) kept.DequeueEnqueue(at, (off, id));
        }

        /// <summary>The listings' own numbers, in order.</summary>
        public long[] Ids() => [.. kept.UnorderedItems.OrderBy((x) => x.Priority).Select((x) => Math.Abs(x.Priority.Id))];

        public void Into(HashSet<int> found)
        {
            foreach (var (at, _) in kept.UnorderedItems) found.Add(at);
        }
    }

    /// <summary>The letters a listing's found by, as they're kept.</summary>
    internal static byte[] WordsOf(string? search) => search is null ? [] : Encoding.UTF8.GetBytes(search);
}
