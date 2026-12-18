import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { quoteListing } from "@/lib/listingFees";
import { bandLabel } from "@/lib/listingPlans";
import type { ListingPlanPicker } from "@/components/seller/ListingPlanPicker";

type PickerProps = Omit<Parameters<typeof ListingPlanPicker>[0], "session">;

/** What the seller's plan picker needs for one listing (its band, what's paid, what it has, how long it runs). */
export async function planPickerProps(lotId: number, selling: unknown, me?: { balance?: number | null; authenticated?: boolean | null } | null): Promise<PickerProps | null> {
  const [q, { data: lot }] = await Promise.all([
    quoteListing(lotId, null),
    supabaseAdmin().from("lots").select("id, status, state, run_days, end_hour, subtitle, method").eq("id", lotId).maybeSingle(),
  ]);
  if (!q || !lot) return null;
  const prices = (selling || {}) as PickerProps["prices"];
  return {
    lotId, status: lot.status, state: lot.state, band: q.band, bandText: bandLabel(q.band, prices), prices,
    current: q.current, paid: q.paid, hasPaid: q.has_paid, runDays: lot.run_days, endHour: lot.end_hour, subtitle: lot.subtitle,
    balance: Number(me?.balance ?? 0) || 0, authenticated: !!me?.authenticated, asking: lot.method === "classified",
  };
}
