import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, PLATFORM_ID, afterNextRender, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SPIN_VIEW, spinAngle, spinFrame, spinStep } from '@/lib/spins';
import { SPOT_WORDS, spotAt, type ListingSpot } from '@/lib/spinSpots';
import { SpotCard, SpotList } from './spot-parts';

/** Where a tap landed on the picture showing (the dealer's hotspot editor): its picture, and its share across and down. */
export type SpinTap = { frame: number; x: number; y: number };

/**
 * A 360° spin (migration 88): its pictures in order, turned by dragging (a mouse or a finger), the arrow keys, or
 * "Spin it" (never on its own). The first picture shows straight away; the rest load once it's on screen, with how far
 * along, and it turns once they're in. Dragging sideways never scrolls the page, up and down still does. Read as a
 * slider (how far round, in degrees), so the arrow keys and a screen reader can turn it too.
 *
 * Its hotspots (migration 144), the reference site's: a dot on each picture a hotspot is on, coloured by its kind, and
 * the list of them under it. A dot or the list opens what it shows (with its photo); the list turns the spin to it first.
 * The dots sit beside the slider, never in it (a slider's insides aren't read out), and the list is how a keyboard or a
 * screen reader reaches them. "Hide hotspots" takes the dots away. In the dealer's editor (`editing`) a tap on the
 * picture says where it landed, and dragging still turns it.
 */
@Component({
  selector: 'tb-spin-view',
  imports: [SpotCard, SpotList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  styles: `
    .sv-box{position:relative;border-radius:inherit}
    .sv{position:relative;overflow:hidden;border-radius:inherit;user-select:none;-webkit-user-select:none;touch-action:pan-y;cursor:grab;outline-offset:3px;background:var(--panel2)}
    .sv:active{cursor:grabbing}
    .sv.editing{cursor:crosshair}
    .sv img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none}
    .sv-tag{position:absolute;left:12px;top:12px;height:30px;padding:0 11px;border-radius:15px;background:var(--ink);color:#FFFFFF;font-size:13px;font-weight:800;display:flex;align-items:center;gap:6px}
    .sv-hint{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);height:34px;padding:0 14px;border-radius:17px;background:rgba(255,255,255,.92);color:var(--ink);font-size:14px;font-weight:700;display:flex;align-items:center;white-space:nowrap}
    .sv-bar{position:absolute;left:12px;right:12px;bottom:12px;height:6px;border-radius:3px;background:rgba(255,255,255,.7);overflow:hidden}
    .sv-bar i{display:block;height:100%;background:var(--blue-fill)}
    .sv-play{position:absolute;right:12px;top:12px;height:34px;padding:0 14px;border-radius:17px;border:0;background:#FFFFFF;color:var(--ink);font-size:14px;font-weight:700}
    .sv-fail{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;background:rgba(255,255,255,.9)}
    .sv-dots{position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:inherit}
    .sv-dot{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;padding:0;border:3px solid #FFFFFF;border-radius:50%;background:var(--blue-fill);color:#FFFFFF;font:800 13px/24px inherit;
      text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.35);pointer-events:auto;cursor:pointer}
    .sv-dot.damage{background:var(--urgent)}
    .sv-dot.draft{background:#FFFFFF;color:var(--ink);border-color:var(--ink);pointer-events:none}
    .sv-dot.on{transform:scale(1.18)}
    tb-spot-card{position:absolute;left:12px;bottom:12px;width:min(340px,calc(100% - 24px));max-height:calc(100% - 24px);display:block}
    tb-spot-list{display:block;margin-top:10px}
  `,
  template: `
    <div class="sv-box">
      <div class="sv" [class.editing]="editing()" tabindex="0" role="slider" [attr.aria-label]="w.label(title())" aria-valuemin="0" aria-valuemax="359" [attr.aria-valuenow]="angle()"
        [attr.aria-valuetext]="w.angle(angle())" [attr.aria-describedby]="hintId" [attr.aria-busy]="!ready()" [style.aspect-ratio]="ratio()"
        (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="cancel($event)" (keydown)="key($event)"
        (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()" data-testid="spin-view">
        <img [src]="urls()[frame()] || urls()[0]" [alt]="w.label(title())" draggable="false" data-testid="spin-frame" />
        <span class="sv-tag" aria-hidden="true">{{ w.tag }}</span>
        @if (failed()) {
          <div class="sv-fail" data-testid="spin-failed"><span>{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
        } @else if (!ready()) {
          <span class="sv-hint" role="status" data-testid="spin-loading">{{ w.loading(pct()) }}</span>
          <span class="sv-bar" aria-hidden="true"><i [style.width.%]="pct()"></i></span>
        } @else {
          @if (!editing()) {
            <button type="button" class="sv-play" (pointerdown)="$event.stopPropagation()" (click)="toggle()" [attr.aria-pressed]="playing()" data-testid="spin-play">{{ playing() ? w.stop : w.play }}</button>
          }
          @if (!moved() && !editing() && !openSpot()) { <span class="sv-hint" aria-hidden="true">{{ w.hint }}</span> }
        }
        <span class="sr-only" [id]="hintId">{{ w.keys }}</span>
      </div>
      @if (ready() && dots().length) {
        <div class="sv-dots" aria-hidden="true" (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()">
          @for (d of dots(); track d.id) {
            <button type="button" tabindex="-1" class="sv-dot" [class.damage]="d.kind === 'damage'" [class.draft]="d.id <= 0" [class.on]="d.id === openSpot()"
              [style.left.%]="d.x" [style.top.%]="d.y" (click)="pick(d.id, false)" [attr.data-testid]="'spin-dot-' + d.id">{{ d.id > 0 ? d.n : '+' }}</button>
          }
        </div>
      }
      @if (card(); as c) {
        <tb-spot-card [spot]="c" (closed)="closeSpot()" (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()" />
      }
    </div>
    @if (listed().length && !editing()) {
      <tb-spot-list [spots]="listed()" [open]="openSpot()" [shown]="shown()" [label]="sw.outside" (picked)="pick($event, true)" (toggled)="shown.set(!shown())" />
    }
  `,
})
export class SpinView {
  /** every picture's address, in order */
  readonly urls = input.required<string[]>();
  /** whether dragging right goes through the pictures forwards (the walk-around went the other way) */
  readonly reverse = input(false);
  readonly title = input('');
  readonly width = input(16);
  readonly height = input(9);
  /** its hotspots (the listing's spin.spots); one with an id of 0 or less is the editor's, being placed */
  readonly spots = input<ListingSpot[]>([]);
  /** the dealer's hotspot editor: a tap says where it landed */
  readonly editing = input(false);
  readonly tapped = output<SpinTap>();
  readonly w = SPIN_VIEW;
  readonly sw = SPOT_WORDS;
  readonly hintId = `sv-${Math.random().toString(36).slice(2, 9)}`;
  readonly frame = signal(0);
  readonly loaded = signal(0);
  readonly failed = signal(false);
  readonly playing = signal(false);
  readonly moved = signal(false);
  /** the dots showing ("Hide hotspots" takes them away; the list stays) */
  readonly shown = signal(true);
  /** the hotspot whose card is open */
  readonly openSpot = signal<number | null>(null);
  readonly ready = computed(() => this.loaded() >= this.urls().length && this.urls().length > 0);
  readonly pct = computed(() => (this.urls().length ? Math.min(100, Math.round((this.loaded() * 100) / this.urls().length)) : 0));
  readonly angle = computed(() => spinAngle(this.frame(), this.urls().length));
  readonly ratio = computed(() => `${this.width()} / ${this.height()}`);
  /** the hotspots a listing shows, numbered in the list's order */
  readonly listed = computed(() => this.spots().filter((s) => s.id > 0));
  /** the dots on the picture showing: each hotspot that's on it, where it is on it (percentages across and down) */
  readonly dots = computed(() => {
    if (!this.shown() && !this.editing()) return [];
    const n = this.urls().length, at = this.frame();
    const numbers = new Map(this.listed().map((s, k) => [s.id, k + 1]));
    return this.spots().flatMap((s) => {
      const p = spotAt(s, at, n);
      return p ? [{ id: s.id, kind: s.kind, n: numbers.get(s.id) ?? 0, x: Math.round(p.x * 10000) / 100, y: Math.round(p.y * 10000) / 100 }] : [];
    });
  });
  readonly card = computed(() => this.listed().find((s) => s.id === this.openSpot()) ?? null);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cardPart = viewChild(SpotCard);
  private images: HTMLImageElement[] = [];
  private drag: { id: number; x: number; y: number; from: number; width: number; went: boolean } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    afterNextRender(() => this.load());
    // a new spin (made again on the dealer dashboard) starts at its first picture and loads again
    effect(() => {
      this.urls();
      this.frame.set(0);
      if (this.browser && this.images.length) this.load();
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** Every picture, loaded once (the browser keeps them), so turning it never waits. */
  load(): void {
    if (!this.browser) return;
    this.failed.set(false);
    this.loaded.set(0);
    const urls = this.urls();
    this.images = urls.map((src) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => this.loaded.update((n) => n + 1);
      img.onerror = () => this.failed.set(true);
      img.src = src;
      return img;
    });
  }

  /** Turns it to a picture (the editor shows where a hotspot was placed). */
  turnTo(frame: number): void {
    const n = this.urls().length;
    if (!n) return;
    this.stop();
    this.moved.set(true);
    this.frame.set(((Math.trunc(frame) % n) + n) % n);
  }

  private step(width: number): number { return spinStep(width, this.urls().length); }

  down(e: PointerEvent): void {
    if (!this.ready() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.stop();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: this.frame(), width: el.clientWidth, went: false };
  }

  move(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 3) { this.moved.set(true); d.went = true; }
    this.frame.set(spinFrame(d.from, dx, this.step(d.width), this.urls().length, this.reverse()));
  }

  up(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    // a tap (not a drag) in the editor: where on the picture it landed
    if (this.editing() && !d.went && Math.abs(e.clientY - d.y) <= 6) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.tapped.emit({ frame: this.frame(), x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
      }
    }
  }

  cancel(e: PointerEvent): void {
    if (this.drag?.id === e.pointerId) this.drag = null;
  }

  /** The arrow keys turn it a picture at a time, as dragging that way does (and never move to another photo). */
  key(e: KeyboardEvent): void {
    if (!this.ready() || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    this.stop();
    this.moved.set(true);
    const step = this.step(100);
    this.frame.set(spinFrame(this.frame(), e.key === 'ArrowRight' ? step : -step, step, this.urls().length, this.reverse()));
  }

  /** "Spin it": round and round, as if dragged slowly to the right, until stopped. */
  toggle(): void {
    if (this.timer) { this.stop(); return; }
    this.moved.set(true);
    this.playing.set(true);
    this.openSpot.set(null);
    const step = this.step(100);
    this.timer = setInterval(() => this.frame.set(spinFrame(this.frame(), step, step, this.urls().length, this.reverse())), 90);
  }

  /** A hotspot opened from its dot, or from the list (which turns the spin to it first, and puts the keyboard on it). */
  pick(id: number, fromList: boolean): void {
    if (this.openSpot() === id && fromList) { this.openSpot.set(null); return; }
    const s = this.listed().find((x) => x.id === id);
    if (!s) return;
    this.stop();
    if (fromList && s.frame != null && !spotAt(s, this.frame(), this.urls().length)) this.turnTo(s.frame);
    this.openSpot.set(id);
    if (fromList) afterNextRender(() => this.cardPart()?.focus(), { injector: this.injector });
  }

  closeSpot(): void {
    const id = this.openSpot();
    this.openSpot.set(null);
    if (id != null && this.browser) afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-testid="spot-${id}"]`)?.focus(), { injector: this.injector });
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.playing.set(false);
  }
}
