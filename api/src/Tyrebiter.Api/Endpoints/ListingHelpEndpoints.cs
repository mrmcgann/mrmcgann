using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>The model a listing's description is written with (Anthropic__DescribeModel): Haiku by default, the quickest.</summary>
public sealed class DescribeOptions
{
    public string Model { get; set; } = "claude-haiku-5-5";
}

/// <summary>
/// Help writing a listing (register section 92), the way the reference site does it in Start a listing. POST
/// /api/listings/describe { form, tags, notes }: the reference site's AI description tool. The seller picks what's true about
/// it (Describe.TagsFor, the panel's tags), adds notes if they like, and Claude writes a description from that and the
/// listing's details as their form has them (Describe.Ask: never who they are, where it is or what it costs), forced to
/// answer with its tool; it's tidied (Describe.Clean) and checked as List an item checks a description (too short,
/// contact details, a business's buyers' rights), written once more when it isn't right, and handed back for them to
/// check and change: nothing is kept or saved. Signed in only: a member 10 times an hour and 30 a day, the whole site
/// 3,000 a day (each is a call to Claude). Off without Claude's key, or with the settings' describe.on false (none: on).
/// POST /api/listings/price-guide { id, form }: the reference site's price suggestions and Motors price guide: price_guide() (migration
/// 143) for the form's details, with the searches to look at similar listings for sale and closed; 120 an hour.
/// POST /api/listings/category { title } (register section 105): the categories a listing's title could go in, the
/// likeliest first, with its year, make and model (Reader.ReadTitle), asked as the seller types it. They choose one, or
/// pick from the whole list; the title is read and never kept, and it's rules, not Claude.
/// </summary>
public static class ListingHelpEndpoints
{
    public static void MapListingHelpEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/listings/describe", Write).RequireRateLimiting("member");
        app.MapPost("/api/listings/price-guide", Guide).RequireRateLimiting("member");
        // (asked as they type, so it never uses up what saving their listing is allowed)
        app.MapPost("/api/listings/category", (Delegate)Category).RequireRateLimiting("poll");
    }

    // a model that won't be made to call the tool (it answers 400 about tool_choice) is asked leaving it to choose, from
    // then on, as the photo search and the automatic checks do
    private static volatile bool autoChoice;

    /// <summary>Whether a description can be written: Claude's key is set, and the settings don't switch it off.</summary>
    internal static async Task<bool> ReadyAsync(IClaudeChat chat, Settings settings) =>
        chat.Ready && ((await settings.GetAsync("describe"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False);

    private static IResult Fail(string key, int status) => Members.Fail(Describe.Said(key), status);

    internal static async Task<IResult> Write(HttpContext ctx, Db db, Limits limits, IClaudeChat chat, Settings settings, IOptions<DescribeOptions> options,
        ILoggerFactory logs)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await ReadyAsync(chat, settings)) return Fail("off", 503);
        var f = ListItem.Form.From(b["form"]);
        List<JsonNode?> keys = b["tags"] is JsonArray picked ? [.. picked] : [];
        var notes = b["notes"] is { } n ? Js.String(n) : "";
        if (Describe.Problem(f, keys, notes) is { } problem) return Fail(problem, 400);
        var max = Describe.Limits;
        var user = who.UserId!.Value;
        // each description is a call to Claude: a member's in an hour and a day, and the whole site's in a day
        if (!await limits.AllowAsync($"describe:{user}", max.Hour, 3600)) return Fail("hour", 429);
        if (!await limits.AllowAsync($"describe-day:{user}", max.Day, 86400)) return Fail("day", 429);
        if (!await limits.AllowAsync("describe-site", max.Site, 86400, costs: true)) return Fail("busy", 503);
        // a business's buyers' rights stand in its description too (migration 112), as List an item checks
        var business = await db.ScalarAsync(Caller.Service, "select (membership = 'business')::text from profiles where id = $1", [user]) == "true";
        var ask = Describe.Ask(f, Describe.TagLabels(f.S("category"), keys) ?? [], notes, f.S("description"));

        string? written = null;
        string? why = null;
        using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted))
        {
            cts.CancelAfter(TimeSpan.FromSeconds(max.Seconds));
            try
            {
                // once, and once more when it broke one of List an item's rules (saying which)
                for (var turn = 0; turn < 2 && written is null; turn++)
                {
                    var answer = await AskAsync(chat, options.Value.Model, why is null ? ask : $"{ask}\n\n{Describe.Again(why)}", cts.Token);
                    var call = (answer["content"] as JsonArray ?? []).OfType<JsonObject>()
                        .FirstOrDefault((x) => (string?)x["type"] == "tool_use" && (string?)x["name"] == Describe.ToolName);
                    var draft = Describe.Clean(call?["input"]?["description"]);
                    why = Describe.DraftProblem(draft, business);
                    if (why is null) written = draft;
                }
            }
            catch (ClaudeChatException e)
            {
                Report(logs, e.Message);
                return Fail("failed", 503);
            }
            catch (OperationCanceledException) when (!ctx.RequestAborted.IsCancellationRequested)
            {
                Report(logs, $"Claude took more than {max.Seconds} seconds");
                return Fail("failed", 503);
            }
        }
        if (written is null)
        {
            Report(logs, $"two descriptions broke List an item's rules ({why})");
            return Fail("failed", 503);
        }
        return Edge.Json(new JsonObject { ["ok"] = true, ["description"] = written }.ToJsonString());
    }

    /// <summary>Claude's answer: the details, made to call write_description (or, for a model that won't be made to, left to choose).</summary>
    private static async Task<JsonObject> AskAsync(IClaudeChat chat, string model, string ask, CancellationToken cancel)
    {
        JsonObject Request(bool auto) => new()
        {
            ["model"] = model,
            ["max_tokens"] = Describe.Limits.Tokens,
            ["system"] = Describe.System,
            ["tools"] = new JsonArray(Describe.Tool),
            ["tool_choice"] = auto ? new JsonObject { ["type"] = "auto" } : new JsonObject { ["type"] = "tool", ["name"] = Describe.ToolName },
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = ask }),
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

    /// <summary>A description Claude couldn't write goes to Site health's errors (never what was sent: it was never kept).</summary>
    private static void Report(ILoggerFactory logs, string why)
    {
        logs.CreateLogger("Describe").LogWarning("A listing's description couldn't be written: {Why}", why);
        ErrorReports.Later(new ErrorReport("server", "Describe", $"A listing's description couldn't be written: {why}", null, "/api/listings/describe"));
    }

    /// <summary>
    /// The price guide for the form's details (price_guide(), migration 143), as the member, with the searches to look at
    /// similar listings: a vehicle's category, make and model; a part's category, kind and its title's words.
    /// </summary>
    internal static async Task<IResult> Guide(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"price-guide:{who.UserId}", PriceGuideWords.Limits.Hour, 3600)) return Members.Fail(PriceGuideWords.Said("many"), 429);
        var f = ListItem.Form.From(b["form"]);
        var facts = new JsonObject
        {
            ["id"] = b["id"] is JsonValue id ? Js.String(id) : null,
            ["category"] = f.S("category"), ["kind"] = f.S("kind"), ["make"] = f.S("make"), ["model"] = f.S("model"),
            ["year"] = f.S("year"), ["odometer"] = f.S("odometer"), ["title"] = f.S("title"),
        };
        var guide = JsonNode.Parse(await db.ScalarAsync(who, "select price_guide($1::jsonb)::text", [facts.ToJsonString()]) ?? "null") as JsonObject
            ?? new JsonObject { ["why"] = "category" };
        if (guide["why"] is null && guide.ContainsKey("how"))
        {
            List<KeyValuePair<string, string?>> pairs = [new("cat", f.S("category"))];
            if (guide["parts"] is JsonValue p && p.GetValueKind() == JsonValueKind.True)
            {
                pairs.Add(new("type", f.S("kind")));
                pairs.Add(new("q", string.Join(" ", (guide["words"] as JsonArray ?? []).Select((w) => w is null ? "" : Js.String(w)))));
            }
            else
            {
                pairs.Add(new("make", Js.Trim(f.S("make"))));
                pairs.Add(new("model", Js.Trim(f.S("model"))));
            }
            var search = SearchFilters.Clean(pairs);
            guide["search"] = SearchFilters.Href(search);
            search["view"] = "closed";
            guide["closed"] = SearchFilters.Href(search);
        }
        guide.Remove("words");
        return Edge.Json(guide.ToJsonString());
    }

    internal static async Task<IResult> Category(HttpContext ctx)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is null) return Members.SignInFirst();
        var read = Reader.ReadTitle(b["title"] is { } title ? Js.String(title) : "");
        return Edge.Json(new JsonObject
        {
            ["ideas"] = new JsonArray([.. read.Ideas.Select((x) => (JsonNode?)new JsonObject { ["category"] = x.Category, ["kind"] = x.Kind })]),
            ["year"] = read.Year, ["make"] = read.Make, ["model"] = read.Model,
        }.ToJsonString());
    }
}
