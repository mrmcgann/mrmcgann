import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SCAM_WORDS, type MessageWarning } from '@/lib/scamWords';
import { fillBlanks } from '@/lib/priceTests';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { notThere } from '../../core/steady';
import { AccountNav } from '../../shared/account-nav';
import { ScamWarning } from '../../shared/scam-warning';

/** GET /api/messages/warnings/{id}: whose message it was and about what, and what they've said about it. */
type Warned = MessageWarning & { source: string; at: string; from: string | null; lot: number | null; title: string | null; yours: boolean; state: 'fine' | 'reported' | null };

/**
 * One message that reads like a known scam, by itself (/account/warning/:id; migration 186): where the email that carried it
 * sends whoever it was written to, to report it or say it's fine. Never the message's own words: they have those.
 */
@Component({
  selector: 'tb-warning-page',
  imports: [RouterLink, AccountNav, ScamWarning],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="notifications" [profile]="session.me()?.profile ?? null" />
        <div style="display:flex;flex-direction:column;gap:18px;min-width:0;max-width:720px" data-testid="warning-page">
          <h1 class="d2">{{ w.title }}</h1>
          @if (one(); as d) {
            <p class="muted" style="margin:0" data-testid="warning-about">{{ about() }}@if (d.lot) {&ngsp;<a class="blue" [routerLink]="['/lot', d.lot]">See the listing ›</a>}</p>
            <tb-scam-warning [warning]="d" [was]="d.state" />
            <a class="more" style="font-size:17px" routerLink="/help" fragment="h-scams">{{ w.advice }}</a>
          } @else if (gone()) {
            <p class="muted" style="margin:0" data-testid="warning-gone">{{ w.gone }}</p>
          } @else if (failed()) {
            <div class="empty"><span class="muted">We couldn't load it just now.</span><button type="button" class="btn btn-dark" (click)="load()">Try again</button></div>
          } @else {
            <p class="muted" aria-busy="true">Loading…</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class WarningPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(Session);
  readonly w = SCAM_WORDS;
  readonly one = signal<Warned | null>(null);
  readonly gone = signal(false);
  readonly failed = signal(false);
  readonly about = computed(() => { const d = this.one(); return d ? fillBlanks(d.yours ? this.w.about : this.w.aboutOther, { from: d.from || this.w.someone, title: d.title || 'listing' }) : ''; });

  constructor() {
    privatePage(SCAM_WORDS.title);
    afterNextRender(async () => { if (await this.session.member(`/account/warning/${this.route.snapshot.paramMap.get('id')}`)) void this.load(); });
  }

  async load() {
    this.failed.set(false);
    try {
      this.one.set(await firstValueFrom(this.api.get<Warned>(`/api/messages/warnings/${Number(this.route.snapshot.paramMap.get('id')) || 0}`)));
    } catch (e) {
      if (notThere(e)) this.gone.set(true);
      else this.failed.set(true);
    }
  }
}
