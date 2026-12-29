using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Reviews &amp; advice and the New Car Showroom, our own team's side (migration 168; register section 122): every article
/// (GET /api/admin/articles?status=&amp;section=&amp;q=), one of them to work on (/api/admin/articles/{id}), a picture for one
/// (POST /api/admin/article-picture), and the actions: 'article-preview' { source } (what's typed, as it will look),
/// 'article-save' { article }, 'article-do' { id, do: publish | down | checked | delete, why }, 'article-starters' (the
/// guides that come with Tyrebiter, as drafts to read and publish), a publisher's feed ('article-feed-save' { feed },
/// 'article-feed-end' { id, why }, 'article-feed-read' { id }) and what the showroom's menu opens (GET /api/admin/new-cars;
/// 'new-cars-set' { show, name, url }).
/// </summary>
public static partial class AdminEndpoints
{
    private static void MapArticles(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/articles", ArticlesPage);
        app.MapGet("/api/admin/articles/{id:long}", ArticlePage);
        app.MapPost("/api/admin/article-picture", ArticlePicture).DisableAntiforgery();
        app.MapGet("/api/admin/new-cars", NewCarsPage);
    }

    /// <summary>The starter guides that aren't here yet: the button's there only while there are some to add.</summary>
    private static async Task<List<JsonObject>> StartersLeftAsync(Db db, CancellationToken cancel)
    {
        var have = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(slug), '[]'::jsonb)::text from articles", null, cancel) ?? "[]")!.AsArray().Select((x) => (string)x!).ToHashSet();
        return [.. Starters.Where((g) => !have.Contains((string)g["slug"]!))];
    }

    internal static async Task<IResult> ArticlesPage(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var (who, refused) = await GateAsync(ctx, db, "articles");
        if (refused is not null) return refused;
        string? Q(string k) => ctx.Request.Query[k].ToString() is { Length: > 0 and <= 80 } v ? v : null;
        var ask = new JsonObject { ["status"] = Q("status"), ["section"] = Q("section"), ["q"] = Q("q") }.ToJsonString();
        var page = JsonNode.Parse(await db.ScalarAsync(who!.Value, "select admin_articles($1::jsonb)::text", [Db.Json(ask)], ctx.RequestAborted) ?? "{}")!;
        page["starters"] = (await StartersLeftAsync(db, ctx.RequestAborted)).Count;
        return Answer((JsonObject)ReadingEndpoints.WithPictures(page, site.Value.PhotoBase)!);
    }

    internal static async Task<IResult> ArticlePage(HttpContext ctx, long id, Db db, IOptions<SiteOptions> site)
    {
        var (who, refused) = await GateAsync(ctx, db, "articles");
        if (refused is not null) return refused;
        try
        {
            return Answer(ArticleDoc(await db.ScalarAsync(who!.Value, "select admin_article($1::bigint)::text", [id], ctx.RequestAborted), site.Value.PhotoBase));
        }
        catch (Npgsql.PostgresException e) when (e.MessageText.StartsWith("article:", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = ErrorWords.Friendly(e.MessageText).Text }, statusCode: 404);
        }
    }

    internal static Task<IResult> NewCarsPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "new-cars", "select admin_new_cars()::text", []);

    /// <summary>One as our team works on it: its pictures with where they are, and its own picture's name kept beside it.</summary>
    private static JsonObject ArticleDoc(string? json, string photoBase)
    {
        var o = JsonNode.Parse(json ?? "{}")!.AsObject();
        if (o["picture"] is JsonObject p) o["picture_path"] = (string?)p["path"];
        return (JsonObject)ReadingEndpoints.WithPictures(o, photoBase)!;
    }

    /// <summary>POST /api/admin/article-picture (form data: file): kept for an article to use, drawn afresh.</summary>
    internal static async Task<IResult> ArticlePicture(HttpContext ctx, Db db, ArticlePictures pictures, IOptions<SiteOptions> site)
    {
        var (who, refused) = await GateAsync(ctx, db, "articles");
        if (refused is not null) return refused;
        if (await RefusedActionAsync(ctx, db, who!.Value, "article-picture", null) is { } notYours) return notYours;
        IFormFile? file = null;
        if (ctx.Request.HasFormContentType)
        {
            try { file = (await ctx.Request.ReadFormAsync(ctx.RequestAborted)).Files.GetFile("file"); }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException) { file = null; }
        }
        if (file is null || file.Length == 0) return Members.Fail(AdminActions.Word("articlePictureChoose"));
        if (file.Length > ArticlePictures.BytesMax) return Members.Fail(AdminActions.Word("articlePictureBig"));
        using var ms = new MemoryStream();
        await file.CopyToAsync(ms, ctx.RequestAborted);
        var raw = ms.ToArray();
        if (await pictures.KeepAsync(raw) is not { } kept) return Members.Fail(AdminActions.Word(pictures.Usable(raw) ? "articlePictureUnsaved" : "articlePictureNot"));
        await AuditAsync(ctx, db, who.Value.UserId, "article picture", $"article-picture:{(string)kept["path"]!}", new JsonObject { ["width"] = (int)kept["w"]!, ["height"] = (int)kept["h"]! }, "ok");
        return Answer(new JsonObject { ["ok"] = true, ["path"] = (string)kept["path"]!, ["w"] = (int)kept["w"]!, ["h"] = (int)kept["h"]!, ["url"] = $"{site.Value.PhotoBase}/{ArticlePictures.Folder}/{(string)kept["path"]!}" });
    }

    private static async Task<(int Status, JsonObject Answer)> ArticleActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        var services = ctx.RequestServices;
        var photoBase = services.GetRequiredService<IOptions<SiteOptions>>().Value.PhotoBase;
        var feeds = services.GetRequiredService<ArticleFeeds>();
        void Changed() => services.GetRequiredService<ReadingState>().Forget();
        async Task<JsonObject> Ask(string sql, params object?[] args) => JsonNode.Parse(await db.ScalarAsync(who, sql, args, cancel) ?? "{}")!.AsObject();
        long? Id(string key = "id") => b[key] is JsonValue v && v.TryGetValue<long>(out var n) ? n : null;
        switch (action)
        {
            case "article-preview":
            {
                var read = ArticleText.Typed(Js.String(b["source"] ?? ""));
                return Done(new JsonObject
                {
                    ["preview"] = new JsonObject { ["body"] = ReadingEndpoints.WithPictures(read.Blocks, photoBase), ["words"] = read.Words, ["problems"] = new JsonArray([.. read.Problems.Distinct().Select((p) => (JsonNode)JsonValue.Create(p))]) },
                });
            }
            case "article-save":
            {
                if (b["article"] is not JsonObject given) return Refuse(AdminActions.Word("articleId"));
                var p = (JsonObject)given.DeepClone();
                // what's typed is read here, never by whoever sent it: its blocks and its words are ours to make
                var read = ArticleText.Typed(p["source"] is JsonValue s ? Js.String(s) : "");
                p["body"] = read.Blocks;
                p["words"] = read.Words;
                if (read.Problems.Count > 0) return Refuse(read.Problems[0]);
                p["picture"] = p["picture"] is JsonObject pic && (string?)(pic["path"] as JsonValue) is { } path && ArticleText.PicturePath().IsMatch(path)
                    ? new JsonObject { ["path"] = path, ["w"] = pic["w"]?.DeepClone(), ["h"] = pic["h"]?.DeepClone(), ["alt"] = Cut(Js.Trim(Js.String(pic["alt"] ?? "")), 300), ["credit"] = Cut(Js.Trim(Js.String(pic["credit"] ?? "")), 120) is { Length: > 0 } by ? by : null } : null;
                var before = p["id"] is JsonValue had && had.TryGetValue<long>(out var old) ? await Ask("select admin_article($1::bigint)::text", old) : null;
                var saved = await Ask("select admin_article_save($1::jsonb)::text", Db.Json(p.ToJsonString()));
                if (before is not null) await feeds.TidyAsync(ArticleFeeds.Paths(before), cancel);
                Changed();
                return Done(new JsonObject { ["article"] = ArticleDoc(saved.ToJsonString(), photoBase), ["note"] = AdminActions.Word("articleSaved") });
            }
            case "article-do":
            {
                if (Id() is not { } id) return Refuse(AdminActions.Word("articleId"));
                var what = Js.String(b["do"] ?? "");
                var saved = await Ask("select admin_article_do($1::bigint, $2, $3)::text", id, what, b.Text("why"));
                Changed();
                if (saved["deleted"] is not null) { await feeds.TidyAsync(ArticleFeeds.Paths(saved), cancel); return Done(new JsonObject { ["deleted"] = id, ["note"] = AdminActions.Word("articleDeleted") }); }
                return Done(new JsonObject { ["article"] = ArticleDoc(saved.ToJsonString(), photoBase), ["note"] = AdminActions.Word(what switch { "publish" => "articlePublished", "down" => "articleDown", _ => "articleChecked" }) });
            }
            case "article-starters":
            {
                var added = 0;
                foreach (var guide in await StartersLeftAsync(db, cancel))
                {
                    await db.ScalarAsync(who, "select admin_article_save($1::jsonb)::text", [Db.Json(guide.ToJsonString())], cancel);
                    added++;
                }
                return Done(new JsonObject { ["added"] = added, ["note"] = AdminActions.StartersNote(added) });
            }
            case "article-feed-save":
            {
                if (b["feed"] is not JsonObject feed) return Refuse(AdminActions.Word("articleFeed"));
                var saved = await Ask("select admin_article_feed_save($1::jsonb)::text", Db.Json(feed.ToJsonString()));
                Changed();
                return Done(new JsonObject { ["feed"] = saved, ["note"] = AdminActions.Word("feedSaved") });
            }
            case "article-feed-end":
            {
                if (Id() is not { } id) return Refuse(AdminActions.Word("articleFeed"));
                var ended = await Ask("select admin_article_feed_end($1::bigint, $2)::text", id, b.Text("why"));
                await feeds.TidyAsync([.. (ended["pictures"] as JsonArray ?? []).Select((x) => (string)x!)], cancel);
                Changed();
                return Done(new JsonObject { ["down"] = ended["down"]?.DeepClone(), ["note"] = AdminActions.FeedEndedNote((int?)ended["down"] ?? 0) });
            }
            case "article-feed-read":
            {
                if (Id() is not { } id) return Refuse(AdminActions.Word("articleFeed"));
                if (await db.ScalarAsync(Caller.Service, "update article_feeds set read_at = null where id = $1::bigint and running returning id::text", [id], cancel) is null) return Refuse(AdminActions.Word("feedNotRunning"));
                var n = await feeds.RunAsync(DateTimeOffset.UtcNow, TimeSpan.FromSeconds(25), cancel);
                var problem = await db.ScalarAsync(Caller.Service, "select problem from article_feeds where id = $1::bigint", [id], cancel);
                return Done(new JsonObject { ["read"] = n, ["problem"] = problem, ["note"] = problem ?? AdminActions.FeedReadNote(n) });
            }
            default: // new-cars-set
            {
                var saved = await Ask("select admin_new_cars_set($1::jsonb)::text", Db.Json(new JsonObject { ["show"] = b.Text("show"), ["name"] = b.Text("name"), ["url"] = b.Text("url") }.ToJsonString()));
                Changed();
                return Done(new JsonObject { ["newCars"] = saved, ["note"] = AdminActions.Word("newCarsSaved") });
            }
        }
    }

    private static string Cut(string s, int max) => s.Length > max ? s[..max] : s;

    /// <summary>
    /// The guides that come with Tyrebiter (Guides/*.md: what's between the lines of dashes, then the guide as it's typed),
    /// each as a draft: nobody sees one until one of us has read it and put it up.
    /// </summary>
    internal static readonly List<JsonObject> Starters = LoadStarters();

    private static List<JsonObject> LoadStarters()
    {
        var all = new List<JsonObject>();
        var here = Assembly.GetExecutingAssembly();
        foreach (var name in here.GetManifestResourceNames().Where((n) => n.StartsWith("guides/", StringComparison.Ordinal)).Order(StringComparer.Ordinal))
        {
            using var reader = new StreamReader(here.GetManifestResourceStream(name)!);
            var parts = reader.ReadToEnd().Replace("\r\n", "\n").Split("\n---\n", 2);
            var head = parts[0].TrimStart('-', '\n').Split('\n').Select((l) => l.Split(':', 2)).Where((l) => l.Length == 2).ToDictionary((l) => l[0].Trim(), (l) => l[1].Trim());
            var source = parts[1].Trim();
            var read = ArticleText.Typed(source);
            if (read.Problems.Count > 0) throw new InvalidOperationException($"{name}: {read.Problems[0]}");
            all.Add(new JsonObject
            {
                ["slug"] = head["slug"], ["section"] = head["section"], ["topic"] = head["topic"], ["title"] = head["title"], ["standfirst"] = head["standfirst"], ["source"] = source,
                ["body"] = read.Blocks, ["words"] = read.Words, ["author"] = "The Tyrebiter team", ["money"] = "none", ["checked_on"] = head["checked"],
            });
        }
        return all;
    }
}
