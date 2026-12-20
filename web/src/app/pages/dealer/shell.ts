import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map } from 'rxjs';
import { DEALER_DAYS, DEALER_HOME, DEALER_NAV, INBOX_PAGE, dealerDays, inboxWaiting } from '@/lib/dealerWords';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { DealerData } from './data';

/**
 * The dealer dashboard (/dealer, migration 76; Trade Me's DealerBase), around each of its pages: the period (the last 7,
 * 14, 30 or 90 days, in the address as ?days=), the spreadsheet of the stock, and the menu (the dashboard, the stock and
 * the reports, the inbox with how many emails and questions are waiting). For a member with a store: signed out, they're
 * sent to log in first; without a store, to set one up.
 * The numbers are asked for in the browser, once a period, and shared by the pages (DealerData).
 */
@Component({
  selector: 'tb-dealer',
  imports: [RouterLink, RouterOutlet],
  providers: [DealerData],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .dl-badge{min-width:22px;height:22px;padding:0 7px;border-radius:11px;background:var(--blue);color:#FFFFFF;font-size:12px;font-weight:800;
      display:inline-flex;align-items:center;justify-content:center;margin-left:8px}
  `,
  template: `
    <div class="wrap" data-testid="dealer-shell">
      <div class="dealer-head">
        <div class="dealer-titles">
          <h1 class="d2">{{ w.title }}</h1>
          @if (data.dash(); as d) { <p class="lede" style="margin:0">{{ d.store.name }}</p> }
        </div>
        <div class="dealer-tools">
          <nav class="seg" aria-label="Period">
            @for (d of periods; track d) {
              <a [routerLink]="[]" [queryParams]="{ days: d }" [class.on]="d === data.days()" [attr.aria-current]="d === data.days() ? 'true' : null" [attr.data-testid]="'dealer-days-' + d">{{ w.period(d) }}</a>
            }
          </nav>
          @if (data.dash()) { <a class="btn btn-soft" [href]="sheet()" data-testid="dealer-csv">{{ w.download }}</a> }
        </div>
      </div>
      <div class="acctgrid dealer-grid">
        <nav class="side-nav" aria-label="Dealer dashboard" style="display:flex">
          <span class="h">{{ w.navHead }}</span>
          @for (n of nav; track n[0]) {
            <a [routerLink]="n[0]" [queryParams]="{ days: data.days() }" [class.on]="on(n[0])" [attr.aria-current]="on(n[0]) ? 'page' : null"
              [attr.data-testid]="'dealer-nav-' + n[0].slice(1).replace('/', '-')">{{ n[1] }}@if (n[0] === '/dealer/inbox' && waiting() > 0) {<span class="dl-badge" data-testid="dealer-inbox-count"><span
                aria-hidden="true">{{ waiting() }}</span><span class="sr-only">{{ inboxWords.waiting(waiting()) }}</span></span>}</a>
          }
        </nav>
        <div class="dealer-page">
          @if (data.noStore()) {
            <div class="empty" data-testid="dealer-no-store"><span>{{ w.noStore }}</span><a class="btn btn-dark" routerLink="/account/store">{{ w.noStoreLink }}</a></div>
          } @else if (data.failed()) {
            <div class="empty" data-testid="dealer-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="data.load()">{{ w.again }}</button></div>
          } @else if (!data.dash()) {
            <p class="muted" data-testid="dealer-checking">{{ w.checking }}</p>
          } @else {
            <router-outlet />
          }
        </div>
      </div>
    </div>
  `,
})
export class DealerShell {
  readonly data = inject(DealerData);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly w = DEALER_HOME;
  readonly nav = DEALER_NAV;
  readonly periods = DEALER_DAYS;
  private readonly destroy = inject(DestroyRef);
  /** the period in the address (?days=: 30 when it isn't there) */
  private readonly days$ = inject(ActivatedRoute).queryParamMap.pipe(map((m) => dealerDays(m.get('days'))), distinctUntilChanged());
  /** the page's address (the menu marks the page they're on) */
  private readonly path = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url.split(/[?#]/)[0])),
    { initialValue: this.router.url.split(/[?#]/)[0] });
  readonly sheet = computed(() => `/api/dealer/stock.csv?days=${this.data.days()}`);
  readonly inboxWords = INBOX_PAGE;
  /** the inbox's number in the menu: new emails and questions waiting */
  readonly waiting = computed(() => inboxWaiting(this.data.inbox()));

  constructor() {
    privatePage(DEALER_HOME.title);
    afterNextRender(async () => {
      if (!(await this.session.member(this.router.url))) return;
      // the numbers for the period in the address, and again whenever it changes
      this.days$.pipe(takeUntilDestroyed(this.destroy)).subscribe((d) => void this.data.load(d));
      // and the inbox's number for the menu, once
      void this.data.loadInbox();
    });
  }

  on(href: string): boolean {
    const p = this.path();
    return href === '/dealer' ? p === '/dealer' : p === href || p.startsWith(`${href}/`);
  }
}
