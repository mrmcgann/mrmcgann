import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MAKES_PAGE, makeChoices, makeProblem, makeWhat, type StoreMakeRow, type StoreMakesData } from '@/lib/dealerMakes';
import { directoryHref } from '@/lib/dealerDirectory';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

/**
 * Authorised makes (/dealer/makes; migration 111, the reference site's "Dealers by Make"): a business asks us to show a make
 * it's an authorised dealer for, and what for, with the page on the maker's website that lists it if it likes. Our team
 * checks the maker's own dealer list before it shows (on its store page, and in the dealer directory among that make's
 * dealers), and again every year. Its makes (shown, waiting, or declined or taken off with our team's why), taking one
 * back or off (asked on the page), and asking. Its owner's and managers' (its settings).
 */
@Component({
  selector: 'tb-dealer-makes-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .mk-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .mk-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .mk-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .mk-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .mk-row:last-child{border-bottom:0}
    .mk-what{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0;overflow-wrap:anywhere}
    .mk-small{height:40px;padding:0 14px;font-size:14px}
    .mk-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .mk-ask span{flex:1 1 260px;font-weight:600}
    .mk-fields{display:flex;flex-wrap:wrap;gap:14px}
    .mk-fields .field{flex:1 1 220px;min-width:0}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="mk-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (data(); as d) {
      @if (!d.store.live) { <div class="notice" data-testid="mk-not-live">{{ w.notLive }}</div> }
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="mk-said">{{ s }}</p> }
      @if (problem(); as p) { <p class="errmsg" role="alert" style="margin:0" data-testid="mk-problem">{{ p }}</p> }

      <div class="admin-card mk-card" role="region" aria-labelledby="mk-yours-h" data-testid="mk-yours">
        <h3 id="mk-yours-h">{{ w.yours }}</h3>
        @if (!d.makes.length) {
          <p class="muted" style="margin:0" data-testid="mk-none">{{ w.none }}</p>
        } @else {
          <ul class="mk-list">
            @for (m of d.makes; track m.id) {
              <li class="mk-row" [attr.data-testid]="'mk-' + m.id">
                <div class="mk-what">
                  <b>{{ what(m) }}</b>
                  <span [class.muted]="m.status !== 'approved'" [attr.data-testid]="'mk-line-' + m.id">{{ line(m) }}</span>
                  @if (m.status === 'approved' && d.store.live) {
                    <a class="blue" style="font-weight:700" [routerLink]="directory(m.slug, d.store.state)" [attr.data-testid]="'mk-see-' + m.id">{{ w.see }} ›</a>
                  }
                </div>
                @if (m.status === 'asked') {
                  <button type="button" class="btn btn-soft mk-small" [disabled]="busy()" (click)="cancel(m)" [attr.aria-label]="w.cancelLabel(what(m))"
                    [attr.data-testid]="'mk-cancel-' + m.id">{{ w.cancel }}</button>
                } @else if (m.status === 'approved' && removing() !== m.id) {
                  <button type="button" class="btn btn-soft mk-small" [disabled]="busy()" (click)="removing.set(m.id)" [attr.aria-label]="w.removeLabel(what(m))"
                    [attr.data-testid]="'mk-remove-' + m.id">{{ w.remove }}</button>
                }
                @if (removing() === m.id) {
                  <div class="mk-ask" role="alert" style="flex-basis:100%" [attr.data-testid]="'mk-remove-ask-' + m.id">
                    <span>{{ w.removeAsk(what(m)) }}</span>
                    <button type="button" class="btn btn-dark mk-small" [disabled]="busy()" (click)="remove(m)" [attr.data-testid]="'mk-remove-yes-' + m.id">{{ w.removeYes }}</button>
                    <button type="button" class="btn btn-soft mk-small" (click)="removing.set(null)" [attr.data-testid]="'mk-remove-no-' + m.id">{{ w.keep }}</button>
                  </div>
                }
              </li>
            }
          </ul>
          <span class="hint" data-testid="mk-count">{{ w.count(open(), d.max) }}</span>
        }
      </div>

      <form class="admin-card mk-card" (submit)="ask($event)" novalidate role="region" aria-labelledby="mk-add-h" data-testid="mk-add">
        <h3 id="mk-add-h">{{ w.add }}</h3>
        <div class="mk-fields">
          <label class="field"><span>{{ w.category }}</span>
            <select class="input" [value]="category()" (change)="pickCategory($any($event.target).value)" data-testid="mk-category">
              <option value="">{{ w.pick }}</option>
              @for (g of choices; track g.key) { <option [value]="g.key" [selected]="category() === g.key">{{ g.label }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ w.make }}</span>
            <select class="input" [disabled]="!category()" (change)="make.set($any($event.target).value)" data-testid="mk-make">
              <option value="" [selected]="!make()">{{ w.pick }}</option>
              @for (m of makes(); track m) { <option [value]="m" [selected]="make() === m">{{ m }}</option> }
            </select>
          </label>
        </div>
        <label class="field" style="max-width:560px"><span>{{ w.link }}</span>
          <input class="input" type="url" inputmode="url" autocomplete="off" maxlength="200" placeholder="https://" [value]="link()" (input)="link.set($any($event.target).value)"
            data-testid="mk-link" />
          <span class="hint">{{ w.linkHint }}</span>
        </label>
        <div><button class="btn btn-dark" [disabled]="busy()" data-testid="mk-ask">{{ busy() ? w.asking : w.ask }}</button></div>
        @if (error(); as e) { <span class="errmsg" role="alert" data-testid="mk-error">{{ e }}</span> }
        <p class="hint" style="margin:0" data-testid="mk-rules">{{ w.rules }}</p>
      </form>
    } @else {
      <p class="muted">{{ w.loading }}</p>
    }
  `,
})
export class DealerMakesPage {
  private readonly api = inject(Api);
  readonly w = MAKES_PAGE;
  readonly choices = makeChoices();
  readonly data = signal<StoreMakesData | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly category = signal('');
  readonly make = signal('');
  readonly link = signal('');
  readonly removing = signal<number | null>(null);
  /** what was wrong with an ask (beside it), and with anything else (at the top) */
  readonly error = signal<string | null>(null);
  readonly problem = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** the makes our list has for what's chosen */
  readonly makes = computed(() => this.choices.find((g) => g.key === this.category())?.makes ?? []);
  /** how many are shown or waiting */
  readonly open = computed(() => (this.data()?.makes ?? []).filter((m) => m.status === 'asked' || m.status === 'approved').length);

  constructor() {
    afterNextRender(() => void this.load());
  }

  what(m: StoreMakeRow): string {
    return makeWhat(m.make, m.category);
  }

  /** where it's up to: shown (and when we checked it), waiting, declined or taken off (with our team's why) */
  line(m: StoreMakeRow): string {
    if (m.status === 'approved') return this.w.shown(teamDay(m.checked_at ?? m.asked_at));
    if (m.status === 'asked') return this.w.waiting(teamDay(m.asked_at), m.by);
    const day = teamDay(m.ended_at ?? m.asked_at);
    if (m.status === 'declined') return this.w.declined(day, m.why ?? '');
    return m.ours ? this.w.removedByUs(day, m.why ?? '') : this.w.removed(day);
  }

  /** the make's dealers in the store's state, in the directory */
  directory(slug: string, state: string | null): string {
    return directoryHref({ make: slug, state });
  }

  pickCategory(key: string): void {
    this.category.set(key);
    // a make our list hasn't for this goes
    if (!this.makes().includes(this.make())) this.make.set('');
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<StoreMakesData>('/api/dealer/makes')));
    } catch {
      this.failed.set(true);
    }
  }

  private async send(body: { op: 'ask' | 'cancel' | 'remove'; id?: number; category?: string; make?: string; link?: string }, said: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.problem.set(null);
    this.said.set(null);
    try {
      this.data.set(await firstValueFrom(this.api.post<StoreMakesData>('/api/dealer/makes', body)));
      this.said.set(said);
      return true;
    } catch (x) {
      (body.op === 'ask' ? this.error : this.problem).set(errorText(x));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async ask(e: Event): Promise<void> {
    e.preventDefault();
    const f = { category: this.category(), make: this.make(), link: this.link().trim() };
    const wrong = makeProblem(f);
    if (wrong) {
      this.said.set(null);
      this.error.set(wrong);
      return;
    }
    if (await this.send({ op: 'ask', ...f }, this.w.asked(makeWhat(f.make, f.category)))) {
      this.make.set('');
      this.link.set('');
    }
  }

  async cancel(m: StoreMakeRow): Promise<void> {
    await this.send({ op: 'cancel', id: m.id }, this.w.cancelled);
  }

  async remove(m: StoreMakeRow): Promise<void> {
    if (await this.send({ op: 'remove', id: m.id }, this.w.removedNote(this.what(m)))) this.removing.set(null);
  }
}
