import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { money } from '@/lib/format';
import { CAT, type CategoryKey } from '@/lib/categories';
import { INSPECTION_FEATURES, INSURANCE_FEATURES, WARRANTY_FEATURES } from '@/lib/finance';
import { PARTNER_BASIS, PARTNER_CATEGORIES, PARTNER_LABELS, PARTNER_NUMBERS, PARTNER_STATES, PARTNER_TEXTS } from '@/lib/adminActions';
import { MARKET_PARTNER_KINDS, PARTNER_KIND_LABELS, PARTNERS_PAGE } from '@/lib/staffWords';
import type { Partner } from '@/lib/types';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

type Priv = { partner_id: string; lead_email: string | null; contact_name: string | null; notes: string | null };
type Stat = { partner_id: string; clicks: number; leads: number; converted: number; revenue: number };
/** GET /api/admin/partners: every partner, its private details, and partner_stats() over 30 days and all time. */
export interface StaffPartners { partners: Partner[]; private: Priv[]; last30: Stat[]; all: Stat[] }

const FLAGS = ['active', 'accepts_leads', 'sponsored', 'sample'] as const;

/**
 * Adding or changing a partner (POST /api/admin/partner-save, checked on the server by partnerInput(): the credit and
 * insurance rules, numbers that are numbers, secure links). A new one is a lender or broker, an insurer, or a company to
 * book an inspection or a mechanic with (migration 160: where it works and what it looks at); one already saved keeps its
 * kind.
 */
@Component({
  selector: 'tb-partner-editor',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (!open() && !begin()) {
      <button type="button" [class]="partner() ? 'btn btn-soft' : 'btn btn-dark'" style="height:38px;font-size:13px;padding:0 14px;align-self:flex-start" (click)="start()" [attr.data-testid]="partner() ? 'partner-edit' : 'partner-add'">{{ partner() ? w.edit : w.add }}</button>
    } @else {
      <form class="admin-card" style="display:flex;flex-direction:column;gap:12px;min-width:320px" (submit)="save($event)" novalidate data-testid="partner-editor">
        <label class="field"><span>{{ w.type }}</span>
          <select class="input" name="kind" [disabled]="!!partner()" (change)="kind.set($any($event.target).value)">
            @for (k of kinds(); track k[0]) { <option [value]="k[0]" [selected]="k[0] === kind()">{{ k[1] }}</option> }
          </select></label>
        <div class="grid2">@for (k of ['name', 'slug', 'licence', 'sort']; track k) { <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: k }" /> }</div>
        <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: 'blurb' }" />
        @if (kind() === 'finance') {
          <div class="grid3">@for (k of financeFields; track k) { <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: k }" /> }</div>
        }
        @if (kind() === 'inspection' || kind() === 'mechanic') {
          <span class="hint" style="margin:0">{{ w.bookHint }}</span>
          <div class="grid2">@for (k of ['price_from', 'turnaround']; track k) { <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: k }" /> }</div>
          @if (kind() === 'inspection') {
            <div class="grid3">@for (f of features(); track f[0]) {
              <label class="field"><span>{{ f[1] }}</span><input class="input" [name]="'f_' + f[0]" [value]="feature(f[0])" /></label>
            }</div>
          }
          <fieldset style="border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px"><legend style="font-weight:700;padding:0;margin-bottom:8px">{{ w.states }}</legend>
            <div class="pill-row">@for (s of states; track s) { <label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" name="states" [value]="s" [checked]="has('states', s)" [attr.data-testid]="'partner-state-' + s" /> {{ s }}</label> }</div>
            <span class="hint" style="margin:0">{{ w.statesHint }}</span></fieldset>
          <fieldset style="border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px"><legend style="font-weight:700;padding:0;margin-bottom:8px">{{ w.categories }}</legend>
            <div class="pill-row">@for (c of categories; track c[0]) { <label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" name="categories" [value]="c[0]" [checked]="has('categories', c[0])" [attr.data-testid]="'partner-cat-' + c[0]" /> {{ c[1] }}</label> }</div>
            <span class="hint" style="margin:0">{{ w.categoriesHint }}</span></fieldset>
        }
        @if (kind() === 'transport') { <div class="grid2"><ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: 'turnaround' }" /></div> }
        @if (kind() === 'insurance' || kind() === 'warranty') {
          <div class="grid3">@for (f of features(); track f[0]) {
            <label class="field"><span>{{ f[1] }}</span><input class="input" [name]="'f_' + f[0]" [value]="feature(f[0])" /></label>
          }</div>
          <div class="grid2">@for (k of ['pds_url', 'tmd_url']; track k) { <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: k }" /> }</div>
        }
        <div class="grid2">@for (k of ['referral_url', 'privacy_url']; track k) { <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: k }" /> }</div>
        <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: 'commission_note' }" />
        <div class="grid3">
          <label class="field"><span>{{ w.leadEmail }}</span><input class="input" name="lead_email" type="email" [value]="priv()?.lead_email ?? ''" /></label>
          <label class="field"><span>{{ w.contact }}</span><input class="input" name="contact_name" [value]="priv()?.contact_name ?? ''" /></label>
          <label class="field"><span>{{ w.notes }}</span><input class="input" name="notes" [value]="priv()?.notes ?? ''" /></label>
        </div>
        <div class="pill-row">@for (k of flags; track k) {
          <label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" [name]="k" [checked]="flag(k)" /> {{ w.flags[k] }}</label>
        }</div>
        @if (error(); as e) { <span class="notice bad" role="alert">{{ e }}</span> }
        <span style="display:flex;gap:8px"><button class="btn btn-blue" style="height:42px;font-size:14px" [disabled]="busy()" data-testid="partner-save">{{ busy() ? w.saving : w.save }}</button>
          <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" (click)="open.set(false); closed.emit()">{{ w.cancel }}</button></span>
      </form>
    }
    <ng-template #field let-k>
      <label class="field"><span>{{ labels[k] || k }}</span><input class="input" [name]="k" [value]="text(k)" /></label>
    </ng-template>
  `,
})
export class PartnerEditor {
  private readonly api = inject(Api);
  readonly w = PARTNERS_PAGE;
  readonly labels = PARTNER_LABELS;
  readonly flags = FLAGS;
  readonly financeFields = ['rate_from', 'comparison_rate', 'comparison_basis', 'establishment_fee', 'monthly_fee', 'min_amount', 'max_amount', 'min_term_months', 'max_term_months'];
  readonly partner = input<Partner | null>(null);
  readonly priv = input<Priv | null>(null);
  readonly saved = output<void>();
  /** open from the start, in a row of its own under the partner's (the page's own Edit button opens it) */
  readonly begin = input(false);
  readonly closed = output<void>();
  readonly open = signal(false);
  readonly kind = linkedSignal<string>(() => this.partner()?.kind ?? 'finance');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** where an inspection or mechanic partner can work, and what it can look at (migration 160) */
  readonly states = PARTNER_STATES;
  readonly categories = PARTNER_CATEGORIES.map((k): [string, string] => [k, CAT[k as CategoryKey]?.label ?? k]);
  has(k: 'states' | 'categories', v: string): boolean { return (this.partner()?.[k] ?? []).includes(v); }
  /** a new partner is the marketplace's; one already saved shows its own kind */
  readonly kinds = computed((): [string, string][] => {
    const p = this.partner();
    return p ? [[p.kind, PARTNER_KIND_LABELS[p.kind] ?? p.kind]] : MARKET_PARTNER_KINDS;
  });
  readonly features = computed(() => (this.kind() === 'insurance' ? INSURANCE_FEATURES : this.kind() === 'inspection' ? INSPECTION_FEATURES : WARRANTY_FEATURES));

  start(): void {
    this.kind.set(this.partner()?.kind ?? 'finance');
    this.error.set(null);
    this.open.set(true);
  }

  text(k: string): string {
    const v = (this.partner() as unknown as Record<string, unknown> | null)?.[k];
    return v != null ? String(v) : k === 'comparison_basis' ? PARTNER_BASIS : '';
  }

  feature(k: string): string {
    const v = this.partner()?.features?.[k];
    return v != null ? String(v) : '';
  }

  flag(k: (typeof FLAGS)[number]): boolean {
    const p = this.partner();
    if (!p) return k === 'accepts_leads';
    return !!p[k];
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const kind = this.kind();
    const feats = kind === 'insurance' ? INSURANCE_FEATURES : kind === 'warranty' ? WARRANTY_FEATURES : kind === 'inspection' ? INSPECTION_FEATURES : [];
    const covers = kind === 'inspection' || kind === 'mechanic' ? { states: f.getAll('states').map(String), categories: f.getAll('categories').map(String) } : {};
    const features = Object.fromEntries(feats.map(([k]) => [k, String(f.get(`f_${k}`) ?? '')]));
    // fields this kind doesn't show keep what they had (as the first website's editor sends them)
    const fields = Object.fromEntries([...PARTNER_NUMBERS, ...PARTNER_TEXTS, 'lead_email', 'contact_name', 'notes'].map((k) => [k, f.has(k) ? String(f.get(k) ?? '') : k === 'lead_email' || k === 'contact_name' || k === 'notes' ? String(this.priv()?.[k] ?? '') : this.text(k)]));
    const flags = Object.fromEntries(FLAGS.map((k) => [k, f.get(k) === 'on']));
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/partner-save', { partnerId: this.partner()?.id ?? null, kind, ...fields, features, ...covers, ...flags }));
      this.open.set(false);
      this.saved.emit();
    } catch (x) {
      this.error.set(errorText(x, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * Partners (/admin/partners = GET /api/admin/partners): the lenders, brokers and insurers that show on the finance and
 * insurance pages, and the companies to book an inspection or a mechanic with, once they're switched on, where their leads go, and what each has earned.
 */
@Component({
  selector: 'tb-admin-partners',
  imports: [StaffState, PartnerEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <p class="muted" data-testid="partners-lede">{{ w.lede(money(total())) }}</p>
      @if (saved()) { <div class="notice ok" role="status" data-testid="partners-notice">{{ w.saved }}</div> }
      <div class="admin-card" style="overflow-x:auto">
        @if (!d.partners.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="partners-table"><thead><tr>@for (c of w.columns; track $index) { <th>{{ c }}@if (!c) {<span class="sr-only">What you can do</span>}</th> }</tr></thead>
            <tbody>@for (p of d.partners; track p.id) {
              <tr [attr.data-testid]="'partner-' + p.slug">
                <td><b>{{ p.name }}</b>@if (p.sample) { <span class="status-pill" style="margin-left:6px">{{ w.sample }}</span> }<br /><span class="muted">{{ kindLine(p) }}</span></td>
                <td>{{ p.active ? w.on : w.off }}{{ p.sponsored ? w.sponsored : '' }}<br /><span class="muted">{{ shows(p) }}</span></td>
                <td>{{ w.clicks(stat(d.last30, p.id).clicks, stat(d.last30, p.id).leads) }}<br /><span class="muted">{{ w.converted(stat(d.last30, p.id).converted, money(stat(d.last30, p.id).revenue)) }}</span></td>
                <td>{{ w.clicks(stat(d.all, p.id).clicks, stat(d.all, p.id).leads) }}<br /><span class="muted">{{ w.converted(stat(d.all, p.id).converted, money(stat(d.all, p.id).revenue)) }}</span></td>
                <td>@if (editing() !== p.id) { <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="editing.set(p.id)" data-testid="partner-edit">{{ w.edit }}</button> }</td>
              </tr>
              @if (editing() === p.id) {
                <tr><td [attr.colspan]="w.columns.length"><tb-partner-editor [partner]="p" [priv]="privOf(d, p.id)" [begin]="true" (saved)="editing.set(null); done()" (closed)="editing.set(null)" /></td></tr>
              }
            }</tbody></table>
        }
      </div>
      <tb-partner-editor (saved)="done()" />
    }
  `,
})
export class AdminPartnersPage {
  private readonly api = inject(Api);
  readonly w = PARTNERS_PAGE;
  readonly page = staffData(() => firstValueFrom(this.api.get<StaffPartners>('/api/admin/partners')));
  readonly total = computed(() => (this.page.data()?.all ?? []).reduce((a, r) => a + Number(r.revenue || 0), 0));
  readonly saved = signal(false);
  /** the partner being changed */
  readonly editing = signal<string | null>(null);
  readonly money = (n: number | null | undefined) => money(n);

  constructor() {
    privatePage(`${PARTNERS_PAGE.title} · Admin`);
    void this.page.load();
  }

  stat(rows: Stat[], id: string): Stat {
    return rows.find((r) => r.partner_id === id) ?? { partner_id: id, clicks: 0, leads: 0, converted: 0, revenue: 0 };
  }

  privOf(d: StaffPartners, id: string): Priv | null {
    return d.private.find((x) => x.partner_id === id) ?? null;
  }

  /** what they do, and the licence a lender or an insurer needs */
  kindLine(p: Partner): string {
    return p.licence ? `${p.kind} · ${p.licence}` : p.kind === 'finance' || p.kind === 'insurance' || p.kind === 'warranty' ? `${p.kind} · ${this.w.noLicence}` : p.kind;
  }

  shows(p: Partner): string {
    if (p.kind === 'finance') return this.w.rate(String(p.rate_from ?? '-'), String(p.comparison_rate ?? '-'));
    if (p.kind === 'inspection' || p.kind === 'mechanic') return [p.states?.length ? p.states.join(', ') : '', p.price_from ? this.w.priceFrom(money(p.price_from)) : ''].filter(Boolean).join(' · ');
    return '';
  }

  done(): void {
    this.saved.set(true);
    void this.page.load();
  }
}
