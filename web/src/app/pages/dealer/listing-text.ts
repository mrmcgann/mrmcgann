import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LISTING_TEXT_MAX, LISTING_TEXT_PAGE, type ListingText } from '@/lib/dealerWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

/**
 * Listing text (/dealer/listing-text; migration 86, as the reference site's dealers set theirs in the dealer tool): the business's
 * standard subtitle, shown on each of its listings that doesn't have its own, and its standard text, at the end of every
 * listing's description, with a preview of how a listing shows them. Saved together; store_listing_text_save() checks both
 * by a listing's own rules, in its words. Its owner's and managers' (the settings).
 */
@Component({
  selector: 'tb-dealer-listing-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .lt-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .lt-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .lt-count{font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums;align-self:flex-end}
    .lt-preview{display:flex;flex-direction:column;gap:10px;padding:18px 20px;border-radius:18px;background:var(--panel);max-width:72ch;min-width:0}
    .lt-preview .t{font-size:19px;font-weight:800;letter-spacing:-0.01em}
    .lt-preview .s{font-size:15px;color:var(--ink2);overflow-wrap:anywhere}
    .lt-preview .d{font-size:15px;color:var(--muted);margin:0}
    .lt-preview .x{white-space:pre-line;overflow-wrap:anywhere;font-size:15px;line-height:1.55;margin:0;padding-top:12px;border-top:1px solid var(--line)}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="lt-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!data()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @if (!data()!.store.live) { <div class="notice" data-testid="lt-not-live">{{ w.notLive }}</div> }
      <form (submit)="save($event)" novalidate style="display:flex;flex-direction:column;gap:28px">
        <div class="admin-card lt-card" role="region" aria-label="Listing text" data-testid="lt-words">
          <label class="field"><span>{{ w.subtitle }}</span>
            <input class="input" [attr.maxlength]="max.subtitle" [value]="subtitle()" (input)="subtitle.set($any($event.target).value); saved.set(false)" data-testid="lt-subtitle" />
            <span class="hint">{{ w.subtitleHint }}</span>
            <span class="lt-count" aria-live="polite">{{ w.count(subtitle().length, max.subtitle) }}</span>
          </label>
          @if (own()) { <span class="muted" style="font-size:15px" data-testid="lt-own">{{ own() }}</span> }
          <label class="field"><span>{{ w.text }}</span>
            <textarea class="input" [attr.maxlength]="max.text" style="min-height:160px" [value]="text()" (input)="text.set($any($event.target).value); saved.set(false)" data-testid="lt-text"></textarea>
            <span class="hint">{{ w.textHint }}</span>
            <span class="lt-count" aria-live="polite">{{ w.count(text().length, max.text) }}</span>
          </label>
          <p class="hint" style="margin:0;max-width:72ch" data-testid="lt-rules">{{ w.rules }}</p>
        </div>
        <div class="admin-card lt-card" role="region" aria-labelledby="lt-preview-h" data-testid="lt-preview">
          <h3 id="lt-preview-h">{{ w.preview }}</h3>
          <div class="lt-preview">
            <span class="t">{{ w.previewTitle }}</span>
            @if (subtitleShown()) { <span class="s" data-testid="lt-preview-subtitle">{{ subtitleShown() }}</span> }
            <p class="d">{{ w.previewDesc }}</p>
            @if (textShown()) { <p class="x" data-testid="lt-preview-text">{{ textShown() }}</p> }
          </div>
        </div>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:48px" [disabled]="saving()" data-testid="lt-save">{{ saving() ? w.saving : w.save }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="lt-error">{{ e }}</span> }
          @if (saved()) { <span class="notice ok" role="status" style="margin:0" data-testid="lt-saved">{{ w.saved }}</span> }
        </div>
      </form>
    }
  `,
})
export class DealerListingTextPage {
  private readonly api = inject(Api);
  readonly w = LISTING_TEXT_PAGE;
  readonly max = LISTING_TEXT_MAX;
  readonly data = signal<ListingText | null>(null);
  readonly failed = signal(false);
  readonly subtitle = signal('');
  readonly text = signal('');
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);
  /** as the server keeps them: one line, spaces tidied; the text without blank lines piled up */
  readonly subtitleShown = computed(() => this.subtitle().replace(/\s+/g, ' ').trim());
  readonly textShown = computed(() => this.text().replace(/\r/g, '').trim().replace(/\n{3,}/g, '\n\n'));
  readonly own = computed(() => {
    const d = this.data();
    return d ? this.w.own(d.own_subtitles, d.listings) : '';
  });

  constructor() {
    afterNextRender(() => void this.load());
  }

  private fill(d: ListingText): void {
    this.data.set(d);
    this.subtitle.set(d.subtitle ?? '');
    this.text.set(d.text ?? '');
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.fill(await firstValueFrom(this.api.get<ListingText>('/api/dealer/listing-text')));
    } catch {
      this.failed.set(true);
    }
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    this.saving.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      this.fill(await firstValueFrom(this.api.post<ListingText>('/api/dealer/listing-text', { subtitle: this.subtitle(), text: this.text() })));
      this.saved.set(true);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }
}
