import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OUTSIDE_TROUBLE } from '@/lib/outside';
import { Session } from '../core/session';

/**
 * Beside paying by card, while Stripe isn't answering us (`/api/me`'s config.trouble; src/lib/outside.ts): said before anyone
 * tries, with what still works. `back`: where topping up by PayID or bank transfer comes back to.
 */
@Component({
  selector: 'tb-cards-down',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (session.cardsDown(); as why) {
      <div class="notice" role="status" data-testid="cards-down">{{ why }}
        @if (back(); as b) { <a class="blue" routerLink="/account/balance" [queryParams]="{ back: b }" style="font-weight:700">{{ topUp }}</a> }
      </div>
    }
  `,
})
export class CardsDown {
  readonly session = inject(Session);
  readonly back = input<string | null>(null);
  readonly topUp = OUTSIDE_TROUBLE.topUp;
}
