// A cash-out that isn't paid the next business day, and why: it waits three days after how the member logs in was changed (migration 181),
// or our team's looking at it first (migration 99). The balance page and both apps say it to the member (shared.json "balance" "cashout",
// app.json's "cashoutLines" cases), and Balances says it to our team. Plain TypeScript with relative imports only, so tests can run it directly.

import { brisbaneWhen } from "./fellThrough.ts";

/** What a cash-out waits for, as my_balance() gives it: until when, which change it was (withdrawal_waits()), and whether we've held it. */
export type CashoutWait = { wait_until?: string | null; wait_why?: string | null; held?: boolean | null };

export const CASHOUT_WAIT = {
  /** "{when}": "3:15pm on Tuesday 5 January"; "{why}": one of these */
  wait: "It can be paid from {when}, Brisbane time. {why}, and after a change like that money waits three days before it goes out, in case it wasn't you.",
  why: {
    reset: "Your password was reset with a code we emailed",
    email: "The email address on your account was changed",
    step: "A second step was taken off your account",
    locked: "Your account was locked",
    other: "How you log in was changed",
  } as Record<string, string>,
  held: "We're checking it before we pay it, and we've told you why.",
};

/** The member's lines under a cash-out that's on its way: none, for most of them. */
export function cashoutLines(w: CashoutWait | null | undefined, now = Date.now()): string[] {
  const out: string[] = [];
  if (!w) return out;
  if (w.held) out.push(CASHOUT_WAIT.held);
  if (w.wait_until && Date.parse(w.wait_until) > now)
    out.push(CASHOUT_WAIT.wait.replace("{when}", brisbaneWhen(w.wait_until)).replace("{why}", CASHOUT_WAIT.why[w.wait_why ?? "other"] ?? CASHOUT_WAIT.why.other));
  return out;
}

/** The same for our team (Admin → Balances): nobody can mark it paid until then (withdrawal_waited()). */
export function cashoutStaffLine(w: CashoutWait | null | undefined, now = Date.now()): string {
  if (!w?.wait_until || !(Date.parse(w.wait_until) > now)) return "";
  const why = CASHOUT_WAIT.why[w.wait_why ?? "other"] ?? CASHOUT_WAIT.why.other;
  return `Waits until ${brisbaneWhen(w.wait_until)}: ${why.replace(/^Your/, "their").replace(/^The/, "the").replace(/^A /, "a ").replace(/^How you/, "how they").replace(/\byour\b/g, "their")}.`;
}
