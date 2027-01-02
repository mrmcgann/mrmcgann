import { ChangeDetectionStrategy, Component, REQUEST_CONTEXT, RESPONSE_INIT, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import type { Drawing } from '../core/steady';

/** What a page that isn't there shows (a page that finds out late, from the API, shows it too). */
@Component({
  selector: 'tb-not-found-body',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding:96px 16px">
      <div class="empty"><h1 class="boxh">That page doesn't exist.</h1><span class="muted">Search for what you're after instead.</span><a class="btn btn-blue" routerLink="/auctions">Search everything</a></div>
    </div>
  `,
})
export class NotFoundBody {}

@Component({
  selector: 'tb-not-found',
  imports: [NotFoundBody],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<tb-not-found-body />`,
})
export class NotFoundPage {
  constructor() {
    const res = inject(RESPONSE_INIT, { optional: true });
    if (res) res.status = 404;
    const page = inject(REQUEST_CONTEXT, { optional: true }) as Drawing | null;
    if (page) page.nowhere = true;
    inject(Title).setTitle('Page not found · Tyrebiter');
  }
}
