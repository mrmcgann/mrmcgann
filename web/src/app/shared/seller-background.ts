import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BACKGROUND, BACKGROUND_BRIEF, BACKGROUND_SELLER, backgroundBrief, sellerAgain, sellerBackgroundAct, sellerBackgroundLines, type BackgroundRow, type SellerBackground } from '@/lib/background';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { BackgroundCheck } from './background-check';

/**
 * One of a seller's vehicles' background check, on My listings (migration 157): in a few words, opened to what buyers see
 * and, line by line, what the seller can do about it (put a record right, say what a wrong plate belongs to, add a money
 * owing check); and having it looked at again, three times, a day apart. Opens by itself when there's something to do.
 */
@Component({
  selector: 'tb-seller-background',
  imports: [BackgroundCheck],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    summary{cursor:pointer;display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;list-style-position:inside}
    summary::marker{content:''}
    details[open] .see{display:none}
    summary::-webkit-details-marker{display:none}
    .in{display:flex;flex-direction:column;gap:14px;padding-top:14px}
    .row{display:flex;gap:10px 14px;flex-wrap:wrap;align-items:center}
    .row:empty{display:none}
    .btn{height:44px;font-size:15px}
  `,
  template: `
    @let b = check();
    <details class="soft" style="gap:0;display:block" [open]="act()" [attr.data-testid]="'mine-background-' + lotId()">
      <summary><b style="font-size:18px">{{ w.title }}</b><span class="muted" [attr.data-testid]="'mine-background-brief-' + lotId()">{{ brief() }}</span><span class="blue see" style="font-weight:700">{{ short.see }}</span></summary>
      <div class="in">
        @if (b.state === 'done') { <span class="muted">{{ s.lead }}</span> }
        <!-- what buyers see, unless what they read isn't for its seller ("Ask the seller for its VIN") -->
        @if (!whole().length) { <tb-background-check [check]="b" [notes]="notes()" [links]="false" /> }
        @for (l of whole(); track l) { <span [attr.data-testid]="'mine-background-line-' + lotId()">{{ l }}</span> }
        <div class="row">
          @if (b.open && b.owing_price && b.owing === null && !b.stolen) { <button type="button" class="btn btn-soft" (click)="add.emit()" [attr.data-testid]="'background-add-' + lotId()">{{ s.owingAddGo }}</button> }
          @if (again().can) { <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="ask()" [attr.data-testid]="'background-again-' + lotId()">{{ s.again }}</button> }
          @if (again().why; as why) { <span class="muted" role="status" [attr.data-testid]="'background-again-why-' + lotId()">{{ why }}</span> }
        </div>
        @if (err(); as e) { <div class="notice bad" role="alert">{{ e }}</div> }
      </div>
    </details>
  `,
})
export class SellerBackgroundBox {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly view = input.required<SellerBackground>();
  /** they'd like a money owing check: the plan picker, where it's an extra */
  readonly add = output<void>();
  /** it's being checked again: My listings is read again */
  readonly changed = output<void>();

  readonly w = BACKGROUND;
  readonly short = BACKGROUND_BRIEF;
  readonly s = BACKGROUND_SELLER;
  /** what the API answered when they asked again, until My listings is read again */
  private readonly asked = signal<{ from: SellerBackground; now: SellerBackground } | null>(null);
  readonly check = computed(() => { const a = this.asked(); return a && a.from === this.view() ? a.now : this.view(); });
  readonly brief = computed(() => backgroundBrief(this.check()));
  readonly act = computed(() => sellerBackgroundAct(this.view()));
  private readonly lines = computed(() => sellerBackgroundLines(this.check()));
  readonly notes = computed(() => Object.fromEntries(this.lines().filter((l) => l.key).map((l) => [l.key, l.text])) as Partial<Record<BackgroundRow['key'], string>>);
  readonly whole = computed(() => this.lines().filter((l) => !l.key).map((l) => l.text));
  readonly again = computed(() => sellerAgain(this.check()));
  readonly busy = signal(false);
  readonly err = signal('');

  async ask() {
    this.busy.set(true);
    this.err.set('');
    try {
      const now = await firstValueFrom(this.api.post<SellerBackground | null>('/api/seller/background', { lotId: this.lotId() }));
      if (now) this.asked.set({ from: this.view(), now });
      this.changed.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
