import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { PARCEL_LIMITS, PARCEL_WORDS, type ParcelDraft, type ParcelKind } from '@/lib/courier';

/**
 * What something's sent in (migration 162): a bag or a box, each side, its weight, and how many the same. The same boxes in Start a
 * listing, on a shipping template and when a courier's booked; what's typed is read by parcelFrom() and checked by parcelProblem().
 */
@Component({
  selector: 'tb-parcel-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:14px;min-width:0' },
  styles: `
    .pf-sides{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
    .pf-kinds button{height:auto;min-height:52px;padding:9px 18px;display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;text-align:left;border-radius:18px}
    .pf-kinds small{font-weight:500;font-size:13px;opacity:.8}
    @media (max-width:560px){.pf-sides{grid-template-columns:repeat(2,minmax(0,1fr))}}
  `,
  template: `
    <div class="chips pf-kinds" role="group" [attr.aria-label]="w.title">
      <button type="button" [attr.aria-pressed]="parcel().kind === 'bag'" (click)="kind('bag')" data-testid="parcel-bag">{{ w.bag }}<small>{{ w.bagHint }}</small></button>
      <button type="button" [attr.aria-pressed]="parcel().kind === 'box'" (click)="kind('box')" data-testid="parcel-box">{{ w.box }}<small>{{ w.boxHint }}</small></button>
    </div>
    <div class="pf-sides">
      @for (s of sides; track s[0]) {
        <label class="field"><span>{{ s[1] }}</span>
          <input class="input" [attr.inputmode]="s[0] === 'weight' ? 'decimal' : 'numeric'" maxlength="6" autocomplete="off" [value]="parcel()[s[0]]" (input)="put(s[0], $any($event.target).value)" [attr.data-testid]="'parcel-' + s[0]" />
        </label>
      }
    </div>
    <span class="hint" style="margin:0">{{ w.hint }}</span>
    @if (many()) {
      <label class="field"><span>{{ w.count }}</span>
        <select class="input" style="max-width:160px" (change)="put('count', $any($event.target).value)" data-testid="parcel-count">
          @for (n of counts; track n) { <option [value]="n" [selected]="parcel().count === n">{{ n }}</option> }
        </select><span class="hint">{{ w.countHint }}</span>
      </label>
    }
  `,
})
export class ParcelFields {
  readonly parcel = model.required<ParcelDraft>();
  /** whether they're asked how many there are */
  readonly many = input(true);
  readonly w = PARCEL_WORDS;
  readonly sides: ['length' | 'width' | 'height' | 'weight', string][] = [['length', PARCEL_WORDS.length], ['width', PARCEL_WORDS.width], ['height', PARCEL_WORDS.height], ['weight', PARCEL_WORDS.weight]];
  readonly counts = Array.from({ length: PARCEL_LIMITS.count }, (_, i) => String(i + 1));

  kind(kind: ParcelKind): void { this.parcel.update((p) => ({ ...p, kind })); }
  put(k: 'length' | 'width' | 'height' | 'weight' | 'count', v: string): void { this.parcel.update((p) => ({ ...p, [k]: v })); }
}
