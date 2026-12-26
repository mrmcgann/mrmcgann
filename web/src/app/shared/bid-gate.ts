import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BID_GATE, BID_WORDS } from '@/lib/buyWords';
import { Api } from '../core/api';
import type { Me } from '../core/session';
import { errorText } from '../core/errors';
import { Modal } from './modal';

/**
 * What a member does before they can commit to buying: join (someone logged out goes there and comes back to the listing),
 * finish the steps left (their details, their mobile, authenticated by a top-up) and accept the Terms when they've
 * changed. `stops()` asks for whatever's missing and says whether it did; nothing's shown otherwise.
 */
@Component({
  selector: 'tb-bid-gate',
  imports: [RouterLink, Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (gate()) {
      <tb-modal [title]="w.title" (closed)="gate.set(false)">
        <p class="muted" style="font-size:17px">{{ w.line }}</p>
        <ul style="margin:0;padding-left:20px;font-weight:600" data-testid="gate-steps">@for (n of missing(); track n) { <li>{{ w.steps[n] }}</li> }</ul>
        <a class="btn btn-blue" routerLink="/join" [queryParams]="{ step: missing()[0], next: '/lot/' + lotId() }">Continue</a>
        <button type="button" class="btn btn-soft" (click)="gate.set(false)">Not now</button>
      </tb-modal>
    }
    @if (terms()) {
      <tb-modal [title]="words.termsTitle" (closed)="terms.set(false)">
        <p class="muted" style="font-size:16px">{{ words.termsLine }} <a class="blue" routerLink="/terms" target="_blank">Read the Terms ›</a></p>
        @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
        <button type="button" class="btn btn-blue" (click)="accept()" [disabled]="busy()" data-testid="gate-terms-accept">{{ busy() ? 'Saving…' : 'I accept the terms' }}</button>
        <button type="button" class="btn btn-soft" (click)="terms.set(false)">Not now</button>
      </tb-modal>
    }
  `,
})
export class BidGate {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly lotId = input.required<number>();
  /** who's signed in (/api/me), for what's left before they can buy */
  readonly member = input<Me | null>(null);
  /** the Terms accepted: who they are is asked for again */
  readonly accepted = output<void>();

  readonly w = BID_GATE;
  readonly words = BID_WORDS;
  readonly gate = signal(false);
  readonly terms = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');
  /** the steps of joining still to do (the marketplace's: details, mobile, authenticated) */
  readonly missing = computed(() => (this.member()?.missing || []).filter((n) => n >= 2 && n <= 4));

  /** Whether something's in the way, which it has asked for; an account that can't buy says why in words. */
  stops(): { stopped: boolean; why?: string } {
    const m = this.member();
    if (!m?.user) { void this.router.navigate(['/join'], { queryParams: { next: `/lot/${this.lotId()}` } }); return { stopped: true }; }
    if (m.profile?.suspended) return { stopped: true, why: BID_WORDS.suspended };
    if (this.missing().length) { this.gate.set(true); return { stopped: true }; }
    if (m.profile?.terms_current === false) { this.askTerms(); return { stopped: true }; }
    return { stopped: false };
  }

  /** The database says the Terms have changed since. */
  askTerms() { this.err.set(''); this.terms.set(true); }

  async accept() {
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/terms/accept'));
      this.terms.set(false);
      this.accepted.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
