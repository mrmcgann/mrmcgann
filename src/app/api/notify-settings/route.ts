import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { userFromToken } from "@/lib/links";
import { json, fail } from "@/lib/api";
import { ALERT_KINDS } from "@/lib/alerts";
import { isRemindHours } from "@/lib/reminders";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";

// Signed in, or from the "manage alerts" link in an email or SMS (no sign-in needed). Saves the alerts (`notify`, every
// kind in ALERT_KINDS) and/or the watchlist reminder for new watches (`remindDefault`: 1, 12, 24 or null for none).
export async function POST(req: Request) {
  const { notify, remindDefault } = await req.json().catch(() => ({}));
  const token = new URL(req.url).searchParams.get("t");
  const userId = token ? userFromToken(token) : (await currentUser(await supabaseServer()))?.id;
  if (!userId) return fail("Sign in first.", 401);
  const update: Record<string, unknown> = {};
  const admin = supabaseAdmin();
  if (notify && typeof notify === "object") {
    // the marketplace never texts an alert (email and push, the way the reference site sends them: migration 55)
    const market = isMarketplace((await getSettingsCached()).selling as SellingSettings);
    // "push" (the apps) is kept only when sent, so a website save doesn't switch app alerts off
    const clean: Record<string, { sms: boolean; email: boolean; push?: boolean }> = Object.fromEntries(ALERT_KINDS.map((k) => [k, { sms: !market && !!notify?.[k]?.sms, email: !!notify?.[k]?.email, ...(typeof notify?.[k]?.push === "boolean" ? { push: notify[k].push } : {}) }]));
    const { data: cur } = await admin.from("profiles").select("notify").eq("id", userId).single();
    const prev = (cur?.notify || {}) as Record<string, { push?: boolean }>;
    for (const k of ALERT_KINDS) if (clean[k].push === undefined && typeof prev[k]?.push === "boolean") clean[k] = { ...clean[k], push: prev[k].push };
    update.notify = clean;
  }
  if (remindDefault !== undefined) {
    if (remindDefault !== null && !isRemindHours(remindDefault)) return fail("Choose 1, 12 or 24 hours, or no reminder.", 400);
    update.remind_default = remindDefault;
  }
  if (!Object.keys(update).length) return fail("Nothing to save.", 400);
  await admin.from("profiles").update(update).eq("id", userId);
  return json({ ok: true });
}
