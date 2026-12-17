import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { DEFAULT_FEES, type Fees, type Lot } from "@/lib/types";
import { kickOutbox } from "@/lib/notify";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { newsletterBody, newsletterTitle, weekTag } from "@/lib/newsletterWords";

// The weekly email: new listings and ones closing soon, to members who ticked "News and featured listings" (and
// nobody else). The sender adds our name, ABN and address, and a one-click unsubscribe link and header to every copy
// (Spam Act 2003). The words are in src/lib/newsletterWords.ts; in the marketplace the API's clock sends the same
// email (Services/Newsletter.cs), and the two never send twice (one tag a week, and the outbox's own dedupe).

type Settings = { enabled?: boolean; weekday?: number; hour?: number; last_tag?: string | null };

const brisbane = (d: Date) => new Date(d.toLocaleString("en-US", { timeZone: "Australia/Brisbane" }));

/** This week's newsletter if it went now: up to 8 listings new this week, then 6 closing soonest (the marketplace's own). */
export async function newsletterDraft(now = new Date()) {
  const db = supabaseAdmin();
  const [{ data: feeRow }, { data: sellRow }] = await Promise.all([
    db.from("settings").select("value").eq("key", "fees").maybeSingle(),
    db.from("settings").select("value").eq("key", "selling").maybeSingle(),
  ]);
  const market = isMarketplace(sellRow?.value as SellingSettings);
  const week = new Date(now.getTime() - 7 * 86400000).toISOString();
  let freshQ = db.from("lots").select("*").eq("status", "live").gte("published_at", week);
  let endingQ = db.from("lots").select("*").eq("status", "live").gte("ends_at", now.toISOString());
  // in the marketplace, only its own listings (no buyer fees): never one the agent model left running
  if (market) { freshQ = freshQ.eq("fees->>pay_mode", "direct"); endingQ = endingQ.eq("fees->>pay_mode", "direct"); }
  const [{ data: fresh }, { data: ending }] = await Promise.all([
    freshQ.order("published_at", { ascending: false }).limit(8),
    endingQ.order("ends_at").limit(6),
  ]);
  const freshIds = new Set((fresh || []).map((l) => l.id));
  const endingOnly = ((ending || []) as Lot[]).filter((l) => !freshIds.has(l.id));
  const fees = { ...DEFAULT_FEES, ...((feeRow?.value || {}) as Partial<Fees>) };
  return {
    market, fresh: (fresh || []) as Lot[], ending: endingOnly,
    title: newsletterTitle(fresh?.length || 0, market),
    body: newsletterBody((fresh || []) as Lot[], endingOnly, { fees, siteUrl: env.siteUrl, market }),
  };
}

/** Queues this week's newsletter if it's due (or now, with force). Safe to call every minute. */
export async function sendNewsletter({ force = false, now = new Date() }: { force?: boolean; now?: Date } = {}): Promise<{ queued: number; reason?: string }> {
  const db = supabaseAdmin();
  const { data: row } = await db.from("settings").select("value").eq("key", "newsletter").maybeSingle();
  const s = (row?.value || {}) as Settings;
  const tag = weekTag(now);
  if (!force) {
    if (!s.enabled) return { queued: 0, reason: "The weekly newsletter is switched off." };
    const b = brisbane(now);
    if (b.getDay() !== (s.weekday ?? 4) || b.getHours() !== (s.hour ?? 17)) return { queued: 0, reason: "Not due yet." };
    if (s.last_tag === tag) return { queued: 0, reason: "Already sent this week." };
  }
  const d = await newsletterDraft(now);
  if (!d.fresh.length && !d.ending.length) return { queued: 0, reason: d.market ? "There are no live listings to send." : "There are no live vehicles to send." };
  // A manual send gets its own tag so it never collides with (or blocks) the weekly one.
  const sendTag = force ? `${tag}-${now.getTime()}` : tag;
  const { data: queued, error } = await db.rpc("queue_newsletter", { p_title: d.title, p_body: d.body, p_link: "/auctions?sort=newest", p_tag: `newsletter:${sendTag}` });
  if (error) return { queued: 0, reason: "Couldn't queue the newsletter." };
  if (!force) await db.from("settings").update({ value: { ...s, last_tag: tag } }).eq("key", "newsletter");
  kickOutbox();
  return { queued: Number(queued || 0) };
}
