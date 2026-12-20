import { ChangeDetectionStrategy, Component, DestroyRef, PLATFORM_ID, afterNextRender, computed, effect, inject, input, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SPIN_VIEW, spinAngle, spinFrame, spinStep } from '@/lib/spins';

/**
 * A 360° spin (migration 88): its pictures in order, turned by dragging (a mouse or a finger), the arrow keys, or
 * "Spin it" (never on its own). The first picture shows straight away; the rest load once it's on screen, with how far
 * along, and it turns once they're in. Dragging sideways never scrolls the page, up and down still does. Read as a
 * slider (how far round, in degrees), so the arrow keys and a screen reader can turn it too.
 */
@Component({
  selector: 'tb-spin-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  styles: `
    .sv{position:relative;overflow:hidden;border-radius:inherit;user-select:none;-webkit-user-select:none;touch-action:pan-y;cursor:grab;outline-offset:3px;background:var(--panel2)}
    .sv:active{cursor:grabbing}
    .sv img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none}
    .sv-tag{position:absolute;left:12px;top:12px;height:30px;padding:0 11px;border-radius:15px;background:var(--ink);color:#FFFFFF;font-size:13px;font-weight:800;display:flex;align-items:center;gap:6px}
    .sv-hint{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);height:34px;padding:0 14px;border-radius:17px;background:rgba(255,255,255,.92);color:var(--ink);font-size:14px;font-weight:700;display:flex;align-items:center;white-space:nowrap}
    .sv-bar{position:absolute;left:12px;right:12px;bottom:12px;height:6px;border-radius:3px;background:rgba(255,255,255,.7);overflow:hidden}
    .sv-bar i{display:block;height:100%;background:var(--blue)}
    .sv-play{position:absolute;right:12px;top:12px;height:34px;padding:0 14px;border-radius:17px;border:0;background:#FFFFFF;color:var(--ink);font-size:14px;font-weight:700}
    .sv-fail{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;background:rgba(255,255,255,.9)}
  `,
  template: `
    <div class="sv" tabindex="0" role="slider" [attr.aria-label]="w.label(title())" aria-valuemin="0" aria-valuemax="359" [attr.aria-valuenow]="angle()"
      [attr.aria-valuetext]="w.angle(angle())" [attr.aria-describedby]="hintId" [attr.aria-busy]="!ready()" [style.aspect-ratio]="ratio()"
      (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)" (keydown)="key($event)"
      (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()" data-testid="spin-view">
      <img [src]="urls()[frame()] || urls()[0]" [alt]="w.label(title())" draggable="false" data-testid="spin-frame" />
      <span class="sv-tag" aria-hidden="true">{{ w.tag }}</span>
      @if (failed()) {
        <div class="sv-fail" data-testid="spin-failed"><span>{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
      } @else if (!ready()) {
        <span class="sv-hint" role="status" data-testid="spin-loading">{{ w.loading(pct()) }}</span>
        <span class="sv-bar" aria-hidden="true"><i [style.width.%]="pct()"></i></span>
      } @else {
        <button type="button" class="sv-play" (pointerdown)="$event.stopPropagation()" (click)="toggle()" [attr.aria-pressed]="playing()" data-testid="spin-play">{{ playing() ? w.stop : w.play }}</button>
        @if (!moved()) { <span class="sv-hint" aria-hidden="true">{{ w.hint }}</span> }
      }
      <span class="sr-only" [id]="hintId">{{ w.keys }}</span>
    </div>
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
  readonly w = SPIN_VIEW;
  readonly hintId = `sv-${Math.random().toString(36).slice(2, 9)}`;
  readonly frame = signal(0);
  readonly loaded = signal(0);
  readonly failed = signal(false);
  readonly playing = signal(false);
  readonly moved = signal(false);
  readonly ready = computed(() => this.loaded() >= this.urls().length && this.urls().length > 0);
  readonly pct = computed(() => (this.urls().length ? Math.min(100, Math.round((this.loaded() * 100) / this.urls().length)) : 0));
  readonly angle = computed(() => spinAngle(this.frame(), this.urls().length));
  readonly ratio = computed(() => `${this.width()} / ${this.height()}`);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private images: HTMLImageElement[] = [];
  private drag: { id: number; x: number; from: number; width: number } | null = null;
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

  private step(width: number): number { return spinStep(width, this.urls().length); }

  down(e: PointerEvent): void {
    if (!this.ready() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.stop();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, from: this.frame(), width: el.clientWidth };
  }

  move(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 3) this.moved.set(true);
    this.frame.set(spinFrame(d.from, dx, this.step(d.width), this.urls().length, this.reverse()));
  }

  up(e: PointerEvent): void {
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
    const step = this.step(100);
    this.timer = setInterval(() => this.frame.set(spinFrame(this.frame(), step, step, this.urls().length, this.reverse())), 90);
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.playing.set(false);
  }
}
