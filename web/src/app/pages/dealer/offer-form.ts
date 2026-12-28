import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  COMPARISON_BASES, LISTING_OFFERS_PAGE, LISTING_OFFER_LIMITS, OFFER_TERMS, addDays, basisFor, draftComparison, draftFinance, draftPrice, draftSpecial, offerProblem, rateText,
  type DealerOffer, type ListingOfferKind, type ListingOffersData, type OfferContext, type OfferForm, type OfferState,
} from '@/lib/listingOffers';
import { money } from '@/lib/format';
import { cleanPhoto } from '@/lib/photoPrep';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { FinanceOffer, SpecialOffer } from '../../shared/listing-offer';
import { Photo } from '../../shared/photo';

/** What a saved offer comes back as: where it's up to, and the page as it is now. */
export interface OfferSaved { id: number; state: OfferState; page: ListingOffersData }

/** The biggest picture sent as it is; a bigger one is drawn again smaller first. */
const PICTURE_BYTES = 900 * 1024;

/**
 * Making a special offer or a finance offer, or changing one (migration 163): what buyers read, when it ends, which listings
 * it's for and, for finance, its figures, checked here first by offerProblem() and then by listing_offer_save() in the same
 * words. Beside it, what buyers would see, drawn by the listing page's own parts. Every save needs the business's word that
 * it's right, so the box is never ticked for them.
 */
@Component({
  selector: 'tb-offer-form',
  imports: [SpecialOffer, FinanceOffer, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .of{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:24px 28px;align-items:start;border-top:1px solid var(--line);padding-top:20px}
    .of-main{display:flex;flex-direction:column;gap:16px;min-width:0}
    .of-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:14px;align-items:end}
    .of-three{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:14px;align-items:end}
    .of .checkrow input{flex:none}
    .of h4{margin:6px 0 0;font-size:16px;font-weight:800}
    .of-see{display:flex;flex-direction:column;gap:12px;min-width:0;position:sticky;top:16px}
    .of-pic{display:block;width:100%;max-width:320px;height:auto;border-radius:14px}
    .of-file{position:relative;overflow:hidden;height:44px;font-size:15px;cursor:pointer}
    .of-file input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
    .of-file:focus-within{outline:3px solid #2F5BFF;outline-offset:2px}
  `,
  template: `
    @let f = form();
    <form class="of" (submit)="save($event)" novalidate [attr.aria-label]="heading()" data-testid="offer-form">
      <div class="of-main">
        <h3 tabindex="-1" style="margin:0;font-size:20px;font-weight:800;outline:0" data-testid="offer-form-title">{{ heading() }}</h3>
        @if (finance()) {
          <label class="field"><span>{{ w.lender }}</span>
            <select class="input" (change)="pickLender($any($event.target).value)" data-testid="of-lender">
              @if (!lender()) { <option value="" selected></option> }
              @for (l of lenders(); track l.id) { <option [value]="l.id" [selected]="l.id === f.lender">{{ l.name }}{{ l.status === 'asked' ? ' ' + w.lenderWaiting : '' }}</option> }
            </select></label>
          <label class="checkrow"><input type="checkbox" [checked]="!!f.business_only" [disabled]="lender()?.how === 'business'" (change)="set({ business_only: $any($event.target).checked })" data-testid="of-business" />{{ w.businessOnly }}</label>
          <span class="hint" style="margin:-8px 0 0">{{ w.businessOnlyHint }}</span>
        }
        <label class="field"><span>{{ w.name }}</span>
          <input class="input" [value]="f.name" [attr.maxlength]="max.nameMax" autocomplete="off" (input)="set({ name: $any($event.target).value })" data-testid="of-name" /><span class="hint">{{ w.nameHint }}</span></label>
        <label class="field"><span>{{ w.titleLabel }}</span>
          <input class="input" [value]="f.title" [attr.maxlength]="max.titleMax" autocomplete="off" (input)="set({ title: $any($event.target).value })" data-testid="of-title" /><span class="hint">{{ finance() ? w.titleHintFinance : w.titleHintSpecial }}</span></label>
        <label class="field"><span>{{ w.subtitle }}</span>
          <input class="input" [value]="f.subtitle ?? ''" [attr.maxlength]="max.subtitleMax" autocomplete="off" (input)="set({ subtitle: $any($event.target).value })" data-testid="of-subtitle" /></label>
        @if (!finance()) {
          <label class="field"><span>{{ w.body }}</span>
            <textarea class="input" rows="5" style="height:auto;padding:14px 18px" [value]="f.body ?? ''" [attr.maxlength]="max.bodyMax" (input)="set({ body: $any($event.target).value })" data-testid="of-body"></textarea><span class="hint">{{ w.bodyHint }}</span></label>
          <div class="field"><span>{{ w.picture }}</span>
            @if (picture(); as src) { <img class="of-pic" [tbPhoto]="src" photoSizes="320px" alt="" data-testid="of-picture" /> }
            <div style="display:flex;gap:10px 16px;flex-wrap:wrap;align-items:center">
              <label class="btn btn-soft of-file">{{ uploading() ? w.uploading : f.picture ? w.pictureChange : w.pictureAdd }}
                <input type="file" accept="image/jpeg,image/png,image/webp" [disabled]="uploading()" (change)="upload($event)" data-testid="of-picture-file" /></label>
              @if (f.picture) { <button type="button" class="linkbtn" (click)="dropPicture()" data-testid="of-picture-off">{{ w.pictureRemove }}</button> }
            </div>
            <span class="hint">{{ w.pictureHint }}</span>
            @if (pictureProblem(); as p) { <span class="errmsg" role="alert" data-testid="of-picture-problem">{{ p }}</span> }
          </div>
        } @else {
          <div class="of-three">
            <label class="field"><span>{{ w.rate }}</span>
              <input class="input" inputmode="decimal" autocomplete="off" [value]="f.rate ?? ''" (input)="set({ rate: $any($event.target).value })" data-testid="of-rate" /></label>
            <label class="field"><span>{{ w.setup }}</span>
              <input class="input" inputmode="decimal" autocomplete="off" [value]="f.setup ?? ''" (input)="set({ setup: $any($event.target).value })" data-testid="of-setup" /></label>
            <label class="field"><span>{{ w.monthly }}</span>
              <input class="input" inputmode="decimal" autocomplete="off" [value]="f.monthly ?? ''" (input)="set({ monthly: $any($event.target).value })" data-testid="of-monthly" /></label>
          </div>
          <span class="hint" style="margin:-8px 0 0">{{ w.rateHint }}</span>
          @if (!f.business_only) {
            <div class="of-two">
              <label class="field"><span>{{ w.comparison }}</span>
                <input class="input" inputmode="decimal" autocomplete="off" [value]="f.comparison ?? ''" (input)="set({ comparison: $any($event.target).value })" data-testid="of-comparison" /></label>
              <label class="field"><span>{{ w.basis }}</span>
                <select class="input" (change)="set({ basis: +$any($event.target).value })" data-testid="of-basis">
                  @for (b of bases; track b.amount) { <option [value]="b.amount" [selected]="b.amount === f.basis">{{ b.words }}</option> }
                </select></label>
            </div>
            <span class="hint" style="margin:-8px 0 0" data-testid="of-comparison-hint">{{ comparisonHint() }} {{ w.basisHint }}</span>
          }
          <div class="of-three">
            <label class="field"><span>{{ w.deposit }}</span>
              <input class="input" inputmode="numeric" autocomplete="off" [value]="f.deposit ?? ''" (input)="set({ deposit: $any($event.target).value })" data-testid="of-deposit" /></label>
            <label class="field"><span>{{ w.term }}</span>
              <select class="input" (change)="set({ term: +$any($event.target).value })" data-testid="of-term">
                @for (t of terms; track t) { <option [value]="t" [selected]="t === f.term">{{ w.years(t / 12) }}</option> }
              </select></label>
            <label class="field"><span>{{ w.balloon }}</span>
              <input class="input" inputmode="numeric" autocomplete="off" [value]="f.balloon ?? ''" (input)="set({ balloon: $any($event.target).value })" data-testid="of-balloon" /></label>
          </div>
          <label class="checkrow"><input type="checkbox" [checked]="!!f.secured" (change)="set({ secured: $any($event.target).checked })" data-testid="of-secured" />{{ w.secured }}</label>
          <label class="field"><span>{{ w.conditions }}</span>
            <textarea class="input" rows="3" style="height:auto;padding:14px 18px" [value]="f.conditions ?? ''" [attr.maxlength]="max.conditions" (input)="set({ conditions: $any($event.target).value })" data-testid="of-conditions"></textarea><span class="hint">{{ w.conditionsHint }}</span></label>
        }
        <label class="field"><span>{{ finance() ? w.linkApply : w.link }}</span>
          <input class="input" type="url" inputmode="url" autocomplete="off" maxlength="200" placeholder="https://" [value]="f.link ?? ''" (input)="set({ link: $any($event.target).value })" data-testid="of-link" /><span class="hint">{{ w.linkHint }}</span></label>
        <label class="field" style="max-width:260px"><span>{{ w.last }}</span>
          <input class="input" type="date" [attr.min]="data().today" [attr.max]="latest()" [value]="f.last_day" (change)="set({ last_day: $any($event.target).value })" data-testid="of-last" /></label>
        <span class="hint" style="margin:-8px 0 0">{{ w.lastHint }}</span>
        <h4>{{ w.only }}</h4>
        <div class="of-three">
          <label class="field"><span>{{ w.minYear }}</span>
            <input class="input" inputmode="numeric" maxlength="4" autocomplete="off" [value]="f.min_year ?? ''" (input)="set({ min_year: $any($event.target).value })" data-testid="of-min-year" /></label>
          <label class="field"><span>{{ w.minPrice }}</span>
            <input class="input" inputmode="numeric" autocomplete="off" [value]="f.min_price ?? ''" (input)="set({ min_price: $any($event.target).value })" data-testid="of-min-price" /></label>
          <label class="field"><span>{{ w.maxPrice }}</span>
            <input class="input" inputmode="numeric" autocomplete="off" [value]="f.max_price ?? ''" (input)="set({ max_price: $any($event.target).value })" data-testid="of-max-price" /></label>
        </div>
        <label class="checkrow"><input type="checkbox" [checked]="!!f.auto" (change)="set({ auto: $any($event.target).checked })" data-testid="of-auto" />{{ w.auto }}</label>
        <span class="hint" style="margin:-8px 0 0">{{ w.autoHint }} @if (f.auto) { @if (usual(); as u) { <span data-testid="of-swap">{{ w.autoSwap(u) }}</span> } }</span>
      </div>
      <div class="of-see">
        <h4 style="margin-top:0">{{ w.preview }}</h4>
        @if (finance()) {
          @if (financeView(); as v) {
            <span class="hint" style="margin:0" data-testid="of-preview-on">{{ w.previewOn(price()) }}</span>
            <div class="soft" style="display:flex;flex-direction:column;gap:12px" data-testid="of-preview"><tb-finance-offer [offer]="v" [still]="true" /></div>
          } @else { <span class="muted" data-testid="of-preview-none">{{ w.previewFill }}</span> }
        } @else {
          @if (specialView(); as v) { <div data-testid="of-preview"><tb-special-offer [offer]="v" [still]="true" /></div> }
          @else { <span class="muted" data-testid="of-preview-none">{{ w.previewFill }}</span> }
        }
        <h4>{{ w.confirmed }}</h4>
        <label class="checkrow"><input type="checkbox" [checked]="!!f.confirm" (change)="set({ confirm: $any($event.target).checked })" data-testid="of-confirm" />{{ finance() ? w.confirmFinance : w.confirmSpecial }}</label>
        @if (error(); as e) { <span class="errmsg" role="alert" data-testid="of-error">{{ e }}</span> }
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:48px" [disabled]="saving() || uploading()" data-testid="of-save">{{ saving() ? w.saving : w.save }}</button>
          <button type="button" class="btn btn-soft" style="height:48px" (click)="cancelled.emit()" data-testid="of-cancel">{{ w.cancel }}</button>
        </div>
      </div>
    </form>
  `,
})
export class OfferFormBox {
  private readonly api = inject(Api);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly kind = input.required<ListingOfferKind>();
  /** the one being changed, or null for a new one */
  readonly offer = input<DealerOffer | null>(null);
  readonly data = input.required<ListingOffersData>();
  readonly saved = output<OfferSaved>();
  readonly cancelled = output<void>();

  readonly w = LISTING_OFFERS_PAGE;
  readonly max = LISTING_OFFER_LIMITS;
  readonly terms = OFFER_TERMS;
  readonly bases = [COMPARISON_BASES[30000], COMPARISON_BASES[10000]];
  readonly form = signal<OfferForm>({ kind: 'special', name: '', title: '', last_day: '' });
  readonly picture = signal<string | null>(null);
  readonly pictureProblem = signal<string | null>(null);
  readonly uploading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly finance = computed(() => this.kind() === 'finance');
  readonly heading = computed(() => (this.finance() ? this.w.makeFinance : this.w.makeSpecial));
  /** the lenders it can be from: checked, or waiting for us to */
  readonly lenders = computed(() => this.data().lenders.filter((l) => l.status === 'approved' || l.status === 'asked'));
  readonly lender = computed(() => this.lenders().find((l) => l.id === this.form().lender) ?? null);
  readonly latest = computed(() => addDays(this.data().today, LISTING_OFFER_LIMITS.days));
  /** the other offer of its kind that's on every listing now, which this one would take over from */
  readonly usual = computed(() => this.data().offers.find((o) => o.kind === this.kind() && o.auto && o.id !== this.offer()?.id)?.name ?? null);
  readonly comparisonHint = computed(() => { const is = draftComparison(this.form()); return is == null ? this.w.comparisonBlank : this.w.comparisonHint(rateText(is)); });
  private readonly context = computed<OfferContext>(() => ({ store: this.data().store.name, state: this.data().store.state, ask: false, on: 'asking' }));
  private readonly shownPrice = computed(() => draftPrice(this.form(), this.data().listings));
  readonly price = computed(() => money(this.shownPrice()));
  readonly specialView = computed(() => draftSpecial(this.form(), this.context(), this.picture()));
  readonly financeView = computed(() => draftFinance(this.form(), this.context(), this.lender(), this.shownPrice()));

  constructor() {
    afterNextRender(() => {
      this.fill();
      this.host.nativeElement.querySelector<HTMLElement>('h3')?.focus();
    });
  }

  /** as it's kept, or a new one with what most have */
  private fill(): void {
    const o = this.offer(), d = this.data(), s = (v: unknown) => (v == null ? '' : String(v));
    if (o) {
      this.form.set({
        id: o.id, kind: o.kind, name: o.name, title: o.title, subtitle: s(o.subtitle), body: s(o.body), link: s(o.link), picture: o.picture ?? null, last_day: o.last_day, auto: o.auto,
        min_year: s(o.min_year), min_price: s(o.min_price), max_price: s(o.max_price), lender: this.lenders().some((l) => l.id === o.lender) ? o.lender : null, business_only: !!o.business_only,
        rate: s(o.rate), comparison: s(o.comparison), basis: o.basis ?? basisFor(d.listings), secured: o.secured ?? true, deposit: s(o.deposit ?? 0), term: o.term ?? 60, balloon: s(o.balloon ?? 0),
        setup: s(o.setup), monthly: s(o.monthly), conditions: s(o.conditions), confirm: false,
      });
      this.picture.set(o.picture_url);
      return;
    }
    const lender = this.lenders()[0];
    this.form.set({
      kind: this.kind(), name: '', title: '', subtitle: '', body: '', link: '', picture: null, last_day: addDays(d.today, 30), auto: !this.usual(), min_year: '', min_price: '', max_price: '',
      lender: lender?.id ?? null, business_only: lender?.how === 'business', rate: '', comparison: '', basis: basisFor(d.listings), secured: true, deposit: '0', term: 60, balloon: '0', setup: '', monthly: '', conditions: '', confirm: false,
    });
  }

  set(patch: Partial<OfferForm>): void {
    this.form.update((f) => ({ ...f, ...patch }));
    this.error.set(null);
  }

  /** a lender that only lends to businesses makes it for businesses */
  pickLender(id: string): void {
    const l = this.lenders().find((x) => String(x.id) === id);
    this.set({ lender: l?.id ?? null, ...(l?.how === 'business' ? { business_only: true } : {}) });
  }

  dropPicture(): void {
    this.set({ picture: null });
    this.picture.set(null);
    this.pictureProblem.set(null);
  }

  async upload(e: Event): Promise<void> {
    const box = e.target as HTMLInputElement, file = box.files?.[0];
    box.value = '';
    if (!file) return;
    this.uploading.set(true);
    this.pictureProblem.set(null);
    try {
      const body = new FormData();
      body.set('file', file.size > PICTURE_BYTES ? await cleanPhoto(file, 1600) : file);
      const d = await firstValueFrom(this.api.post<{ path: string; url: string }>('/api/dealer/special-offers/picture', body));
      this.set({ picture: d.path });
      this.picture.set(d.url);
    } catch (x) {
      this.pictureProblem.set(errorText(x));
    } finally {
      this.uploading.set(false);
    }
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    const f = this.form(), wrong = offerProblem(f, this.data().today, this.lenders());
    this.error.set(wrong);
    if (wrong) return;
    this.saving.set(true);
    try {
      this.saved.emit(await firstValueFrom(this.api.post<OfferSaved>('/api/dealer/special-offers', { op: 'save', offer: f })));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }
}
