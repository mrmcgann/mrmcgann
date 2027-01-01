import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CAUSE_WORDS, brisbaneClock, causeBegan, causeHeading, type Cause, type Verdict } from '@/lib/earlyWords';
import { onCallWhen } from '@/lib/onCallWords';
import { StaffAction } from './staff-action';

/**
 * Why a problem might have happened (migration 180; the API's Early/Causes.cs), on Admin → On call: what it probably was and what that goes
 * by, what to try first, what changed around then in order, and what our own rules suspect. Whoever fixed it says whether that was it.
 */
@Component({
  selector: 'tb-likely-cause',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .lc{display:grid;gap:10px;padding:16px;border-radius:18px;background:var(--panel);--field:#FFFFFF;overflow-wrap:anywhere}
    .lc h3{font-size:16px;font-weight:800;margin:0}
    .lc h4{font-size:14px;font-weight:800;margin:0 0 4px}
    .lc ul,.lc ol{margin:0;padding-left:18px;display:grid;gap:6px;font-size:14px}
    .lc p{margin:0}
    .lc-cause{font-size:17px;font-weight:600}
    .lc-saw{display:block;color:var(--muted);font-size:13px}
    .lc-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    .lc summary{cursor:pointer;font-weight:700;font-size:14px}
    .lc-began{font-weight:700}
  `],
  template: `
    @if (cause(); as c) {
      <div class="lc" role="region" [attr.aria-label]="w.title" data-testid="likely-cause">
        @if (c.status === 'waiting' || c.status === 'looking') {
          <h3>{{ w.title }}</h3>
          @if (c.about) { <p class="muted" data-testid="cause-about">{{ w.about(c.about) }}</p> }
          <p role="status" data-testid="cause-looking">{{ c.timeline.length ? w.looking : w.waiting }}</p>
        } @else {
          <h3 data-testid="cause-sure">{{ heading() }}</h3>
          @if (c.about) { <p class="muted" data-testid="cause-about">{{ w.about(c.about) }}</p> }
          @if (c.cause && c.sure !== 'cant_tell') { <p class="lc-cause" data-testid="cause-said">{{ c.cause }}</p> }
          @else if (c.cause) { <p data-testid="cause-said">{{ c.cause }}</p> }
          @if (c.words) { <p class="muted" data-testid="cause-words">{{ c.words }}</p> }
          @if (c.because.length) {
            <div><h4>{{ w.because }}</h4><ul data-testid="cause-because">@for (b of c.because; track $index) { <li>{{ b.said }}<span class="lc-saw">{{ w.saw(b.saw, b.from) }}</span></li> }</ul></div>
          }
          @if (c.first.length) {
            <div><h4>{{ w.first }}</h4><ol data-testid="cause-first">@for (f of c.first; track $index) { <li>{{ f }}</li> }</ol></div>
          }
        }
        @if (began(); as b) { <p data-testid="cause-began">{{ b }}</p> }
        @if (c.timeline.length) {
          <details [open]="!settled()" data-testid="cause-timeline">
            <summary>{{ w.timeline }}</summary>
            <ul style="list-style:none;padding:8px 0 0">@for (t of c.timeline; track $index) { <li [class.lc-began]="t.kind === 'began'">{{ clock(t.at) }} {{ t.words }}</li> }</ul>
          </details>
          <details data-testid="cause-suspects">
            <summary>{{ w.suspects }}</summary>
            @if (c.suspects.length) { <ol style="padding-top:8px">@for (s of c.suspects; track $index) { <li><b>{{ s.words }}.</b> {{ s.why }}</li> }</ol> }
            @else { <p class="muted" style="padding-top:8px">{{ w.noSuspects }}</p> }
          </details>
        }
        @if (settled()) {
          <p class="muted" style="font-size:13px">{{ c.model === 'rules' ? w.byRules : w.byClaude }}@if (c.took_ms && c.model !== 'rules') { {{ w.took(round(c.took_ms / 1000), c.cost) }}}</p>
          @if (c.verdict; as v) { <p data-testid="cause-verdict"><b>{{ w.ask }}</b> {{ w.told(v) }} <span class="muted">({{ when(v.at) }})</span></p> }
          @else if (c.status === 'done' && c.cause && c.sure !== 'cant_tell') {
            <div class="lc-acts" data-testid="cause-ask">
              <b style="font-size:14px">{{ w.ask }}</b>
              @for (v of verdicts; track v) {
                <tb-staff-action action="cause-verdict" [payload]="{ causeId: c.id, verdict: v }" [label]="w.verdicts[v]" tone="soft" [field]="v === 'right' ? null : { name: 'note', placeholder: w.verdictNote }" [testid]="'cause-' + v" (done)="done.emit($event)" />
              }
            </div>
          }
          <div class="lc-acts"><tb-staff-action action="cause-again" [payload]="{ incidentId: c.incident }" [label]="w.again" tone="soft" testid="cause-again" (done)="done.emit($event)" /></div>
        }
      </div>
    }
  `,
})
export class LikelyCause {
  readonly cause = input<Cause | null | undefined>(null);
  /** what the API said back, once whoever fixed it has said whether that was it (or it's being looked into again) */
  readonly done = output<unknown>();
  readonly w = CAUSE_WORDS;
  readonly verdicts: Verdict[] = ['right', 'partly', 'wrong'];
  readonly settled = computed(() => this.cause()?.status === 'done' || this.cause()?.status === 'failed');
  readonly heading = computed(() => { const c = this.cause(); return c ? causeHeading(c) : null; });
  readonly began = computed(() => { const c = this.cause(); return c ? causeBegan(c) : null; });
  readonly clock = brisbaneClock;
  readonly when = onCallWhen;
  readonly round = Math.round;
}
