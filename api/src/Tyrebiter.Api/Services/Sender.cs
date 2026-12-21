using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The outbox sender (drainOutbox() in src/lib/outbox.ts): claims queued messages (each by one sender only, so several
/// can run at once), sends them at the providers' safe rates (Resend 100 emails a request at about 8 requests a second,
/// Twilio about 8 texts a second, Expo 100 pushes a request) and records what went and what's to try again. A channel
/// that isn't set up here (and isn't test mode) isn't sent from here: its messages go back to the queue.
/// </summary>
public sealed class Sender(Db db, IEmail email, ISms sms, IPush push, SignedLinks links, IOptions<SiteOptions> site, ILogger<Sender> log)
{
    private long lastDrain = -10_000;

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

    public async Task<(int Sent, int Failed)> DrainAsync(int max = 5000, TimeSpan? deadline = null, bool throttle = false)
    {
        if (throttle)
        {
            var now = Environment.TickCount64;
            if (now - Interlocked.Read(ref lastDrain) < 1500) return (0, 0);
            Interlocked.Exchange(ref lastDrain, now);
        }
        var until = Environment.TickCount64 + (long)(deadline ?? TimeSpan.FromSeconds(50)).TotalMilliseconds;
        var emailPace = new Pacer(8);
        var smsPace = new Pacer(8);
        var business = Business;
        int sent = 0, failed = 0;
        while (until - Environment.TickCount64 > 15_000 && sent + failed < max)
        {
            // each batch sized to the time left (roughly 8 texts or 800 emails a second)
            var room = (int)Math.Max(20, Math.Min(300, (until - Environment.TickCount64 - 10_000) / 1000 * 8));
            List<OutboxRow> rows;
            try
            {
                rows = RowsOf(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(c)), '[]')::text from claim_outbox($1, null) c",
                    [Math.Min(room, max - sent - failed)]));
            }
            catch (NpgsqlException e)
            {
                log.LogWarning(e, "The outbox couldn't be claimed");
                break;
            }
            if (rows.Count == 0) break;
            var ok = new List<long>();
            var bad = new List<(long Id, string Err)>();
            void Done(long id) { lock (ok) ok.Add(id); }
            void Fail(long id, string err) { lock (bad) bad.Add((id, err)); }

            var emails = rows.Where((r) => r.Channel == "email").ToList();
            var plain = emails.Where((r) => r.Meta?["invoice_id"] is null).ToList();
            var withInvoice = emails.Where((r) => r.Meta?["invoice_id"] is not null).ToList();
            var texts = rows.Where((r) => r.Channel == "sms").ToList();
            var pushes = rows.Where((r) => r.Channel == "push").ToList();

            var emailJob = Task.Run(async () =>
            {
                for (var i = 0; i < plain.Count; i += 100)
                {
                    var chunk = plain.Skip(i).Take(100).ToList();
                    await emailPace.WaitAsync();
                    var res = await email.SendBatchAsync(chunk.Select((r) => OutboxWords.MailFor(business, r, links.Sign)).ToList());
                    foreach (var r in chunk)
                        if (res.Ok) Done(r.Id); else Fail(r.Id, $"{res.Status} {res.Error}");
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
                        await smsPace.WaitAsync();
                        // on-call texts (kind health) come from the on-call number, and a page asks for its code back
                        var res = await sms.SendAsync(r.To, OutboxWords.SmsText(business, r, links.Sign, sms.Replies), r.Kind == "health");
                        if (res.Ok) Done(r.Id); else Fail(r.Id, $"{res.Status} {res.Error}");
                    }
                }));
            });
            var pushJob = Task.Run(async () =>
            {
                var (pushed, notPushed) = await push.SendAsync(pushes);
                foreach (var id in pushed) Done(id);
                foreach (var (id, err) in notPushed) Fail(id, err);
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
                foreach (var r in rows) if (!seen.Contains(r.Id)) bad.Add((r.Id, "not attempted"));
                var failures = new JsonArray(bad.Select((b) => (JsonNode?)new JsonObject { ["id"] = b.Id, ["err"] = b.Err }).ToArray());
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
        }
        return (sent, failed);
    }

    private static List<OutboxRow> RowsOf(string? json) =>
        (JsonNode.Parse(json ?? "[]") as JsonArray ?? []).OfType<JsonObject>().Select((r) => new OutboxRow(
            (long)r["id"]!, (string?)r["user_id"], (string)r["channel"]!, (string)r["to_addr"]!, (string)r["kind"]!, (string?)r["title"] ?? "",
            (string?)r["body"] ?? "", (string?)r["link"], r["meta"] as JsonObject)).ToList();
}
