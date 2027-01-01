using System.Text.Json;

namespace Tyrebiter.Api.Data;

/// <summary>Who a database statement runs as: the public, a signed-in member, or the server itself.</summary>
public enum CallerKind { Anon, Member, Service }

/// <summary>
/// The caller of one request. The database's row-level security and its functions (auth.uid(), is_admin()) read the
/// role and the claims set for each transaction, exactly as they did behind Supabase's PostgREST, so every money,
/// bidding and privacy rule in the migrations keeps working unchanged.
/// </summary>
public readonly record struct Caller(CallerKind Kind, Guid? UserId = null, string Aal = "aal1", string? Email = null, string? Via = null)
{
    /// <summary>
    /// Someone on our team whose request the API has checked against their roles (AdminEndpoints.GateAsync, migration
    /// 128): the database gives them their admin rights for this request only (tyrebiter.staff, Data/Db.cs). An owner
    /// has them anyway; anyone else has none anywhere else.
    /// </summary>
    public bool Staff { get; init; }

    /// <summary>
    /// Which session of our own sign-in they're in (migrations 70 and 181), as their token says. What matters goes by it: for somebody on our
    /// team, whether their passkey's been used in this very session (staff_session(), migration 182).
    /// </summary>
    public Guid? Session { get; init; }

    /// <summary>Their staff roles (src/lib/staffRoles.ts), as the database gave them for this request.</summary>
    public IReadOnlyList<string> Roles { get; init; } = [];

    public static Caller Anon => new(CallerKind.Anon);
    public static Caller Service => new(CallerKind.Service);
    public static Caller Member(Guid id, string aal = "aal1", string? email = null) => new(CallerKind.Member, id, aal, email);

    /// <summary>
    /// A business's software calling through the partner API (migration 81): as the business's owner, with the software's
    /// name in the claims ("via"), so what it does is in the business's activity list under that name.
    /// </summary>
    public static Caller Software(Guid owner, string name) => new(CallerKind.Member, owner, "aal1", null, name);

    internal string DbRole => Kind switch
    {
        CallerKind.Anon => "anon",
        CallerKind.Service => "service_role",
        _ => "authenticated",
    };

    internal string Claims => Kind switch
    {
        CallerKind.Member when Via is { Length: > 0 } via => JsonSerializer.Serialize(new Dictionary<string, object?>
            { ["sub"] = UserId, ["role"] = "authenticated", ["aal"] = Aal, ["email"] = Email, ["via"] = via }),
        CallerKind.Member when Session is { } session => JsonSerializer.Serialize(new Dictionary<string, object?>
            { ["sub"] = UserId, ["role"] = "authenticated", ["aal"] = Aal, ["email"] = Email, ["session_id"] = session }),
        CallerKind.Member => JsonSerializer.Serialize(new Dictionary<string, object?> { ["sub"] = UserId, ["role"] = "authenticated", ["aal"] = Aal, ["email"] = Email }),
        _ => JsonSerializer.Serialize(new Dictionary<string, string> { ["role"] = DbRole }),
    };
}
