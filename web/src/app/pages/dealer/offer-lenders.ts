import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LENDER_HOWS, LISTING_OFFERS_PAGE, lenderProblem, type DealerLender, type LenderForm, type ListingOffersData } from '@/lib/listingOffers';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

const EMPTY: LenderForm = { name: '', licence: '', how: '', own_no: '' };

/**
 * A business's lenders (migration 163): each one it can make finance offers from, once our team has checked its credit licence
 * and how the business is allowed to arrange its loans. Sending one to be checked, and taking one off (asked on the page: its
 * offers stop showing at once). One our team didn't add, or took off, says why for 90 days.
 */
@Component({
  selector: 'tb-offer-lenders',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ln{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .ln li{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .ln li:last-child{border-bottom:0}
    .ln-what{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0;overflow-wrap:anywhere}
    .ln-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;flex-basis:100%;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .ln-ask span{flex:1 1 240px;font-weight:600}
    .ln-small{height:40px;padding:0 14px;font-size:14px}
    .ln-how{display:flex;flex-direction:column;gap:12px;border:0;margin:0;padding:0;min-width:0}
    .ln-how legend{font-weight:600;padding:0 0 8px}
    .ln-how label{display:flex;gap:10px;align-items:flex-start;font-weight:600;font-size:15px}
    .ln-how input{width:20px;height:20px;flex:none;accent-color:#2F5BFF}
    .ln-how span{display:flex;flex-direction:column;gap:2px}
    .ln-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px}
  `,
  template: `
    <div class="admin-card dl-card" role="region" aria-labelledby="ln-h" data-testid="offer-lenders">
      <h3 id="ln-h">{{ w.lenders }}</h3>
      <span class="hint" style="margin:0">{{ w.lendersLede }}</span>
      @if (problem(); as p) { <span class="errmsg" role="alert" data-testid="ln-problem">{{ p }}</span> }
      @if (data().lenders.length) {
        <ul class="ln">
          @for (l of data().lenders; track l.id) {
            <li [attr.data-testid]="'ln-' + l.id">
              <div class="ln-what">
                <b>{{ l.name }}</b>
                <span class="muted" style="font-size:14px">{{ w.lenderLine(l) }}</span>
                <span style="font-size:14px;font-weight:600" [attr.data-testid]="'ln-status-' + l.id">{{ w.lenderStatus[l.status] }}</span>
                @if (l.why) { <span style="font-size:14px" [attr.data-testid]="'ln-why-' + l.id">{{ w.lenderWhy(l.why) }}</span> }
              </div>
              @if (open(l) && leaving() !== l.id) { <button type="button" class="btn btn-soft ln-small" [disabled]="busy()" (click)="leaving.set(l.id)" [attr.aria-label]="w.lenderOff + ': ' + l.name" [attr.data-testid]="'ln-off-' + l.id">{{ w.lenderOff }}</button> }
              @if (leaving() === l.id) {
                <div class="ln-ask" role="alert" [attr.data-testid]="'ln-off-ask-' + l.id">
                  <span>{{ w.lenderOffAsk }}</span>
                  <button type="button" class="btn btn-dark ln-small" [disabled]="busy()" (click)="off(l)" [attr.data-testid]="'ln-off-yes-' + l.id">{{ w.lenderOffYes }}</button>
                  <button type="button" class="btn btn-soft ln-small" (click)="leaving.set(null)">{{ w.keep }}</button>
                </div>
              }
            </li>
          }
        </ul>
      } @else { <p class="muted" style="margin:0" data-testid="ln-none">{{ w.lendersNone }}</p> }
      @if (adding(); as f) {
        <form (submit)="send($event)" novalidate style="display:flex;flex-direction:column;gap:16px;border-top:1px solid var(--line);padding-top:18px" data-testid="ln-form">
          <div class="ln-two">
            <label class="field"><span>{{ w.lenderName }}</span><input class="input" maxlength="60" autocomplete="off" [value]="f.name" (input)="set({ name: $any($event.target).value })" data-testid="ln-name" /></label>
            @if (f.how !== 'business') {
              <label class="field"><span>{{ w.lenderLicence }}</span><input class="input" inputmode="numeric" maxlength="12" autocomplete="off" [value]="f.licence ?? ''" (input)="set({ licence: $any($event.target).value })" data-testid="ln-licence" /></label>
            }
          </div>
          <fieldset class="ln-how">
            <legend>{{ w.lenderHow }}</legend>
            @for (h of hows; track h.key) {
              <label><input type="radio" name="ln-how" [value]="h.key" [checked]="f.how === h.key" (change)="set({ how: h.key })" [attr.data-testid]="'ln-how-' + h.key" /><span>{{ h.name }}<small class="muted" style="font-size:14px;font-weight:500">{{ h.hint }}</small></span></label>
            }
          </fieldset>
          @if (f.how === 'licence' || f.how === 'rep') {
            <label class="field" style="max-width:320px"><span>{{ f.how === 'rep' ? w.ownRep : w.ownLicence }}</span><input class="input" inputmode="numeric" maxlength="12" autocomplete="off" [value]="f.own_no ?? ''" (input)="set({ own_no: $any($event.target).value })" data-testid="ln-own" /></label>
          }
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="ln-error">{{ e }}</span> }
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn btn-dark" style="height:46px" [disabled]="busy()" data-testid="ln-send">{{ busy() ? w.saving : w.lenderAsk }}</button>
            <button type="button" class="btn btn-soft" style="height:46px" (click)="adding.set(null)">{{ w.cancel }}</button>
          </div>
        </form>
      } @else {
        <div><button type="button" class="btn btn-soft" style="height:46px" (click)="adding.set({ name: '', licence: '', how: '', own_no: '' }); error.set(null)" data-testid="ln-add">{{ w.lenderAdd }}</button></div>
      }
    </div>
  `,
})
export class OfferLenders {
  private readonly api = inject(Api);
  readonly data = input.required<ListingOffersData>();
  /** the page as it is once a lender's been sent or taken off */
  readonly changed = output<ListingOffersData>();
  readonly w = LISTING_OFFERS_PAGE;
  readonly hows = LENDER_HOWS;
  readonly adding = signal<LenderForm | null>(null);
  readonly leaving = signal<number | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly problem = signal<string | null>(null);

  open(l: DealerLender): boolean { return l.status === 'asked' || l.status === 'approved'; }

  set(patch: Partial<LenderForm>): void {
    this.adding.update((f) => ({ ...(f ?? EMPTY), ...patch }));
    this.error.set(null);
  }

  async send(e: Event): Promise<void> {
    e.preventDefault();
    const f = this.adding();
    if (!f) return;
    const wrong = lenderProblem(f);
    this.error.set(wrong);
    if (wrong) return;
    if (await this.post({ op: 'lender', ...f }, (x) => this.error.set(x))) this.adding.set(null);
  }

  async off(l: DealerLender): Promise<void> {
    this.problem.set(null);
    if (await this.post({ op: 'lender-off', id: l.id }, (x) => this.problem.set(x))) this.leaving.set(null);
  }

  private async post(body: object, failed: (why: string) => void): Promise<boolean> {
    this.busy.set(true);
    try {
      this.changed.emit((await firstValueFrom(this.api.post<{ page: ListingOffersData }>('/api/dealer/special-offers', body))).page);
      return true;
    } catch (x) {
      failed(errorText(x));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
