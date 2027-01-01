using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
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
    private static void MapStaff(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/staff", StaffPage);
        app.MapGet("/api/admin/two-people", TwoPeoplePage);
    }

    /// <summary>
    /// GET /api/admin/staff: the team, each with their roles, two-step and when their access pauses, and the changes to the team; and the
    /// passkeys that open the staff pages, those waiting for a yes first (admin_staff_keys(), migration 182). `own`: whether that's what opens them.
    /// </summary>
    internal static Task<IResult> StaffPage(HttpContext ctx, Db db) =>
        AsAdminAsync(ctx, db, "staff", "select (admin_staff() || jsonb_build_object('keys', admin_staff_keys(), 'own', $1::boolean))::text", [Security.OurTeam.Ours(ctx)]);

    /// <summary>GET /api/admin/two-people: what somebody's asked to do that takes two, for whoever can say yes; what you've asked; and what's been answered (admin_staff_asks()).</summary>
    internal static Task<IResult> TwoPeoplePage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "two-people", "select admin_staff_asks()::text", []);

    /// <summary>
    /// Our own team's (migration 182; Security/OurTeam.cs): a private detail shown ('show' { about, what, page }); a passkey for the staff pages
    /// said yes or no to, or taken off ('staff-key' { id, do, why }); what takes two people said yes or no to ('staff-ask' { id, ok, note });
    /// somebody on the team logged out everywhere, now ('staff-out' { userId }); and an account moved to another email address, for a member who's
    /// lost theirs ('account-email' { userId, email, how }: two people, three days, and they're told at once), or stopped ('account-email-stop').
    /// </summary>
    private static async Task<(int Status, JsonObject Answer)> OurTeamActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        var own = ctx.RequestServices.GetService<ISignIn>() as OwnSignIn;
        switch (action)
        {
            case "show":
                return await Security.OurTeam.ShowAsync(ctx, db, who, b);
            case "staff-key":
                return Done(new JsonObject { ["key"] = JsonNode.Parse(await db.ScalarAsync(who, "select admin_staff_key($1::bigint, $2, $3)::text", [Js.Id(b.Number("id")) ?? 0, b.Text("do") ?? "", AskWords.CutText(Or(b, "why"), 300)], cancel) ?? "null") });
            case "staff-ask":
                return Done(new JsonObject { ["ask"] = JsonNode.Parse(await db.ScalarAsync(who, "select admin_staff_ask($1::bigint, $2, $3)::text", [Js.Id(b.Number("id")) ?? 0, IsTrue(b["ok"]), AskWords.CutText(Or(b, "note"), 300)], cancel) ?? "null") });
            case "staff-out":
            {
                if (own is null || IdText(b, "userId") is not { } id || !Guid.TryParse(id, out var user) || await db.ScalarAsync(Caller.Service, "select exists (select 1 from staff_members where user_id = $1)", [user], cancel) != "True")
                    return Refuse(AdminActions.Word("notFound"), 404);
                await own.EndAllAsync(user, "staff", cancel);
                return Done(new JsonObject { ["note"] = StaffRoles.Said("loggedOut") });
            }
            case "account-email":
            {
                if (own is null || IdText(b, "userId") is not { } id || !Guid.TryParse(id, out var user)) return Refuse(AdminActions.Word("notFound"), 404);
                var (email, how) = (AuthWords.CleanEmail(b["email"]), AskWords.CutText(Or(b, "how"), 300));
                if (!AuthWords.EmailOk(email) || email.Length > 320) return Refuse(AuthWords.Word("emailBad"));
                if (how.Trim().Length < 10) return Refuse(StaffRoles.Said("howFirst"));
                try
                {
                    var at = await own.EmailLostAsync(user, email, who.UserId!.Value, how, cancel);
                    return Done(new JsonObject { ["note"] = AuthWords.Fill(StaffRoles.Said("emailMoves"), new Dictionary<string, string> { ["at"] = at }) });
                }
                catch (SignInRefusedException e)
                {
                    return Refuse(StaffRoles.Said(e.Reason));
                }
            }
            default:
                return own is not null && IdText(b, "userId") is { } stop && Guid.TryParse(stop, out var of) && await own.LiftStopAsync(of, "staff", cancel)
                    ? Done(new JsonObject { ["note"] = StaffRoles.Said("emailStopped") }) : Refuse(AdminActions.Word("notFound"), 404);
        }
    }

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
