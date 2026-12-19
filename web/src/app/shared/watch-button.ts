import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { LOT_WORDS } from '@/lib/buyWords';

/** Watch a listing, or stop: the heart on a card, or the button under the bid box. Signed out, it's off to sign in. */
@Component({
  selector: 'tb-watch-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (variant() === 'button') {
      <button type="button" class="btn btn-soft" (click)="toggle($event)" [attr.aria-pressed]="on()" style="height:52px;font-size:16px" data-testid="watch-button">
        <svg width="18" height="18" viewBox="0 0 24 24" [attr.fill]="on() ? '#FF4F79' : 'none'" [attr.stroke]="on() ? '#E0305C' : '#1D1D1F'" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
        {{ on() ? words.watching : words.watch }}
      </button>
    } @else {
      <button type="button" class="heart" (click)="toggle($event)" [attr.aria-pressed]="on()" [attr.aria-label]="(on() ? 'Remove from' : 'Add to') + ' watchlist: ' + title()">
        <svg width="20" height="20" viewBox="0 0 24 24" [attr.fill]="on() ? '#FF4F79' : 'none'" [attr.stroke]="on() ? '#E0305C' : '#1D1D1F'" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
      </button>
    }
  `,
})
export class WatchButton {
  readonly words = LOT_WORDS;
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  readonly lotId = input.required<number>();
  readonly title = input('');
  readonly watched = input(false);
  readonly variant = input<'icon' | 'button'>('icon');
  readonly changed = output<boolean>();
  readonly on = linkedSignal(() => this.watched());
  private readonly busy = signal(false);

  async toggle(e: Event) {
    e.preventDefault();
    e.stopPropagation();
    if (this.busy()) return;
    const back = `/lot/${this.lotId()}`;
    if (!this.session.hasCookie()) { await this.router.navigate(['/signin'], { queryParams: { next: back } }); return; }
    const next = !this.on();
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/watch', { lotId: this.lotId(), on: next }));
      this.on.set(next);
      this.changed.emit(next);
    } catch (x) {
      if ((x as { status?: number }).status === 401) await this.router.navigate(['/signin'], { queryParams: { next: back } });
    } finally {
      this.busy.set(false);
    }
  }
}
