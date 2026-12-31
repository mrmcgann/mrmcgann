import { DestroyRef, ErrorHandler, Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { counted } from '@/lib/traffic';
import { isNoise } from '@/lib/errorTrack';
import { Session } from './session';

/** Where a visit started: the referring site, the tagged link's utm_* and the first page. */
interface Entry { r: string | null; u: { s: string | null; m: string | null; c: string | null }; l: string }

const store = (s: 'local' | 'session'): Storage | null => { try { return s === 'local' ? window.localStorage : window.sessionStorage; } catch { return null; } };
const read = (s: 'local' | 'session', k: string): Entry | null => { try { return JSON.parse(store(s)?.getItem(k) || 'null') as Entry | null; } catch { return null; } };
const write = (s: 'local' | 'session', k: string, v: unknown): void => { try { store(s)?.setItem(k, JSON.stringify(v)); } catch { /* a private window */ } };

/** A browser asking not to be tracked (Global Privacy Control or Do Not Track) isn't counted. */
function optedOut(): boolean {
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.globalPrivacyControl === true || n.doNotTrack === '1';
}

/** POSTed as text, so a page being left still sends it (a beacon), and never as a request the page waits on. */
function send(path: '/api/t' | '/api/errors', body: Record<string, unknown>): void {
  const data = JSON.stringify(body);
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(path, new Blob([data], { type: 'text/plain' }))) return;
  } catch { /* fall through */ }
  fetch(path, { method: 'POST', body: data, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => undefined);
}

/** Where this visit started, kept for the visit (and the very first one kept for good, for "identify"). */
function entry(): Entry {
  const now = read('session', 'tb_entry');
  if (now) return now;
  const q = new URLSearchParams(window.location.search);
  const e: Entry = { r: document.referrer || null, u: { s: q.get('utm_source'), m: q.get('utm_medium'), c: q.get('utm_campaign') }, l: window.location.pathname };
  write('session', 'tb_entry', e);
  if (!read('local', 'tb_ft')) write('local', 'tb_ft', e);
  return e;
}

/**
 * The site's own counters, as the first website's Tracker: each page viewed (by its path; a new search on the same page
 * isn't another view), each search (a description of the filters, never typed words, which could hold anything) and,
 * once for each member in each browser, where they first came from. They go to POST /api/t for Insights, a store's
 * monthly numbers and the dealer dashboard: no cookies of ours, no addresses kept, nothing from the staff pages or a
 * page reached through a private link, and nothing at all from a browser asking not to be tracked. Browser only.
 */
@Injectable({ providedIn: 'root' })
export class Counters {
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private started = false;
  private last: string | null = null;

  constructor() {
    // a search waiting to settle goes with the app (and so with each test's: it never lands in the next one's count)
    inject(DestroyRef).onDestroy(() => {
      if (this.searching) clearTimeout(this.searching);
      this.searching = null;
    });
  }

  /** Once, after the first page is on screen (the app's root): this page, then each one after it. */
  start(): void {
    if (!this.browser || this.started) return;
    this.started = true;
    this.view(window.location.pathname);
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((e) => this.view(e.urlAfterRedirects.split(/[?#]/)[0] || '/'));
    if (this.session.hasCookie()) void this.session.load().then((me) => { if (me.user) this.identify(me.user.id); }).catch(() => undefined);
  }

  private member(): 0 | 1 { return this.session.signedIn() || this.session.hasCookie() ? 1 : 0; }

  private view(path: string): void {
    if (path === this.last) return;
    this.last = path;
    if (optedOut() || !counted(path)) return;
    const e = entry();
    send('/api/t', { k: 'view', p: path, r: e.r, u: e.u, m: this.member() });
  }

  private searching: ReturnType<typeof setTimeout> | null = null;

  /**
   * A search: what was searched (the filters in words) and how many matched, once the filters have settled for a moment
   * (dragging a slider is one search, not twenty). A newer search in that moment takes its place.
   */
  search(q: string, n: number | null, wait = 1500): void {
    if (!this.browser) return;
    if (this.searching) clearTimeout(this.searching);
    this.searching = null;
    if (!q || optedOut() || !counted(window.location.pathname)) return;
    this.searching = setTimeout(() => {
      this.searching = null;
      const e = entry();
      send('/api/t', { k: 'search', p: window.location.pathname, r: e.r, u: e.u, m: this.member(), q, n });
    }, wait);
  }

  /** A new member: where they first came from, once for each member and browser (the server keeps it for two weeks' members only). */
  identify(userId: string): void {
    if (!this.browser || optedOut()) return;
    const flag = `tb_id_${userId}`;
    try { if (store('local')?.getItem(flag)) return; } catch { return; }
    const ft = read('local', 'tb_ft') || entry();
    send('/api/t', { k: 'identify', r: ft.r, u: ft.u, l: ft.l });
    try { store('local')?.setItem(flag, '1'); } catch { /* a private window */ }
  }
}

/** What an error says about itself: its name, message and stack (or the thing thrown, in words). */
function fields(x: unknown): { name: string; message: string; stack: string } {
  if (x instanceof Error) return { name: x.name, message: x.message, stack: x.stack || '' };
  let message: string;
  try { message = typeof x === 'string' ? x : JSON.stringify(x) ?? String(x); } catch { message = String(x); }
  return { name: 'Error', message, stack: '' };
}

/**
 * Errors in people's browsers, to Admin → Site health (POST /api/errors), as the first website's ErrorReporter: each
 * different one once a page, at most 5, never a browser extension's or a dropped connection's (isNoise), and the server
 * cleans every report of personal details before it keeps anything. Angular hands this every error it catches, and
 * (provideBrowserGlobalErrorListeners) the window's own and unhandled promise rejections. Still logged as before.
 */
@Injectable()
export class ReportingErrorHandler extends ErrorHandler {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sent = new Set<string>();

  override handleError(error: unknown): void {
    super.handleError(error);
    if (!this.browser) return;
    try {
      const f = fields(error);
      if (!f.message || isNoise(f) || this.sent.size >= 5) return;
      const key = `${f.name}|${f.message}`.slice(0, 300);
      if (this.sent.has(key)) return;
      this.sent.add(key);
      send('/api/errors', { m: f.message.slice(0, 1500), n: (f.name || 'Error').slice(0, 100), s: f.stack.slice(0, 4000), p: window.location.pathname, k: 'error', r: document.documentElement.dataset['release'] });
    } catch { /* reporting must never cause an error itself */ }
  }
}
