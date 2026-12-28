import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ADVERTISING_PAGE } from '@/lib/adCampaigns';
import { API_MENU } from '@/lib/apiMenu';
import { LOGIN_SECURITY } from '@/lib/authWords';
import { CHAT_WORDS } from '@/lib/chatWords';
import { RECENT_PAGE } from '@/lib/recentWords';
import { SAVED_CARDS_PAGE } from '@/lib/savedCards';
import { AUTOPAY_PAGE } from '@/lib/autopay';
import { INVOICING_PAGE } from '@/lib/billing';
import { DEALER_HOME } from '@/lib/dealerWords';
import { TEAMS_PAGE } from '@/lib/teamWords';
import type { Profile } from '@/lib/types';
import { Session } from '../core/session';
import { Site } from '../core/site';

export type AccountPage = 'account' | 'advertising' | 'api' | 'autopay' | 'balance' | 'cards' | 'chats' | 'couriers' | 'invoicing' | 'notifications' | 'recent' | 'reports' | 'security' | 'store' | 'teams' | 'watchlist';

/** My Tyrebiter's side menu, the way the reference site's is: buying, selling, and the account with its balance. */
@Component({
  selector: 'tb-account-nav',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <nav class="side-nav" aria-label="My Tyrebiter">
      <span class="h">Buying</span>
      <a routerLink="/watchlist" [class.on]="current() === 'watchlist'">Watchlist@if (count() != null) {<span>{{ count() }}</span>}</a>
      <a routerLink="/watchlist" [queryParams]="{ f: 'winning' }">Bidding</a>
      <a routerLink="/account" fragment="invoices">Won</a>
      <a routerLink="/account/chats" [class.on]="current() === 'chats'" data-testid="nav-chats">{{ chats }}</a>
      <a routerLink="/watchlist" fragment="searches">Saved searches</a>
      <a routerLink="/watchlist" fragment="sellers">Favourite sellers</a>
      <a routerLink="/account/recently-viewed" [class.on]="current() === 'recent'" data-testid="nav-recent">{{ recent }}</a>
      @if (reportsOn || profile()?.reports || current() === 'reports') { <a routerLink="/account/reports" [class.on]="current() === 'reports'" data-testid="nav-reports">{{ reports }}</a> }
      <span class="h">Selling</span>
      <a routerLink="/sell/dashboard">My listings</a>
      <a routerLink="/sell">List an item</a>
      @if (couriersOn || profile()?.couriers || current() === 'couriers') { <a routerLink="/account/couriers" [class.on]="current() === 'couriers'" data-testid="nav-couriers">{{ couriers }}</a> }
      <a routerLink="/account/store" [class.on]="current() === 'store'">Your store</a>
      @if (profile()?.dealer || profile()?.has_store) { <a routerLink="/dealer" data-testid="nav-dealer">{{ dealer }}</a> }
      @if (profile()?.team_invites || (profile()?.dealer && profile()!.dealer!.role !== 'owner') || current() === 'teams') {
        <a routerLink="/account/teams" [class.on]="current() === 'teams'" data-testid="nav-teams">{{ teams }}@if (profile()?.team_invites) {<span>{{ profile()!.team_invites }}</span>}</a>
      }
      <span class="h">Account</span>
      <a routerLink="/account/balance" [class.on]="current() === 'balance'">Balance@if (profile() && !profile()!.authenticated) {<span>!</span>}</a>
      <a routerLink="/account/cards" [class.on]="current() === 'cards'" data-testid="nav-cards">{{ cards }}</a>
      <a routerLink="/account/autopay" [class.on]="current() === 'autopay'" data-testid="nav-autopay">{{ autopay }}</a>
      @if (business() || current() === 'invoicing') {
        <a routerLink="/account/invoicing" [class.on]="current() === 'invoicing'" data-testid="nav-invoicing">{{ invoicing }}@if (profile()?.invoicing?.hold) {<span>!</span>}</a>
      }
      @if (profile()?.advertiser || current() === 'advertising') {
        <a routerLink="/account/advertising" [class.on]="current() === 'advertising'" data-testid="nav-advertising">{{ advertising }}</a>
      }
      @if (profile()?.membership === 'business' || current() === 'api') {
        <a routerLink="/account/api" [class.on]="current() === 'api'" data-testid="nav-api">{{ apiApps }}</a>
      }
      <a routerLink="/account" [class.on]="current() === 'account'">Your details</a>
      <a routerLink="/account/notifications" [class.on]="current() === 'notifications'">Notifications@if (profile()?.unread) {<span>{{ profile()!.unread }}</span>}</a>
      @if (ownSignIn()) { <a routerLink="/account/security" [class.on]="current() === 'security'">{{ security }}</a> }
      @if (profile()?.is_creator) { <a routerLink="/account/creator">Creator link</a> }
      <a routerLink="/terms">Terms</a>
      @if (profile()?.role === 'admin') { <span class="h">Tyrebiter</span><a routerLink="/admin">Admin</a> }
    </nav>
  `,
})
export class AccountNav {
  private readonly session = inject(Session);
  readonly current = input.required<AccountPage>();
  /** our own sign-in is on: how they log in can be changed (Log-in and security) */
  readonly ownSignIn = computed(() => this.session.me()?.config?.signin === 'own');
  readonly security = LOGIN_SECURITY.title;
  /** their live chats with businesses about their listings (migration 137) */
  readonly chats = CHAT_WORDS.chats;
  /** the listings they've looked at while logged in (migration 122), as the reference site's Buying menu has them */
  readonly recent = RECENT_PAGE.title;
  /** the vehicle history reports they've bought (migration 160): while they're sold, and for anyone who has one */
  readonly reports = 'Vehicle history reports';
  readonly reportsOn = !!inject(Site).config.vehicle?.report;
  /** the couriers they've booked (migration 162): while they can be booked, and for anyone who has */
  readonly couriers = 'Courier bookings';
  readonly couriersOn = !!inject(Site).config.couriers;
  /** the cards they've saved to pay Tyrebiter's fees with (migration 132), the reference site's Payment methods */
  readonly cards = SAVED_CARDS_PAGE.menu;
  /** fees charged to a saved card each Thursday (migration 133), the reference site's AutoPay */
  readonly autopay = AUTOPAY_PAGE.menu;
  /** a business's numbers and stock (migration 76), for a member with a store or on its team (migration 80) */
  readonly dealer = DEALER_HOME.menu;
  /** the business teams they're invited to or on (migration 80) */
  readonly teams = TEAMS_PAGE.menu;
  readonly profile = input<Profile | null>(null);
  /** monthly invoicing (migration 82): for a business (its name and ABN given), or one that has asked */
  readonly invoicing = INVOICING_PAGE.title;
  readonly business = computed(() => { const p = this.profile(); return !!p && (!!p.invoicing || (!!p.company_name && !!p.abn)); });
  /** an advertiser's campaigns and reports (migration 119): booked with the email they log in with */
  readonly advertising = ADVERTISING_PAGE.title;
  /** the applications a business member has allowed, and those their business registered (migration 140, the reference site's API) */
  readonly apiApps = API_MENU;
  /** how many listings are on the watchlist, shown beside it there */
  readonly count = input<number | null>(null);
}
