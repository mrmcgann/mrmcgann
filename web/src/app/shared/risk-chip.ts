import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { riskChip, type RiskBrief } from '@/lib/riskWords';

/**
 * A member's risk as a chip on a staff list (risk scores, migration 100): "Elevated risk · 45" or "High risk · 72", in its
 * level's colour; nothing at normal risk unless `always` (a member's own page).
 */
@Component({
  selector: 'tb-risk-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (chip(); as c) {
      <span class="tag" [class.risk-high]="c.level === 'high'" [style.background]="'var(--' + c.colour + ')'" [attr.data-testid]="testid()">{{ c.text }}</span>
    }
  `,
  styles: `.risk-high { font-weight: 800; }`,
})
export class RiskChip {
  readonly risk = input<Partial<RiskBrief> | null | undefined>(null);
  readonly always = input(false);
  readonly testid = input('risk-chip');
  readonly chip = computed(() => riskChip(this.risk(), this.always()));
}
