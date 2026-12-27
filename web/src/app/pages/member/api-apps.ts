import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  API_ACCESS, API_PAGE, apiAppForm, apiAppProblem, apiAppReview, apiAppStatus, apiCallbacks,
  type ApiAccess, type ApiApp, type ApiAppForm, type ApiGrant, type MyApi,
} from '@/lib/publicApi';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';

type Ask = { kind: 'stop' | 'secret' | 'delete'; id: number } | null;

/**
 * API applications (/account/api; migration 140, the way the reference site's account pages lists API applications): the software
 * a business member has let use their account (each stopped here, asked on the page), and the applications their
 * business has registered with our API: registered with the API terms agreed, its client secret shown once, changed (a
 * change our team checks again says so), a new secret, deleted. Only business members register or allow applications.
 */
@Component({
  selector: 'tb-api-apps',
  imports: [NgTemplateOutlet, RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .aa{display:flex;flex-direction:column;gap:22px;min-width:0}
    .aa-card{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}
    .aa-card h2{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .aa-card h3{font-size:17px;font-weight:800;margin:0}
    .aa-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .aa-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:14px 0;border-bottom:1px solid var(--line)}
    .aa-row:last-child{border-bottom:0}
    .aa-who{display:flex;flex-direction:column;gap:3px;flex:1 1 280px;min-width:0}
    .aa-acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    .aa-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .aa-ask span{flex:1 1 260px;font-weight:600}
    .aa-small{height:40px;padding:0 14px;font-size:14px}
    .aa-app{display:flex;flex-direction:column;gap:10px;padding:16px 0;border-bottom:1px solid var(--line)}
    .aa-app:last-child{border-bottom:0}
    .aa-state{display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:999px;background:var(--panel);font-size:13px;font-weight:700}
    .aa-state.approved{background:var(--mint)}
    .aa-state.off{background:var(--coral)}
    .aa-key{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    .aa-key b{flex:0 0 110px}
    .aa-code{flex:1 1 260px;display:block;padding:10px 14px;border-radius:12px;background:var(--panel);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere;min-width:0}
    .aa-made{border:2px solid var(--blue)}
    .aa-form{display:flex;flex-direction:column;gap:14px;max-width:640px}
    .aa-agree{display:flex;gap:10px;align-items:flex-start;font-size:15px}
    .aa-agree input{margin-top:4px;width:18px;height:18px;flex:none}
    .aa-backs{margin:0;padding-left:18px;font-size:14px;display:flex;flex-direction:column;gap:2px}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="api" [profile]="session.me()?.profile ?? null" />
        <div class="aa" data-testid="api-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="api-said">{{ s }}</p> }
          @if (error(); as e) { <p class="errmsg" role="alert" style="margin:0" data-testid="api-error">{{ e }}</p> }
          @if (failed()) {
            <div class="empty" data-testid="api-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            @let d = data()!;
            @if (made(); as m) {
              <div class="admin-card aa-card aa-made" role="region" aria-labelledby="aa-made-h" data-testid="api-made">
                <h2 id="aa-made-h">{{ m.name }}</h2>
                <div class="aa-key"><b>{{ w.clientId }}</b><code class="aa-code" data-testid="api-made-id">{{ m.client_id }}</code>
                  <button type="button" class="btn btn-soft aa-small" (click)="copy('id', m.client_id)" data-testid="api-copy-id">{{ copied() === 'id' ? w.copied : w.copy }}</button></div>
                <div class="aa-key"><b>{{ w.secret }}</b><code class="aa-code" data-testid="api-made-secret">{{ m.secret }}</code>
                  <button type="button" class="btn btn-soft aa-small" (click)="copy('secret', m.secret)" data-testid="api-copy-secret">{{ copied() === 'secret' ? w.copied : w.copy }}</button></div>
                <p class="notice" style="margin:0">{{ w.secretShown }}</p>
                <div><button type="button" class="btn btn-dark" (click)="made.set(null)" data-testid="api-made-done">{{ w.done }}</button></div>
              </div>
            }

            <div class="admin-card aa-card" role="region" aria-labelledby="aa-allowed-h" data-testid="api-allowed">
              <h2 id="aa-allowed-h">{{ w.allowedTitle }}</h2>
              @if (!d.grants.length) {
                <p class="muted" style="margin:0" data-testid="api-allowed-none">{{ w.allowedNone }}</p>
              } @else {
                <ul class="aa-list">
                  @for (g of d.grants; track g.id) {
                    <li class="aa-row" [attr.data-testid]="'api-grant-' + g.id">
                      <div class="aa-who">
                        <b>{{ g.app }}</b>
                        <span class="muted">{{ grantLine(g) }}</span>
                        <span class="hint">{{ usedLine(g) }}</span>
                        @if (!g.working) { <span class="hint" style="font-weight:700" [attr.data-testid]="'api-grant-off-' + g.id">{{ w.notWorking }}</span> }
                      </div>
                      <button type="button" class="btn btn-soft aa-small" [disabled]="busy()" (click)="ask.set({ kind: 'stop', id: g.id })" [attr.data-testid]="'api-stop-' + g.id">{{ w.stop }}</button>
                    </li>
                    @if (ask()?.kind === 'stop' && ask()?.id === g.id) {
                      <li class="aa-ask" role="alert" data-testid="api-stop-ask">
                        <span>{{ w.stopAsk(g.app) }}</span>
                        <button type="button" class="btn btn-dark aa-small" [disabled]="busy()" (click)="stop(g)" data-testid="api-stop-yes">{{ w.stopYes }}</button>
                        <button type="button" class="btn btn-soft aa-small" (click)="ask.set(null)">{{ w.keep }}</button>
                      </li>
                    }
                  }
                </ul>
              }
              <p class="hint" style="margin:0">{{ w.stopsWhen }}</p>
            </div>

            <div class="admin-card aa-card" role="region" aria-labelledby="aa-yours-h" data-testid="api-yours">
              <h2 id="aa-yours-h">{{ w.yoursTitle }}</h2>
              @if (!d.business) {
                <p style="margin:0" data-testid="api-personal">{{ w.personal }}</p>
                <a class="blue" routerLink="/account" fragment="business" style="font-weight:700">{{ w.switchLink }} ›</a>
              } @else {
                <p class="muted" style="margin:0;max-width:72ch">{{ w.yoursLede }}</p>
                @for (a of d.apps; track a.id) {
                  <div class="aa-app" [attr.data-testid]="'api-app-' + a.id">
                    <h3>{{ a.name }}</h3>
                    <span class="aa-state" [class.approved]="a.status === 'approved'" [class.off]="a.status === 'declined' || a.status === 'suspended'" [attr.data-testid]="'api-app-status-' + a.id">{{ status(a) }}</span>
                    @if (a.note) { <p class="notice" style="margin:0" [attr.data-testid]="'api-app-note-' + a.id">{{ w.ourNote(a.note) }}</p> }
                    @if (a.status === 'waiting') { <p class="hint" style="margin:0">{{ a.approved ? w.changedNote : w.waitingNote }}</p> }
                    <p style="margin:0">{{ a.purpose }}</p>
                    <span class="muted">{{ accessName(a.access) }} · <a class="blue" [href]="a.website" target="_blank" rel="noopener noreferrer nofollow">{{ a.website }}</a></span>
                    <div class="aa-key"><b>{{ w.clientId }}</b><code class="aa-code">{{ a.client_id }}</code></div>
                    <div class="aa-key"><b>{{ w.secret }}</b><span class="muted">{{ w.secretHint(a.secret_hint) }}</span></div>
                    <div><b style="font-size:14px">{{ w.callbacksTitle }}</b><ul class="aa-backs">@for (c of a.callbacks; track c) { <li>{{ c }}</li> }</ul></div>
                    <span class="hint">{{ w.members(a.members) }}</span>
                    @if (editing() === a.id) {
                      <ng-container *ngTemplateOutlet="formTpl" />
                    } @else if (a.status !== 'suspended') {
                      <div class="aa-acts">
                        <button type="button" class="btn btn-soft aa-small" [disabled]="busy()" (click)="edit(a)" [attr.data-testid]="'api-edit-' + a.id">{{ w.edit }}</button>
                        <button type="button" class="btn btn-soft aa-small" [disabled]="busy()" (click)="ask.set({ kind: 'secret', id: a.id })" [attr.data-testid]="'api-secret-' + a.id">{{ w.newSecret }}</button>
                        <button type="button" class="btn btn-soft aa-small" [disabled]="busy()" (click)="ask.set({ kind: 'delete', id: a.id })" [attr.data-testid]="'api-delete-' + a.id">{{ w.delete }}</button>
                      </div>
                    }
                    @if (ask()?.kind === 'secret' && ask()?.id === a.id) {
                      <div class="aa-ask" role="alert" data-testid="api-secret-ask">
                        <span>{{ w.newSecretAsk }}</span>
                        <button type="button" class="btn btn-dark aa-small" [disabled]="busy()" (click)="newSecret(a)" data-testid="api-secret-yes">{{ w.newSecretYes }}</button>
                        <button type="button" class="btn btn-soft aa-small" (click)="ask.set(null)">{{ w.keep }}</button>
                      </div>
                    }
                    @if (ask()?.kind === 'delete' && ask()?.id === a.id) {
                      <div class="aa-ask" role="alert" data-testid="api-delete-ask">
                        <span>{{ w.deleteAsk(a.name) }}</span>
                        <button type="button" class="btn btn-dark aa-small" [disabled]="busy()" (click)="remove(a)" data-testid="api-delete-yes">{{ w.deleteYes }}</button>
                        <button type="button" class="btn btn-soft aa-small" (click)="ask.set(null)">{{ w.keep }}</button>
                      </div>
                    }
                  </div>
                }
                @if (editing() === 'new') {
                  <ng-container *ngTemplateOutlet="formTpl" />
                } @else if (d.can_register) {
                  <div><button type="button" class="btn btn-dark" (click)="start()" data-testid="api-register">{{ w.register }}</button></div>
                } @else {
                  <p class="muted" style="margin:0" data-testid="api-limit">{{ w.limit }}</p>
                }
              }
              <div class="aa-acts">
                <a class="blue" routerLink="/developers" style="font-weight:700" data-testid="api-docs">{{ w.docs }} ›</a>
                <a class="blue" routerLink="/api-terms" style="font-weight:700">{{ w.terms }} ›</a>
              </div>
            </div>
          }
        </div>
      </div>
    </div>

    <ng-template #formTpl>
      <form class="aa-form" (submit)="save($event)" novalidate data-testid="api-form">
        @for (k of textKeys; track k) {
          <label class="field"><span>{{ w.fields[k][0] }}</span>
            @if (k === 'purpose' || k === 'callbacks') {
              <textarea class="input" [rows]="k === 'purpose' ? 5 : 3" [value]="form()[k]" (input)="set(k, $any($event.target).value)" [attr.data-testid]="'api-f-' + k"></textarea>
            } @else {
              <input class="input" [type]="k === 'contact' ? 'email' : k === 'website' ? 'url' : 'text'" autocomplete="off" [value]="form()[k]" (input)="set(k, $any($event.target).value)" [attr.data-testid]="'api-f-' + k" />
            }
            <span class="hint">{{ w.fields[k][1] }}</span>
          </label>
        }
        <div class="choice" role="radiogroup" [attr.aria-label]="w.fields.access[0]" data-testid="api-f-access">
          <b>{{ w.fields.access[0] }}</b>
          @for (x of accesses; track x) {
            <label [class.on]="form().access === x">
              <input type="radio" name="api-access" [checked]="form().access === x" (change)="set('access', x)" [attr.data-testid]="'api-access-' + x" />
              <span><b>{{ accessName(x) }}</b><span class="muted">{{ accessWhat(x) }}</span></span>
            </label>
          }
        </div>
        @if (needTerms()) {
          @if (editing() !== 'new') { <p class="hint" style="margin:0">{{ w.agreeAgain }}</p> }
          <label class="aa-agree">
            <input type="checkbox" [checked]="form().terms" (change)="setTerms($any($event.target).checked)" data-testid="api-f-agree" />
            <span>{{ w.agree }} <a class="blue" routerLink="/api-terms" target="_blank">{{ w.terms }}</a></span>
          </label>
        }
        <div class="aa-acts">
          <button class="btn btn-dark" [disabled]="busy()" data-testid="api-save">{{ editing() === 'new' ? w.save : w.saveChanges }}</button>
          <button type="button" class="btn btn-soft" (click)="editing.set(null)">{{ w.cancel }}</button>
        </div>
        @if (formError(); as e) { <span class="errmsg" role="alert" data-testid="api-form-error">{{ e }}</span> }
      </form>
    </ng-template>
  `,
})
export class ApiAppsPage {
  private readonly api = inject(Api);
  readonly session = inject(Session);
  readonly w = API_PAGE;
  readonly accesses: ApiAccess[] = ['read', 'write'];
  readonly textKeys = ['name', 'purpose', 'website', 'contact', 'callbacks'] as const;
  readonly data = signal<MyApi | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly ask = signal<Ask>(null);
  /** the application being registered ('new') or changed (its id) */
  readonly editing = signal<number | 'new' | null>(null);
  readonly form = signal<ApiAppForm>(apiAppForm(null));
  /** just registered, or a new secret: shown once, until they say they've copied it */
  readonly made = signal<{ name: string; client_id: string; secret: string } | null>(null);
  readonly copied = signal<'id' | 'secret' | null>(null);
  /** the API terms: for a new one, or a change our team checks again */
  readonly needTerms = computed(() => {
    const e = this.editing();
    if (e === 'new') return true;
    const a = this.data()?.apps.find((x) => x.id === e);
    return !!a && apiAppReview(a, this.form());
  });

  constructor() {
    privatePage(API_PAGE.title);
    afterNextRender(async () => {
      if (!(await this.session.member('/account/api'))) return;
      await this.load();
    });
  }

  status(a: ApiApp): string { return apiAppStatus(a.status, a.approved); }

  accessName(x: ApiAccess): string { return API_ACCESS[x].name; }

  accessWhat(x: ApiAccess): string { return API_ACCESS[x].what; }

  grantLine(g: ApiGrant): string { return [g.business, this.accessName(g.access)].filter(Boolean).join(' · '); }

  usedLine(g: ApiGrant): string { return `${this.w.allowedOn(teamDay(g.granted_at))}, ${g.used_at ? this.w.usedOn(teamDay(g.used_at)) : this.w.notUsed}.`; }

  set(k: keyof Omit<ApiAppForm, 'terms'>, value: string): void { this.form.update((f) => ({ ...f, [k]: value })); }

  setTerms(on: boolean): void { this.form.update((f) => ({ ...f, terms: on })); }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<MyApi>('/api/account/api')));
    } catch {
      this.failed.set(true);
    }
  }

  start(): void {
    this.form.set(apiAppForm(null));
    this.formError.set(null);
    this.editing.set('new');
  }

  edit(a: ApiApp): void {
    this.form.set(apiAppForm(a));
    this.formError.set(null);
    this.ask.set(null);
    this.editing.set(a.id);
  }

  /** A change sent; the page as it is now (and a secret, once, when there's one). */
  private async send(body: Record<string, unknown>, said: string | null, name?: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<MyApi>('/api/account/api', body));
      this.data.set(d);
      if (d.made) this.made.set({ name: name ?? d.apps.find((a) => a.id === d.made!.id)?.name ?? '', client_id: d.made.client_id, secret: d.made.secret });
      this.copied.set(null);
      this.ask.set(null);
      if (said) this.said.set(said);
      return true;
    } catch (e) {
      (body['op'] === 'register' || body['op'] === 'change' ? this.formError : this.error).set(errorText(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    const f = this.form();
    const editing = this.editing();
    const problem = apiAppProblem(f, this.needTerms());
    this.formError.set(problem);
    if (problem || editing == null) return;
    const app = { name: f.name, purpose: f.purpose, website: f.website, contact: f.contact, access: f.access, callbacks: apiCallbacks(f.callbacks) };
    const terms = { agree: f.terms, version: this.data()?.terms };
    const ok = editing === 'new'
      ? await this.send({ op: 'register', app, ...terms }, this.w.registered, f.name)
      : await this.send({ op: 'change', id: editing, app, ...terms }, this.w.saved);
    if (ok) this.editing.set(null);
  }

  newSecret(a: ApiApp): Promise<boolean> { return this.send({ op: 'secret', id: a.id }, null, a.name); }

  remove(a: ApiApp): Promise<boolean> {
    if (this.editing() === a.id) this.editing.set(null);
    return this.send({ op: 'delete', id: a.id }, this.w.deleted(a.name));
  }

  stop(g: ApiGrant): Promise<boolean> { return this.send({ op: 'stop', id: g.id }, this.w.stopped(g.app)); }

  async copy(which: 'id' | 'secret', text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(which);
    } catch {
      // it stays on screen to copy by hand
    }
  }
}
