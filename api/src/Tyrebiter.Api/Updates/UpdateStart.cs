using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Updates;

/// <summary>Sends for the updater (the Cloud Run job "update"), which does whatever there is to do. The API can start it, and nothing more.</summary>
public interface IUpdateStart
{
    bool Ready { get; }
    Task StartAsync(CancellationToken ct = default);
}

/// <summary>Where there isn't one (development, the tests, before infra/update.tf has been applied).</summary>
public sealed class NoUpdateStart : IUpdateStart
{
    public bool Ready => false;
    public Task StartAsync(CancellationToken ct = default) => Task.CompletedTask;
}

public sealed class CloudUpdateStart(HttpClient http, IOptions<UpdateOptions> options) : IUpdateStart
{
    public bool Ready => true;
    public Task StartAsync(CancellationToken ct = default) => new CloudRun(http, options.Value).StartJobAsync(UpdateJob.Name, ct);
}

/// <summary>
/// When there's something for the updater to do, sees that one's sent for (update_check(), migration 178): each minute from the clock, and
/// straight after one of our team's buttons. One that's still going hears for itself.
/// </summary>
public sealed class UpdateStarter(Db db, IUpdateStart updater, ErrorReports errors)
{
    /// <summary>Whether one was sent for.</summary>
    public async Task<bool> CheckAsync(CancellationToken ct = default)
    {
        var said = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select update_check()::text", [], ct) ?? "{}");
        if (said?["start"]?.GetValue<bool>() != true || !updater.Ready) return false;
        try
        {
            await updater.StartAsync(ct);
        }
        catch
        {
            // (whoever looks next, within the minute, sends again)
            await db.ScalarAsync(Caller.Service, "select update_unsent()", [], CancellationToken.None);
            throw;
        }
        return true;
    }

    public void Kick() => _ = Task.Run(async () =>
    {
        try { await CheckAsync(); }
        catch (Exception e) { await errors.ReportAsync(new ErrorReport("server", e.GetType().Name, e.Message, e.StackTrace, "updates")); }
    });
}
