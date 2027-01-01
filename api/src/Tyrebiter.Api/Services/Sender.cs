using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The outbox sender (drainOutbox() in src/lib/outbox.ts): claims queued messages (each by one sender only, so several
/// can run at once), sends them at the providers' safe rates (Resend 100 emails a request at about 8 requests a second,
/// Twilio about 8 texts a second, Expo 100 pushes a request) and records what went, what was refused (tried four times more, further
/// apart each time) and what was only too soon (sent again until it's a day old, however often a company says "not now"). A channel
/// that isn't set up here (and isn't test mode) isn't sent from here: its messages go back to the queue.
/// </summary>
public sealed class Sender(Db db, IEmail email, ISms sms, IPush push, SignedLinks links, IOptions<SiteOptions> site, Outside outside, ILogger<Sender> log)
{
    public Business Business
    {
        get
        {
            var s = site.Value;
            return new Business(s.SiteUrl, s.LegalName, s.Abn, s.Address, s.Phone);
        }
    }

    /// <summary>Whether this server can send the queue: a real email sender, or test mode (where the log stands in).</summary>
    public bool CanSend => email.Real || site.Value.TestMode;

    /// <summary>A pace of so many a second across everyone using it.</summary>
    private sealed class Pacer(double perSecond)
    {
        private readonly object gate = new();
        private long next = Environment.TickCount64;

        public Task WaitAsync()
        {
            long wait;
            lock (gate)
            {
                var now = Environment.TickCount64;
                wait = next - now;
                next = Math.Max(next, now) + (long)(1000 / perSecond);
            }
            return wait > 0 ? Task.Delay((int)wait) : Task.CompletedTask;
        }
    }

    /// <summary>Which companies said "not now", and until when this server leaves each alone.</summary>
    private readonly ConcurrentDictionary<string, long> resting = new(StringComparer.Ordinal);

    private bool Resting(string company) => resting.TryGetValue(company, out var until) && until > Environment.TickCount64;

    /// <summary>
    /// The ways nothing's going just now, since the company that takes it isn't answering: what's queued for them waits where it
    /// is, so a pile of emails nobody will take never keeps an alert to a phone waiting. (Pushes go by each phone's own company.)
    /// </summary>
    private string[] NotNow() =>
    [
        .. Resting("emails") || outside.Down("resend") ? (string[])["email"] : [],
        .. Resting("texts") || outside.Down("twilio") ? (string[])["sms"] : [],
        .. outside.Down("apple-push") && outside.Down("google-push") ? (string[])["push"] : [],
    ];

    /// <summary>
    /// Sends what's queued, most urgent first, until there's none left, <paramref name="max"/> have gone or time's up. A company that
    /// says "not now" (or doesn't answer) is asked a few times more, then left alone a little while: its messages go back to the queue
    /// as good as they were, and everyone else's carry on.
    /// </summary>
    public async Task<(int Sent, int Failed)> DrainAsync(int max = 5000, TimeSpan? deadline = null)
    {
        var until = Environment.TickCount64 + (long)(deadline ?? TimeSpan.FromSeconds(50)).TotalMilliseconds;
        var emailPace = new Pacer(8);
        var smsPace = new Pacer(8);
        var business = Business;
        int sent = 0, failed = 0, idle = 0;
        while (until - Environment.TickCount64 > 15_000 && sent + failed < max)
        {
            // each batch sized to the time left (roughly 8 texts or 800 emails a second)
            var room = (int)Math.Max(20, Math.Min(300, (until - Environment.TickCount64 - 10_000) / 1000 * 8));
            List<OutboxRow> rows;
            try
            {
                rows = RowsOf(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(c)), '[]')::text from claim_outbox($1, null, $2) c",
                    [Math.Min(room, max - sent - failed), NotNow()]));
            }
            catch (NpgsqlException e)
            {
                log.LogWarning(e, "The outbox couldn't be claimed");
                break;
            }
            if (rows.Count == 0) break;
            var ok = new List<long>();
            // later: in how many seconds, for one that's only too soon; null for one that was refused
            var bad = new List<(long Id, string Err, int? Later)>();
            void Done(long id) { lock (ok) ok.Add(id); }
            void Fail(long id, string err) { lock (bad) bad.Add((id, err, null)); }
            void Later(long id, string err) { lock (bad) bad.Add((id, err, RandomNumberGenerator.GetInt32(30, 60))); }

            var emails = rows.Where((r) => r.Channel == "email").ToList();
            var plain = emails.Where((r) => r.Meta?["invoice_id"] is null).ToList();
            var withInvoice = emails.Where((r) => r.Meta?["invoice_id"] is not null).ToList();
            var texts = rows.Where((r) => r.Channel == "sms").ToList();
            var pushes = rows.Where((r) => r.Channel == "push").ToList();

            // asks again while a company says "not now", as long as it says to wait each time (up to 5 seconds); then leaves it alone
            async Task<SendResult> AskAsync(string company, Pacer pace, Func<Task<SendResult>> ask)
            {
                if (Resting(company)) return new SendResult(false, 429, "left alone a little while: it's too busy or away");
                for (var tries = 1; ; tries++)
                {
                    await pace.WaitAsync();
                    var res = await ask();
                    if (!res.Later) return res;
                    if (tries < 4 && until - Environment.TickCount64 > 20_000)
                    {
                        await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(res.Wait ?? tries, 0.3, 5)));
                        continue;
                    }
                    resting[company] = Environment.TickCount64 + (long)Math.Clamp((res.Wait ?? 20) * 1000, 5_000, 60_000);
                    log.LogWarning("The company sending our {Company} said not now ({Status}): they'll go in a little while", company, res.Status);
                    return res;
                }
            }

            var emailJob = Task.Run(async () =>
            {
                for (var i = 0; i < plain.Count; i += 100)
                {
                    var chunk = plain.Skip(i).Take(100).ToList();
                    var mails = chunk.Select((r) => OutboxWords.MailFor(business, r, links.Sign)).ToList();
                    var res = await AskAsync("emails", emailPace, () => email.SendBatchAsync(mails));
                    foreach (var r in chunk)
                    {
                        if (res.Ok) Done(r.Id);
                        else if (res.Later) Later(r.Id, $"{res.Status} {res.Error}");
                        else Fail(r.Id, $"{res.Status} {res.Error}");
                    }
                }
                // a won sale's tax invoice is the agent model's PDF, made on the website: its sender sends these
                foreach (var r in withInvoice) Fail(r.Id, "the invoice PDF is sent by the website");
            });
            var smsJob = Task.Run(async () =>
            {
                if (!sms.Real && !site.Value.TestMode)
                {
                    foreach (var r in texts) Fail(r.Id, "texts aren't set up on this server");
                    return;
                }
                var k = -1;
                await Task.WhenAll(Enumerable.Range(0, 4).Select(async (_) =>
                {
                    int i;
                    while ((i = Interlocked.Increment(ref k)) < texts.Count)
                    {
                        var r = texts[i];
                        // on-call texts (kind health) come from the on-call number, and a page asks for its code back
                        var res = await AskAsync("texts", smsPace, () => sms.SendAsync(r.To, OutboxWords.SmsText(business, r, links.Sign, sms.Replies), r.Kind == "health"));
                        if (res.Ok) Done(r.Id);
                        else if (res.Later) Later(r.Id, $"{res.Status} {res.Error}");
                        else Fail(r.Id, $"{res.Status} {res.Error}");
                    }
                }));
            });
            var pushJob = Task.Run(async () =>
            {
                var (pushed, notPushed) = await push.SendAsync(pushes);
                foreach (var id in pushed) Done(id);
                foreach (var (id, err, later) in notPushed)
                {
                    if (later) Later(id, err);
                    else Fail(id, err);
                }
            });
            try
            {
                await Task.WhenAll(emailJob, smsJob, pushJob);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or NpgsqlException or InvalidOperationException)
            {
                log.LogWarning(e, "Part of the outbox wasn't sent");
            }
            finally
            {
                // anything claimed but neither sent nor failed goes back as a failure, to try again
                var seen = ok.Concat(bad.Select((b) => b.Id)).ToHashSet();
                foreach (var r in rows) if (!seen.Contains(r.Id)) bad.Add((r.Id, "not attempted", null));
                var failures = new JsonArray(bad.Select((b) => (JsonNode?)new JsonObject { ["id"] = b.Id, ["err"] = b.Err, ["later"] = b.Later }).ToArray());
                try
                {
                    await db.ScalarAsync(Caller.Service, "select finish_outbox($1, $2)::text", [ok.ToArray(), Db.Json(failures.ToJsonString())]);
                }
                catch (NpgsqlException e)
                {
                    log.LogWarning(e, "The outbox's results weren't recorded; the claims lapse and they're tried again");
                }
            }
            sent += ok.Count;
            failed += bad.Count;
            if (rows.Count < 50) break;
            // nobody's taking anything: what's left would only go round and round
            idle = ok.Count == 0 && bad.All((b) => b.Later is not null) ? idle + 1 : 0;
            if (idle >= 3) break;
        }
        return (sent, failed);
    }

    private int wanted;
    private int sending;

    /// <summary>
    /// Something's just been queued: it goes in a moment, with whatever else is queued by then. One run at a time on this server;
    /// what's queued while it's sending goes straight after, so an alert never waits for the clock's next minute.
    /// </summary>
    public void Kick()
    {
        Interlocked.Exchange(ref wanted, 1);
        if (Interlocked.Exchange(ref sending, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                while (Interlocked.Exchange(ref wanted, 0) == 1)
                {
                    await Task.Delay(250);
                    await DrainAsync(max: 5_000, deadline: TimeSpan.FromSeconds(40));
                }
            }
            catch (Exception e)
            {
                log.LogInformation(e, "The outbox wasn't sent now; the clock sends what's queued");
            }
            finally
            {
                Interlocked.Exchange(ref sending, 0);
                // queued just as this was ending
                if (Volatile.Read(ref wanted) == 1) Kick();
            }
        });
    }

    private static List<OutboxRow> RowsOf(string? json) =>
        (JsonNode.Parse(json ?? "[]") as JsonArray ?? []).OfType<JsonObject>().Select((r) => new OutboxRow(
            (long)r["id"]!, (string?)r["user_id"], (string)r["channel"]!, (string)r["to_addr"]!, (string)r["kind"]!, (string?)r["title"] ?? "",
            (string?)r["body"] ?? "", (string?)r["link"], r["meta"] as JsonObject)).ToList();
}
