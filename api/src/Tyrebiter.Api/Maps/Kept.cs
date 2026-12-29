namespace Tyrebiter.Api.Maps;

/// <summary>The last few pieces of the map read, kept by where they are in its file: each read once however many ask for it
/// at the same moment, the ones used last kept, and one that couldn't be read asked for again next time.</summary>
internal sealed class Kept<T>(int most) where T : class
{
    private readonly Lock gate = new();
    private readonly Dictionary<long, Task<T>> held = [];
    private readonly LinkedList<long> used = new();

    public async Task<T> GetAsync(long at, Func<Task<T>> read)
    {
        Task<T> task;
        lock (gate)
        {
            if (held.TryGetValue(at, out var had))
            {
                used.Remove(at);
                task = had;
            }
            else
            {
                held[at] = task = Task.Run(read);
            }
            used.AddLast(at);
            while (used.Count > most)
            {
                held.Remove(used.First!.Value);
                used.RemoveFirst();
            }
        }
        try
        {
            return await task;
        }
        catch
        {
            lock (gate)
            {
                if (held.TryGetValue(at, out var now) && now == task)
                {
                    held.Remove(at);
                    used.Remove(at);
                }
            }
            throw;
        }
    }
}
