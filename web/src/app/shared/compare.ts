import { ChangeDetectionStrategy, Component, Injectable, PLATFORM_ID, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { COMPARE_KEY, COMPARE_MAX, COMPARE_WORDS, cleanPicks, type ComparePick } from '@/lib/compare';

/**
 * The listings picked to compare (src/lib/compare.ts), both websites' way: in this browser only (localStorage, under
 * the same key as the first website's), nothing sent anywhere until the compare page opens. Every tab keeps in step.
 */
@Injectable({ providedIn: 'root' })
export class Comparing {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  /** empty on the server and until the browser has read the list, so the page hydrates as the server drew it */
  readonly picks = signal<ComparePick[]>([]);
  private started = false;

  /** Once, in the browser (the tray starts it): read the list, and follow other tabs' changes. */
  start(): void {
    if (!this.browser || this.started) return;
    this.started = true;
    this.picks.set(this.read());
    window.addEventListener('storage', (e) => { if (e.key === COMPARE_KEY || e.key === null) this.picks.set(this.read()); });
  }

  private read(): ComparePick[] {
    try { return cleanPicks(JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]')); } catch { return []; }
  }

  set(list: ComparePick[]): void {
    const next = cleanPicks(list);
    this.picks.set(next);
    try { localStorage.setItem(COMPARE_KEY, JSON.stringify(next)); } catch { /* private mode: it just won't be remembered */ }
  }

  has(id: number): boolean { return this.picks().some((p) => p.id === id); }
}

/** "Compare" on a listing card or page: ticks it into the browser's list (four at most). */
@Component({
  selector: 'tb-compare-tick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span [class]="small() ? 'cmp cmp-sm' : 'cmp'">
      <label class="cmp-l"><input type="checkbox" [checked]="on()" (change)="flip()" [attr.aria-label]="w.tickLabel(title())" [attr.data-testid]="'compare-' + id()" />{{ w.tick }}</label>
      @if (msg()) { <span class="errmsg" style="font-size:13px" role="status">{{ msg() }}</span> }
    </span>
  `,
})
export class CompareTick {
  readonly id = input.required<number>();
  readonly title = input.required<string>();
  readonly small = input(false);
  private readonly comparing = inject(Comparing);
  readonly w = COMPARE_WORDS;
  readonly msg = signal('');
  readonly on = computed(() => this.comparing.picks().some((p) => p.id === this.id()));

  flip(): void {
    this.msg.set('');
    const list = this.comparing.picks();
    if (this.on()) { this.comparing.set(list.filter((p) => p.id !== this.id())); return; }
    if (list.length >= COMPARE_MAX) { this.msg.set(COMPARE_WORDS.full); return; }
    this.comparing.set([...list, { id: this.id(), title: this.title() }]);
  }
}

/** The bar at the bottom of the screen while listings are picked: how many, clear them, and compare (two or more). */
@Component({
  selector: 'tb-compare-tray',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let list = comparing.picks();
    @if (list.length && !hidden()) {
      <div class="cmp-tray" role="region" [attr.aria-label]="w.trayLabel" data-testid="compare-tray">
        <span><b>{{ list.length }}</b> {{ w.tray(list.length) }}</span>
        <button class="linkbtn" style="color:#FFFFFF;opacity:.8;font-size:14px" (click)="comparing.set([])">{{ w.clear }}</button>
        @if (list.length >= 2) {
          <a class="btn btn-blue" style="height:40px;font-size:15px;padding:0 18px" routerLink="/compare" [queryParams]="{ ids: ids() }" data-testid="compare-open">{{ w.open }}</a>
        }
      </div>
    }
  `,
})
export class CompareTray {
  readonly comparing = inject(Comparing);
  readonly w = COMPARE_WORDS;
  private readonly router = inject(Router);
  private readonly path = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  /** not on the compare page itself, or the staff's pages */
  readonly hidden = computed(() => this.path().startsWith('/compare') || this.path().startsWith('/admin'));
  readonly ids = computed(() => this.comparing.picks().map((p) => p.id).join(','));

  constructor() {
    // after the page has hydrated as the server drew it (no list there)
    afterNextRender(() => this.comparing.start());
  }
}
