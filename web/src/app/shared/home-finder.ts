import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { STATE_NAMES } from '@/lib/afterAuction';
import { CAT, type CategoryKey } from '@/lib/vehicles';
import { ALL_CATEGORIES, FINDER_WORDS, HOME_TILES, HOME_TILE_NAMES } from '@/lib/marketplace';
import {
  FILTER_PRICES, FILTER_STATES, FILTER_WORDS, filterAnyMake, filterGroups, filterMakes, filterModels, filterYears, groupTitle, searchHref, toQueryString,
  type Facets, type SearchFilters,
} from '@/lib/search';
import { Api } from '../core/api';

/**
 * The home page's structured search, the reference site's "Find your next car" in our design: a tab for each of the six home tiles
 * and All categories, then what the category is searched by (make and model, its kinds, where, year and price) and
 * keywords. It's a plain form to /auctions, so it works before the page's script loads; in the browser the button
 * counts what matches ("View 1,234 results") and the search opens without a reload.
 */
@Component({
  selector: 'tb-home-finder',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="hf" data-testid="home-finder">
      <h2 class="hf-h" id="hf-h">{{ heading() }}</h2>
      <div class="hf-tabs" role="group" [attr.aria-label]="words.tabs">
        @for (t of tabs; track t.key) {
          <button type="button" class="hf-tab" [attr.aria-pressed]="cat() === t.key" (click)="pick(t.key)" [attr.data-testid]="'finder-tab-' + (t.key || 'all')">{{ t.label }}</button>
        }
      </div>
      <form id="hf-form" class="hf-form" aria-labelledby="hf-h" action="/auctions" method="get" (submit)="go($event)">
        @if (cat()) { <input type="hidden" name="cat" [value]="cat()" /> }
        @if (has('make')) {
          <label class="hf-field"><span>{{ makeTitle() }}</span>
            <select class="input" name="make" [value]="f().make || ''" (change)="set({ make: val($event), model: '' })" data-testid="finder-make">
              <option value="">{{ anyMake() }}</option>
              @for (m of makes(); track m) { <option [value]="m">{{ m }}</option> }
            </select>
          </label>
          <label class="hf-field"><span>Model</span>
            <select class="input" name="model" [value]="f().model || ''" (change)="set({ model: val($event) })" [disabled]="!f().make" data-testid="finder-model">
              <option value="">{{ w.anyModel }}</option>
              @for (m of models(); track m) { <option [value]="m">{{ m }}</option> }
            </select>
          </label>
        }
        @if (kinds().length) {
          <label class="hf-field"><span>{{ typeTitle() }}</span>
            <select class="input" name="type" [value]="f().type || ''" (change)="set({ type: val($event) })" data-testid="finder-type">
              <option value="">{{ w.all }}</option>
              @for (k of kinds(); track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }
            </select>
          </label>
        }
        <label class="hf-field"><span>{{ w.location }}</span>
          <select class="input" name="state" [value]="f().state || ''" (change)="set({ state: val($event) })" data-testid="finder-state">
            <option value="">{{ w.allAustralia }}</option>
            @for (s of states; track s) { <option [value]="s">{{ stateName(s) }}</option> }
          </select>
        </label>
        @if (has('year')) {
          <fieldset class="hf-field hf-two"><legend>{{ w.year }}</legend>
            <select class="input" name="ymin" [attr.aria-label]="w.year + ', ' + w.from" [value]="f().ymin || ''" (change)="set({ ymin: val($event) })"><option value="">{{ w.from }}</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
            <select class="input" name="ymax" [attr.aria-label]="w.year + ', ' + w.to" [value]="f().ymax || ''" (change)="set({ ymax: val($event) })"><option value="">{{ w.to }}</option>@for (o of years; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          </fieldset>
        }
        <fieldset class="hf-field hf-two"><legend>{{ w.price }}</legend>
          <select class="input" name="min" [attr.aria-label]="w.price + ', ' + w.noMin" [value]="f().min || ''" (change)="set({ min: val($event) })"><option value="">{{ w.noMin }}</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
          <select class="input" name="max" [attr.aria-label]="w.price + ', ' + w.noMax" [value]="f().max || ''" (change)="set({ max: val($event) })"><option value="">{{ w.noMax }}</option>@for (o of prices; track o[0]) {<option [value]="o[0]">{{ o[1] }}</option>}</select>
        </fieldset>
        <label class="hf-field hf-q"><span>{{ words.keywords }}</span>
          <input class="input" name="q" type="search" [value]="f().q || ''" (input)="set({ q: val($event) }, false)" [placeholder]="words.keywordsHint" autocomplete="off" data-testid="finder-q" />
        </label>
        <button class="btn btn-blue hf-go" data-testid="finder-go">{{ w.show(total()) }}</button>
      </form>
    </div>
  `,
})
export class HomeFinder {
  private readonly router = inject(Router);
  private readonly api = inject(Api);
  readonly words = FINDER_WORDS;
  readonly w = FILTER_WORDS;
  /** the six tiles, then All categories */
  readonly tabs = [...HOME_TILES.map((key) => ({ key, label: HOME_TILE_NAMES[key] || CAT[key as CategoryKey]?.label || key })), { key: '', label: ALL_CATEGORIES }];
  readonly states = FILTER_STATES;
  readonly years = filterYears();
  readonly prices = FILTER_PRICES;
  readonly f = signal<SearchFilters>({ cat: HOME_TILES[0] });
  readonly cat = computed(() => this.f().cat || '');
  readonly heading = computed(() => this.words.heading(this.cat() ? CAT[this.cat() as CategoryKey]?.one : null));
  readonly groups = computed(() => filterGroups(this.cat() || null));
  readonly kinds = computed(() => (this.cat() && this.groups().includes('type') ? CAT[this.cat() as CategoryKey]?.kinds || [] : []));
  readonly typeTitle = computed(() => groupTitle('type', this.cat() || null));
  /** a make, or what a car part suits */
  readonly makeTitle = computed(() => groupTitle('make', this.cat() || null));
  readonly anyMake = computed(() => filterAnyMake(this.cat() || null));
  readonly facets = signal<Facets | null>(null);
  readonly total = computed(() => this.facets()?.total ?? null);
  readonly makes = computed(() => filterMakes(this.f(), this.facets()));
  readonly models = computed(() => filterModels(this.f(), this.facets()));
  private ready = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => clearTimeout(this.timer));
    // the count is the browser's (the page is the same for everyone, and cached)
    afterNextRender(() => { this.ready = true; this.count(); });
  }

  has(g: string) { return (this.groups() as string[]).includes(g); }
  stateName(s: string) { return STATE_NAMES[s] || s; }
  val(e: Event) { return (e.target as HTMLInputElement | HTMLSelectElement).value; }

  /** Another tab: its category, with what only the last one had cleared. */
  pick(cat: string) {
    const keep = this.f();
    this.f.set({ cat: cat || undefined, state: keep.state, min: keep.min, max: keep.max, q: keep.q });
    this.count();
  }

  set(change: SearchFilters, now = true) {
    const next: SearchFilters = { ...this.f(), ...change };
    for (const k of Object.keys(next) as (keyof SearchFilters)[]) if (!next[k]) delete next[k];
    this.f.set(next);
    if (now) this.count(); else { clearTimeout(this.timer); this.timer = setTimeout(() => this.count(), 350); }
  }

  /** How many match, from the same counts the search page shows. */
  private count() {
    if (!this.ready) return;
    const params = Object.fromEntries(new URLSearchParams(toQueryString(this.f())));
    this.api.extra<Facets>('/api/lots/facets', params).subscribe({ next: (fc) => this.facets.set(fc), error: () => this.facets.set(null) });
  }

  go(e: Event) {
    e.preventDefault();
    void this.router.navigateByUrl(searchHref(this.f()));
  }
}
