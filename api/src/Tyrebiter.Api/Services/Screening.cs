using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>The model the automatic checks use (Anthropic__ScreenModel): Haiku by default, the quickest and cheapest.</summary>
public sealed class ScreenOptions
{
    public string Model { get; set; } = "claude-haiku-5-5";
}

/// <summary>
/// The automatic checks (migration 98; register section 52; src/lib/screenWords.ts): every minute the clock takes the
/// listings and questions that changed and have settled (screen_take(): their words as the database writes them, with
/// what a member wrote unable to open or close the tags it's sent in, and the first of a listing's photos), sends each
/// to Claude with the rules, and records what it found (screen_record(): only the kind's own rules, its photo numbers as
/// the photos it saw, a short note). A refusal is a flag, so a person looks; a call that fails is tried again later,
/// then given up on (screen_failed()), which puts it in the queue for a person too. Nothing is ever taken down: a flag
/// goes to the queue for our team to decide. Without Claude's key, or with the settings' screening.on false, nothing is
/// taken and Site health is told (screen_mark()). The photos are read from the media store and sent as they're kept
/// (the listing's own, redrawn when they were added); one that's too big, too large or not a picture is left out.
/// </summary>
public sealed class Screening(Db db, IClaudeChat chat, IMediaStore media, Settings settings, IOptions<ScreenOptions> options, ILogger<Screening> log)
{
    private const string ToolName = "record_check";

    // a model that won't be made to call the tool (it answers 400 about tool_choice) is asked leaving it to choose, from
    // then on
    private volatile bool autoChoice;

    private enum Outcome { Fine, Flagged, Failed }

    /// <summary>A minute's checks, a batch at a time while there's time: how many were checked, flagged and failed.</summary>
    public async Task<JsonObject> RunAsync(TimeSpan budget, CancellationToken cancel = default)
    {
        var clock = Stopwatch.StartNew();
        var ready = chat.Ready && await OnAsync();
        int done = 0, flagged = 0, failed = 0;
        if (ready)
        {
            var size = ScreenWords.Limits.Batch;
            while (clock.Elapsed < budget && !cancel.IsCancellationRequested)
            {
                var batch = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select screen_take($1, $2)::text", [size, ScreenWords.Limits.SettleSeconds], cancel) ?? "[]")
                    as JsonArray ?? [];
                if (batch.Count == 0) break;
                var outcomes = await Task.WhenAll(batch.OfType<JsonObject>().Select((item) => CheckAsync(item, cancel)));
                done += outcomes.Count((o) => o != Outcome.Failed);
                flagged += outcomes.Count((o) => o == Outcome.Flagged);
                failed += outcomes.Count((o) => o == Outcome.Failed);
                if (batch.Count < size) break;
            }
        }
        await db.ScalarAsync(Caller.Service, "select screen_mark($1)::text", [ready], cancel);
        return new JsonObject { ["ready"] = ready, ["checked"] = done, ["flagged"] = flagged, ["failed"] = failed };
    }

    /// <summary>Whether the checks are switched on (the settings' screening.on; on unless it's false).</summary>
    private async Task<bool> OnAsync() =>
        (await settings.GetAsync("screening"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False;

    private async Task<Outcome> CheckAsync(JsonObject item, CancellationToken cancel)
    {
        var id = (long)Js.Number(item["id"]);
        var kind = (string?)item["kind"] == "question" ? "question" : "listing";
        try
        {
            var (content, sent) = await MaterialAsync(kind, item);
            var answer = await AskAsync(kind, content, cancel);
            if ((string?)answer["stop_reason"] == "refusal")
            {
                await RecordAsync(id, new JsonObject { ["verdict"] = "flag", ["reasons"] = new JsonArray("other"), ["photos"] = new JsonArray(), ["note"] = ScreenWords.Note("refused") },
                    answer, sent, cancel);
                return Outcome.Flagged;
            }
            var call = (answer["content"] as JsonArray ?? []).OfType<JsonObject>()
                .FirstOrDefault((b) => (string?)b["type"] == "tool_use" && (string?)b["name"] == ToolName);
            if (call?["input"] is not JsonObject input)
            {
                await FailedAsync(id, ScreenWords.Note("noAnswer"), cancel);
                return Outcome.Failed;
            }
            return await RecordAsync(id, input, answer, sent, cancel) == "flag" ? Outcome.Flagged : Outcome.Fine;
        }
        catch (ClaudeChatException e)
        {
            await FailedAsync(id, e.Message, cancel);
            return Outcome.Failed;
        }
        catch (Exception e) when (e is not OperationCanceledException || !cancel.IsCancellationRequested)
        {
            log.LogWarning(e, "The automatic check {Id} couldn't be done", id);
            await FailedAsync(id, AskWords.CutText(e.Message, 200), cancel);
            return Outcome.Failed;
        }
    }

    /// <summary>What Claude is shown: each photo after its label ("Photo 1:"), then the words in their tags and the ask.
    /// The photos it saw, by id, in the order of their numbers.</summary>
    private async Task<(JsonArray Content, List<Guid> Sent)> MaterialAsync(string kind, JsonObject item)
    {
        var content = new JsonArray();
        var sent = new List<Guid>();
        long total = 0;
        foreach (var photo in (item["photos"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if ((string?)photo["path"] is not { Length: > 0 } path || !Guid.TryParse((string?)photo["id"], out var photoId)) continue;
            var bytes = await media.GetAsync(ListingsEndpoints.PhotoFolder, path, ScreenWords.Limits.PhotoBytes);
            if (bytes is null || total + bytes.LongLength > ScreenWords.Limits.TotalBytes) continue;
            var side = ScreenWords.Limits.PhotoSide;
            if (Stores.ImageInfo(bytes) is not { Width: > 0, Height: > 0 } picture || picture.Width > side || picture.Height > side) continue;
            total += bytes.LongLength;
            sent.Add(photoId);
            content.Add(new JsonObject { ["type"] = "text", ["text"] = ScreenWords.PhotoLabel(sent.Count) });
            content.Add(new JsonObject
            {
                ["type"] = "image",
                ["source"] = new JsonObject { ["type"] = "base64", ["media_type"] = $"image/{picture.Kind}", ["data"] = Convert.ToBase64String(bytes) },
            });
        }
        content.Add(new JsonObject { ["type"] = "text", ["text"] = $"<{kind}>\n{(string?)item["text"] ?? ""}\n</{kind}>\n\n{ScreenWords.Ask(kind)}" });
        return (content, sent);
    }

    /// <summary>Claude's answer, made to call record_check (or, for a model that won't be made to, left to choose).</summary>
    private async Task<JsonObject> AskAsync(string kind, JsonArray content, CancellationToken cancel)
    {
        JsonObject Request(bool auto) => new()
        {
            ["model"] = options.Value.Model,
            ["max_tokens"] = 4096,
            ["system"] = ScreenWords.System(kind),
            ["tools"] = new JsonArray(ScreenWords.Tool(kind)),
            ["tool_choice"] = auto ? new JsonObject { ["type"] = "auto" } : new JsonObject { ["type"] = "tool", ["name"] = ToolName },
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = content.DeepClone() }),
        };
        if (!autoChoice)
        {
            try
            {
                return await chat.SendAsync(Request(false), cancel);
            }
            catch (ClaudeChatException e) when (e.Status == 400 && e.Said.Contains("tool_choice", StringComparison.Ordinal))
            {
                autoChoice = true;
            }
        }
        return await chat.SendAsync(Request(true), cancel);
    }

    private async Task<string?> RecordAsync(long id, JsonObject input, JsonObject answer, List<Guid> sent, CancellationToken cancel)
    {
        var model = (string?)answer["model"] is { Length: > 0 } m ? m : options.Value.Model;
        var r = await db.ScalarAsync(Caller.Service, "select screen_record($1, $2, $3, $4)::text", [id, Db.Json(input.ToJsonString()), model, sent.ToArray()], cancel);
        return (string?)JsonNode.Parse(r ?? "null")?["verdict"];
    }

    private async Task FailedAsync(long id, string why, CancellationToken cancel) =>
        await db.ScalarAsync(Caller.Service, "select screen_failed($1, $2)::text", [id, why], cancel);

    /// <summary>Old checks go (the clock, daily): screen_prune().</summary>
    public async Task<long> PruneAsync() => long.TryParse(await db.ScalarAsync(Caller.Service, "select screen_prune()::text"), out var n) ? n : 0;
}
