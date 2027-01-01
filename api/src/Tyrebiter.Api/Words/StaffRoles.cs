using System.Text.Json;
using System.Collections.Frozen;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Staff roles (src/lib/staffRoles.ts, migration 128): which roles can open each staff page and do each staff action,
/// and what the API says when it refuses. An owner can do everything; a page or action that isn't listed is the
/// owner's alone. The lists come from Search/shared.json ("admin" → "staff"); the unit tests hold every action the API
/// answers to these lists (tests/unit/staffroles.test.mjs).
/// </summary>
public static class StaffRoles
{
    private static readonly JsonObject Shared = (JsonObject)AdminWords.Shared["staff"]!;
    private static readonly string[] Safety = ["safety"];

    private static Dictionary<string, string[]> Map(string key) => Shared[key]!.AsObject()
        .ToDictionary((kv) => kv.Key, (kv) => kv.Value!.AsArray().Select((x) => (string)x!).ToArray(), StringComparer.Ordinal);

    /// <summary>STAFF_PAGES: each page (its address after /admin/) and the roles that can open it.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> Pages = Map("pages");

    /// <summary>STAFF_ACTIONS: each action and the roles that can do it.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> Actions = Map("actions");

    /// <summary>SETTING_ROLES: the settings staff change on their own pages, and who can change each.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> Settings = Map("settings");

    /// <summary>STAFF_TOUCH: what wants their passkey again, there and then.</summary>
    public static readonly IReadOnlySet<string> Touch = Shared["touch"]!.AsArray().Select((x) => (string)x!).ToHashSet(StringComparer.Ordinal);

    /// <summary>STAFF_TWO: what takes two people, from how many dollars.</summary>
    public static readonly IReadOnlyDictionary<string, double> Two = Shared["two"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (double)kv.Value!, StringComparer.Ordinal);

    /// <summary>STAFF_DETAILS: what's hidden until it's asked for, and who can ask.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> Details = Map("details");

    /// <summary>STAFF_SHOWN: the pages that show contact details as they are; every other one hides them.</summary>
    public static readonly FrozenSet<string> Shown = Shared["shown"]!.AsArray().Select((x) => (string)x!).ToFrozenSet(StringComparer.Ordinal);

    /// <summary>staffHas(): an owner may use everything; anyone else what's allowed to one of their roles.</summary>
    public static bool Has(IReadOnlyList<string> roles, IReadOnlyList<string>? allowed) =>
        roles.Count > 0 && (roles.Contains("owner") || (allowed is not null && allowed.Any(roles.Contains)));

    /// <summary>Whether these roles can open the page (its address after /admin/; "" for the dashboard).</summary>
    public static bool CanOpen(IReadOnlyList<string> roles, string page) => Has(roles, Pages.TryGetValue(page, out var allowed) ? allowed : null);

    /// <summary>staffCanDo(): whether these roles can do the action sent with this body (a setting by its key; closing a member's account from a dispute report needs trust &amp; safety too; putting Claude Code's fix live is an owner's).</summary>
    public static bool CanDo(IReadOnlyList<string> roles, string action, JsonObject? body)
    {
        if (action == "settings")
            return Has(roles, body?["key"] is JsonValue k && k.GetValueKind() == JsonValueKind.String && Settings.TryGetValue(k.GetValue<string>(), out var s) ? s : null);
        // Claude Code's fix goes live only when an owner says so
        if (action == "health" && body?["action"] is JsonValue a && a.GetValueKind() == JsonValueKind.String && a.GetValue<string>() == "fix-merge") return Has(roles, null);
        if (!Has(roles, Actions.TryGetValue(action, out var allowed) ? allowed : null)) return false;
        if (action == "dispute" && body?["closeAccount"] is JsonValue c && c.GetValueKind() == JsonValueKind.True) return Has(roles, Safety);
        return true;
    }

    /// <summary>One of STAFF_REFUSALS.</summary>
    public static string Word(string key) => (string)Shared["refusals"]![key]!;

    /// <summary>One of STAFF_SAID.</summary>
    public static string Said(string key) => (string?)Shared["said"]![key] ?? AuthWords.Word(key);

    /// <summary>Why someone's access is paused ('idle', 'check', or 'shut': Admin, Alarms), in STAFF_REFUSALS' words.</summary>
    public static string Paused(string? why) => (string)Shared["refusals"]!["paused"]![why is "check" or "shut" ? why : "idle"]!;
}
