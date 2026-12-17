import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A labelled input with its problem under it (the forms read their fields by name when they're sent). */
@Component({
  selector: 'tb-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <label class="field"><span>{{ label() }}</span>
      <input class="input" [class.err]="!!error()" [attr.name]="name()" [attr.type]="type()" [attr.autocomplete]="autocomplete()"
             [attr.inputmode]="inputmode()" [attr.maxlength]="maxlength()" [attr.placeholder]="placeholder()" [value]="value() ?? ''"
             [attr.aria-invalid]="error() ? 'true' : null" [style]="inputStyle()" [attr.data-testid]="testid()" />
      @if (error()) { <span class="errmsg">{{ error() }}</span> }
    </label>
  `,
})
export class Field {
  readonly name = input.required<string>();
  readonly label = input.required<string>();
  readonly type = input('text');
  readonly autocomplete = input<string | null>(null);
  readonly inputmode = input<string | null>(null);
  readonly maxlength = input<number | null>(null);
  readonly placeholder = input<string | null>(null);
  readonly value = input<string | null | undefined>('');
  readonly error = input<string | null | undefined>(null);
  readonly inputStyle = input('');
  readonly testid = input<string | null>(null);
}

/** The 6-digit code boxes: big, spaced and centred. */
export const CODE_STYLE = 'font-size:28px;font-weight:800;letter-spacing:.4em;text-align:center;height:68px';
