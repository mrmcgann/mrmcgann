using System.Collections.Concurrent;
using System.Diagnostics;
using Microsoft.Extensions.Options;

namespace Tyrebiter.Api.Security;

/// <summary>
/// An answer that takes as long whoever it's about (build 29). "If there's an account, we've sent it a code" tells nobody who has one, but how
/// long it took did: somebody with an account was written to first, which is a few hundred milliseconds. So what's sent goes after they've
/// been answered (<see cref="Later"/>), and the answer waits until half a second's gone (<see cref="Hold"/>), which is longer than any of what
/// comes before it takes.
/// </summary>
public sealed class Evenly(ILogger<Evenly> log) : IHostedService
{
    private readonly ConcurrentDictionary<Guid, Task> going = [];

    /// <summary>Begun now, and not waited for: a server that's told to stop finishes it first.</summary>
    public void Later(Func<Task> what)
    {
        var id = Guid.NewGuid();
        var task = RunAsync();
        if (task.IsCompleted) return;
        going[id] = task;
        _ = task.ContinueWith((_) => going.TryRemove(id, out var _), CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);

        async Task RunAsync()
        {
            try
            {
                await what();
            }
            catch (Exception e)
            {
                log.LogError(e, "Something that was to be done after the answer wasn't");
            }
        }
    }

    /// <summary>Once everything that's been begun is done.</summary>
    public Task DoneAsync() => Task.WhenAll(going.Values);

    public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        try
        {
            await DoneAsync().WaitAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            log.LogWarning("Stopped with {Count} still to send", going.Count);
        }
    }

    /// <summary>
    /// What an address that's asked about somebody waits for. <paramref name="refused"/>: only once it's said no (a password or a code that's
    /// wrong, somebody's or nobody's): being let in says there's an account anyway. Too many tries, and a sum to do first, are said at once:
    /// they're the same for everybody.
    /// </summary>
    public static Func<EndpointFilterInvocationContext, EndpointFilterDelegate, ValueTask<object?>> Hold(bool refused) => async (ctx, next) =>
    {
        var from = Stopwatch.GetTimestamp();
        var said = await next(ctx);
        var status = (said as IStatusCodeHttpResult)?.StatusCode ?? StatusCodes.Status200OK;
        if (status == StatusCodes.Status400BadRequest || (!refused && status == StatusCodes.Status200OK))
        {
            var left = ctx.HttpContext.RequestServices.GetRequiredService<IOptions<SecurityOptions>>().Value.EvenMs - Stopwatch.GetElapsedTime(from).TotalMilliseconds;
            if (left > 0) await Task.Delay(TimeSpan.FromMilliseconds(left));
        }
        return said;
    };
}
