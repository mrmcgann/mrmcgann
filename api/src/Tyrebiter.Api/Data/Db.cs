using Npgsql;
using NpgsqlTypes;

namespace Tyrebiter.Api.Data;

/// <summary>
/// The one way the API reaches the database. Each call is a transaction run as the caller (role and claims set first),
/// so the database decides what that caller may see and do. Statements return JSON built by Postgres, which goes
/// straight to the client: no object mapping in between, and the JSON is the same shape the first website served.
/// </summary>
public sealed class Db(NpgsqlDataSource source)
{
    /// <summary>A JSON parameter (jsonb).</summary>
    public static NpgsqlParameter Json(string json) => new() { Value = json, NpgsqlDbType = NpgsqlDbType.Jsonb };

    /// <summary>Runs one statement as the caller and returns its single value as text (usually JSON), or null.</summary>
    public async Task<string?> ScalarAsync(Caller who, string sql, IEnumerable<object?>? args = null, CancellationToken ct = default)
    {
        await using var conn = await source.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        // tyrebiter.staff: a staff request the API has checked against the caller's roles (migration 128's is_admin()),
        // for this transaction only; empty for everyone and everything else
        await using (var set = new NpgsqlCommand("select set_config('role', $1, true), set_config('request.jwt.claims', $2, true), set_config('tyrebiter.staff', $3, true)", conn, tx))
        {
            set.Parameters.Add(new NpgsqlParameter { Value = who.DbRole });
            set.Parameters.Add(new NpgsqlParameter { Value = who.Claims });
            set.Parameters.Add(new NpgsqlParameter { Value = who.Staff && who.UserId is { } staff ? staff.ToString() : "" });
            await set.ExecuteNonQueryAsync(ct);
        }
        await using var cmd = new NpgsqlCommand(sql, conn, tx);
        foreach (var a in args ?? [])
            cmd.Parameters.Add(a as NpgsqlParameter ?? new NpgsqlParameter { Value = a ?? DBNull.Value });
        var value = await cmd.ExecuteScalarAsync(ct);
        await tx.CommitAsync(ct);
        return value is null or DBNull ? null : value.ToString();
    }
}
