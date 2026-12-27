import { Injectable, PLATFORM_ID, afterNextRender, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Session } from './session';

/** This browser's choice under Refine, kept only here. */
export const DELIVER_TO_KEY = 'tb-deliver-to';

// a state's code, as the address and Refine's list give them; what isn't one shows no estimate (cardShipping() reads it
// against the states itself)
const stateOf = (v: unknown): string | null => {
  const s = String(v ?? '').trim().toUpperCase();
  return /^[A-Z]{2,3}$/.test(s) ? s : null;
};

/**
 * Where the buyer's delivering to, for search results' shipping (migration 94; the reference site's "delivery location"): the state
 * chosen under Refine in this browser, else the state of the member's address (the reference site's "most recent account address");
 * null while we don't know, and always on the server, so a page hydrates as the server drew it. Kept only in this
 * browser: nothing about where someone is reaches the server or the edge's cache. It starts itself after the first render
 * once a card or Refine first asks for it, so the site's first download never carries it.
 */
@Injectable({ providedIn: 'root' })
export class DeliverTo {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly session = inject(Session);
  private readonly chosen = signal<string | null>(null);
  private readonly started = signal(false);
  /** the state of the member's address (null signed out, or without one) */
  readonly home = computed(() => (this.started() ? stateOf(this.session.profile()?.state) : null));
  /** the state chosen here, else the member's */
  readonly state = computed(() => (this.started() ? this.chosen() ?? this.home() : null));

  constructor() {
    if (this.browser) afterNextRender(() => this.start());
  }

  /** Once, in the browser, after the first render: read the choice, and follow other tabs' changes. */
  start(): void {
    if (!this.browser || this.started()) return;
    this.chosen.set(this.read());
    this.started.set(true);
    window.addEventListener('storage', (e) => { if (e.key === DELIVER_TO_KEY || e.key === null) this.chosen.set(this.read()); });
  }

  private read(): string | null {
    try { return stateOf(localStorage.getItem(DELIVER_TO_KEY)); } catch { return null; }
  }

  /** A state chosen under Refine, or none (back to the member's own). */
  set(state: string | null): void {
    const s = stateOf(state);
    this.chosen.set(s);
    try {
      if (s) localStorage.setItem(DELIVER_TO_KEY, s);
      else localStorage.removeItem(DELIVER_TO_KEY);
    } catch { /* private mode: it just won't be remembered */ }
  }
}
