using System.Text.Json;

namespace Tyrebiter.Api.Data;

/// <summary>Who a database statement runs as: the public, a signed-in member, or the server itself.</summary>
public enum CallerKind { Anon, Member, Service }

/// <summary>
/// The caller of one request. The database's row-level security and its functions (auth.uid(), is_admin()) read the
/// role and the claims set for each transaction, exactly as they did behind Supabase's PostgREST, so every money,
/// bidding and privacy rule in the migrations keeps working unchanged.
/// </summary>
public readonly record struct Caller(CallerKind Kind, Guid? UserId = null, string Aal = "aal1", string? Email = null)
{
    public static Caller Anon => new(CallerKind.Anon);
    public static Caller Service => new(CallerKind.Service);
    public static Caller Member(Guid id, string aal = "aal1", string? email = null) => new(CallerKind.Member, id, aal, email);

    internal string DbRole => Kind switch
    {
        CallerKind.Anon => "anon",
        CallerKind.Service => "service_role",
        _ => "authenticated",
    };

    internal string Claims => Kind switch
    {
        CallerKind.Member => JsonSerializer.Serialize(new Dictionary<string, object?> { ["sub"] = UserId, ["role"] = "authenticated", ["aal"] = Aal, ["email"] = Email }),
        _ => JsonSerializer.Serialize(new Dictionary<string, string> { ["role"] = DbRole }),
    };
}
