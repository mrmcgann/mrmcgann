import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime } from "@/lib/format";
import { FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, type Rating } from "@/lib/feedback";
import { FEEDBACK_PAGE as w } from "@/lib/staffWords";

export const dynamic = "force-dynamic";

type F = { id: number; rating: Rating; comment: string; reply: string | null; created_at: string; reported_at: string | null; report_note: string | null; report_done_at: string | null;
  removed_at: string | null; removed_reason: string | null; from_role: string; lot_id: number; from_id: string; to_id: string };

// Feedback (migration 48): reports from the member feedback is about, decided within 7 days (the complaints mechanism
// the digital intermediary defence needs; register section 26). Take it down only for breaking the rules.
export default async function FeedbackAdmin() {
  await requireAdmin();
  const db = supabaseAdmin();
  const cols = "id, rating, comment, reply, created_at, reported_at, report_note, report_done_at, removed_at, removed_reason, from_role, lot_id, from_id, to_id";
  const [{ data: reported }, { data: recent }] = await Promise.all([
    db.from("member_feedback").select(cols).not("reported_at", "is", null).is("report_done_at", null).order("reported_at").limit(200),
    db.from("member_feedback").select(cols).order("created_at", { ascending: false }).limit(50),
  ]);
  const ids = [...new Set([...(reported || []), ...(recent || [])].flatMap((f) => [f.from_id, f.to_id]))];
  const { data: names } = ids.length ? await db.from("member_names").select("user_id, name").in("user_id", ids) : { data: [] };
  const nameOf = (u: string) => ((names || []) as { user_id: string; name: string }[]).find((n) => n.user_id === u)?.name || w.noName;
  const overdue = (f: F) => f.reported_at && Date.now() - new Date(f.reported_at).getTime() > 5 * 86400000;
  const row = (f: F, act: boolean) => (
    <div key={f.id} className="vw-row" data-testid={`feedback-${f.id}`}>
      <span>
        <span className="tag" style={{ background: RATINGS[f.rating].colour }}>{RATINGS[f.rating].label}</span> {f.comment}
        {f.reply && <><br /><span className="muted">{w.reply} {f.reply}</span></>}
        <br /><span className="muted">{w.line(nameOf(f.from_id), w.roles[f.from_role] || f.from_role, nameOf(f.to_id))} · <a className="blue" href={`/admin/listings/${f.lot_id}`}>{w.listing(f.lot_id)}</a> · {dateTime(f.created_at)}</span>
        {f.reported_at && <><br /><b style={{ color: overdue(f) ? "var(--urgent)" : undefined }}>{w.reportedOn(dateTime(f.reported_at))}{overdue(f) ? w.overdue : ""}:</b> {f.report_note}</>}
        {f.removed_at && <><br /><span className="muted">{w.takenDown(dateTime(f.removed_at), f.removed_reason || "")}</span></>}
      </span>
      {act && !f.removed_at && (
        <span className="pill-row">
          <AdminAction action="feedback" payload={{ id: f.id, decision: "remove" }} label={w.remove} tone="bad" input={{ name: "note", placeholder: w.removeWhy }} />
          {f.reported_at && !f.report_done_at && <AdminAction action="feedback" payload={{ id: f.id, decision: "keep" }} label={w.keep} input={{ name: "note", placeholder: w.keepWhy }} />}
        </span>
      )}
    </div>
  );
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{FEEDBACK_NOT_REMOVED} {w.decide}</p>
      <div className="admin-card"><b>{w.rules}</b><ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>{FEEDBACK_RULES.map((r) => <li key={r}>{r}</li>)}</ul></div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="feedback-reported">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.reported((reported || []).length)}</h2>
        {((reported || []) as F[]).map((f) => row(f, true))}
        {!(reported || []).length && <span className="muted">{w.nothing}</span>}
      </div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.latest}</h2>
        {((recent || []) as F[]).map((f) => row(f, true))}
      </div>
    </>
  );
}
