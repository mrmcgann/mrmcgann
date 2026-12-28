import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CAR_RATINGS, type RatingsView } from '@/lib/carRatings';

/** Stars out of five, drawn (decoration: the words beside them say how many, and what they're for). */
@Component({
  selector: 'tb-stars',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host{display:inline-flex;gap:3px;flex-shrink:0;color:var(--ink)}
    path{fill:var(--panel2);stroke:#8E8E93;stroke-width:1.4;stroke-linejoin:round}
    .on path{fill:var(--sun);stroke:var(--ink)}
  `,
  template: `
    @for (i of five; track i) {
      <svg [class.on]="i <= stars()" [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z" /></svg>
    }
  `,
})
export class Stars {
  readonly stars = input.required<number>();
  readonly size = input(20);
  readonly five = [1, 2, 3, 4, 5];
}

/**
 * A car's safety and fuel ratings (migration 158), the way the reference site shows them on a listing: its stars, each with
 * what they're for, the model and years they were worked out for, and where they come from; then, once the Green Vehicle
 * Guide's connected, what it uses and what a year of it costs. On the listing and its staff page. The words are both apps' too
 * (src/lib/carRatings.ts).
 */
@Component({
  selector: 'tb-car-ratings',
  imports: [RouterLink, Stars],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:14px' },
  styles: `
    h3{font-size:17px;font-weight:800;letter-spacing:-0.01em;margin:0}
    p{margin:0}
    ul{display:flex;flex-direction:column;gap:12px;margin:0;padding:0;list-style:none}
    li{display:flex;gap:4px 14px;align-items:center;flex-wrap:wrap;font-size:16px}
    li > span{min-width:0;flex:1 1 240px}
    .one li:first-child > span{font-weight:700}
    .foot{font-size:14px;color:var(--muted)}
    .pick{align-self:flex-start;background:var(--mint);color:var(--ink);border-radius:18px;padding:10px 16px;font-size:15px;font-weight:600}
    .links{display:flex;gap:6px 20px;flex-wrap:wrap;font-size:15px;font-weight:700}
    .part{display:flex;flex-direction:column;gap:12px}
    .part + .part{margin-top:10px}
  `,
  template: `
    @if (view().safety; as s) {
      <div class="part" data-testid="ratings-safety">
        @if (view().fuel) { <h3>{{ w.safety }}</h3> }
        @if (s.of) { <p><b data-testid="ratings-of">{{ s.of }}</b></p> }
        @if (s.lead) { <p data-testid="ratings-lead">{{ s.lead }}</p> }
        @if (s.lines.length) {
          <ul [class.one]="!s.lead">@for (l of s.lines; track $index) { <li data-testid="ratings-stars"><tb-stars [stars]="l.stars" /><span>{{ l.line }}</span></li> }</ul>
        }
        @if (s.pick) { <p class="pick" data-testid="ratings-pick">{{ s.pick }}</p> }
        @if (s.foot) { <p class="foot" data-testid="ratings-foot">{{ s.foot }}</p> }
        @if (links()) {
          <div class="links">
            <a class="blue" [href]="s.href" target="_blank" rel="noopener noreferrer" data-testid="ratings-look">{{ s.link }}</a>
            <a class="blue" routerLink="/help" [fragment]="anchor" data-testid="ratings-about">{{ w.about }}</a>
          </div>
        }
      </div>
    }
    @if (view().fuel; as f) {
      <div class="part" data-testid="ratings-fuel">
        @if (view().safety) { <h3>{{ w.fuel }}</h3> }
        <ul class="one">@for (l of f.lines; track $index) { <li><span>{{ l }}</span></li> }</ul>
        <p class="foot">{{ f.foot }}</p>
      </div>
    }
  `,
})
export class CarRatingsBox {
  readonly view = input.required<RatingsView>();
  /** where to look a car up and read about the ratings (left off for our team) */
  readonly links = input(true);

  readonly w = CAR_RATINGS;
  readonly anchor = CAR_RATINGS.aboutHref.split('#')[1];
}
