import { ChangeDetectionStrategy, Component, afterNextRender, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SiteHeader } from './layout/site-header';
import { SiteFooter } from './layout/site-footer';
import { CompareTray } from './shared/compare';
import { Site } from './core/site';
import { Session } from './core/session';

@Component({
  selector: 'tb-root',
  imports: [RouterOutlet, SiteHeader, SiteFooter, CompareTray],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (site.config.testMode) { <div class="demo">Test mode: <b>no real payments, SMS or ID checks.</b> Use SMS code 123456.</div> }
    <tb-site-header />
    <main class="page"><router-outlet /></main>
    <tb-site-footer />
    <tb-compare-tray />
  `,
})
export class App {
  readonly site = inject(Site);

  constructor() {
    // who's signed in is found out in the browser, after the page (the same for everyone) is on screen
    const session = inject(Session);
    afterNextRender(() => session.start());
  }
}
