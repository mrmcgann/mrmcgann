import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PICKUP, type Pickup, type ShipOption } from '@/lib/listItem';
import { CUTOFFS, HANDLING_DAYS, SHIP_DESTS, SHIP_MAX, SHIP_TIMES, shipDestName, type ShipPer } from '@/lib/shipping';
import { LIST_WORDS } from '@/lib/sellWords';
import { BLANK_TEMPLATE, TEMPLATE_MAX, TEMPLATES_PAGE, templateLines, templateName, templateProblem, templateShips, timeRows, type ShippingTemplate, type TemplateDraft } from '@/lib/shipTemplates';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { CostInput } from '../../shared/cost-input';
import { CourierEstimate } from '../../shared/courier-estimate';
import { BLANK_PARCEL, parcelDraft, parcelFrom, parcelProblem, withEstimate, type EstimateOption, type ParcelDraft } from '@/lib/courier';
import { couriersOn } from '../../core/couriers';

/** A listing a template can go on, as the API gives the seller's open listings (my_shipping_templates(true)). */
interface TemplateListing { id: number; title: string; status: string; method: string; category: string; stock_ref: string | null; template: number | null; can: boolean }
interface TemplatesView { max: number; templates: ShippingTemplate[]; listings?: TemplateListing[] | null }
type Mode = 'free' | 'costs' | 'later' | 'none';

/**
 * Shipping templates (/sell/shipping-templates; migration 92), the reference site's Shipping Templates: the seller's pick-up and
 * shipping under a name, with combined shipping, each with how many of their listings are on it. Made and changed with
 * List an item's own controls and checks (templateProblem(), then the API's and the database's in the same words), put on
 * many listings at once (those with a bid or a sale keep their own), and deleted (asked on the page). Read and changed
 * through the API, as the member.
 */
@Component({
  selector: 'tb-shipping-templates-page',
  imports: [RouterLink, CostInput, CourierEstimate],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .st-card{display:flex;flex-direction:column;gap:12px;padding:20px 22px;border-radius:22px;background:var(--card, #FFFFFF);border:1px solid var(--line);min-width:0}
    .st-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline}
    .st-head h2{font-size:22px;font-weight:800;letter-spacing:-0.02em;margin:0;overflow-wrap:anywhere}
    .st-lines{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:15px}
    .st-acts{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .st-ship{display:grid;grid-template-columns:minmax(0,1fr) 150px auto;gap:8px;align-items:center}
    .st-ship select{grid-column:1/3}
    .st-pick{display:flex;flex-direction:column;gap:6px;max-height:420px;overflow:auto;padding:2px}
    .st-pick label{display:flex;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:14px;min-width:0}
    .st-pick label.off{opacity:.6}
    .st-pick .t{flex:1;min-width:0;overflow-wrap:anywhere}
    @media (max-width:560px){.st-ship{grid-template-columns:minmax(0,1fr) 110px}.st-ship .linkbtn{grid-column:1/-1;justify-self:start}}
  `,
  template: `
    <div class="wrap" style="max-width:860px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:22px">
      <a routerLink="/sell/dashboard" class="muted" style="font-weight:700">‹ {{ w.back }}</a>
      <h1 class="d2">{{ w.title }}</h1>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
      @if (said(); as s) { <div class="notice ok" role="status" data-testid="st-said">{{ s }}</div> }
      @if (failed()) {
        <div class="empty" data-testid="st-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
      } @else if (view(); as v) {
        @if (editing(); as d) {
          <form class="st-card" (submit)="save($event)" novalidate data-testid="st-editor">
            <h2 style="font-size:22px;margin:0">{{ d.id ? w.edit + ': ' + d.name : w.make }}</h2>
            <label class="field"><span>{{ w.name }}</span>
              <input class="input" maxlength="40" [value]="d.name" (input)="put({ name: $any($event.target).value })" data-testid="st-name" />
              <span class="hint">{{ w.nameHint }}</span>
            </label>
            <div class="field"><span>{{ lw.pickup }}</span>
              <div class="chips" role="group" [attr.aria-label]="lw.pickup">
                @for (p of pickups; track p[0]) { <button type="button" [attr.aria-pressed]="d.pickup === p[0]" (click)="pick(p[0])" [attr.data-testid]="'st-pickup-' + p[0]">{{ p[1] }}</button> }
              </div>
            </div>
            @if (d.pickup === 'must') {
              <p class="hint" style="margin:0">{{ lw.shipMust }}</p>
            } @else {
              <div class="field"><span>{{ lw.shipping }}</span>
                <div class="chips" role="group" [attr.aria-label]="lw.shipping">
                  @for (m of modes(); track m[0]) { <button type="button" [attr.aria-pressed]="mode() === m[0]" (click)="setMode(m[0])" [attr.data-testid]="'st-ship-' + m[0]">{{ m[1] }}</button> }
                </div>
                @switch (mode()) {
                  @case ('free') {
                    <span class="hint">{{ lw.shipFreeHint }}</span>
                    <select class="input" (change)="setTime(0, $any($event.target).value)" [attr.aria-label]="w.freeTime" data-testid="st-time-0">
                      <option value="" [selected]="!d.times?.[0]">{{ w.freeTime }}…</option>
                      @for (t of shipTimes; track t[0]) { <option [value]="t[0]" [selected]="d.times?.[0] === t[0]">{{ t[1] }}</option> }
                    </select>
                  }
                  @case ('later') { <span class="hint">{{ lw.shipLaterHint }}</span> }
                  @case ('costs') {
                    @for (o of d.shipping; track $index; let i = $index) {
                      <div class="st-ship">
                        <input class="input" maxlength="40" [value]="o.label" (input)="setShip(i, { label: $any($event.target).value })" [placeholder]="lw.shipWhere" [attr.aria-label]="w.where" [attr.data-testid]="'st-ship-label-' + i" />
                        <span class="moneyin" style="height:52px;font-size:18px"><span class="muted">$</span><input [tbCost]="o.cost" (tbCostChange)="setShip(i, { cost: $event })" [attr.aria-label]="w.cost" style="font-size:18px" [attr.data-testid]="'st-ship-cost-' + i" /></span>
                        <button type="button" class="linkbtn" (click)="removeShip(i)">{{ lw.remove }}</button>
                        <!-- where it delivers to (migration 94): Australia-wide, or one state or territory -->
                        <select class="input" (change)="setShip(i, { to: $any($event.target).value || undefined })" [attr.aria-label]="w.dest" [attr.data-testid]="'st-to-' + i">
                          <option value="" [selected]="!o.to">{{ w.dest }}…</option>
                          @for (c of dests; track c) { <option [value]="c" [selected]="o.to === c">{{ destName(c) }}</option> }
                        </select>
                        <select class="input" (change)="setTime(i, $any($event.target).value)" [attr.aria-label]="w.time" [attr.data-testid]="'st-time-' + i">
                          <option value="" [selected]="!d.times?.[i]">{{ w.time }}…</option>
                          @for (t of shipTimes; track t[0]) { <option [value]="t[0]" [selected]="d.times?.[i] === t[0]">{{ t[1] }}</option> }
                        </select>
                      </div>
                    }
                    <span class="hint">{{ w.destLead }}</span>
                    @if (d.shipping.length < shipMax) { <button type="button" class="btn btn-soft" style="align-self:flex-start;height:42px" (click)="addShip()" data-testid="st-add-ship">{{ lw.addShip }}</button> }
                    <span class="hint">{{ lw.shipHint }}</span>
                    <!-- what a courier would cost to each state (migration 162), with where each delivers to and how long it takes -->
                    @if (couriers()) { <tb-courier-estimate [template]="true" [from]="home()" [(parcel)]="parcel" (used)="useEstimate($event)" style="margin-top:10px" /> }
                    <div class="field" style="margin-top:10px"><span>{{ lw.shipPer }}</span>
                      <div class="chips" role="group" [attr.aria-label]="lw.shipPer">
                        @for (p of pers; track p[0]) { <button type="button" [attr.aria-pressed]="d.ship_per === p[0]" (click)="put({ ship_per: $any(p[0]) })" [attr.data-testid]="'st-per-' + p[0]">{{ p[1] }}</button> }
                      </div>
                    </div>
                    <div class="field" style="margin-top:10px"><span>{{ w.combine }}</span>
                      <label style="display:flex;gap:10px;align-items:center;font-weight:600">
                        <input type="checkbox" [checked]="d.combine !== null" (change)="put({ combine: $any($event.target).checked ? 0 : null })" data-testid="st-combine-on" />{{ w.combineOn }}
                      </label>
                      @if (d.combine !== null) {
                        <span class="moneyin" style="height:52px;font-size:18px;max-width:200px"><span class="muted">$</span><input [tbCost]="d.combine" (tbCostChange)="put({ combine: $event })" [attr.aria-label]="w.combineCost" style="font-size:18px" data-testid="st-combine" /></span>
                      }
                      <span class="hint">{{ w.combineHint }}</span>
                    </div>
                  }
                }
              </div>
            }
            @if (ships()) {
              <div class="field" data-testid="st-times"><span>{{ w.times }}</span>
                <span class="hint" style="margin:0">{{ w.timesLead }}</span>
                <label class="field"><span>{{ w.handling }}</span>
                  <select class="input" (change)="put({ handling: $any($event.target).value === '' ? null : +$any($event.target).value })" data-testid="st-handling">
                    <option value="" [selected]="d.handling == null">{{ w.choose }}</option>
                    @for (h of handlings; track h[0]) { <option [value]="h[0]" [selected]="d.handling === h[0]">{{ h[1] }}</option> }
                  </select><span class="hint">{{ w.handlingHint }}</span>
                </label>
                <label class="field"><span>{{ w.cutoff }}</span>
                  <select class="input" (change)="put({ cutoff: $any($event.target).value })" data-testid="st-cutoff">
                    @for (c of cutoffs; track c[0]) { <option [value]="c[0]" [selected]="d.cutoff === c[0]">{{ c[1] }}</option> }
                  </select><span class="hint">{{ w.cutoffHint }}</span>
                </label>
              </div>
            }
            @if (d.name.trim().length >= 2 && !problem()) {
              <ul class="st-lines muted" [attr.aria-label]="w.reads" data-testid="st-preview">@for (l of lines(d); track $index) { <li>{{ l }}</li> }</ul>
            }
            <div class="st-acts">
              <button class="btn btn-dark" style="height:48px" [disabled]="busy()" data-testid="st-save">{{ busy() ? w.saving : w.save }}</button>
              <button type="button" class="btn btn-soft" style="height:48px" (click)="editing.set(null); error.set(null)">{{ w.cancel }}</button>
              @if (error(); as e) { <span class="errmsg" role="alert" data-testid="st-error">{{ e }}</span> }
            </div>
          </form>
        } @else {
          <div class="st-acts">
            @if (v.templates.length < max) { <button type="button" class="btn btn-blue" style="height:48px" (click)="start(null)" data-testid="st-make">{{ w.make }}</button> }
            <span class="muted">{{ w.max }}</span>
          </div>
        }
        @if (!v.templates.length && !editing()) { <div class="empty" data-testid="st-none"><span class="muted">{{ w.none }}</span></div> }
        @for (t of v.templates; track t.id) {
          <div class="st-card" role="region" [attr.aria-label]="t.name" [attr.data-testid]="'st-' + t.id">
            <div class="st-head">
              <h2>{{ t.name }}</h2>
              <span class="tag" style="background:var(--panel)" [attr.data-testid]="'st-on-' + t.id">{{ w.on(t.listings ?? 0) }}</span>
            </div>
            <ul class="st-lines">@for (l of lines(t); track $index) { <li>{{ l }}</li> }</ul>
            @if (asking() === t.id) {
              <div class="notice" role="alert" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap" [attr.data-testid]="'st-ask-' + t.id">
                <span>{{ w.removeAsk(t.listings ?? 0) }}</span>
                <button type="button" class="btn btn-dark" style="height:40px" [disabled]="busy()" (click)="remove(t)" [attr.data-testid]="'st-yes-' + t.id">{{ busy() ? w.removing : w.removeYes }}</button>
                <button type="button" class="btn btn-soft" style="height:40px" (click)="asking.set(null)">{{ w.keep }}</button>
              </div>
            } @else {
              <div class="st-acts">
                <button type="button" class="btn btn-soft" style="height:42px" (click)="start(t)" [attr.data-testid]="'st-edit-' + t.id">{{ w.edit }}</button>
                <button type="button" class="btn btn-soft" style="height:42px" (click)="openUse(t)" [attr.data-testid]="'st-use-' + t.id">{{ w.use }}</button>
                <button type="button" class="linkbtn" (click)="asking.set(t.id)" [attr.data-testid]="'st-delete-' + t.id">{{ w.remove }}</button>
              </div>
            }
            @if (using() === t.id) {
              <div style="display:flex;flex-direction:column;gap:10px" [attr.data-testid]="'st-using-' + t.id">
                <strong>{{ w.useTitle(t.name) }}</strong>
                <span class="muted">{{ w.useLead }}</span>
                @if (listings(); as all) {
                  @if (!all.length) { <span class="muted">{{ w.noListings }}</span> } @else {
                    <button type="button" class="linkbtn" style="align-self:flex-start" (click)="tickAll()">{{ w.all }}</button>
                    <div class="st-pick">
                      @for (l of all; track l.id) {
                        <label [class.off]="!l.can" [attr.data-testid]="'st-lot-' + l.id">
                          <input type="checkbox" [disabled]="!l.can" [checked]="ticked().includes(l.id)" (change)="tick(l.id, $any($event.target).checked)" />
                          <span class="t">{{ l.title || '#' + l.id }}@if (l.stock_ref) {&nbsp;<span class="muted">({{ l.stock_ref }})</span>}</span>
                          @if (!l.can) { <span class="tag">{{ w.cant }}</span> }
                          @else if (l.template === t.id) { <span class="tag">{{ w.onIt }}</span> }
                          @else if (l.template && nameOf(l.template)) { <span class="tag">{{ w.onOther(nameOf(l.template)) }}</span> }
                          @else if (l.status === 'draft') { <span class="tag">{{ w.draft }}</span> }
                        </label>
                      }
                    </div>
                    <div class="st-acts">
                      <button type="button" class="btn btn-dark" style="height:46px" [disabled]="busy() || !ticked().length" (click)="apply(t)" [attr.data-testid]="'st-apply-' + t.id">{{ w.useGo(ticked().length) }}</button>
                      <button type="button" class="btn btn-soft" style="height:46px" (click)="using.set(null)">{{ w.cancel }}</button>
                    </div>
                  }
                } @else { <span class="muted">{{ w.loading }}</span> }
              </div>
            }
          </div>
        }
        @if (!editing() && error()) { <span class="errmsg" role="alert" data-testid="st-page-error">{{ error() }}</span> }
      } @else {
        <p class="muted">{{ w.loading }}</p>
      }
    </div>
  `,
})
export class ShippingTemplatesPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  readonly w = TEMPLATES_PAGE;
  readonly lw = LIST_WORDS;
  readonly pickups = PICKUP;
  readonly pers = LIST_WORDS.shipPers;
  readonly shipMax = SHIP_MAX;
  readonly max = TEMPLATE_MAX;
  readonly view = signal<TemplatesView | null>(null);
  readonly failed = signal(false);
  readonly editing = signal<TemplateDraft | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly asking = signal<number | null>(null);
  readonly using = signal<number | null>(null);
  readonly listings = signal<TemplateListing[] | null>(null);
  readonly ticked = signal<number[]>([]);
  /** how it's shipped, one of List an item's: no shipping only while it can be picked up */
  readonly modes = computed(() => LIST_WORDS.shipModes.filter(([k]) => k !== 'none' || this.editing()?.pickup !== 'none'));
  readonly mode = computed<Mode>(() => { const d = this.editing(); return !d ? 'none' : d.ship_free ? 'free' : d.shipping.length ? 'costs' : d.ship_arrange ? 'later' : 'none'; });
  /** a business member's shipping options say nothing taking away its buyers' rights (migration 116; its membership,
   *  migration 87) */
  readonly seller = computed(() => ({ business: this.session.me()?.profile?.membership === 'business' }));
  readonly problem = computed(() => { const d = this.editing(); return d ? templateProblem(d, this.seller()) : null; });
  /** a template that ships has delivery times (migration 93) */
  readonly ships = computed(() => { const d = this.editing(); return !!d && templateShips(d); });
  readonly shipTimes = SHIP_TIMES;
  readonly dests = SHIP_DESTS;
  readonly destName = shipDestName;
  readonly handlings = HANDLING_DAYS;
  /** couriers can be priced here (migration 162): what it's sent in, and where they'd send from unless they say otherwise */
  readonly couriers = couriersOn();
  readonly parcel = signal<ParcelDraft>({ ...BLANK_PARCEL });
  readonly home = computed(() => { const p = this.session.me()?.profile; return { suburb: p?.suburb, state: p?.state, postcode: p?.postcode }; });
  readonly cutoffs = CUTOFFS;

  constructor() {
    privatePage(TEMPLATES_PAGE.title);
    afterNextRender(() => void this.begin());
  }

  private async begin() {
    if (!(await this.session.member('/sell/shipping-templates'))) return;
    await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.view.set(await firstValueFrom(this.api.get<TemplatesView>('/api/seller/shipping-templates')));
    } catch {
      this.failed.set(true);
    }
  }

  lines(t: Partial<TemplateDraft>) { return templateLines(t, this.session.me()?.profile?.state); }
  nameOf(id: number) { return this.view()?.templates.find((t) => t.id === id)?.name ?? ''; }

  // ---- the editor
  start(t: ShippingTemplate | null) {
    this.said.set(null);
    this.error.set(null);
    this.using.set(null);
    this.asking.set(null);
    const d: TemplateDraft = t ? { id: t.id, name: t.name, pickup: t.pickup, ship_free: t.ship_free, shipping: (t.shipping || []).map((o) => ({ ...o, cost: Number(o.cost) })),
      ship_arrange: t.ship_arrange, ship_per: t.ship_per, combine: t.combine == null ? null : Number(t.combine),
      handling: t.handling ?? null, cutoff: t.cutoff || BLANK_TEMPLATE.cutoff, times: [...(t.times || [])] } : { ...BLANK_TEMPLATE, shipping: [], times: [] };
    d.times = timeRows(d);
    this.parcel.set(parcelDraft(t?.parcel));
    this.editing.set(d);
  }
  put(p: Partial<TemplateDraft>) {
    this.editing.update((d) => (d ? { ...d, ...p } : d));
  }
  pick(p: Pickup) {
    // a buyer who must pick it up has no shipping, and nothing to combine
    this.put(p === 'must' ? { pickup: p, ship_free: false, ship_arrange: false, shipping: [], combine: null } : { pickup: p });
  }
  setMode(m: string) {
    const d = this.editing();
    if (!d) return;
    const shipping = m === 'costs' ? (d.shipping.length ? d.shipping : [{ label: '', cost: 0 }]) : [];
    this.put({ ship_free: m === 'free', ship_arrange: m === 'later', shipping, times: timeRows({ ship_free: m === 'free', shipping, times: d.times }),
      ...(m === 'costs' ? {} : { combine: null }) });
  }
  setShip(i: number, o: Partial<ShipOption>) { const d = this.editing(); if (d) this.put({ shipping: d.shipping.map((x, j) => (j === i ? { ...x, ...o } : x)) }); }
  addShip() { const d = this.editing(); if (d) this.put({ shipping: [...d.shipping, { label: '', cost: 0 }], times: [...(d.times || []), ''] }); }
  /** a courier's prices put on it, in place of the last ones: where each delivers to and how long it takes come too */
  useEstimate(options: EstimateOption[]) {
    const d = this.editing();
    if (!d) return;
    const rows = withEstimate(d.shipping.map((o, i) => ({ ...o, time: d.times?.[i] || '' })), options);
    this.put({ shipping: rows.map((o) => ({ label: o.label, cost: o.cost, ...(o.to ? { to: o.to } : {}) })), times: rows.map((o) => o.time || '') });
  }
  setTime(i: number, key: string) { const d = this.editing(); if (d) this.put({ times: timeRows(d).map((t, j) => (j === i ? key : t)) }); }
  removeShip(i: number) {
    const d = this.editing();
    if (!d) return;
    const shipping = d.shipping.filter((_, j) => j !== i);
    this.put({ shipping, times: (d.times || []).filter((_, j) => j !== i), ...(shipping.length ? {} : { combine: null }) });
  }

  /** what it's sent in, once it's all there (left out, so never touched, while couriers are off) */
  private sentIn() { const p = parcelFrom(this.parcel()); return parcelProblem(p) ? null : p; }

  async save(e: Event) {
    e.preventDefault();
    const d = this.editing();
    if (!d) return;
    const problem = templateProblem(d, this.seller());
    if (problem) { this.error.set(problem); return; }
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ id: number; changed: number; kept: number; templates: ShippingTemplate[] }>('/api/seller/shipping-templates',
        { op: 'save', template: { ...d, name: templateName(d.name), ship_per: (d.ship_per === 'order' ? 'order' : 'item') as ShipPer, parcel: this.couriers() ? this.sentIn() : undefined } }));
      this.view.update((v) => (v ? { ...v, templates: r.templates } : v));
      this.editing.set(null);
      this.said.set(this.w.saved(r.changed || 0, r.kept || 0));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(t: ShippingTemplate) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ listings: number; templates: ShippingTemplate[] }>('/api/seller/shipping-templates', { op: 'delete', id: t.id }));
      this.view.update((v) => (v ? { ...v, templates: r.templates } : v));
      this.asking.set(null);
      if (this.using() === t.id) this.using.set(null);
      this.said.set(this.w.deleted(r.listings || 0));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  // ---- putting it on listings
  async openUse(t: ShippingTemplate) {
    this.said.set(null);
    this.error.set(null);
    this.asking.set(null);
    this.editing.set(null);
    this.using.set(t.id);
    this.ticked.set([]);
    this.listings.set(null);
    try {
      const v = await firstValueFrom(this.api.get<TemplatesView>('/api/seller/shipping-templates', { listings: '1' }));
      this.view.update((x) => (x ? { ...x, templates: v.templates } : x));
      this.listings.set(v.listings || []);
    } catch (x) {
      this.error.set(errorText(x));
      this.using.set(null);
    }
  }
  tick(id: number, on: boolean) { this.ticked.update((t) => (on ? [...new Set([...t, id])] : t.filter((x) => x !== id))); }
  tickAll() { this.ticked.set((this.listings() || []).filter((l) => l.can).map((l) => l.id)); }

  async apply(t: ShippingTemplate) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ applied: number; kept: number; templates: ShippingTemplate[] }>('/api/seller/shipping-templates',
        { op: 'apply', id: t.id, lots: this.ticked() }));
      this.view.update((v) => (v ? { ...v, templates: r.templates } : v));
      this.using.set(null);
      this.said.set(this.w.used(r.applied || 0, r.kept || 0));
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
