import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Profile } from '@/lib/types';

export type AccountPage = 'account' | 'balance' | 'notifications' | 'store' | 'watchlist';

/** My Tyrebiter's side menu, the way Trade Me's is: buying, selling, and the account with its balance. */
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
      <a routerLink="/watchlist" fragment="searches">Saved searches</a>
      <a routerLink="/watchlist" fragment="sellers">Favourite sellers</a>
      <span class="h">Selling</span>
      <a routerLink="/sell/dashboard">My listings</a>
      <a routerLink="/sell">List an item</a>
      <a routerLink="/account/store" [class.on]="current() === 'store'">Your store</a>
      <span class="h">Account</span>
      <a routerLink="/account/balance" [class.on]="current() === 'balance'">Balance@if (profile() && !profile()!.authenticated) {<span>!</span>}</a>
      <a routerLink="/account" [class.on]="current() === 'account'">Your details</a>
      <a routerLink="/account/notifications" [class.on]="current() === 'notifications'">Notifications@if (profile()?.unread) {<span>{{ profile()!.unread }}</span>}</a>
      @if (profile()?.is_creator) { <a routerLink="/account/creator">Creator link</a> }
      <a routerLink="/terms">Terms</a>
      @if (profile()?.role === 'admin') { <span class="h">Tyrebiter</span><a routerLink="/admin">Admin</a> }
    </nav>
  `,
})
export class AccountNav {
  readonly current = input.required<AccountPage>();
  readonly profile = input<Profile | null>(null);
  /** how many listings are on the watchlist, shown beside it there */
  readonly count = input<number | null>(null);
}
