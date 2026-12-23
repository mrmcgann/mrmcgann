using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The Staff page (migration 128; owners only): who's on the team and what each can do (GET /api/admin/staff:
/// admin_staff()), adding someone with a Tyrebiter account ('staff-add' { email, roles }), their roles ('staff-roles'
/// { userId, roles }), taking their access away saying why ('staff-remove' { userId, why }) and confirming it's still
/// needed ('staff-confirm' { userId }). As the owner, so the database checks too; each is in the admin log, and the
/// owners are told when someone joins or leaves the team or their roles change.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapStaff(IEndpointRouteBuilder app) => app.MapGet("/api/admin/staff", StaffPage);

    /// <summary>GET /api/admin/staff: the team, each with their roles, two-step and when their access pauses; and the changes to the team.</summary>
    internal static Task<IResult> StaffPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "staff", "select admin_staff()::text", []);

    /// <summary>The roles as a request sends them: a list of names (the database keeps only the roles it knows).</summary>
    private static string[] RolesOf(Body b) =>
        b["roles"] is JsonArray a ? [.. a.Select((x) => x is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : "").Where((x) => x.Length is > 0 and <= 20).Take(10)] : [];

    private static async Task<(int Status, JsonObject Answer)> StaffActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        var r = action switch
        {
            "staff-add" => await db.ScalarAsync(who, "select admin_staff_add($1::text, $2::text[])::text", [AskWords.CutText(Or(b, "email"), 200), RolesOf(b)], cancel),
            "staff-roles" => await db.ScalarAsync(who, "select admin_staff_roles($1::uuid, $2::text[])::text", [IdText(b, "userId"), RolesOf(b)], cancel),
            "staff-remove" => await db.ScalarAsync(who, "select admin_staff_remove($1::uuid, $2::text)::text", [IdText(b, "userId"), AskWords.CutText(Or(b, "why"), 300)], cancel),
            _ => await db.ScalarAsync(who, "select admin_staff_confirm($1::uuid)::text", [IdText(b, "userId")], cancel),
        };
        return Done(new JsonObject { ["staff"] = JsonNode.Parse(r ?? "null") });
    }
}
