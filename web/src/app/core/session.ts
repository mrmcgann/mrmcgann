import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Profile } from '@/lib/types';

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
  readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  /** What /api/me said (null until it's been asked, and always on the server). */
  readonly me = signal<Me | null>(null);
  /** Whether someone's signed in: null until the browser has looked. */
  readonly signedIn = signal<boolean | null>(null);
  readonly profile = computed(() => this.me()?.profile ?? null);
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
    // signed in, but the pass has run out (it lasts an hour): a fresh one from the refresh cookie, then ask again
    if (!me.user && this.hasCookie() && (await this.refresh())) me = await this.fetchMe();
    this.me.set(me);
    this.mark(!!me.user);
    return me;
  }

  private fetchMe(): Promise<Me> {
    return firstValueFrom(this.http.get<Me>('/api/me'));
  }

  /** A fresh pass from the refresh cookie, one at a time: false when they have to sign in again. */
  refresh(): Promise<boolean> {
    this.refreshing ??= firstValueFrom(this.http.post('/api/auth/refresh', {}))
      .then(() => true, () => false)
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Signed in just now (signing in, joining, a code or an emailed link): the header and every page see it. */
  signedInNow(): Promise<Me> {
    this.mark(true);
    return this.load(true);
  }

  /** A member's own page: the member, or (signed out) off to sign in, and back here after. */
  async member(back: string): Promise<Me | null> {
    const me = await this.load().catch(() => NOBODY);
    if (me.user) return me;
    await this.router.navigate(['/signin'], { queryParams: { next: back }, replaceUrl: true });
    return null;
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.http.post('/api/auth/signout', {})).catch(() => undefined);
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
