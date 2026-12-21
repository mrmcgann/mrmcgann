using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The automatic checks (migration 98; src/lib/screenWords.ts): what Claude is told for a listing or a question, the
/// record_check tool it answers with, what's asked after the material, and the limits, all from Search/shared.json
/// ("admin" → "screen"), so the website's words are the ones sent.
/// </summary>
public static class ScreenWords
{
    private static readonly JsonObject Screen = AdminWords.Shared["screen"]!.AsObject();

    /// <summary>screenSystem(kind): the system prompt.</summary>
    public static string System(string kind) => (string)Screen["system"]![kind]!;

    /// <summary>screenTool(kind): the tool, as Anthropic's API takes it.</summary>
    public static JsonObject Tool(string kind) => Screen["tool"]![kind]!.DeepClone().AsObject();

    /// <summary>SCREEN_ASK[kind]: what's asked after the material.</summary>
    public static string Ask(string kind) => (string)Screen["ask"]![kind]!;

    /// <summary>screenPhotoLabel(n): each photo's label as it's sent ("Photo 3:").</summary>
    public static string PhotoLabel(int n) => ((string)Screen["photo"]!).Replace("{n}", n.ToString(global::System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal);

    /// <summary>SCREEN_NOTES: what's recorded when Claude stopped (refused) or gave no check (noAnswer).</summary>
    public static string Note(string key) => (string)Screen["notes"]![key]!;

    /// <summary>The reasons a check of a kind can give (screenReasonsFor(), screen_reasons() in the database).</summary>
    public static IReadOnlyList<string> Reasons(string kind) => [.. Screen["reasons"]![kind]!.AsArray().Select((x) => (string)x!)];

    /// <summary>SCREEN_LIMITS.</summary>
    public static class Limits
    {
        private static int Get(string key) => (int)Screen["limits"]![key]!;

        public static int Photos => Get("photos");
        public static int PhotosMax => Get("photosMax");
        public static int PhotoBytes => Get("photoBytes");
        public static int PhotoSide => Get("photoSide");
        public static int TotalBytes => Get("totalBytes");
        public static int SettleSeconds => Get("settleSeconds");
        public static int Batch => Get("batch");
        public static int Tries => Get("tries");
        public static int NoteMax => Get("noteMax");
    }
}
