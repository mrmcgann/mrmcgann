import { ChangeDetectionStrategy, Component, HostListener, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { navMenus } from '@/lib/vehicles';
import { MARKET_CATEGORIES } from '@/lib/marketplace';
import type { CategoryKey } from '@/lib/vehicles';
import { Logo } from '../shared/logo';
import { SearchBox } from '../shared/search-box';
import { routeOf } from '../shared/links';

/**
 * The header, the Trade Me way: the category menus, stores, search, "List an item", then the member's own links. The
 * menus open on hover and keyboard focus with no script (CSS), so the header is the same for everyone and cached.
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
          <a class="pill hide-sm" routerLink="/signin" style="background:transparent">Sign in</a>
          <a class="pill pill-dark" routerLink="/join">Join free</a>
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

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.searchOpen.set(false); this.menuOpen.set(false); }
    const t = e.target as HTMLElement | null;
    if (e.key === '/' && !this.searchOpen() && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) { e.preventDefault(); this.searchOpen.set(true); }
  }
}
