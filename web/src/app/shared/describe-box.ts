import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DESCRIBE_LIMITS, DESCRIBE_SAID, DESCRIBE_WORDS, describeProblem, describeTagsFor, type DescribeGroup } from '@/lib/describe';
import type { ListingForm } from '@/lib/listItem';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/**
 * "Write it for me" under List an item's description (register section 92), the way the reference site's AI description
 * tool works: the seller picks what's true about it (its condition, its history, what it's good for: the category's own),
 * adds anything else buyers should know, and Claude writes a description from that and the listing's details (POST
 * /api/listings/describe). The draft is shown for them to check, then used (in place of what they'd written, said first)
 * or written again; nothing is kept. Shown only while it's switched on (GET /api/app/config's describe), and only once
 * it's asked for: the button opens the panel in place.
 */
@Component({
  selector: 'tb-describe-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .db { display: flex; flex-direction: column; gap: 14px; padding: 18px; border-radius: 20px; background: var(--panel); }
    .db fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .db legend { font-weight: 700; padding: 0; margin-bottom: 4px; }
    .db legend .muted { font-weight: 400; }
    .db .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .db .btn { height: 44px; }
    .db .draft { padding: 14px 16px; border-radius: 14px; background: #FFFFFF; white-space: pre-wrap; line-height: 1.6; }
    .db .small { font-size: 13px; }
    /* the panel's own grey: what's in it stands out in white */
    .db .chips button:not([aria-pressed="true"]), .db .input { background: #FFFFFF; }
  `],
  template: `
    @if (ready()) {
      @if (!open()) {
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-soft" style="height:40px" (click)="start()" data-testid="describe-open">{{ w.open }}</button>
          @if (used()) { <span class="muted" role="status" data-testid="describe-used">{{ w.used }}</span> }
        </div>
      } @else {
        <section class="db" aria-labelledby="describe-title" data-testid="describe-box">
          <div style="display:flex;flex-direction:column;gap:4px">
            <b id="describe-title">{{ w.title }}</b>
            <span class="muted">{{ w.lede }}</span>
          </div>
          @if (draft(); as d) {
            <div style="display:flex;flex-direction:column;gap:8px">
              <span>{{ w.draft }}</span>
              <div class="draft" data-testid="describe-draft">{{ d }}</div>
              <div class="notice" data-testid="describe-check">{{ w.check }}</div>
              @if (written()) { <span class="muted small" data-testid="describe-replace-note">{{ w.replaceNote }}</span> }
              <div class="row">
                <button type="button" class="btn btn-blue" (click)="take(d)" data-testid="describe-use">{{ written() ? w.replace : w.use }}</button>
                <button type="button" class="btn btn-white" [disabled]="busy()" (click)="write()" data-testid="describe-again">{{ busy() ? w.writing : w.again }}</button>
                <button type="button" class="linkbtn" (click)="close()" data-testid="describe-close">{{ w.close }}</button>
              </div>
            </div>
          } @else {
            @for (g of groups(); track g.key) {
              <fieldset [attr.data-testid]="'describe-group-' + g.key">
                <legend>{{ g.label }} <span class="muted">({{ g.one ? w.pickOne : w.pickAny }})</span></legend>
                <div class="chips" role="group" [attr.aria-label]="g.label">
                  @for (t of g.tags; track t.key) {
                    <button type="button" [attr.aria-pressed]="picked().has(t.key)" [disabled]="busy() || !canPick(g, t.key)"
                      (click)="pick(g, t.key)" [attr.data-testid]="'describe-tag-' + t.key">{{ t.label }}</button>
                  }
                </div>
              </fieldset>
            }
            <label class="field"><span>{{ w.notes }}</span>
              <textarea class="input" [value]="notes()" [attr.maxlength]="max.notes" (input)="notes.set($any($event.target).value)" style="min-height:90px" data-testid="describe-notes"></textarea>
              <span class="hint">{{ w.notesHint }} {{ notes().length }}/{{ max.notes }}</span>
            </label>
            @if (written()) { <span class="muted small" data-testid="describe-uses-yours">{{ w.usesYours }}</span> }
            <div class="row">
              <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="write()" data-testid="describe-write">{{ busy() ? w.writing : w.write }}</button>
              <button type="button" class="linkbtn" (click)="close()" data-testid="describe-close">{{ w.close }}</button>
            </div>
          }
          @if (err()) { <div class="notice bad" role="alert" data-testid="describe-error">{{ err() }}</div> }
          <p class="muted small" style="margin:0" data-testid="describe-privacy">{{ w.privacy }} <a href="/privacy" target="_blank" rel="noopener" class="blue">{{ w.privacyLink }}</a></p>
        </section>
      }
    }
  `,
})
export class DescribeBox {
  private readonly api = inject(Api);
  /** the listing as the form has it now */
  readonly form = input.required<ListingForm>();
  /** the description to put in place of what's there */
  readonly use = output<string>();

  readonly w = DESCRIBE_WORDS;
  readonly max = DESCRIBE_LIMITS;
  /** whether it's switched on (the browser asks once; hidden until it knows) */
  readonly ready = signal(false);
  readonly open = signal(false);
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly notes = signal('');
  readonly busy = signal(false);
  readonly draft = signal<string | null>(null);
  readonly err = signal<string | null>(null);
  readonly used = signal(false);
  readonly groups = computed<DescribeGroup[]>(() => describeTagsFor(this.form().category));
  /** what's picked that this category offers (a pick from another category stays out of it) */
  readonly keys = computed(() => {
    const offered = new Set(this.groups().flatMap((g) => g.tags.map((t) => t.key)));
    return [...this.picked()].filter((k) => offered.has(k));
  });
  readonly full = computed(() => this.keys().length >= DESCRIBE_LIMITS.tags);
  /** whether there's a description already: what's written goes with it, and using a draft replaces it */
  readonly written = computed(() => this.form().description.trim().length > 0);

  constructor() {
    afterNextRender(() => {
      firstValueFrom(this.api.extra<{ describe?: boolean }>('/api/app/config')).then((c) => this.ready.set(c?.describe === true), () => this.ready.set(false));
    });
  }

  start() {
    this.used.set(false);
    this.err.set(null);
    this.draft.set(null);
    this.open.set(true);
  }

  close() {
    this.open.set(false);
    this.draft.set(null);
    this.err.set(null);
  }

  /** whether it can be picked now: up to 8, or in place of the condition picked already */
  canPick(g: DescribeGroup, key: string): boolean {
    const p = this.picked();
    return p.has(key) || !this.full() || (!!g.one && g.tags.some((t) => p.has(t.key)));
  }

  /** a condition is one at most: picking another takes the first one's place */
  pick(g: DescribeGroup, key: string) {
    const next = new Set(this.picked());
    if (next.has(key)) next.delete(key);
    else {
      if (g.one) for (const t of g.tags) next.delete(t.key);
      next.add(key);
    }
    this.picked.set(next);
    this.err.set(null);
  }

  async write() {
    const f = this.form();
    const problem = describeProblem(f, this.keys(), this.notes());
    if (problem) {
      this.err.set(DESCRIBE_SAID[problem]);
      return;
    }
    this.busy.set(true);
    this.err.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ description: string }>('/api/listings/describe', { form: f, tags: this.keys(), notes: this.notes() }));
      this.draft.set(r.description);
    } catch (e) {
      this.err.set(errorText(e, DESCRIBE_SAID.failed));
    } finally {
      this.busy.set(false);
    }
  }

  take(d: string) {
    this.use.emit(d);
    this.close();
    this.used.set(true);
  }
}
