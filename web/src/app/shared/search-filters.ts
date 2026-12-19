import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CAT, DRIVES, FUELS, LICENCES, STATE_NAMES, TRANS, type CategoryKey } from '@/lib/vehicles';
import {
  BIG_KM_CATEGORIES, CATEGORY_CLEARS, ENDINGS, FILTER_BERTHS, FILTER_BIG_KMS, FILTER_CCS, FILTER_HOURS, FILTER_KMS, FILTER_LENGTHS, FILTER_PRICES, FILTER_REGOS,
  FILTER_SELLERS, FILTER_STATES, FILTER_WORDS, WRITE_OFFS, filterCount, filterGroups, filterMakes, filterModels, filterYears, type Facets, type FilterGroup,
  type SearchFilters,
} from '@/lib/search';
import { MARKET_CATEGORIES } from '@/lib/marketplace';

/** Every filter, the Trade Me Motors way, with live counts beside the options (the first website's SearchFilterPanel). */
@Component({
  selector: 'tb-search-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let f = filters();
    @let fc = facets();
    <div class="filters">
      <div class="fgrp"><b>{{ w.category }}</b>
        <select class="input" [attr.aria-label]="w.category" [value]="f.cat || ''" (change)="setCat(val($event))">
          <option value="">{{ w.everything }}{{ n(fc?.total) }}</option>
          @for (c of cats; track c.key) { <option [value]="c.key">{{ c.label }}{{ n(fc?.cats?.[c.key]) }}</option> }
        </select>
        @if (cat(); as c) {
          <select class="input" aria-label="Type" [value]="f.type || ''" (change)="set({ type: val($event) })">
            <option value="">{{ w.anyType(c.one) }}</option>
            @for (k of c.kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}{{ n(fc?.types?.[k[0]]) }}</option> }
          </select>
        }
      </div>
      @if (has('make')) {
        <div class="fgrp"><b>{{ w.makeModel }}</b>
          <select class="input" aria-label="Make" [value]="f.make || ''" (change)="set({ make: val($event), model: '' })">
            <option value="">{{ w.anyMake }}</option>
            @for (m of makes(); track m) { <option [value]="m">{{ m }}{{ n(fc?.makes?.[m] ?? (fc ? 0 : undefined)) }}</option> }
          </select>
          @if (f.make) {
            <select class="input" aria-label="Model" [value]="f.model || ''" (change)="set({ model: val($event) })">
              <option value="">{{ w.anyModel }}</option>
              @for (m of models(); track m) { <option [value]="m">{{ m }}{{ n(fc?.models?.[f.make + '|' + m]) }}</option> }
            </select>
          }
        </div>
      }
      <div class="fgrp"><b>{{ w.price }}</b>
        <div class="two">
          <select class="input" aria-label="Minimum price" [value]="f.min || ''" (change)="set({ min: val($event) })"><option value="">{{ w.noMin }}</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          <select class="input" aria-label="Maximum price" [value]="f.max || ''" (change)="set({ max: val($event) })"><option value="">{{ w.noMax }}</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      </div>
      @if (has('year')) {
        <div class="fgrp"><b>{{ w.year }}</b>
          <div class="two">
            <select class="input" aria-label="Year from" [value]="f.ymin || ''" (change)="set({ ymin: val($event) })"><option value="">{{ w.from }}</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Year to" [value]="f.ymax || ''" (change)="set({ ymax: val($event) })"><option value="">{{ w.to }}</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
        </div>
      }
      @if (has('kms')) {
        <div class="fgrp"><b>{{ w.kms }}</b>
          <select class="input" aria-label="Maximum kilometres" [value]="f.km || ''" (change)="set({ km: val($event) })"><option value="">{{ w.anyKms }}</option>@for (o of kms(); track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (has('hours')) {
        <div class="fgrp"><b>{{ w.hours }}</b>
          <select class="input" aria-label="Maximum engine hours" [value]="f.hrs || ''" (change)="set({ hrs: val($event) })"><option value="">{{ w.anyHours }}</option>@for (o of hours; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (has('cc')) {
        <div class="fgrp"><b>{{ w.engineSize }}</b>
          <div class="two">
            <select class="input" aria-label="Engine size from" [value]="f.ccmin || ''" (change)="set({ ccmin: val($event) })"><option value="">{{ w.from }}</option>@for (o of ccs; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Engine size to" [value]="f.ccmax || ''" (change)="set({ ccmax: val($event) })"><option value="">{{ w.to }}</option>@for (o of ccs; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
          <label class="checkrow"><input type="checkbox" [checked]="f.lams === '1'" (change)="set({ lams: checked($event) })" />{{ w.lams }}</label>
        </div>
      }
      @if (has('lic')) {
        <div class="fgrp"><b>{{ w.licence }}</b>
          <select class="input" aria-label="Licence" [value]="f.lic || ''" (change)="set({ lic: val($event) })"><option value="">{{ w.anyLicence }}</option>@for (o of licences; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          <span class="hint">{{ w.licenceHint }}</span>
        </div>
      }
      @if (has('berths')) {
        <div class="fgrp"><b>{{ w.sleeps }}</b>
          <select class="input" aria-label="Sleeps at least" [value]="f.berths || ''" (change)="set({ berths: val($event) })"><option value="">{{ w.any }}</option>@for (o of berths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </div>
      }
      @if (has('length')) {
        <div class="fgrp"><b>{{ w.length }}</b>
          <div class="two">
            <select class="input" aria-label="Length from" [value]="f.lenmin || ''" (change)="set({ lenmin: val($event) })"><option value="">{{ w.from }}</option>@for (o of lengths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" aria-label="Length to" [value]="f.lenmax || ''" (change)="set({ lenmax: val($event) })"><option value="">{{ w.to }}</option>@for (o of lengths; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </div>
        </div>
      }
      @if (has('trans')) {
        <div class="fgrp"><b>{{ w.trans }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'trans', opts: trans, counts: fc?.trans }" /></div>
      }
      @if (has('fuel')) {
        <div class="fgrp"><b>{{ w.fuel }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'fuel', opts: fuels, counts: fc?.fuels }" /></div>
      }
      @if (has('drive')) {
        <div class="fgrp"><b>{{ w.drive }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'drive', opts: drives, counts: fc?.drives }" /></div>
      }
      <div class="fgrp"><b>{{ w.location }}</b>
        <select class="input" aria-label="State" [value]="f.state || ''" (change)="set({ state: val($event) })">
          <option value="">{{ w.allAustralia }}</option>
          @for (s of states; track s) { <option [value]="s">{{ stateName(s) }}{{ n(fc?.states?.[s] ?? (fc ? 0 : undefined)) }}</option> }
        </select>
      </div>
      <div class="fgrp"><b>{{ w.seller }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'seller', opts: sellers }" /></div>
      @if (has('rego')) {
        <div class="fgrp"><b>{{ w.rego }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'rego', opts: regos }" /></div>
      }
      @if (has('wo')) {
        <div class="fgrp"><b>{{ w.writeOff }}</b><ng-container *ngTemplateOutlet="chipset; context: { key: 'wo', opts: writeOffs }" /></div>
      }
      <div class="fgrp"><b>{{ w.auction }}</b>
        <label class="checkrow"><input type="checkbox" [checked]="f.nores === '1'" (change)="set({ nores: checked($event) })" />{{ w.nores }}</label>
        <label class="checkrow"><input type="checkbox" [checked]="f.buynow === '1'" (change)="set({ buynow: checked($event) })" />{{ w.buynow }}</label>
        <select class="input" aria-label="Closing" [value]="f.ending || ''" (change)="set({ ending: val($event) })"><option value="">{{ w.anyClose }}</option>@for (o of endings; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
      </div>
    </div>

    <ng-template #chipset let-key="key" let-opts="opts" let-counts="counts">
      <div class="chipset">
        <button type="button" [class.on]="!get(key)" (click)="setKey(key, '')">{{ w.any }}</button>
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

  readonly w = FILTER_WORDS;
  readonly cats = (MARKET_CATEGORIES as readonly string[]).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  readonly years = filterYears(); readonly prices = FILTER_PRICES; readonly hours = FILTER_HOURS; readonly ccs = FILTER_CCS; readonly lengths = FILTER_LENGTHS;
  readonly berths = FILTER_BERTHS; readonly licences = LICENCES; readonly trans = TRANS; readonly fuels = FUELS; readonly drives = DRIVES;
  readonly writeOffs = WRITE_OFFS; readonly endings = ENDINGS; readonly states = FILTER_STATES;
  readonly sellers = FILTER_SELLERS;
  readonly regos = FILTER_REGOS;

  readonly cat = computed(() => { const k = this.filters().cat; return k && k !== 'cheap' ? CAT[k as CategoryKey] || null : null; });
  /** the groups this category shows (both websites and both apps: filterGroups()) */
  readonly groups = computed(() => filterGroups(this.filters().cat));
  readonly kms = computed(() => (BIG_KM_CATEGORIES.includes(this.filters().cat || '') ? FILTER_BIG_KMS : FILTER_KMS));
  readonly makes = computed(() => filterMakes(this.filters(), this.facets()));
  readonly models = computed(() => filterModels(this.filters(), this.facets()));

  has(g: FilterGroup) { return this.groups().includes(g); }
  n(v: number | null | undefined) { return filterCount(v); }
  setCat(cat: string) { this.changed.emit({ cat, ...Object.fromEntries(CATEGORY_CLEARS.map((k) => [k, ''])) } as SearchFilters); }
  val(e: Event) { return (e.target as HTMLSelectElement).value; }
  checked(e: Event) { return (e.target as HTMLInputElement).checked ? '1' : ''; }
  stateName(s: string) { return STATE_NAMES[s] || s; }
  set(patch: SearchFilters) { this.changed.emit(patch); }
  get(key: string) { return (this.filters() as Record<string, string | undefined>)[key] || ''; }
  setKey(key: string, v: string) { this.changed.emit({ [key]: v } as SearchFilters); }
}
