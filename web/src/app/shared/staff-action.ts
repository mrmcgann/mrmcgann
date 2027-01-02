import { ChangeDetectionStrategy, Component, booleanAttribute, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { STAFF_ACTION } from '@/lib/staffWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/**
 * A staff button that posts to /api/admin/<action> (the first website's AdminAction): with words to give first (a
 * reason, a reference) and a step to confirm when the action needs them. What the API says back goes to the page
 * (done), which shows it and asks for its data again; a refusal is shown here, in the API's own words. Where the page only
 * asks for its data again, and the row that's gone or says something else is all there is to see, `says` has it said too.
 */
@Component({
  selector: 'tb-staff-action',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (told(); as t) { <span class="sr-only" role="status">{{ t }}</span> }
    @if (asks() && !open()) {
      <button type="button" [class]="cls()" [style]="style()" (click)="open.set(true)" [attr.data-testid]="testid()">{{ label() }}</button>
    } @else {
      <span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap" [attr.data-testid]="testid() ? testid() + '-open' : null">
        @if (confirmText(); as c) { @if (open()) { <span style="font-size:13px;font-weight:600">{{ c }}</span> } }
        @if (field(); as f) {
          <input class="input" style="height:38px;font-size:14px;width:220px" [placeholder]="f.placeholder" [attr.aria-label]="f.placeholder" [value]="value()" (input)="value.set($any($event.target).value)" />
        }
        <button type="button" [class]="cls()" [style]="style()" [disabled]="busy()" (click)="run()">{{ busy() ? w.busy : open() ? w.confirm : label() }}</button>
        @if (open()) { <button type="button" class="linkbtn" style="font-size:13px" (click)="cancel()">{{ w.cancel }}</button> }
        @if (error(); as e) { <span class="errmsg" style="font-size:13px" role="alert">{{ e }}</span> }
      </span>
    }
  `,
})
export class StaffAction {
  private readonly api = inject(Api);
  readonly w = STAFF_ACTION;
  readonly action = input.required<string>();
  readonly payload = input<Record<string, unknown>>({});
  readonly label = input.required<string>();
  /** asked before it's done */
  readonly confirmText = input<string | null>(null);
  /** words to give first, sent as this field */
  readonly field = input<{ name: string; placeholder: string } | null>(null);
  readonly tone = input<'dark' | 'blue' | 'soft' | 'bad'>('dark');
  readonly testid = input<string | null>(null);
  /** said once it's done, to somebody who can't see the page change (core/say.ts) */
  readonly says = input(false, { transform: booleanAttribute });
  /** what the API said back, once it's done */
  readonly done = output<unknown>();
  readonly open = signal(false);
  readonly value = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly told = signal('');
  readonly asks = computed(() => !!this.confirmText() || !!this.field());
  readonly cls = computed(() => `btn ${this.tone() === 'blue' ? 'btn-blue' : this.tone() === 'soft' || this.tone() === 'bad' ? 'btn-soft' : 'btn-dark'}`);
  readonly style = computed(() => `height:38px;font-size:13px;padding:0 14px${this.tone() === 'bad' ? ';color:#B4123E' : ''}`);

  cancel(): void {
    this.open.set(false);
    this.error.set(null);
  }

  async run(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.told.set('');
    const f = this.field();
    const body = { ...this.payload(), ...(f ? { [f.name]: this.value() } : {}) };
    try {
      const said = await firstValueFrom(this.api.post<unknown>(`/api/admin/${this.action()}`, body));
      this.open.set(false);
      this.value.set('');
      if (this.says()) this.told.set(this.w.done(this.label()));
      this.done.emit(said);
    } catch (e) {
      this.error.set(errorText(e, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}
