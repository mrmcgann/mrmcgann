import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import type { FinanceOfferView, SpecialOfferView } from '@/lib/listingOffers';
import { Modal } from './modal';
import { Photo } from './photo';

/**
 * A business's special offer on its listing (migration 163), the reference site's way: what it is beside the price, and the
 * details, its last day and who stands behind it when it's opened. Every word comes from the API, which writes it from what
 * the business typed (specialView() in src/lib/listingOffers.ts). `still` is the dealer's preview: it opens, and nothing in it
 * goes anywhere.
 */
@Component({
  selector: 'tb-special-offer',
  imports: [Modal, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let o = offer();
    <button type="button" class="so" aria-haspopup="dialog" (click)="open.set(true)" data-testid="special-offer">
      <span class="so-tag">{{ o.tag }}</span>
      <b>{{ o.title }}</b>
      @if (o.subtitle) { <span>{{ o.subtitle }}</span> }
      <span class="so-see">{{ o.see }}</span>
    </button>
    @if (open()) {
      <tb-modal [reading]="true" [title]="o.title" described="special-offer-about" (closed)="open.set(false)">
        @if (o.subtitle) { <b style="font-size:18px">{{ o.subtitle }}</b> }
        @if (o.picture; as src) { <img class="so-pic" [tbPhoto]="src" photoSizes="auto, (max-width: 640px) calc(100vw - 80px), 520px" alt="" loading="lazy" data-testid="special-offer-picture" /> }
        <p id="special-offer-about" class="so-body" data-testid="special-offer-body">{{ o.body }}</p>
        <b data-testid="special-offer-until">{{ o.until }}</b>
        <span class="muted" style="font-size:15px">{{ o.foot }}</span>
        @if (o.link; as l) {
          @if (still()) { <span class="blue" style="font-weight:700">{{ l.label }}</span> }
          @else { <a class="blue" style="font-weight:700" [href]="l.href" target="_blank" rel="noopener noreferrer nofollow" data-testid="special-offer-link">{{ l.label }}</a> }
        }
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          @if (o.ask; as a) { @if (ask()) { <button type="button" class="btn btn-dark" (click)="askNow(a.text)" data-testid="special-offer-ask">{{ a.label }}</button> } }
          <button type="button" class="btn btn-soft" (click)="open.set(false)" data-testid="special-offer-close">Close</button>
        </div>
      </tb-modal>
    }
  `,
  styles: `
    .so{display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%;min-width:0;text-align:left;border:0;border-radius:24px;padding:20px 22px;background:var(--sun);color:var(--ink);font:inherit;font-size:15px;cursor:pointer}
    .so b{font-size:21px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;overflow-wrap:anywhere}
    .so span{overflow-wrap:anywhere}
    .so-tag{font-size:13px;font-weight:700}
    .so-see{font-weight:700;margin-top:4px}
    .so:hover .so-see{text-decoration:underline}
    .so-pic{display:block;width:100%;height:auto;border-radius:18px}
    .so-body{margin:0;white-space:pre-line;overflow-wrap:anywhere}
  `,
})
export class SpecialOffer {
  readonly offer = input.required<SpecialOfferView>();
  /** whether whoever's looking can email the business about it from this page */
  readonly ask = input(false);
  readonly still = input(false);
  /** "Ask about this offer": what the email to the business starts with */
  readonly asked = output<string>();
  readonly open = signal(false);

  askNow(text: string) {
    this.open.set(false);
    this.asked.emit(text);
  }
}

/**
 * A business's finance offer on its listing (migration 163): what it comes to a week on this price, with its interest rate and
 * its comparison rate under it at the same size, and what they're worked out on straight under them, the comparison rate's
 * warning included (National Credit Code ss 160 to 164: never smaller, further away or a tap from the rate). The rest is
 * "About this finance". The API works it all out and says it (financeView()).
 */
@Component({
  selector: 'tb-finance-offer',
  imports: [Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let o = offer();
    <div class="fo-head"><span class="muted" style="font-size:14px;font-weight:600">{{ o.tag }}</span><b data-testid="finance-offer-title">{{ o.title }}</b>@if (o.subtitle) { <span>{{ o.subtitle }}</span> }</div>
    <dl class="fo-figs" data-testid="finance-offer-figures">
      @for (f of o.figures; track f.label) { <div class="fo-fig"><dt>{{ f.label }}</dt><dd>{{ f.value }}</dd></div> }
    </dl>
    <span class="hint" style="margin:0" data-testid="finance-offer-note">{{ o.note }}</span>
    <button type="button" class="linkbtn" style="align-self:flex-start;font-weight:700" aria-haspopup="dialog" (click)="open.set(true)" data-testid="finance-offer-about">{{ o.see }}</button>
    @if (o.ask; as a) { @if (ask()) { <button type="button" class="btn btn-dark" style="height:46px;font-size:15px" (click)="asked.emit()" data-testid="finance-offer-ask">{{ a }}</button> } }
    @if (open()) {
      <tb-modal [reading]="true" [title]="o.about" described="finance-offer-what" (closed)="open.set(false)">
        <b id="finance-offer-what" style="font-size:18px">{{ o.tag }}: {{ o.title }}</b>
        <dl class="fo-rows" data-testid="finance-offer-rows">
          @for (r of o.rows; track r.label) { <div><dt>{{ r.label }}</dt><dd>{{ r.value }}</dd></div> }
        </dl>
        <span class="hint" style="margin:0">{{ o.note }}</span>
        @if (o.conditions) { <p class="fo-cond" data-testid="finance-offer-conditions">{{ o.conditions }}</p> }
        @for (w of o.who; track w) { <span style="font-size:15px">{{ w }}</span> }
        <b>{{ o.until }}</b>
        @if (o.link; as l) {
          @if (still()) { <span class="blue" style="font-weight:700">{{ l.label }}</span> }
          @else { <a class="blue" style="font-weight:700" [href]="l.href" target="_blank" rel="noopener noreferrer nofollow" data-testid="finance-offer-link">{{ l.label }}</a> }
        }
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          @if (o.ask; as a) { @if (ask()) { <button type="button" class="btn btn-dark" (click)="askNow()" data-testid="finance-offer-ask-about">{{ a }}</button> } }
          <button type="button" class="btn btn-soft" (click)="open.set(false)" data-testid="finance-offer-close">Close</button>
        </div>
      </tb-modal>
    }
  `,
  styles: `
    .fo-head{display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}
    .fo-head b{font-size:19px;line-height:1.25;letter-spacing:-0.02em}
    /* the weekly amount, its rate and its comparison rate, a line each: one size, one weight, one colour (none more prominent) */
    .fo-figs{margin:0;padding:4px 18px;background:#FFFFFF;border-radius:18px;display:flex;flex-direction:column}
    .fo-fig{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 14px;padding:11px 0;border-bottom:1px solid var(--line)}
    .fo-fig:last-child{border-bottom:0}
    .fo-fig dt{font-size:15px;color:var(--muted);font-weight:600}
    .fo-fig dd{margin:0;font-size:20px;font-weight:800;letter-spacing:-0.02em;line-height:1.2}
    .fo-rows{margin:0;display:flex;flex-direction:column}
    .fo-rows div{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}
    .fo-rows dt{color:var(--muted)}
    .fo-rows dd{margin:0;font-weight:600;overflow-wrap:anywhere}
    .fo-cond{margin:0;white-space:pre-line;overflow-wrap:anywhere}
  `,
})
export class FinanceOffer {
  readonly offer = input.required<FinanceOfferView>();
  readonly ask = input(false);
  readonly still = input(false);
  /** "Ask about finance": a finance enquiry to the business */
  readonly asked = output<void>();
  readonly open = signal(false);

  askNow() {
    this.open.set(false);
    this.asked.emit();
  }
}
