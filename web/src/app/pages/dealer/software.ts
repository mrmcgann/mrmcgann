import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PARTNER_SCOPES, SOFTWARE_PAGE, scopesLine, type PartnerConnection, type PartnerScope, type SoftwareAnswer } from '@/lib/partnerApi';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { DealerData } from './data';

/**
 * Connected software (/dealer/software; migration 81, the partner API, as dealers connect their software to the reference site):
 * the business names its dealer software and chooses what it can do (its stock, its leads or both), and gets a client ID
 * and a secret for its provider, the secret shown once. Its connections (never a secret: only the secret's last 4
 * characters), who connected each, when each was last used, and switching one off, asked on the page; those our team
 * switched off in the last 90 days, and why (migration 106). For its owner and managers (the stock settings' right); the
 * developer reference is /developers.
 */
@Component({
  selector: 'tb-dealer-software',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sw-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .sw-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .sw-made{border:2px solid var(--blue)}
    .sw-key{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    .sw-key b{flex:0 0 84px}
    .sw-code{flex:1 1 260px;display:block;padding:10px 14px;border-radius:12px;background:var(--panel);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere;min-width:0}
    .sw-small{height:40px;padding:0 14px;font-size:14px}
    .sw-scopes{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
    .sw-scopes legend{font-size:14px;font-weight:700;margin-bottom:8px;padding:0}
    .sw-scope{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
    .sw-scope input{width:20px;height:20px;margin-top:2px;accent-color:#2F5BFF;flex:0 0 auto}
    .sw-scope span{display:flex;flex-direction:column;gap:2px;min-width:0}
    .sw-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .sw-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .sw-row:last-child{border-bottom:0}
    .sw-who{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0;overflow-wrap:anywhere}
    .sw-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel);margin:4px 0 8px}
    .sw-ask span{flex:1 1 260px;font-weight:600}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="sw-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!list()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @let l = list()!;
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="sw-said">{{ s }}</p> }
      @if (made(); as m) {
        <div class="admin-card sw-card sw-made" role="region" aria-labelledby="sw-made-h" data-testid="sw-made">
          <h3 id="sw-made-h">{{ w.made(m.name) }}</h3>
          <div class="sw-key"><b>{{ w.clientId }}</b><code class="sw-code" data-testid="sw-client-id">{{ m.client_id }}</code>
            <button type="button" class="btn btn-soft sw-small" (click)="copy('id', m.client_id)" data-testid="sw-copy-id">{{ copied() === 'id' ? w.copied : w.copy }}</button></div>
          <div class="sw-key"><b>{{ w.secret }}</b><code class="sw-code" data-testid="sw-secret">{{ m.secret }}</code>
            <button type="button" class="btn btn-soft sw-small" (click)="copy('secret', m.secret)" data-testid="sw-copy-secret">{{ copied() === 'secret' ? w.copied : w.copy }}</button></div>
          <p class="notice" style="margin:0">{{ w.secretOnce }}</p>
          <div><button type="button" class="btn btn-dark" (click)="made.set(null)" data-testid="sw-done">{{ w.done }}</button></div>
        </div>
      }

      <form class="admin-card sw-card" (submit)="connect($event)" novalidate role="region" aria-labelledby="sw-connect-h" data-testid="sw-connect">
        <h3 id="sw-connect-h">{{ w.connectTitle }}</h3>
        @if (l.connections.length >= l.max) {
          <p class="muted" style="margin:0" data-testid="sw-max">{{ w.max }}</p>
        } @else {
          <label class="field" style="max-width:460px"><span>{{ w.name }}</span>
            <input class="input" autocomplete="off" maxlength="60" [value]="name()" (input)="name.set($any($event.target).value)" data-testid="sw-name" />
            <span class="hint">{{ w.nameHint }}</span>
          </label>
          <fieldset class="sw-scopes">
            <legend>{{ w.can }}</legend>
            @for (s of scopes; track s[0]) {
              <label class="sw-scope"><input type="checkbox" [checked]="picked().includes(s[0])" (change)="pick(s[0], $any($event.target).checked)" [attr.data-testid]="'sw-scope-' + s[0]" /><span><b>{{ s[1] }}</b><span class="hint">{{ s[2] }}</span></span></label>
            }
          </fieldset>
          @if (picked().includes('stock')) {
            <p class="hint" style="margin:0" data-testid="sw-stock-note">{{ w.stockNote }} <a class="blue" routerLink="/dealer/upload" [queryParams]="{ days: data.days() }" style="font-weight:700">{{ w.stockLink }} ›</a></p>
          }
          <div><button class="btn btn-dark" [disabled]="busy()" data-testid="sw-send">{{ busy() ? w.connecting : w.connect }}</button></div>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="sw-error">{{ e }}</span> }
        }
      </form>

      <div class="admin-card sw-card" role="region" aria-labelledby="sw-list-h" data-testid="sw-list">
        <h3 id="sw-list-h">{{ w.listTitle }}</h3>
        @if (!l.connections.length && !(l.stopped ?? []).length) { <p class="muted" style="margin:0" data-testid="sw-none">{{ w.none }}</p> }
        <ul class="sw-list">
          @for (c of l.stopped ?? []; track c.id) {
            <li class="sw-row" [attr.data-testid]="'sw-stopped-' + c.id">
              <div class="sw-who">
                <b>{{ c.name }}</b>
                <span>{{ w.stoppedBy(day(c.at), c.why) }}</span>
                <span class="hint">{{ w.secretEnds(c.hint) }}</span>
              </div>
              <a class="btn btn-soft sw-small" routerLink="/contact" data-testid="sw-stopped-contact">{{ w.contact }}</a>
            </li>
          }
          @for (c of l.connections; track c.id) {
            <li class="sw-row" [attr.data-testid]="'sw-conn-' + c.id">
              <div class="sw-who">
                <b>{{ c.name }}</b>
                <span class="muted">{{ can(c) }}</span>
                <span class="hint">{{ about(c) }}</span>
              </div>
              <button type="button" class="btn btn-soft sw-small" [disabled]="busy()" (click)="asking.set(c.id)" [attr.data-testid]="'sw-off-' + c.id">{{ w.switchOff }}</button>
            </li>
            @if (asking() === c.id) {
              <li class="sw-ask" role="alert" data-testid="sw-off-ask">
                <span>{{ w.switchAsk(c.name) }}</span>
                <button type="button" class="btn btn-dark sw-small" [disabled]="busy()" (click)="switchOff(c)" data-testid="sw-off-yes">{{ w.switchYes }}</button>
                <button type="button" class="btn btn-soft sw-small" (click)="asking.set(null)">{{ w.keep }}</button>
              </li>
            }
          }
        </ul>
        @if (offError(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
      </div>

      <div class="admin-card sw-card" data-testid="sw-help">
        <p class="hint" style="margin:0">{{ w.oneWay }}</p>
        <a class="blue" routerLink="/developers" style="font-weight:700" data-testid="sw-docs">{{ w.docs }} ›</a>
      </div>
    }
  `,
})
export class DealerSoftwarePage {
  private readonly api = inject(Api);
  readonly data = inject(DealerData);
  readonly w = SOFTWARE_PAGE;
  readonly scopes = PARTNER_SCOPES;
  readonly list = signal<SoftwareAnswer | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly offError = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** just connected: its name, client ID and secret (shown once, until they say they've copied them) */
  readonly made = signal<{ name: string; client_id: string; secret: string } | null>(null);
  readonly copied = signal<'id' | 'secret' | null>(null);
  readonly asking = signal<number | null>(null);
  readonly name = signal('');
  readonly picked = signal<PartnerScope[]>(['stock', 'leads']);

  constructor() {
    afterNextRender(() => void this.load());
  }

  can(c: PartnerConnection): string { return scopesLine(c.scopes); }

  day(at: string): string { return teamDay(at); }

  about(c: PartnerConnection): string {
    return [this.w.madeBy(c.made_by, teamDay(c.made_at)), c.used_at ? this.w.usedOn(teamDay(c.used_at)) : this.w.notUsed, this.w.secretEnds(c.hint)].join(' ');
  }

  pick(scope: PartnerScope, on: boolean): void {
    this.picked.update((p) => PARTNER_SCOPES.map(([k]) => k).filter((k) => (k === scope ? on : p.includes(k))));
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.list.set(await firstValueFrom(this.api.get<SoftwareAnswer>('/api/dealer/software')));
    } catch {
      this.failed.set(true);
    }
  }

  async connect(e: Event): Promise<void> {
    e.preventDefault();
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    this.copied.set(null);
    try {
      const a = await firstValueFrom(this.api.post<SoftwareAnswer>('/api/dealer/software', { op: 'connect', name: this.name().trim(), scopes: this.picked() }));
      this.list.set(a);
      const c = a.connections.find((x) => x.client_id === a.made?.client_id);
      if (a.made) this.made.set({ name: c?.name ?? this.name().trim(), ...a.made });
      this.name.set('');
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async switchOff(c: PartnerConnection): Promise<void> {
    this.busy.set(true);
    this.offError.set(null);
    this.said.set(null);
    try {
      this.list.set(await firstValueFrom(this.api.post<SoftwareAnswer>('/api/dealer/software', { op: 'switch-off', id: c.id })));
      this.asking.set(null);
      this.said.set(this.w.switched(c.name));
      if (this.made()?.client_id === c.client_id) this.made.set(null);
    } catch (x) {
      this.offError.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async copy(which: 'id' | 'secret', text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(which);
    } catch {
      // it stays on screen to copy by hand
    }
  }
}
