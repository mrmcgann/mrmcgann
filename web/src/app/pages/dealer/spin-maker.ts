import { HttpEventType } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { lastValueFrom, tap } from 'rxjs';
import { SPINS_PAGE, SPIN_LIMITS, SPIN_WORDS, spinProblem, startingAt, type DealerSpin, type SpinListing } from '@/lib/spins';
import { BLUR_PAGE } from '@/lib/spinBlur';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { SpinView } from '../../shared/spin-view';
import { SpinFramesError, VideoReader, photoFrames, videoFrames, type SpinFrames } from './spin-frames';

type Step = 'choose' | 'reading' | 'trim' | 'taking' | 'preview' | 'saving';

/**
 * Making a listing's 360° spin (migration 88), on the phone in the dealer's hand or a computer: from a walk-around video
 * (where it starts and where it's back where it started, then 36 still pictures taken on the device) or from 12 to 72
 * photos taken all the way round, then a look at the spin (turned the other way round if it goes the wrong way, and opened
 * on the view they choose) and it's sent: only the pictures, each with a share of how far the sending has got. Where the
 * background blur can be made here (migration 144), "Blur the background" is ticked as the business chose for its new
 * spins, and the page has it blurred once it's saved. Our apps take the pictures by themselves, so it says so.
 */
@Component({
  selector: 'tb-spin-maker',
  imports: [SpinView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sm{display:flex;flex-direction:column;gap:18px;min-width:0}
    .sm h3{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .sm-ways{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
    .sm-way{display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:18px;background:var(--panel);min-width:0}
    .sm-way b{font-size:17px}
    .sm-way input{position:absolute;width:1px;height:1px;opacity:0}
    .sm-way label:focus-within{outline:3px solid var(--blue);outline-offset:2px}
    .sm-how{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:var(--ink2);max-width:72ch}
    .sm-ends{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
    .sm-end{display:flex;flex-direction:column;gap:8px;min-width:0}
    .sm-end canvas{width:100%;height:auto;border-radius:14px;background:var(--panel2)}
    .sm-end input{width:100%}
    .sm-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .sm-view{max-width:760px;border-radius:18px;overflow:hidden}
    .sm-bar{height:8px;border-radius:4px;background:var(--panel2);overflow:hidden;max-width:480px}
    .sm-bar i{display:block;height:100%;background:var(--blue-fill)}
    @media (max-width:640px){.sm-ways,.sm-ends{grid-template-columns:minmax(0,1fr)}}
  `,
  template: `
    <div class="admin-card dl-card sm" role="region" [attr.aria-label]="w.makerTitle(listing().title)" data-testid="spin-maker">
      <h3>{{ w.makerTitle(listing().title) }}</h3>
      @switch (step()) {
        @case ('choose') {
          <div class="sm-ways">
            <div class="sm-way" data-testid="spin-way-video">
              <b>{{ w.fromVideo }}</b><span class="muted">{{ w.fromVideoLine }}</span>
              <label class="btn btn-dark" style="align-self:flex-start">{{ w.chooseVideo }}
                <input type="file" accept="video/*" (change)="video($any($event.target).files)" data-testid="spin-video" />
              </label>
            </div>
            <div class="sm-way" data-testid="spin-way-photos">
              <b>{{ w.fromPhotos }}</b><span class="muted">{{ w.fromPhotosLine }}</span>
              <label class="btn btn-soft" style="align-self:flex-start;background:#FFFFFF">{{ w.choosePhotos }}
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple (change)="photos($any($event.target).files)" data-testid="spin-photos" />
              </label>
            </div>
          </div>
          <p class="muted" style="margin:0;max-width:72ch" data-testid="spin-app">{{ w.app }}</p>
          <div style="display:flex;flex-direction:column;gap:8px"><b>{{ w.howTitle }}</b><ol class="sm-how">@for (h of w.how; track h) { <li>{{ h }}</li> }</ol></div>
        }
        @case ('reading') { <p class="muted" role="status" style="margin:0">{{ w.reading }}</p> }
        @case ('trim') {
          <p class="muted" style="margin:0">{{ w.lineUp }}</p>
          <div class="sm-ends">
            <label class="sm-end"><span>{{ w.startLabel }}</span><canvas #startPic width="320" height="180"></canvas>
              <input type="range" min="0" [max]="duration()" step="0.1" [value]="start()" (input)="move('start', +$any($event.target).value)" data-testid="spin-start" />
            </label>
            <label class="sm-end"><span>{{ w.endLabel }}</span><canvas #endPic width="320" height="180"></canvas>
              <input type="range" min="0" [max]="duration()" step="0.1" [value]="end()" (input)="move('end', +$any($event.target).value)" data-testid="spin-end" />
            </label>
          </div>
          <div class="sm-row">
            <button type="button" class="btn btn-dark" (click)="take()" data-testid="spin-take">{{ w.take(count) }}</button>
            <button type="button" class="btn btn-soft" (click)="again()">{{ w.startAgain }}</button>
          </div>
        }
        @case ('taking') {
          <p class="muted" role="status" style="margin:0" data-testid="spin-taking">{{ taking() }}</p>
          <div class="sm-bar" aria-hidden="true"><i [style.width.%]="takenPct()"></i></div>
        }
        @default {
          @if (frames(); as f) {
            <p class="muted" style="margin:0">{{ source() === 'photos' ? w.photosCount(f.blobs.length) : '' }} {{ w.preview }}</p>
            <div class="sm-view"><tb-spin-view [urls]="urls()" [reverse]="reverse()" [title]="listing().title" [width]="f.width" [height]="f.height" /></div>
            <label class="sm-row" style="gap:10px"><input type="checkbox" [checked]="reverse()" (change)="reverse.set($any($event.target).checked)" style="width:20px;height:20px" data-testid="spin-reverse" /><span>{{ w.otherWay }}</span></label>
            <div class="sm-row">
              <button type="button" class="btn btn-soft" [disabled]="step() === 'saving'" (click)="openHere()" data-testid="spin-first">{{ w.first }}</button>
              @if (firstSet()) { <span class="muted" role="status" data-testid="spin-first-set">{{ w.firstSet }}</span> }
            </div>
            @if (blurOffer() !== null) {
              <label class="sm-row" style="gap:10px"><input type="checkbox" [checked]="blurIt()" (change)="blurIt.set($any($event.target).checked)" style="width:20px;height:20px" data-testid="spin-blur-tick" /><span>{{ bw.tick }}</span></label>
              <p class="muted" style="margin:-8px 0 0;font-size:13px;max-width:72ch">{{ bw.how }}</p>
            }
            @if (step() === 'saving') {
              <p class="muted" role="status" style="margin:0" data-testid="spin-saving">{{ w.saving(sent()) }}</p>
              <div class="sm-bar" aria-hidden="true"><i [style.width.%]="sent()"></i></div>
            } @else {
              <div class="sm-row">
                <button type="button" class="btn btn-dark" (click)="save()" data-testid="spin-save">{{ w.save }}</button>
                <button type="button" class="btn btn-soft" (click)="again()" data-testid="spin-again">{{ w.startAgain }}</button>
              </div>
            }
          }
        }
      }
      @if (error(); as e) { <span class="errmsg" role="alert" data-testid="spin-error">{{ e }}</span> }
      @if (step() !== 'saving') { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="cancelled.emit()" data-testid="spin-cancel">{{ w.cancel }}</button> }
    </div>
  `,
})
export class SpinMaker {
  readonly listing = input.required<SpinListing>();
  /** the background blur, where it can be made here: whether the business's new spins are blurred (null: not offered) */
  readonly blurOffer = input<boolean | null>(null);
  /** the spin as saved, and whether its background's to be blurred next */
  readonly saved = output<{ spin: DealerSpin; blur: boolean }>();
  readonly cancelled = output<void>();
  readonly w = SPINS_PAGE;
  readonly bw = BLUR_PAGE;
  readonly count = SPIN_LIMITS.videoFrames;
  readonly blurIt = linkedSignal(() => this.blurOffer() === true);
  readonly step = signal<Step>('choose');
  readonly error = signal<string | null>(null);
  readonly duration = signal(0);
  readonly start = signal(0);
  readonly end = signal(0);
  readonly taken = signal(0);
  readonly of = signal(0);
  readonly source = signal<'video' | 'photos'>('video');
  readonly frames = signal<SpinFrames | null>(null);
  readonly urls = signal<string[]>([]);
  readonly reverse = signal(false);
  readonly firstSet = signal(false);
  readonly sent = signal(0);
  readonly takenPct = computed(() => (this.of() ? Math.round((this.taken() * 100) / this.of()) : 0));
  readonly taking = computed(() => (this.source() === 'photos' ? this.w.preparing(this.taken(), this.of()) : this.w.taking(this.taken(), this.of())));
  private readonly api = inject(Api);
  private readonly startPic = viewChild<ElementRef<HTMLCanvasElement>>('startPic');
  private readonly endPic = viewChild<ElementRef<HTMLCanvasElement>>('endPic');
  private readonly view = viewChild(SpinView);
  private reader: VideoReader | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  private fail(e: unknown, fallback: string): void {
    const why = e instanceof SpinFramesError ? e.why : null;
    this.error.set(why === 'count' ? SPIN_WORDS.count : why ? this.w[why] : fallback);
  }

  async video(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.clear();
    this.error.set(null);
    this.source.set('video');
    this.step.set('reading');
    try {
      this.reader = await VideoReader.open(file);
      const d = Math.floor(this.reader.duration * 10) / 10;
      this.duration.set(d);
      this.start.set(0);
      this.end.set(d);
      this.step.set('trim');
      // the two ends' pictures, once their canvases are on the page
      setTimeout(() => { void this.picture('start'); void this.picture('end'); });
    } catch (e) {
      this.step.set('choose');
      this.fail(e, this.w.unreadable);
    }
  }

  async photos(files: FileList | null): Promise<void> {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    this.clear();
    this.error.set(null);
    this.source.set('photos');
    this.of.set(list.length);
    this.taken.set(0);
    this.step.set('taking');
    try {
      this.show(await photoFrames(list, (n) => this.taken.set(n)));
    } catch (e) {
      this.step.set('choose');
      this.fail(e, this.w.unreadablePhotos);
    }
  }

  /** Where the walk-around starts or ends, with its picture. */
  move(which: 'start' | 'end', t: number): void {
    if (which === 'start') this.start.set(Math.min(t, Math.max(0, this.end() - 4)));
    else this.end.set(Math.max(t, Math.min(this.duration(), this.start() + 4)));
    void this.picture(which);
  }

  private async picture(which: 'start' | 'end'): Promise<void> {
    const canvas = (which === 'start' ? this.startPic() : this.endPic())?.nativeElement;
    if (!canvas || !this.reader) return;
    canvas.height = Math.round((canvas.width * this.reader.height) / Math.max(1, this.reader.width));
    await this.reader.draw(which === 'start' ? this.start() : this.end(), canvas).catch(() => undefined);
  }

  async take(): Promise<void> {
    if (!this.reader) return;
    this.error.set(null);
    this.of.set(this.count);
    this.taken.set(0);
    this.step.set('taking');
    try {
      this.show(await videoFrames(this.reader, this.start(), this.end(), this.count, (n) => this.taken.set(n)));
    } catch (e) {
      this.step.set('trim');
      this.fail(e, this.w.unreadable);
    }
  }

  private show(f: SpinFrames): void {
    this.urls().forEach((u) => URL.revokeObjectURL(u));
    this.frames.set(f);
    this.urls.set(f.blobs.map((b) => URL.createObjectURL(b)));
    this.reverse.set(false);
    this.firstSet.set(false);
    this.step.set('preview');
  }

  /** The view it's turned to now becomes the one it opens on: its pictures in the same order, starting there. */
  openHere(): void {
    const f = this.frames(), at = this.view()?.frame() ?? 0;
    if (!f) return;
    this.frames.set({ ...f, blobs: startingAt(f.blobs, at) });
    this.urls.set(startingAt(this.urls(), at));
    this.view()?.turnTo(0);
    this.firstSet.set(true);
  }

  async save(): Promise<void> {
    const f = this.frames();
    if (!f) return;
    const problem = spinProblem(f.blobs.map((b) => ({ width: f.width, height: f.height, bytes: b.size })));
    if (problem) { this.error.set(problem); return; }
    const body = new FormData();
    body.append('lotId', String(this.listing().id));
    body.append('source', f.source);
    body.append('reverse', this.reverse() ? 'true' : 'false');
    f.blobs.forEach((b, i) => body.append('frame', b, `${String(i).padStart(2, '0')}.jpg`));
    this.error.set(null);
    this.sent.set(0);
    this.step.set('saving');
    try {
      const done = await lastValueFrom(this.api.upload<{ ok: true; spin: DealerSpin & { urls: string[] } }>('/api/dealer/spins', body).pipe(
        tap((e) => { if (e.type === HttpEventType.UploadProgress && e.total) this.sent.set(Math.min(99, Math.round((e.loaded * 100) / e.total))); })));
      const spin = done.type === HttpEventType.Response ? done.body?.spin : null;
      if (!spin) throw new Error(this.w.again);
      this.sent.set(100);
      this.saved.emit({ spin, blur: this.blurOffer() !== null && this.blurIt() });
    } catch (x) {
      this.step.set('preview');
      this.error.set(errorText(x));
    }
  }

  again(): void {
    this.clear();
    this.error.set(null);
    this.step.set('choose');
  }

  private clear(): void {
    this.reader?.close();
    this.reader = null;
    this.urls().forEach((u) => URL.revokeObjectURL(u));
    this.urls.set([]);
    this.frames.set(null);
  }
}
