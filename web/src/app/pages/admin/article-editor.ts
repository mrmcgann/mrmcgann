import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  ARTICLE_LIMITS, ARTICLE_MONEY, ARTICLE_SECTIONS, ARTICLE_TOPICS, articleHref, fillArticle, isAdvice, readMinutes, type ArticleBlock, type ArticleMoney, type ArticlePicture, type ArticleSectionKey,
} from '@/lib/articles';
import { ARTICLES_ADMIN, staffDay, staffWhen } from '@/lib/staffWords';
import { makesFor, modelsFor } from '@/lib/vehicles';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Staff } from '../../core/staff';
import { ArticleBody } from '../../shared/article-body';
import { StaffAction } from '../../shared/staff-action';

/** One as our team works on it (article_staff_doc(), migration 168). */
export interface StaffArticle {
  id: number; slug: string; section: ArticleSectionKey; topic: string | null; title: string; standfirst: string | null; source?: string | null; body?: ArticleBlock[]; words: number;
  author: string | null; author_role: string | null; picture: ArticlePicture | null; picture_path?: string | null; make: string | null; model: string | null; year: number | null;
  money: ArticleMoney | null; money_by: string | null; flagged: boolean; driven: boolean; status: 'draft' | 'live' | 'down'; published_at: string | null; changed_at: string | null; checked_on: string | null;
  down_why: string | null; original: string | null; feed: number | null; publisher: string | null; made_at: string; edited_at: string | null; edited_by: string | null; due: boolean;
}
interface Form {
  section: ArticleSectionKey | ''; topic: string; title: string; standfirst: string; source: string; author: string; author_role: string; make: string; model: string; year: string;
  money: ArticleMoney | ''; money_by: string; driven: boolean; checked_on: string; picture: { path: string; url: string; w?: number; h?: number; alt: string; credit: string } | null;
}
const BLANK: Form = { section: '', topic: '', title: '', standfirst: '', source: '', author: '', author_role: '', make: '', model: '', year: '', money: '', money_by: '', driven: false, checked_on: '', picture: null };
const formOf = (a: StaffArticle): Form => ({
  section: a.section, topic: a.topic ?? '', title: a.title, standfirst: a.standfirst ?? '', source: a.source ?? '', author: a.author ?? '', author_role: a.author_role ?? '', make: a.make ?? '', model: a.model ?? '',
  year: a.year ? String(a.year) : '', money: a.money ?? '', money_by: a.money_by ?? '', driven: a.driven, checked_on: a.checked_on ?? '',
  picture: a.picture && a.picture_path ? { path: a.picture_path, url: a.picture.url, w: a.picture.w, h: a.picture.h, alt: a.picture.alt ?? '', credit: a.picture.credit ?? '' } : null,
});

/**
 * Writing a piece for Reviews & advice, or looking over a publisher's: what it says in plain typing (a "#" for a heading, a
 * "-" for a list; the API reads it into blocks, and shows how it will look as it's typed), its picture, what it's about, and
 * whether anyone paid for it. Nobody reads it until one of us puts it up. A publisher's words are theirs: only where it
 * goes, what it's about and who paid for it can be changed.
 */
@Component({
  selector: 'tb-article-editor',
  imports: [ArticleBody, StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:contents}
    .ae{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:24px;align-items:start}
    .ae-form,.ae-look{display:flex;flex-direction:column;gap:16px;min-width:0}
    .ae h2{margin:0;font-size:22px;font-weight:800}
    .ae-src{min-height:420px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;line-height:1.55}
    .ae-how{font-size:14px}
    .ae-how dl{margin:10px 0 0;display:grid;grid-template-columns:minmax(0,auto) minmax(0,1fr);gap:6px 14px}
    .ae-how dt{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
    .ae-how dd{margin:0;color:var(--ink2)}
    .ae-pic{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}
    .ae-pic img{width:180px;height:auto;border-radius:16px;display:block}
    .ae-money{display:flex;flex-direction:column;gap:8px;border:0;margin:0;padding:0}
    .ae-money legend{font-weight:700;padding:0;margin-bottom:6px}
    .ae-tick{display:flex;gap:10px;align-items:flex-start}
    .ae-tick input{width:20px;height:20px;flex-shrink:0;margin:2px 0 0}
    .ae-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
  `,
  template: `
    <div class="ae">
      <div class="ae-form admin-card">
        @if (a(); as x) {
          <span class="ae-bar">
            <span class="status-pill" [style.background]="x.status === 'live' ? 'var(--mint)' : x.status === 'down' ? 'var(--coral)' : 'var(--sun)'" data-testid="article-status">{{ w.status[x.status] }}</span>
            @if (x.due) { <span class="status-pill" style="background:var(--sun)" data-testid="article-due">{{ w.due }}</span> }
            @if (x.status === 'live') { <a class="blue" [href]="at(x)" target="_blank" style="font-weight:700">{{ w.open }} ›</a> }
          </span>
          <span class="hint" style="margin:0">{{ history(x) }}</span>
          @if (x.down_why) { <div class="notice" data-testid="article-down-why">{{ fill(w.downBecause, { why: x.down_why }) }}</div> }
          @if (x.due) { <div class="notice">{{ w.dueNote }}</div> }
          @if (x.flagged && !x.money) { <div class="notice bad" data-testid="article-flagged">{{ w.flagged }}</div> }
        }
        @if (theirs()) {
          <div class="noticebar" data-testid="article-theirs"><b>{{ f().title }}</b><span>{{ fill(w.theirs, { publisher: a()!.publisher ?? '' }) }} @if (a()!.original; as o) { <a class="blue" [href]="o" target="_blank" rel="noopener noreferrer" style="font-weight:700">{{ w.original }} ›</a> }</span></div>
        } @else {
          <label class="field"><span>{{ w.titleField }}</span><input class="input" [value]="f().title" [attr.maxlength]="lim.titleMax" (input)="set('title', $any($event.target).value)" data-testid="article-form-title" /></label>
          <label class="field"><span>{{ w.standfirst }}</span><textarea class="input" [value]="f().standfirst" [attr.maxlength]="lim.standfirstMax" style="min-height:84px" (input)="set('standfirst', $any($event.target).value)" data-testid="article-form-standfirst"></textarea><span class="hint">{{ w.standfirstHint }}</span></label>
        }
        <div class="grid2">
          <label class="field"><span>{{ w.section }}</span>
            <select class="input" (change)="section($any($event.target).value)" data-testid="article-form-section"><option value="" [selected]="!f().section">{{ w.choose }}</option>@for (s of sections; track s.key) { <option [value]="s.key" [selected]="s.key === f().section">{{ s.title }}</option> }</select>
          </label>
          @if (topics().length) {
            <label class="field"><span>{{ w.topic }}</span>
              <select class="input" (change)="set('topic', $any($event.target).value)" data-testid="article-form-topic"><option value="" [selected]="!f().topic">{{ w.choose }}</option>@for (t of topics(); track t[0]) { <option [value]="t[0]" [selected]="t[0] === f().topic">{{ t[1] }}</option> }</select>
            </label>
          }
        </div>
        @if (!theirs()) {
          <div class="grid2">
            <label class="field"><span>{{ w.author }}</span><input class="input" [value]="f().author" [attr.maxlength]="lim.authorMax" (input)="set('author', $any($event.target).value)" data-testid="article-form-author" /><span class="hint">{{ w.authorHint }}</span></label>
            <label class="field"><span>{{ w.role }}</span><input class="input" [value]="f().author_role" [attr.maxlength]="lim.roleMax" (input)="set('author_role', $any($event.target).value)" data-testid="article-form-role" /><span class="hint">{{ w.roleHint }}</span></label>
          </div>
          <div class="field"><span>{{ w.picture }}</span>
            @if (f().picture; as p) {
              <div class="ae-pic">
                <img [src]="p.url" alt="" />
                <div style="flex:1 1 220px;display:flex;flex-direction:column;gap:10px;min-width:0">
                  <label class="field"><span>{{ w.pictureAlt }}</span><input class="input" [value]="p.alt" maxlength="300" (input)="pic('alt', $any($event.target).value)" data-testid="article-form-alt" /></label>
                  <label class="field"><span>{{ w.pictureCredit }}</span><input class="input" [value]="p.credit" maxlength="120" (input)="pic('credit', $any($event.target).value)" data-testid="article-form-credit" /></label>
                  <button type="button" class="linkbtn" style="align-self:flex-start" (click)="set('picture', null)">{{ w.pictureOff }}</button>
                </div>
              </div>
            } @else { <span class="hint" style="margin:0">{{ w.pictureNone }}</span> }
            <label class="btn btn-soft" style="align-self:flex-start;height:44px">{{ uploading() === 'picture' ? w.uploading : f().picture ? w.pictureChange : w.pictureAdd }}<input type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="upload($event, 'picture')" data-testid="article-form-picture" /></label>
          </div>
          <label class="field"><span>{{ w.source }}</span><textarea #src class="input ae-src" [value]="f().source" [attr.maxlength]="lim.sourceMax" spellcheck="true" (input)="set('source', $any($event.target).value)" data-testid="article-form-source"></textarea></label>
          <span class="ae-bar">
            <label class="btn btn-soft" style="height:44px">{{ uploading() === 'body' ? w.uploading : w.insert }}<input type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="upload($event, 'body')" data-testid="article-form-insert" /></label>
            <span class="hint" style="margin:0;flex:1 1 200px">{{ w.insertNote }}</span>
          </span>
          <details class="ae-how"><summary style="font-weight:700;cursor:pointer">{{ w.how }}</summary><dl>@for (r of w.howRows; track r[0]) { <dt>{{ r[0] }}</dt><dd>{{ r[1] }}</dd> }</dl></details>
        }
        @if (!advice()) {
          <div class="field"><span>{{ w.car }}</span>
            <div class="grid3">
              <label class="field"><span>{{ w.make }}</span><input class="input" list="ae-makes" maxlength="40" [value]="f().make" (input)="set('make', $any($event.target).value)" data-testid="article-form-make" /></label>
              <label class="field"><span>{{ w.model }}</span><input class="input" list="ae-models" maxlength="60" [value]="f().model" (input)="set('model', $any($event.target).value)" data-testid="article-form-model" /></label>
              <label class="field"><span>{{ w.year }}</span><input class="input" inputmode="numeric" maxlength="4" [value]="f().year" (input)="set('year', $any($event.target).value)" data-testid="article-form-year" /></label>
            </div>
            <span class="hint">{{ w.carHint }}</span>
            <datalist id="ae-makes">@for (m of makes; track m) { <option [value]="m"></option> }</datalist>
            <datalist id="ae-models">@for (m of models(); track m) { <option [value]="m"></option> }</datalist>
          </div>
        }
        <fieldset class="ae-money">
          <legend>{{ w.money }}</legend>
          @for (m of money; track m[0]) { <label class="ae-tick"><input type="radio" name="ae-money" [checked]="f().money === m[0]" (change)="set('money', m[0])" [attr.data-testid]="'article-form-money-' + m[0]" /><span>{{ m[1] }}</span></label> }
          <span class="hint" style="margin:0">{{ w.moneyWhy }}</span>
          @if (f().money === 'lent' || f().money === 'paid') { <label class="field"><span>{{ w.moneyBy[f().money] }}</span><input class="input" maxlength="80" [value]="f().money_by" (input)="set('money_by', $any($event.target).value)" data-testid="article-form-money-by" /></label> }
        </fieldset>
        @if (!theirs() && f().section === 'reviews') { <label class="ae-tick"><input type="checkbox" [checked]="f().driven" (change)="set('driven', $any($event.target).checked)" data-testid="article-form-driven" /><span>{{ w.driven }}</span></label> }
        @if (!theirs() && advice()) { <label class="field"><span>{{ w.checkedOn }}</span><input class="input" type="date" style="max-width:220px" [value]="f().checked_on" (input)="set('checked_on', $any($event.target).value)" data-testid="article-form-checked" /><span class="hint">{{ w.checkedHint }}</span></label> }

        @if (said(); as s) { <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="article-said">{{ s.text }}</div> }
        <span class="ae-bar">
          <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="save()" data-testid="article-save">{{ busy() ? w.saving : w.save }}</button>
          @if (dirty()) { <span class="hint" style="margin:0" data-testid="article-unsaved">{{ w.unsaved }}</span> }
        </span>
        @if (a(); as x) {
          @if (!dirty()) {
            <span class="ae-bar">
              @if (x.status !== 'live') { <tb-staff-action action="article-do" [payload]="{ id: x.id, do: 'publish' }" [label]="w.publish" [confirmText]="w.publishAsk" tone="blue" testid="article-publish" (done)="did($event)" /> }
              @if (x.status === 'live') { <tb-staff-action action="article-do" [payload]="{ id: x.id, do: 'down' }" [label]="w.down" [field]="{ name: 'why', placeholder: w.downWhy }" tone="soft" testid="article-down" (done)="did($event)" /> }
              @if (x.status === 'live' && advice()) { <tb-staff-action action="article-do" [payload]="{ id: x.id, do: 'checked' }" [label]="w.checked" [confirmText]="w.checkedAsk" tone="soft" testid="article-checked" (done)="did($event)" /> }
              @if (!x.published_at && !x.feed) { <tb-staff-action action="article-do" [payload]="{ id: x.id, do: 'delete' }" [label]="w.remove" [confirmText]="w.removeAsk" tone="bad" testid="article-delete" (done)="did($event)" /> }
            </span>
          }
        }
      </div>
      <div class="ae-look">
        <h2>{{ w.preview }}</h2>
        @if (problems().length) { <div class="notice bad" role="alert" data-testid="article-problems"><b>{{ w.fixFirst }}</b>@for (p of problems(); track p) { <div>{{ p }}</div> }</div> }
        @if (look().length) {
          <span class="hint" style="margin:0" data-testid="article-words">{{ counted() }}</span>
          <div class="admin-card" style="min-width:0"><tb-article-body [body]="look()" [paid]="f().money === 'paid'" /></div>
        } @else { <p class="muted" style="margin:0">{{ w.previewNone }}</p> }
      </div>
    </div>
  `,
})
export class ArticleEditor {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  /** the one to change, or null to write something new */
  readonly article = input.required<StaffArticle | null>();
  /** it was saved, put up, taken down, checked or deleted (null): the page shows it as it is now */
  readonly changed = output<StaffArticle | null>();
  readonly w = ARTICLES_ADMIN;
  readonly lim = ARTICLE_LIMITS;
  readonly sections = ARTICLE_SECTIONS;
  readonly money = ARTICLE_MONEY;
  readonly makes = makesFor('cars');
  readonly fill = fillArticle;
  readonly at = articleHref;
  private readonly src = viewChild<ElementRef<HTMLTextAreaElement>>('src');

  /** as it was last saved */
  readonly a = signal<StaffArticle | null>(null);
  readonly f = signal<Form>({ ...BLANK });
  private readonly was = signal<Form>({ ...BLANK });
  readonly dirty = computed(() => JSON.stringify(this.f()) !== JSON.stringify(this.was()));
  readonly theirs = computed(() => !!this.a()?.feed);
  readonly advice = computed(() => isAdvice(this.f().section));
  readonly topics = computed(() => ARTICLE_TOPICS[this.f().section as ArticleSectionKey] ?? []);
  readonly models = computed(() => modelsFor(this.f().make, 'cars'));
  readonly busy = signal(false);
  readonly uploading = signal<'picture' | 'body' | null>(null);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  /** what's typed, as it will look: asked for a moment after the last letter, only the latest answer kept */
  readonly look = signal<ArticleBlock[]>([]);
  readonly problems = signal<string[]>([]);
  private readonly words = signal(0);
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly counted = computed(() => fillArticle(ARTICLES_ADMIN.words, { n: this.words().toLocaleString('en-AU'), m: readMinutes(this.words()) }));

  constructor() {
    effect(() => { const x = this.article(); untracked(() => this.show(x)); });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  private show(x: StaffArticle | null): void {
    const form = x ? formOf(x) : { ...BLANK };
    this.a.set(x);
    this.f.set(form);
    this.was.set(form);
    this.look.set(x?.body ?? []);
    this.words.set(x?.words ?? 0);
    this.problems.set([]);
  }
  set<K extends keyof Form>(k: K, v: Form[K]): void {
    this.f.update((x) => ({ ...x, [k]: v }));
    if (k === 'source') this.lookSoon();
  }
  pic(k: 'alt' | 'credit', v: string): void { this.f.update((x) => (x.picture ? { ...x, picture: { ...x.picture, [k]: v } } : x)); }
  section(k: string): void { this.f.update((x) => ({ ...x, section: k as Form['section'], topic: '', ...(isAdvice(k) ? { make: '', model: '', year: '' } : {}) })); }
  history(x: StaffArticle): string {
    const bits = [x.publisher && fillArticle(this.w.from, { publisher: x.publisher }), x.status === 'live' && x.published_at ? fillArticle(this.w.up, { when: staffDay(x.published_at) }) : fillArticle(this.w.made, { when: staffDay(x.made_at) }),
      x.edited_at && x.edited_by ? fillArticle(this.w.edited, { who: x.edited_by, when: staffWhen(x.edited_at) }) : null];
    return bits.filter(Boolean).join(' · ');
  }

  private lookSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.preview(), 500);
  }
  private async preview(): Promise<void> {
    const mine = ++this.asked;
    try {
      const d = await firstValueFrom(this.api.post<{ preview: { body: ArticleBlock[]; words: number; problems: string[] } }>('/api/admin/article-preview', { source: this.f().source }));
      if (mine !== this.asked) return;
      this.look.set(d.preview.body);
      this.words.set(d.preview.words);
      this.problems.set(d.preview.problems);
    } catch { /* the preview stays as it was: saving says what's wrong */ }
  }

  /** A picture, kept by the API (drawn afresh there, so nothing's left in it of where or when it was taken): the piece's own, or put in where the cursor is. */
  async upload(e: Event, where: 'picture' | 'body'): Promise<void> {
    const el = e.target as HTMLInputElement, file = el.files?.[0];
    el.value = '';
    if (!file) return;
    this.said.set(null);
    this.uploading.set(where);
    try {
      const fd = new FormData();
      fd.set('file', file);
      const d = await firstValueFrom(this.api.post<{ path: string; url: string; w: number; h: number }>('/api/admin/article-picture', fd));
      if (where === 'picture') this.set('picture', { path: d.path, url: d.url, w: d.w, h: d.h, alt: '', credit: '' });
      else {
        const box = this.src()?.nativeElement, source = this.f().source, at = box?.selectionStart ?? source.length;
        const before = source.slice(0, at).replace(/\n*$/, ''), line = `![](articles/${d.path} "")`;
        this.set('source', `${before}${before ? '\n\n' : ''}${line}\n\n${source.slice(at).replace(/^\n*/, '')}`);
        // the cursor between the square brackets, ready for what it shows
        const cursor = before.length + (before ? 2 : 0) + 2;
        setTimeout(() => { box?.focus(); box?.setSelectionRange(cursor, cursor); });
      }
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err, 'That picture didn’t upload. Try again.') });
    } finally {
      this.uploading.set(null);
    }
  }

  async save(): Promise<void> {
    const f = this.f(), id = this.a()?.id;
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ article: StaffArticle; note: string }>('/api/admin/article-save', { article: {
        ...(id ? { id } : {}), ...f, topic: f.topic || null, year: f.year || null, money: f.money || null, checked_on: f.checked_on || null,
        picture: f.picture ? { path: f.picture.path, w: f.picture.w, h: f.picture.h, alt: f.picture.alt, credit: f.picture.credit } : null,
      } }));
      this.show(d.article);
      this.said.set({ ok: true, text: d.note });
      this.changed.emit(d.article);
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, 'That didn’t save. Try again.') });
    } finally {
      this.busy.set(false);
    }
  }
  /** what a button did */
  did(answer: unknown): void {
    const d = answer as { article?: StaffArticle; deleted?: number; note?: string };
    if (d.deleted) { this.changed.emit(null); return; }
    if (d.article) { this.show(d.article); this.changed.emit(d.article); }
    this.said.set(d.note ? { ok: true, text: d.note } : null);
  }
}
