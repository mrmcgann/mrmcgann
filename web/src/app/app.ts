import { ChangeDetectionStrategy, Component, afterNextRender, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SiteHeader } from './layout/site-header';
import { SiteFooter } from './layout/site-footer';
import { CompareTray } from './shared/compare';
import { Site } from './core/site';
import { Session } from './core/session';
import { Counters } from './core/counters';
import { SKIP_TO_CONTENT } from '@/lib/marketplace';

@Component({
  selector: 'tb-root',
  imports: [RouterOutlet, SiteHeader, SiteFooter, CompareTray],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (site.config.testMode) { <div class="demo">Test mode: <b>no real payments, SMS or ID checks.</b> Use SMS code 123456.</div> }
    <a class="skip-link" href="#main" (click)="skip($event)">{{ skipWords }}</a>
    <tb-site-header />
    <main class="page" id="main" tabindex="-1"><router-outlet /></main>
    <tb-site-footer />
    <tb-compare-tray />
  `,
})
export class App {
  readonly site = inject(Site);
  readonly skipWords = SKIP_TO_CONTENT;

  /** Past the header to the page (by focus: "#main" alone would go to the home page, under the site's base address). */
  skip(e: Event) {
    e.preventDefault();
    const main = document.getElementById('main');
    main?.focus();
    main?.scrollIntoView();
  }

  constructor() {
    // who's signed in is found out in the browser, after the page (the same for everyone) is on screen; then the
    // site's own counters start (the pages viewed and the searches made, for Insights and the dealer dashboard)
    const session = inject(Session);
    const counters = inject(Counters);
    afterNextRender(() => {
      session.start();
      counters.start();
    });
  }
}
