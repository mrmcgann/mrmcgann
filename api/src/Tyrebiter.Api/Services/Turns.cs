using System.Collections.Concurrent;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One at a time for each listing on this server. The database takes bids on a listing one after another whoever's asking, so
/// in the last seconds of a popular auction hundreds of bids would each hold a connection just to wait, and leave none for
/// anyone else; here they wait in line first, in the order they came, holding nothing. Someone who's waited too long (or
/// found the line too long) is told we're busy, and nothing of theirs was done.
/// </summary>
public sealed class Turns
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(6);
    private const int LongestLine = 500;

    private sealed class Line : IDisposable
    {
        public readonly SemaphoreSlim One = new(1, 1);
        public int People;

        public void Dispose() => One.Dispose();
    }

    private readonly ConcurrentDictionary<long, Line> lines = new();

    /// <summary>Waits for this listing's turn; disposing the answer lets the next one go.</summary>
    public async Task<IDisposable> TakeAsync(long lot, CancellationToken ct = default)
    {
        while (true)
        {
            var line = lines.GetOrAdd(lot, static (_) => new Line());
            var people = Interlocked.Increment(ref line.People);
            // the line was taken away as its last person left: start another
            if (people <= 0)
            {
                Interlocked.Decrement(ref line.People);
                continue;
            }
            var got = false;
            try
            {
                got = people <= LongestLine && await line.One.WaitAsync(Patience, ct);
                if (!got) throw new DbBusyException(Trouble.Line);
                return new Turn(this, lot, line);
            }
            finally
            {
                if (!got) Leave(lot, line);
            }
        }
    }

    /// <summary>How many listings have someone waiting or going (for the tests).</summary>
    internal int Open => lines.Count;

    private void Leave(long lot, Line line)
    {
        if (Interlocked.Decrement(ref line.People) != 0) return;
        // nobody's left: gone, unless someone's just joined
        if (Interlocked.CompareExchange(ref line.People, int.MinValue / 2, 0) != 0) return;
        lines.TryRemove(KeyValuePair.Create(lot, line));
        line.Dispose();
    }

    private sealed class Turn(Turns turns, long lot, Line line) : IDisposable
    {
        private int done;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref done, 1) == 1) return;
            line.One.Release();
            turns.Leave(lot, line);
        }
    }
}
