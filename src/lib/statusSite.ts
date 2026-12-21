// The status page kept apart from the site (status.<domain>; docs/legal-basis.md section 56): a page on a server of its
// own (a Cloud Storage bucket behind Google's own load balancer, never Fastly, Cloud Run or the database), so members can
// see what's happening even when Tyrebiter itself is down, the way status pages are kept apart from what they report on.
// The API writes status.json there (status_page(), migration 101, with how to reach us) within a minute of each change
// and every few minutes besides; staff can put a notice on it from GitHub when the site can't be used at all
// (.github/workflows/status-notice.yml). This draws the page from the two, in /status's words (statusWords.ts). The
// browser runs this file as it is, with its types stripped (scripts/export-status-site.mjs, which also writes the page
// around it); tests/unit/statussite.test.mjs holds it. Pure, but for start().
import {
  PAGE_STATES, PART_STATES, STATUS_PAGE, STATUS_PARTS, STATUS_SITE_TIMES, statusLabel,
  type PartState, type StatusPage, type StatusPost,
} from "./statusWords.ts";

/** The page's own words (the rest are /status's). */
export const STATUS_SITE = {
  title: `${STATUS_PAGE.title} · Tyrebiter`,
  loading: "Checking how Tyrebiter's going…",
  noScript: "Turn on JavaScript to see how Tyrebiter's going.",
  /** in place of how it's going, when the API has stopped updating the page */
  staleState: "Tyrebiter may not be working properly",
  stale: (when: string) => `This page hasn't been updated since ${when}, so we can't say how each part is going. Try again in a few minutes.`,
  posted: (when: string) => `Posted ${when}`,
  updated: (when: string) => `This page was updated ${when}.`,
  email: "Email us",
  orCall: "or call",
  call: "Call",
  site: "Go to Tyrebiter",
};

/** What staff put on the page from GitHub (notice.json): the API never writes one but "null", to take it down. */
export interface StatusNotice { title: string; body: string; at: string | null }
/** How to reach us, which the API adds to status.json from the business's details. */
export interface StatusContact { site: string | null; email: string | null; phone: string | null }

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Text made safe to put in the page (and in its attributes). */
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const STATES = Object.keys(PAGE_STATES) as PartState[];
const stateOf = (v: unknown): PartState => (STATES.includes(v as PartState) ? (v as PartState) : "ok");

/** When, in /status's words: "Wednesday 23 December, 11:00 am (Brisbane time)"; nothing for a time that isn't one. */
const when = (iso: unknown) => (typeof iso === "string" && !Number.isNaN(Date.parse(iso)) ? STATUS_PAGE.updated(iso) : "");

/** A post as status_page() gives it, or null when it isn't one. */
function postOf(v: unknown): StatusPost | null {
  const p = record(v);
  const kind = p?.kind;
  if (!p || (kind !== "incident" && kind !== "maintenance") || !text(p.title)) return null;
  return {
    id: Number(p.id) || 0, kind, title: text(p.title), impact: p.impact === "major" || p.impact === "minor" ? p.impact : null, status: text(p.status),
    parts: list(p.parts).filter((x): x is string => typeof x === "string"),
    starts_at: text(p.starts_at), ends_at: text(p.ends_at) || null, resolved_at: text(p.resolved_at) || null, created_at: text(p.created_at), updated_at: text(p.updated_at),
    updates: list(p.updates).map(record).filter((u): u is Record<string, unknown> => !!u).map((u) => ({ status: text(u.status), body: text(u.body), at: text(u.at) })),
  };
}

/** status.json as the page reads it: status_page() and how to reach us; null when it isn't one. */
export function readStatus(v: unknown): (StatusPage & { contact: StatusContact }) | null {
  const p = record(v);
  if (!p || typeof p.at !== "string" || !when(p.at)) return null;
  const c = record(p.contact);
  const site = text(c?.site);
  const email = text(c?.email);
  return {
    at: p.at, state: stateOf(p.state),
    parts: list(p.parts).map(record).filter((x): x is Record<string, unknown> => !!x && typeof x.key === "string").map((x) => ({ key: String(x.key), state: stateOf(x.state) })),
    current: list(p.current).map(postOf).filter((x): x is StatusPost => !!x),
    past: list(p.past).map(postOf).filter((x): x is StatusPost => !!x),
    contact: {
      // only ever a link to a web page or an email address: never anything a browser would run
      site: /^https:\/\/[^\s"'<>]+$/i.test(site) ? site : null,
      email: /^[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+$/.test(email) ? email : null,
      phone: /\d/.test(text(c?.phone)) && !text(c?.phone).startsWith("[") ? text(c?.phone) : null,
    },
  };
}

/** notice.json as the page reads it, or null (nothing posted, taken down, or not one). */
export function readNotice(v: unknown): StatusNotice | null {
  const n = record(v);
  if (!n || !text(n.title) || !text(n.body)) return null;
  return { title: text(n.title), body: text(n.body), at: when(n.at) ? text(n.at) : null };
}

/** Whether the API has stopped updating the page: nothing for a quarter of an hour, by the time the server gave. */
export const isStale = (at: string, now: number) => !(now - Date.parse(at) <= STATUS_SITE_TIMES.staleMinutes * 60_000);

function postHtml(p: StatusPost): string {
  const affects = p.parts.length ? ` · ${STATUS_PAGE.affects(p.parts)}` : "";
  const window = p.kind === "maintenance" && p.starts_at ? `<p>${esc(STATUS_PAGE.when(p.starts_at, p.ends_at))}</p>` : "";
  const ups = p.updates.map((u) => `<li><b>${esc(statusLabel(p.kind, u.status))}</b><p>${esc(u.body)}</p><span class="muted small">${esc(when(u.at))}</span></li>`).join("");
  return `<article class="st-post"><h3>${esc(p.title)}</h3><p class="muted">${esc(statusLabel(p.kind, p.status))}${esc(affects)}</p>${window}`
    + (ups ? `<ul class="st-ups">${ups}</ul>` : "") + "</article>";
}

const section = (id: string, title: string, inner: string) => `<div class="st-section" role="region" aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2>${inner}</div>`;

/** How to reach us, under the page: "Something not working for you that isn't here? Email us or call 1300 …". */
function reachHtml(c: StatusContact | null): string {
  const email = c?.email ? `<a href="mailto:${esc(c.email)}">${esc(STATUS_SITE.email)}</a>` : "";
  const phone = c?.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ""))}">${esc(c.phone)}</a>` : "";
  const how = email && phone ? `${email} ${esc(STATUS_SITE.orCall)} ${phone}` : email || (phone ? `${esc(STATUS_SITE.call)} ${phone}` : "");
  const help = how ? `<p class="st-help">${esc(STATUS_PAGE.help)} ${how}.</p>` : "";
  return help + (c?.site ? `<p><a href="${esc(c.site)}">${esc(STATUS_SITE.site)}</a></p>` : "");
}

/**
 * The page under its heading, from status.json and notice.json as they came (anything else is read as nothing) and the
 * time now by the server that sent status.json: a notice staff put up first; then the status as /status shows it (how
 * it's going, what's happening, the maintenance planned, each part, the last 30 days). Once the API has stopped updating
 * it, it no longer says how Tyrebiter is going (only that it may not be working, and since when), but still what was
 * posted. Without status.json, that we couldn't load it. Everything from the two files is escaped.
 */
export function statusSiteHtml(status: unknown, notice: unknown, now: number): string {
  const page = readStatus(status);
  const n = readNotice(notice);
  const out: string[] = [];
  if (n) {
    out.push(`<div class="st-notice" role="alert"><h2>${esc(n.title)}</h2><p>${esc(n.body)}</p>${n.at ? `<p class="small">${esc(STATUS_SITE.posted(when(n.at)))}</p>` : ""}</div>`);
  }
  if (!page) {
    out.push(`<p class="notice">${esc(STATUS_PAGE.failed)}</p>`);
    return out.join("");
  }
  const updated = when(page.at);
  const stale = isStale(page.at, now);
  if (stale) {
    out.push(`<div class="st-stale" role="status"><p class="st-head st-minor">${esc(STATUS_SITE.staleState)}</p><p>${esc(STATUS_SITE.stale(updated))}</p></div>`);
  } else {
    out.push(`<p class="st-head st-${page.state}" role="status">${esc(PAGE_STATES[page.state])}</p>`);
  }
  const incidents = page.current.filter((p) => p.kind === "incident");
  const planned = page.current.filter((p) => p.kind === "maintenance");
  if (incidents.length) out.push(section("st-now-h", STATUS_PAGE.nowTitle, incidents.map(postHtml).join("")));
  if (planned.length) out.push(section("st-planned-h", STATUS_PAGE.plannedTitle, planned.map(postHtml).join("")));
  if (!stale) {
    const parts = STATUS_PARTS.map(([key, label]) => {
      const state = page.parts.find((x) => x.key === key)?.state ?? "ok";
      return `<li class="st-part"><span class="st-name">${esc(label)}</span><span class="tag st-${state}">${esc(PART_STATES[state])}</span></li>`;
    }).join("");
    out.push(section("st-parts-h", STATUS_PAGE.partsTitle, `<ul class="st-parts">${parts}</ul>`));
  }
  out.push(section("st-past-h", STATUS_PAGE.pastTitle, page.past.length ? page.past.map(postHtml).join("") : `<p class="muted">${esc(STATUS_PAGE.noPast)}</p>`));
  out.push(`<p class="st-closes">${esc(STATUS_PAGE.closes)}</p>`);
  if (!stale) out.push(`<p class="muted small">${esc(STATUS_SITE.updated(updated))}</p>`);
  out.push(reachHtml(page.contact));
  return out.join("");
}

/** The time now by the server that answered (its Date, plus the Age of a copy the CDN kept), so a phone's clock being
 *  out never makes the page say Tyrebiter isn't working; the browser's own clock without them. */
export function serverNow(headers: { get(name: string): string | null }, fallback: number): number {
  const date = Date.parse(headers.get("date") ?? "");
  if (Number.isNaN(date)) return fallback;
  const age = Number(headers.get("age") ?? "0");
  return date + (Number.isFinite(age) && age > 0 ? age * 1000 : 0);
}

type Answer = { ok: boolean; headers: { get(name: string): string | null }; json(): Promise<unknown> };

/** The page's two files, read afresh, and the time by the server that sent status.json. */
export async function loadStatus(get: (path: string) => Promise<Answer>, clock: () => number): Promise<{ status: unknown; notice: unknown; now: number }> {
  const [s, n] = await Promise.all([get("status.json").catch(() => null), get("notice.json").catch(() => null)]);
  const status = s?.ok ? await s.json().catch(() => null) : null;
  const notice = n?.ok ? await n.json().catch(() => null) : null;
  return { status, notice, now: s?.ok ? serverNow(s.headers, clock()) : clock() };
}

/** In the browser (the page's script calls it): draws the page now and every minute after, changing it only when what
 *  it says has changed. */
export function start(doc: Document, win: Window): void {
  const box = doc.getElementById("tb-status");
  if (!box) return;
  let shown = "";
  const draw = async () => {
    try {
      const { status, notice, now } = await loadStatus((path) => win.fetch(path, { cache: "no-cache" }), () => Date.now());
      const html = statusSiteHtml(status, notice, now);
      if (html !== shown) {
        box.innerHTML = html;
        shown = html;
      }
    } catch {
      // the next minute's try
    }
  };
  void draw();
  win.setInterval(() => void draw(), STATUS_SITE_TIMES.refreshSeconds * 1000);
}
