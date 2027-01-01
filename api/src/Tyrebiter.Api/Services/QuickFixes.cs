using System.Globalization;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Site health's one-press fixes (quickFix() in src/lib/health.ts), each a button an admin presses on a check that's
/// failing: run the clock's urgent steps now, put the messages that gave up back in the queue, or end what's holding the
/// database up. Their names and words are the website's (QUICK_FIXES); the outbox is asked to send by the route that ran them.
/// </summary>
public sealed class QuickFixes(Db db, Sales sales, Sender sender, Health health, ILogger<QuickFixes> log)
{
    private async Task<long> CountAsync(string sql, CancellationToken cancel) =>
        long.TryParse(await db.ScalarAsync(Caller.Service, sql, ct: cancel), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0;

    /// <summary>quickFix(): what was done, in a line for the admin.</summary>
    public async Task<string> RunAsync(string fix, DateTimeOffset now, CancellationToken cancel = default)
    {
        switch (fix)
        {
            case "run-clock":
            {
                // listings that are due (50 a pass, at most 100 passes), sales to finish, their alerts, and what's queued
                long closed = 0;
                for (long n = 1, i = 0; n > 0 && i < 100; i++)
                {
                    try
                    {
                        n = await CountAsync("select close_due_lots(p_limit => 50)::text", cancel);
                    }
                    catch (NpgsqlException e)
                    {
                        throw new FixException($"Closing listings failed: {(e is PostgresException p ? p.MessageText : e.Message)}", e);
                    }
                    closed += n;
                }
                var finished = await sales.ProcessAsync(TimeSpan.FromSeconds(20));
                for (long n = 1, i = 0; n > 0 && i < 40; i++)
                {
                    try
                    {
                        n = await CountAsync("select queue_status_notices(p_limit => 50)::text", cancel);
                    }
                    catch (NpgsqlException e)
                    {
                        log.LogInformation(e, "Status alerts weren't queued; the clock queues them");
                        n = 0;
                    }
                }
                var (sent, failed) = sender.CanSend ? await sender.DrainAsync(max: 2000, deadline: TimeSpan.FromSeconds(35)) : (0, 0);
                await LookAgainAsync(now, "the clock", cancel);
                return AdminWords.ClockRunMessage(closed, finished, sent, failed);
            }
            case "retry-messages":
                return AdminWords.RetryMessage(await CountAsync("select retry_failed_messages(p_hours => 24)::text", cancel));
            case "let-go":
            {
                long ended;
                try
                {
                    ended = await CountAsync("select db_let_go()::text", cancel);
                }
                catch (PostgresException e) when (e.MessageText.StartsWith("early:", StringComparison.Ordinal))
                {
                    throw new FixException(Members.Friendly(e, log), e);
                }
                await LookAgainAsync(now, "it was let go", cancel);
                return AdminWords.LetGoMessage(ended);
            }
        }
        throw new FixException(AdminWords.Word("unknownFix"));
    }

    /// <summary>The checks, straight after, so the page shows what it came to.</summary>
    private async Task LookAgainAsync(DateTimeOffset now, string after, CancellationToken cancel)
    {
        try
        {
            await health.RunChecksAsync(now, null, cancel);
        }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException or HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            log.LogInformation(e, "The checks didn't run after {What}; they run within the minute", after);
        }
    }
}
