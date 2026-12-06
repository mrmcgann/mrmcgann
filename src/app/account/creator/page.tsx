import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { AccountNav } from "@/app/account/AccountNav";
import { CreatorLink } from "@/components/creators/CreatorLink";
import { money } from "@/lib/format";
import { env } from "@/lib/env";
import { isMonthKey, lineLabel, monthKey, monthLabel, payByLabel, prevMonth, STATUS_WORDS, type CreatorLine } from "@/lib/creators";

export const metadata: Metadata = { title: "Creator", robots: { index: false } };
export const dynamic = "force-dynamic";

type Mine = {
  id: string; code: string; name: string; status: string; rate: number; gst_registered: boolean; abn: boolean; no_abn_statement: boolean;
  ended_at: string | null; signed_on: string | null; joined: number; pending: number; pending_count: number; unpaid: number; due: number;
  paid: number; withheld: number; min_payout: number; months: string[]; lines: CreatorLine[];
  payments: { number: string; paid_at: string; amount: number; withheld: number; paid: number }[];
};
const dateOf = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Brisbane" }) : "");

// A creator's own page (the creator agreement): their link and code, how many people have joined with them, what
// they've earned and been paid, and their monthly statements. Never who bought (clauses 8.1 and 10.1).
export default async function CreatorPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { supabase, user, profile } = await getSession();
  if (!user || !profile) redirect("/signin?next=/account/creator");
  const { m } = await searchParams;
  const { data } = await supabase.rpc("my_creator");
  const me = data as Mine | null;
  const months = (me?.months || []).map((x) => String(x).slice(0, 7));
  const asked = isMonthKey(m) && months.includes(String(m)) ? String(m) : null;
  const pct = me ? `${Math.round(Number(me.rate) * 1000) / 10}%` : "";
  const lastMonth = prevMonth(monthKey(new Date()));

  return (
    <div className="wrap"><div className="acctgrid">
      <AccountNav current="creator" profile={profile} />
      <div style={{ display: "flex", flexDirection: "column", gap: 24, minWidth: 0, maxWidth: 860 }}>
        <h1 className="d2">{me ? "Your creator page." : "Creators."}</h1>
        {!me ? (
          <p className="lede" style={{ margin: 0 }}>This page is for creators who promote Super Trucker under our creator agreement. Make truck content and want to work with us? Email <b>{env.supportEmail}</b> with your main account.</p>
        ) : (
          <>
            <p className="lede" style={{ margin: 0 }}>Share your link, or your code <b>{me.code}</b>. Everyone who opens an account with it counts for you, and every truck they buy earns you {pct} of our buyer&apos;s premium (before GST){me.gst_registered ? ", plus GST" : ""}. It&apos;s earned once the truck is collected and the claim window has passed, and we pay by the 15th of the next month once what&apos;s due reaches {money(me.min_payout)}.</p>
            {me.status !== "active" && <div className="notice bad" data-testid="creator-ended">Your agreement ended on {dateOf(me.ended_at)}. Your link no longer counts new members. Sales from auctions that closed before then are still paid (clause 11.4).</div>}
            {asked && <div className="notice ok">Your statement for {monthLabel(asked)} is ready. <a className="blue" href={`/api/creators/statement?m=${asked}`} target="_blank" rel="noreferrer" style={{ fontWeight: 700 }}>Open it (PDF)</a></div>}
            {me.status === "active" && <CreatorLink site={env.siteUrl} code={me.code} />}
            <div className="soft" style={{ gap: 10 }} data-testid="creator-figures">
              <div className="rows">
                <div><span className="muted">People who joined with your link or code</span><b>{me.joined}</b></div>
                <div><span className="muted">Waiting{me.pending_count ? ` (${me.pending_count} truck${me.pending_count === 1 ? "" : "s"} paid for, not yet collected or in the claim window)` : ""}</span><b>{money(me.pending, true)}</b></div>
                <div><span className="muted">Earned, not yet paid</span><b>{money(me.unpaid, true)}</b></div>
                <div><span className="muted">Paid to you{Number(me.withheld) > 0 ? ` (and ${money(me.withheld, true)} withheld for the ATO)` : ""}</span><b>{money(me.paid, true)}</b></div>
              </div>
              {Number(me.due) > 0 && <span className="hint">{Number(me.due) >= Number(me.min_payout) ? `${money(me.due, true)} is due to you by ${payByLabel(lastMonth)}.` : `${money(me.due, true)} is owed for the months that have ended: under ${money(me.min_payout)}, so it rolls over to next month.`}</span>}
            </div>
            {!me.abn && !me.no_abn_statement && <div className="notice">We don&apos;t have your ABN. Without one, the law usually makes us withhold 47% of each payment over $75 and send it to the ATO. Send us your ABN to be paid in full.</div>}
            <div className="soft" style={{ gap: 10 }}>
              <b style={{ fontSize: 18 }}>Statements</b>
              {months.length ? <span className="pill-row">{months.map((x) => <a key={x} className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px" }} href={`/api/creators/statement?m=${x}`} target="_blank" rel="noreferrer">{monthLabel(x)}</a>)}</span>
                : <span className="muted">Your first statement comes after the month your first sale is complete.</span>}
              {me.payments.map((p) => <span key={p.number} className="muted">{p.number} · paid {dateOf(p.paid_at)} · {money(p.paid, true)}{Number(p.withheld) ? ` (${money(p.withheld, true)} withheld for the ATO)` : ""}</span>)}
            </div>
            <div className="soft" style={{ gap: 10 }} data-testid="creator-lines">
              <b style={{ fontSize: 18 }}>Sales</b>
              {me.lines.length ? me.lines.map((l) => (
                <div key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <span style={{ minWidth: 0 }}>{lineLabel(l)}<br /><span className="muted" style={{ fontSize: 14 }}>{l.sale_at ? `Auction closed ${dateOf(l.sale_at)} · ` : ""}{STATUS_WORDS[l.status] || l.status}</span></span>
                  <span style={{ textAlign: "right" }}><b>{money(Number(l.amount) + Number(l.gst), true)}</b>{l.kind === "commission" ? <><br /><span className="muted" style={{ fontSize: 14 }}>{Math.round(Number(l.rate) * 1000) / 10}% of {money(l.base, true)}</span></> : null}</span>
                </div>
              )) : <span className="muted">No sales yet. When someone who joined with your link buys a truck, it shows here.</span>}
              <span className="hint">We never tell you who bought: only the truck, the auction date and our premium (clauses 8.1 and 10.1).</span>
            </div>
          </>
        )}
      </div>
    </div></div>
  );
}
