import type { Metadata } from "next";
import { getSettingsCached } from "@/lib/cache";
import { ADVERTISE_PAGE as W, AD_SPOTS, AD_SPOT_KEYS, AD_SPOT_MAPS, NEVER_RUN, adSettings, sizeText, sizesFor, type AdSpot } from "@/lib/ads";
import { env } from "@/lib/env";
import { CarArt } from "@/components/CarArt";

export const metadata: Metadata = { title: W.title, description: W.description, alternates: { canonical: "/advertise" } };
export const revalidate = 300;

// Each spot drawn on a little page (AD_SPOT_MAPS, both websites'), so an advertiser sees where it sits.
function SpotMap({ spot }: { spot: AdSpot }) {
  return (
    <div className={`adv-map spot-${spot}`} aria-hidden="true">
      {AD_SPOT_MAPS[spot].map(([l, t, w, h, k], i) => (
        <span key={i} className={k === "ad" ? "adv-ad" : k === "bid" ? "adv-bid" : undefined} style={{ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` }}>
          {k === "bid" ? "Bid box" : null}
        </span>
      ))}
    </div>
  );
}

// Advertise with us: the spots, what we need, what we don't run, how a booking works, and who to ask. Private
// placements only: booked direct with us, no ad networks and no cookies (register section 24). Both websites' words.
export default async function Advertise() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const contact = adSettings(settings.ads).contact || env.supportEmail;
  return (
    <div className="wrap adv">
      <div className="center hero" style={{ gap: 18 }}>
        <span className="eyebrow" style={{ color: "var(--urgent)" }}>{W.eyebrow}</span>
        <h1 className="d2" style={{ maxWidth: 900 }}>{W.heading} <span className="serif" style={{ color: "var(--blue)" }}>{W.headingSerif}</span></h1>
        <p className="lede">{W.lede}</p>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <h2 className="d3">{W.spots}</h2>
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

      <section style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <h2 className="d3">{W.buysTitle}</h2>
        <div className="adv-two" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,280px),1fr))" }}>
          {W.buys.map(([h, t]) => (
            <div key={h} className="adv-panel" style={{ gap: 10 }}><b style={{ fontSize: 22, fontWeight: 800 }}>{h}</b><span style={{ fontSize: 16, lineHeight: 1.55 }}>{t}</span></div>
          ))}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 15 }}>{W.buysNote}</p>
      </section>

      <section className="adv-two">
        <div className="adv-panel">
          <h2 className="d3" style={{ fontSize: 34 }}>{W.needTitle}</h2>
          <ul className="adv-list">{W.need.map(([b, rest]) => <li key={b}><b>{b}</b> {rest}</li>)}</ul>
        </div>
        <div className="adv-panel adv-panel-dark">
          <h2 className="d3" style={{ fontSize: 34, color: "#FFFFFF" }}>{W.neverTitle}</h2>
          <ul className="adv-list">{NEVER_RUN.map((x) => <li key={x}>{x}</li>)}</ul>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, opacity: 0.85 }}>{W.neverNote}</p>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <h2 className="d3">{W.stepsTitle}</h2>
        <ol className="adv-steps">{W.steps.map(([b, rest]) => <li key={b}><b>{b}</b><span className="muted">{rest}</span></li>)}</ol>
      </section>

      <section>
        <div className="adv-book" id="book">
          <span className="ad-ask-tape" aria-hidden="true" />
          <div style={{ display: "flex", flexDirection: "column", gap: 16, position: "relative", zIndex: 1 }}>
            <h2 className="d2">{W.book} <span className="serif">{W.bookSerif}</span></h2>
            <p style={{ fontSize: 19, fontWeight: 500, maxWidth: 560, margin: 0 }}>{W.bookLede}</p>
            <span className="adv-contact">
              <a className="btn btn-dark" href={`mailto:${contact}?subject=${encodeURIComponent(W.emailSubject)}`}>{W.email(contact)}</a>
              <span>{W.call(env.phone)}</span>
            </span>
          </div>
          <span className="adv-book-art" aria-hidden="true"><CarArt type="ute" /></span>
        </div>
      </section>
    </div>
  );
}
