import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { QUESTION } from '@/lib/buyWords';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { errorText } from '../core/errors';

/** Ask the seller a question (migration 51): the member's own questions and their answers, and the form. */
@Component({
  selector: 'tb-question-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div style="display:flex;flex-direction:column;gap:12px" data-testid="question-box">
      @if (mine().length) {
        <div class="soft" style="padding:18px">
          <b>{{ words.mine }}</b>
          @for (q of mine(); track $index) {
            <div class="qa" style="border-bottom:0;padding:6px 0"><span>{{ q.question }}</span><span class="muted">{{ q.answer || words.waiting }}</span></div>
          }
        </div>
      }
      @if (open()) {
        <form (submit)="ask($event)" style="display:flex;flex-direction:column;gap:10px" novalidate>
          <label class="field"><span>{{ words.label }}</span>
            <textarea class="input" [value]="text()" (input)="text.set($any($event.target).value)" maxlength="600" [placeholder]="words.placeholder" style="min-height:90px" data-testid="question-text"></textarea>
            <span class="hint">{{ words.hint }}</span>
          </label>
          @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status" data-testid="question-msg">{{ m.text }}</div> }
          <button class="btn btn-dark" style="align-self:flex-start;height:48px" [disabled]="busy() || text().trim().length < 8" data-testid="question-send">{{ busy() ? 'Sending…' : 'Send question' }}</button>
        </form>
      } @else {
        <span class="muted">{{ words.closed }}</span>
      }
    </div>
  `,
})
export class QuestionBox {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly lotId = input.required<number>();
  readonly open = input(true);
  readonly mine = input<{ question: string; answer: string | null; status: string }[]>([]);
  readonly asked = output<void>();
  readonly words = QUESTION;
  readonly text = signal('');
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  async ask(e: Event) {
    e.preventDefault();
    if (!this.session.hasCookie()) { await this.router.navigate(['/signin'], { queryParams: { next: `/lot/${this.lotId()}` }, fragment: 'questions' }); return; }
    this.busy.set(true);
    this.msg.set(null);
    try {
      await firstValueFrom(this.api.post('/api/questions', { lotId: this.lotId(), question: this.text() }));
      this.msg.set({ ok: true, text: QUESTION.sent });
      this.text.set('');
      this.asked.emit();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
