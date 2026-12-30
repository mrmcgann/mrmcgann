using System.Collections.Concurrent;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The days a member uses Tyrebiter while logged in, and whether on the website or in an app (member_weeks, migration 173):
/// marked as their page or app asks who they are (GET /api/me), once a day for each here (member_seen() marks it once however
/// many ask). Never a page, a search or a time; never for a browser that asks not to be tracked (Do Not Track or Global
/// Privacy Control); and it never stops or fails the answer it's marked from.
/// </summary>
public sealed class MemberSeen(Db db, ILogger<MemberSeen> log)
{
    /// <summary>Marked here already: the member and how they came, and the day.</summary>
    private readonly ConcurrentDictionary<(Guid Member, string Via), DateOnly> marked = new();

    /// <summary>So many at once that the oldest days are forgotten (a day's members, many times over).</summary>
    private const int Most = 200_000;

    /// <summary>The browser asks not to be tracked.</summary>
    public static bool AsksNotTo(IHeaderDictionary headers) =>
        string.Equals(headers["DNT"].ToString(), "1", StringComparison.Ordinal) || string.Equals(headers["Sec-GPC"].ToString(), "1", StringComparison.Ordinal);

    public async Task MarkAsync(HttpContext ctx, Caller who, DateTimeOffset? now = null)
    {
        ArgumentNullException.ThrowIfNull(ctx);
        if (who.UserId is not { } member || AsksNotTo(ctx.Request.Headers)) return;
        var today = DateOnly.FromDateTime((now ?? DateTimeOffset.UtcNow).ToOffset(TimeSpan.FromHours(10)).DateTime);
        var key = (member, Members.Via(ctx));
        if (marked.TryGetValue(key, out var day) && day == today) return;
        if (marked.Count >= Most) foreach (var (k, d) in marked) if (d != today) marked.TryRemove(k, out _);
        marked[key] = today;
        try
        {
            await db.ScalarAsync(Caller.Service, "select member_seen($1, $2)::text", [member, key.Item2], CancellationToken.None);
        }
        catch (Exception e) when (e is Npgsql.NpgsqlException or TimeoutException or OperationCanceledException)
        {
            marked.TryRemove(key, out _);
            log.Log(DbTrouble.Level(e), e, "Couldn't mark that a member's here today");
        }
    }
}
