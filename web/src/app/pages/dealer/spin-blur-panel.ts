import { HttpEventType } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom, lastValueFrom, tap } from 'rxjs';
import { BLUR_PAGE, type Found } from '@/lib/spinBlur';
import type { SpinListing } from '@/lib/spins';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { SpinView } from '../../shared/spin-view';
import { SpinBlurError, SpinBlurer, type BlurSource } from './spin-blur';

type Step = 'loading' | 'finding' | 'blurring' | 'preview' | 'saving' | 'failed';

/** The blurred pictures as the API kept them. */
export interface BlurSaved { blur_key: string; urls: string[] }

/**
 * Blurring a spin's background (migration 144), on the dealer dashboard: its pictures got, where what's listed is found
 * (Google Cloud Vision, through the API), each picture blurred round it here on the device, a look at it (with the
 * pictures as they were, to compare), then the blurred pictures sent, kept beside the spin's own.
 */
@Component({
  selector: 'tb-spin-blur',
  imports: [SpinView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sb{display:flex;flex-direction:column;gap:16px;min-width:0}
    .sb h3{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .sb-view{max-width:760px;border-radius:18px;overflow:hidden}
    .sb-bar{height:8px;border-radius:4px;background:var(--panel2);overflow:hidden;max-width:480px}
    .sb-bar i{display:block;height:100%;background:var(--blue)}
    .sb-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  `,
  template: `
    <div class="admin-card dl-card sb" role="region" [attr.aria-label]="w.title(listing().title)" data-testid="spin-blur">
      <h3>{{ w.title(listing().title) }}</h3>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.how }}</p>
      @switch (step()) {
        @case ('loading') {
          <p class="muted" role="status" style="margin:0" data-testid="blur-loading">{{ w.loading(done(), of()) }}</p>
          <div class="sb-bar" aria-hidden="true"><i [style.width.%]="pct()"></i></div>
        }
        @case ('finding') { <p class="muted" role="status" style="margin:0" data-testid="blur-finding">{{ w.finding }}</p> }
        @case ('blurring') {
          <p class="muted" role="status" style="margin:0" data-testid="blur-blurring">{{ w.blurring(done(), of()) }}</p>
          <div class="sb-bar" aria-hidden="true"><i [style.width.%]="pct()"></i></div>
        }
        @case ('failed') {
          <div class="sb-row"><button type="button" class="btn btn-dark" (click)="start()" data-testid="blur-again">{{ w.again }}</button></div>
        }
        @default {
          <p class="muted" style="margin:0">{{ w.preview }}</p>
          <div class="sb-view">
            <tb-spin-view [urls]="plain() ? plainUrls() : blurredUrls()" [reverse]="reverse()" [title]="listing().title" [width]="width()" [height]="height()" />
          </div>
          <label class="sb-row"><input type="checkbox" [checked]="plain()" (change)="plain.set($any($event.target).checked)" style="width:20px;height:20px" data-testid="blur-plain" /><span>{{ w.plain }}</span></label>
          @if (step() === 'saving') {
            <p class="muted" role="status" style="margin:0" data-testid="blur-saving">{{ w.saving(sent()) }}</p>
            <div class="sb-bar" aria-hidden="true"><i [style.width.%]="sent()"></i></div>
          } @else {
            <div class="sb-row"><button type="button" class="btn btn-dark" (click)="save()" data-testid="blur-save">{{ w.save }}</button></div>
          }
        }
      }
      @if (error(); as e) { <span class="errmsg" role="alert" data-testid="blur-error">{{ e }}</span> }
      @if (step() !== 'saving') { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="cancelled.emit()" data-testid="blur-cancel">{{ w.cancel }}</button> }
    </div>
  `,
})
export class SpinBlurPanel {
  readonly listing = input.required<SpinListing>();
  /** the spin's pictures as they are: the maker's own, or their addresses */
  readonly sources = input.required<BlurSource[]>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  readonly reverse = input(false);
  readonly saved = output<BlurSaved>();
  readonly cancelled = output<void>();
  readonly w = BLUR_PAGE;
  readonly step = signal<Step>('loading');
  readonly error = signal<string | null>(null);
  readonly done = signal(0);
  readonly of = signal(0);
  readonly sent = signal(0);
  readonly plain = signal(false);
  readonly blurredUrls = signal<string[]>([]);
  readonly plainUrls = signal<string[]>([]);
  readonly pct = computed(() => (this.of() ? Math.round((this.done() * 100) / this.of()) : 0));
  private readonly api = inject(Api);
  private readonly steps = inject(SpinBlurer);
  private blurred: Blob[] = [];

  constructor() {
    afterNextRender(() => void this.start());
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  private clear(): void {
    [...this.blurredUrls(), ...this.plainUrls()].forEach((u) => URL.revokeObjectURL(u));
    this.blurredUrls.set([]);
    this.plainUrls.set([]);
    this.blurred = [];
  }

  /** Gets the pictures, finds what's listed, and blurs round it. */
  async start(): Promise<void> {
    this.clear();
    this.error.set(null);
    const sources = this.sources();
    this.of.set(sources.length);
    this.done.set(0);
    this.step.set('loading');
    try {
      const files = await this.steps.files(sources, (n) => this.done.set(n));
      this.step.set('finding');
      const { picks, copies } = await this.steps.copies(files);
      const form = new FormData();
      form.append('lotId', String(this.listing().id));
      copies.forEach((c, i) => form.append('picture', c, `${String(i).padStart(2, '0')}.jpg`));
      const answer = await firstValueFrom(this.api.post<{ found: Found[][] }>('/api/dealer/spins/find', form));
      const boxes = this.steps.boxes(answer.found ?? [], picks, files.length);
      this.done.set(0);
      this.step.set('blurring');
      this.blurred = await this.steps.blur(files, boxes, this.width(), this.height(), (n) => this.done.set(n));
      this.blurredUrls.set(this.blurred.map((b) => URL.createObjectURL(b)));
      this.plainUrls.set(files.map((b) => URL.createObjectURL(b)));
      this.plain.set(false);
      this.step.set('preview');
    } catch (e) {
      this.step.set('failed');
      this.error.set(e instanceof SpinBlurError ? this.w[e.why] : errorText(e));
    }
  }

  async save(): Promise<void> {
    if (!this.blurred.length) return;
    const body = new FormData();
    body.append('lotId', String(this.listing().id));
    this.blurred.forEach((b, i) => body.append('frame', b, `${String(i).padStart(2, '0')}.jpg`));
    this.error.set(null);
    this.sent.set(0);
    this.step.set('saving');
    try {
      const done = await lastValueFrom(this.api.upload<BlurSaved>('/api/dealer/spins/blur', body).pipe(
        tap((e) => { if (e.type === HttpEventType.UploadProgress && e.total) this.sent.set(Math.min(99, Math.round((e.loaded * 100) / e.total))); })));
      const answer = done.type === HttpEventType.Response ? done.body : null;
      if (!answer?.blur_key) throw new Error(this.w.again);
      this.sent.set(100);
      this.saved.emit(answer);
    } catch (x) {
      this.step.set('preview');
      this.error.set(errorText(x));
    }
  }
}
