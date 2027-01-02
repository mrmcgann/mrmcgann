import { ChangeDetectionStrategy, Component, DOCUMENT, afterNextRender, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { SiteHeader } from './layout/site-header';
import { SiteFooter } from './layout/site-footer';
import { CompareTray } from './shared/compare';
import { Afresh } from './shared/afresh';
import { TroubleStrip } from './shared/trouble-strip';
import { Steady } from './core/steady';
import { Site } from './core/site';
import { Session } from './core/session';
import { Counters } from './core/counters';
import { SKIP_TO_CONTENT } from '@/lib/marketplace';

@Component({
  selector: 'tb-root',
  imports: [RouterOutlet, SiteHeader, SiteFooter, CompareTray, Afresh, TroubleStrip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (site.config.testMode) { <div class="demo">Test mode: <b>no real payments, SMS or ID checks.</b> Use SMS code 123456.</div> }
    <a class="skip-link" href="#main" (click)="skip($event)">{{ skipWords }}</a>
    <tb-site-header />
    <tb-trouble-strip />
    <main class="page" id="main" tabindex="-1"><router-outlet /></main>
    <tb-site-footer />
    @defer (on idle) { <tb-compare-tray /><tb-afresh /> }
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
    const steady = inject(Steady);
    const router = inject(Router);
    const doc = inject(DOCUMENT);
    afterNextRender(() => {
      steady.start(router.events.pipe(filter((e) => e instanceof NavigationEnd)));
      session.start();
      counters.start();
      // and another page says so to somebody who can't see it change (loaded after this one's drawn: nothing's needed of it before)
      void import('./core/arrive').then((m) => m.arrive(router, doc));
      void import('./core/keep-place').then((m) => m.keepPlace(doc));
      void import('./core/wide').then((m) => m.wide(doc));
      void import('./core/first-wrong').then((m) => m.firstWrong(doc));
      void import('./core/say').then((m) => m.say(doc));
      void import('./core/which').then((m) => m.which(doc));
      void import('./core/called').then((m) => m.called(doc));
    });
  }
}
