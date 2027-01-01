import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { NOT_ME, changeLine, changeTitle } from '@/lib/authWords';
import { STATE_PLACES } from '@/lib/stores';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import type { Changed } from './security';

/**
 * "This wasn't me" (/not-me#…): the link in the email about a change to how they log in or where their money goes. What was changed, and
 * when and where; pressed, their account's locked and it's undone. Nothing happens until then: programs that check emails open every link.
 * The link's secret is after the #, which no server is ever sent, and it's taken off the address once it's read. Nobody has to be logged in.
 */
@Component({
  selector: 'tb-not-me',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:640px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:18px">
      <h1 class="d2">{{ w.heading }}</h1>
      @if (done(); as d) {
        <div class="notice" role="status" data-testid="not-me-done">{{ d }}</div>
        @if (bank()) { <div class="notice" data-testid="not-me-bank">{{ w.bank }}</div> }
        @if (sales()) { <div class="notice bad" data-testid="not-me-sales">{{ w.sales }}</div> }
        <a class="btn btn-blue" style="height:56px;align-self:flex-start" routerLink="/forgot" data-testid="not-me-next">{{ w.next }}</a>
      } @else if (kept()) {
        <p data-testid="not-me-kept">{{ w.kept }}</p>
      } @else if (about(); as c) {
        <div class="soft" style="gap:2px" data-testid="not-me-about">
          <b>{{ title(c) }}</b>
          <span class="muted" style="font-size:14px">{{ line(c) }}</span>
        </div>
        <p>{{ w.does }}</p>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">
          @for (x of w.points; track x) { <li>{{ x }}</li> }
        </ul>
        <span style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn btn-blue" style="height:56px" [disabled]="busy()" (click)="lock()" data-testid="not-me-lock">{{ busy() ? w.busy : w.button }}</button>
          <button type="button" class="btn btn-soft" style="height:56px" [disabled]="busy()" (click)="kept.set(true)" data-testid="not-me-keep">{{ w.keep }}</button>
        </span>
      } @else if (!err()) { <p class="muted" data-testid="not-me-looking">{{ w.looking }}</p> }
      @if (err()) { <div class="notice bad" role="alert" data-testid="not-me-error">{{ err() }}</div> }
    </div>
  `,
})
export class NotMePage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly w = NOT_ME;
  readonly about = signal<Changed | null>(null);
  readonly err = signal('');
  readonly busy = signal(false);
  readonly kept = signal(false);
  /** what locking it said */
  readonly done = signal('');
  readonly sales = signal(false);
  readonly bank = signal(false);
  private token = '';

  constructor() {
    privatePage(NOT_ME.title);
    afterNextRender(() => {
      this.token = location.hash.slice(1);
      history.replaceState(history.state, '', location.pathname);
      void this.look();
    });
  }

  readonly title = (c: Changed) => changeTitle(c.kind, c.what);
  readonly line = (c: Changed) => changeLine(c, STATE_PLACES, Intl.DateTimeFormat().resolvedOptions().timeZone);

  private async look() {
    try {
      this.about.set(await firstValueFrom(this.api.post<Changed>('/api/auth/not-me', { token: this.token })));
    } catch (x) {
      this.err.set(errorText(x));
    }
  }

  async lock() {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ message: string; sales?: boolean; bank?: boolean }>('/api/auth/not-me', { token: this.token, lock: true }));
      this.sales.set(d.sales === true);
      this.bank.set(d.bank === true);
      this.done.set(d.message);
      // (if it was this browser that was logged in, it isn't any more)
      await this.session.load(true);
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
