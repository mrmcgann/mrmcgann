import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { REPORT } from '@/lib/buyWords';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { errorText } from '../core/errors';
import { Modal } from './modal';

/** Report a concern about a listing to our team (/api/reports): signed-in members only. */
@Component({
  selector: 'tb-report-button',
  imports: [Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (sent()) {
      <span class="hint" data-testid="report-sent">{{ words.sent }}</span>
    } @else {
      <button type="button" class="linkbtn" style="align-self:flex-start;color:var(--muted);font-weight:600;margin-top:6px" (click)="start()" data-testid="report-open">{{ words.link }}</button>
    }
    @if (open()) {
      <tb-modal [title]="words.title" (closed)="open.set(false)">
        <form (submit)="send($event)" style="display:flex;flex-direction:column;gap:14px" novalidate>
          <p class="muted">{{ words.line }}</p>
          <label class="field"><span>What's the concern?</span>
            <select class="input" name="type">@for (k of words.kinds; track k) { <option>{{ k }}</option> }</select>
          </label>
          <label class="field"><span>Details</span><textarea class="input" name="details" data-testid="report-details"></textarea></label>
          @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
          <button class="btn btn-blue" [disabled]="busy()" data-testid="report-send">Send report</button>
          <button type="button" class="btn btn-soft" (click)="open.set(false)">Cancel</button>
        </form>
      </tb-modal>
    }
  `,
})
export class ReportButton {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly lotId = input.required<number>();
  readonly words = REPORT;
  readonly open = signal(false);
  readonly sent = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');

  start() {
    if (!this.session.hasCookie()) { void this.router.navigate(['/signin'], { queryParams: { next: `/lot/${this.lotId()}` } }); return; }
    this.open.set(true);
  }

  async send(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/reports', { lotId: this.lotId(), type: f.get('type'), details: f.get('details') }));
      this.sent.set(true);
      this.open.set(false);
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
