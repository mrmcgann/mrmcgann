import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, inject } from '@angular/core';
import { ADVERTISE_PAGE, AD_SPOTS, AD_SPOT_KEYS, AD_SPOT_MAPS, NEVER_RUN, sizeText, sizesFor } from '@/lib/ads';
import { Ads } from '../core/ads';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';
import { CarArt } from '../shared/car-art';

/**
 * Advertise with us (the first website's /advertise): our seven spots (a native ad among the listings too: migration
 * 120; and a large banner or video in the first ad place there: migration 146), each drawn on a little page so an
 * advertiser sees where it sits, how it's bought (by the day, the week or the
 * thousand views: migration 118), what we need, what we don't run, how a booking works, and who to ask (the email staff
 * set in Admin, Ads, else our help address). Private placements only: booked direct with us, no ad networks and no
 * cookies.
 */
@Component({
  selector: 'tb-advertise-page',
  imports: [CarArt],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // (for what's inside it too: its parts are components of their own)
  encapsulation: ViewEncapsulation.None,
  styleUrl: './advertise.css',
  template: `
    <div class="wrap adv">
      <div class="center hero" style="gap:18px">
        <span class="eyebrow" style="color:var(--urgent)">{{ w.eyebrow }}</span>
        <h1 class="d2" style="max-width:900px">{{ w.heading }} <span class="serif" style="color:var(--blue)">{{ w.headingSerif }}</span></h1>
        <p class="lede">{{ w.lede }}</p>
      </div>

      <section style="display:flex;flex-direction:column;gap:28px">
        <h2 class="d3">{{ w.spots }}</h2>
        <div class="adv-spots" data-testid="adv-spots">
          @for (s of spots; track s.key) {
            <div class="adv-spot">
              <div [class]="'adv-map spot-' + s.key" aria-hidden="true">
                @for (b of s.map; track $index) {
                  <span [class]="b[4] === 'ad' ? 'adv-ad' : b[4] === 'bid' ? 'adv-bid' : ''" [style.left.%]="b[0]" [style.top.%]="b[1]" [style.width.%]="b[2]" [style.height.%]="b[3]">@if (b[4] === 'bid') {Bid box}</span>
                }
              </div>
              <b class="adv-spot-h">{{ s.label }}</b>
              <span class="muted" style="font-size:15px;line-height:1.5">{{ s.where }}</span>
              <span class="adv-sizes">@for (z of s.sizes; track z) { <span>{{ z }}</span> }</span>
            </div>
          }
        </div>
      </section>

      <section style="display:flex;flex-direction:column;gap:20px" data-testid="adv-buys">
        <h2 class="d3">{{ w.buysTitle }}</h2>
        <div class="adv-two" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))">
          @for (b of w.buys; track b[0]) {
            <div class="adv-panel" style="gap:10px"><h3 class="boxh" style="font-size:22px;font-weight:800">{{ b[0] }}</h3><span style="font-size:16px;line-height:1.55">{{ b[1] }}</span></div>
          }
        </div>
        <p class="muted" style="margin:0;font-size:15px">{{ w.buysNote }}</p>
      </section>

      <section class="adv-two">
        <div class="adv-panel">
          <h2 class="d3" style="font-size:34px">{{ w.needTitle }}</h2>
          <ul class="adv-list">@for (n of w.need; track n[0]) { <li><b>{{ n[0] }}</b> {{ n[1] }}</li> }</ul>
        </div>
        <div class="adv-panel adv-panel-dark">
          <h2 class="d3" style="font-size:34px;color:#FFFFFF">{{ w.neverTitle }}</h2>
          <ul class="adv-list">@for (x of never; track x) { <li>{{ x }}</li> }</ul>
          <p style="margin:0;font-size:15px;line-height:1.5;opacity:.85">{{ w.neverNote }}</p>
        </div>
      </section>

      <section style="display:flex;flex-direction:column;gap:28px">
        <h2 class="d3">{{ w.stepsTitle }}</h2>
        <ol class="adv-steps">@for (s of w.steps; track s[0]) { <li><b>{{ s[0] }}</b><span class="muted">{{ s[1] }}</span></li> }</ol>
      </section>

      <section>
        <div class="adv-book" id="book" data-testid="adv-book">
          <span class="ad-ask-tape" aria-hidden="true"></span>
          <div style="display:flex;flex-direction:column;gap:16px;position:relative;z-index:1">
            <h2 class="d2">{{ w.book }} <span class="serif">{{ w.bookSerif }}</span></h2>
            <p style="font-size:19px;font-weight:500;max-width:560px;margin:0">{{ w.bookLede }}</p>
            <span class="adv-contact">
              <a class="btn btn-dark" [href]="mailto()" data-testid="adv-email">{{ w.email(contact()) }}</a>
              @if (site.config.phone) { <span>{{ w.call(site.config.phone) }}</span> }
            </span>
          </div>
          <span class="adv-book-art" aria-hidden="true"><tb-car-art type="ute" /></span>
        </div>
      </section>
    </div>
  `,
})
export class AdvertisePage {
  readonly w = ADVERTISE_PAGE;
  readonly never = NEVER_RUN;
  readonly site = inject(Site);
  private readonly ads = inject(Ads);
  readonly spots = AD_SPOT_KEYS.map((key) => ({ key, label: AD_SPOTS[key].label, where: AD_SPOTS[key].where, sizes: sizesFor([key]).map(sizeText), map: AD_SPOT_MAPS[key] }));
  readonly contact = computed(() => this.ads.data()?.settings.contact || this.site.config.email);
  readonly mailto = computed(() => `mailto:${this.contact()}?subject=${encodeURIComponent(ADVERTISE_PAGE.emailSubject)}`);

  constructor() {
    pageMeta()({ title: ADVERTISE_PAGE.title, description: ADVERTISE_PAGE.description, path: '/advertise' });
  }
}
