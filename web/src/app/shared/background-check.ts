import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BACKGROUND, backgroundFoot, backgroundRows, backgroundWhyNot, type Background, type BackgroundLook, type BackgroundRow } from '@/lib/background';

/** How a line of a check looks: a tick, an exclamation mark, a cross, or a dash when there's nothing to go on (decoration:
 *  the words beside it say it all). */
@Component({
  selector: 'tb-record-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[class]': 'look()' },
  styles: `
    :host{width:26px;height:26px;border-radius:13px;display:grid;place-items:center;flex-shrink:0;background:var(--panel2);color:var(--ink)}
    :host(.ok){background:var(--mint)}
    :host(.note){background:var(--sun)}
    :host(.bad){background:var(--urgent);color:#FFFFFF}
  `,
  template: `
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      @switch (look()) {
        @case ('ok') { <path d="M2.5 7.5 5.7 10.5 11.5 4" /> }
        @case ('note') { <path d="M7 2.5v5.2M7 11.3v.1" /> }
        @case ('bad') { <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" /> }
        @default { <path d="M3.5 7h7" /> }
      }
    </svg>
  `,
})
export class RecordMark {
  readonly look = input.required<BackgroundLook>();
}

/**
 * A vehicle's background check (migration 157), the way the reference site shows one on a listing: whether it's recorded
 * as stolen, written off, registered, and whether money owing is recorded on it, each with what that means for a buyer;
 * or, in a sentence, why there's no check. Under it, when the records were read, the end of the VIN they're for, and
 * where to search the PPSR themselves. On the listing, a purchase, My listings (with what its seller can do about each
 * line: `notes`) and our team's page of it. The words are both apps' too (src/lib/background.ts).
 */
@Component({
  selector: 'tb-background-check',
  imports: [RouterLink, RecordMark],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column;gap:14px' },
  styles: `
    .bg{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:18px 28px;margin:0;padding:0;list-style:none}
    .bg > li{display:flex;gap:12px;align-items:flex-start;min-width:0}
    .say{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:15px}
    .say small{font-size:13px;font-weight:600;color:var(--muted)}
    .say b{font-size:17px;letter-spacing:-0.01em;overflow-wrap:anywhere}
    .say span{margin-top:2px}
    .foot{display:flex;flex-direction:column;gap:2px;font-size:14px;color:var(--muted)}
    .links{display:flex;gap:6px 20px;flex-wrap:wrap;font-size:15px;font-weight:700}
  `,
  template: `
    @if (whyNot(); as why) { <p style="margin:0" data-testid="background-why">{{ why }}</p> }
    @if (rows().length) {
      <ul class="bg" data-testid="background-rows">
        @for (r of rows(); track r.key) {
          <li [attr.data-testid]="'background-' + r.key" [attr.data-look]="r.look">
            <tb-record-mark [look]="r.look" style="margin-top:2px" />
            <span class="say">
              <small>{{ r.label }}</small>
              <b>{{ r.text }}</b>
              @if (notes()[r.key] ?? r.help; as h) { <span [attr.data-testid]="notes()[r.key] ? 'background-note-' + r.key : null">{{ h }}</span> }
            </span>
          </li>
        }
      </ul>
    }
    @if (foot().length) { <div class="foot" data-testid="background-foot">@for (l of foot(); track l) { <span>{{ l }}</span> }</div> }
    @if (links() && check().state !== 'waiting') {
      <div class="links">
        <a class="blue" [href]="w.ppsrLink" target="_blank" rel="noopener noreferrer" data-testid="background-ppsr">{{ w.ppsr }}</a>
        <a class="blue" routerLink="/help" [fragment]="w.aboutAnchor" data-testid="background-about">{{ w.about }}</a>
      </div>
    }
  `,
})
export class BackgroundCheck {
  readonly check = input.required<Background>();
  /** what's said under a line instead of the buyer's help (its seller's side), by its key; "" says nothing */
  readonly notes = input<Partial<Record<BackgroundRow['key'], string>>>({});
  /** what's said under it, and where to search the PPSR and read about checks (left off for its seller and our team) */
  readonly links = input(true);
  /** on a purchase, where searching the PPSR is said above it */
  readonly sale = input(false);

  readonly w = BACKGROUND;
  readonly rows = computed(() => backgroundRows(this.check()));
  readonly whyNot = computed(() => backgroundWhyNot(this.check()));
  readonly foot = computed(() => (this.links() ? backgroundFoot(this.check(), this.sale()) : []));
}
