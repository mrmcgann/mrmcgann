using System.Collections.Concurrent;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Security;

/// <summary>
/// The key our log-ins are signed with opens nothing by itself. Whoever had it could sign a pass that says they're anybody; but a pass is for a
/// session, and each session's written down as it begins. So a server that's shown one it hasn't seen before looks it up, once: is there such a
/// session, and is it theirs? One that never was, or that's somebody else's, could only have been made with our key: it's refused, and whoever's
/// on call is woken (signin.session_real(), migration 184).
/// <para>
/// While the database can't be asked, a pass is taken for what it says, so members stay logged in: it's looked up the next time it's shown.
/// </para>
/// </summary>
public sealed class RealSessions(Db db, Alarms alarms)
{
    /// <summary>More than one server ever has about it at once. Past that it forgets them all, and looks again.</summary>
    private const int Most = 300_000;

    private readonly ConcurrentDictionary<Guid, Guid> seen = new();
    private long rang = long.MinValue;

    public async ValueTask<bool> RealAsync(HttpContext ctx, Guid? session, Guid? user, DateTimeOffset made)
    {
        if (session is not { } s || user is not { } u) return false;
        if (seen.TryGetValue(s, out var whose) && whose == u) return true;
        string? said;
        try
        {
            said = await db.ScalarAsync(Caller.Service, "select signin.session_real($1, $2, $3)", [s, u, made.ToUniversalTime()], ctx.RequestAborted);
        }
        catch (Exception e) when (e is NpgsqlException or DbBusyException or TimeoutException)
        {
            return true;
        }
        if (said == "ok")
        {
            if (seen.Count >= Most) seen.Clear();
            seen[s] = u;
            return true;
        }
        if (said == "forged") Forged(ctx);
        return false;
    }

    // (once a minute from each server: whoever has the key could make a million of them)
    private void Forged(HttpContext ctx)
    {
        var (now, last) = (Environment.TickCount64, Interlocked.Read(ref rang));
        if (last != long.MinValue && now - last < 60_000) return;
        if (Interlocked.CompareExchange(ref rang, now, last) != last) return;
        alarms.Ring("keys.passes", Alarms.Now, "Somebody has the key our log-ins are signed with",
            $"They used it to make a log-in for a session that never was{Alarms.Where(ctx)}. It was refused, and by itself the key opens nothing; but it was read from our secrets, so they may have others. Shut everybody's log-in, then make a new key: docs/break-in.md, \"Change every key\".");
    }
}
