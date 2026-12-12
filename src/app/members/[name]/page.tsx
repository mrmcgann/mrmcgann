import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFeesCached, getMemberCached } from "@/lib/cache";
import { supabasePublic } from "@/lib/supabase/anon";
import { LotCard } from "@/components/LotCard";
import { FavouriteSeller } from "@/components/FavouriteSeller";
import { RATINGS, RATING_KEYS, sinceLine, summaryLine } from "@/lib/feedback";
import { dateLong } from "@/lib/format";
import type { Lot } from "@/lib/types";

export const revalidate = 60;

// A member's profile (migration 48): who they are on Tyrebiter (their member name), their feedback from the people
// they've traded with, and what they're selling now. Not indexed by search engines: member names can be people's own.
export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  return { title: `${decodeURIComponent(name)}'s feedback`, robots: { index: false, follow: true } };
}

export default async function Member({ params, searchParams }: { params: Promise<{ name: string }>; searchParams: Promise<{ page?: string }> }) {
  const { name } = await params;
  const page = Math.max(1, Math.min(250, Number((await searchParams).page) || 1));
  const m = await getMemberCached(decodeURIComponent(name), page);
  if (!m) notFound();
  const fees = await getFeesCached();
  const { data: lots } = m.listings.length ? await supabasePublic().from("lots").select("*").in("id", m.listings).eq("status", "live").order("ends_at").limit(48) : { data: [] };
  const s = m.summary;
  return (
    <div className="wrap" style={{ maxWidth: 1100, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span className="eyebrow" style={{ color: "var(--grape)" }}>Member</span>
        <h1 className="d2" style={{ wordBreak: "break-word" }} data-testid="member-name">{m.name}</h1>
        <div className="stat-row" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
          <span>{sinceLine(m.since)}</span>
          {m.id_verified && <span>ID verified</span>}
          {m.mobile_verified && <span>Mobile verified</span>}
        </div>
        {m.suspended ? <div className="notice bad">This member&apos;s account is suspended.</div> : <FavouriteSeller name={m.name} hint />}
      </div>
      <div className="soft" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="member-summary">
        <b style={{ fontSize: 22 }}>{summaryLine(s)}</b>
        <div className="pill-row">{RATING_KEYS.map((k) => <span key={k} className="tag" style={{ background: RATINGS[k].colour, color: k === "negative" ? "#FFFFFF" : "var(--ink)" }}>{RATINGS[k].label} {s[k]}</span>)}</div>
        <span className="hint" style={{ margin: 0 }}>Feedback is left by the other person after a sale on Tyrebiter, and anyone can reply once. <Link className="blue" href="/help#h-feedback">How feedback works</Link></span>
      </div>
      <section style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-label="Feedback">
        {m.feedback.map((f) => (
          <div key={f.id} className="soft" style={{ background: "#FFFFFF", border: "1px solid var(--line)", gap: 6 }}>
            <span><span className="tag" style={{ background: RATINGS[f.rating].colour, color: f.rating === "negative" ? "#FFFFFF" : "var(--ink)" }}>{RATINGS[f.rating].label}</span> {f.comment}</span>
            <span className="muted" style={{ fontSize: 14 }}>From {f.from_role === "buyer" ? "their buyer" : "their seller"} {f.from_name} · {f.lot_title} · {dateLong(f.created_at)}{f.edited_at ? " (changed)" : ""}</span>
            {f.reply && <span style={{ fontSize: 15 }}><b>{m.name} replied:</b> {f.reply}</span>}
          </div>
        ))}
        {!m.feedback.length && <div className="empty"><b>No feedback {page > 1 ? "on this page" : "yet"}.</b></div>}
        <div className="pill-row">
          {page > 1 && <Link className="pill pill-soft" href={`/members/${encodeURIComponent(m.name)}?page=${page - 1}`}>Newer</Link>}
          {m.feedback.length === 20 && <Link className="pill pill-soft" href={`/members/${encodeURIComponent(m.name)}?page=${page + 1}`}>Older</Link>}
        </div>
      </section>
      {(lots || []).length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <h2 className="d3">Selling now.</h2>
          <div className="grid">{((lots || []) as Lot[]).map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}</div>
        </section>
      )}
    </div>
  );
}
