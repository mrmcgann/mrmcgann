using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Live chat (migration 137; register section 86): our team reads a chat only once someone in it has reported it (the
/// queue's kind 'chat', trust and safety's). GET /api/admin/chats/{id} (admin_chat(): the chat as it was written, who's
/// in it, the reports and how each was dealt with; refused unless a report on it waits, or was dealt with in the last 90
/// days) and the action 'chat' { chatId, do: "fine" | "close", note } (admin_chat_close(): every report waiting closes,
/// and for "close" the chat ends, both sides seeing that Tyrebiter ended it). As the admin, so the database checks too;
/// the chat is the admin log's target.
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapChats(IEndpointRouteBuilder app) => app.MapGet("/api/admin/chats/{id:long}", ChatPage);

    /// <summary>GET /api/admin/chats/{id}: one reported chat, or 404 in its words.</summary>
    internal static async Task<IResult> ChatPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "chats");
        if (refused is not null) return refused;
        if (await Security.OurTeam.LookAsync(ctx, db, who!.Value, "people", null, $"chats/{id}") is { } enough) return enough;
        try
        {
            return Edge.Json(await db.ScalarAsync(who.Value, "select admin_chat($1::bigint)::text", [id], ctx.RequestAborted) ?? "null");
        }
        catch (Npgsql.PostgresException e) when (e.MessageText.StartsWith("live_chat:", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = ErrorWords.Friendly(e.MessageText).Text }, statusCode: 404);
        }
    }

    /// <summary>'chat': a reported chat dealt with, saying what was checked or why it ends.</summary>
    private static async Task<(int Status, JsonObject Answer)> ChatActionAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        if (Js.Id(b.Number("chatId")) is not { } chat || chat <= 0) return Refuse(AdminActions.Word("chatItem"), 404);
        var step = b.Text("do");
        if (step is not ("fine" or "close")) return Refuse(AdminActions.Word("chatDo"));
        var json = await db.ScalarAsync(who, "select admin_chat_close($1::bigint, $2::text, $3::text)::text",
            [chat, step, AskWords.CutText(Or(b, "note"), 300)], ctx.RequestAborted);
        return Done(new JsonObject { ["chat"] = JsonNode.Parse(json ?? "null"), ["note"] = AdminActions.Word(step == "close" ? "chatClosed" : "chatFine") });
    }
}
