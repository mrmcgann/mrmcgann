// The new website's security headers (web/src/server.ts): the first website's rules (next.config.ts) for the stack
// behind Fastly, where everything comes from our own address. Nothing else may load; each page's few inline scripts
// (the signed-in marker, Angular's event replay, the critical-CSS loader) are allowed by their fingerprint, worked
// out from the page as it's sent, so an injected script never runs. The reference site does the same with script hashes.

import { VIDEO_ORIGIN } from "./listingVideo.ts";

/** The headers every answer gets: pages, files and the search engines' files. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-DNS-Prefetch-Control": "off",
};

// (a browser ends a script at its first closing tag, whatever else is written in that tag)
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module"]);

/** The scripts written into a page (not loaded from a file) that a browser runs. JSON blocks (Angular's state, the
 *  structured data for search engines) are data, not code, and need no permission. */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(SCRIPT)) {
    const attrs = m[1] || "";
    if (/\ssrc\s*=/i.test(" " + attrs)) continue;
    const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] || "").toLowerCase();
    if (!JS_TYPES.has(type)) continue;
    out.push(m[2]);
  }
  return out;
}

/** The address part of a link (https://host:port), or "" when it isn't one: what a policy names. */
export function originOf(url: string | null | undefined): string {
  try { const u = new URL(url || ""); return u.protocol === "https:" || u.protocol === "http:" ? u.origin : ""; } catch { return ""; }
}

/** A page's content security policy: our own address for everything, its inline scripts by fingerprint (base64
 *  SHA-256), and the photos' address when they come from somewhere else (a local or preview run). */
export function contentSecurityPolicy(scriptHashes: readonly string[], opts: { https: boolean; media?: readonly string[] }): string {
  const media = [...new Set((opts.media || []).map(originOf).filter(Boolean))].map((o) => " " + o).join("");
  return [
    "default-src 'self'",
    `script-src 'self'${[...new Set(scriptHashes)].map((h) => ` 'sha256-${h}'`).join("")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${media}`,
    `media-src 'self' blob:${media}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    // a listing's video plays in YouTube's privacy-enhanced player, framed only once a buyer presses Play (migration 124);
    // on every page, since a page opened from another keeps the first one's policy
    `frame-src ${VIDEO_ORIGIN}`,
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
