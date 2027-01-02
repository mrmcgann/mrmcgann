import { ChangeDetectionStrategy, Component, ElementRef, Injector, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CATEGORIES } from '@/lib/categories';
import { DISCOVER_ORDER } from '@/lib/marketplace';
import type { Facets, Suggestion } from '@/lib/search';
import { PHOTO_BUTTON } from '@/lib/photoButton';
import { ourPage } from '@/lib/safePath';
import { Api } from '../core/api';

type Recent = { label: string; href: string };
const RECENT_KEY = 'tb-recent-searches';
/** What's remembered is only ever one of our own pages, whatever this browser was told to keep. */
const ours = (r: Recent): Recent[] => { const href = ourPage(r?.href); return href && typeof r.label === 'string' ? [{ label: r.label, href }] : []; };
function readRecent(): Recent[] {
  try { return (JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') as Recent[]).flatMap(ours).slice(0, 5); } catch { return []; }
}
function pushRecent(r: Recent) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([r, ...readRecent().filter((x) => x.href !== r.href)].slice(0, 5))); } catch { /* private mode */ }
}
const ICON: Record<Suggestion['kind'], string> = { smart: '↵', model: '●', make: '●', category: '▦', type: '▦', state: '⌖', district: '⌖', near: '⌖', store: '⌂', lot: '#', keyword: '⌕' };
// the counts beside the categories: one request per visit, kept at the edge 30 seconds
let facetsAsked: Promise<Facets | null> | null = null;
let boxes = 0;

/**
 * The search box: plain words, read by the API the same way everywhere ("HiLux under 30k" is a Toyota HiLux up to
 * $30,000), so the reading isn't shipped to every browser; a listing number goes straight to the listing. As someone
 * types, the API's suggestions drop down (GET /api/lots/search/suggest: categories, kinds, makes and models with the
 * number live, places, stores by name (migration 66), what the line reads as, and a keyword search), the first
 * website's search bar; empty, their recent searches and the categories. The arrow keys go through whichever's there. On a category's results ("Search within Cars")
 * what's typed stays in that category. A plain form underneath, so it works before the page's script loads.
 */
@Component({
  selector: 'tb-search-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:mousedown)': 'outside($event)' },
  template: `
    <div [class]="'searchbar sb-' + variant()">
      <form role="search" [attr.aria-label]="placeholder() || 'Search Tyrebiter'" class="sb-form" action="/auctions" method="get" (submit)="submit($event)">
        <svg [attr.width]="variant() === 'hero' ? 22 : 18" [attr.height]="variant() === 'hero' ? 22 : 18" viewBox="0 0 24 24" fill="none" stroke="#6E6E73" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
        <input #box type="search" name="q" [value]="text()" (input)="typed($any($event.target).value)" (focus)="focused()" (keydown)="key($event)" enterkeyhint="search" autocomplete="off" spellcheck="false"
          [attr.placeholder]="placeholder() || 'Try “HiLux under 30k”, “tinny in QLD” or “bull bar”'" aria-label="Search cars, trucks, boats, parts and more" [attr.autofocus]="autofocus() ? '' : null"
          role="combobox" [attr.aria-expanded]="showing()" [attr.aria-controls]="showing() ? listId : null" aria-autocomplete="list" [attr.aria-activedescendant]="active() >= 0 ? listId + '-o' + active() : null" />
        @if (text()) { <button type="button" class="sb-clear" aria-label="Clear search" (click)="clear()">×</button> }
        <button type="button" class="sb-cam" [attr.aria-label]="photoLabel" [attr.title]="photoLabel" (click)="photo()" data-testid="search-photo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.6-2.4A1.5 1.5 0 0 1 9.9 5h4.2a1.5 1.5 0 0 1 1.3.6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></svg>
        </button>
        @if (within()) { <input type="hidden" name="cat" [value]="within()" /> }
        <button class="btn btn-blue sb-go">Search</button>
      </form>
      @if (showing()) {
        <div class="sb-pop" data-testid="search-suggestions">
          @if (understood()) { <div class="sb-understood">We’ll search for <b>{{ understood() }}</b></div> }
          <div [id]="listId" role="listbox" aria-label="Suggestions">
            @for (s of items(); track s.kind + '|' + s.label; let i = $index) {
              <a [id]="listId + '-o' + i" role="option" tabindex="-1" [attr.aria-selected]="i === active()" [href]="s.href" [class]="'sb-row' + (i === active() ? ' on' : '') + (s.kind === 'smart' ? ' smart' : '')"
                (mouseenter)="active.set(i)" (click)="pick($event, s)" [attr.data-kind]="s.kind">
                <span class="sb-ic" aria-hidden="true">{{ icon[s.kind] }}</span>
                <span class="sb-txt"><b>{{ s.label }}</b>@if (s.sub) {<span>{{ s.sub }}</span>}</span>
                @if (s.count != null) { <span class="sb-n">{{ s.count ? s.count.toLocaleString('en-AU') + ' live' : 'None live' }}</span> }
              </a>
            }
            @if (empty()) {
              @if (recent().length) {
                <div role="group" aria-label="Recent searches">
                  <div class="sb-h" aria-hidden="true">Recent searches</div>
                  @for (r of recent(); track r.href; let i = $index) {
                    <a [id]="listId + '-o' + i" [href]="r.href" role="option" tabindex="-1" [attr.aria-selected]="i === active()" class="sb-row" [class.on]="i === active()" (click)="pick($event, r)">
                      <span class="sb-ic" aria-hidden="true">↺</span><span class="sb-txt"><b>{{ r.label }}</b></span>
                    </a>
                  }
                </div>
              }
              <div role="group" aria-label="Browse">
                <div class="sb-h" aria-hidden="true">Browse</div>
                <div class="sb-cats" role="presentation">
                  @for (c of cats; track c.href; let i = $index) {
                    <a [id]="listId + '-o' + (recent().length + i)" [href]="c.href" role="option" tabindex="-1" [attr.aria-selected]="recent().length + i === active()" class="sb-cat" [class.on]="recent().length + i === active()" (click)="pick($event, c)"><b>{{ c.label }}</b><span>{{ catCount(c.key) }}</span></a>
                  }
                </div>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class SearchBox {
  readonly variant = input<'hero' | 'overlay' | 'page' | 'header'>('page');
  readonly initial = input('');
  readonly autofocus = input(false);
  /** the box's hint when it isn't the usual one (a category's results: "Search within Cars", as the reference site's) */
  readonly placeholder = input('');
  /** the category what's typed is searched for in ("Search within Cars"); none searches everything */
  readonly within = input('');
  readonly done = output<void>();
  readonly text = signal('');
  readonly open = signal(false);
  readonly active = signal(-1);
  readonly items = signal<Suggestion[]>([]);
  readonly recent = signal<Recent[]>([]);
  readonly facets = signal<Facets | null>(null);
  readonly empty = computed(() => this.open() && !this.text().trim());
  readonly showing = computed(() => this.empty() || this.open() && this.items().length > 0);
  /** what the arrow keys go through: what's suggested, or with nothing typed their recent searches, then the categories */
  private readonly rows = computed<Recent[]>(() => (this.empty() ? [...this.recent(), ...this.cats] : this.items()));
  /** what the API read the whole line as (its first line, when it understood filters in it) */
  readonly understood = computed(() => { const s = this.items()[0]; return s?.kind === 'smart' ? s.label : ''; });
  readonly icon = ICON;
  readonly cats = DISCOVER_ORDER.map((k) => CATEGORIES.find((c) => c.key === k)).filter((c) => !!c).map((c) => ({ key: c.key as string, label: c.short, href: `/auctions?cat=${c.key}` }));
  readonly listId = `sb-${++boxes}`;
  /** "Search with a photo" (register section 82): its panel is loaded the first time it's pressed */
  readonly photoLabel = PHOTO_BUTTON;
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly api = inject(Api);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  /** only the latest answer is shown */
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  ngOnInit() { this.text.set(this.initial()); }

  typed(v: string) {
    this.text.set(v);
    this.open.set(true);
    this.active.set(-1);
    this.ask(v);
  }

  focused() {
    this.open.set(true);
    this.recent.set(readRecent());
    if (!this.facets()) {
      facetsAsked ??= firstValueFrom(this.api.extra<Facets>('/api/lots/facets')).catch(() => null);
      void facetsAsked.then((f) => this.facets.set(f));
    }
    if (this.text().trim() && !this.items().length) this.ask(this.text());
  }

  private ask(v: string) {
    clearTimeout(this.timer);
    const n = ++this.asked;
    if (!v.trim()) { this.items.set([]); return; }
    this.timer = setTimeout(async () => {
      const lines = await firstValueFrom(this.api.extra<Suggestion[]>('/api/lots/search/suggest', { text: v })).catch(() => null);
      if (n === this.asked && Array.isArray(lines)) this.items.set(lines);
    }, 120);
  }

  key(e: KeyboardEvent) {
    const n = this.rows().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.open.set(true); this.active.set(Math.min(this.active() + 1, n - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.active.set(Math.max(this.active() - 1, -1)); }
    // Escape closes the list; so does Tab, moving on as the reference site's search box does (the arrows go through the suggestions)
    else if (e.key === 'Escape' || e.key === 'Tab') { this.open.set(false); this.active.set(-1); }
  }

  async photo() {
    this.open.set(false);
    const { openPhotoSearch } = await import('./photo-search');
    openPhotoSearch(this.injector);
  }

  submit(e: Event) {
    e.preventDefault();
    const s = this.rows()[this.active()];
    if (s) { this.go(s.href, s.label); return; }
    const t = this.text().trim();
    if (/^#?\d{5,7}$/.test(t)) { this.go(`/lot/${t.replace('#', '')}`, `Listing ${t}`); return; }
    const cat = this.within();
    const q = [cat && `cat=${encodeURIComponent(cat)}`, t && `q=${encodeURIComponent(t)}`].filter(Boolean).join('&');
    this.go(q ? `/auctions?${q}` : '/auctions', t || CATEGORIES.find((c) => c.key === cat)?.label || 'Everything');
  }

  pick(e: Event, r: Recent) {
    e.preventDefault();
    this.go(r.href, r.label);
  }

  private go(href: string, label: string) {
    clearTimeout(this.timer);
    pushRecent({ label, href });
    this.open.set(false);
    this.active.set(-1);
    this.done.emit();
    void this.router.navigateByUrl(href);
  }

  clear() {
    this.text.set('');
    this.items.set([]);
    this.active.set(-1);
    this.asked++;
    this.box()?.nativeElement.focus();
  }

  catCount(key: string): string {
    const f = this.facets();
    return f?.cats ? `${(f.cats[key] || 0).toLocaleString('en-AU')} live` : ' ';
  }

  outside(e: MouseEvent) {
    if (!this.host.nativeElement.contains(e.target as Node | null)) this.open.set(false);
  }
}
