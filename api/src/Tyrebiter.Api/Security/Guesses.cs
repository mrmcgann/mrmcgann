using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Passwords tried by scripts: lists that leaked from somewhere else, a few on each of a million addresses, from ten thousand
/// networks. No one address or network stands out, so it's the whole that's watched: each server counts the passwords it's given by devices
/// that haven't been used on that account (how many, how many wrong, on how many addresses: never whose), and every few seconds they're added
/// up in the database. While most of a lot of them are wrong, such a device has a small sum to do first (Puzzles), and the ones that are
/// turned away for it and never come back are counted as well: it's asked for until they've stopped coming, and our team's told. A device
/// that's been used on an account before never does one, so hardly any member ever notices.
/// </summary>
public sealed class Guesses(Db db, IOptions<SecurityOptions> options, ILogger<Guesses> log) : BackgroundService
{
    private sealed class Minute
    {
        public int Asked, Wrong, Joined, Turned, Did;
        public readonly ConcurrentDictionary<long, bool> Addresses = new();
    }

    private readonly ConcurrentDictionary<DateTimeOffset, Minute> minutes = new();
    private readonly string server = $"{Environment.MachineName}-{Guid.NewGuid():N}"[..Math.Min(60, Environment.MachineName.Length + 9)];

    /// <summary>How hard the sum is for a device we don't know that's logging in (or has forgotten its password): 0, none.</summary>
    public int LogInBits { get; private set; }

    /// <summary>And for one that's joining.</summary>
    public int JoinBits { get; private set; }

    private Minute Now()
    {
        var now = DateTimeOffset.UtcNow;
        return minutes.GetOrAdd(new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0, TimeSpan.Zero), (_) => new Minute());
    }

    /// <summary>A password from a device we don't know for that address (its HMAC).</summary>
    public void Saw(byte[] address, bool wrong)
    {
        var m = Now();
        Interlocked.Increment(ref m.Asked);
        if (!wrong) return;
        Interlocked.Increment(ref m.Wrong);
        // (how many, near enough: nobody needs more than a hundred thousand of them counted)
        if (m.Addresses.Count < 100_000) m.Addresses.TryAdd(BitConverter.ToInt64(address, 0), true);
    }

    /// <summary>One that was given a sum to do first. Whoever does it is back in a moment (Did); whoever doesn't has been turned away.</summary>
    public void Turned(byte[] address)
    {
        var m = Now();
        Interlocked.Increment(ref m.Turned);
        if (m.Addresses.Count < 100_000) m.Addresses.TryAdd(BitConverter.ToInt64(address, 0), true);
    }

    public void Did() => Interlocked.Increment(ref Now().Did);

    public void SawJoining() => Interlocked.Increment(ref Now().Joined);

    /// <summary>What we've seen this minute and the last, said; and what every server together has made of it.</summary>
    public async Task SayAsync(CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        string? said = null;
        foreach (var (at, m) in minutes.OrderBy((x) => x.Key))
        {
            said = await SayAsync(at, m.Asked, m.Wrong, m.Addresses.Count, m.Joined, Math.Max(0, m.Turned - m.Did), ct);
            if (at < now.AddMinutes(-2)) minutes.TryRemove(at, out _);
        }
        said ??= await SayAsync(now, 0, 0, 0, 0, 0, ct);
        if (said is null || JsonNode.Parse(said) is not JsonObject o) return;
        var (was, bits) = (LogInBits, o["logIn"]?.GetValue<int>() ?? 0);
        (LogInBits, JoinBits) = (bits, o["join"]?.GetValue<int>() ?? 0);
        if ((was > 0) != (bits > 0)) log.LogWarning("Passwords tried by scripts: {State}", bits > 0 ? "a sum is asked for from devices we don't know" : "it's stopped");
    }

    private Task<string?> SayAsync(DateTimeOffset at, int asked, int wrong, int addresses, int joined, int turned, CancellationToken ct) =>
        db.ScalarAsync(Caller.Service, "select signin.guess_say($1, $2, $3, $4, $5, $6, $7)", [server, at, asked, wrong, addresses, joined, turned], ct);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (options.Value.GuessesEveryMs <= 0) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(options.Value.GuessesEveryMs));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await SayAsync(stoppingToken);
                }
                catch (Exception e) when (e is NpgsqlException or DbBusyException or TimeoutException)
                {
                    // said again in a moment: until then it goes on as it was
                    if (log.IsEnabled(LogLevel.Debug)) log.LogDebug(e, "What we've seen of passwords couldn't be said");
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // the server's stopping
        }
    }
}
