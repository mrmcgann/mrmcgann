import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { BACKGROUND, backgroundRows, type Background, type SellerBackground } from '@/lib/background';
import { dateTime } from '@/lib/format';
import { LISTING_PAGE } from '@/lib/staffWords';
import { Staff } from '../../core/staff';
import { BackgroundCheck } from '../../shared/background-check';
import { StaffAction } from '../../shared/staff-action';

/** One time we asked about it (admin_background(), migration 157): why, what we looked up, and what came back. */
export interface AskedBackground extends Pick<Background, 'stolen' | 'written_off' | 'registered' | 'owing'> {
  id: number; why: string; status: 'waiting' | 'done' | 'failed' | 'skipped'; at: string; plate: string | null; plate_state: string | null; vin: string | null;
  records_at: string | null; owing_at: string | null; matched: boolean | null; is: string | null; holders: string[] | null;
  supplier: string | null; reference: string | null; problem: string | null; tries: number; copied: boolean; by: string | null;
  dealt: { at: string; note: string; by: string | null } | null;
}
export interface StaffBackground { now: SellerBackground | null; checks: AskedBackground[]; state: { on: boolean; owing: boolean } }

/**
 * A vehicle's background check for our team (migration 157), on the listing's staff page: what buyers see, each time we
 * asked and what came back, and what can be done: check it again, say the records are for this one (its make written
 * another way), or say a stolen one's been dealt with, which leaves the queue but stays stopped.
 */
@Component({
  selector: 'tb-listing-background',
  imports: [BackgroundCheck, StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let v = view();
    <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="admin-listing-background">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      @if (!v.state.on) { <p class="hint" style="margin:0" data-testid="background-off">{{ v.checks.length ? w.offLast : w.off }}</p> }
      @if (v.now?.state === 'none') { <p style="margin:0" data-testid="background-none">{{ w.none }}</p> }
      @else if (v.now) {
        <b>{{ w.buyers }}</b>
        <tb-background-check [check]="v.now" [links]="false" />
      }
      @if (staff.can('background')) {
        <span class="pill-row">
          @if (v.state.on && v.now && v.now.state !== 'none') {
            <tb-staff-action action="background" [payload]="{ lotId: lotId(), do: 'again' }" [label]="w.again" tone="soft" testid="background-again" (done)="done.emit($event)" />
          }
          @if (v.now?.state === 'unmatched') {
            <tb-staff-action action="background" [payload]="{ lotId: lotId(), do: 'match' }" [label]="w.match" [field]="{ name: 'note', placeholder: w.matchWhy }" [confirmText]="w.matchConfirm" testid="background-match" (done)="done.emit($event)" />
          }
          @if (stolen()) {
            <tb-staff-action action="background" [payload]="{ lotId: lotId(), do: 'dealt' }" [label]="w.dealt" [field]="{ name: 'note', placeholder: w.dealtWhy }" [confirmText]="w.dealtConfirm" testid="background-dealt" (done)="done.emit($event)" />
          }
        </span>
      }
      @if (v.checks.length) {
        <details data-testid="background-asked">
          <summary style="cursor:pointer;font-weight:700">{{ w.earlier }} ({{ v.checks.length }})</summary>
          <div style="overflow-x:auto;margin-top:10px">
            <table class="table"><thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>
                @for (c of v.checks; track c.id) {
                  <tr [attr.data-testid]="'background-asked-' + c.id">
                    <td>{{ when(c.at) }}</td>
                    <td>{{ w.why[c.why] || c.why }}@if (c.by) {<br /><span class="muted">{{ c.by }}</span>}</td>
                    <td>@if (c.plate) {{{ w.plate(c.plate, c.plate_state) }}<br />}@if (c.vin) {<span class="muted">{{ w.vin(c.vin) }}</span>}</td>
                    <td>@for (l of said(c); track $index) {<span style="display:block">{{ l }}</span>}
                      @if (c.supplier) {<span class="muted" style="display:block;font-size:13px">{{ w.from(c.supplier, c.reference) }}</span>}
                      @if (c.dealt; as x) {<span style="display:block" [attr.data-testid]="'background-dealt-' + c.id">{{ w.note(x.by, when(x.at), x.note) }}</span>}</td>
                  </tr>
                }
              </tbody></table>
          </div>
        </details>
      }
    </div>
  `,
})
export class ListingBackground {
  readonly staff = inject(Staff);
  readonly lotId = input.required<number>();
  readonly view = input.required<StaffBackground>();
  /** what the API said (its note), once it's done */
  readonly done = output<unknown>();

  readonly w = LISTING_PAGE.background;
  readonly when = (iso: string | null | undefined) => dateTime(iso);
  /** recorded as stolen, and nobody's said what was done about the latest record of it */
  readonly stolen = computed(() => { const v = this.view(), last = v.checks.find((c) => c.status === 'done' && !!c.records_at); return !!v.now?.stolen && !!last && !last.dealt; });

  /** what came back, a line each */
  said(c: AskedBackground): string[] {
    if (c.status === 'waiting') return [this.w.waiting(c.tries)];
    if (c.status === 'skipped') return [this.w.skipped];
    if (c.status === 'failed') return [c.problem ? `${this.w.failed}: ${c.problem}` : this.w.failed];
    const out: string[] = c.copied ? [this.w.copied] : [];
    if (c.records_at && c.matched === false) out.push(this.w.unmatched(c.is));
    else if (c.records_at) out.push(...backgroundRows({ ...c, state: 'done' }).filter((r) => r.key !== 'owing' && r.look !== 'none').map((r) => r.text));
    if (c.owing_at) out.push(c.owing ? (c.holders?.length ? this.w.owed(c.holders.join(', ')) : BACKGROUND.owingYes) : BACKGROUND.owingNo);
    return out;
  }
}
