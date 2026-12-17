import { requireAdmin } from "@/lib/admin";
import Link from "next/link";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime } from "@/lib/format";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { listingStatus } from "@/lib/adminActions";
import { QUESTIONS_PAGE } from "@/lib/staffWords";

// Questions on listings. In the marketplace members ask the seller and the seller answers on the listing (migration
// 51): staff only hide one that breaks the rules, in both websites' words (QUESTIONS_PAGE; the API's GET
// /api/admin/questions answers the same). The agent model's staff answer for the seller, as before.
export default async function Questions({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdmin(); // checked on every page, not just the layout
  const { status = "open" } = await searchParams;
  let q = supabaseAdmin().from("lot_questions").select("*, lots(id, title, status), profiles(first_name, last_name)").order("created_at", { ascending: status === "open" }).limit(200);
  if (status !== "all") q = q.eq("status", status);
  const [{ data }, settings] = await Promise.all([q, getSettingsCached()]);
  const market = isMarketplace(settings.selling as SellingSettings);
  const w = QUESTIONS_PAGE;
  const tabs: [string, string][] = market ? w.tabs : [["open", "open"], ["answered", "answered"], ["hidden", "hidden"], ["all", "all"]];
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="muted">{market ? w.lede : "Check with the seller, then answer. Tick “publish” for answers that help every buyer (they appear on the listing). Never pass on contact details."}</p>
      <div className="pill-row">{tabs.map(([s, label]) => <Link key={s} className="pill pill-soft" href={`/admin/questions?status=${s}`} style={status === s ? { background: "var(--ink)", color: "#FFFFFF" } : undefined}>{label}</Link>)}</div>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        {(data || []).length === 0 && market ? <p className="muted" style={{ margin: 0 }}>{w.none}</p> : (
          <table className="table"><thead><tr>{(market ? w.columns : ["Vehicle", "Question", "Answer", ""]).map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{(data || []).map((x) => {
              const lot = (Array.isArray(x.lots) ? x.lots[0] : x.lots) as { id: number; title: string; status: string } | null;
              const who = (Array.isArray(x.profiles) ? x.profiles[0] : x.profiles) as { first_name: string; last_name: string } | null;
              return (
                <tr key={x.id}>
                  <td><Link href={market ? `/admin/listings/${lot?.id}` : `/lot/${lot?.id}`} style={{ fontWeight: 700 }}>{lot?.title}</Link><br /><span className="muted">{market && lot ? listingStatus(lot.status) : lot?.status}</span></td>
                  <td>{x.question}<br /><span className="muted">{who?.first_name} {who?.last_name?.slice(0, 1)}. · {dateTime(x.created_at)}</span></td>
                  <td>{x.answer || <span className="muted">{w.notYet}</span>}{x.public && (!market || x.status === "answered") && <><br /><span className="status-pill">{market ? w.onListing : "public"}</span></>}</td>
                  <td><span className="pill-row">
                    {!market && x.status !== "hidden" && <AdminAction action="answer-question" payload={{ questionId: x.id, public: true }} label="Answer + publish" input={{ name: "answer", placeholder: "Answer" }} tone="blue" />}
                    {!market && x.status !== "hidden" && <AdminAction action="answer-question" payload={{ questionId: x.id, public: false }} label="Answer privately" input={{ name: "answer", placeholder: "Answer" }} tone="soft" />}
                    {x.status !== "hidden" && <AdminAction action="hide-question" payload={{ questionId: x.id }} label={w.hide} confirmText={market ? w.hideConfirm : "Hide this question?"} tone="bad" />}
                  </span></td>
                </tr>
              );
            })}</tbody></table>
        )}
      </div>
    </>
  );
}
