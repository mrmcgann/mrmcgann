import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { STAFF_SHELL } from '@/lib/staffWords';

/** A staff page still loading, or one whose data didn't come (with a button to ask again); nothing once it's there. */
@Component({
  selector: 'tb-staff-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (failed()) {
      <div class="notice bad" role="alert" data-testid="staff-failed">{{ w.failed }} <button type="button" class="linkbtn" (click)="again.emit()">{{ w.again }}</button></div>
    } @else if (loading()) {
      <p class="muted" data-testid="staff-loading">{{ w.loading }}</p>
    }
  `,
})
export class StaffState {
  readonly w = STAFF_SHELL;
  readonly loading = input(false);
  readonly failed = input(false);
  readonly again = output<void>();
}
