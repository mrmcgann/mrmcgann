import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Subject, catchError, combineLatest, map, of, startWith, switchMap } from 'rxjs';
import type { AlertPrefs } from '@/lib/alerts';
import { ALERTS_PAGE } from '@/lib/pageWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { notThere } from '../../core/steady';
import { NotifySettings } from '../../shared/notify-settings';

interface Alerts { email: string | null; notify: AlertPrefs | null; remind_default: number | null }

/**
 * The link in every alert email (the first website's /u/[token]): a member's alerts without signing in (the token is
 * signed by the API: GET /api/notify-settings?t=), one button for every optional alert (a plain form to
 * /api/unsubscribe, which comes back here with ?done=1), and each kind and the watchlist reminder to change. Never kept
 * at the edge or in a browser's cache, and never for search engines (it carries the member's own link).
 */
@Component({
  selector: 'tb-alerts-link-page',
  imports: [NotifySettings],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:720px;padding-block:clamp(40px,6vw,72px)">
      @if (alerts(); as a) {
        @if (a === 'invalid' || a === 'failed') {
          <h1 class="d2" style="margin-bottom:24px">{{ w.heading }}</h1>
          @if (a === 'invalid') { <div class="notice bad" data-testid="alerts-invalid">{{ w.invalid }}</div> }
          @else { <div class="empty" data-testid="alerts-failed"><span class="muted">We couldn't load them just now.</span><button type="button" class="btn btn-dark" (click)="again.next()">Try again</button></div> }
        } @else {
          <div style="display:flex;flex-direction:column;gap:24px">
            <h1 class="d2">{{ w.heading }}</h1>
            @if (done()) { <div class="notice ok" role="status" data-testid="alerts-stopped">{{ w.stopped }}</div> }
            <p class="muted">{{ w.forEmail(a.email || '') }}</p>
            <form [action]="'/api/unsubscribe?t=' + encoded()" method="post">
              <button class="btn btn-dark" data-testid="alerts-stop">{{ w.stopAll }}</button>
            </form>
            <tb-notify-settings [notify]="a.notify" [remindDefault]="a.remind_default" [token]="token()" />
          </div>
        }
      }
    </div>
  `,
})
export class AlertsLinkPage {
  readonly w = ALERTS_PAGE;
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly token = toSignal(this.route.paramMap.pipe(map((p) => p.get('token') || '')), { initialValue: '' });
  readonly encoded = computed(() => encodeURIComponent(this.token()));
  readonly done = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('done') === '1')), { initialValue: false });
  /** the member's alerts, for this page only: the page is never kept anywhere (PRIVATE_PAGES in src/server.ts) */
  readonly again = new Subject<void>();
  readonly alerts = toSignal<Alerts | 'invalid' | 'failed' | null>(combineLatest([this.route.paramMap, this.again.pipe(startWith(undefined))]).pipe(
    // (a link's only wrong when we said so: not when we couldn't be asked)
    switchMap(([p]) => this.api.get<Alerts>('/api/notify-settings', { t: p.get('token') || '' }).pipe(catchError((e) => of(notThere(e) ? 'invalid' as const : 'failed' as const)))),
  ), { initialValue: null });

  constructor() {
    privatePage(ALERTS_PAGE.title);
  }
}
