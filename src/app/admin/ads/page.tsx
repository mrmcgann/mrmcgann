import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { AdminAction } from "@/components/AdminAction";
import { AD_SPOTS, adSettings, bannerStatus, brisbaneDate, isSpot, sizesFor, type AdSpot } from "@/lib/ads";
import { adImageUrl } from "@/lib/photos";
import { SpotsForm } from "./SpotsForm";
import { BannerForm, type BannerRow } from "./BannerForm";

export const dynamic = "force-dynamic";

type Row = BannerRow & { created_at: string; ad_banner_private: { name: string; advertiser: string | null; link: string; deal: string | null; note: string | null; checks: string[]; checked_at: string | null } | null };
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Brisbane" }) : "");

// Our ad spots (migration 43): which are on, the banners in them (paid ads first, then ours), and how each is doing.
// Private placements only: no ad network, no outside scripts, no cookies.
export default async function Ads({ searchParams }: { searchParams: Promise<{ b?: string }> }) {
  await requireAdmin();
  const { b } = await searchParams;
  const db = supabaseAdmin();
  const since = brisbaneDate(new Date(Date.now() - 30 * 86400e3).toISOString());
  const [{ data: set }, { data: rows }, { data: stats }] = await Promise.all([
    db.from("settings").select("value").eq("key", "ads").maybeSingle(),
    db.from("ad_banners").select("*, ad_banner_private(*)").order("created_at", { ascending: false }).limit(500),
    db.from("ad_stats").select("banner_id, views, clicks").gte("day", since).limit(20000),
  ]);
  const settings = adSettings(set?.value);
  const banners = ((rows || []) as unknown as Row[]).map((r) => ({ ...r, priv: Array.isArray(r.ad_banner_private) ? r.ad_banner_private[0] : r.ad_banner_private }));
  const now = Date.now();
  const totals = new Map<number, { views: number; clicks: number }>();
  for (const s of (stats || []) as { banner_id: number; views: number; clicks: number }[]) {
    const t = totals.get(s.banner_id) || { views: 0, clicks: 0 };
    t.views += s.views; t.clicks += s.clicks;
    totals.set(s.banner_id, t);
  }
  const runningIn = (spot: AdSpot) => banners.filter((x) => x.spots.includes(spot) && bannerStatus({ ...x, checked: !!x.priv?.checked_at }, now) === "Running").length;
  const editing = b ? banners.find((x) => String(x.id) === b) || null : null;

  return (
    <>
      <h1 className="d2">Ads.</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>Banners we place ourselves, in the spots Trade Me uses: the home page, between and beside search results, listing pages and watchlists. A spot shows a paid ad first, then one of our own promotions, then (if you tick it) an &ldquo;Ad space&rdquo; card that sends businesses to <Link className="blue" href="/advertise">Advertise with us</Link>. No ad networks and no cookies: every ad is ours to check.</p>

      <SpotsForm value={settings} running={Object.fromEntries((Object.keys(AD_SPOTS) as AdSpot[]).map((s) => [s, runningIn(s)])) as Record<AdSpot, number>} />

      {editing && <BannerForm key={editing.id} banner={{ ...editing, priv: editing.priv || null }} />}

      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="ad-banners">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>Banners</h2>
        <p className="hint" style={{ margin: 0 }}>Views count when half the banner has been on screen for a second; clicks when someone follows it. Last 30 days, Brisbane time. Send advertisers these totals: they never get anything about who saw their ad.</p>
        {banners.length ? (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead><tr><th>Banner</th><th>Spots</th><th>Dates</th><th>Status</th><th>Last 30 days</th><th /></tr></thead>
              <tbody>{banners.map((x) => {
                const t = totals.get(x.id) || { views: 0, clicks: 0 };
                const status = bannerStatus({ ...x, checked: !!x.priv?.checked_at }, now);
                const thumb = x.images[sizesFor(x.spots.filter(isSpot))[0]];
                return (
                  <tr key={x.id}>
                    <td style={{ minWidth: 260 }}>
                      <span style={{ display: "flex", gap: 12, alignItems: "center" }}>
                        {thumb ? <img src={adImageUrl(thumb)} alt="" style={{ width: 96, height: 48, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} /> : null}
                        <span><b>{x.priv?.name || `Banner ${x.id}`}</b><br /><span className="muted">{x.kind === "paid" ? x.priv?.advertiser || "Paid ad" : "Our own"}{x.priv?.deal ? ` · ${x.priv.deal}` : ""}</span></span>
                      </span>
                    </td>
                    <td>{x.spots.filter(isSpot).map((s) => AD_SPOTS[s].label).join(", ")}</td>
                    <td>{day(x.starts_at)}{x.ends_at ? ` to ${day(x.ends_at)}` : " onwards"}</td>
                    <td><span className="status-pill" style={{ background: status === "Running" ? "var(--mint)" : status === "Booked" ? "var(--sky)" : undefined }}>{status}</span></td>
                    <td>{t.views.toLocaleString("en-AU")} views · {t.clicks.toLocaleString("en-AU")} clicks{t.views ? <span className="muted"> · {(Math.round((t.clicks / t.views) * 1000) / 10).toLocaleString("en-AU")}%</span> : null}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <Link className="btn btn-soft" style={{ height: 38, fontSize: 13, padding: "0 14px", marginRight: 6 }} href={`/admin/ads?b=${x.id}#banner`}>Edit</Link>
                      {x.active && <AdminAction action="ad-stop" payload={{ bannerId: x.id }} label="Stop" tone="bad" confirmText="Take it down now?" />}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : <span className="muted">No banners yet. Add one below: a paid ad, or one of our own (for example &ldquo;List your boat with us&rdquo;).</span>}
      </div>

      {!editing && <BannerForm banner={null} />}
    </>
  );
}
