import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { SECURITY_PAGE, staffWhen } from "@/lib/staffWords";

export const dynamic = "force-dynamic";

type Admin = { id: string; name: string; email: string | null; two_step: boolean; last_sign_in: string | null };
type Entry = { id: number; at: string; actor_email: string | null; action: string; target: string | null; detail: Record<string, unknown>; outcome: string | null; ip: string | null };

// Admin → Security: who has admin access, whether each has two-step sign-in, and the log of everything admins did.
// The log can only grow: nobody, staff included, can edit or delete it. Words: SECURITY_PAGE (both websites).
export default async function Security() {
  await requireAdmin();
  const db = supabaseAdmin();
  const [{ data: sec }, { data: log }] = await Promise.all([
    db.rpc("admin_security"),
    db.from("admin_audit").select("id, at, actor_email, action, target, detail, outcome, ip").order("at", { ascending: false }).limit(200),
  ]);
  const s = (sec || { mfa_required: true, admins: [] }) as { mfa_required: boolean; admins: Admin[] };
  const missing = s.admins.filter((a) => !a.two_step).length;
  const w = SECURITY_PAGE;
  const when = (iso: string | null) => staffWhen(iso, w.never);
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{w.lede}</p>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="sec-mfa">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.mfaTitle}</h2>
        {s.mfa_required ? (
          <>
            <span><span className="sev good"><i aria-hidden="true" />{w.on}</span> {w.onText}</span>
            <span><AdminAction action="settings" payload={{ key: "security", value: { admin_mfa: false } }} label={w.turnOff} tone="bad" confirmText={w.turnOffConfirm} /></span>
          </>
        ) : (
          <>
            <span><span className="sev act"><i aria-hidden="true" />{w.off}</span> {w.offText}</span>
            <span><AdminAction action="settings" payload={{ key: "security", value: { admin_mfa: true } }} label={w.turnOn} tone="blue" /></span>
          </>
        )}
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, overflowX: "auto" }} data-testid="sec-admins">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.admins(s.admins.length)}</h2>
        <span className="muted" style={{ fontSize: 15 }}>{w.adminsNote(missing)}</span>
        <table className="table"><thead><tr>{w.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{s.admins.map((a) => (
            <tr key={a.id}><td><b>{a.name || w.noName}</b></td><td>{a.email}</td>
              <td>{a.two_step ? <span className="sev good"><i aria-hidden="true" />{w.setUp}</span> : <span className="sev act"><i aria-hidden="true" />{w.notYet}</span>}</td>
              <td style={{ whiteSpace: "nowrap" }}>{when(a.last_sign_in)}</td></tr>
          ))}</tbody></table>
      </div>

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, overflowX: "auto" }} data-testid="sec-log">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.logTitle}</h2>
        <span className="muted" style={{ fontSize: 15 }}>{w.logNote}</span>
        {(log as Entry[] | null)?.length ? (
          <table className="table"><thead><tr>{w.logColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{(log as Entry[]).map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: "nowrap" }}>{when(e.at)}</td>
                <td>{e.actor_email || w.site}</td>
                <td><b>{e.action}</b>{e.target ? <><br /><span className="muted" style={{ fontSize: 13 }}>{e.target}</span></> : null}{w.fields(e.detail) ? <><br /><span className="muted" style={{ fontSize: 13 }}>{w.fields(e.detail)}</span></> : null}</td>
                <td>{e.outcome === "ok" ? w.done : e.outcome || ""}</td>
                <td style={{ fontSize: 13 }}>{e.ip || ""}</td>
              </tr>
            ))}</tbody></table>
        ) : <span className="muted">{w.nothing}</span>}
      </div>
    </>
  );
}
