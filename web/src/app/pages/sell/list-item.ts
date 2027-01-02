import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CAT, CATEGORIES, makesFor, modelsFor, partMakes, partModels } from '@/lib/vehicles';
import { FUELS, TRANSMISSIONS } from '@/lib/sellForm';
import { IDENTITY, hasBackground } from '@/lib/background';
import { DISCOVER_ORDER, MARKET_SELLER_ACKS } from '@/lib/marketplace';
import {
  BLANK_LISTING, EDIT_NOTE, EDIT_NOTE_ASKING, EDIT_NOTE_BUY, EDIT_WORDS, LIST_STEPS, PAY_METHODS, PICKUP, SALE_KINDS, STATES, detailFields, editLockHint, editProblem,
  fillFromTitle, filledIn, saleKindsFor,
  isPartsCategory, listingProblem, offerTitle, pickCondition, stepProblem, suggestTitle, type ListingForm, type PayMethod, type SaleKind, type ShipOption, type TitleFill,
} from '@/lib/listItem';
import { moneyAuto } from '@/lib/format';
import { CONDITION_WORDS, conditionFrom, conditionsFor, type Condition } from '@/lib/newOrUsed';
import { SHIP_MAX, destOnly } from '@/lib/shipping';
import { BLANK_PARCEL, parcelDraft, parcelFrom, parcelProblem, withEstimate, type EstimateOption, type Parcel, type ParcelDraft } from '@/lib/courier';
import { DEFAULT_RUN_DAYS, RUN_DAYS_MAX, RUN_DAYS_MIN, classifiedDays, closeAt, closeLabel, hourLabel } from '@/lib/listingPlans';
import { phoneShown } from '@/lib/buyWords';
import { ACCOUNT_PAY } from '@/lib/billing';
import { LIST_PAGE, LIST_WORDS, partAsks } from '@/lib/sellWords';
import { TEMPLATES_PAGE, type ShippingTemplate } from '@/lib/shipTemplates';
import { MEMBERSHIP_WORDS, sellingAsLine } from '@/lib/memberWords';
import { SELL_OFFERS } from '@/lib/makeOffer';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorCode, errorText } from '../../core/errors';
import { CarArt } from '../../shared/car-art';
import { CostInput } from '../../shared/cost-input';
import { CourierEstimate } from '../../shared/courier-estimate';
import { ListPhotos, type ListPhoto } from '../../shared/list-photos';
import { PlanPicker } from '../../shared/plan-picker';
import { DescribeBox } from '../../shared/describe-box';
import { startForm } from '@/lib/carValue';
import type { GuideUse } from '@/lib/priceGuide';
import { PRICE_STEP, beforeGst, fullPrice, priceShows, priceTypeOf, priceTypesFor, type PriceType } from '@/lib/priceWays';
import { PriceGuideBox } from '../../shared/price-guide';
import { TitleIdeas, type TitleSays } from '../../shared/title-ideas';
import type { CategoryIdea } from '@/lib/titleCategory';

type Step = (typeof LIST_STEPS)[number][0];
type Key = keyof ListingForm;
/** GET /api/listings?id=: a draft of theirs, or their live listing to change. */
interface Draft {
  id: number; status: string; form: ListingForm; photos: ListPhoto[]; confirmed: boolean; address: string; addressNotes: string;
  bank: { name: string; bsb: string; account: string; payid: string } | null; mediaMax: number;
  /** its YouTube video's id, and whether parts and gear can have one (a store on show: migration 124) */
  video?: string | null; videoStore?: boolean;
  /** how this seller's asking prices can show (migration 164): in full, and with a dealer package plus GST or on application */
  priceWays?: string[];
  edit: { state: 'open' | 'bids' | 'sold' | 'closed'; locks: Key[]; closes: string | null } | null;
  /** the shipping template it's on (migration 92) */
  shipTemplate?: number | null;
  /** what it'll be sent in (migration 162) */
  parcel?: Parcel | null;
}

/** The last step's own answers: their member name, where it is, the account their buyer pays into. */
type ConfirmForm = { memberName: string; address: string; addressNotes: string; bankName: string; bsb: string; account: string; payid: string };

const EDIT_STEPS: Step[] = ['details', 'photos', 'price', 'delivery'];
const carsLike = (c: string) => ['cars', 'specialist-cars', 'wrecked-cars'].includes(c);
const makesOf = (c: string) => (carsLike(c) ? [...new Set([...makesFor('cars'), ...makesFor('utes'), ...makesFor('vans')])].sort()
  : isPartsCategory(c) ? partMakes(c) : makesFor(c as Parameters<typeof makesFor>[0]));
const modelsOf = (make: string, c: string) => (isPartsCategory(c) ? partModels(make, c)
  : carsLike(c) ? [...new Set([...modelsFor(make, 'cars'), ...modelsFor(make, 'utes'), ...modelsFor(make, 'vans')])] : modelsFor(make, c as Parameters<typeof modelsFor>[1]));

/**
 * List an item, the reference site's way (migration 52; the first website's /sell/new): what it is (its title, with the
 * categories it could go in: register section 105), the details, photos, the price and how long it runs, pick-up and
 * payment, the seller terms, then how it's shown and paying to list. And (migration
 * 57) a change to their live listing until the first bid: every part in one place, saved together. Every save goes
 * through the API, which keeps the rules (listItem.ts, word for word in C#).
 */
@Component({
  selector: 'tb-list-item-page',
  imports: [RouterLink, NgTemplateOutlet, CarArt, CostInput, CourierEstimate, ListPhotos, PlanPicker, DescribeBox, PriceGuideBox, TitleIdeas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:980px;padding:clamp(32px,5vw,64px) 16px;display:flex;flex-direction:column;gap:24px">
      @if (locked(); as l) {
        <h1 class="d2">{{ page.yours }}</h1>
        <div class="notice" data-testid="li-edit-locked">{{ l }}</div>
        <span style="display:flex;gap:16px;flex-wrap:wrap">
          <a class="more" [routerLink]="['/lot', id()]">{{ page.seeListing }}</a>
          <a class="more" routerLink="/sell/dashboard">{{ page.mine }}</a>
        </span>
        <!-- once there's a bid (or one's sold), its details stay but its photos and video can still change (the seller terms, section 3) -->
        @if ((edit()?.state === 'bids' || edit()?.state === 'sold') && id(); as lotId) {
          <tb-list-photos [lotId]="lotId" [initial]="photos()" [max]="mediaMax()" [category]="f().category" [video]="video()" [videoStore]="videoStore()" />
        }
      } @else if (ready()) {
        <div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:baseline">
          <h1 class="d2">{{ editing() ? page.edit : id() ? page.yours : page.new }}</h1>
          <a class="more" routerLink="/sell/dashboard">{{ page.mine }}</a>
        </div>
        @if (!me()?.profile?.authenticated) {
          <div class="notice" data-testid="li-auth-note">{{ page.authNote }} <a class="blue" routerLink="/account/balance" [queryParams]="{ back: here() }" style="font-weight:700">{{ page.topUp }}</a></div>
        }

        @if (planStep()) {
          <div class="li-sec" data-testid="li-plan">
            <ol class="li-steps" aria-label="Steps">@for (s of steps; track s[0]; let i = $index; let last = $last) { <li [class.on]="last" [class.li-done]="!last"><span class="n">{{ i + 1 }}</span><span class="l">{{ s[1] }}</span></li> }</ol>
            <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ page.planTitle }}</h2>
            <p class="muted" style="margin:0">{{ page.planLine }} <a class="blue" routerLink="/sell/new" [queryParams]="{ id: id(), step: 'details' }" (click)="show('details')">{{ page.changeDetails }}</a></p>
            <tb-plan-picker [lotId]="id()!" [hideRun]="true" [back]="here()" (done)="listed($event)" />
          </div>
        } @else if (editing()) {
          <div class="li" data-testid="list-item-edit">
            <p class="muted" style="margin:0">{{ editNote() }}</p>
            <nav class="seg" aria-label="Your listing" style="align-self:flex-start">
              @for (k of editSteps; track k) {
                <button type="button" [class.on]="k === step()" [attr.aria-current]="k === step() ? 'step' : null" (click)="show(k)" [attr.data-testid]="'li-tab-' + k">{{ label(k) }}</button>
              }
            </nav>
            <ng-container *ngTemplateOutlet="stepBody" />
            @if (err()) { <div class="notice bad" role="alert" data-testid="li-error">{{ err() }}</div> }
            @if (fee(); as fe) {
              <div class="notice" style="display:flex;flex-direction:column;gap:10px" role="alert" data-testid="li-fee">
                <span>{{ fe.text }}</span>
                <span style="display:flex;gap:10px;flex-wrap:wrap">
                  <button type="button" class="btn btn-blue" style="height:44px" (click)="saveEdit(fe.due)" [disabled]="busy()" data-testid="li-fee-pay">{{ busy() ? w.saving : fe.account ? accountPay.edit(fe.due) : w.payAndSave(fe.due) }}</button>
                  <button type="button" class="btn btn-soft" style="height:44px" (click)="fee.set(null)" [disabled]="busy()">{{ w.keepPrice }}</button>
                </span>
              </div>
            }
            @if (saved(); as sv) {
              <div class="notice ok" role="status" data-testid="li-saved">{{ sv }} <a class="blue" [routerLink]="['/lot', id()]" style="font-weight:700">{{ w.seeIt }}</a></div>
            }
            <div class="li-nav">
              <a class="btn btn-soft" routerLink="/sell/dashboard" [queryParams]="{ tab: 'active' }">{{ mineLabel }}</a>
              <button type="button" class="btn btn-blue" (click)="saveEdit()" [disabled]="busy()" data-testid="li-save">{{ busy() ? w.saving : w.save }}</button>
            </div>
          </div>
        } @else {
          <div class="li" data-testid="list-item">
            <ol class="li-steps" aria-label="Steps">
              @for (s of steps; track s[0]; let i = $index) {
                <li [class.on]="i === at()" [class.li-done]="i < at()" [attr.aria-current]="i === at() ? 'step' : null"><span class="n">{{ i + 1 }}</span><span class="l">{{ s[1] }}</span></li>
              }
            </ol>
            <ng-container *ngTemplateOutlet="stepBody" />
            @if (err()) { <div class="notice bad" role="alert" data-testid="li-error">{{ err() }}</div> }
            @if (step() !== 'confirm') {
              <div class="li-nav">
                @if (at() > 0) { <button type="button" class="btn btn-soft" (click)="back()" [disabled]="busy()">{{ w.back }}</button> }
                <button type="button" class="btn btn-blue" (click)="save()" [disabled]="busy() || (step() === 'category' && (!f().category || !f().kind))" data-testid="li-next">
                  {{ busy() ? w.saving : step() === 'delivery' ? w.review : w.next }}
                </button>
              </div>
            } @else {
              <div class="li-nav"><button type="button" class="btn btn-soft" (click)="back()">{{ w.back }}</button></div>
            }
          </div>
        }
      } @else {
        <div class="card" style="min-height:420px;background:var(--panel);border-radius:32px" aria-busy="true"></div>
      }
    </div>

    <ng-template #stepBody>
      @switch (step()) {
        @case ('category') {
          <div class="li-sec">
            <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ w.category }}</h2>
            <!-- its title first, and up to three categories it could go in (register section 105): they choose -->
            <tb-title-ideas [title]="f().title" [category]="f().category" [(says)]="titleSays" (typed)="set('title', $event)" (picked)="pickIdea($event)" />
            @if (!folded()) {
              <div class="field"><span id="li-cats">{{ w.orChoose }}</span>
                <div class="sf-types li-cats" role="group" aria-labelledby="li-cats">
                  @for (c of categories; track c.key) {
                    <button type="button" [attr.aria-pressed]="f().category === c.key" class="sf-type" [class.on]="f().category === c.key" (click)="pickListed(c.key)" [attr.data-testid]="'li-cat-' + c.key">
                      <span [class]="'stage bg-' + c.backdrop"><tb-car-art [type]="c.silhouette" /></span>
                      <span class="sf-type-l">{{ c.label }}</span>
                    </button>
                  }
                </div>
              </div>
            }
            @if (cat(); as c) {
              <div class="field"><span>{{ w.kind(c.one) }}</span>
                <div class="chips" role="group" aria-label="Kind">
                  @for (k of c.kinds; track k[0]) { <button type="button" [attr.aria-pressed]="f().kind === k[0]" (click)="set('kind', k[0])" [attr.data-testid]="'li-kind-' + k[0]">{{ k[1] }}</button> }
                </div>
              </div>
            }
            @if (folded()) { <button type="button" class="linkbtn" style="align-self:flex-start" (click)="showList()" data-testid="li-cat-other">{{ w.chooseOther }}</button> }
          </div>
        }
        @case ('details') {
          <div class="li-sec">
            <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ w.details }}</h2>
            @if (fromTitle()) { <p class="muted" style="margin:0" data-testid="li-from-title">{{ w.fromTitle }}</p> }
            @if (editing() && cat(); as c) {
              <div class="field"><span>{{ w.kindLive(c.label, c.one) }}</span>
                <div class="chips" role="group" aria-label="Kind">
                  @for (k of c.kinds; track k[0]) { <button type="button" [attr.aria-pressed]="f().kind === k[0]" (click)="set('kind', k[0])" [disabled]="isLocked('kind') && f().kind !== k[0]" [attr.data-testid]="'li-kind-' + k[0]">{{ k[1] }}</button> }
                </div>
                <span class="hint">{{ isLocked('kind') ? lockHint('kind') : w.categoryStays }}</span>
              </div>
            }
            @if (parts()) {
              <ng-container *ngTemplateOutlet="newOrUsed; context: { label: w.condition }" />
              <div class="li-grid">
                @for (a of partAsks(); track a[0]) {
                  <ng-container *ngTemplateOutlet="text; context: { k: a[0], label: a[1], list: a[0] === 'make' ? 'li-makes' : a[0] === 'model' ? 'li-models' : null, ph: a[2] }" />
                }
              </div>
            } @else {
              <!-- new, a demonstrator or used (migration 168): asked first, since it says what the rest should -->
              @if (conditions().length) { <ng-container *ngTemplateOutlet="newOrUsed; context: { label: cw.label }" /> }
              <div class="li-grid">
                @if (has('year')) { <ng-container *ngTemplateOutlet="text; context: { k: 'year', label: w.year, mode: 'numeric', max: 4, ph: '2018' }" /> }
                <ng-container *ngTemplateOutlet="text; context: { k: 'make', label: w.make, list: 'li-makes', ph: w.makeExample(f().category) }" />
                <ng-container *ngTemplateOutlet="text; context: { k: 'model', label: w.model, list: 'li-models' }" />
                @if (has('variant')) { <ng-container *ngTemplateOutlet="text; context: { k: 'variant', label: w.variant }" /> }
                @if (has('odometer')) { <ng-container *ngTemplateOutlet="text; context: { k: 'odometer', label: w.odometer, mode: 'numeric', ph: '84000' }" /> }
                @if (has('hours')) { <ng-container *ngTemplateOutlet="text; context: { k: 'hours', label: w.hours(f().category, cat()?.usage), mode: 'numeric' }" /> }
                @if (has('transmission')) {
                  <label class="field"><span>{{ w.transmission }}</span>
                    <select class="input" (change)="set('transmission', $any($event.target).value)" data-testid="li-transmission">
                      <option value="">{{ w.choose }}</option>
                      @for (t of transmissions; track t[0]) { <option [value]="t[0]" [selected]="f().transmission === t[0]">{{ t[1] }}</option> }
                    </select>
                  </label>
                }
                @if (has('fuel')) {
                  <label class="field"><span>{{ w.fuel }}</span>
                    <select class="input" (change)="set('fuel', $any($event.target).value)" data-testid="li-fuel">
                      <option value="">{{ w.choose }}</option>
                      @for (x of fuels; track x) { <option [value]="x" [selected]="f().fuel === x">{{ x }}</option> }
                    </select>
                  </label>
                }
                @if (has('engine_cc')) { <ng-container *ngTemplateOutlet="text; context: { k: 'engine_cc', label: w.engine, mode: 'numeric' }" /> }
                @if (has('gvm_kg')) { <ng-container *ngTemplateOutlet="text; context: { k: 'gvm_kg', label: w.gvm, mode: 'numeric', hint: w.gvmHint }" /> }
                @if (has('berths')) { <ng-container *ngTemplateOutlet="text; context: { k: 'berths', label: w.berths, mode: 'numeric' }" /> }
                @if (has('length_m')) { <ng-container *ngTemplateOutlet="text; context: { k: 'length_m', label: w.length, mode: 'decimal' }" /> }
                @if (has('colour')) { <ng-container *ngTemplateOutlet="text; context: { k: 'colour', label: w.colour }" /> }
                @if (has('lams')) {
                  <label class="field"><span>{{ w.lams }}</span>
                    <select class="input" (change)="set('lams', $any($event.target).value)">
                      <option value="">{{ w.choose }}</option><option value="yes" [selected]="f().lams === 'yes'">Yes</option><option value="no" [selected]="f().lams === 'no'">No</option>
                    </select>
                  </label>
                }
              </div>
            }
            <datalist id="li-makes">@for (x of makes(); track x) { <option [value]="x"></option> }</datalist>
            <datalist id="li-models">@for (x of models(); track x) { <option [value]="x"></option> }</datalist>

            @if (has('registration')) {
              <div class="field"><span>{{ w.registration }}</span>
                <div class="chips" role="group" aria-label="Registration">
                  <button type="button" [attr.aria-pressed]="f().registration === 'registered'" (click)="set('registration', 'registered')" data-testid="li-rego-registered">{{ w.registered }}</button>
                  <button type="button" [attr.aria-pressed]="f().registration === 'unregistered'" (click)="set('registration', 'unregistered')" data-testid="li-rego-unregistered">{{ w.unregistered }}</button>
                </div>
                @if (f().registration === 'registered') {
                  <div class="li-grid" style="margin-top:10px">
                    <ng-container *ngTemplateOutlet="text; context: { k: 'rego_plate', label: checks() ? iw.plate : w.plate, max: 10 }" />
                    @if (checks()) {
                      <label class="field"><span>{{ iw.plateState }}</span>
                        <select class="input" (change)="set('rego_state', $any($event.target).value)" data-testid="li-rego-state">
                          <option value="">{{ w.choose }}</option>
                          @for (s of states; track s) { <option [value]="s" [selected]="(f().rego_state || f().state) === s">{{ s }}</option> }
                        </select>
                      </label>
                    }
                    <label class="field"><span>{{ w.regoExpiry }}</span><input class="input" type="date" [value]="f().rego_expiry" (input)="set('rego_expiry', $any($event.target).value)" /></label>
                  </div>
                  @if (checks()) { <span class="hint" data-testid="li-plate-hint">{{ iw.plateHint }}</span> }
                }
                <!-- its VIN when it has no plate to look it up by (migration 157), or when it came with one (a stock file's) -->
                @if (checks() && (f().registration === 'unregistered' || cameWithVin())) {
                  <div style="margin-top:10px;max-width:360px">
                    <ng-container *ngTemplateOutlet="text; context: { k: 'vin', label: iw.vin, max: 24 }" />
                  </div>
                  <span class="hint" data-testid="li-vin-hint">{{ iw.vinHint }}</span>
                }
              </div>
            }

            <label class="field"><span>{{ w.title }}</span>
              <input class="input" [value]="f().title" maxlength="80" (input)="set('title', $any($event.target).value)" [placeholder]="w.titleExample(f().category, suggestion())" data-testid="li-title" />
              <span class="hint">{{ w.titleHint }}@if (offered(); as t) { <button type="button" class="linkbtn" (click)="set('title', t)" data-testid="li-title-use">{{ w.takeTitle(t) }}</button>}</span>
            </label>
            <label class="field"><span>{{ w.description }}</span>
              <textarea class="input" [value]="f().description" maxlength="6000" (input)="set('description', $any($event.target).value)" style="min-height:180px" data-testid="li-description"></textarea>
              <span class="hint">{{ w.descriptionHint }}</span>
            </label>
            <tb-describe-box [form]="f()" (use)="set('description', $event)" />
            <div class="li-grid">
              <ng-container *ngTemplateOutlet="text; context: { k: 'suburb', label: w.suburb, auto: 'address-level2' }" />
              <label class="field"><span>{{ w.state }}</span>
                <select class="input" (change)="set('state', $any($event.target).value)" [disabled]="isLocked('state')" data-testid="li-state">
                  <option value="">{{ w.choose }}</option>
                  @for (s of states; track s) { <option [value]="s" [selected]="f().state === s">{{ s }}</option> }
                </select>
                @if (isLocked('state')) { <span class="hint">{{ lockHint('state') }}</span> }
              </label>
              <ng-container *ngTemplateOutlet="text; context: { k: 'postcode', label: w.postcode, mode: 'numeric', max: 4 }" />
            </div>
            <span class="hint" style="margin-top:-6px">{{ w.where }}</span>
          </div>
        }
        @case ('photos') {
          @if (id(); as lotId) {
            <tb-list-photos [lotId]="lotId" [where]="where()" [initial]="photos()" [max]="mediaMax()" [category]="f().category" [video]="video()" [videoStore]="videoStore()" />
          } @else {
            <p class="muted">{{ w.photosFirst }}</p>
          }
        }
        @case ('price') {
          <div class="li-sec">
            <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ editing() ? w.priceLive : w.price }}</h2>
            <div class="field"><span>{{ w.saleHow }}</span>
              <div class="chips" role="group" [attr.aria-label]="w.saleHow">
                @for (k of saleKinds(); track k[0]) {
                  <button type="button" [attr.aria-pressed]="sale() === k[0]" [disabled]="isLocked('sale')" (click)="set('sale', k[0])" [attr.data-testid]="'li-sale-' + k[0]">{{ k[1] }}</button>
                }
              </div>
              <span class="hint">{{ isLocked('sale') ? w.saleStays : saleLine() }}</span>
            </div>
            @if (!editing()) {
              @if (!(asking() && way() === 'poa')) { <tb-price-guide [form]="f()" [lotId]="id()" [sale]="sale()" (use)="useGuide($event)" /> }
            }
            @if (asking()) {
              <!-- how it shows, for a dealer with a package (migration 164): in full, plus GST, or on application -->
              @if (wayList().length > 1) {
                <div class="field"><span>{{ ps.title }}</span>
                  <div class="chips" role="group" [attr.aria-label]="ps.title">
                    @for (t of wayList(); track t) { <button type="button" [attr.aria-pressed]="way() === t" (click)="pickWay(t)" [attr.data-testid]="'li-way-' + t">{{ ps.kinds[t] }}</button> }
                  </div>
                  <span class="hint" data-testid="li-way-line">{{ ps.lines[way()] }}</span>
                  @if (gstHint()) { <span class="hint" data-testid="li-way-gst">{{ ps.gstHint }} <a class="blue" routerLink="/account" fragment="business">{{ ps.gstLink }}</a></span> }
                </div>
              }
              @if (way() === 'poa') {
                <label style="display:flex;gap:10px;align-items:flex-start">
                  <input type="checkbox" [checked]="f().condition === 'new'" (change)="condition($any($event.target).checked ? 'new' : 'used')" style="width:20px;height:20px;flex-shrink:0" data-testid="li-is-new" />
                  <span style="display:flex;flex-direction:column;gap:2px"><span>{{ ps.isNew }}</span><span class="hint" style="margin:0">{{ ps.isNewHint }}</span></span>
                </label>
              } @else if (way() === 'plus_gst') {
                <div class="li-grid">
                  <label class="field"><span>{{ ps.before }}</span>
                    <span class="moneyin"><span class="muted">$</span><input inputmode="numeric" [value]="f().price_before_gst" (input)="set('price_before_gst', digits($any($event.target).value))" data-testid="li-before-gst" /></span>
                    <span class="hint">{{ ps.beforeHint }}</span>
                  </label>
                </div>
                @if (shows(); as line) { <div class="notice ok" role="status" data-testid="li-shows">{{ line }}</div> }
              } @else {
              <div class="li-grid">
                <label class="field"><span>{{ w.asking }}</span>
                  <span class="moneyin"><span class="muted">$</span><input inputmode="numeric" [value]="f().asking_price" (input)="set('asking_price', digits($any($event.target).value))" data-testid="li-asking" /></span>
                  <span class="hint">{{ w.askingHint }}</span>
                </label>
              </div>
              }
              @if (way() !== 'poa') { <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" [checked]="f().near_offer" (change)="set('near_offer', $any($event.target).checked)" style="width:20px;height:20px" data-testid="li-near-offer" /><span>{{ w.nearOffer }}</span></label> }
              <label style="display:flex;gap:10px;align-items:flex-start">
                <input type="checkbox" [checked]="f().show_phone" (change)="set('show_phone', $any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="li-show-phone" />
                <span style="display:flex;flex-direction:column;gap:2px"><span>{{ w.showPhone }}</span><span class="hint" style="margin:0">{{ w.showPhoneHint(mobile()) }}</span></span>
              </label>
              @if (!editing()) { <span class="hint" style="margin-top:-6px" data-testid="li-asking-runs">{{ w.askingRuns(askingDays) }}</span> }
            } @else {
            <div class="li-grid">
              @if (buyOnly()) {
                <!-- Buy Now only (migration 89): its price each, and how many (the reference site's "Add a quantity to the listing") -->
                <ng-container *ngTemplateOutlet="moneyIn; context: { k: 'buy_now', label: w.buyOnlyPrice, hint: w.buyOnlyHint, id: 'li-buy-price' }" />
                <label class="field"><span>{{ w.quantity }}</span>
                  <input class="input" inputmode="numeric" [value]="f().quantity" (input)="set('quantity', digits($any($event.target).value))" data-testid="li-quantity" />
                  <span class="hint">{{ editing() ? w.quantityHintLive : w.quantityHint }}</span>
                </label>
              } @else {
                <ng-container *ngTemplateOutlet="moneyIn; context: { k: 'start_price', label: w.start, hint: w.startHint, id: 'li-start' }" />
                <ng-container *ngTemplateOutlet="moneyIn; context: { k: 'reserve', label: w.reserve, hint: editing() ? w.reserveHintLive : w.reserveHint, id: 'li-reserve' }" />
                <ng-container *ngTemplateOutlet="moneyIn; context: { k: 'buy_now', label: w.buyNow, hint: editing() ? w.buyNowHintLive : w.buyNowHint, id: 'li-buynow' }" />
              }
            </div>
            @if (editing()) {
              <span class="hint" style="margin-top:-6px" data-testid="li-closes">{{ w.closesLive(liveCloses()) }}</span>
            } @else {
              <div class="li-grid">
                <label class="field"><span>{{ w.runs }}</span>
                  <select class="input" (change)="set('run_days', $any($event.target).value)" data-testid="li-days">
                    @for (d of dayList; track d) { <option [value]="d" [selected]="+f().run_days === d">{{ w.days(d, usualDays) }}</option> }
                  </select>
                </label>
                <label class="field"><span>{{ w.closesAt }}</span>
                  <select class="input" (change)="set('end_hour', $any($event.target).value)" data-testid="li-hour">
                    @for (h of hours; track h) { <option [value]="h" [selected]="+f().end_hour === h">{{ hourLabel(h) }}</option> }
                  </select>
                </label>
              </div>
              <span class="hint" style="margin-top:-6px">{{ buyOnly() ? w.closesBuy(closes()) : w.closesLine(closes()) }}</span>
            }
            }
            <!-- buyers can make an offer (migration 150): a private seller's choice, on unless they take it off -->
            @if (!seller().business) {
              <label style="display:flex;gap:10px;align-items:flex-start">
                <input type="checkbox" [checked]="f().takes_offers" (change)="set('takes_offers', $any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="li-takes-offers" />
                <span style="display:flex;flex-direction:column;gap:2px"><span>{{ ow.take }}</span><span class="hint" style="margin:0">{{ ow.takeHint }}@if (!asking() && !buyOnly()) { {{ ow.takeAuction }}}</span></span>
              </label>
            }
          </div>
        }
        @case ('delivery') {
          <div class="li-sec">
            <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ w.delivery }}</h2>
            <!-- a shipping template (migration 92): its pick-up and shipping filled in; changing either takes it off -->
            <div class="field"><span>{{ tw.pick }}</span>
              @if (templates().length) {
                <select class="input" (change)="useTemplate($any($event.target).value)" data-testid="li-template">
                  <option value="" [selected]="!tpl()">{{ tw.pickNone }}</option>
                  @for (t of templates(); track t.id) { <option [value]="t.id" [selected]="tpl() === t.id">{{ t.name }}</option> }
                </select>
                @if (tplName(); as n) { <span class="hint" data-testid="li-template-on">{{ tw.pickOn(n) }}</span> }
              }
              <a class="hint" routerLink="/sell/shipping-templates" style="font-weight:700" data-testid="li-templates">{{ tw.manage }}</a>
            </div>
            <div class="field"><span>{{ w.pickup }}</span>
              <div class="chips" role="group" aria-label="Pick-up">
                @for (p of pickups; track p[0]) { <button type="button" [attr.aria-pressed]="f().pickup === p[0]" (click)="set('pickup', p[0])" [attr.data-testid]="'li-pickup-' + p[0]">{{ p[1] }}</button> }
              </div>
            </div>
            <!-- shipping, one of the reference site's ways (migration 90): free, your costs, arranged after the sale, or none -->
            @if (f().pickup === 'must') {
              <p class="hint" style="margin:0" data-testid="li-ship-must">{{ w.shipMust }}</p>
            } @else {
              <div class="field"><span>{{ w.shipping }}</span>
                <div class="chips" role="group" aria-label="Shipping">
                  @for (m of shipModes(); track m[0]) {
                    <button type="button" [attr.aria-pressed]="shipMode() === m[0]" (click)="setShipMode(m[0])" [attr.data-testid]="'li-ship-' + m[0]">{{ m[1] }}</button>
                  }
                </div>
                @switch (shipMode()) {
                  @case ('free') { <span class="hint">{{ w.shipFreeHint }}</span> }
                  @case ('later') { <span class="hint">{{ w.shipLaterHint }}</span> }
                  @case ('costs') {
                    @for (o of f().shipping; track $index; let i = $index) {
                      <div class="li-ship">
                        <input class="input" [value]="o.label" maxlength="40" (input)="setShip(i, { label: $any($event.target).value })" [placeholder]="w.shipWhere" aria-label="Where to" [attr.data-testid]="'li-ship-label-' + i" />
                        <span class="moneyin" style="height:52px;font-size:18px"><span class="muted">$</span><input [tbCost]="o.cost" (tbCostChange)="setShip(i, { cost: $event })" aria-label="Price" style="font-size:18px" [attr.data-testid]="'li-ship-cost-' + i" /></span>
                        <button type="button" class="linkbtn" (click)="removeShip(i)">{{ w.remove }}</button>
                      </div>
                      <!-- a template's destination it still carries (migration 94): "Queensland only" -->
                      @if (only(o.to); as x) { <span class="hint" style="margin:-4px 0 0" [attr.data-testid]="'li-ship-to-' + i">{{ x }}</span> }
                    }
                    @if (f().shipping.length < shipMax) { <button type="button" class="btn btn-soft" style="align-self:flex-start;height:42px" (click)="addShip()" data-testid="li-add-ship">{{ w.addShip }}</button> }
                    <span class="hint">{{ w.shipHint }}</span>
                    <!-- what a courier would cost to each state (migration 162), for something a courier can carry -->
                    @if (parts() && couriers()) { <tb-courier-estimate [from]="f()" [(parcel)]="parcel" (used)="useEstimate($event)" style="margin-top:10px" /> }
                    @if (several()) {
                      <div class="field" style="margin-top:10px"><span>{{ w.shipPer }}</span>
                        <div class="chips" role="group" [attr.aria-label]="w.shipPer">
                          @for (p of shipPers; track p[0]) { <button type="button" [attr.aria-pressed]="f().ship_per === p[0]" (click)="set('ship_per', $any(p[0]))" [attr.data-testid]="'li-ship-per-' + p[0]">{{ p[1] }}</button> }
                        </div>
                      </div>
                    }
                  }
                }
              </div>
            }
            <div class="field"><span>{{ w.payHow }}</span>
              <div class="chips" role="group" aria-label="Payment">
                @for (p of payMethods; track p[0]) { <button type="button" [attr.aria-pressed]="f().pay_methods.includes(p[0])" (click)="togglePay(p[0])" [attr.data-testid]="'li-pay-' + p[0]">{{ p[1] }}</button> }
              </div>
              @if (f().pay_methods.includes('other')) { <input class="input" [attr.aria-label]="w.payElse" [value]="f().pay_note" maxlength="200" (input)="set('pay_note', $any($event.target).value)" [placeholder]="w.payElse" style="margin-top:8px" /> }
              <span class="hint">{{ asking() ? w.payHintAsking : w.payHint }}</span>
            </div>
          </div>
        }
        @case ('confirm') {
          @if (id()) {
            <form class="li-sec" (submit)="confirmListing($event)" novalidate data-testid="li-confirm">
              <h2 class="d3"><span class="sr-only">{{ where() }}</span>{{ w.confirm }}</h2>
              @if (!me()?.memberName) {
                <label class="field"><span>{{ w.memberName }}</span>
                  <input class="input" [value]="c().memberName" maxlength="20" (input)="setC('memberName', $any($event.target).value)" autocomplete="off" data-testid="li-member" />
                  <span class="hint">{{ w.memberNameHint }}</span>
                </label>
              }
              @if (asking()) {
                <p class="muted" style="margin:0" data-testid="li-asking-private">{{ w.askingPrivate }}</p>
              } @else {
                <label class="field"><span>{{ w.address }}</span>
                  <input class="input" [value]="c().address" (input)="setC('address', $any($event.target).value)" autocomplete="street-address" data-testid="li-address" />
                  <span class="hint">{{ w.addressHint }}</span>
                </label>
                <label class="field"><span>{{ w.directions }}</span><input class="input" [value]="c().addressNotes" maxlength="300" (input)="setC('addressNotes', $any($event.target).value)" [placeholder]="w.directionsExample" /></label>
              }
              @if (needsBank()) {
                <div class="soft" style="gap:12px">
                  <b>{{ w.account }}</b>
                  <div class="li-grid">
                    <label class="field"><span>{{ w.accountName }}</span><input class="input" [value]="c().bankName" (input)="setC('bankName', $any($event.target).value)" data-testid="li-bank-name" /></label>
                    <label class="field"><span>{{ w.bsb }}</span><input class="input" inputmode="numeric" maxlength="7" [value]="c().bsb" (input)="setC('bsb', $any($event.target).value)" placeholder="000-000" data-testid="li-bsb" /></label>
                    <label class="field"><span>{{ w.accountNumber }}</span><input class="input" inputmode="numeric" maxlength="10" [value]="c().account" (input)="setC('account', $any($event.target).value)" data-testid="li-account" /></label>
                    @if (f().pay_methods.includes('payid')) { <label class="field"><span>{{ w.payid }}</span><input class="input" [value]="c().payid" (input)="setC('payid', $any($event.target).value)" [placeholder]="w.payidExample" /></label> }
                  </div>
                  <span class="hint" style="margin:0">{{ w.accountHint }}</span>
                </div>
              }
              <!-- who's selling is their membership (migration 87), never asked here -->
              <p style="margin:0" data-testid="li-membership">
                @if (sellingAs(); as line) { {{ line }} }
                @else { {{ ms.sellingPrivate }} <a class="blue" routerLink="/account" fragment="business" style="font-weight:700">{{ ms.sellingSwitch }} ›</a> }
              </p>
              <div class="soft" style="gap:10px">
                <b>{{ w.promises }}</b>
                @for (a of acksList; track a[0]) {
                  <label style="display:flex;gap:10px;align-items:flex-start">
                    <input type="checkbox" [checked]="acks().includes(a[0])" (change)="ack(a[0], $any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" [attr.data-testid]="'li-ack-' + a[0]" />
                    <span style="font-size:15px">{{ a[1] }}</span>
                  </label>
                }
                <label style="display:flex;gap:10px;align-items:flex-start;border-top:1px solid var(--line);padding-top:10px">
                  <input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" style="width:20px;height:20px;flex-shrink:0" data-testid="li-agree" />
                  <span style="font-size:15px">{{ w.terms[0] }}<a class="blue" routerLink="/seller-agreement" target="_blank" style="font-weight:700">{{ w.terms[1] }}</a>{{ w.terms[2] }}</span>
                </label>
              </div>
              <button class="btn btn-blue" [disabled]="busy()" data-testid="li-confirm-go">{{ busy() ? w.saving : w.confirmGo }}</button>
            </form>
          }
        }
      }
    </ng-template>

    <!-- new, a demonstrator or used (newOrUsed.ts): what this category and seller can say, and what the one chosen means -->
    <ng-template #newOrUsed let-label="label">
      <div class="field"><span id="li-cond">{{ label }}</span>
        <div class="chips" role="group" aria-labelledby="li-cond">
          @for (k of conditions(); track k[0]) { <button type="button" [attr.aria-pressed]="cond() === k[0]" (click)="condition(k[0])" [attr.data-testid]="'li-cond-' + k[0]">{{ k[1] }}</button> }
        </div>
        @if (condHint(); as h) { <span class="hint" data-testid="li-cond-hint">{{ h }}</span> }
      </div>
    </ng-template>
    <ng-template #text let-k="k" let-label="label" let-mode="mode" let-max="max" let-ph="ph" let-list="list" let-hint="hint" let-auto="auto">
      <label class="field"><span>{{ label }}</span>
        <input class="input" [value]="val(k)" (input)="set(k, $any($event.target).value)" [attr.inputmode]="mode || null" [attr.maxlength]="max || null"
               [placeholder]="ph || ''" [attr.list]="list || null" [attr.autocomplete]="auto || 'off'" [disabled]="isLocked(k)" [attr.data-testid]="'li-' + k" />
        @if (isLocked(k)) { <span class="hint">{{ lockHint(k) }}</span> } @else if (hint) { <span class="hint">{{ hint }}</span> }
      </label>
    </ng-template>

    <ng-template #moneyIn let-k="k" let-label="label" let-hint="hint" let-id="id">
      <label class="field"><span>{{ label }}</span>
        <span class="moneyin"><span class="muted">$</span><input inputmode="numeric" [value]="val(k)" (input)="set(k, digits($any($event.target).value))" [disabled]="isLocked(k)" [attr.data-testid]="id" /></span>
        <span class="hint">{{ isLocked(k) ? lockHint(k) : hint }}</span>
      </label>
    </ng-template>
  `,
})
export class ListItemPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly el = inject(ElementRef);
  private readonly injector = inject(Injector);

  readonly w = LIST_WORDS;
  readonly iw = IDENTITY;
  readonly ow = SELL_OFFERS;
  readonly page = LIST_PAGE;
  readonly tw = TEMPLATES_PAGE;
  /** the seller's shipping templates, and the one the listing is on (migration 92) */
  readonly templates = signal<ShippingTemplate[]>([]);
  readonly tpl = signal<number | null>(null);
  /** what it's sent in, for a courier's prices (migration 162), and whether they're on */
  readonly parcel = signal<ParcelDraft>({ ...BLANK_PARCEL });
  readonly couriers = signal(false);
  readonly tplName = computed(() => this.templates().find((t) => t.id === this.tpl())?.name ?? null);
  readonly editNote = computed(() => (this.before()?.sale === 'classified' ? EDIT_NOTE_ASKING : this.before()?.sale === 'buynow' ? EDIT_NOTE_BUY : EDIT_NOTE));
  /** the ways its category sells (saleKindsFor()): parts by auction or Buy Now only, the rest by auction or an asking price */
  readonly saleKinds = computed(() => SALE_KINDS.filter(([k]) => saleKindsFor(this.f().category).includes(k)));
  readonly askingDays = classifiedDays();
  readonly mineLabel = LIST_PAGE.mine.replace(' ›', '');
  readonly steps = LIST_STEPS;
  readonly editSteps = EDIT_STEPS;
  readonly categories = DISCOVER_ORDER.map((k) => CATEGORIES.find((c) => c.key === k)).filter((c) => !!c);
  readonly transmissions = TRANSMISSIONS;
  readonly fuels = FUELS;
  readonly states = STATES;
  readonly pickups = PICKUP;
  readonly shipMax = SHIP_MAX;
  readonly shipPers = LIST_WORDS.shipPers;
  /** how it's shipped, one of the reference site's (migration 90): no shipping only while it can be picked up */
  readonly shipModes = computed(() => LIST_WORDS.shipModes.filter(([k]) => k !== 'none' || this.f().pickup !== 'none'));
  readonly shipMode = computed(() => { const x = this.f(); return x.ship_free ? 'free' : x.shipping.length ? 'costs' : x.ship_arrange ? 'later' : 'none'; });
  /** a Buy Now only listing of several: each item's shipping, or the order's */
  readonly several = computed(() => this.f().sale === 'buynow' && Number(this.f().quantity) > 1);
  readonly payMethods = PAY_METHODS;
  readonly acksList = MARKET_SELLER_ACKS;
  readonly dayList = Array.from({ length: RUN_DAYS_MAX - RUN_DAYS_MIN + 1 }, (_, i) => i + RUN_DAYS_MIN);
  readonly hours = Array.from({ length: 24 }, (_, h) => h);
  readonly usualDays = DEFAULT_RUN_DAYS;
  readonly hourLabel = hourLabel;

  readonly me = signal<Me | null>(null);
  readonly ready = signal(false);
  readonly id = signal<number | null>(null);
  readonly f = signal<ListingForm>({ ...BLANK_LISTING });
  /** the form as it was saved last (a live listing's edit is checked against it) */
  private readonly before = signal<ListingForm | null>(null);
  readonly step = signal<Step>('category');
  /** what its title says (register section 105), and whether the list of categories is folded away under a suggestion */
  readonly titleSays = signal<TitleSays | null>(null);
  private readonly titleBox = viewChild(TitleIdeas);
  private readonly list = signal(true);
  readonly folded = computed(() => !this.list() && (this.titleSays()?.ideas ?? []).some((x) => x.category === this.f().category));
  /** the details filled in from the title, so another title can change them (never what they typed) */
  private readonly filled = signal<TitleFill>({});
  readonly fromTitle = computed(() => !this.editing() && filledIn(this.f(), this.filled()));
  readonly photos = signal<ListPhoto[]>([]);
  readonly mediaMax = signal(10);
  /** its YouTube video, and whether this seller has a store on show (migration 124) */
  readonly video = signal<string | null>(null);
  readonly videoStore = signal(false);
  /** how its asking price can show (migration 164): what this seller has, of what its category sells by */
  private readonly ways = signal<string[]>(['asking']);
  readonly ps = PRICE_STEP;
  readonly wayList = computed(() => priceTypesFor(this.f().category, this.ways()));
  readonly way = computed(() => priceTypeOf(this.f()));
  /** a truck, bus or trailer dealer's that hasn't said it's registered for GST */
  readonly gstHint = computed(() => this.ways().includes('poa') && !this.ways().includes('plus_gst') && priceTypesFor(this.f().category, ['plus_gst']).length > 1);
  readonly shows = computed(() => priceShows(Number(this.f().price_before_gst) || null, Number(this.f().asking_price) || null));
  readonly confirmed = signal(false);
  readonly edit = signal<Draft['edit']>(null);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly fee = signal<{ due: number; text: string; account: boolean } | null>(null);
  /** a business invoiced monthly: a higher price band goes on its account (migration 82) */
  readonly accountPay = ACCOUNT_PAY;
  readonly saved = signal<string | null>(null);
  readonly c = signal<ConfirmForm>({ memberName: '', address: '', addressNotes: '', bankName: '', bsb: '', account: '', payid: '' });
  readonly ms = MEMBERSHIP_WORDS;
  /** a business member sells as its business (the line that says so), a personal membership as a private seller (null) */
  readonly sellingAs = computed(() => {
    const p = this.me()?.profile;
    return p?.membership === 'business' ? sellingAsLine(p.company_name) : null;
  });
  /** who's selling, for the rules that depend on it (a business's buyers keep their rights: migration 112) */
  readonly seller = computed(() => ({ business: this.me()?.profile?.membership === 'business', identity: this.checksOn(), ways: this.ways() }));
  /** background checks are on (/api/app/config, migration 157): a road vehicle gives its number plate, or its VIN when it
   *  isn't registered, which are looked up for its buyers */
  private readonly checksOn = signal(false);
  readonly checks = computed(() => this.checksOn() && hasBackground(this.f().category));
  /** it had a VIN when it was opened (a stock file or dealer software gave it), so there's a place to change it */
  readonly cameWithVin = signal(false);
  readonly acks = signal<string[]>([]);
  readonly agree = signal(false);

  readonly at = computed(() => LIST_STEPS.findIndex(([k]) => k === this.step()));
  /** said before each step's heading, for somebody who can't see the row of steps above it */
  readonly where = computed(() => (this.editing() ? '' : `Step ${this.at() + 1} of ${LIST_STEPS.length}: `));
  readonly editing = computed(() => this.edit()?.state === 'open');
  readonly locked = computed(() => { const e = this.edit(); return e && e.state !== 'open' ? EDIT_WORDS[e.state === 'bids' ? 'edit_bids' : e.state === 'sold' ? 'edit_sold' : 'edit_closed'] : null; });
  readonly planStep = computed(() => !!this.id() && this.confirmed() && this.step() === 'confirm' && !this.editing());
  readonly cat = computed(() => CAT[this.f().category as keyof typeof CAT] || null);
  readonly parts = computed(() => isPartsCategory(this.f().category));
  /** new, a demonstrator or used (migration 168): what this one can be, what it is (used, until they say), and what that means */
  readonly cw = CONDITION_WORDS;
  readonly conditions = computed(() => conditionsFor(this.f().category, this.seller().business));
  readonly cond = computed(() => this.f().condition || conditionFrom(this.f().category));
  readonly condHint = computed(() => { const c = this.cond(); return c && !this.parts() ? CONDITION_WORDS.hints[c] : ''; });
  /** what a part or gear is asked besides new or used: what it suits, or its own brand, model or size */
  readonly partAsks = computed(() => partAsks(this.f().category));
  readonly fields = computed(() => detailFields(this.f().category));
  readonly suggestion = computed(() => suggestTitle(this.f()));
  /** the title from the details, while theirs leaves some of it out */
  readonly offered = computed(() => offerTitle(this.f()));
  readonly makes = computed(() => (this.f().category ? makesOf(this.f().category) : []));
  readonly models = computed(() => (this.f().make ? modelsOf(this.f().make, this.f().category) : []));
  readonly closes = computed(() => closeLabel(closeAt(new Date(), Number(this.f().run_days), Number(this.f().end_hour), this.f().state), this.f().state || null));
  readonly liveCloses = computed(() => { const c = this.edit()?.closes; return c ? closeLabel(c, this.f().state || null) : ''; });
  /** how it's sold (migration 64): an auction, or an asking price (never for parts); the seller gives a buyer their address
   *  and account themselves on an asking price, so neither is asked for */
  readonly asking = computed(() => this.f().sale === 'classified' && !this.parts());
  /** Buy Now only, one or several the same (migration 89): parts and gear */
  readonly buyOnly = computed(() => this.f().sale === 'buynow' && this.parts());
  readonly sale = computed<SaleKind>(() => (this.asking() ? 'classified' : this.buyOnly() ? 'buynow' : 'auction'));
  readonly saleLine = computed(() => SALE_KINDS.find(([k]) => k === this.sale())?.[2] ?? '');
  readonly mobile = computed(() => { const m = this.me()?.profile?.mobile; return m ? phoneShown(String(m)) : ''; });
  readonly needsBank = computed(() => !this.asking() && this.f().pay_methods.some((m) => m === 'bank' || m === 'payid'));
  readonly here = computed(() => `/sell/new${this.id() ? `?id=${this.id()}&step=confirm` : ''}`);

  constructor() {
    privatePage('List an item');
    afterNextRender(() => void this.start());
  }

  private async start() {
    const asked = Number(this.query.get('id')) || null;
    // a new one from Value my car has its details in the address (startForm()), kept while they log in
    const given = asked ? null : startForm((k) => this.query.get(k));
    const back = asked ? `/sell/new?id=${asked}` : given ? `/sell/new?${new URLSearchParams(this.query.keys.map((k) => [k, this.query.get(k) ?? '']))}` : '/sell/new';
    const me = await this.session.member(back);
    if (!me) return;
    // details and a checked mobile first, as joining asks
    if (me.missing.includes(2) || me.missing.includes(3)) { await this.router.navigate(['/join'], { queryParams: { next: back }, replaceUrl: true }); return; }
    this.me.set(me);
    // a private seller's new listing takes offers unless they say otherwise (migration 150), as the reference site's does
    if (!asked && !this.seller().business) this.f.update((x) => ({ ...x, takes_offers: true }));
    if (given) this.f.update((x) => ({ ...x, ...given }));
    void this.loadTemplates();
    const checks = firstValueFrom(this.api.get<{ background?: { on?: boolean }; couriers?: boolean }>('/api/app/config'))
      .then((c) => { this.couriers.set(c?.couriers === true); return c?.background?.on === true; }, () => false);
    const want = this.query.get('step');
    const step = LIST_STEPS.some(([k]) => k === want) ? (want as Step) : 'category';
    if (asked) {
      const ok = await this.load(asked);
      if (!ok) { this.location.replaceState('/sell/new'); this.ready.set(true); return; }
      // a live listing opens on its details (its category stays, and it's listed already)
      this.step.set(this.editing() && (step === 'category' || step === 'confirm') ? 'details' : step);
    }
    this.checksOn.set(await checks);
    const p = me.profile;
    this.c.update((v) => ({ ...v, bankName: v.bankName || [p?.first_name, p?.last_name].filter(Boolean).join(' ') }));
    this.ready.set(true);
  }

  /** Their draft or live listing, from the API: false when it isn't theirs (or is gone). */
  private async load(id: number): Promise<boolean> {
    try {
      const d = await firstValueFrom(this.api.get<Draft>('/api/listings', { id: String(id) }));
      if (d.status !== 'draft' && !d.edit) { await this.router.navigate(['/lot', id], { replaceUrl: true }); return true; }
      this.id.set(d.id);
      this.f.set({ ...BLANK_LISTING, ...d.form });
      this.before.set({ ...BLANK_LISTING, ...d.form });
      this.cameWithVin.set(!!d.form.vin);
      this.photos.set(d.photos || []);
      this.mediaMax.set(Number(d.mediaMax) || 10);
      this.video.set(d.video || null);
      this.videoStore.set(!!d.videoStore);
      this.ways.set(d.priceWays ?? ['asking']);
      this.confirmed.set(!!d.confirmed);
      this.edit.set(d.edit);
      this.tpl.set(d.shipTemplate ?? null);
      this.parcel.set(parcelDraft(d.parcel));
      this.c.update((v) => ({
        ...v, address: d.address || v.address, addressNotes: d.addressNotes || v.addressNotes,
        bankName: d.bank?.name || v.bankName, bsb: d.bank?.bsb || v.bsb, account: d.bank?.account || v.account, payid: d.bank?.payid || v.payid,
      }));
      return true;
    } catch {
      return false;
    }
  }

  /** What a new draft can have: how many photos, whether its seller has a store on show (a part's video is a store's), and how
   *  its price can show. */
  private async media(id: number) {
    const d = await firstValueFrom(this.api.get<Draft>('/api/listings', { id: String(id) })).catch(() => null);
    if (!d) return;
    this.mediaMax.set(Number(d.mediaMax) || 10);
    this.videoStore.set(!!d.videoStore);
    this.ways.set(d.priceWays ?? ['asking']);
  }

  /** The seller's shipping templates (none, if they can't be read: the step works without them). */
  private async loadTemplates() {
    try {
      this.templates.set((await firstValueFrom(this.api.get<{ templates: ShippingTemplate[] }>('/api/seller/shipping-templates'))).templates || []);
    } catch {
      this.templates.set([]);
    }
  }

  /** A template chosen: its pick-up and shipping fill the step; none keeps what's there. */
  useTemplate(value: string) {
    const t = this.templates().find((x) => String(x.id) === value);
    if (!t) { this.tpl.set(null); return; }
    this.f.update((x) => ({ ...x, pickup: t.pickup, ship_free: t.ship_free, ship_arrange: t.ship_arrange, ship_per: t.ship_per,
      shipping: (t.shipping || []).map((o) => ({ label: o.label, cost: Number(o.cost), ...(o.to ? { to: o.to } : {}) })) }));
    // and what it's sent in, when the template says
    if (t.parcel) this.parcel.set(parcelDraft(t.parcel));
    this.tpl.set(t.id);
  }

  // ---- the form
  /** the price the guide suggests, in its field (register section 92) */
  useGuide(u: GuideUse) {
    this.set(u.key, String(u.amount));
    // it's the full price: one that shows plus GST has what's before it too
    if (u.key === 'asking_price') this.set('price_before_gst', String(beforeGst(u.amount)));
  }

  /** How its price shows, changed: what they typed goes with it, as the full price or the one before GST. */
  pickWay(t: PriceType) {
    this.f.update((x) => {
      const full = Number(x.asking_price) || 0, before = Number(x.price_before_gst) || 0, was = priceTypeOf(x);
      const now = was === 'plus_gst' && before ? fullPrice(before, full || null)! : full;
      return { ...x, price_type: t, asking_price: now ? String(now) : '', price_before_gst: t === 'plus_gst' && now ? String(beforeGst(now)) : t === 'plus_gst' ? x.price_before_gst : '' };
    });
  }

  set<K extends Key>(k: K, v: ListingForm[K]) {
    // its own pick-up or shipping, changed: off its template
    if (k === 'pickup' || k === 'shipping' || k === 'ship_free' || k === 'ship_arrange' || k === 'ship_per') this.tpl.set(null);
    // registered after all: the VIN they'd typed is out of sight now, so it isn't kept
    const vin = k === 'registration' && v === 'registered' && !this.cameWithVin() ? { vin: '' } : null;
    this.f.update((x) => ({ ...x, [k]: v, ...vin }));
  }
  val(k: Key): string { const v = this.f()[k]; return v == null ? '' : String(v); }
  has(k: Key) { return this.fields().includes(k); }
  isLocked(k: Key) { return (this.edit()?.locks || []).includes(k); }
  lockHint(k: Key) { return editLockHint(k); }
  digits(s: string) { return s.replace(/[^0-9]/g, ''); }
  label(k: Step) { return LIST_STEPS.find(([x]) => x === k)?.[1] || ''; }
  /** a category its title could go in: its kind with it when the title says, and the list folds away */
  pickIdea(x: CategoryIdea) {
    this.pickCategory(x.category);
    if (x.kind) this.set('kind', x.kind);
    this.list.set(false);
  }
  /** one from the list, which stays where it is */
  pickListed(key: string) {
    this.list.set(true);
    this.pickCategory(key);
  }
  /** the list again, with the keyboard on the one that's chosen */
  showList() {
    this.list.set(true);
    afterNextRender(() => (this.el.nativeElement as HTMLElement).querySelector<HTMLElement>('.li-cats [aria-pressed="true"]')?.focus(), { injector: this.injector });
  }
  pickCategory(key: string) {
    // a way of selling the new category doesn't have (Buy Now only is parts': migration 89) goes back to an auction
    // and a price it can't show that way (migration 164) goes back to the full one, with what they typed
    if (priceTypeOf({ category: key, price_type: this.f().price_type }) !== this.way()) this.pickWay('asking');
    this.f.update((x) => ({ ...x, category: key as ListingForm['category'], kind: x.category === key ? x.kind : '', condition: x.category === key ? x.condition : conditionFrom(key), sale: saleKindsFor(key).includes(x.sale) ? x.sale : 'auction' }));
  }
  /** new, a demonstrator or used: something new was never registered either */
  condition(c: Condition) { this.f.update((x) => ({ ...x, ...pickCondition(x, c) })); }
  readonly only = destOnly;
  setShip(i: number, o: Partial<ShipOption>) { this.set('shipping', this.f().shipping.map((x, j) => (j === i ? { ...x, ...o } : x))); }
  addShip() { this.set('shipping', [...this.f().shipping, { label: '', cost: 0 }]); }
  /** a courier's prices put on it, in place of the last ones (migration 162): theirs to change, like any other */
  useEstimate(options: EstimateOption[]) {
    this.set('shipping', withEstimate(this.f().shipping, options).map((o) => ({ label: o.label, cost: o.cost, ...(o.to ? { to: o.to } : {}) })));
  }
  /** what it's sent in, as it's kept: only once it's all there, and only for something a courier can carry (left out, so never touched, while couriers are off) */
  private sentIn(): Partial<Parcel> | null { const p = parcelFrom(this.parcel()); return this.parts() && !parcelProblem(p) ? p : null; }
  setShipMode(mode: string) {
    this.tpl.set(null);
    this.f.update((x) => ({ ...x, ship_free: mode === 'free', ship_arrange: mode === 'later',
      shipping: mode === 'costs' ? (x.shipping.length ? x.shipping : [{ label: '', cost: 0 }]) : [] }));
  }
  removeShip(i: number) { this.set('shipping', this.f().shipping.filter((_, j) => j !== i)); }
  togglePay(m: PayMethod) { const p = this.f().pay_methods; this.set('pay_methods', p.includes(m) ? p.filter((x) => x !== m) : [...p, m]); }
  setC<K extends keyof ConfirmForm>(k: K, v: ConfirmForm[K]) { this.c.update((x) => ({ ...x, [k]: v })); }
  ack(k: string, on: boolean) { this.acks.update((a) => (on ? [...new Set([...a, k])] : a.filter((x) => x !== k))); }

  private go(step: Step) {
    this.err.set('');
    this.step.set(step);
    if (this.id()) this.location.replaceState('/sell/new', `id=${this.id()}&step=${step}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // (the keyboard, and somebody listening, go on to the new step: not left on the button at the foot of the last one)
    afterNextRender(() => {
      const h = (this.el.nativeElement as HTMLElement).querySelector<HTMLElement>('.li h2');
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    }, { injector: this.injector });
  }
  show(step: Step) { this.go(step); }
  back() { this.go(LIST_STEPS[Math.max(this.at() - 1, 0)][0]); }

  /** Save this step and move on (the API keeps the draft: the server writes the seller's own drafts). */
  async save() {
    const step = this.step();
    const problem = stepProblem(step, this.f(), this.seller());
    if (problem) { this.err.set(problem); return; }
    const next = LIST_STEPS[LIST_STEPS.findIndex(([k]) => k === step) + 1]?.[0] || 'confirm';
    this.busy.set(true);
    this.err.set('');
    try {
      // the year, make and model its title says, in the details it leaves empty
      const says = step === 'category' ? await this.titleBox()?.current() : null;
      if (says) {
        const { form, filled } = fillFromTitle(this.f(), says, this.filled());
        this.f.set(form);
        this.filled.set(filled);
      }
      const d = await firstValueFrom(this.api.post<{ id: number }>('/api/listings', { op: 'save', id: this.id(), step, form: this.f(), shipTemplate: this.tpl(), parcel: this.couriers() ? this.sentIn() : undefined }));
      const fresh = !this.id();
      this.id.set(d.id);
      // the last step: their address and account as kept, and whether it's confirmed already
      if (next === 'confirm') await this.load(d.id);
      else if (fresh) await this.media(d.id);
      this.go(next);
    } catch (x) {
      this.err.set(errorText(x, this.w.saveFailed));
    } finally {
      this.busy.set(false);
    }
  }

  /** The seller terms, their promises, the address and the account: then how it's shown and paying to list. */
  async confirmListing(e: Event) {
    e.preventDefault();
    const v = this.c();
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/listings', {
        op: 'confirm', id: this.id(), agree: this.agree(), acknowledgements: this.acks(), memberName: v.memberName, address: v.address, addressNotes: v.addressNotes,
        bank: { name: v.bankName, bsb: v.bsb, account: v.account, payid: v.payid },
      }));
      await this.load(this.id()!);
      // a member name chosen here: the header and the next page know it
      if (v.memberName) void this.session.load(true).then((m) => this.me.set(m)).catch(() => undefined);
    } catch (x) {
      this.err.set(errorText(x, this.w.saveFailed));
    } finally {
      this.busy.set(false);
    }
  }

  /** Listed (or paid and waiting on something): to My listings, where it shows. */
  async listed(r: { live: boolean }) {
    if (r.live) await this.router.navigate(['/sell/dashboard'], { queryParams: { tab: 'active', listed: this.id() } });
  }

  /** A live listing's change, every part together (migration 57): a higher price band asks to pay the difference. */
  async saveEdit(pay?: number) {
    const whole = listingProblem(this.f(), this.seller());
    const before = this.before();
    const problem = whole?.problem || (before ? editProblem(before, this.f(), this.edit()?.locks || []) : null);
    if (problem) {
      if (whole && whole.step !== this.step()) this.show(whole.step === 'category' ? 'details' : whole.step);
      this.err.set(problem);
      this.fee.set(null);
      return;
    }
    // agreed to on the page: it says whether the difference comes off the balance or goes on the business's account
    const account = !!pay && this.fee()?.account === true;
    this.busy.set(true);
    this.err.set('');
    this.saved.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ ends_at?: string | null; extended?: boolean; paid?: number }>('/api/listings', { op: 'edit', id: this.id(), form: this.f(), shipTemplate: this.tpl(), parcel: this.couriers() ? this.sentIn() : undefined, ...(pay ? { pay } : {}) }));
      this.fee.set(null);
      this.before.set({ ...this.f() });
      if (d.ends_at) this.edit.update((x) => (x ? { ...x, closes: d.ends_at ?? x.closes } : x));
      this.saved.set(this.w.saved(d.paid ? moneyAuto(Number(d.paid)) : null, d.extended && d.ends_at ? closeLabel(d.ends_at, this.f().state || null) : null, account));
    } catch (x) {
      if (errorCode(x) === 'edit_fee') {
        const body = (x as { error?: { due?: unknown; error?: unknown; account?: unknown } }).error;
        this.fee.set({ due: Number(body?.due), text: String(body?.error || ''), account: body?.account === true });
      } else {
        this.fee.set(null);
        this.err.set(errorText(x, this.w.saveFailed));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
