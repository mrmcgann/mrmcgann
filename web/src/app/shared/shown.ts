import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SHOWN, STAFF_DETAILS, staffHas } from '@/lib/staffRoles';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Staff } from '../core/staff';

/**
 * Something private on a staff page (an email, a mobile, where somebody lives, the account a cash-out goes to): the API hides it ("r•••@gmail.com"), and somebody whose job
 * needs it asks to see it, one at a time (POST /api/admin/show; kept each time: migration 182).
 */
@Component({
  selector: 'tb-shown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <span [attr.data-testid]="'shown-' + what()">{{ seen() ?? value() }}</span>@if (hidden()) {&nbsp;<button type="button" class="linkbtn" style="font-size:13px" [disabled]="busy()" (click)="show()"
      [attr.aria-label]="w.aria[what()] + (who() ? ': ' + who() : '')" [attr.data-testid]="'show-' + what()">{{ w.show }}</button>}@if (err()) {&nbsp;<span class="errmsg" style="font-size:13px" role="alert">{{ err() }}</span>}
  `,
})
export class Shown {
  private readonly api = inject(Api);
  private readonly staff = inject(Staff);
  readonly w = SHOWN;
  /** what the page was given */
  readonly value = input.required<string | null | undefined>();
  /** whose it is (none known: there's nothing to ask for) */
  readonly about = input<string | null | undefined>(null);
  readonly what = input.required<'email' | 'mobile' | 'address' | 'bank'>();
  /** their name, where there's more than one person's on the page */
  readonly who = input('');
  /** the staff page it's on, for the record of who looked ("listings/10432") */
  readonly page = input('users');
  readonly seen = signal<string | null>(null);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly hidden = computed(() => this.seen() === null && !!this.about() && (this.value() ?? '').includes('•') && staffHas(this.staff.roles(), STAFF_DETAILS[this.what()]));

  async show(): Promise<void> {
    this.busy.set(true);
    this.err.set('');
    try {
      const d = await firstValueFrom(this.api.post<{ value?: string | null }>('/api/admin/show', { about: this.about(), what: this.what(), page: this.page() }));
      this.seen.set(d.value || '–');
    } catch (e) {
      this.err.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
