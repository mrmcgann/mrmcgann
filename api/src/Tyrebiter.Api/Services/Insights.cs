using System.Text;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Claude's few sentences on the week for the weekly briefing (null when it can't: no key, or no answer).</summary>
public interface ISummaryWriter
{
    Task<string?> WriteAsync(string prompt, CancellationToken cancel = default);
}

public sealed class NoSummary : ISummaryWriter
{
    public Task<string?> WriteAsync(string prompt, CancellationToken cancel = default) => Task.FromResult<string?>(null);
}

/// <summary>Anthropic's Messages API (Anthropic__ApiKey; the model is Insights__AiModel), as the website asks it.</summary>
public sealed class AnthropicSummary(HttpClient http, string apiKey, string model) : ISummaryWriter
{
    public const string DefaultModel = "claude-haiku-5-5";

    public async Task<string?> WriteAsync(string prompt, CancellationToken cancel = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(25));
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.anthropic.com/v1/messages");
            req.Headers.Add("x-api-key", apiKey);
            req.Headers.Add("anthropic-version", "2023-06-01");
            req.Content = new StringContent(new JsonObject
            {
                ["model"] = model, ["max_tokens"] = 1000, ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = prompt }),
            }.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await http.SendAsync(req, cts.Token);
            if (!res.IsSuccessStatusCode) return null;
            var j = JsonNode.Parse(await res.Content.ReadAsStringAsync(cts.Token));
            var text = Js.Trim(string.Concat((j?["content"] as JsonArray ?? []).OfType<JsonObject>()
                .Where((b) => (string?)b["type"] == "text").Select((b) => b["text"] is { } t ? Js.String(t) : "")));
            return text.Length > 0 ? text : null;
        }
        catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            return null;
        }
    }
}

/// <summary>
/// The insights engine (src/lib/insights.ts): every morning it compares the last 7 days with the 4 weeks before, looks at
/// what's waiting on the team, and keeps what it noticed (Admin → Insights), each with what to do; the briefing email goes
/// to admins on the days set there. The rules and their words are the website's (InsightWords.cs); this reads what they
/// need, in the same ranges, and keeps what they say.
/// </summary>
public sealed class Insights(Db db, ISummaryWriter summary, ILogger<Insights> log)
{
    private async Task<JsonNode?> JsonAsync(string sql, IEnumerable<object?>? args = null, CancellationToken cancel = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, cancel) ?? "null");

    /// <summary>loadTotals(): the metric store's totals over a range of Brisbane days (metrics_totals()).</summary>
    public async Task<Totals> LoadTotalsAsync(string from, string to, CancellationToken cancel = default) =>
        Totals.From(await JsonAsync("select metrics_totals($1::date, $2::date)::text", [from, to], cancel));

    private static double Count(JsonNode? n) => Js.Number(n);

    private async Task<List<Insight>> OpsAsync(DateTimeOffset now, CancellationToken cancel)
    {
        var o = await JsonAsync("""
            select jsonb_build_object(
              'overdue', (select coalesce(jsonb_agg(x.balance_due), '[]') from (select balance_due from invoices where status = 'deposit_paid' and due_at < $1 limit 1000) x),
              'failed', (select count(*) from invoices where status = 'payment_failed'),
              'appraisals', (select count(*) from appraisals where status = 'new' and created_at < $1 - interval '24 hours'),
              'questions', (select count(*) from lot_questions where status = 'open' and created_at < $1 - interval '12 hours'),
              'transfers', (select count(*) from ownership_transfers where status = 'submitted' and submitted_at < $1 - interval '24 hours'),
              'payouts', (select coalesce(jsonb_agg(x.net_amount), '[]') from (select net_amount from seller_payouts where status = 'ready' limit 1000) x),
              'claims', (select count(*) from claims where status = 'open'),
              'referrals', (select count(*) from lots where status in ('referred', 'offers') and decision_by < $1 + interval '12 hours'),
              'sent', (select count(*) from outbox where status = 'sent' and created_at >= $1 - interval '24 hours'),
              'bad', (select count(*) from outbox where status = 'failed' and created_at >= $1 - interval '24 hours'),
              'ending', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title) order by e.ends_at, e.id), '[]') from
                          (select id, title, ends_at from lots where status = 'live' and bid_count = 0 and ends_at < $1 + interval '48 hours' order by ends_at limit 50) e),
              'passedLeft', (select count(*) from (select id from lots where status = 'passed' and ends_at >= $1 - interval '14 days' limit 200) p
                              where not exists (select 1 from lots r where r.relisted_from = p.id)))::text
            """, [now], cancel) as JsonObject ?? [];
        var ending = (o["ending"] as JsonArray ?? []).OfType<JsonObject>().Select((e) => ((long)Js.Number(e["id"]), Js.String(e["title"]))).ToList();
        var views = new Dictionary<string, double>(StringComparer.Ordinal);
        if (ending.Count > 0)
        {
            var v = await JsonAsync("select coalesce(jsonb_object_agg(x.lot_id::text, x.views), '{}')::text from lot_recent_views($1, 7) x", [ending.Select((e) => e.Item1).ToArray()], cancel);
            foreach (var (k, n) in v as JsonObject ?? []) views[k] = Js.Number(n);
        }
        static List<double> Nums(JsonNode? a) => (a as JsonArray ?? []).Select(Js.Number).ToList();
        return InsightWords.OpsWords(new OpsFacts(Nums(o["overdue"]), Count(o["failed"]), Count(o["appraisals"]), Count(o["questions"]), Count(o["transfers"]), Nums(o["payouts"]),
            Count(o["claims"]), Count(o["referrals"]), Count(o["sent"]), Count(o["bad"]), ending, views, Count(o["passedLeft"])));
    }

    /// <summary>The marketplace's waiting work, as the database counts it (market_ops_facts(), migration 62).</summary>
    private async Task<List<Insight>> MarketOpsAsync(DateTimeOffset now, CancellationToken cancel)
    {
        var o = await JsonAsync("select market_ops_facts($1)::text", [now], cancel) as JsonObject ?? [];
        var ending = (o["ending"] as JsonArray ?? []).OfType<JsonObject>().Select((e) => ((long)Js.Number(e["id"]), Js.String(e["title"]))).ToList();
        var views = new Dictionary<string, double>(StringComparer.Ordinal);
        if (ending.Count > 0)
        {
            var v = await JsonAsync("select coalesce(jsonb_object_agg(x.lot_id::text, x.views), '{}')::text from lot_recent_views($1, 7) x", [ending.Select((e) => e.Item1).ToArray()], cancel);
            foreach (var (k, n) in v as JsonObject ?? []) views[k] = Js.Number(n);
        }
        return InsightWords.MarketOpsWords(new MarketOpsFacts((o["cashouts"] as JsonArray ?? []).Select(Js.Number).ToList(), Count(o["topups"]), Count(o["problems"]),
            Count(o["problemsWaiting"]), Count(o["reports"]), Count(o["feedback"]), Count(o["feedbackDue"]), Count(o["stores"]), Count(o["licences"]), Count(o["messages"]),
            Count(o["sent"]), Count(o["bad"]), ending, views));
    }

    /// <summary>Whether the site runs as the marketplace (the insights speak its words).</summary>
    private async Task<bool> MarketAsync(CancellationToken cancel) =>
        await db.ScalarAsync(Caller.Service, "select platform_mode()::text", ct: cancel) == "true";

    private async Task<List<Insight>> GrowthAsync(DateTimeOffset now, Totals month, Totals week, bool market, CancellationToken cancel)
    {
        var zero = (await JsonAsync("select search_terms_top($1::date, $2::date, 'search_terms_zero', 10)::text",
            [Metrics.BrisbaneDay(-30, now), Metrics.BrisbaneDay(0, now)], cancel) as JsonArray ?? []).OfType<JsonArray>()
            .Select((t) => (t[0] is { } q ? Js.String(q) : "", Js.Number(t[1]))).ToList();
        var gap = (await JsonAsync("select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text from reserve_gap(30) x", cancel: cancel) as JsonArray ?? []).OfType<JsonObject>()
            .Select((r) => new ReserveGap(Js.Number(r["lots"]), Js.Number(r["avg_gap"]), r["category"] is { } c ? Js.String(c) : "")).ToList();
        return InsightWords.GrowthWords(month, week, zero, gap, market);
    }

    private async Task<List<Insight>> SeoAsync(CancellationToken cancel)
    {
        var o = await JsonAsync("""
            select jsonb_build_object(
              'act', (select count(*) from seo_issues where resolved_at is null and severity = 'act'),
              'watch', (select count(*) from seo_issues where resolved_at is null and severity = 'watch'),
              'opp', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from seo_opportunities(28, 20) x))::text
            """, cancel: cancel) as JsonObject ?? [];
        var opp = (o["opp"] as JsonArray ?? []).OfType<JsonObject>().Select((x) => new SeoOpportunity(Js.String(x["query"]), Js.String(x["page"]), Js.Number(x["impressions"]),
            Js.Number(x["clicks"]), Js.Number(x["position"]), Js.Number(x["ctr"]))).ToList();
        return InsightWords.SeoWords(Count(o["act"]), Count(o["watch"]), opp);
    }

    /// <summary>runInsights(): every rule, today's insights kept (those done or dismissed in the last 7 days stay quiet).</summary>
    public async Task<List<Insight>> RunAsync(DateTimeOffset now, CancellationToken cancel = default)
    {
        await db.ScalarAsync(Caller.Service, "select refresh_metrics(0)::text", ct: cancel);
        var today = Metrics.BrisbaneDay(0, now);
        var week = await LoadTotalsAsync(Metrics.BrisbaneDay(-7, now), Metrics.BrisbaneDay(-1, now), cancel);
        var @base = await LoadTotalsAsync(Metrics.BrisbaneDay(-35, now), Metrics.BrisbaneDay(-8, now), cancel);
        var month = await LoadTotalsAsync(Metrics.BrisbaneDay(-30, now), today, cancel);
        var market = await MarketAsync(cancel);
        // each group on its own: one that can't be read leaves the others standing
        async Task<List<Insight>> Settled(string name, Func<Task<List<Insight>>> rules)
        {
            try
            {
                return await rules();
            }
            catch (NpgsqlException e)
            {
                log.LogWarning(e, "The {Name} insights couldn't be read", name);
                return [];
            }
        }
        var all = new List<Insight>();
        all.AddRange(await Settled("team", () => market ? MarketOpsAsync(now, cancel) : OpsAsync(now, cancel)));
        all.AddRange(InsightWords.MoverInsights(week, @base, market));
        all.AddRange(await Settled("growth", () => GrowthAsync(now, month, week, market, cancel)));
        all.AddRange(await Settled("SEO", () => SeoAsync(cancel)));
        var quiet = (await JsonAsync("select coalesce(jsonb_agg(key), '[]')::text from insights where status in ('done', 'dismissed') and day >= $1::date",
            [Metrics.BrisbaneDay(-7, now)], cancel) as JsonArray ?? []).Select((k) => Js.String(k)).ToHashSet(StringComparer.Ordinal);
        var fresh = all.Where((i) => !quiet.Contains(i.Key)).ToList();
        await db.ScalarAsync(Caller.Service, "delete from insights where day = $1::date and status = 'open' and area <> 'Summary'", [today], cancel);
        if (fresh.Count > 0)
        {
            await db.ScalarAsync(Caller.Service, """
                insert into insights (key, day, severity, area, title, body, action, link, data)
                select x.key, $2::date, x.severity, x.area, x.title, x.body, nullif(x.action, ''), nullif(x.link, ''), coalesce(x.data, '{}'::jsonb)
                  from jsonb_to_recordset($1::jsonb) as x(key text, severity text, area text, title text, body text, action text, link text, data jsonb)
                on conflict (key, day) do nothing
                """, [Db.Json(SeoEngine.Clean(new JsonArray([.. fresh.Select((i) => (JsonNode)i.ToJson())])).ToJsonString()), today], cancel);
        }
        return fresh;
    }

    /// <summary>sendBriefing(): the daily or weekly briefing to every admin (the clock decides when; a manual send any time).</summary>
    public async Task<(int Queued, int Insights)> SendBriefingAsync(string kind, DateTimeOffset now, bool force = true, CancellationToken cancel = default)
    {
        var insights = await RunAsync(now, cancel);
        var days = kind == "daily" ? 1 : 7;
        var cur = await LoadTotalsAsync(Metrics.BrisbaneDay(-days, now), Metrics.BrisbaneDay(-1, now), cancel);
        var @base = await LoadTotalsAsync(Metrics.BrisbaneDay(-35, now), Metrics.BrisbaneDay(-8, now), cancel);
        var market = await MarketAsync(cancel);
        var lines = InsightWords.HeadlineLines(cur, @base, days, 4, market);
        var sorted = InsightWords.BySeverity(insights);
        var ai = kind == "weekly" ? await summary.WriteAsync(InsightWords.SummaryPrompt(lines, sorted, market), cancel) : null;
        if (ai is not null)
        {
            await db.ScalarAsync(Caller.Service, """
                insert into insights (key, day, severity, area, title, body, data) values ('summary', $1::date, 'info', 'Summary', 'This week in a paragraph', $2, '{}'::jsonb)
                on conflict (key, day) do update set severity = excluded.severity, area = excluded.area, title = excluded.title, body = excluded.body, data = excluded.data
                """, [Metrics.BrisbaneDay(0, now), Js.WellFormed(ai)], cancel);
        }
        var body = Js.WellFormed(InsightWords.BriefingBody(kind, lines, sorted, ai));
        var title = InsightWords.BriefingTitle(kind, lines);
        var tag = $"briefing:{kind}:{Metrics.BrisbaneDay(0, now)}{(force ? $":{now.ToUnixTimeMilliseconds()}" : "")}";
        var admins = (await JsonAsync("select coalesce(jsonb_agg(id), '[]')::text from (select id from profiles where role = 'admin' order by id limit 50) a", cancel: cancel) as JsonArray ?? [])
            .Select((a) => Js.String(a)).ToList();
        foreach (var a in admins)
        {
            await db.ScalarAsync(Caller.Service, "select queue_notice($1::uuid, 'insights', $2, $3, '/admin/insights', $4, '{}'::jsonb, null)::text",
                [a, title, body, $"{tag}:{a}"], cancel);
        }
        return (admins.Count, insights.Count);
    }

    /// <summary>The briefings due this minute (settings "insights": hour, weekly on a weekday unless off, daily if on).</summary>
    public static IEnumerable<string> BriefingsDue(JsonObject? cfg, DateTimeOffset brisbaneNow)
    {
        cfg ??= [];
        foreach (var kind in new[] { "weekly", "daily" })
        {
            var on = kind == "daily" ? Js.Truthy(cfg["daily"]) : !(cfg["weekly"] is JsonValue w && w.GetValueKind() == System.Text.Json.JsonValueKind.False);
            var weekday = cfg["weekday"] is { } wd ? Js.Number(wd) : 1;
            var dayOk = kind == "daily" || (int)brisbaneNow.DayOfWeek == weekday;
            if (on && dayOk) yield return kind;
        }
    }

    /// <summary>The hour the briefings go: Number(insights.hour ?? 7) (NaN, from text that isn't a number, is never due).</summary>
    public static double BriefingHour(JsonObject? cfg) => cfg?["hour"] is { } h ? Js.Number(h) : 7;
}
