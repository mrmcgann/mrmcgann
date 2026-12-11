import "server-only";
import { revalidateTag } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { friendly } from "@/lib/api";

// Listings go live straight away on the marketplace (migration 50; register section 27): once the seller has accepted the
// seller terms, is authenticated and the listing fee (or a free parts listing) is paid, it goes live, with no staff check.
// The database checks it all as it goes live (lot_market_rules, lot_publish_check), so it's published with the server's
// key: the checks run as the server, never as a function that would skip them.
export async function publishListing(lotId: number, sellerId: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: lot } = await db.from("lots").select("id, status, seller_id").eq("id", lotId).maybeSingle();
  if (!lot || lot.seller_id !== sellerId) return { ok: false, error: "We couldn't find that listing in your account." };
  if (lot.status === "live") return { ok: true };
  if (!["draft", "scheduled"].includes(lot.status)) return { ok: false, error: "This listing has closed." };
  const { error } = await db.from("lots").update({ status: "live" }).eq("id", lotId).in("status", ["draft", "scheduled"]);
  if (error) return { ok: false, error: friendly(error.message) };
  revalidateTag("lots");
  return { ok: true };
}
