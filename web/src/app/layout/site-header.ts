import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { money } from '@/lib/format';
import { navMenus } from '@/lib/vehicles';
import { MARKET_CATEGORIES } from '@/lib/marketplace';
import type { CategoryKey } from '@/lib/vehicles';
import { Logo } from '../shared/logo';
import { SearchBox } from '../shared/search-box';
import { routeOf } from '../shared/links';
import { Session } from '../core/session';

/**
 * The header, the Trade Me way: the category menus, stores, search, "List an item", then the member's own links. The
 * menus open on hover and keyboard focus with no script (CSS), so the header is the same for everyone and cached: both
 * sets of the member's links are there, and the page shows one (signed in or not: the tb_in cookie, read before it
 * paints). Their name, balance and counts arrive once the browser has asked who they are.
 */
@Component({
  selector: 'tb-site-header',
  imports: [RouterLink, Logo, SearchBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="nav">
      <div class="wrap nav-in">
        <tb-logo />
        <nav class="nav-links" aria-label="Main">
          @for (g of menus; track g.key) {
            <div class="nav-group">
              <a [routerLink]="g.route.path" [queryParams]="g.route.query" class="nav-group-top">{{ g.label }}<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 9 7 7 7-7" /></svg></a>
              <div class="nav-menu">
                @for (item of g.items; track item.href) { <a [routerLink]="item.route.path" [queryParams]="item.route.query">{{ item.label }}</a> }
              </div>
            </div>
          }
          <a routerLink="/stores">Stores</a>
        </nav>
        <div class="nav-right">
          <button class="icon-btn" (click)="searchOpen.set(!searchOpen())" aria-label="Search" [attr.aria-expanded]="searchOpen()">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
          </button>
          <a class="pill pill-blue hide-xs" routerLink="/sell/new" data-testid="nav-list">List an item</a>
          <span class="when-out">
            <a class="pill hide-sm" routerLink="/signin" style="background:transparent" data-testid="nav-signin">Sign in</a>
            <a class="pill pill-dark" routerLink="/join">Join free</a>
          </span>
          <span class="when-in">
            <a class="icon-btn bell" routerLink="/account/notifications" [attr.aria-label]="'Notifications, ' + unread() + ' unread'" data-testid="nav-bell">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
              @if (unread() > 0) { <span class="badge">{{ unread() > 99 ? '99+' : unread() }}</span> }
            </a>
            <a class="icon-btn hide-xs" routerLink="/watchlist" [attr.aria-label]="'Watchlist, ' + watchCount() + ' listings'">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
              @if (watchCount() > 0) { <span class="badge">{{ watchCount() }}</span> }
            </a>
            <div class="acct">
              <button class="pill pill-soft" (click)="acctOpen.set(!acctOpen())" [attr.aria-expanded]="acctOpen()" style="padding-left:6px" data-testid="nav-account">
                <span class="avatar">{{ first().slice(0, 1).toUpperCase() }}</span><span class="hide-sm">{{ first() }}</span>
              </button>
              @if (acctOpen()) {
                <div class="acct-menu" (click)="acctOpen.set(false)">
                  @if (email()) { <div class="who">Signed in as {{ email() }}</div> }
                  <span class="acct-h">My Tyrebiter</span>
                  <a routerLink="/watchlist">Watchlist</a>
                  <a routerLink="/watchlist" [queryParams]="{ f: 'winning' }">Bidding</a>
                  <a routerLink="/account" fragment="invoices">Won</a>
                  <a routerLink="/sell/dashboard">My listings</a>
                  <a routerLink="/sell/new">List an item</a>
                  <a routerLink="/account/balance">Balance{{ balance() }}@if (profile() && !profile()!.authenticated) {<span class="tag" style="background:var(--sun);height:24px;margin-left:6px">Authenticate</span>}</a>
                  <a routerLink="/account/notifications">Notifications</a>
                  <a routerLink="/account">Your details@if (todo() > 0) {<span class="tag" style="background:var(--sun);height:24px;margin-left:6px">{{ todo() }} to do</span>}</a>
                  @if (profile()?.role === 'admin') { <a routerLink="/admin">Admin</a> }
                  <button type="button" (click)="signOut()" data-testid="nav-signout">Sign out</button>
                </div>
              }
            </div>
          </span>
          <button class="icon-btn menu-btn" (click)="menuOpen.set(!menuOpen())" aria-label="Menu" [attr.aria-expanded]="menuOpen()">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg>
          </button>
        </div>
      </div>
      @if (searchOpen()) {
        <div class="search-panel" role="dialog" aria-label="Search">
          <div class="wrap" style="display:flex;gap:12px;align-items:flex-start">
            <div style="flex:1;min-width:0"><tb-search-box variant="overlay" [autofocus]="true" (done)="searchOpen.set(false)" /></div>
            <button class="pill pill-soft" style="height:52px" (click)="searchOpen.set(false)">Close</button>
          </div>
        </div>
      }
      @if (menuOpen()) {
        <div class="sheet wrap" style="position:absolute;left:0;right:0;top:60px;background:#FFFFFF;border-bottom:1px solid var(--line)" (click)="menuOpen.set(false)">
          @for (g of menus; track g.key) {
            <div class="sheet-group">
              <p class="sheet-head">{{ g.label }}</p>
              @for (item of g.items; track item.href) { <a [routerLink]="item.route.path" [queryParams]="item.route.query">{{ item.label }}</a> }
            </div>
          }
          <a routerLink="/auctions" [queryParams]="{ sort: 'ending' }">Closing soon</a>
          <a routerLink="/stores">Stores</a>
          <a routerLink="/sell/new">List an item</a>
          <a routerLink="/watchlist">Watchlist</a>
          <a routerLink="/account">My Tyrebiter</a>
          <a routerLink="/help">Help</a>
          <span class="when-out"><a routerLink="/signin">Sign in</a><a routerLink="/join">Join free</a></span>
          <span class="when-in"><a href="/" (click)="$event.preventDefault(); signOut()">Sign out</a></span>
        </div>
      }
    </header>
  `,
})
export class SiteHeader {
  readonly menus = navMenus(MARKET_CATEGORIES as unknown as CategoryKey[]).map((g) => ({
    key: g.key, label: g.label, route: routeOf(g.href),
    items: g.items.map(([label, href]) => ({ label, href, route: routeOf(href) })),
  }));
  readonly searchOpen = signal(false);
  readonly menuOpen = signal(false);
  readonly acctOpen = signal(false);
  private readonly session = inject(Session);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  readonly profile = this.session.profile;
  readonly email = computed(() => this.session.me()?.user?.email || '');
  readonly first = computed(() => this.profile()?.first_name || 'Account');
  readonly unread = computed(() => Number(this.profile()?.unread || 0));
  readonly watchCount = computed(() => Number(this.profile()?.watch_count || 0));
  readonly todo = computed(() => this.session.me()?.missing.length || 0);
  readonly balance = computed(() => {
    const b = this.profile()?.balance;
    if (b === null || b === undefined) return '';
    const n = Number(b) || 0;
    return ` · ${n < 0 ? '−' : ''}${money(Math.abs(n), Math.round(n * 100) % 100 !== 0)}`;
  });

  signOut() {
    this.acctOpen.set(false);
    this.menuOpen.set(false);
    void this.session.signOut();
  }

  @HostListener('document:click', ['$event'])
  onClick(e: MouseEvent) {
    const acct = this.host.nativeElement.querySelector('.acct');
    if (this.acctOpen() && acct && !acct.contains(e.target as Node)) this.acctOpen.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.searchOpen.set(false); this.menuOpen.set(false); this.acctOpen.set(false); }
    const t = e.target as HTMLElement | null;
    if (e.key === '/' && !this.searchOpen() && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) { e.preventDefault(); this.searchOpen.set(true); }
  }
}
