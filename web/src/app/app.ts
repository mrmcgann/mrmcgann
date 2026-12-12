import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SiteHeader } from './layout/site-header';
import { SiteFooter } from './layout/site-footer';
import { Site } from './core/site';

@Component({
  selector: 'tb-root',
  imports: [RouterOutlet, SiteHeader, SiteFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (site.config.testMode) { <div class="demo">Test mode: <b>no real payments, SMS or ID checks.</b> Use SMS code 123456.</div> }
    <tb-site-header />
    <main class="page"><router-outlet /></main>
    <tb-site-footer />
  `,
})
export class App {
  readonly site = inject(Site);
}
