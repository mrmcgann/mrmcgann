import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CORRECTABLE } from '@/lib/adminActions';
import { hasBackground } from '@/lib/background';
import { detailFields, type ListingForm } from '@/lib/listItem';
import { CORRECT_WORDS } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

/**
 * Correcting an open listing on the seller's word (the seller terms: once there's a bid, "tell us straight away and we
 * correct the listing"): only its details, with List an item's own checks on the server (POST /api/admin/
 * listing-correct). A change to a key fact is shown on the listing and sent to its bidders and watchers, and bidding
 * stays open at least 24 hours after it. Only what changed is sent.
 */
@Component({
  selector: 'tb-listing-correct',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (!open()) {
      <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="start()" data-testid="correct-open">{{ w.open }}</button>
    } @else {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px;flex-basis:100%" data-testid="listing-correct">
        <h3 style="font-size:19px;font-weight:800">{{ w.heading }}</h3>
        <p class="hint" style="margin:0">{{ w.note }}</p>
        <div class="grid2">
          @for (k of shown(); track k) {
            <label class="field" [style.grid-column]="k === 'description' ? '1 / -1' : null"><span>{{ w.labels[k] || k }}</span>
              @if (w.choices[k]; as choices) {
                <select class="input" [attr.data-field]="k" (change)="set(k, $event)">
                  @for (c of choices; track c[0]) { <option [value]="c[0]" [selected]="c[0] === values()[k]">{{ c[1] }}</option> }
                </select>
              } @else if (k === 'description') {
                <textarea class="input" rows="6" [attr.data-field]="k" [value]="values()[k]" (input)="set(k, $event)"></textarea>
              } @else {
                <input class="input" [attr.data-field]="k" [value]="values()[k]" (input)="set(k, $event)" />
              }
            </label>
          }
        </div>
        <label class="field"><span>{{ w.asked }}</span><input class="input" name="note" [value]="note()" (input)="note.set($any($event.target).value)" [placeholder]="w.askedExample" data-testid="correct-note" /></label>
        @if (error(); as e) { <span class="notice bad" role="alert">{{ e }}</span> }
        <span style="display:flex;gap:8px">
          <button type="button" class="btn btn-blue" style="height:42px;font-size:14px" (click)="save()" [disabled]="busy()" data-testid="correct-save">{{ busy() ? w.saving : w.save }}</button>
          <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" (click)="open.set(false)">{{ w.cancel }}</button>
        </span>
      </div>
    }
  `,
})
export class ListingCorrect {
  private readonly api = inject(Api);
  readonly w = CORRECT_WORDS;
  readonly lotId = input.required<number>();
  readonly category = input.required<string>();
  /** the listing's details as List an item reads them (formFromRow) */
  readonly form = input.required<ListingForm>();
  /** what the API said (its note), once it's corrected */
  readonly done = output<unknown>();
  readonly open = signal(false);
  readonly values = signal<Record<string, string>>({});
  readonly note = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly shown = computed(() => {
    const f = this.form(), v = this.values();
    const keys = new Set<string>(['title', 'subtitle', 'description', ...detailFields(this.category()), 'suburb', 'postcode']);
    if (v['registration'] === 'registered' || f.registration === 'registered') { for (const k of ['rego_plate', 'rego_state', 'rego_expiry']) keys.add(k); }
    if (hasBackground(this.category())) keys.add('vin');
    return Object.keys(CORRECTABLE).filter((k) => keys.has(k));
  });

  private was(k: string): string {
    return String(this.form()[k as keyof ListingForm] ?? '');
  }

  start(): void {
    this.values.set(Object.fromEntries(Object.keys(CORRECTABLE).map((k) => [k, this.was(k)])));
    this.note.set('');
    this.error.set(null);
    this.open.set(true);
  }

  set(k: string, e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    this.values.update((o) => ({ ...o, [k]: v }));
  }

  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const changes = Object.fromEntries(Object.entries(this.values()).filter(([k, v]) => v !== this.was(k)));
    try {
      const said = await firstValueFrom(this.api.post<unknown>('/api/admin/listing-correct', { lotId: this.lotId(), changes, note: this.note() }));
      this.open.set(false);
      this.done.emit(said);
    } catch (e) {
      this.error.set(errorText(e, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}
