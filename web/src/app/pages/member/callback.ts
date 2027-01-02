import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_WORDS } from '@/lib/authWords';
import { safePath } from '@/lib/safePath';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { HEADER_WORDS } from '@/lib/marketplace';

/**
 * Where an emailed link lands (/auth/callback?code=…&next=…): confirming a new account (next /join), resetting a
 * password (next /reset) or a new email (next /account). The API finishes it in the browser that asked for it, sets the
 * cookies, and it's on to `next`.
 */
@Component({
  selector: 'tb-callback',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding:96px 16px">
      <div class="empty" data-testid="callback">
        @if (err()) {
          <h1 class="boxh">That link didn't work.</h1>
          <span role="alert">{{ err() }}</span>
          <a class="btn btn-blue" [routerLink]="again().path">{{ again().label }}</a>
        } @else {
          <h1 class="boxh">One moment…</h1>
          <span class="muted">Logging you in.</span>
        }
      </div>
    </div>
  `,
})
export class CallbackPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly next = safePath(this.query.get('next'), '/account');
  readonly err = signal('');
  /** what to do when the link can't be used */
  readonly again = signal(this.next === '/reset' ? { path: '/forgot', label: 'Ask for a new code' } : { path: '/signin', label: HEADER_WORDS.logIn });

  constructor() {
    privatePage('Logging in');
    afterNextRender(() => void this.finish());
  }

  private async finish() {
    const code = this.query.get('code');
    // no code: the link has run out or was used already (the sign-in service says so in the address)
    if (!code) { this.err.set(this.next === '/reset' ? AUTH_WORDS.resetExpired : AUTH_WORDS.linkElsewhere); return; }
    try {
      await firstValueFrom(this.api.post('/api/auth/callback', { code, next: this.next }));
      await this.session.signedInNow();
      await this.router.navigateByUrl(this.next, { replaceUrl: true });
    } catch (x) {
      this.err.set(errorText(x, AUTH_WORDS.linkElsewhere));
    }
  }
}
