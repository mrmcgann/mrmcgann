import { NextResponse } from "next/server";
import { after } from "next/server";
import { getPartnersCached } from "@/lib/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { referralTarget } from "@/lib/finance";
import { personClicked } from "@/lib/traffic";
import { allow, clientIp } from "@/lib/ratelimit";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
const SOURCES = new Set(["lot", "finance", "insurance", "invoice", "app"]);

// Outbound link to a partner (lender, insurer). Counts the click for billing, then sends the
// person on with the vehicle and loan details filled in. Partner pages open in a new tab.
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = new URL(req.url);
  const p = (await getPartnersCached()).find((x) => x.slug === slug);
  if (!p?.referral_url) return NextResponse.redirect(new URL("/finance", env.siteUrl), 302);
  const { lot, source, target } = referralTarget(p.referral_url, u.searchParams);
  // Count real people once per partner per day: skip bots, link previews and browser prefetches.
  const h = req.headers;
  if (personClicked(h.get("user-agent"), [h.get("purpose"), h.get("sec-purpose"), h.get("x-purpose")])) {
    const ip = await clientIp();
    after(async () => {
      if (!(await allow(`click:${p.id}:${ip}`, 1, 86400))) return;
      await supabaseAdmin().from("partner_clicks").insert({ partner_id: p.id, lot_id: lot, source: source && SOURCES.has(source) ? source : null });
    });
  }
  let res: NextResponse;
  try { res = NextResponse.redirect(new URL(target), 302); } catch { return NextResponse.redirect(new URL(p.kind === "insurance" ? "/insurance" : "/finance", env.siteUrl), 302); }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
