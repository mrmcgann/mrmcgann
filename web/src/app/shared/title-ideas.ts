import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, input, model, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { KIND_ART } from '@/lib/listItem';
import { LIST_WORDS } from '@/lib/sellWords';
import type { CategoryIdea, TitleReading } from '@/lib/titleCategory';
import { CAT } from '@/lib/vehicles';
import { Api } from '../core/api';
import { CarArt } from './car-art';

/** What a title says, and which title it was: the categories offered for it, and its year, make and model. */
export type TitleSays = TitleReading & { title: string };

/** How long after the last letter the title is read, and how much of one there has to be. */
const WAIT = 350;
const LEAST = 3;

/**
 * "What are you selling?" (register section 105), the way the reference site's app starts a listing: its title, and up to
 * three categories it could go in, asked for as the seller types (POST /api/listings/category; the title isn't kept).
 * The seller always chooses: nothing here is picked for them, and the whole list of categories is under it whatever this
 * says, or if it can't answer. A title it knows nothing about says so.
 */
@Component({
  selector: 'tb-title-ideas',
  imports: [CarArt],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:block}
    /* (inside the part that's read out, which has to be there before there's anything in it) */
    .ti-in{margin:18px 0 0}
    .ti-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:12px}
    .ti-idea{display:flex;align-items:center;gap:14px;min-width:0;padding:8px 16px 8px 8px;border:0;border-radius:22px;background:var(--panel);color:var(--ink);text-align:left;font:inherit;
      cursor:pointer;outline:3px solid transparent;outline-offset:2px;transition:outline-color .15s ease}
    .ti-idea[aria-pressed="true"]{outline-color:var(--ink)}
    .ti-idea:focus-visible{outline-color:var(--blue)}
    .ti-idea .stage{display:block;flex:none;width:104px;aspect-ratio:1.5;border-radius:16px}
    .ti-w{display:flex;flex-direction:column;gap:2px;min-width:0;line-height:1.25}
    .ti-w b{font-size:16px}
    @media (prefers-reduced-motion:reduce){.ti-idea{transition:none}}
  `,
  template: `
    <label class="field"><span>{{ w.title }}</span>
      <input class="input" type="text" [value]="title()" maxlength="80" (input)="type($any($event.target).value)" (keydown.enter)="now($event)" [placeholder]="w.whatExample"
        autocomplete="off" enterkeyhint="done" data-testid="li-title-first" />
      <span class="hint">{{ w.whatHint }}</span>
    </label>
    <div aria-live="polite">
      @if (says(); as s) {
        @if (ideas().length) {
          <div class="field ti-in"><span id="ti-said">{{ w.ideas }}</span>
            <div class="ti-list" role="group" aria-labelledby="ti-said">
              @for (x of ideas(); track x.category) {
                <button type="button" class="ti-idea" [attr.aria-pressed]="category() === x.category" (click)="picked.emit(x)" [attr.data-testid]="'li-idea-' + x.category">
                  <span [class]="'stage bg-' + x.backdrop"><tb-car-art [type]="x.art" /></span>
                  <span class="ti-w"><b>{{ x.label }}&nbsp;</b>@if (x.kindName) { <span class="muted">{{ x.kindName }}</span> }</span>
                </button>
              }
            </div>
          </div>
        } @else if (!category()) {
          <p class="hint ti-in" data-testid="li-ideas-none">{{ w.ideasNone }}</p>
        }
      }
    </div>
  `,
})
export class TitleIdeas {
  private readonly api = inject(Api);
  readonly title = input.required<string>();
  /** the category chosen, however it was */
  readonly category = input.required<string>();
  /** what the title says (kept by the page, so coming back a step shows the same) */
  readonly says = model<TitleSays | null>(null);
  readonly typed = output<string>();
  readonly picked = output<CategoryIdea>();

  readonly w = LIST_WORDS;
  readonly ideas = computed(() => (this.says()?.ideas ?? []).map((x) => {
    const c = CAT[x.category];
    return { ...x, label: c.label, backdrop: c.backdrop, art: KIND_ART[x.kind] ?? c.silhouette, kindName: c.kinds.find(([k]) => k === x.kind)?.[1] ?? '' };
  }));
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asked = 0;

  constructor() {
    // an answer that comes once they've moved on is dropped
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.asked = -1; });
    // a draft that has its title already
    afterNextRender(() => { const title = this.title().trim(); if (!this.says() && title.length >= LEAST) void this.read(title); });
  }

  type(v: string) {
    this.typed.emit(v);
    clearTimeout(this.timer);
    this.asked++;
    const title = v.trim();
    if (title.length < LEAST) { this.says.set(null); return; }
    this.timer = setTimeout(() => void this.read(title), WAIT);
  }

  /** Enter: read it now. */
  now(e: Event) {
    e.preventDefault();
    clearTimeout(this.timer);
    const title = this.title().trim();
    if (title.length >= LEAST) void this.read(title);
  }

  /** What the title says now, read first if it hasn't been (Next pressed straight after typing); null if it can't be. */
  async current(): Promise<TitleSays | null> {
    clearTimeout(this.timer);
    const title = this.title().trim();
    if (title.length >= LEAST && this.says()?.title !== title) await this.read(title);
    const says = this.says();
    return says?.title === title ? says : null;
  }

  /** Only the latest title's answer is shown, and an answer that didn't come changes nothing. */
  private async read(title: string) {
    const ask = ++this.asked;
    try {
      const said = await firstValueFrom(this.api.post<TitleReading>('/api/listings/category', { title }));
      if (ask === this.asked) this.says.set({ ...said, title });
    } catch {
      // the list of categories is right there
    }
  }
}
