import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { ARTICLE_PAGE, fillArticle, type ArticleBlock, type ArticleRun } from '@/lib/articles';
import { VIDEO_WORDS, youtubeEmbed, youtubeId, youtubeWatch } from '@/lib/listingVideo';
import { Photo } from './photo';
import { routeOf } from './links';

/**
 * What a piece says, a block at a time (src/lib/articles.ts): headings, paragraphs, lists, "Good to know" boxes, quotes,
 * tables, pictures and YouTube videos. It's drawn from its blocks, never as markup, so nothing in one can run. A link to one
 * of our own pages opens here; one to anywhere else opens beside it, marked as an ad's when somebody paid for the piece.
 * Nothing comes from YouTube until Play is pressed, as on a listing (migration 124).
 */
@Component({
  selector: 'tb-article-body',
  imports: [NgTemplateOutlet, RouterLink, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:block;min-width:0}
    .ab{display:flex;flex-direction:column;gap:18px;font-size:18px;line-height:1.65;color:var(--ink)}
    .ab h2{margin:22px 0 0;font-size:clamp(26px,3vw,32px);line-height:1.15;font-weight:800;letter-spacing:-0.035em;text-wrap:balance;scroll-margin-top:110px}
    .ab h3{margin:10px 0 0;font-size:21px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;scroll-margin-top:110px}
    .ab p{margin:0;overflow-wrap:anywhere}
    .ab a{color:var(--blue);font-weight:600;text-decoration:underline;text-underline-offset:3px}
    .ab ul,.ab ol{margin:0;padding-left:26px;display:flex;flex-direction:column;gap:9px}
    .ab li{padding-left:4px;overflow-wrap:anywhere}
    .ab-note{background:var(--mint);border-radius:22px;padding:18px 22px}
    .ab-note a{color:var(--blue-ink)}
    .ab blockquote{margin:0;padding:4px 0 4px 22px;border-left:5px solid var(--sun);font-size:21px;line-height:1.45;font-weight:600}
    .ab figure{margin:6px 0;display:flex;flex-direction:column;gap:8px}
    .ab figure img{display:block;width:100%;height:auto;border-radius:24px;background:var(--panel)}
    .ab figcaption{font-size:14px;line-height:1.45;color:var(--muted)}
    .ab-tab{overflow-x:auto;border:1px solid var(--line);border-radius:18px}
    .ab table{border-collapse:collapse;width:100%;font-size:16px;line-height:1.4}
    .ab th,.ab td{text-align:left;vertical-align:top;padding:12px 16px;border-bottom:1px solid var(--line);min-width:120px}
    .ab th{font-weight:800;background:var(--panel)}
    .ab tr:last-child td{border-bottom:0}
    .ab-vid{position:relative;aspect-ratio:16/9;border-radius:24px;overflow:hidden;background:#1D1D1F;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#FFFFFF;text-align:center;padding:16px}
    .ab-vid iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
    .ab-vid span{font-size:14px;line-height:1.4;max-width:46ch}
  `,
  template: `
    <ng-template #words let-runs="runs">
      @for (r of $any(runs); track $index) {
        @if (r.href) {
          @if (inside(r)) { <a [routerLink]="to(r).path" [queryParams]="to(r).query" [fragment]="to(r).fragment"><ng-container *ngTemplateOutlet="styled; context: { r }" /></a> }
          @else { <a [href]="r.href" target="_blank" [rel]="paid() ? 'noopener noreferrer sponsored' : 'noopener noreferrer'"><ng-container *ngTemplateOutlet="styled; context: { r }" /></a> }
        } @else { <ng-container *ngTemplateOutlet="styled; context: { r }" /> }
      }
    </ng-template>
    <ng-template #styled let-r="r">@if (r.bold && r.italic) {<b><i>{{ r.text }}</i></b>} @else if (r.bold) {<b>{{ r.text }}</b>} @else if (r.italic) {<i>{{ r.text }}</i>} @else {{{ r.text }}}</ng-template>

    <div class="ab" data-testid="article-body">
      @for (b of body(); track $index) {
        @switch (b.t) {
          @case ('h2') { <h2 [id]="b.id">{{ b.text }}</h2> }
          @case ('h3') { <h3 [id]="b.id">{{ b.text }}</h3> }
          @case ('p') { <p><ng-container *ngTemplateOutlet="words; context: { runs: b.runs }" /></p> }
          @case ('note') { <p class="ab-note"><ng-container *ngTemplateOutlet="words; context: { runs: b.runs }" /></p> }
          @case ('quote') { <blockquote><ng-container *ngTemplateOutlet="words; context: { runs: b.runs }" /></blockquote> }
          @case ('ul') { <ul>@for (i of b.items; track $index) { <li><ng-container *ngTemplateOutlet="words; context: { runs: i }" /></li> }</ul> }
          @case ('ol') { <ol>@for (i of b.items; track $index) { <li><ng-container *ngTemplateOutlet="words; context: { runs: i }" /></li> }</ol> }
          @case ('table') {
            <div class="ab-tab" tabindex="0" role="region" [attr.aria-label]="b.head.join(', ')"><table>
              <thead><tr>@for (h of b.head; track $index) { <th scope="col">{{ h }}</th> }</tr></thead>
              <tbody>@for (r of b.rows; track $index) { <tr>@for (c of r; track $index) { <td>{{ c }}</td> }</tr> }</tbody>
            </table></div>
          }
          @case ('img') {
            <figure>
              <img [tbPhoto]="b.url" photoSizes="(min-width: 800px) 760px, 94vw" [alt]="b.alt" [attr.width]="b.w ?? null" [attr.height]="b.h ?? null" loading="lazy" decoding="async" />
              @if (under(b); as u) { <figcaption>{{ u }}</figcaption> }
            </figure>
          }
          @case ('video') {
            @if (videoId(b.id); as v) {
              <div class="ab-vid">
                @if (playing().has($index)) { <iframe [src]="player(v)" [title]="b.title || w.video" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe> }
                @else {
                  @if (b.title) { <b>{{ b.title }}</b> }
                  <button type="button" class="btn btn-soft" (click)="play($index)" [attr.data-testid]="'article-play-' + $index">{{ w.video }}</button>
                  <span>{{ vw.from }} <a [href]="watch(v)" target="_blank" rel="noopener noreferrer" style="color:#FFFFFF">{{ vw.watch }}</a></span>
                }
              </div>
            }
          }
        }
      }
    </div>
  `,
})
export class ArticleBody {
  readonly body = input.required<ArticleBlock[]>();
  /** somebody paid for it: its links say so to search engines */
  readonly paid = input(false);
  readonly w = ARTICLE_PAGE;
  readonly vw = VIDEO_WORDS;
  private readonly sanitizer = inject(DomSanitizer);
  /** the videos Play was pressed on, by their place in the piece */
  readonly playing = signal<Set<number>>(new Set());
  private readonly players = new Map<string, SafeResourceUrl>();

  inside(r: ArticleRun): boolean { return !!r.href && r.href.startsWith('/') && !r.href.startsWith('//'); }
  to(r: ArticleRun) { return routeOf(r.href!); }
  play(i: number) { this.playing.update((s) => new Set(s).add(i)); }
  /** only a YouTube video's id ever reaches the player */
  videoId(id: string): string | null { return youtubeId(id); }
  watch(id: string): string { return youtubeWatch(id); }
  player(id: string): SafeResourceUrl {
    const had = this.players.get(id);
    if (had) return had;
    const made = this.sanitizer.bypassSecurityTrustResourceUrl(youtubeEmbed(id));
    this.players.set(id, made);
    return made;
  }
  /** what's written under a picture: what it says about it, then whose it is */
  under(b: { caption?: string; credit?: string }): string {
    return [b.caption, b.credit && fillArticle(ARTICLE_PAGE.picture, { credit: b.credit })].filter(Boolean).join(' ');
  }
}
