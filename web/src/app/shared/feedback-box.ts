import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  CHANGE_DAYS, COMMENT_MAX, FEEDBACK_ASK, FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, RATINGS, RATING_KEYS, REPORT_PROMISE, commentProblem, type FeedbackRow, type Rating,
} from '@/lib/feedback';
import { dateLong } from '@/lib/format';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { MemberNameForm } from './member-name-form';

/** sale_feedback(): the member's side of a sale's feedback (migration 48). */
export type SaleFeedbackView = { role: 'buyer' | 'seller' | null; open_until: string; has_name: boolean; mine: FeedbackRow | null; theirs: FeedbackRow | null };

/**
 * After a marketplace sale (migration 48): the feedback the member leaves the other person (and changes for 30 days),
 * and what they left the member, with one reply and a report to our team (the first website's FeedbackBox).
 */
@Component({
  selector: 'tb-feedback-box',
  imports: [RouterLink, MemberNameForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let v = view();
    <div class="soft" style="display:flex;flex-direction:column;gap:14px" data-testid="feedback-box">
      <b style="font-size:18px">Feedback</b>
      @if (!v.has_name && !v.mine && open()) {
        <tb-member-name-form label="First, choose your member name (it goes with your feedback)" (changed)="changed.emit()" />
      }
      @if (v.mine && !editing()) {
        <div style="display:flex;flex-direction:column;gap:6px" data-testid="feedback-mine">
          <span class="muted">Your feedback for {{ other() }}:</span>
          <span><span class="tag" [style.background]="ratings[v.mine.rating].colour" [style.color]="v.mine.rating === 'negative' ? '#FFFFFF' : 'var(--ink)'">{{ ratings[v.mine.rating].label }}</span> {{ v.mine.comment }}</span>
          @if (v.mine.removed_at) {
            <span class="muted">We took it down: {{ v.mine.removed_reason }}</span>
          } @else if (canChange()) {
            <button type="button" class="linkbtn" style="align-self:flex-start" (click)="editing.set(true)">Change it</button>
          }
        </div>
      }
      @if ((!v.mine && open() && v.has_name) || editing()) {
        <form (submit)="send($event)" style="display:flex;flex-direction:column;gap:10px">
          <div class="chipset" role="radiogroup" aria-label="Your rating">
            @for (k of keys; track k) {
              <button type="button" role="radio" [attr.aria-checked]="rating() === k" [class.on]="rating() === k" (click)="rating.set(k)" [attr.data-testid]="'rate-' + k">{{ ratings[k].label }}</button>
            }
          </div>
          <label class="field"><span>A few words about the trade</span>
            <textarea class="input" rows="3" [attr.maxlength]="max" [value]="comment()" (input)="comment.set($any($event.target).value)"
                      [placeholder]="other() === 'the seller' ? 'As described, easy to deal with' : 'Paid quickly, picked up on time'" data-testid="feedback-comment"></textarea>
            <span class="hint">{{ max - comment().length }} characters left. Anyone can read it on {{ other() === 'the seller' ? 'their' : "the buyer's" }} profile. You can change it for {{ changeDays }} days.</span>
          </label>
          <details><summary class="blue" style="cursor:pointer;font-size:14px;font-weight:700">The feedback rules</summary>
            <ul style="margin:8px 0 0;padding-left:18px;font-size:14px">@for (r of rules; track r) { <li>{{ r }}</li> }</ul>
          </details>
          <button class="btn btn-blue" [disabled]="busy()" data-testid="feedback-send">{{ busy() ? 'Sending…' : v.mine ? 'Save my feedback' : 'Leave feedback' }}</button>
        </form>
      }
      @if (!v.mine && !open()) { <span class="muted">Feedback for this sale has closed.</span> }
      @if (v.theirs; as t) {
        <div style="display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line);padding-top:12px" data-testid="feedback-theirs">
          <span class="muted">{{ other() === 'the seller' ? "The seller's" : "The buyer's" }} feedback for you ({{ dateLong(t.created_at) }}):</span>
          @if (t.removed_at) {
            <span class="muted">We took it down: {{ t.removed_reason }}</span>
          } @else {
            <span><span class="tag" [style.background]="ratings[t.rating].colour" [style.color]="t.rating === 'negative' ? '#FFFFFF' : 'var(--ink)'">{{ ratings[t.rating].label }}</span> {{ t.comment }}</span>
            @if (t.reply) {
              <span class="muted">Your reply: {{ t.reply }}</span>
            } @else {
              <form (submit)="sendReply($event, t.id)" style="display:flex;gap:8px;flex-wrap:wrap">
                <input class="input" style="flex:1 1 240px;min-width:0" [attr.maxlength]="max" [value]="reply()" (input)="reply.set($any($event.target).value)" placeholder="Reply (once, and anyone can read it)" data-testid="feedback-reply" />
                <button class="btn btn-soft" [disabled]="busy()">Reply</button>
              </form>
            }
            @if (t.reported_at) {
              <span class="hint">You reported it on {{ dateLong(t.reported_at) }}. {{ promise }}</span>
            } @else {
              <details>
                <summary class="blue" style="cursor:pointer;font-size:14px;font-weight:700">Report it to our team</summary>
                <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
                  <span class="hint" style="margin:0">{{ notRemoved }} {{ promise }}</span>
                  <textarea class="input" rows="3" maxlength="1000" [value]="report()" (input)="report.set($any($event.target).value)" placeholder="Which rule it breaks, and why" data-testid="feedback-report"></textarea>
                  <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="sendReport(t.id)">Send the report</button>
                </div>
              </details>
            }
          }
        </div>
      }
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
      <a class="blue" routerLink="/help" fragment="h-feedback" style="font-size:14px;font-weight:700">How feedback works ›</a>
    </div>
  `,
})
export class FeedbackBox {
  private readonly api = inject(Api);
  readonly invoiceId = input.required<string>();
  readonly view = input.required<SaleFeedbackView>();
  readonly other = input<'the seller' | 'the buyer'>('the seller');
  /** something was saved: the page reads the sale again */
  readonly changed = output<void>();

  readonly ratings = RATINGS;
  readonly keys = RATING_KEYS;
  readonly rules = FEEDBACK_RULES;
  readonly max = COMMENT_MAX;
  readonly changeDays = CHANGE_DAYS;
  readonly notRemoved = FEEDBACK_NOT_REMOVED;
  readonly promise = REPORT_PROMISE;
  readonly dateLong = dateLong;

  readonly editing = signal(false);
  readonly rating = linkedSignal<Rating | ''>(() => this.view().mine?.rating || '');
  readonly comment = linkedSignal(() => this.view().mine?.comment || '');
  readonly reply = signal('');
  readonly report = signal('');
  readonly busy = signal(false);
  readonly err = signal('');

  readonly open = computed(() => !this.view().mine && Date.now() < new Date(this.view().open_until).getTime());
  readonly canChange = computed(() => {
    const m = this.view().mine;
    return !!m && !m.removed_at && Date.now() - new Date(m.created_at).getTime() < CHANGE_DAYS * 86_400_000;
  });

  private async go(body: Record<string, unknown>, problem: string | null) {
    if (problem) { this.err.set(problem); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/feedback', body));
      this.editing.set(false);
      this.reply.set('');
      this.report.set('');
      this.changed.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  send(e: Event) {
    e.preventDefault();
    const rating = this.rating();
    void this.go({ invoiceId: this.invoiceId(), rating, comment: this.comment() }, !rating ? FEEDBACK_ASK.rating : commentProblem(this.comment()));
  }
  sendReply(e: Event, id: number) {
    e.preventDefault();
    void this.go({ id, reply: this.reply() }, this.reply().trim() ? commentProblem(this.reply()) : FEEDBACK_ASK.reply);
  }
  sendReport(id: number) {
    void this.go({ id, report: this.report() }, this.report().trim().length < 10 ? FEEDBACK_ASK.report : null);
  }
}
