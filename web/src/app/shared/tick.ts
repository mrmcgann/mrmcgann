import { ChangeDetectionStrategy, Component } from '@angular/core';

/** A done step's tick. */
@Component({
  selector: 'tb-tick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>`,
})
export class Tick {}
