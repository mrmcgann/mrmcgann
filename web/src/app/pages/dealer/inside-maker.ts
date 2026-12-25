import { HttpEventType } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { lastValueFrom, tap } from 'rxjs';
import { INSIDES_PAGE, INSIDE_LIMITS, INSIDE_WORDS, type DealerInside } from '@/lib/insides';
import type { SpinListing } from '@/lib/spins';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { InsideView } from '../../shared/inside-view';
import { InsideError, insidePictures, type InsidePictures } from './inside-frames';

type Step = 'choose' | 'reading' | 'preview' | 'saving';

/**
 * Adding a listing's 360° photo of the inside (migration 136), Dealer 360°'s interior spin: the photo a 360° camera's app
 * saved, got ready on the device (InsidePictures), looked round and turned to face the front ("Start facing this way"),
 * then sent, with how far the sending has got.
 */
@Component({
  selector: 'tb-inside-maker',
  imports: [InsideView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .im{display:flex;flex-direction:column;gap:18px;min-width:0}
    .im h3{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .im-how{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:var(--ink2);max-width:72ch}
    .im-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .im-row label input{position:absolute;width:1px;height:1px;opacity:0}
    .im-row label:focus-within{outline:3px solid var(--blue);outline-offset:2px}
    .im-view{max-width:760px;border-radius:18px;overflow:hidden}
    .im-bar{height:8px;border-radius:4px;background:var(--panel2);overflow:hidden;max-width:480px}
    .im-bar i{display:block;height:100%;background:var(--blue)}
  `,
  template: `
    <div class="admin-card dl-card im" role="region" [attr.aria-label]="w.makerTitle(listing().title)" data-testid="inside-maker">
      <h3>{{ w.makerTitle(listing().title) }}</h3>
      @switch (step()) {
        @case ('choose') {
          <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          <div style="display:flex;flex-direction:column;gap:8px"><b>{{ w.howTitle }}</b><ol class="im-how">@for (h of w.how; track h) { <li>{{ h }}</li> }</ol></div>
          <div class="im-row">
            <label class="btn btn-dark" style="position:relative">{{ w.choose }}
              <input type="file" accept="image/jpeg" (change)="pick($any($event.target).files)" data-testid="inside-file" />
            </label>
          </div>
        }
        @case ('reading') { <p class="muted" role="status" style="margin:0" data-testid="inside-reading">{{ w.reading }}</p> }
        @default {
          <p class="muted" style="margin:0">{{ w.preview }}</p>
          <div class="im-view">
            <tb-inside-view [large]="largeUrl()" [small]="smallUrl()" [heading]="heading()" [title]="listing().title" [still]="true" (turned)="facing.set($event)" />
          </div>
          @if (step() === 'saving') {
            <p class="muted" role="status" style="margin:0" data-testid="inside-saving">{{ w.saving(sent()) }}</p>
            <div class="im-bar" aria-hidden="true"><i [style.width.%]="sent()"></i></div>
          } @else {
            <div class="im-row">
              <button type="button" class="btn btn-soft" (click)="startHere()" data-testid="inside-start-here">{{ w.startHere }}</button>
              @if (started()) { <span class="muted" role="status" data-testid="inside-start-set">{{ w.startSet }}</span> }
            </div>
            <div class="im-row">
              <button type="button" class="btn btn-dark" (click)="save()" data-testid="inside-save">{{ w.save }}</button>
              <button type="button" class="btn btn-soft" (click)="again()" data-testid="inside-again">{{ w.another }}</button>
            </div>
          }
        }
      }
      @if (error(); as e) { <span class="errmsg" role="alert" data-testid="inside-error">{{ e }}</span> }
      @if (step() !== 'saving') { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="cancelled.emit()" data-testid="inside-cancel">{{ w.cancel }}</button> }
    </div>
  `,
})
export class InsideMaker {
  readonly listing = input.required<SpinListing>();
  readonly saved = output<DealerInside>();
  readonly cancelled = output<void>();
  readonly w = INSIDES_PAGE;
  readonly step = signal<Step>('choose');
  readonly error = signal<string | null>(null);
  readonly pictures = signal<InsidePictures | null>(null);
  readonly largeUrl = signal('');
  readonly smallUrl = signal('');
  /** where it starts facing (degrees round from the photo's middle), and where it's turned to now */
  readonly heading = signal(0);
  readonly facing = signal(0);
  readonly started = signal(false);
  readonly sent = signal(0);
  private readonly api = inject(Api);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  async pick(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.clear();
    this.error.set(null);
    this.step.set('reading');
    try {
      const p = await insidePictures(file);
      this.pictures.set(p);
      this.largeUrl.set(URL.createObjectURL(p.large));
      this.smallUrl.set(URL.createObjectURL(p.small));
      this.heading.set(0);
      this.facing.set(0);
      this.started.set(false);
      this.step.set('preview');
    } catch (e) {
      this.step.set('choose');
      this.error.set(this.w[e instanceof InsideError ? e.why : 'unreadable']);
    }
  }

  /** Where it's turned to now becomes where it starts. */
  startHere(): void {
    this.heading.set(this.facing());
    this.started.set(true);
  }

  async save(): Promise<void> {
    const p = this.pictures();
    if (!p) return;
    if (p.large.size > INSIDE_LIMITS.largeBytes || p.small.size > INSIDE_LIMITS.smallBytes) { this.error.set(INSIDE_WORDS.tooBig); return; }
    const body = new FormData();
    body.append('lotId', String(this.listing().id));
    body.append('heading', String(this.heading()));
    body.append('large', p.large, 'large.jpg');
    body.append('small', p.small, 'small.jpg');
    this.error.set(null);
    this.sent.set(0);
    this.step.set('saving');
    try {
      const done = await lastValueFrom(this.api.upload<{ ok: true; inside: DealerInside }>('/api/dealer/spins/inside', body).pipe(
        tap((e) => { if (e.type === HttpEventType.UploadProgress && e.total) this.sent.set(Math.min(99, Math.round((e.loaded * 100) / e.total))); })));
      const inside = done.type === HttpEventType.Response ? done.body?.inside : null;
      if (!inside) throw new Error(INSIDE_WORDS.notKept);
      this.sent.set(100);
      this.saved.emit(inside);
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
    for (const u of [this.largeUrl(), this.smallUrl()]) if (u) URL.revokeObjectURL(u);
    this.largeUrl.set('');
    this.smallUrl.set('');
    this.pictures.set(null);
  }
}
