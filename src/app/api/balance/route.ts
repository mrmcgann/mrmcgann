import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { startTopup, confirmTopup, confirmTopupIntent } from "@/lib/balanceServer";
import { safePath } from "@/lib/safePath";
import { kickOutbox } from "@/lib/notify";

// The member's Tyrebiter balance (migration 50; register section 27), for the website and the app.
// GET: the balance, whether they're authenticated, recent entries, top-ups waiting, withdrawals.
// POST { op: "topup", amount, method, back? }: starts a top-up (Stripe's page for a card, a reference for PayID or bank).
// POST { op: "confirm", sessionId }: back from Stripe. The app passes sheet: true with a card top-up and gets a payment
// for Stripe's card sheet instead of a page, then { op: "confirm-intent", intentId } once the sheet says it's paid.
// POST { op: "cancel-topup", id }, { op: "withdraw", amount, name, bsb, account }, { op: "cancel-withdrawal", id }.
export async function GET() {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const { data, error } = await db.rpc("my_balance");
  if (error) return fail("We couldn't load your balance. Try again.");
  return json(data);
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`balance:${user.id}`, 40, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  const op = String(b.op || "");
  if (op === "confirm") return json({ ok: await confirmTopup(String(b.sessionId || ""), user.id) });
  if (op === "confirm-intent") return json({ ok: await confirmTopupIntent(String(b.intentId || ""), user.id) });
  if (op === "topup") {
    const amount = Math.round(Number(String(b.amount ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;
    if (!(amount > 0)) return fail("Enter how much to top up.");
    const back = safePath(String(b.back || "/account/balance"), "/account/balance");
    const r = await startTopup(db, user, amount, String(b.method || "card"), back, b.sheet === true);
    if (r.say) return fail(r.say);
    if (r.error) return fail(friendly(r.error));
    if (r.paid) kickOutbox();
    return json(r);
  }
  if (op === "cancel-topup") {
    const { error } = await db.rpc("cancel_topup", { p_topup: Number(b.id) });
    return error ? fail(friendly(error.message)) : json({ ok: true });
  }
  if (op === "withdraw") {
    const amount = Math.round(Number(String(b.amount ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;
    const name = String(b.name || "").trim(), bsb = String(b.bsb || "").replace(/\D/g, ""), account = String(b.account || "").replace(/\D/g, "");
    if (name.length < 2) return fail("Enter the name on the bank account.");
    if (bsb.length !== 6) return fail("A BSB is 6 digits.");
    if (account.length < 5 || account.length > 10) return fail("Check the account number (5 to 10 digits).");
    const { data, error } = await db.rpc("request_withdrawal", { p_amount: amount, p_name: name, p_bsb: bsb, p_account: account });
    if (error) return fail(friendly(error.message));
    kickOutbox();
    return json({ ok: true, withdrawal: data });
  }
  if (op === "cancel-withdrawal") {
    const { error } = await db.rpc("cancel_withdrawal", { p_id: Number(b.id) });
    return error ? fail(friendly(error.message)) : json({ ok: true });
  }
  return fail("Unknown request.");
}
