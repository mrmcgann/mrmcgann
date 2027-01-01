import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { LOCK_CARD, lockLine, lockTitle, type LocksData } from '@/lib/alarmWords';
import { Staff, saidNote } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';

/**
 * Somebody in a member's account (migration 184: admin_account_locks()), on their staff page: locking it for a member who rings (customer support and
 * trust & safety), which logs everyone out and lets nobody in until they've used the code we email them; and each time they've told us a change
 * wasn't them, with what was put back, for trust & safety to look into and say what they found (the queue's "Somebody in their account").
 */
@Component({
  selector: 'tb-member-locks',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (data(); as d) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;align-items:flex-start" data-testid="member-locks">
        <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
        @if (said(); as n) { <div class="notice ok" role="status" data-testid="locks-notice">{{ n }}</div> }
        @for (x of d.items; track x.id) {
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;padding-bottom:12px;border-bottom:1px solid var(--line);width:100%" [style.outline]="'' + x.id === picked() ? '3px solid var(--sky)' : null" [style.outline-offset.px]="8" [attr.data-testid]="'lock-' + x.id">
            <b style="font-size:17px">{{ title(x.why) }}</b>
            <span class="muted">{{ w.each(x.at) }} · {{ x.opened_at ? w.opened(x.opened_at) : w.notOpened }}</span>
            @if (line(x.facts); as l) { <span>{{ l }}</span> }
            @if (x.seen_at) { <span class="muted">{{ w.seenBy(x.seen_by, x.seen_at, x.seen_note || '') }}</span> }
            @else if (looks()) {
              <span class="muted" style="max-width:680px">{{ w.look }}</span>
              <tb-staff-action action="account-lock-seen" [payload]="{ lockId: x.id }" [label]="w.seen" tone="dark" [field]="{ name: 'note', placeholder: w.seenWhy }" [testid]="'lock-seen-' + x.id" (done)="after($event)" />
            }
          </div>
        }
        <span class="muted" style="max-width:680px">{{ w.lead }}</span>
        @if (d.locked) { <b data-testid="lock-now">{{ w.locked }}</b> }
        @else if (!d.ours) { <span class="muted" data-testid="lock-not-ours">{{ w.notOurs }}</span> }
        @else if (locks()) {
          <tb-staff-action action="account-lock" [payload]="{ userId: user() }" [label]="w.lock" tone="bad" [confirmText]="w.ask" [field]="{ name: 'why', placeholder: w.why }" testid="lock-account" (done)="after($event)" />
        }
      </div>
    }
  `,
})
export class MemberLocks {
  private readonly staff = inject(Staff);
  readonly w = LOCK_CARD;
  readonly title = lockTitle;
  readonly line = lockLine;
  readonly user = input.required<string>();
  readonly of = input<LocksData | null>(null);
  /** the one the queue opened (?lock=) */
  readonly picked = input<string>('');
  readonly data = linkedSignal(() => this.of());
  readonly said = signal<string | null>(null);
  readonly locks = computed(() => this.staff.can('account-lock'));
  readonly looks = computed(() => this.staff.can('account-lock-seen'));

  after(answer: unknown): void {
    this.said.set(saidNote(answer));
    const locks = (answer as { locks?: LocksData } | null)?.locks;
    if (locks) this.data.set(locks);
  }
}
