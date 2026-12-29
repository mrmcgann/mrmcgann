import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MAP_WORDS, PIN_PAGE, PIN_PATH, PIN_PICTURE, PIN_SAID, PIN_ZOOM, dragged, drawnAt, pinAddress, pinKept, type StorePin } from '@/lib/storeMap';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** The address a pin's for, as Your store's form has it. */
export interface PinAddress { street?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null }

/**
 * A business putting its own pin on the map (migration 166), under its address on Your store: it starts from its street, as
 * our own map has it, then drags the map until the pin's on its gate or front door (the pin stays in the middle; a finger, a
 * mouse, two fingers to come closer, or the arrow, + and − keys). Each piece of map comes from our own API, and the pin's
 * kept when the store's saved.
 */
@Component({
  selector: 'tb-pin-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  template: `
    <div class="soft pine" data-testid="store-pin">
      <b>{{ w.title }}</b>
      <span class="hint" style="margin:0">{{ w.lede }}</span>
      @if (!full()) {
        <span data-testid="store-pin-needs">{{ w.needs }}</span>
      } @else if (at(); as p) {
        <div class="pine-map" tabindex="0" role="group" [attr.aria-label]="w.label" aria-describedby="pine-keys pine-how" [attr.aria-busy]="!picture()"
          (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)" (keydown)="key($event)" (wheel)="wheel($event)" data-testid="store-pin-map">
          @if (picture(); as pic) { <img [src]="pic.src" alt="" [width]="size.width" [height]="size.height" draggable="false" [style.transform]="place()" data-testid="store-pin-picture" /> }
          @if (!picture()) { <span class="pine-wait" role="status">{{ w.loading }}</span> }
          <svg class="pine-pin" viewBox="-20 -46 40 50" width="40" height="50" aria-hidden="true">
            <ellipse cx="0" cy="0.5" rx="8" ry="3" fill="rgba(0,0,0,.28)" /><path [attr.d]="path" fill="#FF4F79" stroke="#FFFFFF" stroke-width="5" stroke-linejoin="round" paint-order="stroke" />
            <circle cx="0" cy="-26.6" r="5.6" fill="#FFFFFF" />
          </svg>
          <span class="pine-zoom">
            <button type="button" [disabled]="zoom() >= zooms.max" [attr.aria-label]="m.closer" [title]="m.closer" (pointerdown)="$event.stopPropagation()" (click)="closer(1)" data-testid="store-pin-closer">+</button>
            <button type="button" [disabled]="zoom() <= zooms.min" [attr.aria-label]="m.further" [title]="m.further" (pointerdown)="$event.stopPropagation()" (click)="closer(-1)" data-testid="store-pin-further">−</button>
          </span>
          <a class="pine-credit" [href]="m.creditHref" target="_blank" rel="noopener noreferrer" (pointerdown)="$event.stopPropagation()">{{ m.credit }}</a>
        </div>
        <span id="pine-how" data-testid="store-pin-how" role="status">{{ how() ? w.found[how()] : w.move }}</span>
        <span id="pine-keys" class="hint" style="margin:0">{{ w.keys }} {{ w.save }}</span>
        <div class="pine-row">
          <button type="button" class="btn btn-soft" [disabled]="finding()" (click)="put()" data-testid="store-pin-again">{{ finding() ? w.finding : w.again }}</button>
          <button type="button" class="btn btn-soft" (click)="takeOff()" data-testid="store-pin-remove">{{ w.remove }}</button>
        </div>
      } @else {
        @if (moved()) { <span data-testid="store-pin-moved"><b>{{ w.moved }}</b></span> }
        @if (removed()) { <span data-testid="store-pin-removed" role="status">{{ w.removed }}</span> }
        <div class="pine-row"><button type="button" class="btn btn-dark" [disabled]="finding()" (click)="put()" data-testid="store-pin-put">{{ finding() ? w.finding : w.put }}</button></div>
      }
      @if (problem()) { <p class="notice bad" style="margin:0" role="alert" data-testid="store-pin-problem">{{ problem() }}</p> }
    </div>
  `,
  styles: `
    .pine{gap:12px}
    .pine-map{position:relative;height:clamp(300px,42vw,380px);overflow:hidden;border-radius:18px;background:var(--panel2);touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
    .pine-map:active{cursor:grabbing}
    .pine-map:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
    .pine-map img{position:absolute;left:50%;top:50%;margin:-360px 0 0 -540px;width:1080px;height:720px;max-width:none;display:block;pointer-events:none}
    .pine-pin{position:absolute;left:50%;top:50%;margin:-46px 0 0 -20px;pointer-events:none;overflow:visible}
    .pine-wait{position:absolute;left:12px;top:12px;padding:6px 12px;border-radius:999px;background:#FFFFFF;font-size:14px;font-weight:600}
    .pine-zoom{position:absolute;right:12px;top:12px;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:#FFFFFF;box-shadow:0 1px 6px rgba(0,0,0,.28)}
    .pine-zoom button{width:44px;height:44px;border:0;background:#FFFFFF;color:var(--ink);font-family:inherit;font-size:26px;font-weight:600;line-height:1;cursor:pointer}
    .pine-zoom button+button{border-top:1px solid var(--line)}
    .pine-zoom button:disabled{color:var(--muted);opacity:.5;cursor:default}
    .pine-zoom button:focus-visible{outline:3px solid var(--blue);outline-offset:-3px}
    .pine-credit{position:absolute;right:0;bottom:0;padding:3px 8px;font-size:12px;color:var(--ink);background:rgba(255,255,255,.86);border-top-left-radius:8px;text-decoration:underline}
    .pine-row{display:flex;flex-wrap:wrap;gap:10px}
  `,
})
export class PinEditor {
  private readonly api = inject(Api);
  readonly address = input.required<PinAddress>();
  /** where the pin is now: what's been put on here, or the one that's saved for this address */
  readonly pin = input<StorePin | null>(null);
  /** it had a pin, for an address that's changed since */
  readonly moved = input(false);
  /** it's been taken off here and not saved yet */
  readonly removed = input(false);
  readonly changed = output<StorePin | null>();

  readonly w = PIN_PAGE;
  readonly m = MAP_WORDS;
  readonly path = PIN_PATH;
  readonly size = PIN_PICTURE;
  readonly zooms = PIN_ZOOM;
  readonly full = computed(() => !!pinAddress(this.address()));
  /** where the map's middle is while it's being moved (to the pixel), else the pin itself */
  private readonly live = signal<StorePin | null>(null);
  readonly at = computed(() => (this.pin() ? this.live() ?? this.pin() : null));
  readonly zoom = signal<number>(PIN_ZOOM.number);
  readonly how = signal('');
  readonly finding = signal(false);
  readonly problem = signal('');
  /** the piece of map showing: what's in its middle and how close it was drawn */
  readonly picture = signal<{ src: string; at: StorePin & { zoom: number } } | null>(null);
  readonly place = computed(() => {
    const pic = this.picture(), at = this.at();
    if (!pic || !at) return '';
    const d = drawnAt(pic.at, at, this.zoom());
    return `translate(${d.x.toFixed(2)}px,${d.y.toFixed(2)}px) scale(${d.scale.toFixed(4)})`;
  });

  private asked = 0;
  private soon: ReturnType<typeof setTimeout> | null = null;
  /** fingers down, and where the map was when the first (or the second) landed */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private start: { x: number; y: number; gap: number; at: StorePin; zoom: number } | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.asked = -1;
      if (this.soon) clearTimeout(this.soon);
      this.swap(null);
    });
    // a pin that's put on, or comes back with its address, brings its piece of map; one that goes takes it away
    effect(() => {
      const pin = this.pin();
      untracked(() => {
        if (pin) {
          if (!this.picture()) void this.load();
          return;
        }
        this.asked++;
        this.live.set(null);
        this.how.set('');
        this.swap(null);
      });
    });
  }

  /** Its street found on our own map, to start from: then it's theirs to move. */
  async put() {
    this.finding.set(true);
    this.problem.set('');
    try {
      const f = this.address();
      const d = await firstValueFrom(this.api.post<StorePin & { how: string; zoom: number }>('/api/account/store/find', { street: f.street, suburb: f.suburb, state: f.state, postcode: f.postcode }));
      this.asked++;
      this.live.set(null);
      this.swap(null);
      this.zoom.set(d.zoom);
      this.how.set(d.how);
      this.changed.emit(pinKept(d));
    } catch (x) {
      this.problem.set(errorText(x, PIN_SAID.off));
    } finally {
      this.finding.set(false);
    }
  }

  takeOff() {
    this.problem.set('');
    this.changed.emit(null);
  }

  /** The map brought closer or taken further out, the pin still in its middle. */
  closer(by: number) {
    this.zoom.update((z) => Math.min(this.zooms.max, Math.max(this.zooms.min, Math.round(z) + by)));
    this.later();
  }

  down(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const at = this.at();
    if (!at) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.begin(at);
  }

  move(e: PointerEvent) {
    if (!this.fingers.has(e.pointerId) || !this.start) return;
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = this.hand(), s = this.start;
    if (this.fingers.size > 1 && s.gap > 0 && now.gap > 0) this.zoom.set(Math.min(this.zooms.max, Math.max(this.zooms.min, s.zoom + Math.log2(now.gap / s.gap))));
    else this.live.set(dragged(s.at, now.x - s.x, now.y - s.y, this.zoom()));
  }

  up(e: PointerEvent) {
    if (!this.fingers.delete(e.pointerId)) return;
    const at = this.at();
    if (this.fingers.size && at) { this.begin(at); return; }
    this.start = null;
    this.settle();
  }

  key(e: KeyboardEvent) {
    const at = this.at();
    if (!at || e.target !== e.currentTarget) return;
    const step = e.shiftKey ? 10 : 50;
    const to: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (to[e.key]) {
      e.preventDefault();
      this.live.set(dragged(at, to[e.key][0], to[e.key][1], this.zoom()));
      this.settle(true);
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      e.preventDefault();
      this.closer(e.key === '-' ? -1 : 1);
    }
  }

  /** Two fingers on a trackpad (which a browser sends as a wheel with Ctrl held): the page still scrolls with one. */
  wheel(e: WheelEvent) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    this.zoom.update((z) => Math.min(this.zooms.max, Math.max(this.zooms.min, z - e.deltaY / 100)));
    this.later();
  }

  private hand() {
    const f = [...this.fingers.values()];
    const [a, b] = f;
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a?.x ?? 0, y: a?.y ?? 0, gap: 0 };
  }

  private begin(at: StorePin) {
    this.start = { ...this.hand(), at, zoom: this.zoom() };
  }

  /** It's stopped moving: the pin's where the middle is, and that piece of map comes. */
  private settle(wait = false) {
    const at = this.live();
    if (at) {
      this.how.set('');
      this.changed.emit(pinKept(at));
    }
    if (wait) this.later();
    else void this.load();
  }

  private later() {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.load(), 250);
  }

  private swap(next: { src: string; at: StorePin & { zoom: number } } | null) {
    const before = this.picture();
    this.picture.set(next);
    if (before) URL.revokeObjectURL(before.src);
  }

  private async load() {
    const at = this.at();
    if (!at) return;
    const mine = ++this.asked, zoom = this.zoom();
    const shown = this.picture()?.at;
    if (shown && shown.lat === at.lat && shown.lng === at.lng && shown.zoom === zoom) return;
    try {
      const blob = await firstValueFrom(this.api.picture('/api/account/store/map', { lat: String(at.lat), lng: String(at.lng), zoom: String(zoom) }));
      const src = URL.createObjectURL(blob);
      await new Promise<void>((done) => {
        const img = new Image();
        img.onload = img.onerror = () => done();
        img.src = src;
      });
      // only the latest one asked for, so a slow piece of map never takes the place of a later one
      if (mine !== this.asked) { URL.revokeObjectURL(src); return; }
      this.swap({ src, at: { ...at, zoom } });
      this.problem.set('');
    } catch (x) {
      if (mine === this.asked) this.problem.set(await pictureError(x));
    }
  }
}

/** What the API said when a picture didn't come: its answer comes as a file too, so it's read back into words. */
async function pictureError(x: unknown): Promise<string> {
  const body = (x as { error?: unknown } | null)?.error;
  if (body instanceof Blob) {
    try {
      const said = JSON.parse(await body.text()) as { error?: unknown };
      if (typeof said.error === 'string') return said.error;
    } catch { /* not ours: the usual words */ }
  }
  return PIN_SAID.off;
}
