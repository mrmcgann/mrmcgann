import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { CreatorLink } from "@/components/creators/CreatorLink";
import { formatAbn } from "@/lib/abn";
import { money } from "@/lib/format";
import { env } from "@/lib/env";
import { lineLabel, monthKey, monthLabel, payByLabel, prevMonth, STATUS_WORDS, type CreatorLine } from "@/lib/creators";
import { CreatorForm, type CreatorRow } from "./CreatorForm";
import { AdjustForm, MemberForm } from "./Tools";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { CREATORS_PAGE, staffDay } from "@/lib/staffWords";

export const dynamic = "force-dynamic";

type Due = { creator_id: string; code: string; name: string; email: string | null; abn: string | null; gst_registered: boolean; lines: number;
  amount: number; gst: number; withheld: number; to_pay: number; below_minimum: boolean; through_month: string };
type Overview = { creator_id: string; joined: number; joined_30d: number; pending: number; unpaid: number; paid: number; last_joined: string | null };
const dateOf = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Brisbane" }) : "");

// Creators (the creator agreement; migration 42): who promotes the auction, the members counted for each, what they've
// earned (half our buyer's premium on trucks those members buy, once each sale is complete) and paying them by the 15th.
export default async function Creators({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  await requireAdmin();
  const { c } = await searchParams;
  const db = supabaseAdmin();
  const [{ data: rows }, { data: dueRows }, { data: ov }, { data: set }, { data: sell }] = await Promise.all([
    db.from("creators").select("*").order("created_at", { ascending: false }).limit(2000),
    db.rpc("creator_payments_due"),
    db.rpc("creator_overview"),
    db.from("settings").select("value").eq("key", "creators").maybeSingle(),
    db.from("settings").select("value").eq("key", "selling").maybeSingle(),
  ]);
  // the marketplace: what creators earn isn't set yet, so nothing is earned for now (CREATORS_PAGE, both websites)
  const market = isMarketplace(sell?.value as SellingSettings);
  const cw = CREATORS_PAGE;
  const min = Number((set?.value as { min_payout?: number } | null)?.min_payout ?? 50);
  const creators = (rows || []) as CreatorRow[];
  const due = (dueRows || []) as Due[];
  const stats = new Map(((ov || []) as Overview[]).map((o) => [o.creator_id, o]));
  const lastMonth = prevMonth(monthKey(new Date()));
  const one = c && /^[0-9a-f-]{36}$/i.test(c) ? creators.find((x) => x.id === c) || null : null;
  const active = creators.filter((x) => x.status === "active").length;

  return (
    <>
      <h1 className="d2">{cw.heading}</h1>
      {market ? <>
        <p className="lede" style={{ margin: 0, fontSize: 18 }}>{cw.lede}</p>
        <div className="notice" data-testid="creators-earnings">{cw.earnings}</div>
      </> : <p className="lede" style={{ margin: 0, fontSize: 18 }}>People who promote the auction under the creator agreement. Each gets a link and a code; a member whose first creator link was theirs, or who typed their code when they joined, counts for them, and every truck that member buys earns the creator their share of our buyer&apos;s premium (before GST and transport) once the sale is complete. We pay by the 15th of the next month.</p>}

      {one ? <CreatorDetail creator={one} stats={stats.get(one.id)} market={market} /> : null}

      {(!market || due.length > 0) && <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="creators-due">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>To pay by {payByLabel(lastMonth)}</h2>
        <p className="hint" style={{ margin: 0 }}>Everything earned up to the end of {monthLabel(lastMonth)}. Pay each one from the business account, then mark it paid with the bank&apos;s reference: their statement shows it. Under {money(min)} rolls over (clause 8.4). Where we withhold for the ATO (no ABN), pay the withheld amount to the ATO and give the creator the ATO&apos;s payment summary for it.</p>
        {due.map((d) => (
          <div key={d.creator_id} className="vw-row">
            <span><b>{d.name}</b> <span className="muted">/c/{d.code}{d.abn ? ` · ABN ${formatAbn(d.abn)}` : " · no ABN"}{d.gst_registered ? " · GST" : ""}</span><br />
              <span className="muted">{d.lines} line{d.lines === 1 ? "" : "s"} · {money(d.amount, true)}{Number(d.gst) ? ` + GST ${money(d.gst, true)}` : ""}{Number(d.withheld) ? ` · withhold ${money(d.withheld, true)} for the ATO` : ""}</span></span>
            <b>{money(d.to_pay, true)}</b>
            {d.below_minimum ? <span className="muted">Under the minimum: rolls over</span>
              : <AdminAction action="creator-pay" payload={{ creatorId: d.creator_id }} label="Mark paid" tone="blue" input={{ name: "ref", placeholder: "Bank reference" }} />}
          </div>
        ))}
        {!due.length && <span className="muted">Nothing owed for the months that have ended.</span>}
      </div>}

      <CreatorForm creator={null} market={market} />

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="creators-list">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>All creators ({active} active{creators.length > active ? `, ${creators.length - active} ended` : ""})</h2>
        {creators.map((x) => {
          const s = stats.get(x.id);
          return (
            <div key={x.id} className="vw-row">
              <span><b>{x.name}</b>{x.status !== "active" && <span className="tag" style={{ marginLeft: 8, background: "var(--panel)" }}>Ended</span>} <span className="muted">/c/{x.code}{x.handle ? ` · ${x.handle}` : ""}{x.user_id ? "" : " · no account linked"}</span><br />
                <span className="muted">{market ? `${cw.joined(s?.joined || 0, s?.joined_30d || 0)}${s && (s.pending || s.unpaid || s.paid) ? cw.money(money(s.pending), money(s.unpaid), money(s.paid)) : ""}`
                  : <>{s?.joined || 0} joined{s?.joined_30d ? ` (${s.joined_30d} in 30 days)` : ""} · waiting {money(s?.pending || 0)} · owed {money(s?.unpaid || 0)} · paid {money(s?.paid || 0)}</>}</span></span>
              <Link className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px" }} href={`/admin/creators?c=${x.id}`}>Open</Link>
            </div>
          );
        })}
        {!creators.length && <span className="muted">No creators yet. Add one when their agreement is signed.</span>}
      </div>
    </>
  );
}

async function CreatorDetail({ creator: x, stats, market }: { creator: CreatorRow; stats?: Overview; market: boolean }) {
  const cw = CREATORS_PAGE;
  const anyMoney = !!stats && (Number(stats.pending) > 0 || Number(stats.unpaid) > 0 || Number(stats.paid) > 0);
  const db = supabaseAdmin();
  const [{ data: refs }, { data: lines }, { data: pays }, { data: monthRows }] = await Promise.all([
    db.from("creator_referrals").select("id, member_id, via, used_at, reason, created_at").eq("creator_id", x.id).is("ended_at", null).order("created_at", { ascending: false }).limit(50),
    db.from("creator_commissions").select("id, kind, sale_at, earned_at, base, rate, amount, gst, status, month, note, lots(title)").eq("creator_id", x.id).order("created_at", { ascending: false }).limit(30),
    db.from("creator_payments").select("number, paid_at, amount, withheld, paid, ref").eq("creator_id", x.id).order("paid_at", { ascending: false }).limit(24),
    db.from("creator_commissions").select("month").eq("creator_id", x.id).in("status", ["earned", "paid"]).not("month", "is", null).order("month", { ascending: false }).limit(2000),
  ]);
  const ids = (refs || []).map((r) => r.member_id as string);
  const { data: members } = ids.length ? await db.from("profiles").select("id, email, first_name, last_name").in("id", ids) : { data: [] };
  const who = new Map((members || []).map((m) => [m.id as string, m as { email: string | null; first_name: string | null; last_name: string | null }]));
  const months = [...new Set((monthRows || []).map((m) => String(m.month).slice(0, 7)))];
  const list = ((lines || []) as unknown as (CreatorLine & { lots: { title: string } | null })[]).map((l) => ({ ...l, title: l.lots?.title || null }));
  return (
    <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 16, borderColor: "var(--blue)" }} data-testid="creator-detail">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h2 style={{ fontSize: 24, fontWeight: 800 }}>{x.name} <span className="muted" style={{ fontWeight: 600 }}>/c/{x.code}</span></h2>
        <Link className="blue" href="/admin/creators">Close</Link>
      </div>
      {x.status !== "active" && (market ? <div className="notice bad" data-testid="creator-ended">{cw.endedNotice(staffDay(x.ended_at), x.ended_reason)}</div>
        : <div className="notice bad">Agreement ended {dateOf(x.ended_at)}{x.ended_reason ? `: ${x.ended_reason}` : ""}. Their link no longer counts new members; auctions that closed before the end still pay (clause 11.4).</div>)}
      {market ? <span className="muted">{cw.counted(stats?.joined || 0)}{anyMoney ? cw.money(money(stats!.pending, true), money(stats!.unpaid, true), money(stats!.paid, true)) : ""}{x.user_id ? cw.linked : cw.notLinked}</span> : <span className="muted">{stats?.joined || 0} members counted · waiting {money(stats?.pending || 0, true)} · owed {money(stats?.unpaid || 0, true)} · paid {money(stats?.paid || 0, true)}{x.user_id ? " · their creator page is linked to their account" : " · no account linked yet: ask them to join with their email, then save their details again"}</span>}
      <CreatorLink site={env.siteUrl} code={x.code} title={cw.link.title} market={market} />
      <CreatorForm creator={x} market={market} />
      <span className="pill-row">
        {x.status === "active"
          ? <AdminAction action="creator-end" payload={{ creatorId: x.id }} label={cw.end} tone="bad" input={{ name: "reason", placeholder: cw.endWhy }} />
          : <AdminAction action="creator-reinstate" payload={{ creatorId: x.id }} label={cw.reinstate} confirmText={cw.reinstateConfirm} />}
      </span>
      {!market && <AdjustForm creatorId={x.id} gst={x.gst_registered} />}
      <MemberForm creatorId={x.id} market={market} />
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <b>{cw.members(stats?.joined || 0)}</b>
        <span className="hint">{cw.membersHint}</span>
        {(refs || []).map((r) => {
          const m = who.get(r.member_id as string);
          return (
            <div key={r.id as number} className="vw-row">
              <span>{[m?.first_name, m?.last_name].filter(Boolean).join(" ") || cw.noName} <span className="muted">{m?.email}</span><br />
                <span className="muted">{cw.joinedBy(staffDay(r.created_at as string), r.via as string, r.reason as string | null)}</span></span>
              <AdminAction action="creator-detach" payload={{ member: r.member_id, creatorId: x.id }} label={cw.takeOff} tone="bad" input={{ name: "reason", placeholder: cw.takeOffWhy }} />
            </div>
          );
        })}
        {!(refs || []).length && <span className="muted">{cw.nobody}</span>}
      </div>
      {(!market || months.length > 0 || (pays || []).length > 0) && <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <b>Statements</b>
        <span className="pill-row">{months.map((m) => <a key={m} className="btn btn-soft" style={{ height: 36, fontSize: 13, padding: "0 12px" }} href={`/api/creators/statement?c=${x.id}&m=${m}`} target="_blank" rel="noreferrer">{monthLabel(m)}</a>)}</span>
        {!months.length && <span className="muted">No statements yet: the first is issued after the month their first sale is complete.</span>}
        {(pays || []).map((p) => <span key={p.number as string} className="muted">{p.number as string} · paid {dateOf(p.paid_at as string)} · {money(p.paid as number, true)}{Number(p.withheld) ? ` (+ ${money(p.withheld as number, true)} withheld for the ATO)` : ""} · ref {p.ref as string}</span>)}
      </div>}
      {(!market || list.length > 0) && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <b>{market ? cw.lines : "Latest lines"}</b>
        {list.map((l) => (
          <div key={l.id} className="vw-row">
            <span>{lineLabel(l)}<br /><span className="muted">{STATUS_WORDS[l.status] || l.status}{l.month ? ` · ${monthLabel(l.month)} statement` : ""}</span></span>
            <span className="muted">{l.kind === "commission" ? `${money(l.base, true)} × ${Math.round(Number(l.rate) * 100)}%` : ""}</span>
            <b>{money(Number(l.amount) + Number(l.gst), true)}</b>
          </div>
        ))}
        {!list.length && <span className="muted">Nothing yet.</span>}
      </div>}
    </div>
  );
}
