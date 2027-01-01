using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Security;

/// <summary>
/// What we keep about people, the clock's part (migration 183): anything that should be sealed and isn't yet (what was there before, and what
/// a version before this one wrote) is, and everything that's only needed for a while goes when it's over. What's kept, and for how long, is
/// docs/what-we-keep.md, which the database's own test holds every table to.
/// </summary>
public sealed class KeptDesk(Db db, Vault vault)
{
    private const int AtOnce = 200;

    /// <summary>
    /// A few hundred at a time, for as long as there's room: how many were sealed. <paramref name="again"/>: what an older key sealed too,
    /// which takes looking through everything, so it's once a day.
    /// </summary>
    public async Task<int> SealAsync(Func<double> left, bool again = false, CancellationToken ct = default)
    {
        if (!vault.Ready) return 0;
        var all = int.TryParse(await db.ScalarAsync(Caller.Service, "select identity_marks_keyed()", ct: ct), CultureInfo.InvariantCulture, out var keyed) ? keyed : 0;
        while (left() > 60_000)
        {
            var plain = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select kept_to_seal($1, $2)::text", [AtOnce, again ? vault.Name : DBNull.Value], ct) ?? "{}")!.AsObject();
            var (kept, some) = Sealed(plain);
            if (!some) break;
            var n = int.TryParse(await db.ScalarAsync(Caller.Service, "select kept_seal($1)", [Db.Json(kept.ToJsonString())], ct), CultureInfo.InvariantCulture, out var done) ? done : 0;
            all += n;
            // (what's left is something that can't be: a password joined with an email that's changed since, say)
            if (n == 0) break;
        }
        // (everything's by the key there is now: so is the line every server starts by, and the one it took over from can go)
        if (again && left() > 60_000) await db.ScalarAsync(Caller.Service, "select vault_line($1, $2)", [vault.Seal(Line, Line), vault.Name], ct);
        return all;
    }

    private const string Line = "tyrebiter";

    /// <summary>
    /// Whether this server has the key that what's kept was sealed with. The first server there ever was left a line sealed with it, and every
    /// one since has to be able to open it before it takes anybody (Warmup.cs): with another key it would seal things nobody else could open,
    /// and nobody could log in. So a version that's given the wrong one is put back before anyone's met it.
    /// </summary>
    public async Task<bool> KeyFitsAsync(CancellationToken ct = default) =>
        !vault.Ready || vault.Open(Line, await db.ScalarAsync(Caller.Service, "select vault_line($1)", [vault.Seal(Line, Line)], ct)) == Line;

    private (JsonObject Kept, bool Some) Sealed(JsonObject plain)
    {
        var some = false;
        JsonArray Each(string key, Func<JsonObject, Guid, JsonObject?> made)
        {
            var o = new JsonArray();
            foreach (var row in (plain[key] as JsonArray ?? []).OfType<JsonObject>())
            {
                if (!Guid.TryParse(Text(row["whose"]), out var whose) || made(row, whose) is not { } x) continue;
                o.Add(x);
                some = true;
            }
            return o;
        }

        // (one that can't be opened is left as it is: it's another key's, or it's been put in somebody else's row)
        JsonObject? Account(JsonObject row, Guid whose, string where)
        {
            var (was, payid) = (Text(row["account"]), Text(row["payid"]));
            var (account, pay) = (was, payid);
            if (was is not null && !vault.IsSealedNow(was) && vault.Account(where, whose, was) is { } plainly) account = vault.KeepAccount(where, whose, Text(row["bsb"]) ?? "", plainly);
            if (payid is not null && !vault.IsSealedNow(payid) && vault.PayId(whose, payid) is { } plainPay) pay = vault.KeepPayId(whose, plainPay);
            return account == was && pay == payid ? null : new JsonObject { ["id"] = row["id"]?.DeepClone(), ["was"] = was, ["payid_was"] = payid, ["account"] = account, ["payid"] = pay };
        }

        var kept = new JsonObject
        {
            ["banks"] = Each("banks", (r, whose) => Account(r, whose, Vault.Sellers)),
            ["was"] = Each("was", (r, whose) => Account(r, whose, Vault.Sellers)),
            ["cashouts"] = Each("cashouts", (r, whose) => Account(r, whose, Vault.CashOuts)),
            ["passwords"] = Each("passwords", (r, whose) => vault.Password(whose, Text(r["email"]), Text(r["hash"])) is { } hash
                ? new JsonObject { ["whose"] = whose.ToString(), ["was"] = Text(r["hash"]), ["hash"] = vault.KeepPassword(whose, hash) } : null),
            ["birthdays"] = Each("birthdays", (r, whose) => Text(r["day"]) is { } day
                ? new JsonObject { ["whose"] = whose.ToString(), ["day"] = day, ["mark"] = vault.Birthday(whose, day) } : null),
        };
        return (kept, some);
    }

    private static string? Text(JsonNode? n) => Js.Truthy(n) ? Js.String(n) : null;

    /// <summary>
    /// Daily: what's been kept as long as it's needed goes. What went, by what it was. Messages and alerts go fifty thousand at a time
    /// (kept_prune()), so it's asked again while there are more of them, and time.
    /// </summary>
    public async Task<JsonObject> TidyAsync(Func<double> left, CancellationToken ct = default)
    {
        var all = new JsonObject();
        static double N(JsonNode? n) => n is null ? 0 : Js.Number(n);
        for (var round = 0; round < 40; round++)
        {
            var went = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select kept_prune()::text", ct: ct) ?? "{}")!.AsObject();
            foreach (var (what, n) in went) all[what] = N(all[what]) + N(n);
            if (left() < 60_000 || (N(went["messages"]) < 50_000 && N(went["notices"]) < 50_000)) break;
        }
        return all;
    }
}
