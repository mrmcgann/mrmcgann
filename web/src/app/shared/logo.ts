import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** The Tyrebiter ring: six flavour colours around a tyre. */
@Component({
  selector: 'tb-logo',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="logo" routerLink="/" aria-label="Tyrebiter home">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        @for (c of ring; track $index) {
          <circle cx="13" cy="13" r="10" fill="none" [attr.stroke]="c" stroke-width="5" stroke-dasharray="9.47 53.36" [attr.stroke-dashoffset]="-10.47 * $index" />
        }
      </svg>
      <span class="logo-word">tyrebiter</span>
    </a>
  `,
})
export class Logo {
  readonly ring = ['#FF7A2F', '#FFC93C', '#B8E62E', '#33C4F2', '#7A42E0', '#FF4F79'];
}
