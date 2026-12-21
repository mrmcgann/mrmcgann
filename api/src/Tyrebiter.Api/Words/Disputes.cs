using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Dispute reports (migration 96; src/lib/disputes.ts): how much a report takes (its pictures, how big) and what the API
/// says before the database does, from shared.json "disputes" (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static class Disputes
{
    public sealed record Limit(int ReportMin, int Max, int ReplyMin, int Messages, int Pictures, int PicturesAll, long PictureBytes,
        int Days, int ArriveDays, int AnswerDays, int ReviewDays, int KeepYears);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["disputes"] ?? throw new InvalidOperationException("shared.json has no disputes: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's disputes are empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>DISPUTE_ERRORS: a word by its key ("notFound").</summary>
    public static string Words(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;
}
