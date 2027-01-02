import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CAT, type CategoryKey } from '@/lib/categories';
import { DISCOVER_ORDER } from '@/lib/marketplace';
import { Site } from '../core/site';
import { routeOf } from '../shared/links';

type Col = { title: string; links: [string, string][] };

/** The footer: buying, selling, My Tyrebiter and help, then every category for sale, the company and how to reach us. */
@Component({
  selector: 'tb-site-footer',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer>
      <div class="wrap">
        <div class="fcols" data-testid="footer-market">
          @for (c of cols; track c.title) {
            <div><h2>{{ c.title }}</h2><ul role="list">@for (l of c.links; track l[0]) { <li>@if (l[1].startsWith('https:')) { <a [href]="l[1]" target="_blank" rel="noopener noreferrer">{{ l[0] }}</a> } @else { <a [routerLink]="routeOf(l[1]).path" [queryParams]="routeOf(l[1]).query" [fragment]="routeOf(l[1]).fragment">{{ l[0] }}</a> }</li> }</ul></div>
          }
        </div>
        <nav class="fbrowse" aria-label="Browse by category">
          @for (c of cats; track c.key) { <a [routerLink]="['/for-sale', c.key]">{{ c.label }} for sale</a> }
        </nav>
        <div class="fbot">
          <span>Copyright © {{ year }} {{ site.config.legalName }}.@if (site.config.abn) { ABN {{ site.config.abn }}.} Times shown in your local time zone.</span>
          <span>@if (site.config.phone) {<span>{{ site.config.phone }} · </span>}{{ site.config.email }}</span>
        </div>
      </div>
    </footer>
  `,
})
export class SiteFooter {
  readonly site = inject(Site);
  readonly year = new Date().getFullYear();
  readonly routeOf = routeOf;
  readonly cats = (DISCOVER_ORDER as readonly string[]).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  /** the pages beside a vehicle (migration 160), while each is on */
  private readonly beside: [string, string][] = [
    ...(this.site.config.vehicle?.report ? [['Vehicle history report', '/history-report'] as [string, string]] : []),
    ...(this.site.config.vehicle?.inspections ? [['Pre-purchase inspection', '/inspections'] as [string, string]] : []),
    ...(this.site.config.vehicle?.mechanics ? [['Find a mechanic', '/mechanics'] as [string, string]] : []),
  ];
  /** the New Car Showroom, ours or a partner's own website, and Reviews & advice (migration 168), while each is on */
  private readonly reading: [string, string][] = [
    ...(this.site.config.showroom ? [['New Car Showroom', this.site.config.showroom.show === 'partner' ? this.site.config.showroom.url : '/new-cars'] as [string, string]] : []),
    ...(this.site.config.reading ? [['Reviews & advice', '/reviews-advice'] as [string, string]] : []),
  ];
  readonly cols: Col[] = [
    { title: 'Buy', links: [['Search everything', '/auctions'], ['Closing soon', '/auctions?sort=ending'], ['Just listed', '/auctions?sort=newest'], ['Browse by make', '/makes'], ['Stores', '/stores'], ['Dealer directory', '/dealers'], ['Watchlist', '/watchlist'], ['Finance', '/finance'], ['Insurance', '/insurance'], ...this.beside, ...this.reading] },
    { title: 'Sell', links: [['Start a listing', '/sell/new'], ...(this.site.config.value ? [['Value my car', '/value-my-car'] as [string, string]] : []), ['How selling works', '/sell'], ['Fees', '/sell#fees'], ['Seller terms', '/seller-agreement'], ['Open a store', '/account/store'], ['My listings', '/sell/dashboard'], ['Dealer software API', '/developers'], ['The Tyrebiter API', '/developers/api'], ['Advertise with us', '/advertise']] },
    { title: 'My Tyrebiter', links: [['Balance and authentication', '/account/balance'], ['Notifications', '/account/notifications'], ['Your details', '/account'], ['Sign up', '/join']] },
    { title: 'Help', links: [['Help centre', '/help'], ['Trading safely', '/help#h-scams'], ['Terms', '/terms'], ['Your consumer rights', '/terms#m-rights'], ['Privacy', '/privacy'], ['Website terms', '/website-terms'], ['Complaints', '/contact'], ['Contact us', '/contact'], ['Accessibility', '/accessibility'], ['Report a security problem', '/security-policy'], ['Site status', '/status']] },
  ];
}
