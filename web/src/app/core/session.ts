import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Profile } from '@/lib/types';
import { noAnswer, waitBefore } from '@/lib/steady';
import { Steady } from './steady';

/** Our own bank account, for a top-up by bank transfer (empty BSB and account: top-ups are by card only). */
export interface Bank { name: string; bsb: string; account: string; payId: string | null }

/** What joining and topping up need to know (/api/me's config), signed in or not. */
export interface MeConfig {
  stripe: boolean;
  testMode: boolean;
  sms: boolean;
  payId: boolean;
  payMode: string;
  bank: Bank;
  /** who signs members in: "own" (our own, with passkeys and the security page) or "supabase", until the data move */
  signin?: 'own' | 'supabase';
  /** the companies we use that aren't answering just now, and what to say where one's needed (src/lib/outside.ts) */
  trouble?: { key: string; line: string }[];
}

/** The member as /api/me gives it: who they are, their profile (me()), their member name and the joining steps left. */
export interface Me {
  user: { id: string; email: string } | null;
  profile: Profile | null;
  memberName: string | null;
  missing: number[];
  watched: number[];
  config: MeConfig;
}

const NOBODY: Me = {
  user: null, profile: null, memberName: null, missing: [1, 2, 3, 4], watched: [],
  config: { stripe: false, testMode: false, sms: false, payId: false, payMode: 'direct', bank: { name: '', bsb: '', account: '', payId: null } },
};

/** The tb_in cookie: someone's signed in in this browser. It holds nothing else (the sign-in itself is HttpOnly). */
const SIGNED_IN = /(?:^|;\s*)tb_in=/;

/**
 * Who's signed in, in the browser. Pages are rendered the same for everyone (and cached at the edge), so the server
 * never knows: the tb_in cookie says someone is (index.html marks the page before it paints, so the header never
 * flickers), and /api/me says who, once the page is running. Signing in, joining and emailed links all end here.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly steady = inject(Steady);
  readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  /** What /api/me said (null until it's been asked, and always on the server). */
  readonly me = signal<Me | null>(null);
  /** Whether someone's signed in: null until the browser has looked. */
  readonly signedIn = signal<boolean | null>(null);
  readonly profile = computed(() => this.me()?.profile ?? null);
  /** why nobody can pay by card just now (Stripe isn't answering us), or null */
  readonly cardsDown = computed(() => this.me()?.config?.trouble?.find((t) => t.key === 'stripe')?.line ?? null);
  private asked: Promise<Me> | null = null;
  private refreshing: Promise<boolean> | null = null;

  hasCookie(): boolean {
    return this.browser && SIGNED_IN.test(document.cookie);
  }

  /** Once, after the first render in the browser (the app's root). */
  start(): void {
    const on = this.hasCookie();
    this.mark(on);
    if (on) void this.load();
  }

  /** /api/me, asked once and shared by every page; `again` asks afresh after something changed. */
  load(again = false): Promise<Me> {
    if (!this.browser) return Promise.resolve(NOBODY);
    if (this.asked && !again) return this.asked;
    const asked = this.ask();
    this.asked = asked;
    asked.catch(() => { if (this.asked === asked) this.asked = null; });
    return asked;
  }

  private async ask(): Promise<Me> {
    let me = await this.fetchMe();
    // signed in, but the pass has run out (it lasts a quarter of an hour): a fresh one from the refresh cookie, then ask again
    if (!me.user && this.hasCookie() && (await this.refresh())) me = await this.fetchMe();
    this.me.set(me);
    this.mark(!!me.user);
    return me;
  }

  /** (asked for until there's an answer: core/steady.ts) */
  private fetchMe(): Promise<Me> {
    return firstValueFrom(this.http.get<Me>('/api/me'));
  }

  /**
   * A fresh pass from the refresh cookie, one at a time: false when they have to sign in again, which only we can say. While
   * we aren't answering it's asked for again and again, and they stay signed in.
   */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.renew().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async renew(): Promise<boolean> {
    for (let tries = 1; ; tries++) {
      try {
        await firstValueFrom(this.http.post('/api/auth/refresh', {}));
        return true;
      } catch (e) {
        if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) return false;
        const again = e instanceof HttpErrorResponse ? e.headers.get('Retry-After') : null;
        await firstValueFrom(this.steady.rest(waitBefore('reads', tries, Math.random(), again)!));
      }
    }
  }

  /** Something they paid for by card was refused because Stripe isn't answering: every page says so from now, and offers what works. */
  noticed(code: string | null): void {
    if (code === 'cards_down') void this.load(true).catch(() => undefined);
  }

  /** Signed in just now (signing in, joining, a code or an emailed link): the header and every page see it. */
  signedInNow(): Promise<Me> {
    this.mark(true);
    return this.load(true);
  }

  /**
   * A member's own page: the member, or (signed out: we said so) off to sign in, and back here after. When we couldn't say who
   * they are, nothing: the page stays as it is, and the strip across the top says why.
   */
  async member(back: string): Promise<Me | null> {
    const me = await this.load().catch(() => null);
    if (!me || me.user) return me;
    await this.router.navigate(['/signin'], { queryParams: { next: back }, replaceUrl: true });
    return null;
  }

  /** they pressed Log out, and we couldn't be reached to do it (shared/trouble-strip.ts says so) */
  readonly stillIn = signal(false);

  /** Logging out is ours to do (their pass is in cookies a page can't touch), so nobody's told they're out until we've said so. */
  async signOut(): Promise<void> {
    this.stillIn.set(false);
    for (let tries = 1; ; tries++) {
      const e: unknown = await firstValueFrom(this.http.post('/api/auth/signout', {})).then(() => null, (x: unknown) => x);
      if (!(e instanceof HttpErrorResponse) || (e.status >= 400 && e.status < 500)) break;
      const wait = noAnswer(e.status, e.error) ? waitBefore('presses', tries, Math.random()) : null;
      if (wait === null) {
        this.stillIn.set(true);
        return;
      }
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    this.asked = null;
    this.me.set(null);
    this.mark(false);
    await this.router.navigateByUrl('/');
  }

  private mark(on: boolean): void {
    this.signedIn.set(on);
    if (this.browser) document.documentElement.classList.toggle('tb-in', on);
  }
}
