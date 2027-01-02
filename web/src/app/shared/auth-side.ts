import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { JOIN_NOTE, JOIN_PERKS, joinStepList } from '@/lib/memberWords';
import { CarArt } from './car-art';
import { Tick } from './tick';

/**
 * The coloured panel beside signing in and joining: the page's heading, then the steps of joining (while joining) or
 * what a free account gives. The words are the first website's too (src/lib/memberWords.ts).
 */
@Component({
  selector: 'tb-auth-side',
  imports: [CarArt, Tick],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="side stage">
      <h2 class="d2" style="color:#FFFFFF;font-size:clamp(40px,4.6vw,64px);position:relative">{{ heading()[0] }} <span class="serif" style="color:var(--sun)">{{ heading()[1] }}</span></h2>
      @if (step()) {
        <ol style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;position:relative" data-testid="join-steps">
          @for (s of steps(); track s[0]; let i = $index) {
            <li style="display:flex;gap:14px;align-items:center;padding:12px 16px;border-radius:18px"
                [style.background]="s[0] === step() ? '#FFFFFF' : 'rgba(11,22,80,.22)'" [style.color]="s[0] === step() ? '#1D1D1F' : '#FFFFFF'"
                [attr.aria-current]="s[0] === step() ? 'step' : null">
              <span style="width:32px;height:32px;border-radius:16px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-weight:800"
                    [style.color]="done().includes(s[0]) || s[0] === step() ? '#1D1D1F' : '#FFFFFF'" [style.background]="done().includes(s[0]) ? 'var(--mint)' : s[0] === step() ? 'var(--sun)' : 'rgba(11,22,80,.3)'">
                @if (done().includes(s[0])) { <tb-tick /> } @else { {{ i + 1 }} }
              </span>
              <span style="display:flex;flex-direction:column"><b>{{ s[1] }}</b><span style="font-size:13px">{{ s[2] }}</span></span>
            </li>
          }
        </ol>
      } @else {
        <tb-car-art />
        <div class="perks">@for (p of perkList() ?? perks; track p) { <div>{{ p }}</div> }</div>
      }
      <p style="position:relative;font-size:14px;opacity:.9">{{ noteText() ?? note }}</p>
    </div>
  `,
})
export class AuthSide {
  readonly heading = input.required<readonly [string, string]>();
  /** the step they're on, while joining (nothing: what a free account gives) */
  readonly step = input<number | null>(null);
  readonly done = input<number[]>([]);
  readonly steps = input<[number, string, string][]>(joinStepList());
  readonly perks = JOIN_PERKS;
  readonly note = JOIN_NOTE;
  /** another page's own list and note (two-step sign-in), in place of what a free account gives */
  readonly perkList = input<readonly string[] | null>(null);
  readonly noteText = input<string | null>(null);
}
