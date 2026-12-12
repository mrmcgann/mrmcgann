import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CAT, DRIVES, FUELS, LICENCES, STATE_NAMES, TRANS, makesFor, modelsFor, type CategoryKey } from '@/lib/vehicles';
import { ENDINGS, WRITE_OFFS, type Facets, type SearchFilters } from '@/lib/search';
import { MARKET_CATEGORIES } from '@/lib/marketplace';

const YEARS = Array.from({ length: 45 }, (_, i) => new Date().getFullYear() + 1 - i).map((y) => [String(y), String(y)] as [string, string]);
const PRICES = [1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000, 100000, 150000, 250000].map((p) => [String(p), '$' + p.toLocaleString('en-AU')] as [string, string]);
const KMS = [10000, 30000, 50000, 75000, 100000, 150000, 200000, 300000, 500000];
const BIG_KMS = [100000, 200000, 300000, 500000, 750000, 1000000, 1500000]; // trucks and buses: a million km is ordinary
const HOURS = [100, 250, 500, 1000, 2000, 5000, 10000].map((h) => [String(h), `Under ${h.toLocaleString('en-AU')} hrs`] as [string, string]);
const CCS = [50, 125, 250, 300, 400, 500, 650, 750, 900, 1000, 1200, 1800].map((c) => [String(c), `${c} cc`] as [string, string]);
const LENGTHS = [3, 4, 5, 6, 7, 8, 10, 12, 15].map((l) => [String(l), `${l} m`] as [string, string]);
const BERTHS = [1, 2, 3, 4, 5, 6, 8].map((b) => [String(b), `${b}+`] as [string, string]);
const STATES = ['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

/** Every filter, the Trade Me Motors way, with live counts beside the options (the first website's SearchFilterPanel). */
@Component({
  selector: 'tb-search-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let f = filters();
    @let fc = facets();
    <div class="filters">
      <div class="fgrp"><b>Category</b>
        <select class="input" aria-label="Category" [value]="f.cat || ''" (change)="set({ cat: val($event), type: '', lams: '', lic: '', berths: '', ccmin: '', ccmax: '', lenmin: '', lenmax: '', hrs: '', km: '' })">
          <option value="">Everything{{ n(fc?.total) }}</option>
          @for (c of cats; track c.key) { <option [value]="c.key">{{ c.label }}{{ n(fc?.cats?.[c.key]) }}</option> }
        </select>
        @if (cat(); as c) {
          <select class="input" aria-label="Type" [value]="f.type || ''" (change)="set({ type: val($event) })">
            <option value="">Any {{ c.one }} type</option>
            @for (k of c.kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}{{ n(fc?.types?.[k[0]]) }}</option> }
          </select>
        }
      </div>
      @if (usage() !== 'none') {
        <div class="fgrp"><b>Make &amp; model</b>
          <select class="input" aria-label="Make" [value]="f.make || ''" (change)="set({ make: val($event), model: '' })">
            <option value="">Any make</option>
            @for (m of makes(); track m) { <option [value]="m">{{ m }}{{ n(fc?.makes?.[m] ?? (fc ? 0 : undefined)) }}</option> }
          </select>
          @if (f.make) {
            <select class="input" aria-label="Model" [value]="f.model || ''" (change)="set({ model: val($event) })">
              <option value="">Any model</option>
              @for (m of models(); track m) { <option [value]="m">{{ m }}{{ n(fc?.models?.[f.make + '|' + m]) }}</option> }
            </select>
          }
        </div>
      }
      <div class="fgrp"><b>Price</b>
        <div class="two">
          <select class="input" aria-label="Minimum price" [value]="f.min || ''" (change)="set({ min: val($event) })"><option value="">No min</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          <select class="input" aria-label="Maximum price" [value]="f.max || ''" (change)="set({ max: val($event) })"><option value="">No max</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      </div>
      @if (usage() !== 'none') {
        <div class="fgrp"><b>Year</b>
          <div class="two">
            <select class="input" aria-label="Year from" [value]="f.ymin || ''" (change)="set({ ymin: val($event) })"><option value="">From</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Year to" [value]="f.ymax || ''" (change)="set({ ymax: val($event) })"><option value="">To</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
        </div>
      }
      @if (usage() === 'km') {
        <div class="fgrp"><b>Kilometres</b>
          <select class="input" aria-label="Maximum kilometres" [value]="f.km || ''" (change)="set({ km: val($event) })"><option value="">Any kilometres</option>@for (o of kms(); track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (usage() === 'hours' || extras().includes('hours')) {
        <div class="fgrp"><b>Engine hours</b>
          <select class="input" aria-label="Maximum engine hours" [value]="f.hrs || ''" (change)="set({ hrs: val($event) })"><option value="">Any hours</option>@for (o of hours; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (extras().includes('cc')) {
        <div class="fgrp"><b>Engine size</b>
          <div class="two">
            <select class="input" aria-label="Engine size from" [value]="f.ccmin || ''" (change)="set({ ccmin: val($event) })"><option value="">From</option>@for (o of ccs; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Engine size to" [value]="f.ccmax || ''" (change)="set({ ccmax: val($event) })"><option value="">To</option>@for (o of ccs; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
          <label class="checkrow"><input type="checkbox" [checked]="f.lams === '1'" (change)="set({ lams: checked($event) })" />LAMS approved (learners)</label>
        </div>
      }
      @if (extras().includes('lic')) {
        <div class="fgrp"><b>Licence you hold</b>
          <select class="input" aria-label="Licence" [value]="f.lic || ''" (change)="set({ lic: val($event) })"><option value="">Any licence</option>@for (o of licences; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          <span class="hint">Shows what you can drive on that licence.</span>
        </div>
      }
      @if (extras().includes('berths')) {
        <div class="fgrp"><b>Sleeps</b>
          <select class="input" aria-label="Sleeps at least" [value]="f.berths || ''" (change)="set({ berths: val($event) })"><option value="">Any</option>@for (o of berths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (extras().includes('length')) {
        <div class="fgrp"><b>Length</b>
          <div class="two">
            <select class="input" aria-label="Length from" [value]="f.lenmin || ''" (change)="set({ lenmin: val($event) })"><option value="">From</option>@for (o of lengths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Length to" [value]="f.lenmax || ''" (change)="set({ lenmax: val($event) })"><option value="">To</option>@for (o of lengths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
        </div>
      }
      @if (usage() !== 'none') {
        <div class="fgrp"><b>Transmission</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'trans', opts: trans, counts: fc?.trans }" /></div>
        @if (f.cat !== 'trailers' && f.cat !== 'caravans' && f.cat !== 'horse-floats') {
          <div class="fgrp"><b>Fuel</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'fuel', opts: fuels, counts: fc?.fuels }" /></div>
        }
        @if (!cat() || extras().includes('drive')) {
          <div class="fgrp"><b>Drive</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'drive', opts: drives, counts: fc?.drives }" /></div>
        }
      }
      <div class="fgrp"><b>Location</b>
        <select class="input" aria-label="State" [value]="f.state || ''" (change)="set({ state: val($event) })">
          <option value="">All of Australia</option>
          @for (s of states; track s) { <option [value]="s">{{ stateName(s) }}{{ n(fc?.states?.[s] ?? (fc ? 0 : undefined)) }}</option> }
        </select>
      </div>
      <div class="fgrp"><b>Seller</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'seller', opts: sellers }" /></div>
      @if (usage() !== 'none') {
        <div class="fgrp"><b>Registration</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'rego', opts: regos }" /></div>
        <div class="fgrp"><b>Write-off history</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'wo', opts: writeOffs }" /></div>
      }
      <div class="fgrp"><b>Auction</b>
        <label class="checkrow"><input type="checkbox" [checked]="f.nores === '1'" (change)="set({ nores: checked($event) })" />No reserve, or reserve met</label>
        <label class="checkrow"><input type="checkbox" [checked]="f.buynow === '1'" (change)="set({ buynow: checked($event) })" />Buy Now available</label>
        <select class="input" aria-label="Closing" [value]="f.ending || ''" (change)="set({ ending: val($event) })"><option value="">Closing any time</option>@for (o of endings; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
      </div>
    </div>

    <ng-template #chipset let-key="key" let-opts="opts" let-counts="counts">
      <div class="chipset">
        <button type="button" [class.on]="!get(key)" (click)="setKey(key, '')">Any</button>
        @for (o of opts; track o[0]) {
          <button type="button" [class.on]="get(key) === o[0]" [attr.aria-pressed]="get(key) === o[0]" (click)="setKey(key, get(key) === o[0] ? '' : o[0])">{{ o[1] }}@if (counts) {<small>{{ (counts[o[0]] || 0).toLocaleString('en-AU') }}</small>}</button>
        }
      </div>
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
})
export class SearchFilterPanel {
  readonly filters = input<SearchFilters>({});
  readonly facets = input<Facets | null>(null);
  readonly changed = output<SearchFilters>();

  readonly cats = (MARKET_CATEGORIES as readonly string[]).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  readonly years = YEARS; readonly prices = PRICES; readonly hours = HOURS; readonly ccs = CCS; readonly lengths = LENGTHS; readonly berths = BERTHS;
  readonly licences = LICENCES; readonly trans = TRANS; readonly fuels = FUELS; readonly drives = DRIVES; readonly writeOffs = WRITE_OFFS;
  readonly endings = ENDINGS; readonly states = STATES;
  readonly sellers: [string, string][] = [['private', 'Private'], ['business', 'Business']];
  readonly regos: [string, string][] = [['registered', 'Registered'], ['unregistered', 'Unregistered']];

  readonly cat = computed(() => { const k = this.filters().cat; return k && k !== 'cheap' ? CAT[k as CategoryKey] || null : null; });
  readonly usage = computed(() => this.cat()?.usage || 'km');
  readonly extras = computed<string[]>(() => this.cat()?.extras || []);
  readonly kms = computed(() => (['trucks', 'buses'].includes(this.filters().cat || '') ? BIG_KMS : KMS).map((k) => [String(k), `Under ${k.toLocaleString('en-AU')} km`] as [string, string]));
  readonly makes = computed(() => {
    const f = this.filters(), fc = this.facets();
    const live = Object.entries(fc?.makes || {}).sort((a, b) => b[1] - a[1]).map(([m]) => m);
    const all = [...live, ...makesFor(this.cat()?.key).filter((m) => !live.includes(m)).sort()];
    if (f.make && !all.includes(f.make)) all.unshift(f.make);
    return all;
  });
  readonly models = computed(() => {
    const f = this.filters(), fc = this.facets();
    if (!f.make) return [];
    const live = Object.entries(fc?.models || {}).filter(([k]) => k.toLowerCase().startsWith(f.make!.toLowerCase() + '|')).sort((a, b) => b[1] - a[1]).map(([k]) => k.split('|')[1]);
    const all = [...live, ...modelsFor(f.make, this.cat()?.key).filter((m) => !live.some((x) => x.toLowerCase() === m.toLowerCase()))];
    if (f.model && !all.some((m) => m.toLowerCase() === f.model!.toLowerCase())) all.unshift(f.model);
    return all;
  });

  n(v: number | null | undefined) { return v == null ? '' : ` (${v.toLocaleString('en-AU')})`; }
  val(e: Event) { return (e.target as HTMLSelectElement).value; }
  checked(e: Event) { return (e.target as HTMLInputElement).checked ? '1' : ''; }
  stateName(s: string) { return STATE_NAMES[s] || s; }
  set(patch: SearchFilters) { this.changed.emit(patch); }
  get(key: string) { return (this.filters() as Record<string, string | undefined>)[key] || ''; }
  setKey(key: string, v: string) { this.changed.emit({ [key]: v } as SearchFilters); }
}
