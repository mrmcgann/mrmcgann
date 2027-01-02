import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SCAM_WORDS, scamLines, type MessageWarning } from '@/lib/scamWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/**
 * Under a message that reads like a known scam (migration 186; register section 135), for whoever it was written to and nobody else: what it reads like,
 * what to do about it, and "Report it" or "It's fine". Reported, our team looks at whoever wrote it; fine, that person's messages don't say the same again.
 * Whoever wrote it never hears of any of it, and the message is there either way. What they said stays in its place, with the keyboard on it.
 */
@Component({
  selector: 'tb-scam-warning',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sw{display:flex;flex-direction:column;gap:8px;min-width:0;padding:14px 16px;border-radius:16px;background:#FFE9A8;color:var(--ink);font-size:15px;line-height:1.45;text-align:left;white-space:normal;--muted:var(--ink2);--blue:var(--navy)}
    .sw p{margin:0}
    .sw b{display:flex;gap:8px;align-items:flex-start}
    .sw svg{flex:none;margin-top:1px}
    .sw span{display:flex;gap:8px 18px;flex-wrap:wrap;align-items:center}
    .sw .pill{height:40px}
    .sw small{font-size:13px;color:var(--ink2)}
  `,
  template: `
    @if (lines().length) {
      @if (state() === 'fine') {
        <p class="muted" style="margin:0;font-size:14px" tabindex="-1" data-testid="scam-fine">{{ w.saidFine }}</p>
      } @else {
        <div class="sw" role="note" [attr.aria-label]="w.head" data-testid="scam-warning">
          <b><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 22 20.5H2z" /><path d="M12 10v4.5M12 17.5v.1" /></svg>{{ w.head }}</b>
          @for (l of lines(); track l) { <p>{{ l }}</p> }
          @if (state() === 'reported') {
            <p style="font-weight:700" tabindex="-1" data-testid="scam-reported">{{ w.reported }}</p>
          } @else {
            <span>
              <button type="button" class="pill pill-dark" [disabled]="busy()" (click)="say('report')" data-testid="scam-report">{{ w.report }}</button>
              <button type="button" class="linkbtn" [disabled]="busy()" (click)="say('fine')" data-testid="scam-ok">{{ w.fine }}</button>
            </span>
            <small>{{ w.why }}</small>
          }
          @if (error(); as e) { <p class="errmsg" role="alert">{{ e }}</p> }
        </div>
      }
    }
  `,
})
export class ScamWarning {
  private readonly api = inject(Api);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  readonly w = SCAM_WORDS;
  /** the message's warning as it came with it, if it has one */
  readonly warning = input<MessageWarning | null>();
  /** what they've said about it already, where that's known by itself (its own page) */
  readonly was = input<'fine' | 'reported' | null>(null);
  readonly said = output<'fine' | 'reported'>();
  readonly lines = computed(() => scamLines(this.warning()?.signs));
  readonly state = linkedSignal(() => this.was() ?? (this.warning()?.reported ? 'reported' as const : null));
  readonly busy = signal(false);
  readonly error = signal('');

  async say(op: 'fine' | 'report') {
    this.busy.set(true);
    this.error.set('');
    try {
      const now = await firstValueFrom(this.api.post<{ state: 'fine' | 'reported' }>(`/api/messages/warnings/${this.warning()!.id}`, { op }));
      this.state.set(now.state);
      this.said.emit(now.state);
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[tabindex="-1"]')?.focus(), { injector: this.injector });
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
