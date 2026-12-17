import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { newsletterDraft } from "@/lib/newsletter";
import { NewsletterSettings } from "./NewsletterSettings";

export default async function Newsletter() {
  await requireAdmin(); // checked on every page, not just the layout
  const db = supabaseAdmin();
  const [{ data: s }, { count }, draft] = await Promise.all([
    db.from("settings").select("value").eq("key", "newsletter").maybeSingle(),
    db.from("profiles").select("id", { count: "exact", head: true }).eq("suspended", false).filter("notify->marketing->>email", "eq", "true"),
    newsletterDraft(),
  ]);
  const body = draft.body;
  const things = draft.market ? "listings" : "vehicles";
  return (
    <>
      <h1 className="d2">Newsletter.</h1>
      <p className="muted">A weekly email of new {things} and ones {draft.market ? "closing" : "ending"} soon. It only goes to members who ticked &quot;News and featured {things}&quot; in their alert settings ({count ?? 0} now). Every copy has our name, ABN and address, and a one-click unsubscribe (Spam Act).</p>
      <NewsletterSettings value={(s?.value || {}) as { enabled?: boolean; weekday?: number; hour?: number }} />
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>This week&apos;s, if it went now: {draft.title}</h2>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, background: "var(--panel)", padding: 16, borderRadius: 14 }} data-testid="newsletter-preview">{body}</pre>
        <AdminAction action="newsletter-send" payload={{}} label="Send it now" confirmText={`Send to ${count ?? 0} members now?`} tone="blue" />
      </div>
    </>
  );
}
