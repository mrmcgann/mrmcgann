import { ChangeDetectionStrategy, Component, Injector, afterNextRender, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ADS_SWITCH } from '@/lib/adOptions';
import { RECENT_PAGE, recentCountLine, recentKeepLine } from '@/lib/recentWords';
import { SUGGEST_SWITCH } from '@/lib/suggestWords';
import { Ads } from '../../core/ads';
import { Api, type ListLot } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';
import { LotCard } from '../../shared/lot-card';

/**
 * What GET and POST /api/recently-viewed answer (migration 122): the switch, the limits and the listings as cards,
 * (migration 134) the switch for Listings you might like, which are made from them, (migration 135) whether they come
 * by email each week, and (migration 149) the switch for ads based on what they look at.
 */
export interface RecentlyViewed {
  remember: boolean;
  suggest?: boolean;
  suggest_email?: boolean;
  ads?: boolean;
  max: number;
  days: number;
  items: (ListLot & { viewed_at: string })[];
}

/**
 * Recently viewed (/account/recently-viewed; migration 122), the way the reference site keeps them in its account pages: the listings
 * they've looked at while logged in, newest first (closed ones too, as their cards say), with the reference site's switch,
 * "Remember my recent listings", and clearing them all. Turning it off forgets them, so both are asked on the page.
 * Below it (#suggest, migration 134), the switch for Listings you might like: off, none are worked out, and nothing's
 * kept for them either way, so it changes at once. While it's on, the tick for them by email each week (migration 135:
 * the Spam Act's express consent, the same as the 'suggestions' row of the alert settings; unticked until they tick it).
 * And (#ads, migration 149) "Show me ads based on what I look at": off, no business's Dealer Ads are shown to them for
 * where they live or what they looked at (APP 7's simple way out), changed at once, and this browser's ads ask again.
 */
@Component({
  selector: 'tb-recently-viewed',
  imports: [RouterLink, AccountNav, LotCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .rv{display:flex;flex-direction:column;gap:22px;min-width:0}
    .rv-switch{display:flex;flex-direction:column;gap:6px;padding:6px 20px 16px;border-radius:20px;background:var(--panel)}
    .rv-switch p{margin:0;font-size:14px}
    .rv-bar{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between}
    .rv-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .rv-ask span{flex:1 1 260px;font-weight:600}
    .rv-email{display:flex;flex-direction:column;gap:4px;padding-top:10px;border-top:1px solid var(--line)}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="recent" [profile]="session.me()?.profile ?? null" />
        <div class="rv" data-testid="recent-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}.</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (failed()) {
            <div class="empty" data-testid="recent-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            @let d = data()!;
            <div class="rv-switch">
              <label class="rf-switch"><span>{{ w.remember }}</span><input type="checkbox" role="switch" [checked]="d.remember" [disabled]="busy()" (change)="toggle($event)" data-testid="recent-remember" /></label>
              <p class="muted">{{ d.remember ? keep(d) + ' ' + w.rememberHint : w.off }}</p>
            </div>
            @if (asking() === 'off') {
              <div class="rv-ask" role="alert" data-testid="recent-off-ask">
                <span>{{ w.offAsk }}</span>
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="remember(false)" data-testid="recent-off-yes">{{ w.offYes }}</button>
                <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.offNo }}</button>
              </div>
            }
            <div class="rv-switch" id="suggest" data-testid="recent-suggest-box">
              <label class="rf-switch"><span>{{ s.title }}</span><input type="checkbox" role="switch" [checked]="d.suggest !== false" [disabled]="busy()" (change)="suggest($event)" data-testid="recent-suggest" /></label>
              <p class="muted">{{ d.suggest !== false ? s.hint : s.off }}</p>
              @if (d.suggest !== false) {
                <div class="rv-email">
                  <label class="checkrow"><input type="checkbox" [checked]="d.suggest_email === true" [disabled]="busy()" (change)="suggestEmail($event)" data-testid="recent-suggest-email" />{{ s.email }}</label>
                  <p class="muted">{{ s.emailHint }}</p>
                </div>
              }
            </div>
            <div class="rv-switch" id="ads" data-testid="recent-ads-box">
              <label class="rf-switch"><span>{{ a.title }}</span><input type="checkbox" role="switch" [checked]="d.ads !== false" [disabled]="busy()" (change)="personalAds($event)" data-testid="recent-ads" /></label>
              <p class="muted">{{ d.ads !== false ? a.hint : a.off }}</p>
            </div>
            @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0" data-testid="recent-error">{{ e }}</p> }
            <div role="status" class="sr-only">{{ said() }}</div>
            @if (d.remember) {
              @if (d.items.length) {
                <div class="rv-bar">
                  <span class="muted" data-testid="recent-count">{{ countLine(d.items.length) }}</span>
                  <button type="button" class="linkbtn" (click)="asking.set('clear')" data-testid="recent-clear">{{ w.clear }}</button>
                </div>
                @if (asking() === 'clear') {
                  <div class="rv-ask" role="alert" data-testid="recent-clear-ask">
                    <span>{{ w.clearAsk }}</span>
                    <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="clear()" data-testid="recent-clear-yes">{{ w.clearYes }}</button>
                    <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.clearNo }}</button>
                  </div>
                }
                <h2 class="sr-only">Listings</h2>
                <div class="grid" data-testid="recent-lots">@for (l of d.items; track l.id) { <tb-lot-card [lot]="l" /> }</div>
              } @else {
                <div class="empty" data-testid="recent-empty">
                  <span class="muted">{{ w.empty }}</span>
                  <a class="btn btn-dark" routerLink="/auctions">{{ w.browse }}</a>
                </div>
              }
            }
          }
        </div>
      </div>
    </div>
  `,
})
export class RecentlyViewedPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  readonly w = RECENT_PAGE;
  readonly s = SUGGEST_SWITCH;
  readonly a = ADS_SWITCH;
  /** the ads on this browser's pages, asked for only once the switch changes (the page itself shows none) */
  private readonly injector = inject(Injector);
  private readonly fragment = inject(ActivatedRoute).snapshot.fragment;
  readonly countLine = recentCountLine;
  readonly data = signal<RecentlyViewed | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal('');
  /** what's being asked on the page: turning the switch off, or clearing them all */
  readonly asking = signal<'off' | 'clear' | null>(null);

  constructor() {
    privatePage(RECENT_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member('/account/recently-viewed'))) return;
      await this.load();
    });
  }

  keep(d: RecentlyViewed): string {
    return recentKeepLine(d.max, d.days);
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<RecentlyViewed>('/api/recently-viewed')));
      // "About these" on the home page comes to the switch (#suggest), once it's on the page
      if (this.fragment) setTimeout(() => document.getElementById(this.fragment!)?.scrollIntoView());
    } catch {
      this.failed.set(true);
    }
  }

  /** The switch: on at once; off forgets them all, so it's asked first while there's anything to forget. */
  toggle(e: Event): void {
    const box = e.target as HTMLInputElement;
    if (box.checked) { void this.remember(true); return; }
    if (!this.data()?.items.length) { void this.remember(false); return; }
    box.checked = true;
    this.asking.set('off');
  }

  remember(on: boolean): Promise<void> {
    return this.send({ op: 'remember', on }, '');
  }

  clear(): Promise<void> {
    return this.send({ op: 'clear' }, RECENT_PAGE.cleared);
  }

  /** Listings you might like's switch: either way at once (nothing's kept for them, so there's nothing to lose). */
  suggest(e: Event): Promise<void> {
    return this.send({ op: 'suggest', on: (e.target as HTMLInputElement).checked }, '');
  }

  /** The tick for them by email each week: only ever on when they tick it (the API records how they said yes or no). */
  suggestEmail(e: Event): Promise<void> {
    return this.send({ op: 'suggest-email', on: (e.target as HTMLInputElement).checked }, '');
  }

  /** Ads based on what they look at: either way at once, and the ads on this browser's pages ask which are theirs again. */
  async personalAds(e: Event): Promise<void> {
    await this.send({ op: 'ads', on: (e.target as HTMLInputElement).checked }, '');
    void this.injector.get(Ads).loadMine(true);
  }

  private async send(body: Record<string, unknown>, said: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set('');
    try {
      this.data.set(await firstValueFrom(this.api.post<RecentlyViewed>('/api/recently-viewed', body)));
      this.asking.set(null);
      this.said.set(said);
    } catch (e) {
      this.error.set(errorText(e, RECENT_PAGE.saveFailed));
    } finally {
      this.busy.set(false);
    }
  }
}
