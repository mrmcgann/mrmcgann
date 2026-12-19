import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { storeStatsBody, storeStatsTitle, type StoreMonth } from "@/lib/storeStats";

/**
 * Each store on show that wants it gets last month's numbers by email (migration 67; store_stats_due(), the words in
 * src/lib/storeStats.ts, queue_store_stats(): once a store a month). How many were queued. The API's clock does the same
 * (Clock.StoreStatsAsync).
 */
export async function sendStoreStats(month: string): Promise<number> {
  const db = supabaseAdmin();
  const first = `${month}-01`;
  const { data, error } = await db.rpc("store_stats_due", { p_month: first });
  if (error) throw Object.assign(new Error(`store_stats_due: ${error.message}`), { name: "DatabaseError" });
  let queued = 0;
  for (const st of (Array.isArray(data) ? data : []) as { id: number; stats: StoreMonth | null }[]) {
    const { data: ok, error: e } = await db.rpc("queue_store_stats", { p_store: st.id, p_month: first, p_title: storeStatsTitle(month), p_body: storeStatsBody(st.stats as StoreMonth, month) });
    if (e) throw Object.assign(new Error(`queue_store_stats: ${e.message}`), { name: "DatabaseError" });
    if (ok === true) queued++;
  }
  return queued;
}
