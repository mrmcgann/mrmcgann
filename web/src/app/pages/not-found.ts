import { ChangeDetectionStrategy, Component, RESPONSE_INIT, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';

/** What a page that isn't there shows (a page that finds out late, from the API, shows it too). */
@Component({
  selector: 'tb-not-found-body',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding:96px 16px">
      <div class="empty"><b>That page doesn't exist.</b><span class="muted">Search for what you're after instead.</span><a class="btn btn-blue" routerLink="/auctions">Search everything</a></div>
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
    inject(Title).setTitle('Page not found · Tyrebiter');
  }
}
