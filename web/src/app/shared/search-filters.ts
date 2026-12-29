import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CAT, DRIVES, FUELS, LICENCES, STATE_NAMES, TRANS, type CategoryKey } from '@/lib/vehicles';
import {
  BIG_KM_CATEGORIES, CATEGORY_CLEARS, ENDINGS, FILTER_BERTHS, FILTER_BIG_KMS, FILTER_CCS, FILTER_HOURS, FILTER_KMS, FILTER_LENGTHS, FILTER_PRICES, FILTER_REGOS,
  CONDITION_FILTERS, FILTER_SELLERS, FILTER_STATES, FILTER_WORDS, GROUP_KEYS, LISTING_TYPES, SAFETY_RATINGS, WRITE_OFFS, filterAnyMake, filterCount, filterDistricts, filterGroups, filterMakeTitle,
  filterMakes, filterModels, filterYears, groupTitle, groupValue, type Facets, type FilterGroup, type SearchFilters,
} from '@/lib/search';
import { DISCOVER_ORDER } from '@/lib/marketplace';
import { DISTRICTS } from '@/lib/districts';
import { DELIVER_TO } from '@/lib/shipping';
import { DeliverTo } from '../core/deliver-to';
import { NearPlace } from './near-place';

/**
 * Refine, the way the reference site's has it: every filter the category has, in the reference site's order (filterGroups(): both websites
 * and both apps), each folded shut with what's chosen beside its name, the Buy Now and reserve switches at the bottom,
 * then "Clear all refinements". `only` shows one group's choices on their own, for a chip beside Refine. Each menu marks
 * its chosen option itself: a select's value bound before its options exist shows the first one.
 */
@Component({
  selector: 'tb-search-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let f = filters();
    @if (only(); as g) {
      <div class="rf-one"><ng-container *ngTemplateOutlet="body; context: { g }" /></div>
    } @else {
      <div class="refine">
        @for (g of folded(); track g) {
          <details class="rf" [open]="opened() === g" (toggle)="toggled(g, $event)">
            <summary><span class="rf-name">{{ title(g) }}</span><span class="rf-val" [class.set]="isSet(g)">{{ value(g) }}</span></summary>
            <div class="rf-body"><ng-container *ngTemplateOutlet="body; context: { g }" /></div>
          </details>
        }
        <div class="rf-switches">
          @if (has('cc')) { <label class="rf-switch"><span>{{ w.lams }}</span><input type="checkbox" role="switch" [checked]="f.lams === '1'" (change)="set({ lams: checked($event) })" /></label> }
          <label class="rf-switch"><span>{{ w.buynow }}</span><input type="checkbox" role="switch" [checked]="f.buynow === '1'" (change)="set({ buynow: checked($event) })" /></label>
          <label class="rf-switch"><span>{{ w.nores }}</span><input type="checkbox" role="switch" [checked]="f.nores === '1'" (change)="set({ nores: checked($event) })" /></label>
          <!-- the reference site's Free shipping filter (migration 93): parts, and a search across everything -->
          @if (has('shipping')) { <label class="rf-switch"><span>{{ w.free }}</span><input type="checkbox" role="switch" [checked]="f.free === '1'" (change)="set({ free: checked($event) })" data-testid="filter-free" /></label> }
          <!-- where you're delivering to (migration 94: the reference site's shipping location): the shipping and delivery times shown,
               kept in this browser (the member's address until one's chosen); not a filter, so the results are the same -->
          @if (has('shipping')) {
            <label class="rf-closing"><span>{{ dw.label }}</span>
              <select class="input" (change)="deliverTo.set(val($event) || null)" aria-describedby="rf-deliver-to" data-testid="filter-deliver-to">
                <option value="" [selected]="!deliverTo.state()">{{ dw.choose }}</option>@for (s of states; track s) {<option [value]="s" [selected]="s === deliverTo.state()">{{ stateName(s) }}</option>}
              </select>
              <small class="hint" id="rf-deliver-to" style="margin:0;font-weight:500">{{ dw.lead }}</small>
            </label>
          }
          <label class="rf-closing"><span>{{ w.closing }}</span>
            <select class="input" (change)="set({ ending: val($event) })"><option value="" [selected]="!f.ending">{{ w.anyClose }}</option>@for (o of endings; track o[0]) {<option [value]="o[0]" [selected]="o[0] === f.ending">{{ o[1] }}</option>}</select>
          </label>
        </div>
      </div>
    }

    <ng-template #body let-g="g">
      @let fc = facets();
      @switch (g) {
        @case ('category') {
          <select class="input" [attr.aria-label]="w.category" (change)="setCat(val($event))">
            <option value="" [selected]="!f.cat">{{ w.everything }}{{ n(fc?.total) }}</option>
            @for (c of cats; track c.key) { <option [value]="c.key" [selected]="c.key === f.cat">{{ c.label }}{{ n(fc?.cats?.[c.key]) }}</option> }
          </select>
        }
        @case ('state') {
          <select class="input" [attr.aria-label]="w.location" (change)="setState(val($event))" data-testid="filter-state">
            <option value="" [selected]="!f.state">{{ w.allAustralia }}</option>
            @for (s of states; track s) { <option [value]="s" [selected]="s === f.state">{{ stateName(s) }}{{ n(fc?.states?.[s] ?? (fc ? 0 : undefined)) }}</option> }
          </select>
          <!-- then a district inside it (migration 127: the reference site's districts, here a state's council areas), A to Z -->
          @if (districts().length) {
            <select class="input" [attr.aria-label]="w.district" (change)="set({ district: val($event) })" data-testid="filter-district">
              <option value="" [selected]="!f.district">{{ w.allDistricts }}</option>
              @for (d of districts(); track d) { <option [value]="d" [selected]="d === f.district">{{ d }}{{ n(fc?.districts?.[d] ?? (fc ? 0 : undefined)) }}</option> }
            </select>
          }
          <!-- or within a distance of a suburb or postcode (migration 123): choosing one leaves the state, and the reverse -->
          <tb-near-place [near]="f.near" [within]="f.within" (changed)="set($event)" />
          <!-- only what can be picked up (migration 125: the reference site's filter; the apps' Pick-up near me turns it on with their suburb) -->
          <label class="rf-switch"><span>{{ w.pickup }}</span><input type="checkbox" role="switch" [checked]="f.pickup === '1'" (change)="set({ pickup: checked($event) })" data-testid="filter-pickup" /></label>
        }
        @case ('type') {
          @if (cat(); as c) {
            <div class="chipset">
              <button type="button" [class.on]="!f.type" (click)="set({ type: '' })">{{ w.all }}</button>
              @for (k of c.kinds; track k[0]) {
                <button type="button" [class.on]="f.type === k[0]" [attr.aria-pressed]="f.type === k[0]" (click)="set({ type: f.type === k[0] ? '' : k[0] })">{{ k[1] }}@if (fc?.types) {<small>{{ (fc?.types?.[k[0]] || 0).toLocaleString('en-AU') }}</small>}</button>
              }
            </div>
          }
        }
        @case ('make') {
          <!-- a make, what a part suits, or a helmet's or an outboard's own brand (which has no list of models) -->
          <select class="input" [attr.aria-label]="makeTitle()" (change)="set({ make: val($event), model: '' })" data-testid="filter-make">
            <option value="" [selected]="!f.make">{{ anyMake() }}</option>
            @for (m of makes(); track m) { <option [value]="m" [selected]="m === f.make">{{ m }}{{ n(fc?.makes?.[m] ?? (fc ? 0 : undefined)) }}</option> }
          </select>
          @if (f.make && models().length) {
            <select class="input" aria-label="Model" (change)="set({ model: val($event) })">
              <option value="" [selected]="!f.model">{{ w.anyModel }}</option>
              @for (m of models(); track m) { <option [value]="m" [selected]="m === f.model">{{ m }}{{ n(fc?.models?.[f.make + '|' + m]) }}</option> }
            </select>
          }
        }
        @case ('price') { <ng-container *ngTemplateOutlet="range; context: { lo: 'min', hi: 'max', opts: prices, from: w.noMin, to: w.noMax, label: w.price }" /> }
        @case ('year') { <ng-container *ngTemplateOutlet="range; context: { lo: 'ymin', hi: 'ymax', opts: years, from: w.from, to: w.to, label: w.year }" /> }
        @case ('cc') { <ng-container *ngTemplateOutlet="range; context: { lo: 'ccmin', hi: 'ccmax', opts: ccs, from: w.from, to: w.to, label: w.engineSize }" /> }
        @case ('length') { <ng-container *ngTemplateOutlet="range; context: { lo: 'lenmin', hi: 'lenmax', opts: lengths, from: w.from, to: w.to, label: w.length }" /> }
        @case ('kms') { <ng-container *ngTemplateOutlet="one; context: { key: 'km', opts: kms(), any: w.anyKms, label: w.kms }" /> }
        @case ('hours') { <ng-container *ngTemplateOutlet="one; context: { key: 'hrs', opts: hours, any: w.anyHours, label: w.hours }" /> }
        @case ('berths') { <ng-container *ngTemplateOutlet="one; context: { key: 'berths', opts: berths, any: w.any, label: w.sleeps }" /> }
        @case ('lic') {
          <ng-container *ngTemplateOutlet="one; context: { key: 'lic', opts: licences, any: w.anyLicence, label: w.licence }" />
          <span class="hint">{{ w.licenceHint }}</span>
        }
        @case ('fuel') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'fuel', opts: fuels, counts: fc?.fuels }" /> }
        @case ('trans') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'trans', opts: trans, counts: fc?.trans }" /> }
        @case ('drive') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'drive', opts: drives, counts: fc?.drives }" /> }
        <!-- a car's safety stars (migration 158): cars in the Used Car Safety Ratings only -->
        @case ('safety') {
          <ng-container *ngTemplateOutlet="chipset; context: { key: 'safety', opts: safetyRatings, any: w.any }" />
          <small class="hint" style="margin:0;font-weight:500" data-testid="filter-safety-hint">{{ w.safetyHint }}</small>
        }
        <!-- new, a demonstrator or used (migration 168) -->
        @case ('cond') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'cond', opts: conditions }" /> }
        @case ('seller') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'seller', opts: sellers }" /> }
        @case ('how') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'how', opts: listingTypes }" /> }
        @case ('rego') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'rego', opts: regos }" /> }
        @case ('wo') { <ng-container *ngTemplateOutlet="chipset; context: { key: 'wo', opts: writeOffs }" /> }
      }
    </ng-template>

    <ng-template #range let-lo="lo" let-hi="hi" let-opts="opts" let-from="from" let-to="to" let-label="label">
      <div class="two">
        <select class="input" [attr.aria-label]="label + ', ' + from" (change)="setKey(lo, val($event))"><option value="" [selected]="!get(lo)">{{ from }}</option>@for (o of opts; track o[0]) {<option [value]="o[0]" [selected]="o[0] === get(lo)">{{ o[1] }}</option>}</select>
        <select class="input" [attr.aria-label]="label + ', ' + to" (change)="setKey(hi, val($event))"><option value="" [selected]="!get(hi)">{{ to }}</option>@for (o of opts; track o[0]) {<option [value]="o[0]" [selected]="o[0] === get(hi)">{{ o[1] }}</option>}</select>
      </div>
    </ng-template>

    <ng-template #one let-key="key" let-opts="opts" let-any="any" let-label="label">
      <select class="input" [attr.aria-label]="label" (change)="setKey(key, val($event))"><option value="" [selected]="!get(key)">{{ any }}</option>@for (o of opts; track o[0]) {<option [value]="o[0]" [selected]="o[0] === get(key)">{{ o[1] }}</option>}</select>
    </ng-template>

    <ng-template #chipset let-key="key" let-opts="opts" let-counts="counts" let-any="any">
      <div class="chipset">
        <button type="button" [class.on]="!get(key)" (click)="setKey(key, '')">{{ any || w.all }}</button>
        @for (o of opts; track o[0]) {
          <button type="button" [class.on]="get(key) === o[0]" [attr.aria-pressed]="get(key) === o[0]" (click)="setKey(key, get(key) === o[0] ? '' : o[0])">{{ o[1] }}@if (counts) {<small>{{ (counts[o[0]] || 0).toLocaleString('en-AU') }}</small>}</button>
        }
      </div>
    </ng-template>
  `,
  imports: [NgTemplateOutlet, NearPlace],
})
export class SearchFilterPanel {
  readonly filters = input<SearchFilters>({});
  readonly facets = input<Facets | null>(null);
  /** one group's choices on their own (a chip beside Refine), else the whole Refine list */
  readonly only = input<FilterGroup | null>(null);
  readonly changed = output<SearchFilters>();

  readonly w = FILTER_WORDS;
  readonly dw = DELIVER_TO;
  readonly deliverTo = inject(DeliverTo);
  readonly cats = (DISCOVER_ORDER as readonly string[]).map((k) => CAT[k as CategoryKey]).filter(Boolean);
  readonly years = filterYears(); readonly prices = FILTER_PRICES; readonly hours = FILTER_HOURS; readonly ccs = FILTER_CCS; readonly lengths = FILTER_LENGTHS;
  readonly berths = FILTER_BERTHS; readonly licences = LICENCES; readonly trans = TRANS; readonly fuels = FUELS; readonly drives = DRIVES;
  readonly conditions = CONDITION_FILTERS;
  readonly writeOffs = WRITE_OFFS; readonly safetyRatings = SAFETY_RATINGS; readonly endings = ENDINGS; readonly states = FILTER_STATES;
  readonly sellers = FILTER_SELLERS; readonly regos = FILTER_REGOS; readonly listingTypes = LISTING_TYPES;

  readonly cat = computed(() => { const k = this.filters().cat; return k && k !== 'cheap' ? CAT[k as CategoryKey] || null : null; });
  /** the groups this category shows, in the reference site's order (both websites and both apps: filterGroups()) */
  readonly groups = computed(() => filterGroups(this.filters().cat));
  /** the ones folded into Refine's list: all but the switches, which sit at the bottom */
  readonly folded = computed(() => this.groups().filter((g) => g !== 'auction' && g !== 'shipping'));
  /** the one group open in the list (one at a time, as the reference site's) */
  readonly opened = signal<FilterGroup | null>(null);
  readonly kms = computed(() => (BIG_KM_CATEGORIES.includes(this.filters().cat || '') ? FILTER_BIG_KMS : FILTER_KMS));
  /** a make, what a part suits ("Suits make"), or gear's and a boat part's own brand */
  readonly makeTitle = computed(() => filterMakeTitle(this.filters().cat));
  readonly anyMake = computed(() => filterAnyMake(this.filters().cat));
  readonly makes = computed(() => filterMakes(this.filters(), this.facets()));
  readonly models = computed(() => filterModels(this.filters(), this.facets()));
  /** the chosen state's districts, A to Z (none for a state with only one) */
  readonly districts = computed(() => filterDistricts(DISTRICTS[this.filters().state || ''], this.filters()));

  has(g: FilterGroup) { return this.groups().includes(g); }
  title(g: FilterGroup) { return groupTitle(g, this.filters().cat); }
  value(g: FilterGroup) { return groupValue(g, this.filters()); }
  isSet(g: FilterGroup) { return GROUP_KEYS[g].some((k) => !!this.filters()[k]); }
  toggled(g: FilterGroup, e: Event) {
    const open = (e.target as HTMLDetailsElement).open;
    if (open) this.opened.set(g);
    else if (this.opened() === g) this.opened.set(null);
  }
  n(v: number | null | undefined) { return filterCount(v); }
  setCat(cat: string) { this.changed.emit({ cat, ...Object.fromEntries(CATEGORY_CLEARS.map((k) => [k, ''])) } as SearchFilters); }
  val(e: Event) { return (e.target as HTMLSelectElement).value; }
  checked(e: Event) { return (e.target as HTMLInputElement).checked ? '1' : ''; }
  stateName(s: string) { return STATE_NAMES[s] || s; }
  set(patch: SearchFilters) { this.changed.emit(patch); }
  /** a state chosen: its district starts again, and the place to be near goes (Refine's Location is one or the other) */
  setState(s: string) { this.changed.emit(s ? { state: s, district: '', near: '', within: '' } : { state: '', district: '' }); }
  get(key: string) { return (this.filters() as Record<string, string | undefined>)[key] || ''; }
  setKey(key: string, v: string) { this.changed.emit({ [key]: v } as SearchFilters); }
}
