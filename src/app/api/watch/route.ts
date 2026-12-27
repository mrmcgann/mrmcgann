import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { isRemindHours, watchNote } from "@/lib/reminders";

// Watch or stop watching a listing, and its reminder: `remindHours` 1, 12 or 24 hours before it closes, or null for none
// (migration 54). `always` keeps that choice for the next listing they watch (the reference site's "Always use this option"). A
// watch that doesn't say takes the member's own choice (trigger watchlist_remind_default). `remind` is the older on/off.
// `note`: a private note on it (only they see it; null or nothing clears it), with a watch or on its own.
export async function POST(req: Request) {
  const { lotId, on, remind, remindHours, always, note } = await req.json().catch(() => ({}));
  const id = Number(lotId);
  if (!Number.isInteger(id) || id <= 0) return fail("Which listing?", 400);
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in to use your watchlist.", 401);
  if (remindHours !== undefined && remindHours !== null && !isRemindHours(remindHours)) return fail("Choose 1, 12 or 24 hours, or no reminder.", 400);
  if (note !== undefined && note !== null && typeof note !== "string") return fail("A note is words.", 400);
  const noteText = typeof note === "string" ? watchNote(note) : null;
  // a new choice resets the early reminder, so a 12-hour reminder still comes after a 24-hour one was sent
  const reminder = remindHours === undefined ? null : remindHours === null ? { remind: false } : { remind: true, remind_hours: remindHours, reminded_early_at: null };
  if (on === false) {
    await db.from("watchlist").delete().eq("user_id", user.id).eq("lot_id", id);
    return json({ ok: true });
  }
  if (on === true) {
    const { error } = await db.from("watchlist").upsert({ user_id: user.id, lot_id: id, ...(reminder || {}) });
    if (error) return fail("Couldn't add it to your watchlist. Try again.", 400);
  } else if (reminder) {
    await db.from("watchlist").update(reminder).eq("user_id", user.id).eq("lot_id", id);
  } else if (typeof remind === "boolean") {
    await db.from("watchlist").update({ remind }).eq("user_id", user.id).eq("lot_id", id);
  } else if (note === undefined) return fail("Nothing to change.", 400);
  if (note !== undefined) await db.from("watchlist").update({ note: noteText }).eq("user_id", user.id).eq("lot_id", id);
  if (always === true && remindHours !== undefined) await db.from("profiles").update({ remind_default: remindHours }).eq("id", user.id);
  return json({ ok: true });
}
