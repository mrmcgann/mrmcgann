import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ARTICLE_LIMITS, fillArticle } from '@/lib/articles';
import { ARTICLES_ADMIN, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { StaffAction } from '../../shared/staff-action';

/** A publisher whose pieces we have written permission to show (article_feeds, migration 168). */
export interface ArticleFeed {
  id: number; name: string; site: string; address: string; section: string; auto: boolean; running: boolean; agreement: string; read_at: string | null; problem: string | null;
  ended_at: string | null; ended_why: string | null; live: number; waiting: number;
}
interface Form { id: number | null; name: string; site: string; address: string; section: string; auto: boolean; running: boolean; agreement: string }
const BLANK: Form = { id: null, name: '', site: '', address: '', section: 'auto', auto: false, running: true, agreement: '' };

/**
 * The publishers in Reviews & advice: each one's written permission (who gave it, when and what for: none is read without
 * it), how their pieces go up, what's gone wrong with their feed, and ending it, which deletes everything of theirs.
 */
@Component({
  selector: 'tb-article-feeds',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .af{display:flex;flex-direction:column;gap:14px}
    .af h2{margin:0;font-size:22px;font-weight:800}
    .af-one{display:flex;flex-direction:column;gap:8px;padding:16px 0;border-top:1px solid var(--line)}
    .af-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
    .af-tick{display:flex;gap:10px;align-items:flex-start}
    .af-tick input{width:20px;height:20px;flex-shrink:0;margin:2px 0 0}
  `,
  template: `
    <div class="admin-card af" data-testid="article-feeds">
      <h2>{{ w.feeds }}</h2>
      <p class="muted" style="margin:0;max-width:760px">{{ w.feedsLede }}</p>
      @for (x of feeds(); track x.id) {
        <div class="af-one" [attr.data-testid]="'feed-' + x.id">
          <span class="af-row"><b style="font-size:18px">{{ x.name }}</b><span class="status-pill" [style.background]="x.running ? 'var(--mint)' : 'var(--panel)'">{{ x.running ? w.feedOn : w.feedOff }}</span><span class="muted">{{ fill(w.feedCounts, { live: x.live, waiting: x.waiting }) }}</span></span>
          <span class="hint" style="margin:0">{{ x.read_at ? fill(w.feedReadAt, { when: when(x.read_at) }) : w.feedNever }} · {{ x.auto ? w.feedAuto : w.feedWaits }}</span>
          <span class="hint" style="margin:0;overflow-wrap:anywhere">{{ x.agreement }}</span>
          @if (x.problem) { <div class="notice bad" [attr.data-testid]="'feed-problem-' + x.id">{{ x.problem }}</div> }
          @if (x.ended_at) { <span class="hint" style="margin:0">{{ fill(w.feedEnded, { when: when(x.ended_at), why: x.ended_why ?? '' }) }}</span> }
          <span class="af-row">
            <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="edit(x)" [attr.data-testid]="'feed-change-' + x.id">{{ w.feedChange }}</button>
            @if (x.running) { <tb-staff-action action="article-feed-read" [payload]="{ id: x.id }" [label]="w.feedRead" tone="soft" [testid]="'feed-read-' + x.id" (done)="did($event)" /> }
            @if (!x.ended_at) { <tb-staff-action action="article-feed-end" [payload]="{ id: x.id }" [label]="w.feedEnd" [confirmText]="w.feedEndAsk" [field]="{ name: 'why', placeholder: w.feedEndWhy }" tone="bad" [testid]="'feed-end-' + x.id" (done)="did($event)" /> }
          </span>
        </div>
      } @empty { <p class="muted" style="margin:0">{{ w.feedsNone }}</p> }
      @if (said(); as s) { <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="feed-said">{{ s.text }}</div> }
      @if (f(); as x) {
        <form class="af" (submit)="save($event)" data-testid="feed-form">
          <div class="grid2">
            <label class="field"><span>{{ w.feedFields.name }}</span><input class="input" [value]="x.name" [attr.maxlength]="lim.nameMax" (input)="set('name', $any($event.target).value)" data-testid="feed-name" /></label>
            <label class="field"><span>{{ w.feedFields.site }}</span><input class="input" [value]="x.site" placeholder="https://" (input)="set('site', $any($event.target).value)" data-testid="feed-site" /></label>
            <label class="field"><span>{{ w.feedFields.address }}</span><input class="input" [value]="x.address" placeholder="https://" (input)="set('address', $any($event.target).value)" data-testid="feed-address" /></label>
            <label class="field"><span>{{ w.feedFields.section }}</span><select class="input" (change)="set('section', $any($event.target).value)" data-testid="feed-section">@for (s of w.feedSections; track s[0]) { <option [value]="s[0]" [selected]="s[0] === x.section">{{ s[1] }}</option> }</select></label>
          </div>
          <label class="field"><span>{{ w.feedFields.agreement }}</span><textarea class="input" [value]="x.agreement" [attr.maxlength]="lim.agreementMax" style="min-height:90px" (input)="set('agreement', $any($event.target).value)" data-testid="feed-agreement"></textarea></label>
          <label class="af-tick"><input type="checkbox" [checked]="x.running" (change)="set('running', $any($event.target).checked)" data-testid="feed-running" /><span>{{ w.feedRunning }}</span></label>
          <label class="af-tick"><input type="checkbox" [checked]="x.auto" (change)="set('auto', $any($event.target).checked)" data-testid="feed-auto" /><span>{{ w.feedAutoTick }}</span></label>
          <span class="af-row"><button type="submit" class="btn btn-dark" [disabled]="busy()" data-testid="feed-save">{{ busy() ? w.saving : w.feedSave }}</button><button type="button" class="linkbtn" (click)="f.set(null)">{{ w.feedCancel }}</button></span>
        </form>
      } @else { <button type="button" class="btn btn-soft" style="align-self:flex-start" (click)="f.set(blank())" data-testid="feed-add">{{ w.feedAdd }}</button> }
    </div>
  `,
})
export class ArticleFeeds {
  private readonly api = inject(Api);
  readonly feeds = input.required<ArticleFeed[]>();
  /** something changed: the page asks for its data again */
  readonly changed = output<void>();
  readonly w = ARTICLES_ADMIN;
  readonly lim = ARTICLE_LIMITS;
  readonly fill = fillArticle;
  readonly when = staffWhen;
  readonly f = signal<Form | null>(null);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);

  blank(): Form { return { ...BLANK }; }
  edit(x: ArticleFeed): void { this.said.set(null); this.f.set({ id: x.id, name: x.name, site: x.site, address: x.address, section: x.section, auto: x.auto, running: x.running, agreement: x.agreement }); }
  set<K extends keyof Form>(k: K, v: Form[K]): void { this.f.update((x) => (x ? { ...x, [k]: v } : x)); }
  async save(e: Event): Promise<void> {
    e.preventDefault();
    const { id, ...feed } = this.f()!;
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ note: string }>('/api/admin/article-feed-save', { feed: { ...(id ? { id } : {}), ...feed } }));
      this.f.set(null);
      this.said.set({ ok: true, text: d.note });
      this.changed.emit();
    } catch (err) {
      this.said.set({ ok: false, text: errorText(err, 'That didn’t save. Try again.') });
    } finally {
      this.busy.set(false);
    }
  }
  did(answer: unknown): void {
    const d = answer as { note?: string; problem?: string | null };
    this.said.set(d.note ? { ok: !d.problem, text: d.note } : null);
    this.changed.emit();
  }
}
