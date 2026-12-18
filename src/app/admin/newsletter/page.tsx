import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { newsletterDraft } from "@/lib/newsletter";
import { NewsletterSettings } from "./NewsletterSettings";
import { NEWSLETTER_PAGE } from "@/lib/staffWords";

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
      <h1 className="d2">{NEWSLETTER_PAGE.heading}</h1>
      <p className="muted">{draft.market ? NEWSLETTER_PAGE.lede(count ?? 0) : `A weekly email of new ${things} and ones ending soon. It only goes to members who ticked "News and featured ${things}" in their alert settings (${count ?? 0} now). Every copy has our name, ABN and address, and a one-click unsubscribe (Spam Act).`}</p>
      <NewsletterSettings value={(s?.value || {}) as { enabled?: boolean; weekday?: number; hour?: number }} />
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{NEWSLETTER_PAGE.preview(draft.title)}</h2>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, background: "var(--panel)", padding: 16, borderRadius: 14 }} data-testid="newsletter-preview">{body}</pre>
        <AdminAction action="newsletter-send" payload={{}} label={NEWSLETTER_PAGE.send} confirmText={NEWSLETTER_PAGE.sendConfirm(count ?? 0)} tone="blue" />
      </div>
    </>
  );
}
