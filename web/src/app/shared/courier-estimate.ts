import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  COURIER_PLACES, ESTIMATE_WORDS, PARCEL_WORDS, estimatePlace, fillCourier, parcelFrom, parcelLine, parcelProblem,
  type CourierParty, type EstimateChoice, type EstimateOption, type EstimateState, type Parcel, type ParcelDraft,
} from '@/lib/courier';
import { moneyAuto } from '@/lib/format';
import { STATES } from '@/lib/listItem';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { ParcelFields } from './parcel-fields';

/** POST /api/couriers/estimate: where from and what in, as they were read; each state's prices; and the ways to put them on a listing. */
interface Estimate { from: CourierParty; parcel: Parcel; states: EstimateState[]; choices: EstimateChoice[] }

/**
 * What a courier would cost (migration 162; register section 116), in Start a listing's Shipping step and on a shipping template, for parts
 * and gear: what it's sent in, then what it costs to each state from where it is, at our prices, and the ways to put them on the
 * listing (each state's, main cities only, or one Australia-wide), which stay the seller's to change. A template isn't anywhere, so it
 * asks where they'd send from.
 */
@Component({
  selector: 'tb-courier-estimate',
  imports: [ParcelFields],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  styles: `
    .ce{display:flex;flex-direction:column;gap:14px;padding:18px 20px;min-width:0}
    .ce-place{display:grid;grid-template-columns:minmax(0,1fr) 110px 130px;gap:10px}
    .ce-prices{width:100%;border-collapse:collapse;font-size:15px}
    .ce-prices th,.ce-prices td{text-align:left;padding:8px 10px 8px 0;border-top:1px solid var(--line);vertical-align:top}
    .ce-prices thead th{border-top:0;font-size:13px;color:var(--ink-2)}
    .ce-ways{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
    .ce-way{display:flex;flex-direction:column;gap:8px;align-items:flex-start;padding:16px;border-radius:18px;border:1px solid var(--line);min-width:0}
    .ce-way span{font-size:14px}
    @media (max-width:560px){.ce-place{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.ce-place label:first-child{grid-column:1/-1}}
  `,
  template: `
    <div class="soft ce" data-testid="courier-estimate">
      <div style="display:flex;flex-direction:column;gap:4px">
        <strong style="font-size:18px">{{ w.title }}</strong>
        <span class="muted" style="font-size:15px">{{ w.lead }}</span>
      </div>
      @if (!open()) {
        <button type="button" class="btn btn-soft" style="align-self:flex-start;height:44px" (click)="open.set(true)" data-testid="courier-open">{{ w.open }}</button>
      } @else {
        @if (asksPlace()) {
          <div class="field"><span>{{ w.place }}</span>
            <div class="ce-place">
              <input class="input" maxlength="60" [value]="place().suburb || ''" (input)="put({ suburb: $any($event.target).value })" placeholder="Suburb" aria-label="Suburb" autocomplete="address-level2" data-testid="courier-suburb" />
              <select class="input" (change)="put({ state: $any($event.target).value })" aria-label="State" data-testid="courier-state">
                <option value="" [selected]="!place().state">State…</option>
                @for (s of states; track s) { <option [value]="s" [selected]="place().state === s">{{ s }}</option> }
              </select>
              <input class="input" maxlength="4" inputmode="numeric" [value]="place().postcode || ''" (input)="put({ postcode: $any($event.target).value })" placeholder="Postcode" aria-label="Postcode" autocomplete="postal-code" data-testid="courier-postcode" />
            </div>
          </div>
        }
        <div class="field"><span>{{ pw.title }}</span></div>
        <tb-parcel-fields [(parcel)]="parcel" style="margin-top:-8px" />
        <span style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-dark" style="height:48px" [disabled]="busy()" (click)="ask()" data-testid="courier-ask">{{ busy() ? w.busy : got() ? w.again : w.go }}</button>
          @if (err()) { <span class="errmsg" role="alert" data-testid="courier-error">{{ err() }}</span> }
        </span>
        @if (got(); as e) {
          <div style="display:flex;flex-direction:column;gap:14px" role="status" data-testid="courier-prices">
            <span class="muted" style="font-size:15px" data-testid="courier-from">{{ fromLine() }}</span>
            <div style="overflow-x:auto">
              <table class="ce-prices">
                <thead><tr><th scope="col">{{ w.columns[0] }}</th><th scope="col">{{ w.columns[1] }}</th><th scope="col">{{ w.columns[2] }}</th></tr></thead>
                <tbody>
                  @for (s of rows(); track s.state) {
                    <tr [attr.data-testid]="'courier-to-' + s.state"><th scope="row">{{ s.name }}</th><td>{{ s.city }}</td><td>{{ s.region }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="ce-ways">
              @for (c of e.choices; track c.key) {
                <div class="soft white ce-way">
                  <strong>{{ c.title }}@if (c.options.length === 1) {: {{ money(c.options[0].cost) }}}</strong>
                  <span class="muted">{{ c.note }}</span>
                  <button type="button" class="btn btn-soft" style="height:42px;margin-top:auto" (click)="use(c.options)" [attr.data-testid]="'courier-use-' + c.key">{{ c.options.length === 1 ? w.useOne : w.use }}</button>
                </div>
              }
            </div>
            @if (placed()) { <div class="notice ok" role="status" data-testid="courier-used">{{ template() ? w.usedTemplate : w.used }}</div> }
            <span class="hint" style="margin:0">{{ w.foot }}</span>
          </div>
        }
      }
    </div>
  `,
})
export class CourierEstimate {
  private readonly api = inject(Api);
  /** where it's sent from: a listing's own place, or on a template where the member is, to change */
  readonly from = input<{ suburb?: string | null; state?: string | null; postcode?: string | null } | null>(null);
  /** on a shipping template, which isn't anywhere */
  readonly template = input(false);
  readonly parcel = model.required<ParcelDraft>();
  /** the shipping options they chose, with each one's delivery time */
  readonly used = output<EstimateOption[]>();

  readonly w = ESTIMATE_WORDS;
  readonly pw = PARCEL_WORDS;
  readonly states = STATES;
  readonly money = moneyAuto;
  readonly open = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly got = signal<Estimate | null>(null);
  readonly placed = signal(false);
  private readonly typed = signal<{ suburb?: string; state?: string; postcode?: string }>({});
  readonly asksPlace = computed(() => this.template());
  readonly place = computed(() => ({ suburb: this.from()?.suburb ?? '', state: this.from()?.state ?? '', postcode: this.from()?.postcode ?? '', ...this.typed() }));
  /** what's being asked, by what's in it: a listing's form changes all the time, and where it is hardly ever does */
  private readonly wanted = computed(() => { const p = this.place(); return JSON.stringify([this.parcel(), p.suburb, p.state, p.postcode]); });
  readonly rows = computed(() => (this.got()?.states ?? []).map((s) => ({
    state: s.state, name: estimatePlace(s.state).replace(/^the /, ''), city: this.cell(s, 'city'), region: s.state === 'ACT' ? '' : this.cell(s, 'region'),
  })));
  readonly fromLine = computed(() => {
    const e = this.got();
    return e ? fillCourier(ESTIMATE_WORDS.from, { place: `${e.from.suburb} ${e.from.state} ${e.from.postcode}`, parcel: parcelLine(e.parcel) }) : '';
  });

  constructor() {
    // prices are for what was asked: another parcel or another place, and they're gone
    effect(() => {
      this.wanted();
      untracked(() => { this.got.set(null); this.placed.set(false); });
    });
  }

  private cell(s: EstimateState, which: 'city' | 'region'): string {
    const p = s[which];
    if (!p) return ESTIMATE_WORDS.none;
    const near = COURIER_PLACES.find((x) => x.state === s.state)?.[which]?.suburb;
    return `${moneyAuto(p.price)}${near ? ` (${near})` : ''}`;
  }

  put(p: { suburb?: string; state?: string; postcode?: string }): void { this.typed.update((t) => ({ ...t, ...p })); }

  async ask(): Promise<void> {
    const at = this.place(), parcel = parcelFrom(this.parcel());
    const wrong = !this.template() && !(at.suburb && at.state && at.postcode) ? ESTIMATE_WORDS.noPlace : parcelProblem(parcel);
    this.err.set(wrong ?? '');
    if (wrong) return;
    const asked = this.wanted();
    this.busy.set(true);
    try {
      const e = await firstValueFrom(this.api.post<Estimate>('/api/couriers/estimate', { from: at, parcel }));
      // changed while they were being asked: those prices are for something else
      if (this.wanted() !== asked) return;
      this.got.set(e);
      this.placed.set(false);
    } catch (e) {
      this.err.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  use(options: EstimateOption[]): void {
    this.used.emit(options);
    this.placed.set(true);
  }
}
