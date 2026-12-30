import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NEAR_DEFAULT, NEAR_WITHIN, NEAR_WORDS, placeLine, type Place } from '@/lib/places';
import type { SearchFilters } from '@/lib/search';
import { Api } from '../core/api';

let next = 0;

/**
 * Near a suburb or postcode, in Refine's Location (migration 123): the way Australian sites search (eBay's "within 50 km"
 * of your postcode, carsales' postcode and radius) beside the reference site's Location. The suburbs and postcodes to pick come from
 * GET /api/places as someone types (a postcode typed in full first, as itself); a place is chosen from the list, or a
 * postcode typed in full and Enter. Choosing one clears the state; the distance is 50 km until another is chosen.
 */
@Component({
  selector: 'tb-near-place',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:mousedown)': 'outside($event)' },
  styles: `
    :host{display:grid;gap:10px;margin-top:14px}
    .np-l{display:grid;gap:6px;font-weight:700;font-size:14px}
    .np-box{position:relative}
    .np-pop{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 6px);background:var(--bg,#fff);border:1px solid var(--line);border-radius:18px;
      box-shadow:0 12px 32px rgba(17,17,17,.12);padding:6px;max-height:280px;overflow:auto;list-style:none;margin:0}
    .np-pop li{padding:10px 12px;border-radius:12px;cursor:pointer;font-weight:600}
    .np-pop li.on{background:var(--panel)}
    .np-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .np-row select{flex:1 1 140px;width:auto}
    .np-x{border:0;background:none;padding:0;font:inherit;font-weight:700;color:var(--blue);cursor:pointer;text-decoration:underline}
    .np-said{margin:0;font-weight:600}
  `,
  template: `
    <label class="np-l" [for]="id + '-q'">{{ w.title }}
      <span class="np-box">
        <input class="input" type="text" [id]="id + '-q'" [value]="typed()" (input)="type($any($event.target).value)" (keydown)="key($event)" (focus)="reopen()"
          [placeholder]="w.placeholder" autocomplete="off" spellcheck="false" enterkeyhint="search" role="combobox" aria-autocomplete="list"
          [attr.aria-expanded]="open()" [attr.aria-controls]="id + '-list'" [attr.aria-activedescendant]="open() && active() >= 0 ? id + '-o' + active() : null"
          [attr.aria-describedby]="id + '-hint'" data-testid="near-input" />
        @if (open()) {
          <ul class="np-pop" role="listbox" [id]="id + '-list'" [attr.aria-label]="w.title" data-testid="near-list">
            @for (p of list(); track p.label; let i = $index) {
              <li role="option" [id]="id + '-o' + i" [class.on]="i === active()" [attr.aria-selected]="i === active()" (mouseenter)="active.set(i)"
                (mousedown)="$event.preventDefault()" (click)="pick(p)">{{ line(p) }}</li>
            }
          </ul>
        }
      </span>
    </label>
    <div class="np-row">
      <label class="sr-only" [for]="id + '-w'">{{ w.distance }}</label>
      <select class="input" [id]="id + '-w'" (change)="setWithin($any($event.target).value)" data-testid="near-within">
        @for (o of distances; track o[0]) { <option [value]="o[0]" [selected]="o[0] === within()">{{ o[1] }}</option> }
      </select>
      @if (near() && everywhere()) { <button type="button" class="np-x" (click)="clear()" data-testid="near-clear">{{ w.clear }}</button> }
    </div>
    @if (said()) { <p class="hint np-said" role="status" data-testid="near-said">{{ said() }}</p> }
    <small class="hint" style="margin:0;font-weight:500" [id]="id + '-hint'">{{ w.hint }}</small>
  `,
})
export class NearPlace {
  private readonly api = inject(Api);
  private readonly host = inject(ElementRef<HTMLElement>);
  /** the place the search is near (its address's near), and its distance */
  readonly near = input<string | undefined>(undefined);
  readonly withinSet = input<string | undefined>(undefined, { alias: 'within' });
  readonly changed = output<SearchFilters>();
  /** whether the place can be taken off, to look everywhere (not where a place is what's asked for) */
  readonly everywhere = input(true);

  readonly id = `np${++next}`;
  readonly w = NEAR_WORDS;
  readonly distances = NEAR_WITHIN;
  readonly typed = signal('');
  readonly list = signal<Place[]>([]);
  readonly open = signal(false);
  readonly active = signal(-1);
  readonly said = signal('');
  /** the distance chosen before a place is (kept for when one is) */
  private readonly chosen = signal<string | null>(null);
  readonly within = computed(() => this.chosen() || this.withinSet() || NEAR_DEFAULT);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asked = 0;

  constructor() {
    // the box says the place the search is near (and nothing once it's cleared)
    effect(() => { const n = this.near() || ''; untracked(() => { this.typed.set(n); this.chosen.set(null); }); });
  }

  line(p: Place) { return placeLine(p); }

  type(v: string) {
    this.typed.set(v);
    this.said.set('');
    clearTimeout(this.timer);
    const q = v.trim();
    if (q.length < 2) { this.list.set([]); this.open.set(false); return; }
    this.timer = setTimeout(() => void this.find(q), 180);
  }

  /** the places for what's typed: only the latest answer is shown (and opened, unless Enter asked) */
  private async find(q: string, show = true): Promise<Place[]> {
    const ask = ++this.asked;
    let found: Place[] = [];
    try { found = await firstValueFrom(this.api.extra<Place[]>('/api/places', { q })); } catch { found = []; }
    if (ask !== this.asked) return found;
    this.list.set(found);
    this.active.set(found.length ? 0 : -1);
    if (show) this.open.set(found.length > 0);
    return found;
  }

  reopen() { if (this.list().length && this.typed().trim() !== (this.near() || '')) this.open.set(true); }

  key(e: KeyboardEvent) {
    const n = this.list().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.open.set(true); this.active.set((this.active() + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.open.set(true); this.active.set((this.active() - 1 + n) % n); }
    else if (e.key === 'Escape' && this.open()) { e.preventDefault(); e.stopPropagation(); this.open.set(false); }
    else if (e.key === 'Tab') this.open.set(false);
    else if (e.key === 'Enter') { e.preventDefault(); void this.enter(); }
  }

  /** Enter: the one highlighted in the list; with the list shut, what's typed if it's a place as written (a postcode in
   *  full is itself) or the only one there is; else say what to do */
  private async enter() {
    const q = this.typed().trim();
    if (!q || q === (this.near() || '')) return;
    if (this.open() && this.active() >= 0 && this.list()[this.active()]) { this.pick(this.list()[this.active()]); return; }
    clearTimeout(this.timer);
    const found = await this.find(q, false);
    const hit = found.find((p) => p.label.toLowerCase() === q.toLowerCase()) || (found.length === 1 ? found[0] : null);
    if (hit) { this.pick(hit); return; }
    this.said.set(found.length ? this.w.pick : this.w.none);
    this.open.set(found.length > 0);
  }

  pick(p: Place) {
    this.open.set(false);
    this.said.set('');
    this.typed.set(p.label);
    this.changed.emit({ near: p.label, within: this.within() === NEAR_DEFAULT ? '' : this.within(), state: '', district: '' });
  }

  setWithin(v: string) {
    this.chosen.set(v);
    if (this.near()) this.changed.emit({ within: v === NEAR_DEFAULT ? '' : v });
  }

  clear() {
    this.typed.set('');
    this.list.set([]);
    this.changed.emit({ near: '', within: '' });
  }

  outside(e: MouseEvent) { if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false); }
}
