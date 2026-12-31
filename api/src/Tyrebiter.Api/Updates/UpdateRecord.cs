using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Updates;

/// <summary>Something that happened on the way, for the Updates page: in words, and what they're made from.</summary>
public sealed record Happened(string Kind, string Words, string? Service = null, JsonObject? Facts = null);

/// <summary>What the updater keeps and reads in our own database (migration 178), as the server, on a connection of its own.</summary>
public interface IUpdateRecord
{
    Task<JsonObject> AskAsync(JsonObject what, CancellationToken ct);
    Task<JsonObject> TakeAsync(CancellationToken ct);
    /// <summary>Says it's still there, and what's happened; whether somebody's asked for it to be put back, and why.</summary>
    Task<(bool Undo, string? Why)> SawAsync(long id, string? step, int? share, JsonObject? state, string? tookOver, IReadOnlyList<Happened> happened, CancellationToken ct);
    Task EndAsync(long id, string status, string? why, CancellationToken ct);
    /// <summary>What one version of a service (Google's own name for it) answered between then and then.</summary>
    Task<Answers> AnswersAsync(string service, string version, DateTimeOffset from, DateTimeOffset? to, CancellationToken ct);
    /// <summary>How many of that version's servers have stopped by themselves since then.</summary>
    Task<int> GoneAsync(string service, string version, DateTimeOffset from, CancellationToken ct);
    /// <summary>Faults first seen in this version, since then: each with where, what and how often.</summary>
    Task<JsonArray> FaultsAsync(string release, DateTimeOffset from, CancellationToken ct);
    /// <summary>What the database's own job last said (health_marks "migrate").</summary>
    Task<string?> DatabaseSaidAsync(DateTimeOffset from, CancellationToken ct);
    Task<DateTimeOffset> NowAsync(CancellationToken ct);
    /// <summary>It was put back while none of this could be reached.</summary>
    Task PutBackAsync(string why, CancellationToken ct);
}

public sealed class UpdateRecord : IUpdateRecord, IAsyncDisposable
{
    private readonly NpgsqlDataSource source;
    private readonly Guid holder = Guid.NewGuid();

    public UpdateRecord(string address)
    {
        // (none kept: it's asked every few seconds, and a database that's just been made, or moved, is a different one)
        source = NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(address)
        {
            ApplicationName = "tyrebiter-update", GssEncryptionMode = GssEncryptionMode.Disable, Pooling = false, Timeout = 5, CommandTimeout = 15,
        }.ConnectionString);
    }

    public ValueTask DisposeAsync() => source.DisposeAsync();

    private async Task<string?> OneAsync(string sql, object?[] args, CancellationToken ct)
    {
        await using var conn = await source.OpenConnectionAsync(ct);
        // (one transaction, as one batch: the server for this and nothing after it)
        await using var batch = new NpgsqlBatch(conn);
        batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
        var ask = new NpgsqlBatchCommand(sql);
        foreach (var a in args) ask.Parameters.Add(a is JsonNode j ? new NpgsqlParameter { Value = j.ToJsonString(), NpgsqlDbType = NpgsqlDbType.Jsonb } : new NpgsqlParameter { Value = a ?? DBNull.Value });
        batch.BatchCommands.Add(ask);
        await using var reader = await batch.ExecuteReaderAsync(ct);
        await reader.NextResultAsync(ct);
        return await reader.ReadAsync(ct) && !await reader.IsDBNullAsync(0, ct) ? reader.GetString(0) : null;
    }

    private async Task<JsonObject> ObjectAsync(string sql, object?[] args, CancellationToken ct) => JsonNode.Parse(await OneAsync(sql, args, ct) ?? "{}") as JsonObject ?? [];

    public Task<JsonObject> AskAsync(JsonObject what, CancellationToken ct) => ObjectAsync("select update_ask($1)::text", [what], ct);

    public Task<JsonObject> TakeAsync(CancellationToken ct) => ObjectAsync("select update_take($1)::text", [holder], ct);

    public async Task<(bool Undo, string? Why)> SawAsync(long id, string? step, int? share, JsonObject? state, string? tookOver, IReadOnlyList<Happened> happened, CancellationToken ct)
    {
        var p = new JsonObject
        {
            ["events"] = new JsonArray([.. happened.Select((h) => new JsonObject { ["kind"] = h.Kind, ["service"] = h.Service, ["words"] = h.Words, ["facts"] = h.Facts?.DeepClone() ?? new JsonObject() })]),
        };
        if (step is not null) p["step"] = step;
        if (share is not null) p["share"] = share;
        if (state is not null) p["state"] = state.DeepClone();
        if (tookOver is not null) p["took_over"] = tookOver;
        var said = await ObjectAsync("select update_saw($1, $2, $3)::text", [id, holder, p], ct);
        return (said["undo"]?.GetValue<bool>() == true, said["why"]?.ToString());
    }

    public Task EndAsync(long id, string status, string? why, CancellationToken ct) => OneAsync("select update_end($1, $2, $3, $4)::text", [id, holder, status, why], ct);

    public async Task<Answers> AnswersAsync(string service, string version, DateTimeOffset from, DateTimeOffset? to, CancellationToken ct) =>
        Answers.From(await ObjectAsync("select version_numbers($1, $2, $3, $4)::text", [service, version, from.UtcDateTime, (to ?? DateTimeOffset.UtcNow.AddMinutes(5)).UtcDateTime], ct));

    public async Task<int> GoneAsync(string service, string version, DateTimeOffset from, CancellationToken ct) =>
        int.Parse(await OneAsync("select version_gone($1, $2, $3)::text", [service, version, from.UtcDateTime], ct) ?? "0", System.Globalization.CultureInfo.InvariantCulture);

    public Task UndoAsync(string why, string by, CancellationToken ct) => OneAsync("select update_undo_ask($1, $2)::text", [why, by], ct);

    public Task PutBackAsync(string why, CancellationToken ct) => OneAsync("select update_put_back($1)::text", [why], ct);

    public async Task<JsonArray> FaultsAsync(string release, DateTimeOffset from, CancellationToken ct) =>
        JsonNode.Parse(await OneAsync("select update_faults($1, $2)::text", [release, from.UtcDateTime], ct) ?? "[]") as JsonArray ?? [];

    public Task<string?> DatabaseSaidAsync(DateTimeOffset from, CancellationToken ct) =>
        OneAsync("select value ->> 'said' from health_marks where key = 'migrate' and at >= $1", [from.UtcDateTime], ct);

    public async Task<DateTimeOffset> NowAsync(CancellationToken ct) =>
        DateTimeOffset.Parse(await OneAsync("select to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')", [], ct) ?? "", System.Globalization.CultureInfo.InvariantCulture);
}
