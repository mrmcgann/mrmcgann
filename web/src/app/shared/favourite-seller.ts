import { ChangeDetectionStrategy, Component, afterNextRender, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FAVOURITE_HINT } from '@/lib/reminders';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { errorText } from '../core/errors';
import { LOT_WORDS } from '@/lib/buyWords';

/**
 * "Add to Favourite Sellers" (migration 54), in About the seller and on a member's page: the member hears when this
 * seller lists something new. Not shown on their own listings or page.
 */
@Component({
  selector: 'tb-favourite-seller',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (signedIn() === false) {
      <a class="fav-btn" routerLink="/signin" [queryParams]="{ next: back() }" data-testid="fav-signin">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>{{ words.favourite }}
      </a>
    } @else if (state(); as s) {
      @if (!s.self) {
        <span style="display:inline-flex;flex-direction:column;gap:6px;align-items:flex-start">
          <button type="button" class="fav-btn" [attr.aria-pressed]="s.on" (click)="flip()" [disabled]="busy()" data-testid="fav-seller">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" [attr.fill]="s.on ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>{{ s.on ? words.favouriteOn : words.favourite }}
          </button>
          @if (err()) { <span class="hint" style="margin:0;color:var(--berry-ink)">{{ err() }}</span> }
          @else if (s.on) { <span class="hint" style="margin:0">We'll tell you when {{ name() }} lists something new. Tap again to remove them.</span> }
          @else if (hint()) { <span class="hint" style="margin:0">{{ hintText }}</span> }
        </span>
      }
    }
  `,
})
export class FavouriteSeller {
  readonly words = LOT_WORDS;
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly name = input.required<string>();
  readonly hint = input(false);
  readonly hintText = FAVOURITE_HINT;
  /** null: not known yet (the server, and the browser before it asks) */
  readonly signedIn = signal<boolean | null>(null);
  readonly state = signal<{ on: boolean; self: boolean } | null>(null);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly back = signal('/');

  constructor() {
    afterNextRender(async () => {
      this.back.set(this.router.url);
      const on = this.session.hasCookie();
      this.signedIn.set(on);
      if (!on) return;
      try {
        const d = await firstValueFrom(this.api.extra<{ state: { on: boolean; self: boolean } | null }>('/api/favourites', { name: this.name() }));
        this.state.set(d.state || { on: false, self: false });
      } catch { this.state.set(null); }
    });
  }

  async flip() {
    const s = this.state();
    if (!s) return;
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/favourites', { name: this.name(), on: !s.on }));
      this.state.set({ ...s, on: !s.on });
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
