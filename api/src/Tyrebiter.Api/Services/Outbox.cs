namespace Tyrebiter.Api.Services;

/// <summary>
/// Where the outbox sender is, until it moves to this API: the website's /api/cron/send?kick=1, with the clock's secret
/// (CRON_SECRET). Unset, nothing is nudged and the clock sends within the minute.
/// </summary>
public sealed class OutboxOptions
{
    public string SendUrl { get; set; } = "";
    public string SendSecret { get; set; } = "";
}

/// <summary>
/// After a bid, an offer or a question the alerts are already queued in the database (the outbox); this asks the
/// sender to send them now rather than at its next minute. At most once every 1.5 seconds per server, so a rush never
/// floods the providers, and never in the request's way: whatever it misses, the clock sends within the minute.
/// </summary>
public sealed class Outbox(IHttpClientFactory http, Microsoft.Extensions.Options.IOptions<OutboxOptions> options, ILogger<Outbox> log)
{
    private long lastKick = -10_000;

    public void Kick(HttpContext ctx)
    {
        var o = options.Value;
        if (o.SendUrl.Length == 0) return;
        var now = Environment.TickCount64;
        var last = Interlocked.Read(ref lastKick);
        if (now - last < 1500 || Interlocked.CompareExchange(ref lastKick, now, last) != last) return;
        ctx.Response.OnCompleted(() =>
        {
            _ = Task.Run(async () =>
            {
                try
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, o.SendUrl);
                    if (o.SendSecret.Length > 0) req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", o.SendSecret);
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                    using var res = await http.CreateClient("outbox").SendAsync(req, cts.Token);
                }
                catch (Exception e)
                {
                    log.LogInformation(e, "The outbox sender didn't answer; the clock will send what's queued");
                }
            });
            return Task.CompletedTask;
        });
    }
}
