import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DELETE_PAGE } from '@/lib/pageWords';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * Deleting an account (the first website's /delete-account; the page the App Store and Google Play link to): how, in the
 * app and here, what has to finish first (the database's own list, account_deletion_blockers(), says which in the
 * account itself), and what we delete and keep. Both websites' words.
 */
@Component({
  selector: 'tb-delete-account-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:760px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:22px">
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="lede" style="margin:0">{{ w.lede }}</p>
      <ol style="margin:0;padding-left:22px;display:flex;flex-direction:column;gap:10px" data-testid="delete-steps">
        <li><b>{{ w.app[0] }}</b> {{ w.app[1] }}</li>
        <li><b>{{ w.web[0] }}&nbsp;</b><a class="blue" routerLink="/signin" [queryParams]="{ next: '/account' }">{{ w.web[1] }}</a>{{ w.web[2] }}</li>
        <li>{{ w.confirm }}</li>
      </ol>
      <div class="notice" data-testid="delete-wait"><b>{{ w.waitTitle }}</b> {{ w.wait }}</div>
      <h2 class="d3" style="font-size:30px;margin-top:8px">{{ w.keepTitle }}</h2>
      <p data-testid="delete-keep">{{ w.keep }}</p>
      <p>{{ w.cantSignIn(site.config.email, site.config.phone) }} {{ w.privacyBefore }} <a class="blue" routerLink="/privacy">{{ w.privacy }}</a> {{ w.privacyAfter }}</p>
    </div>
  `,
})
export class DeleteAccountPage {
  readonly w = DELETE_PAGE;
  readonly site = inject(Site);

  constructor() {
    pageMeta()({ title: DELETE_PAGE.title, description: DELETE_PAGE.description, path: '/delete-account' });
  }
}
