import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MARKET_SELLER_ACKS } from '@/lib/marketplace';
import { API_ACCESS, OAUTH_PAGE, type OAuthView } from '@/lib/publicApi';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorCode, errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';

/** What the application sent (RFC 6749 section 4.1.1, RFC 7636 section 4.3), passed on as it came. */
const ASKED = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method'] as const;

/**
 * Allowing an application (/oauth/authorise; migration 140), the page the reference site's API sends a member to: who made it, what
 * it does, what it will be able to do, and, for one that writes, the seller terms and the declarations for the listings
 * it makes, ticked here once (as a member ticks them listing by hand). Allow, or don't, and back to the application with
 * its code or access_denied. A link that's wrong (an application we don't know, an address it didn't register) stops
 * here and sends nobody anywhere; the application's own mistakes go back to it, as OAuth says them. Logged in first.
 */
@Component({
  selector: 'tb-authorise',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .oa{max-width:640px;margin:0 auto;display:flex;flex-direction:column;gap:18px;min-width:0;overflow-wrap:anywhere}
    .oa-card{display:flex;flex-direction:column;gap:12px}
    .oa-card h2{font-size:18px;font-weight:800;margin:0}
    .oa-list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:15px}
    .oa-agree{display:flex;gap:10px;align-items:flex-start;font-size:15px}
    .oa-agree input{margin-top:4px;width:18px;height:18px;flex:none}
    .oa-acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
  `,
  template: `
    <div class="wrap">
      <div class="oa" data-testid="oauth-page">
        @if (bad(); as b) {
          <h1 class="d2">{{ w.title }}</h1>
          <p class="notice" role="alert" style="margin:0" data-testid="oauth-bad">{{ b }}</p>
        } @else if (going(); as g) {
          <h1 class="d2">{{ w.title }}</h1>
          <p class="muted" role="status" data-testid="oauth-going">{{ g }}</p>
        } @else if (failed()) {
          <h1 class="d2">{{ w.title }}</h1>
          <div class="empty" data-testid="oauth-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
        } @else if (view(); as v) {
          <div style="display:flex;flex-direction:column;gap:6px">
            <h1 class="d2" data-testid="oauth-heading">{{ w.heading(v.app.name) }}</h1>
            <span class="muted" data-testid="oauth-by">{{ w.by(v.app.business) }}</span>
          </div>
          @if (!v.can) {
            <p class="notice" role="alert" style="margin:0" data-testid="oauth-cant">{{ why(v) }}</p>
            @if (v.why === 'personal') { <a class="blue" routerLink="/account" fragment="business" style="font-weight:700">{{ w.switchLink }} ›</a> }
            <div><button type="button" class="btn btn-soft" (click)="leave(v.deny)" data-testid="oauth-back">{{ w.back }}</button></div>
          } @else {
            <div class="admin-card oa-card" data-testid="oauth-about">
              <h2>{{ w.purposeTitle }}</h2>
              <p style="margin:0">{{ v.app.purpose }}</p>
              <span class="muted">{{ w.website }}: <a class="blue" [href]="v.app.website" target="_blank" rel="noopener noreferrer nofollow">{{ v.app.website }}</a></span>
              @if (!v.app.approved) { <p class="hint" style="margin:0" data-testid="oauth-own">{{ w.notApprovedYet }}</p> }
            </div>
            <div class="admin-card oa-card" data-testid="oauth-will">
              <h2>{{ w.willTitle }}</h2>
              <p style="margin:0" [attr.data-testid]="'oauth-access-' + v.access">{{ access(v) }}</p>
              <p class="hint" style="margin:0">{{ w.never }}</p>
            </div>
            @if (v.access === 'write') {
              <div class="admin-card oa-card" data-testid="oauth-terms">
                <h2>{{ w.termsTitle }}</h2>
                <p style="margin:0">{{ w.terms(v.terms) }}</p>
                <ul class="oa-list">@for (a of acks; track a[0]) { <li>{{ a[1] }}</li> }</ul>
                <a class="blue" routerLink="/seller-agreement" target="_blank" style="font-weight:700">{{ w.sellerTerms }} ›</a>
                <label class="oa-agree">
                  <input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="oauth-agree" />
                  <span>{{ w.agree }}</span>
                </label>
              </div>
            }
            @if (v.allowed; as before) { <p class="hint" style="margin:0" data-testid="oauth-before">{{ w.allowedBefore(day(before.at)) }}</p> }
            <div class="oa-acts">
              <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="allow(v)" data-testid="oauth-allow">{{ w.allow }}</button>
              <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="leave(v.deny)" data-testid="oauth-deny">{{ w.deny }}</button>
            </div>
            @if (error(); as e) { <span class="errmsg" role="alert" data-testid="oauth-error">{{ e }}</span> }
            <p class="hint" style="margin:0">{{ w.stopLine }}</p>
          }
        } @else {
          <p class="muted">{{ w.loading }}</p>
        }
      </div>
    </div>
  `,
})
export class AuthorisePage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(Session);
  readonly w = OAUTH_PAGE;
  readonly acks = MARKET_SELLER_ACKS;
  readonly view = signal<OAuthView | null>(null);
  /** a link we stop at (never sent back anywhere) */
  readonly bad = signal<string | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly agree = signal(false);
  readonly error = signal<string | null>(null);
  /** on the way back to the application: what the page says meanwhile */
  readonly going = signal<string | null>(null);

  constructor() {
    privatePage(OAUTH_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member(`/oauth/authorise${this.search()}`))) return;
      await this.load();
    });
  }

  /** What the application sent, as it came (only OAuth's own parameters). */
  private asked(): Record<string, string> {
    const q = this.route.snapshot.queryParamMap;
    const out: Record<string, string> = {};
    for (const k of ASKED) {
      const v = q.get(k);
      if (v != null) out[k] = v;
    }
    return out;
  }

  private search(): string {
    const p = new URLSearchParams(this.asked()).toString();
    return p ? `?${p}` : '';
  }

  day(iso: string): string { return teamDay(iso); }

  access(v: OAuthView): string { return API_ACCESS[v.access].what; }

  why(v: OAuthView): string { return OAUTH_PAGE.why[v.why ?? ''] ?? OAUTH_PAGE.why['unavailable']; }

  /** Off to the application (or anywhere it named, which we checked it registered). */
  leave(url: string): void { window.location.assign(url); }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      const a = await firstValueFrom(this.api.get<OAuthView | { redirect: string }>('/api/oauth/authorise', this.asked()));
      if ('redirect' in a) {
        this.going.set(OAUTH_PAGE.goingBack);
        this.leave(a.redirect);
        return;
      }
      this.view.set(a);
    } catch (e) {
      const code = errorCode(e);
      if (code && code !== 'login') this.bad.set(OAUTH_PAGE.bad[code] ?? OAUTH_PAGE.bad['bad_request']);
      else this.failed.set(true);
    }
  }

  async allow(v: OAuthView): Promise<void> {
    if (v.access === 'write' && !this.agree()) {
      this.error.set(OAUTH_PAGE.agreeFirst);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const a = await firstValueFrom(this.api.post<{ go?: string; redirect?: string }>('/api/oauth/authorise', {
        ...this.asked(), allow: true, agree: this.agree(), version: v.terms,
      }));
      const go = a.go ?? a.redirect;
      if (!go) throw new Error('nowhere to go');
      this.going.set(OAUTH_PAGE.going(v.app.name));
      this.leave(go);
    } catch (e) {
      this.error.set(errorText(e, OAUTH_PAGE.failed));
    } finally {
      this.busy.set(false);
    }
  }
}
