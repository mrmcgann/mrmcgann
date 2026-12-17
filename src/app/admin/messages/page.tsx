import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { dateTime } from "@/lib/format";
import { MESSAGES_PAGE as w } from "@/lib/staffWords";

// What people sent through Contact us, in both websites' words (the API's GET /api/admin/messages answers the same).
export default async function Messages() {
  await requireAdmin(); // checked on every page, not just the layout
  const { data } = await supabaseAdmin().from("contact_messages").select("*").order("created_at", { ascending: false }).limit(200);
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <div className="admin-card" style={{ overflowX: "auto" }}>
        {(data || []).length === 0 ? <p className="muted" style={{ margin: 0 }}>{w.none}</p> : (
          <table className="table"><thead><tr>{w.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{(data || []).map((m) => (
              <tr key={m.id}>
                <td><b>{m.name}</b><br /><a className="blue" href={`mailto:${m.email}`}>{m.email}</a><br /><span className="muted">{m.topic} · {dateTime(m.created_at)}</span></td>
                <td style={{ whiteSpace: "pre-wrap" }}>{m.message}</td>
                <td>{m.status === "new" ? <AdminAction action="contact-done" payload={{ id: m.id }} label={w.done} tone="soft" /> : <span className="muted">{w.done}</span>}</td>
              </tr>
            ))}</tbody></table>
        )}
      </div>
    </>
  );
}
