import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { money } from '@/lib/format';
import { CAT, navMenus } from '@/lib/categories';
import { DISCOVER_ORDER, HEADER_WORDS, MARKET_CATEGORIES } from '@/lib/marketplace';
import type { CategoryKey } from '@/lib/categories';
import { Logo } from '../shared/logo';
import { SearchBox } from '../shared/search-box';
import { routeOf } from '../shared/links';
import { Session } from '../core/session';
import { Site } from '../core/site';

/**
 * The header, the reference site's way: the logo, a search box on every page ("Search all of Tyrebiter"), then Categories,
 * Watchlist, Favourites, Start a listing, and Sign up and Log in (signed in: Notifications and My Tyrebiter), each an
 * icon over its name; under it, the category menus, Stores and Closing soon, as the reference site's Motors pages have their own
 * row. The menus open on hover and keyboard focus with no script (CSS), so the header is the same for everyone and
 * cached: both sets of the member's links are there, and the page shows one (signed in or not: the tb_in cookie, read
 * before it paints). Their name, balance and counts arrive once the browser has asked who they are. On a phone: the
 * logo, Search, Watchlist, Sign up and Log in (or Notifications and My Tyrebiter) and the menu.
 */
@Component({
  selector: 'tb-site-header',
  imports: [RouterLink, Logo, SearchBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="nav">
      <div class="wrap nav-in">
        <tb-logo />
        <div class="nav-search"><tb-search-box variant="header" [placeholder]="words.search" /></div>
        <nav class="hd-items" aria-label="Your Tyrebiter">
          <button type="button" class="hd-item hd-search" (click)="searchOpen.set(!searchOpen())" [attr.aria-expanded]="searchOpen()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg><span>{{ words.searchShort }}</span>
          </button>
          <div class="nav-group hd-cats">
            <button type="button" class="hd-item" aria-haspopup="true" data-testid="nav-categories">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg><span>{{ words.categories }}</span>
            </button>
            <div class="nav-menu">
              @for (c of cats; track c.key) { <a routerLink="/auctions" [queryParams]="{ cat: c.key }">{{ c.label }}</a> }
            </div>
          </div>
          <a class="hd-item" routerLink="/watchlist" [attr.aria-label]="watchCount() > 0 ? words.watchlist + ', ' + watchCount() + ' listings' : null" data-testid="nav-watchlist">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg><span>{{ words.watchlist }}</span>
            @if (watchCount() > 0) { <span class="badge">{{ watchCount() }}</span> }
          </a>
          <a class="hd-item hd-wide" routerLink="/watchlist" fragment="searches" data-testid="nav-favourites">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg><span>{{ words.favourites }}</span>
          </a>
          <a class="hd-item hd-wide" routerLink="/sell/new" data-testid="nav-list">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></svg><span>{{ words.list }}</span>
          </a>
          <span class="when-out">
            <a class="hd-item" routerLink="/join" data-testid="nav-join">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></svg><span>{{ words.signUp }}</span>
            </a>
            <a class="hd-item" routerLink="/signin" data-testid="nav-signin">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M18.5 4.5 21 7" /></svg><span>{{ words.logIn }}</span>
            </a>
          </span>
          <span class="when-in">
            <a class="hd-item bell" routerLink="/account/notifications" [attr.aria-label]="words.notifications + ', ' + unread() + ' unread'" data-testid="nav-bell">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg><span>{{ words.notifications }}</span>
              @if (unread() > 0) { <span class="badge">{{ unread() > 99 ? '99+' : unread() }}</span> }
            </a>
            <div class="acct">
              <button type="button" class="hd-item" (click)="acctOpen.set(!acctOpen())" [attr.aria-expanded]="acctOpen()" data-testid="nav-account">
                <span class="avatar">{{ first().slice(0, 1).toUpperCase() }}</span><span>{{ words.mine }}</span>
              </button>
              @if (acctOpen()) {
                <div class="acct-menu" (click)="acctOpen.set(false)">
                  @if (email()) { <div class="who">{{ words.loggedInAs }} {{ email() }}</div> }
                  <span class="acct-h">{{ words.mine }}</span>
                  <a routerLink="/watchlist">{{ words.watchlist }}</a>
                  <a routerLink="/watchlist" [queryParams]="{ f: 'winning' }">Bidding</a>
                  <a routerLink="/account" fragment="invoices">Won</a>
                  <a routerLink="/account/recently-viewed">Recently viewed</a>
                  <a routerLink="/sell/dashboard">My listings</a>
                  <a routerLink="/sell/new">{{ words.list }}</a>
                  <a routerLink="/account/balance">Balance{{ balance() }}@if (profile() && !profile()!.authenticated) {<span class="tag" style="background:var(--sun);height:24px;margin-left:6px">Authenticate</span>}</a>
                  <a routerLink="/account/notifications">{{ words.notifications }}</a>
                  <a routerLink="/account">Your details@if (todo() > 0) {<span class="tag" style="background:var(--sun);height:24px;margin-left:6px">{{ todo() }} to do</span>}</a>
                  @if (profile()?.role === 'admin') { <a routerLink="/admin">Admin</a> }
                  <button type="button" (click)="signOut()" data-testid="nav-signout">{{ words.logOut }}</button>
                </div>
              }
            </div>
          </span>
          <button type="button" class="hd-item menu-btn" (click)="menuOpen.set(!menuOpen())" [attr.aria-expanded]="menuOpen()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg><span>{{ words.menu }}</span>
          </button>
        </nav>
      </div>
      @if (searchOpen()) {
        <div class="search-panel" role="dialog" aria-label="Search">
          <div class="wrap" style="display:flex;gap:12px;align-items:flex-start">
            <div style="flex:1;min-width:0"><tb-search-box variant="overlay" [autofocus]="true" [placeholder]="words.search" (done)="searchOpen.set(false)" /></div>
            <button class="pill pill-soft" style="height:52px" (click)="searchOpen.set(false)">Close</button>
          </div>
        </div>
      }
      @if (menuOpen()) {
        <div class="sheet wrap" style="position:absolute;left:0;right:0;top:100%;background:#FFFFFF;border-bottom:1px solid var(--line)" (click)="menuOpen.set(false)">
          @for (g of menus; track g.key) {
            <div class="sheet-group">
              <p class="sheet-head">{{ g.label }}</p>
              @for (item of g.items; track item.href) { <a [routerLink]="item.route.path" [queryParams]="item.route.query">{{ item.label }}</a> }
            </div>
          }
          <a routerLink="/auctions" [queryParams]="{ sort: 'ending' }">Closing soon</a>
          <a routerLink="/stores">Stores</a>
          <a routerLink="/dealers">Dealer directory</a>
          <a routerLink="/sell/new">{{ words.list }}</a>
          <a routerLink="/watchlist">{{ words.watchlist }}</a>
          <a routerLink="/watchlist" fragment="searches">{{ words.favourites }}</a>
          <a routerLink="/account">{{ words.mine }}</a>
          <a routerLink="/finance">Finance</a>
          <a routerLink="/insurance">Insurance</a>
          @if (beside?.report) { <a routerLink="/history-report">Vehicle history report</a> }
          @if (beside?.inspections) { <a routerLink="/inspections">Pre-purchase inspection</a> }
          @if (beside?.mechanics) { <a routerLink="/mechanics">Find a mechanic</a> }
          @if (value) { <a routerLink="/value-my-car">Value my car</a> }
          @if (showroom?.show === 'ours') { <a routerLink="/new-cars">New Car Showroom</a> } @else if (partner; as p) { <a [href]="p.url" target="_blank" rel="noopener noreferrer" [attr.title]="p.opens">New Car Showroom</a> }
          @if (reading) { <a routerLink="/reviews-advice">Reviews &amp; advice</a> }
          <a routerLink="/help">Help</a>
          <span class="when-out"><a routerLink="/signin">{{ words.logIn }}</a><a routerLink="/join">{{ words.signUp }}</a></span>
          <span class="when-in"><a href="/" (click)="$event.preventDefault(); signOut()">{{ words.logOut }}</a></span>
        </div>
      }
    </header>
    <nav class="nav-row2" aria-label="Categories">
      <div class="wrap nav-row2-in">
        <div class="nav-links">
          @for (g of menus; track g.key) {
            <div class="nav-group">
              <a [routerLink]="g.route.path" [queryParams]="g.route.query" class="nav-group-top">{{ g.label }}<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></a>
              <div class="nav-menu">
                @for (item of g.items; track item.href) { <a [routerLink]="item.route.path" [queryParams]="item.route.query">{{ item.label }}</a> }
              </div>
            </div>
          }
          <a routerLink="/stores">Stores</a>
          <a class="nav-wide" routerLink="/auctions" [queryParams]="{ sort: 'ending' }">Closing soon</a>
        </div>
        <div class="nav-links nav-row2-end">
          @if (showroom?.show === 'ours') { <a routerLink="/new-cars" data-testid="nav-showroom">New Car Showroom</a> } @else if (partner; as p) { <a [href]="p.url" target="_blank" rel="noopener noreferrer" [attr.title]="p.opens" data-testid="nav-showroom">New Car Showroom</a> }
          @if (reading) { <a routerLink="/reviews-advice" data-testid="nav-reading">Reviews &amp; advice</a> }
          <div class="nav-group">
            <a routerLink="/finance" class="nav-group-top" data-testid="nav-services">Finance &amp; services<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></a>
            <div class="nav-menu">
              <a routerLink="/finance">Finance</a>
              <a routerLink="/insurance">Insurance</a>
              @if (beside?.report) { <a routerLink="/history-report">Vehicle history report</a> }
              @if (beside?.inspections) { <a routerLink="/inspections">Pre-purchase inspection</a> }
              @if (beside?.mechanics) { <a routerLink="/mechanics">Find a mechanic</a> }
              @if (value) { <a routerLink="/value-my-car">Value my car</a> }
            </div>
          </div>
        </div>
      </div>
    </nav>
  `,
})
export class SiteHeader {
  readonly menus = navMenus(MARKET_CATEGORIES as unknown as CategoryKey[]).map((g) => ({
    key: g.key, label: g.label, route: routeOf(g.href),
    items: g.items.map(([label, href]) => ({ label, href, route: routeOf(href) })),
  }));
  readonly words = HEADER_WORDS;
  /** Categories: every category, in the reference site's order (busiest first). */
  readonly cats = DISCOVER_ORDER.filter((k) => (MARKET_CATEGORIES as readonly string[]).includes(k)).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  /** the pages beside a vehicle, while each is on (migration 160) */
  readonly beside = inject(Site).config.vehicle;
  /** and Value my car, once it can price enough (migration 161) */
  readonly value = inject(Site).config.value;
  /** Reviews & advice once there's something to read, and the New Car Showroom, ours or a partner's (migration 168) */
  readonly reading = inject(Site).config.reading;
  readonly showroom = inject(Site).config.showroom;
  readonly partner = this.showroom?.show === 'partner' ? { url: this.showroom.url, opens: `Opens ${this.showroom.name}'s website` } : null;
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
    if (e.key === '/' && !this.searchOpen() && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
      e.preventDefault();
      // the header's own search box where it shows (a wide screen), else the search over the page
      const box = this.host.nativeElement.querySelector<HTMLInputElement>('.nav-search input');
      if (box && box.offsetParent) box.focus();
      else this.searchOpen.set(true);
    }
  }
}
