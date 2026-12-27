import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, input, output, signal } from '@angular/core';
import { STORE_PAGE } from '@/lib/pageWords';
import { STORE_PROMO_SECONDS, storePromoHref, type StorePromo } from '@/lib/stores';
import { Site } from '../core/site';
import { Photo } from './photo';

/**
 * A store's banners (migration 66; the reference site's carousel of up to five; the first website's StorePromos): one at a
 * time, each taking its turn for STORE_PROMO_SECONDS once the page is in the browser, held while the pointer or keyboard
 * is on it, stopped by the pause button and never moving for anyone whose device asks for less motion. A banner with a
 * link narrows the store's listings to its category or search (picked), and its address works on its own too.
 */
@Component({
  selector: 'tb-store-promos',
  imports: [Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (promos().length; as n) {
      <section class="store-promos" aria-roledescription="carousel" [attr.aria-label]="w.banners" data-testid="store-promos"
        (mouseenter)="held.set(true)" (mouseleave)="held.set(false)" (focusin)="held.set(true)" (focusout)="left($event)">
        <div class="store-promo-slides" [attr.aria-live]="moving() ? 'off' : 'polite'">
          @for (p of promos(); track p.path; let i = $index) {
            <div class="store-promo" role="group" aria-roledescription="slide" [attr.aria-label]="w.bannerOf(i + 1, n)" [hidden]="i !== shown()">
              @if (href(p); as to) {
                <a [href]="to" (click)="pick($event, p)"><img [tbPhoto]="p.url || site.storeImage(p.path)" photoSizes="(max-width: 1440px) 100vw, 1320px" [alt]="p.alt" [attr.loading]="i ? 'lazy' : 'eager'" /></a>
              } @else {
                <img [tbPhoto]="p.url || site.storeImage(p.path)" photoSizes="(max-width: 1440px) 100vw, 1320px" [alt]="p.alt" [attr.loading]="i ? 'lazy' : 'eager'" />
              }
            </div>
          }
        </div>
        @if (n > 1) {
          <div class="store-promo-controls">
            @if (!still()) {
              <button type="button" class="store-promo-pause" (click)="paused.set(!paused())" [attr.aria-label]="paused() ? w.play : w.pause" data-testid="store-promo-pause">
                <span aria-hidden="true">{{ paused() ? '▶' : '❚❚' }}</span>
              </button>
            }
            @for (p of promos(); track p.path; let i = $index) {
              <button type="button" class="store-promo-dot" [attr.aria-label]="w.showBanner(i + 1, n)" [attr.aria-current]="i === shown() ? 'true' : null" (click)="at.set(i)"></button>
            }
          </div>
        }
      </section>
    }
  `,
  // its own styles (the store page and a dealer's branded listing carry them, not the first download); a banner not
  // showing is hidden whatever its display, and the global section spacing never applies here
  styles: `
    .store-promos{display:flex;flex-direction:column;gap:8px;padding:0}
    .store-promo-slides{border-radius:24px;overflow:hidden;background:var(--panel);aspect-ratio:4/1;max-width:100%}
    .store-promo,.store-promo a{display:block;height:100%}
    .store-promo[hidden]{display:none}
    .store-promo img{display:block;width:100%;height:100%;object-fit:cover}
    .store-promo a:focus-visible{outline:3px solid var(--blue);outline-offset:-3px}
    .store-promo-controls{display:flex;gap:2px;align-items:center;justify-content:center}
    .store-promo-dot{width:28px;height:28px;border:0;padding:0;background:none;display:flex;align-items:center;justify-content:center;cursor:pointer}
    .store-promo-dot::before{content:"";width:8px;height:8px;border-radius:4px;background:#C7C7CC}
    .store-promo-dot[aria-current="true"]::before{width:20px;background:var(--ink)}
    .store-promo-pause{width:28px;height:28px;border-radius:14px;border:1px solid var(--line);background:#FFFFFF;color:var(--ink);font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;cursor:pointer;margin-right:6px}
  `,
})
export class StorePromos {
  readonly promos = input.required<StorePromo[]>();
  readonly slug = input.required<string>();
  readonly picked = output<StorePromo>();
  readonly w = STORE_PAGE;
  readonly site = inject(Site);
  readonly at = signal(0);
  readonly paused = signal(false);
  readonly held = signal(false);
  /** still until the browser says otherwise, so the page the server sends never moves */
  readonly still = signal(true);
  readonly shown = computed(() => Math.min(this.at(), Math.max(0, this.promos().length - 1)));
  readonly moving = computed(() => this.promos().length > 1 && !this.paused() && !this.held() && !this.still());

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const m = window.matchMedia('(prefers-reduced-motion: reduce)');
      const read = () => this.still.set(m.matches);
      read();
      m.addEventListener('change', read);
      destroy.onDestroy(() => m.removeEventListener('change', read));
    });
    effect((cleanup) => {
      if (!this.moving()) return;
      const n = this.promos().length;
      const t = setInterval(() => this.at.update((x) => (x + 1) % n), STORE_PROMO_SECONDS * 1000);
      cleanup(() => clearInterval(t));
    });
  }

  href(p: StorePromo): string | null {
    return storePromoHref(this.slug(), p);
  }

  pick(e: Event, p: StorePromo) {
    e.preventDefault();
    this.picked.emit(p);
  }

  left(e: FocusEvent) {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) this.held.set(false);
  }
}
