import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SPOTS_PAGE, SPOT_KINDS, SPOT_KIND_KEYS, SPOT_LIMITS, SPOT_WORDS, spotPlace, spotProblem, type DealerSpot, type ListingSpot, type SpotKind, type SpotPlace, type SpotPoint } from '@/lib/spinSpots';
import { VIDEO_WORDS, youtubeId, youtubeWatch } from '@/lib/listingVideo';
import type { SpinListing } from '@/lib/spins';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { InsideView } from '../../shared/inside-view';
import { SpinView, type SpinTap } from '../../shared/spin-view';
import { Photo } from '../../shared/photo';

/** A listing's hotspots as the API gives them to change (dealer_spin_spots(), with the pictures' addresses). */
interface SpotsPage {
  lot: number; title: string; can: boolean;
  spin: { key: string; blur_key: string | null; frames: number; width: number; height: number; reverse: boolean; urls: string[] } | null;
  inside: { key: string; heading: number; urls: { large: string; small: string } } | null;
  photos: { id: string; path: string; angle: string | null; url: string | null }[];
  spots: DealerSpot[];
}

/** The hotspot being added or changed. */
interface Draft {
  id: number | null; place: SpotPlace; kind: SpotKind; label: string; note: string; photo: string | null; video: string;
  frame: number | null; track: SpotPoint[]; yaw: number | null; pitch: number | null;
}

/**
 * A listing's hotspots (migration 144), on the dealer dashboard's 360° spins page: its spin's and its inside's, each a
 * feature or wear or damage, with its words, one of the listing's photos and a YouTube video of it if chosen (the video's
 * link read here as a listing's is, then by the API, which asks YouTube it plays elsewhere). One is placed by tapping where it
 * is (or in the middle of the view, with the keyboard); on the spin it can be followed round as it turns. Added, changed
 * and taken off (asked on the page); checked here as the database checks it. Anyone on the business's team who makes
 * spins.
 */
@Component({
  selector: 'tb-spin-spots',
  imports: [InsideView, SpinView, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ss{display:flex;flex-direction:column;gap:16px;min-width:0}
    .ss h3{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .ss-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;max-width:72ch;color:var(--ink2)}
    .ss-tabs{display:flex;gap:6px;flex-wrap:wrap}
    .ss-tabs button{height:38px;padding:0 16px;border-radius:19px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font:inherit;font-size:14px;font-weight:700;cursor:pointer}
    .ss-tabs button[aria-pressed='true']{background:var(--ink);color:#FFFFFF;border-color:var(--ink)}
    .ss-view{max-width:760px;border-radius:16px;overflow:hidden}
    .ss-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-width:760px}
    .ss-item{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px;border-radius:14px;background:var(--panel)}
    .ss-n{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:14px;background:var(--blue-fill);color:#FFFFFF;font-size:13px;font-weight:800}
    .ss-n.damage{background:var(--urgent)}
    .ss-text{display:flex;flex-direction:column;gap:2px;min-width:0}
    .ss-text span{font-size:13px;color:var(--ink2)}
    .ss-acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
    .ss-small{height:38px;padding:0 14px;font-size:14px;flex:none}
    .ss-form{display:flex;flex-direction:column;gap:14px;max-width:760px}
    .ss-form fieldset{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}
    .ss-form legend{font-weight:700;margin-bottom:6px}
    .ss-kinds{display:flex;gap:10px;flex-wrap:wrap}
    .ss-kinds label{display:flex;gap:8px;align-items:center;height:40px;padding:0 14px;border-radius:20px;background:var(--panel);cursor:pointer}
    .ss-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
    .ss-photos label{position:relative;display:flex;flex-direction:column;gap:4px;font-size:12px;cursor:pointer;border-radius:10px;padding:4px;border:2px solid transparent}
    .ss-photos label:has(input:checked){border-color:var(--blue)}
    .ss-photos label:focus-within{outline:3px solid var(--blue);outline-offset:2px}
    .ss-photos input{position:absolute;opacity:0;width:1px;height:1px}
    .ss-photos img,.ss-photos .ss-none{width:100%;aspect-ratio:4 / 3;object-fit:cover;border-radius:8px;background:var(--panel2);display:flex;align-items:center;justify-content:center}
    .ss-count{font-size:12px;color:var(--muted);align-self:flex-end}
    .ss-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    @media (max-width:640px){.ss-item{grid-template-columns:auto minmax(0,1fr)}.ss-acts{grid-column:1 / -1;justify-content:flex-start}}
  `,
  template: `
    <div class="admin-card dl-card ss" role="region" [attr.aria-label]="w.title(listing().title)" data-testid="spin-spots">
      <h3>{{ w.title(listing().title) }}</h3>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
      <ul class="ss-rules">@for (r of w.rules; track r) { <li>{{ r }}</li> }</ul>
      @if (failed()) {
        <div class="ss-row" data-testid="ss-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark ss-small" (click)="load()">{{ w.again }}</button></div>
      } @else if (!page()) {
        <p class="muted" role="status" style="margin:0">{{ w.loading }}</p>
      } @else {
        @let p = page()!;
        @if (p.inside) {
          <div class="ss-tabs" role="group" [attr.aria-label]="sw.title">
            <button type="button" [attr.aria-pressed]="place() === 'outside'" [disabled]="!!draft()" (click)="choose('outside')" data-testid="ss-tab-outside">{{ w.onSpin }} ({{ count('outside') }})</button>
            <button type="button" [attr.aria-pressed]="place() === 'inside'" [disabled]="!!draft()" (click)="choose('inside')" data-testid="ss-tab-inside">{{ w.onInside }} ({{ count('inside') }})</button>
          </div>
        }
        @if (place() === 'outside') {
          @if (p.spin; as s) {
            <div class="ss-view"><tb-spin-view [urls]="s.urls" [reverse]="s.reverse" [title]="p.title" [width]="s.width" [height]="s.height" [spots]="viewSpots()"
              [editing]="!!draft()" (tapped)="tappedOutside($event)" /></div>
          } @else {
            <p class="muted" style="margin:0" data-testid="ss-no-spin">{{ w.noSpin }}</p>
          }
        } @else if (p.inside; as i) {
          <div class="ss-view"><tb-inside-view [large]="i.urls.large" [small]="i.urls.small" [heading]="i.heading" [title]="p.title" [still]="true" [spots]="viewSpots()"
            [editing]="!!draft()" (tapped)="tappedInside($event)" /></div>
        }

        @if (draft(); as d) {
          <div class="ss-form" data-testid="ss-form">
            <p style="margin:0"><b>{{ d.place === 'outside' ? w.placeOutside : w.placeInside }}</b></p>
            <p class="muted" role="status" style="margin:0" data-testid="ss-placing">{{ placing() }}</p>
            <div class="ss-row">
              <button type="button" class="btn btn-soft ss-small" (click)="placeMiddle()" data-testid="ss-middle">{{ w.placeMiddle }}</button>
              @if (placed()) { <button type="button" class="btn btn-soft ss-small" (click)="placeAgain()" data-testid="ss-place-again">{{ w.placeAgain }}</button> }
            </div>
            <p class="muted" style="margin:0;font-size:13px">{{ w.placeKeys }}</p>
            @if (d.place === 'outside' && placed()) { <p class="muted" style="margin:0;font-size:13px" data-testid="ss-follow">{{ w.follow }}</p> }
            <fieldset>
              <legend>{{ w.kind }}</legend>
              <div class="ss-kinds">
                @for (k of kindKeys; track k) {
                  <label><input type="radio" name="ss-kind" [value]="k" [checked]="d.kind === k" (change)="set({ kind: k })" [attr.data-testid]="'ss-kind-' + k" /><span>{{ kinds[k].name }}</span></label>
                }
              </div>
            </fieldset>
            <label class="field" style="display:flex;flex-direction:column;gap:6px"><span><b>{{ w.label }}</b></span>
              <input class="input" [value]="d.label" [attr.maxlength]="max.labelMax + 20" (input)="set({ label: $any($event.target).value })" data-testid="ss-label" />
              <span class="muted" style="font-size:13px">{{ w.labelHint }}</span>
              <span class="ss-count">{{ d.label.trim().length }} / {{ max.labelMax }}</span>
            </label>
            <label class="field" style="display:flex;flex-direction:column;gap:6px"><span><b>{{ w.note }}</b></span>
              <textarea class="input" rows="3" [value]="d.note" [attr.maxlength]="max.noteMax + 40" (input)="set({ note: $any($event.target).value })" data-testid="ss-note"></textarea>
              <span class="ss-count">{{ d.note.trim().length }} / {{ max.noteMax }}</span>
            </label>
            @if (p.photos.length) {
              <fieldset>
                <legend>{{ w.photo }}</legend>
                <div class="ss-photos">
                  <label><input type="radio" name="ss-photo" [checked]="!d.photo" (change)="set({ photo: null })" data-testid="ss-photo-none" /><span class="ss-none">{{ w.noPhoto }}</span><span>{{ w.noPhoto }}</span></label>
                  @for (ph of p.photos; track ph.id; let n = $index) {
                    <label><input type="radio" name="ss-photo" [checked]="d.photo === ph.id" (change)="set({ photo: ph.id })" [attr.data-testid]="'ss-photo-' + n" />
                      @if (ph.url) { <img [tbPhoto]="ph.url" photoSizes="auto, 160px" alt="" loading="lazy" /> } @else { <span class="ss-none"></span> }
                      <span>{{ ph.angle || w.photoNumber(n + 1) }}</span></label>
                  }
                </div>
              </fieldset>
            }
            <label class="field" style="display:flex;flex-direction:column;gap:6px"><span><b>{{ w.video }}</b></span>
              <input class="input" type="url" inputmode="url" autocomplete="off" [value]="d.video" [attr.placeholder]="vw.placeholder" (input)="set({ video: $any($event.target).value })" data-testid="ss-video" />
              <span class="muted" style="font-size:13px">{{ w.videoHint }}</span>
              <span class="muted" style="font-size:13px">{{ w.videoRules }}</span>
              @if (videoLink(); as v) { <a [href]="v" target="_blank" rel="noopener noreferrer" data-testid="ss-video-watch">{{ w.videoOn }} ›</a> }
            </label>
            <div class="ss-row">
              <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="save()" data-testid="ss-save">{{ w.save }}</button>
              <button type="button" class="btn btn-soft" (click)="cancel()" data-testid="ss-cancel">{{ w.cancel }}</button>
            </div>
          </div>
        } @else {
          @if (!here().length) { <p class="muted" style="margin:0" data-testid="ss-none">{{ w.none }}</p> }
          <ul class="ss-list" data-testid="ss-list">
            @for (s of here(); track s.id; let n = $index) {
              <li class="ss-item" [attr.data-testid]="'ss-item-' + s.id">
                <span class="ss-n" [class.damage]="s.kind === 'damage'" aria-hidden="true">{{ n + 1 }}</span>
                <span class="ss-text"><b>{{ s.label }}</b><span>{{ kinds[s.kind].name }}@if (s.note) { · {{ s.note }}}</span></span>
                <span class="ss-acts">
                  @if (asking() === s.id) {
                    <span style="flex-basis:100%;text-align:right">{{ w.removeAsk(s.label) }}</span>
                    <button type="button" class="btn btn-dark ss-small" [disabled]="busy()" (click)="remove(s)" [attr.data-testid]="'ss-remove-yes-' + s.id">{{ w.removeYes }}</button>
                    <button type="button" class="btn btn-soft ss-small" style="background:#FFFFFF" (click)="asking.set(null)">{{ w.removeNo }}</button>
                  } @else {
                    @if (p.can) { <button type="button" class="btn btn-soft ss-small" style="background:#FFFFFF" (click)="change(s)" [attr.data-testid]="'ss-change-' + s.id">{{ w.change }}</button> }
                    <button type="button" class="btn btn-soft ss-small" style="background:#FFFFFF" (click)="asking.set(s.id)" [attr.data-testid]="'ss-remove-' + s.id">{{ w.remove }}</button>
                  }
                </span>
              </li>
            }
          </ul>
          @if (p.can && (place() === 'inside' || p.spin)) {
            @if (here().length < max.max) {
              <button type="button" class="btn btn-dark" style="align-self:flex-start" (click)="add()" data-testid="ss-add">{{ w.add }}</button>
            } @else {
              <p class="muted" style="margin:0" data-testid="ss-most">{{ w.most(max.max) }}</p>
            }
          }
        }
        @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="ss-said">{{ s }}</p> }
        @if (error(); as e) { <span class="errmsg" role="alert" data-testid="ss-error">{{ e }}</span> }
      }
      <button type="button" class="linkbtn" style="align-self:flex-start" (click)="done()" data-testid="ss-done">{{ w.done }}</button>
    </div>
  `,
})
export class SpinSpotsEditor {
  readonly listing = input.required<SpinListing>();
  /** back to the spins: how many hotspots it has now */
  readonly closed = output<{ outside: number; inside: number }>();
  readonly w = SPOTS_PAGE;
  readonly sw = SPOT_WORDS;
  readonly kinds = SPOT_KINDS;
  readonly kindKeys = SPOT_KIND_KEYS;
  readonly max = SPOT_LIMITS;
  readonly page = signal<SpotsPage | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly place = signal<SpotPlace>('outside');
  readonly spots = signal<DealerSpot[]>([]);
  readonly draft = signal<Draft | null>(null);
  readonly asking = signal<number | null>(null);
  /** what placing it last said: placed, too far round, on as many pictures as it can be */
  readonly placeSaid = signal<string | null>(null);
  readonly here = computed(() => this.spots().filter((s) => s.place === this.place()));
  readonly placed = computed(() => {
    const d = this.draft();
    return !!d && (d.place === 'outside' ? d.track.length > 0 : d.yaw != null && d.pitch != null);
  });
  readonly placing = computed(() => {
    const d = this.draft();
    if (!d) return '';
    if (this.placeSaid()) return this.placeSaid()!;
    if (!this.placed()) return this.w.needPlace;
    return d.place === 'outside' ? `${this.w.placed} ${this.w.points(d.track.length)}.` : this.w.placed;
  });
  /** the hotspots the viewer shows: the rest of this place's, and the one being placed */
  readonly viewSpots = computed<ListingSpot[]>(() => {
    const d = this.draft();
    const photo = (id: string | null) => this.page()?.photos.find((x) => x.id === id)?.url ?? null;
    const rest = this.here().filter((s) => s.id !== d?.id).map((s) => ({ id: s.id, kind: s.kind, label: s.label, note: s.note, photo: s.photo_url ?? photo(s.photo_id),
      video: s.video, frame: s.frame, track: s.track, yaw: s.yaw, pitch: s.pitch }));
    if (!d || !this.placed()) return rest;
    return [...rest, { id: 0, kind: d.kind, label: d.label, note: null, photo: null, frame: d.frame, track: d.track, yaw: d.yaw, pitch: d.pitch }];
  });
  /** the video's page on YouTube, once what's in the box is a YouTube video's link */
  readonly videoLink = computed(() => { const id = youtubeId(this.draft()?.video ?? ''); return id ? youtubeWatch(id) : null; });
  readonly vw = VIDEO_WORDS;
  private readonly api = inject(Api);
  private readonly injector = inject(Injector);
  private readonly spin = viewChild(SpinView);
  private readonly inside = viewChild(InsideView);

  constructor() {
    afterNextRender(() => void this.load());
  }

  count(place: SpotPlace): number { return this.spots().filter((s) => s.place === place).length; }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      const p = await firstValueFrom(this.api.get<SpotsPage>(`/api/dealer/spins/${this.listing().id}/spots`));
      this.page.set(p);
      this.spots.set(p.spots ?? []);
      if (!p.spin && p.inside) this.place.set('inside');
    } catch {
      this.failed.set(true);
    }
  }

  choose(place: SpotPlace): void {
    this.place.set(place);
    this.asking.set(null);
    this.said.set(null);
    this.error.set(null);
  }

  set(change: Partial<Draft>): void {
    const d = this.draft();
    if (d) this.draft.set({ ...d, ...change });
  }

  add(): void {
    this.said.set(null);
    this.error.set(null);
    this.placeSaid.set(null);
    this.draft.set({ id: null, place: this.place(), kind: 'feature', label: '', note: '', photo: null, video: '', frame: null, track: [], yaw: null, pitch: null });
  }

  change(s: DealerSpot): void {
    this.said.set(null);
    this.error.set(null);
    this.placeSaid.set(null);
    this.draft.set({ id: s.id, place: s.place, kind: s.kind, label: s.label, note: s.note ?? '', photo: s.photo_id, video: s.video ? youtubeWatch(s.video) : '',
      frame: s.frame, track: [...(s.track ?? [])], yaw: s.yaw, pitch: s.pitch });
    // the spin turned to where it was placed
    if (s.place === 'outside' && s.frame != null) afterNextRender(() => this.spin()?.turnTo(s.frame!), { injector: this.injector });
  }

  cancel(): void {
    this.draft.set(null);
    this.placeSaid.set(null);
    this.error.set(null);
  }

  tappedOutside(t: SpinTap): void {
    const d = this.draft();
    const frames = this.page()?.spin?.frames ?? 0;
    if (!d || d.place !== 'outside' || !frames) return;
    const next = spotPlace({ frame: d.frame, track: d.track }, t.frame, t.x, t.y, frames);
    if (next === 'far') { this.placeSaid.set(this.w.far); return; }
    if (next === 'full') { this.placeSaid.set(this.w.full); return; }
    this.placeSaid.set(null);
    this.set(next);
  }

  tappedInside(t: { yaw: number; pitch: number }): void {
    const d = this.draft();
    if (!d || d.place !== 'inside') return;
    this.placeSaid.set(null);
    this.set({ yaw: t.yaw, pitch: Math.max(-SPOT_LIMITS.pitchMax, Math.min(SPOT_LIMITS.pitchMax, t.pitch)) });
  }

  /** The keyboard's way: the middle of the view. */
  placeMiddle(): void {
    const d = this.draft();
    if (!d) return;
    if (d.place === 'outside') {
      const v = this.spin();
      if (v) this.tappedOutside({ frame: v.frame(), x: 0.5, y: 0.5 });
    } else {
      const look = this.inside()?.look();
      if (look) this.tappedInside({ yaw: Math.round(look.yaw * 10) / 10, pitch: Math.round(look.pitch * 10) / 10 });
    }
  }

  placeAgain(): void {
    this.placeSaid.set(null);
    this.set({ frame: null, track: [], yaw: null, pitch: null });
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const video = d.video.trim();
    const problem = spotProblem(d) ?? (this.placed() ? null : this.w.needPlace) ?? (video && !youtubeId(video) ? this.vw.notYouTube : null);
    if (problem) { this.error.set(problem); return; }
    const spot = {
      ...(d.id != null ? { id: d.id } : {}), place: d.place, kind: d.kind, label: d.label, note: d.note, photo: d.photo, video,
      ...(d.place === 'outside' ? { frame: d.frame, track: d.track } : { yaw: d.yaw, pitch: d.pitch }),
    };
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ spot: DealerSpot }>(`/api/dealer/spins/${this.listing().id}/spots`, { op: 'save', spot }));
      const saved = { ...r.spot, photo_url: this.page()?.photos.find((x) => x.id === r.spot.photo_id)?.url ?? null };
      this.spots.set(d.id != null ? this.spots().map((x) => (x.id === d.id ? saved : x)) : [...this.spots(), saved]);
      this.draft.set(null);
      this.said.set(this.w.saved);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(s: DealerSpot): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post(`/api/dealer/spins/${this.listing().id}/spots`, { op: 'remove', id: s.id }));
      this.spots.set(this.spots().filter((x) => x.id !== s.id));
      this.asking.set(null);
      this.said.set(this.w.removed);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  done(): void {
    this.closed.emit({ outside: this.count('outside'), inside: this.count('inside') });
  }
}
