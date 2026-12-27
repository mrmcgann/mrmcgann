import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map } from 'rxjs';
import { DEALER_DAYS, DEALER_HOME, DEALER_NAV, INBOX_PAGE, dealerDays, inboxWaiting } from '@/lib/dealerWords';
import { TEAM_SHELL, hasRight, pageRight, roleName } from '@/lib/teamWords';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { DealerData } from './data';

/**
 * The dealer dashboard (/dealer, migration 76; the reference site's dealer tool), around each of its pages: the period (the last 7,
 * 14, 30 or 90 days, in the address as ?days=), the spreadsheet of the stock, and the menu (the dashboard, the stock and
 * the reports, the inbox with how many emails and questions are waiting, the team). For a member with a store, and
 * everyone on its team (migration 80): the menu shows the pages their role has, and a page it doesn't says so. Signed
 * out, they're sent to log in first; with no business, to set up a store (or see their invitations).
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
          @if (data.dash(); as d) {
            <p class="lede" style="margin:0" data-testid="dealer-business">@if (member(); as m) { {{ shell.onTeam(d.store.name, m) }} } @else { {{ d.store.name }} }</p>
          }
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
          @for (n of nav(); track n[0]) {
            <a [routerLink]="n[0]" [queryParams]="{ days: data.days() }" [class.on]="on(n[0])" [attr.aria-current]="on(n[0]) ? 'page' : null"
              [attr.data-testid]="'dealer-nav-' + n[0].slice(1).replace('/', '-')">{{ n[1] }}@if (n[0] === '/dealer/inbox' && waiting() > 0) {<span class="dl-badge" data-testid="dealer-inbox-count"><span
                aria-hidden="true">{{ waiting() }}</span><span class="sr-only">{{ inboxWords.waiting(waiting()) }}</span></span>}@if (n[0] === '/dealer/chat' && chats() > 0) {<span class="dl-badge"
                data-testid="dealer-chat-count"><span aria-hidden="true">{{ chats() }}</span><span class="sr-only">{{ inboxWords.chatsWaiting(chats()) }}</span></span>}</a>
          }
        </nav>
        <div class="dealer-page">
          @if (data.noStore()) {
            <div class="empty" data-testid="dealer-no-store"><span>{{ w.noStore }}</span><a class="btn btn-dark" routerLink="/account/store">{{ w.noStoreLink }}</a>
              <a class="blue" routerLink="/account/teams" style="font-weight:700" data-testid="dealer-invites-link">{{ shell.invites }} ›</a></div>
          } @else if (data.failed()) {
            <div class="empty" data-testid="dealer-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="data.load()">{{ w.again }}</button></div>
          } @else if (!data.dash()) {
            <p class="muted" data-testid="dealer-checking">{{ w.checking }}</p>
          } @else if (!allowed()) {
            <div class="empty" data-testid="dealer-no-right"><span>{{ shell.noRight }}</span></div>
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
  readonly shell = TEAM_SHELL;
  /** the menu: the pages their role has (the owner's: all of them) */
  readonly nav = computed(() => DEALER_NAV.filter(([href]) => hasRight(this.data.access(), pageRight(href))));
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
  /** live chat's number in the menu: chats waiting on an answer (migration 137) */
  readonly chats = computed(() => Math.max(0, Math.floor(Number(this.data.inbox()?.chats) || 0)));
  /** someone on the business's team (not its owner): their role, beside the business's name */
  readonly member = computed(() => (this.data.access()?.role && this.data.access()!.role !== 'owner' ? roleName(this.data.access()!.role) : null));
  /** the page they're on is one their role has */
  readonly allowed = computed(() => hasRight(this.data.access(), pageRight(this.path())));

  constructor() {
    privatePage(DEALER_HOME.title);
    afterNextRender(async () => {
      if (!(await this.session.member(this.router.url))) return;
      // who they are to the business first: no business, and there's nothing more to ask for
      const access = await this.data.loadAccess();
      if (!access) return;
      // the numbers for the period in the address, and again whenever it changes
      this.days$.pipe(takeUntilDestroyed(this.destroy)).subscribe((d) => void this.data.load(d));
      // and the inbox's number for the menu, once, when their role has the inbox
      if (hasRight(access, 'leads')) void this.data.loadInbox();
    });
  }

  on(href: string): boolean {
    const p = this.path();
    return href === '/dealer' ? p === '/dealer' : p === href || p.startsWith(`${href}/`);
  }
}
