using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Alerts for one member (notify() in src/lib/notify.ts): queue_notice() puts them in the notifications list and the
/// outbox, the member's own choices decide the channels, and a dedupe key means it's only ever queued once. The caller
/// nudges the outbox (<see cref="Outbox.Kick"/>) so it goes straight away.
/// </summary>
public sealed class Notices(Db db)
{
    public Task QueueAsync(Guid user, string kind, string title, string body, string? link, string? dedupe = null, Guid? invoiceId = null) =>
        db.ScalarAsync(Caller.Service, "select queue_notice($1, $2, $3, $4, $5, $6, $7::jsonb, null)::text",
            [user, kind, title, body, link, dedupe, Db.Json(invoiceId is null ? "{}" : $"{{\"invoice_id\":\"{invoiceId}\"}}")]);
}
