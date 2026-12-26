import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, signal } from '@angular/core';
import { CHART_COLOURS, CHART_WORDS, barWidths, sparkLayout, trendCaption, trendLayout, type TrendKind, type TrendPoint, type TrendUnit } from '@/lib/charts';
import { fmtValue, type Fmt } from '@/lib/metrics';
import type { BarRow } from '@/lib/staffViews';

/**
 * A day-by-day (or hour-by-hour) chart for the staff pages (the first website's TrendChart): one series, columns or a
 * line, a hairline grid, the total or latest value in the caption, and a crosshair with the value under a pointer or
 * the arrow keys. Drawn at the width it has (src/lib/charts.ts works it out, the same for both websites).
 */
@Component({
  selector: 'tb-trend-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure class="viz" [attr.data-testid]="testid()">
      <figcaption><b>{{ title() }}</b><span class="muted">{{ caption() }}</span></figcaption>
      @if (!points().length) {
        <div class="viz-empty muted">{{ empty() || words.empty }}</div>
      } @else {
        @let l = layout();
        <div style="position:relative">
          <svg [attr.width]="l.w" [attr.height]="l.h" role="img" [attr.aria-label]="title() + ', ' + l.n + ' ' + unit()" tabindex="0"
            (pointermove)="move($event)" (pointerleave)="hover.set(null)" (keydown)="key($event)" (blur)="hover.set(null)">
            @for (g of l.grid; track g.v) {
              <line [attr.x1]="l.padL" [attr.x2]="l.w - l.padR" [attr.y1]="g.y" [attr.y2]="g.y" [attr.stroke]="c.grid" stroke-width="1" />
              <text [attr.x]="l.padL - 8" [attr.y]="g.y + 4" text-anchor="end" font-size="11" [attr.fill]="c.muted" style="font-variant-numeric:tabular-nums">{{ g.label }}</text>
            }
            @for (b of l.bars; track b.key) { <path [attr.d]="b.d" [attr.fill]="c.series" [attr.opacity]="hover() === null || hover() === b.i ? 1 : 0.55" /> }
            @if (l.line) { <path [attr.d]="l.line" fill="none" [attr.stroke]="c.series" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" /> }
            @if (l.lastDot; as d) { <circle [attr.cx]="d.x" [attr.cy]="d.y" r="4" [attr.fill]="c.series" stroke="#FFFFFF" stroke-width="2" /> }
            @for (a of l.axis; track a.i) { <text [attr.x]="a.x" [attr.y]="l.h - 8" [attr.text-anchor]="a.anchor" font-size="11" [attr.fill]="c.muted">{{ a.label }}</text> }
            @if (hover() !== null) {
              <line [attr.x1]="l.x(hover()!)" [attr.x2]="l.x(hover()!)" [attr.y1]="l.padT" [attr.y2]="l.padT + l.ih" [attr.stroke]="c.muted" stroke-width="1" />
              @if (kind() === 'line') { <circle [attr.cx]="l.x(hover()!)" [attr.cy]="l.y(points()[hover()!].value)" r="4" [attr.fill]="c.series" stroke="#FFFFFF" stroke-width="2" /> }
            }
          </svg>
          @if (hover() !== null) {
            <div class="viz-tip" [style.left.px]="l.tipLeft(hover()!)" style="top:4px" role="status">
              <b>{{ value(points()[hover()!].value) }}</b><span class="muted">{{ l.label(points()[hover()!].day) }}</span>
            </div>
          }
        </div>
      }
    </figure>
  `,
})
export class TrendChart {
  readonly title = input.required<string>();
  readonly points = input.required<TrendPoint[]>();
  readonly fmt = input.required<Fmt>();
  readonly kind = input<TrendKind>('column');
  readonly unit = input<TrendUnit>('days');
  readonly empty = input<string | null>(null);
  /** whether the caption gives the total (counts and money) or the latest (a level, as a month's stock): trendCaption() */
  readonly total = input<boolean | undefined>(undefined);
  readonly testid = input<string | null>(null);
  readonly words = CHART_WORDS;
  readonly c = CHART_COLOURS;
  /** the width the chart has (measured once it's on screen, and as it changes) */
  readonly width = signal(640);
  readonly hover = signal<number | null>(null);
  readonly layout = computed(() => trendLayout(this.points(), this.width(), this.fmt(), this.kind(), this.unit()));
  readonly caption = computed(() => trendCaption(this.points(), this.fmt(), this.total()));

  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const fig = el.querySelector('figure') ?? el;
      const measure = (w: number) => this.width.set(Math.max(260, Math.round(w)));
      measure(fig.getBoundingClientRect().width);
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(([e]) => measure(e.contentRect.width));
      ro.observe(fig);
      destroy.onDestroy(() => ro.disconnect());
    });
  }

  value(v: number): string { return fmtValue(v, this.fmt()); }

  move(e: PointerEvent): void {
    const svg = e.currentTarget as SVGSVGElement;
    this.hover.set(this.layout().at(e.clientX - svg.getBoundingClientRect().left));
  }

  key(e: KeyboardEvent): void {
    const n = this.points().length;
    if (e.key === 'ArrowRight') this.hover.update((v) => Math.min(n - 1, (v ?? -1) + 1));
    if (e.key === 'ArrowLeft') this.hover.update((v) => Math.max(0, (v ?? n) - 1));
  }
}

/** Horizontal bars for a breakdown (the first website's BarList): one hue, biggest first, the value at the tip. */
@Component({
  selector: 'tb-bar-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure class="viz" [attr.data-testid]="testid()">
      <figcaption><b>{{ title() }}</b>@if (note()) { <span class="muted">{{ note() }}</span> }</figcaption>
      @if (!rows().length) {
        <div class="viz-empty muted">{{ words.nothing }}</div>
      } @else {
        <div class="barlist">
          @for (r of rows(); track r.label; let i = $index) {
            <div class="barrow" [title]="r.label + ': ' + value(r.value) + (r.sub ? ' · ' + r.sub : '')" tabindex="0">
              <span class="bl">{{ r.label }}</span>
              <span class="bt"><span class="bf" [style.width.%]="widths()[i]"></span></span>
              <span class="bv">{{ value(r.value) }}@if (r.sub) {<span class="muted">{{ ' · ' + r.sub }}</span>}</span>
            </div>
          }
        </div>
      }
    </figure>
  `,
})
export class BarList {
  readonly title = input.required<string>();
  readonly rows = input.required<BarRow[]>();
  readonly fmt = input.required<Fmt>();
  readonly note = input<string | null>(null);
  readonly testid = input<string | null>(null);
  readonly words = CHART_WORDS;
  readonly widths = computed(() => barWidths(this.rows()));
  value(v: number): string { return fmtValue(v, this.fmt()); }
}

/** A sparkline for a stat tile (the first website's Spark): the trend in grey, the latest point in blue. */
@Component({
  selector: 'tb-spark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (s(); as s) {
      <svg [attr.width]="s.w" [attr.height]="s.h" aria-hidden="true">
        <path [attr.d]="s.d" fill="none" [attr.stroke]="c.spark" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
        <circle [attr.cx]="s.cx" [attr.cy]="s.cy" r="3" [attr.fill]="c.series" />
      </svg>
    }
  `,
})
export class Spark {
  readonly values = input.required<number[]>();
  readonly c = CHART_COLOURS;
  readonly s = computed(() => sparkLayout(this.values()));
}
