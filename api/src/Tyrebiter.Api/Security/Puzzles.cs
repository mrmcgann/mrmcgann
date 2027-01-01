using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>A device we don't know has a small sum to do first (src/lib/puzzle.ts), because somebody's trying passwords here by the thousand.</summary>
public sealed class PuzzleNeededException(JsonObject puzzle) : Exception("A sum is needed first")
{
    public JsonObject Puzzle { get; } = puzzle;
}

/// <summary>
/// Those sums: made here, signed so nobody can make their own, good for five minutes, each answer counted once. Half a second of a
/// person's phone; for whoever has a million stolen passwords to try, weeks of a computer. No other company's asked who anybody is.
/// </summary>
public static class Puzzles
{
    public static readonly TimeSpan Life = TimeSpan.FromMinutes(5);

    private static string Signed(SignInKeys keys, string id, int bits, long until) =>
        SignInCodes.Base64Url(keys.Hmac("puzzle", string.Create(CultureInfo.InvariantCulture, $"{id}.{bits}.{until}")));

    public static JsonObject Make(SignInKeys keys, int bits, DateTimeOffset now)
    {
        var id = SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(16));
        var until = (now + Life).ToUnixTimeSeconds();
        return new JsonObject { ["id"] = id, ["bits"] = bits, ["until"] = until, ["sig"] = Signed(keys, id, bits, until) };
    }

    /// <summary>Whether n answers it: the SHA-256 of "id.n" starts with that many zero bits.</summary>
    public static bool Right(string id, int bits, long n)
    {
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(Encoding.ASCII.GetBytes(string.Create(CultureInfo.InvariantCulture, $"{id}.{n}")), hash);
        return bits is > 0 and <= 32 && BinaryPrimitives.ReadUInt32BigEndian(hash) < 1UL << (32 - bits);
    }

    /// <summary>A sum's answer as it was sent, looked at: one of ours, hard enough, in time, right, and not used before.</summary>
    public static async Task<bool> SolvedAsync(Db db, SignInKeys keys, JsonNode? given, int bits, DateTimeOffset now, CancellationToken ct)
    {
        if (given is not JsonObject p || Text(p["id"]) is not { Length: > 0 and <= 32 } id || Number(p["bits"]) is not { } was || Number(p["until"]) is not { } until || Number(p["n"]) is not { } n || Text(p["sig"]) is not { } sig) return false;
        if (was < bits || was > 32 || until < now.ToUnixTimeSeconds()) return false;
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Signed(keys, id, (int)was, until)), Encoding.UTF8.GetBytes(sig))) return false;
        if (!Right(id, (int)was, n)) return false;
        return await db.ScalarAsync(Caller.Service, "select signin.puzzle_use($1, to_timestamp($2))",
            [new NpgsqlParameter { Value = Encoding.ASCII.GetBytes(id), NpgsqlDbType = NpgsqlDbType.Bytea }, (double)until], ct) == "True";
    }

    private static string? Text(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : null;

    private static long? Number(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.Number && v.TryGetValue<long>(out var l) ? l : null;
}
