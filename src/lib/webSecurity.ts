// The new website's security headers (web/src/server.ts): everything comes from our own address, and nothing else may load. The only
// scripts a browser runs are files we built and the few lines we write into a page ourselves (the signed-in marker, Angular's event
// replay), each by its fingerprint. One that got into a page any other way isn't given one (ourScripts()), so no browser runs it; text is
// never turned into markup by our own scripts either (trusted types); and what a browser refuses to do for a page of ours, it tells us
// (/api/blocked). Our own robot looks at our pages the way anybody gets them every few minutes, and says if anything in them isn't what we
// built (the API's Early/OurPages.cs). The reference site does the same with script hashes.

import { VIDEO_ORIGIN } from "./listingVideo.ts";

/** The headers every answer gets: pages, files and the search engines' files. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // nothing of a device's that we don't use (a log-in with a passkey is ours alone; a video's player asks for its own)
  "Permissions-Policy": ["camera", "microphone", "geolocation", "payment", "usb", "serial", "hid", "midi", "magnetometer", "gyroscope", "accelerometer", "display-capture",
    "local-fonts", "idle-detection", "screen-wake-lock", "xr-spatial-tracking", "window-management"]
    .map((f) => `${f}=()`).concat("publickey-credentials-get=(self)", "publickey-credentials-create=(self)").join(", "),
  // no other site can open one of our windows and hold on to it, put anything of ours in a page of its own, or share a process with us
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Origin-Agent-Cluster": "?1",
  "X-Permitted-Cross-Domain-Policies": "none",
  "X-DNS-Prefetch-Control": "off",
  "Reporting-Endpoints": 'blocked="/api/blocked"',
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

/** Angular's last line in a page that isn't ready yet: which presses to keep until it is. Only ever this, with the names of events in it. */
const KEEPS_PRESSES = /^window\.__jsaction_bootstrap\(document\.body,"ng",\[(?:"[a-z]+"(?:,"[a-z]+")*)?\],\[(?:"[a-z]+"(?:,"[a-z]+")*)?\]\);?$/;

/** A page's own scripts, and any that aren't. `built`: what's written into the page as it was built (the marker, and Angular's own). */
export function ourScripts(html: string, built: ReadonlySet<string>): { ours: string[]; others: string[] } {
  const ours: string[] = [], others: string[] = [];
  for (const code of inlineScripts(html)) (built.has(code) || KEEPS_PRESSES.test(code.trim()) ? ours : others).push(code);
  return { ours, others };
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
    "default-src 'none'",
    `script-src 'self'${[...new Set(scriptHashes)].map((h) => ` 'sha256-${h}'`).join("")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${media}`,
    `media-src 'self' blob:${media}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    // a listing's video plays in YouTube's privacy-enhanced player, framed only once a buyer presses Play (migration 124);
    // on every page, since a page opened from another keeps the first one's policy
    `frame-src ${VIDEO_ORIGIN}`,
    "worker-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    // a script of ours never turns words into markup or an address into a script, except where Angular's own cleaning has been over it
    "require-trusted-types-for 'script'",
    "trusted-types angular angular#bundler angular#unsafe-bypass",
    "report-uri /api/blocked",
    "report-to blocked",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
