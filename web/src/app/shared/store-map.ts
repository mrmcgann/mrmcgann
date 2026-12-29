import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { MAP_PICTURE, MAP_START, MAP_WORDS, directionsHref, type StoreMap as Shown } from '@/lib/storeMap';

/**
 * Where a business is (migration 166), on its store's page and each of its listings: our own picture of the map with its pin
 * in the middle, closer or further out, its address, and directions. The pictures come from our own API, so nobody's told
 * who's looking; "Get directions" is a link to Google Maps, opened only when it's pressed. While there's no map to draw
 * from, the address and directions still show.
 */
@Component({
  selector: 'tb-store-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  template: `
    <div class="smap">
      @if (steps().length) {
        <div class="smap-pic">
          <img [src]="src()" [alt]="w.alt(name()) + (address() ? ', ' + address() : '')" [width]="size.width" [height]="size.height" loading="lazy" decoding="async" data-testid="store-map-picture" />
          <span class="smap-zoom">
            <button type="button" [disabled]="step() === 0" [attr.aria-label]="w.closer" [title]="w.closer" (click)="go(-1)" data-testid="store-map-closer">+</button>
            <button type="button" [disabled]="step() === steps().length - 1" [attr.aria-label]="w.further" [title]="w.further" (click)="go(1)" data-testid="store-map-further">−</button>
          </span>
          <a class="smap-credit" [href]="w.creditHref" target="_blank" rel="noopener noreferrer">{{ w.credit }}</a>
          <span class="sr-only" aria-live="polite">{{ said() }}</span>
        </div>
      }
      <div class="smap-foot">
        <span class="smap-where"><b>{{ name() }}</b>@if (address()) { <span data-testid="store-map-address">{{ address() }}</span> }</span>
        <a class="btn btn-dark" [href]="directions()" target="_blank" rel="noopener noreferrer" data-testid="store-map-directions">{{ w.directions }}</a>
        @if (elsewhere()) { <span class="smap-else" data-testid="store-map-elsewhere">{{ elsewhere() }}</span> }
      </div>
    </div>
  `,
  styles: `
    .smap{border:1px solid var(--line);border-radius:24px;overflow:hidden;background:#FFFFFF}
    .smap-pic{position:relative;height:clamp(240px,34vw,340px);overflow:hidden;background:var(--panel)}
    /* its size as it's drawn, the pin in the middle, cut to the space there is; bigger only where the space is wider */
    .smap-pic img{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:720px;min-width:100%;max-width:none;height:auto;display:block}
    .smap-zoom{position:absolute;right:12px;top:12px;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:#FFFFFF;box-shadow:0 1px 6px rgba(0,0,0,.28)}
    .smap-zoom button{width:44px;height:44px;border:0;background:#FFFFFF;color:var(--ink);font-family:inherit;font-size:26px;font-weight:600;line-height:1;cursor:pointer}
    .smap-zoom button+button{border-top:1px solid var(--line)}
    .smap-zoom button:disabled{color:var(--muted);opacity:.5;cursor:default}
    .smap-zoom button:focus-visible{outline:3px solid var(--blue);outline-offset:-3px}
    .smap-credit{position:absolute;right:0;bottom:0;padding:3px 8px;font-size:12px;color:var(--ink);background:rgba(255,255,255,.86);border-top-left-radius:8px;text-decoration:underline}
    .smap-foot{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;justify-content:space-between;padding:16px 18px}
    .smap-where{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 200px;overflow-wrap:anywhere}
    .smap-else{flex:1 1 100%;font-size:15px;color:var(--ink2)}
  `,
})
export class StoreMap {
  /** where the pin is and the pictures, the closest first (none while there's no map) */
  readonly map = input.required<Shown>();
  readonly name = input.required<string>();
  /** its address in one line */
  readonly address = input('');
  /** on a listing that's kept somewhere else: what says so */
  readonly elsewhere = input('');
  readonly w = MAP_WORDS;
  readonly size = MAP_PICTURE;
  readonly steps = computed(() => this.map().steps);
  readonly step = linkedSignal({ source: this.steps, computation: () => MAP_START });
  /** the picture showing: the last one until the next has come, so the map never blinks */
  readonly src = linkedSignal(() => this.steps()[MAP_START]?.light ?? '');
  readonly said = signal('');
  readonly directions = computed(() => directionsHref(this.map()));
  private gone = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
  }

  go(by: 1 | -1) {
    const to = this.step() + by;
    const next = this.steps()[to]?.light;
    if (!next) return;
    this.step.set(to);
    this.said.set(this.w.steps[to] ?? '');
    const img = new Image();
    const show = () => { if (!this.gone && this.step() === to) this.src.set(next); };
    img.onload = show;
    // one that can't be fetched shows its words, and the one before is a press away
    img.onerror = show;
    img.src = next;
  }
}
