import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { hostOf, ipKey, isBot } from "@/lib/traffic";
import { isSpot } from "@/lib/ads";

export const dynamic = "force-dynamic";

// A banner seen: half of it on screen for a second (AdSlot). One more on the day's total for that banner and spot, and
// nothing else: no visitor code, no IP address, no cookie. From our own pages and real browsers only, and capped per
// network (on this server) so nobody can run a count up.
const seen = new Map<string, { n: number; reset: number }>();
function capped(key: string) {
  const now = Date.now();
  const h = seen.get(key);
  if (!h || h.reset < now) { seen.set(key, { n: 1, reset: now + 3600_000 }); if (seen.size > 50_000) seen.clear(); return false; }
  h.n += 1;
  return h.n > 30;
}

export async function POST(req: Request) {
  if (isBot(req.headers.get("user-agent"))) return new Response(null, { status: 204 });
  const own = hostOf(env.siteUrl);
  const origin = req.headers.get("origin");
  if (!origin || (own && hostOf(origin) !== own && !hostOf(origin)?.endsWith(`.${own}`))) return new Response(null, { status: 403 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 200) return new Response(null, { status: 413 });
  let b: { id?: unknown; s?: unknown };
  try { b = JSON.parse(raw || "{}"); } catch { return new Response(null, { status: 400 }); }
  const id = Number(b.id);
  const spot = b.s;
  if (!Number.isSafeInteger(id) || id <= 0 || !isSpot(spot)) return new Response(null, { status: 400 });
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "0";
  if (capped(`${ipKey(ip)}:${id}`)) return new Response(null, { status: 204 });
  after(async () => { await supabaseAdmin().rpc("ad_count", { p_banner: id, p_spot: spot, p_what: "view" }); });
  return new Response(null, { status: 204 });
}
