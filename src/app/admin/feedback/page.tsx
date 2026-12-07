import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime } from "@/lib/format";
import { FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, type Rating } from "@/lib/feedback";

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
  const nameOf = (u: string) => ((names || []) as { user_id: string; name: string }[]).find((n) => n.user_id === u)?.name || "(no member name)";
  const overdue = (f: F) => f.reported_at && Date.now() - new Date(f.reported_at).getTime() > 5 * 86400000;
  const row = (f: F, act: boolean) => (
    <div key={f.id} className="vw-row" data-testid={`feedback-${f.id}`}>
      <span>
        <span className="tag" style={{ background: RATINGS[f.rating].colour }}>{RATINGS[f.rating].label}</span> {f.comment}
        {f.reply && <><br /><span className="muted">Reply: {f.reply}</span></>}
        <br /><span className="muted">From {nameOf(f.from_id)} ({f.from_role}) to {nameOf(f.to_id)} · lot <a className="blue" href={`/admin/lots/${f.lot_id}`}>{f.lot_id}</a> · {dateTime(f.created_at)}</span>
        {f.reported_at && <><br /><b style={{ color: overdue(f) ? "var(--urgent)" : undefined }}>Reported {dateTime(f.reported_at)}{overdue(f) ? " (decide now: 7 days runs out soon)" : ""}:</b> {f.report_note}</>}
        {f.removed_at && <><br /><span className="muted">Taken down {dateTime(f.removed_at)}: {f.removed_reason}</span></>}
      </span>
      {act && !f.removed_at && (
        <span className="pill-row">
          <AdminAction action="feedback" payload={{ id: f.id, decision: "remove" }} label="Take it down" tone="bad" input={{ name: "note", placeholder: "Which rule it broke (both see this)" }} />
          {f.reported_at && !f.report_done_at && <AdminAction action="feedback" payload={{ id: f.id, decision: "keep" }} label="Keep it" input={{ name: "note", placeholder: "Why it stays (optional; they see this)" }} />}
        </span>
      )}
    </div>
  );
  return (
    <>
      <h1 className="d2">Feedback.</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{FEEDBACK_NOT_REMOVED} Decide every report within 7 days of it coming in.</p>
      <div className="admin-card"><b>The rules</b><ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>{FEEDBACK_RULES.map((r) => <li key={r}>{r}</li>)}</ul></div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="feedback-reported">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Reported ({(reported || []).length})</h2>
        {((reported || []) as F[]).map((f) => row(f, true))}
        {!(reported || []).length && <span className="muted">Nothing waiting.</span>}
      </div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Latest</h2>
        {((recent || []) as F[]).map((f) => row(f, true))}
      </div>
    </>
  );
}
