import type { Metadata } from "next";
import { getSettingsCached } from "@/lib/cache";
import { AD_SPOTS, AD_SPOT_KEYS, NEVER_RUN, adSettings, sizeText, sizesFor, type AdSpot } from "@/lib/ads";
import { env } from "@/lib/env";
import { CarArt } from "@/components/CarArt";

export const metadata: Metadata = {
  title: "Advertise with us",
  description: "Banner spots on Tyrebiter, booked direct with us: the home page, between and beside search results, listing pages and watchlists.",
  alternates: { canonical: "/advertise" },
};
export const revalidate = 300;

// Each spot drawn on a little page, so an advertiser sees where it sits: [left, top, width, height] in % of the page,
// "ad" for the spot itself and "bid" for the bid box it stays away from.
const MAPS: Record<AdSpot, [number, number, number, number, ("ad" | "bid")?][]> = {
  home: [[0, 0, 100, 7], [32, 13, 36, 4], [20, 19, 60, 6], [30, 28, 40, 5], [8, 37, 26, 15], [37, 37, 26, 15], [66, 37, 26, 15], [8, 57, 84, 17, "ad"], [8, 79, 19.5, 15], [29.5, 79, 19.5, 15], [51, 79, 19.5, 15], [72.5, 79, 19.5, 15]],
  search: [[0, 0, 100, 7], [4, 12, 18, 84], [26, 12, 22, 20], [50, 12, 22, 20], [74, 12, 22, 20], [26, 35, 22, 20], [50, 35, 22, 20], [74, 35, 22, 20], [26, 58, 70, 9, "ad"], [26, 70, 22, 20], [50, 70, 22, 20], [74, 70, 22, 20]],
  rail: [[0, 0, 100, 7], [4, 12, 15, 84], [22, 12, 17, 20], [41, 12, 17, 20], [60, 12, 17, 20], [22, 35, 17, 20], [41, 35, 17, 20], [60, 35, 17, 20], [22, 58, 17, 20], [41, 58, 17, 20], [60, 58, 17, 20], [80, 12, 16, 48, "ad"]],
  lot: [[0, 0, 100, 7], [4, 11, 92, 30], [4, 46, 56, 4], [4, 53, 48, 3], [4, 59, 52, 3], [4, 65, 27, 8], [33, 65, 27, 8], [4, 78, 56, 12, "ad"], [65, 46, 31, 36, "bid"]],
  watch: [[0, 0, 100, 7], [4, 12, 17, 40], [25, 12, 71, 12], [25, 27, 71, 12], [25, 42, 71, 12], [25, 58, 71, 10, "ad"], [25, 74, 34, 17], [62, 74, 34, 17]],
};

function SpotMap({ spot }: { spot: AdSpot }) {
  return (
    <div className={`adv-map spot-${spot}`} aria-hidden="true">
      {MAPS[spot].map(([l, t, w, h, k], i) => (
        <span key={i} className={k === "ad" ? "adv-ad" : k === "bid" ? "adv-bid" : undefined} style={{ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` }}>
          {k === "bid" ? "Bid box" : null}
        </span>
      ))}
    </div>
  );
}

// Advertise with us: the spots, what we need, what we don't run, how a booking works, and who to ask. Private
// placements only: booked direct with us, no ad networks and no cookies (register section 24).
export default async function Advertise() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const contact = adSettings(settings.ads).contact || env.supportEmail;
  return (
    <div className="wrap adv">
      <div className="center hero" style={{ gap: 18 }}>
        <span className="eyebrow" style={{ color: "var(--urgent)" }}>Advertise with Tyrebiter</span>
        <h1 className="d2" style={{ maxWidth: 900 }}>Your brand, <span className="serif" style={{ color: "var(--blue)" }}>where people buy and sell.</span></h1>
        <p className="lede">Banner spots on Tyrebiter, booked direct with us. No agencies, no ad networks and nothing that follows people around the web: your banner, on the pages people use to find, compare and bid on cars, boats, caravans, trucks and more.</p>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <h2 className="d3">Five spots.</h2>
        <div className="adv-spots">
          {AD_SPOT_KEYS.map((s) => (
            <div key={s} className="adv-spot">
              <SpotMap spot={s} />
              <b className="adv-spot-h">{AD_SPOTS[s].label}</b>
              <span className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>{AD_SPOTS[s].where}</span>
              <span className="adv-sizes">{sizesFor([s]).map((z) => <span key={z}>{sizeText(z)}</span>)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="adv-two">
        <div className="adv-panel">
          <h2 className="d3" style={{ fontSize: 34 }}>What we need.</h2>
          <ul className="adv-list">
            <li><b>A banner for each size</b> your spots use: exactly that size, or twice it for sharper screens.</li>
            <li><b>JPEG, PNG, WebP or GIF</b>, up to 300 KB each. Keep words and logos clear of the rounded corners.</li>
            <li><b>Your link</b>: a secure page (https) that matches the ad and works on a phone.</li>
            <li><b>A line saying what it says</b>, for people who use screen readers.</li>
            <li><b>Your dates</b>, by the week.</li>
          </ul>
        </div>
        <div className="adv-panel adv-panel-dark">
          <h2 className="d3" style={{ fontSize: 34, color: "#FFFFFF" }}>What we don&apos;t run.</h2>
          <ul className="adv-list">{NEVER_RUN.map((x) => <li key={x}>{x}</li>)}</ul>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, opacity: 0.85 }}>Every ad is marked &ldquo;Advertisement&rdquo; and checked by us before it runs. An advertiser of credit, insurance or anything else that needs a licence shows it as the law requires.</p>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <h2 className="d3">How booking works.</h2>
        <ol className="adv-steps">
          <li><b>Tell us the spots and weeks you want.</b><span className="muted">We check what&apos;s free and send you the price.</span></li>
          <li><b>Confirm the booking.</b><span className="muted">A one-page booking: spots, dates, price and the ad rules.</span></li>
          <li><b>Send your banners and link.</b><span className="muted">We check them against the rules and set them to start on your date.</span></li>
          <li><b>See how it went.</b><span className="muted">We send you views and clicks: totals only, never who saw it.</span></li>
        </ol>
      </section>

      <section>
        <div className="adv-book">
          <span className="ad-ask-tape" aria-hidden="true" />
          <div style={{ display: "flex", flexDirection: "column", gap: 16, position: "relative", zIndex: 1 }}>
            <h2 className="d2">Book a <span className="serif">spot.</span></h2>
            <p style={{ fontSize: 19, fontWeight: 500, maxWidth: 560, margin: 0 }}>Email us the spots and weeks you&apos;d like, and your website. We&apos;ll come back with the price and a booking.</p>
            <span className="adv-contact">
              <a className="btn btn-dark" href={`mailto:${contact}?subject=${encodeURIComponent("Advertising on Tyrebiter")}`}>Email {contact}</a>
              <span>or call {env.phone}</span>
            </span>
          </div>
          <span className="adv-book-art" aria-hidden="true"><CarArt type="ute" /></span>
        </div>
      </section>
    </div>
  );
}
