import "server-only";
import { depositShort, errorWords } from "@/lib/errorWords";
import { NextResponse } from "next/server";
import { reportLater } from "@/lib/errors";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

// Turns database errors from the bidding functions into plain-English messages (the words: src/lib/errorWords.ts).
export function friendly(message: string | undefined) {
  const w = errorWords(message);
  if (w.unexpected) reportLater({ source: "server", name: "Unexpected database error", message: message || "" });
  return w.text;
}

/** An error from bidding, Buy Now or an offer. A deposit that's too small comes back as 402 with the amounts, so the
 *  page can offer a top-up instead of just an error. */
export function failBid(message: string) {
  const d = depositShort(message);
  if (d) return NextResponse.json({ error: friendly(message), code: "deposit_short", need: d.need, have: d.have, topUp: Math.max(0, Math.ceil(d.need - d.have)) }, { status: 402 });
  // a bid in the live room before its conditions were accepted: the room shows them again
  if (message.includes("enter_first")) return NextResponse.json({ error: friendly(message), code: "enter_first" }, { status: 403 });
  return fail(friendly(message), message.includes("terms_outdated") ? 409 : 400);
}
