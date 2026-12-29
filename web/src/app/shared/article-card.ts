import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { articleArt, articleHref, articleLine, type ArticleCard as Card } from '@/lib/articles';
import type { VehicleType } from '@/lib/categories';
import { CarArt } from './car-art';
import { Photo } from './photo';

/**
 * A piece from Reviews & advice, on a card: its picture (or one of our own drawings on one of our colours, when it has none),
 * its title, what it's about, and who wrote it or how long it takes to read. One somebody paid for says so above its title.
 * `row` lays it out with the picture beside the words, for a list.
 */
@Component({
  selector: 'tb-article-card',
  imports: [RouterLink, CarArt, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:block;min-width:0}
    .ac{display:flex;flex-direction:column;gap:14px;position:relative;height:100%}
    .ac-pic{position:relative;display:block;aspect-ratio:16/10;border-radius:24px;overflow:hidden}
    .ac-pic.has{background:var(--panel)}
    .ac-pic img{display:block;width:100%;height:100%;object-fit:cover}
    .ac-m{display:flex;flex-direction:column;gap:6px;min-width:0;padding-inline:4px}
    .ac-t{margin:0;font-size:21px;line-height:1.2;font-weight:800;letter-spacing:-0.025em;text-wrap:balance}
    .ac-t a{color:var(--ink);text-decoration:none}
    .ac-t a::after{content:'';position:absolute;inset:0;border-radius:24px}
    .ac:hover .ac-t a{text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:2px}
    .ac-s{margin:0;font-size:15px;line-height:1.5;color:var(--ink2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
    .ac-l{font-size:14px;font-weight:600;color:var(--muted)}
    .ac-paid{align-self:flex-start;font-size:13px;font-weight:700;background:var(--sun);color:var(--ink);border-radius:10px;padding:4px 10px}
    @media (min-width:640px){
      .ac.row{display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:22px;align-items:center}
      .ac.row .ac-t{font-size:24px}
    }
  `,
  template: `
    @let c = card();
    <article class="ac" [class.row]="row()" [attr.data-testid]="'article-' + c.id">
      <span [class]="c.picture ? 'ac-pic has' : 'ac-pic stage bg-' + art()[1]" aria-hidden="true">
        @if (c.picture; as p) { <img [tbPhoto]="p.url" [photoSizes]="row() ? '(min-width: 640px) 260px, 94vw' : 'auto, (min-width: 1000px) 320px, (min-width: 640px) 46vw, 94vw'" alt="" loading="lazy" decoding="async" /> }
        @else { <tb-car-art [type]="art()[0]" /> }
      </span>
      <div class="ac-m">
        @if (c.paid_by) { <span class="ac-paid" data-testid="article-paid">{{ line() }}</span> }
        <h3 class="ac-t"><a [routerLink]="href()">{{ c.title }}</a></h3>
        @if (c.standfirst) { <p class="ac-s">{{ c.standfirst }}</p> }
        @if (!c.paid_by) { <span class="ac-l">{{ line() }}</span> }
      </div>
    </article>
  `,
})
export class ArticleCard {
  readonly card = input.required<Card>();
  readonly row = input(false);
  readonly art = computed(() => articleArt(this.card().id) as [VehicleType, string]);
  readonly href = computed(() => articleHref(this.card()));
  readonly line = computed(() => articleLine(this.card()));
}
