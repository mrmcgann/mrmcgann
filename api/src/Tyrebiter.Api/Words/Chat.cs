using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Live chat (migration 137; src/lib/chatWords.ts): its limits, and what the API says of its own (CHAT_SAID), from
/// shared.json "chat" (api/tools/export-shared.mjs). Every other word is the database's. Never retyped here.
/// </summary>
public static class Chat
{
    public sealed record Limit(int Message, int Note, int Why, int Greeting, int Poll, int ListPoll, int Here);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Said);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["chat"] ?? throw new InvalidOperationException("shared.json has no chat: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's chat is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>CHAT_SAID: a word by its key ("logIn").</summary>
    public static string Said(string key) => Shared.Said.TryGetValue(key, out var w) ? w : key;
}
