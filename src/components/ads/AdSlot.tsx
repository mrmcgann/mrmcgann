"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CarArt } from "@/components/CarArt";
import { useAds } from "@/components/ads/AdsContext";
import { AD_ASK, AD_LABEL, AD_SIZES, adFor, adFreePath, boxFor, type AdSpot, type Banner } from "@/lib/ads";
import { adImageUrl } from "@/lib/photos";

// One of our ad spots (src/lib/ads.ts): a paid banner, else one of our own, else (where staff have chosen it) the
// "Ad space" card that links to /advertise; else nothing at all. The space is set by CSS before anything loads
// (container queries on .ad), so nothing on the page moves when the banner arrives. The picture is chosen in the
// browser, from the space the spot actually has, and a view is counted once half of it has been on screen for a
// second. Clicks go through /go/ad/<id>, which counts them and sends people on.
// (a native ad among the listings, migration 120, and the large banner or video, migration 146, are the new website's: no
// page here places one)
const SHAPE: Record<AdSpot, string> = { home: "ad ad-wide ad-bill", search: "ad ad-wide", rail: "ad ad-tall", lot: "ad ad-wide", watch: "ad ad-wide", native: "ad ad-wide", large: "ad ad-wide" };
const MEDIA = { phone: "(max-width: 599px)", wide: "(min-width: 600px)", xwide: "(min-width: 1680px)" } as const;

export function AdSlot({ spot, n = 0, only, className }: { spot: AdSpot; n?: number; only?: keyof typeof MEDIA; className?: string }) {
  const { settings, banners } = useAds();
  const path = usePathname() || "/";
  const ref = useRef<HTMLElement>(null);
  const [live, setLive] = useState(false); // in the browser: the clock, the screen and the space are known
  const [roll, setRoll] = useState(0); // which banner, when several share a spot
  const [fits, setFits] = useState(true); // false when `only` doesn't match this screen
  const [width, setWidth] = useState(0);

  useEffect(() => {
    setLive(true);
    setRoll(Math.floor(Math.random() * 1000));
    if (!only) return;
    const mq = window.matchMedia(MEDIA[only]);
    const on = () => setFits(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [only]);
  const pick = adFreePath(path) || !fits ? null : adFor(spot, settings, banners, live ? Date.now() : null, n + roll);
  const showing = !pick ? "" : pick.show === "ask" ? "ask" : `banner-${pick.banner.id}`;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [showing]);

  if (!pick) return null;
  const label = pick.show === "ask" ? AD_LABEL.ask : AD_LABEL[pick.banner.kind];
  return (
    <aside ref={ref} className={`${SHAPE[spot]}${only ? ` ad-only-${only}` : ""}${className ? ` ${className}` : ""}`} data-spot={spot} aria-label={label}>
      <div className="ad-fig">
        <span className="ad-tag">{label}</span>
        {pick.show === "ask" ? <AskCard spot={spot} /> : <BannerBox spot={spot} banner={pick.banner} width={live ? width : 0} />}
      </div>
    </aside>
  );
}

function BannerBox({ spot, banner, width }: { spot: AdSpot; banner: Banner; width: number }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useViewCount(ref, banner.id, spot);
  const size = boxFor(spot, width);
  const src = banner.images[size];
  return (
    <a ref={ref} className="ad-box ad-banner" href={`/go/ad/${banner.id}?s=${spot}`} target={banner.external ? "_blank" : undefined}
      rel={banner.external ? "sponsored noopener" : "sponsored"} data-testid={`ad-${spot}`}>
      {width > 0 && src ? <img src={adImageUrl(src)} alt={banner.alt} width={AD_SIZES[size].w} height={AD_SIZES[size].h} loading="lazy" decoding="async" />
        : <span className="sr-only">{banner.alt}</span>}
    </a>
  );
}

// The card a spot shows while nothing's booked in it: on-brand, plainly ours, and a way to book it (AD_ASK, both websites').
function AskCard({ spot }: { spot: AdSpot }) {
  return (
    <Link className={`ad-box ad-ask ask-${spot}`} href="/advertise" data-testid={`ad-${spot}`}>
      <span className="ad-ask-tape" aria-hidden="true" />
      <span className="ad-ask-copy">
        <b className="ad-ask-h">{AD_ASK.heading} <span className="serif">{AD_ASK.headingSerif}</span></b>
        <span className="ad-ask-p">{AD_ASK.lede}</span>
        <span className="ad-ask-list">{AD_ASK.points.map((x) => <span key={x}>{x}</span>)}</span>
      </span>
      <span className="ad-ask-go">{AD_ASK.go}</span>
      <span className="ad-ask-art" aria-hidden="true"><CarArt type="truck" /></span>
    </Link>
  );
}

const optedOut = () => {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
};

// A view: half the banner on screen for a second, counted once per page. Totals only (/api/ads/seen keeps a count per
// banner, spot and day, and nothing about who saw it); browsers that ask not to be tracked aren't counted at all.
function useViewCount(ref: React.RefObject<HTMLElement | null>, id: number, spot: AdSpot) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || optedOut()) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver(([e]) => {
      if (e.intersectionRatio >= 0.5) {
        timer ??= setTimeout(() => {
          io.disconnect();
          const body = JSON.stringify({ id, s: spot });
          try { if (navigator.sendBeacon?.("/api/ads/seen", new Blob([body], { type: "text/plain" }))) return; } catch { /* fall through */ }
          fetch("/api/ads/seen", { method: "POST", body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(() => {});
        }, 1000);
      } else if (timer) { clearTimeout(timer); timer = null; }
    }, { threshold: [0, 0.5, 1] });
    io.observe(el);
    return () => { io.disconnect(); if (timer) clearTimeout(timer); };
  }, [ref, id, spot]);
}
