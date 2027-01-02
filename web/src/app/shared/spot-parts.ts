import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, linkedSignal, output, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { VIDEO_WORDS, youtubeEmbed, youtubeId, youtubeWatch } from '@/lib/listingVideo';
import { SPOT_KINDS, SPOT_WORDS, type ListingSpot } from '@/lib/spinSpots';
import { Photo } from './photo';

/**
 * A hotspot's card (migration 144), opened from its dot or the list under a 360° spin or a listing's inside: its kind
 * (coloured as its dot is), what it shows, more about it, its photo and its video, with Close (and Escape). The viewer
 * places it. A video plays as a listing's does: nothing from YouTube until Play is pressed, then YouTube's
 * privacy-enhanced player in the card, with its page on YouTube a link away.
 */
@Component({
  selector: 'tb-spot-card',
  imports: [Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sc{position:relative;box-sizing:border-box;padding:14px 46px 12px 14px;border-radius:14px;background:#FFFFFF;color:var(--ink);box-shadow:0 6px 24px rgba(0,0,0,.25);
      display:flex;flex-direction:column;gap:6px;outline:none;max-height:inherit;overflow:auto}
    .sc:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
    .sc b{font-size:16px;line-height:1.3}
    .sc p{margin:0;font-size:14px;line-height:1.45;color:var(--ink2)}
    .sc img{width:100%;max-height:180px;object-fit:cover;border-radius:10px;margin-top:4px}
    .sc-kind{align-self:flex-start;height:24px;padding:0 9px;border-radius:12px;background:var(--blue-fill);color:#FFFFFF;font-size:12px;font-weight:800;display:inline-flex;align-items:center}
    .sc-kind.damage{background:var(--urgent)}
    .sc-x{position:absolute;right:6px;top:6px;width:34px;height:34px;border:0;border-radius:17px;background:var(--panel2);color:var(--ink);font-size:15px;cursor:pointer}
    .sc-vid{display:flex;flex-direction:column;gap:6px;margin-top:4px}
    .sc-go{align-self:flex-start;display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border:0;border-radius:19px;background:var(--ink);color:#FFFFFF;
      font:inherit;font-size:14px;font-weight:800;cursor:pointer}
    .sc-go:focus-visible,.sc-vid a:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
    .sc-vid small{font-size:12px;line-height:1.4;color:var(--muted)}
    .sc-vid iframe{width:100%;aspect-ratio:16 / 9;border:0;border-radius:10px;background:#000000}
    .sc-vid a{font-size:13px;font-weight:700;color:var(--blue)}
  `,
  template: `
    @let s = spot();
    <div class="sc" #el tabindex="-1" role="group" [attr.aria-label]="w.dot(kinds[s.kind].name, s.label)" (keydown.escape)="$event.stopPropagation(); closed.emit()" data-testid="spot-card">
      <span class="sc-kind" [class.damage]="s.kind === 'damage'">{{ kinds[s.kind].name }}</span>
      <b>{{ s.label }}</b>
      @if (s.note) { <p>{{ s.note }}</p> }
      @if (s.photo) { <img [tbPhoto]="s.photo" photoSizes="auto, (max-width: 480px) calc(100vw - 96px), 380px" [alt]="w.photo(s.label)" loading="lazy" data-testid="spot-card-photo" /> }
      @if (videoId(); as v) {
        <div class="sc-vid" data-testid="spot-card-video">
          @if (playing() && embedUrl(); as src) {
            <iframe [src]="src" [title]="w.video(s.label)" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
              referrerpolicy="strict-origin-when-cross-origin" data-testid="spot-card-player"></iframe>
          } @else {
            <button type="button" class="sc-go" (click)="playing.set(true)" [attr.aria-label]="w.video(s.label)" data-testid="spot-card-play"><b aria-hidden="true">▶</b>{{ vw.play }}</button>
            <small>{{ vw.from }}</small>
          }
          <a [href]="watch(v)" target="_blank" rel="noopener noreferrer" data-testid="spot-card-watch">{{ vw.watch }} ›</a>
        </div>
      }
      <button type="button" class="sc-x" (click)="closed.emit()" [attr.aria-label]="w.close" data-testid="spot-card-close">✕</button>
    </div>
  `,
})
export class SpotCard {
  readonly spot = input.required<ListingSpot>();
  readonly closed = output<void>();
  readonly w = SPOT_WORDS;
  readonly vw = VIDEO_WORDS;
  readonly kinds = SPOT_KINDS;
  private readonly el = viewChild.required<ElementRef<HTMLElement>>('el');
  private readonly sanitizer = inject(DomSanitizer);
  /** its video's id, read again as a listing's is (only a YouTube video's ever reaches the player) */
  readonly videoId = computed(() => youtubeId(this.spot().video ?? ''));
  /** pressed Play: starts again for each hotspot the card shows */
  readonly playing = linkedSignal({ source: () => this.spot().id, computation: () => false });
  readonly embedUrl = computed(() => { const v = this.videoId(); return v ? this.sanitizer.bypassSecurityTrustResourceUrl(youtubeEmbed(v)) : null; });

  watch(id: string): string { return youtubeWatch(id); }

  focus(): void { this.el().nativeElement.focus(); }
}

/**
 * The list of a viewer's hotspots under it, numbered as their dots are: how a keyboard or a screen reader reaches them
 * (each opens its card, and the viewer turns to it), with "Hide hotspots" for the dots.
 */
@Component({
  selector: 'tb-spot-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sl{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .sl-chip{display:inline-flex;align-items:center;gap:7px;height:34px;padding:0 12px 0 5px;border:1px solid var(--line);border-radius:17px;background:var(--panel);color:var(--ink);
      font:inherit;font-size:13px;font-weight:700;cursor:pointer;max-width:100%;box-sizing:border-box}
    .sl-chip i{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:12px;background:var(--blue-fill);color:#FFFFFF;font-style:normal;font-size:12px;font-weight:800;flex:none}
    .sl-chip.damage i{background:var(--urgent)}
    .sl-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sl-chip[aria-expanded='true']{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
    .sl-hide{height:34px;padding:0 10px;border:0;border-radius:17px;background:transparent;color:inherit;font:inherit;font-size:13px;font-weight:700;text-decoration:underline;cursor:pointer}
  `,
  template: `
    <div class="sl" role="group" [attr.aria-label]="label()" data-testid="spot-list">
      @for (s of spots(); track s.id; let n = $index) {
        <button type="button" class="sl-chip" [class.damage]="s.kind === 'damage'" [attr.aria-expanded]="s.id === open()" (click)="picked.emit(s.id)"
          [attr.aria-label]="w.dot(kinds[s.kind].name, s.label)" [attr.data-testid]="'spot-' + s.id"><i aria-hidden="true">{{ n + 1 }}</i><span>{{ s.label }}</span></button>
      }
      <button type="button" class="sl-hide" [attr.aria-pressed]="!shown()" (click)="toggled.emit()" data-testid="spot-hide">{{ shown() ? w.hide : w.show }}</button>
    </div>
  `,
})
export class SpotList {
  readonly spots = input.required<ListingSpot[]>();
  /** the hotspot whose card is open */
  readonly open = input<number | null>(null);
  /** whether the dots are showing */
  readonly shown = input(true);
  readonly label = input('');
  readonly picked = output<number>();
  readonly toggled = output<void>();
  readonly w = SPOT_WORDS;
  readonly kinds = SPOT_KINDS;
}
