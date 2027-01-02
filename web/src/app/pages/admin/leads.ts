import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { dateTime, money } from '@/lib/format';
import { LEAD_STATUSES } from '@/lib/adminActions';
import { LEADS_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

export interface StaffLead {
  id: string; ref: string; kind: string; status: string; name: string; email: string; phone: string; postcode: string | null; details: Record<string, unknown> | null;
  revenue: number | null; price: number | null; admin_note: string | null; report_url: string | null; created_at: string; lot_id: number | null; partners: { name: string } | null;
}

/** One lead's status, the partner's fee once paid and a note (POST /api/admin/lead-update; the rules are leadPatch()). */
@Component({
  selector: 'tb-lead-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="save($event)" style="display:flex;flex-direction:column;gap:6px;min-width:220px" [attr.data-testid]="'lead-form-' + lead().id">
      <select class="input" name="status" style="height:38px;font-size:14px" [attr.aria-label]="w.status">
        @for (s of statuses; track s) { <option [value]="s" [selected]="s === lead().status">{{ s }}</option> }
      </select>
      <input class="input" name="revenue" style="height:38px;font-size:14px" [placeholder]="w.fee" [attr.aria-label]="w.fee" [value]="lead().revenue ?? ''" />
      @if (lead().kind === 'inspection') { <input class="input" name="report" style="height:38px;font-size:14px" [placeholder]="w.report" [attr.aria-label]="w.report" [value]="lead().report_url ?? ''" /> }
      <input class="input" name="note" style="height:38px;font-size:14px" [placeholder]="w.note" [attr.aria-label]="w.note" [value]="lead().admin_note ?? ''" />
      <span style="display:flex;gap:8px;align-items:center"><button class="btn btn-dark" style="height:36px;font-size:13px;padding:0 14px" [disabled]="busy()">{{ w.save }}</button>@if (said(); as s) {<span class="hint" role="status">{{ s }}</span>}</span>
    </form>
  `,
})
export class LeadRowForm {
  private readonly api = inject(Api);
  readonly w = LEADS_PAGE;
  readonly statuses = LEAD_STATUSES;
  readonly lead = input.required<StaffLead>();
  readonly saved = output<void>();
  readonly busy = signal(false);
  readonly said = signal<string | null>(null);

  async save(e: Event): Promise<void> {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const report = String(f.get('report') ?? '');
    this.busy.set(true);
    this.said.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/lead-update', {
        leadId: this.lead().id, status: f.get('status'), revenue: f.get('revenue'), note: f.get('note'),
        report: report && report !== (this.lead().report_url ?? '') ? report : undefined,
      }));
      this.said.set(this.w.saved);
      this.saved.emit();
    } catch (x) {
      this.said.set(errorText(x, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * Enquiries passed to finance and insurance partners (/admin/leads?kind=&status= = GET /api/admin/leads): each is
 * emailed to the partner as it comes in; staff keep its status as partners report back and record the partner's fee,
 * so the revenue report adds up. The spreadsheet (GET /api/admin-export/leads) is for invoicing partners.
 */
@Component({
  selector: 'tb-admin-leads',
  imports: [RouterLink, StaffState, LeadRowForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted">{{ w.lede }}</p>
    <div class="pill-row" role="group" aria-label="Kind" data-testid="leads-kinds">
      @for (k of w.kinds; track k[0]) { <a class="pill pill-soft" routerLink="/admin/leads" [queryParams]="{ kind: k[0], status: status() }" [style.background]="kind() === k[0] ? 'var(--ink)' : null" [style.color]="kind() === k[0] ? '#FFFFFF' : null">{{ k[1] }}</a> }
    </div>
    <div class="pill-row" role="group" aria-label="Where it's up to" data-testid="leads-statuses">
      @for (s of w.statuses; track s[0]) { <a class="pill pill-soft" routerLink="/admin/leads" [queryParams]="{ kind: kind(), status: s[0] }" [style.background]="status() === s[0] ? 'var(--ink)' : null" [style.color]="status() === s[0] ? '#FFFFFF' : null">{{ s[1] }}</a> }
      <button type="button" class="pill pill-soft" style="border:0;cursor:pointer" [disabled]="busy()" (click)="file()" data-testid="leads-sheet">{{ w.spreadsheet }}</button>
    </div>
    @if (fileError(); as e) { <div class="notice bad" role="alert" data-testid="leads-file-error">{{ e }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as rows) {
      <div class="admin-card" style="overflow-x:auto">
        @if (!rows.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
          <table class="table" data-testid="leads-table"><thead><tr>@for (c of w.columns; track c) { <th>{{ c }}</th> }</tr></thead>
            <tbody>@for (l of rows; track l.id) {
              <tr [attr.data-testid]="'lead-' + l.ref">
                <td><b>{{ l.ref }}</b><br /><span class="muted">{{ l.kind }} · {{ l.partners?.name }}</span><br /><span class="muted">{{ when(l.created_at) }}</span>
                  @if (l.lot_id) { <br /><a class="blue" [routerLink]="['/admin/listings', l.lot_id]">{{ w.listing(l.lot_id) }}</a> }</td>
                <td>{{ l.name }}<br /><a class="blue" [href]="'tel:' + l.phone">{{ l.phone }}</a><br /><a class="blue" [href]="'mailto:' + l.email">{{ l.email }}</a>@if (l.postcode) {<br />{{ l.postcode }}}</td>
                <td style="font-size:13px">@for (d of details(l); track d[0]) { <div><span class="muted">{{ d[0] }}:</span> {{ d[1] }}</div> }@if (l.price != null) { <div><span class="muted">{{ w.priceFrom }}</span> {{ money(l.price) }}</div> }</td>
                <td><tb-lead-row [lead]="l" (saved)="page.load()" /></td>
              </tr>
            }</tbody></table>
        }
      </div>
    }
  `,
})
export class AdminLeadsPage {
  private readonly api = inject(Api);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly w = LEADS_PAGE;
  readonly kind = computed(() => { const k = this.query()?.get('kind') ?? 'all'; return ['all', 'finance', 'insurance', 'inspection'].includes(k) ? k : 'all'; });
  readonly status = computed(() => { const s = this.query()?.get('status') ?? 'open'; return LEADS_PAGE.statuses.some(([k]) => k === s) ? s : 'open'; });
  readonly busy = signal(false);
  readonly fileError = signal<string | null>(null);
  readonly sheet = computed(() => `/api/admin-export/leads?kind=${encodeURIComponent(this.kind())}`);
  readonly page = staffData(async () => (await firstValueFrom(this.api.get<{ rows: StaffLead[] }>('/api/admin/leads', { kind: this.kind(), status: this.status() }))).rows ?? []);
  readonly money = (n: number | null | undefined) => money(n);
  readonly when = dateTime;

  /** Everybody's details at once: their passkey's asked for first ('leads-file'; migration 182), and the page goes on to the download. */
  async file(): Promise<void> {
    this.busy.set(true);
    this.fileError.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/leads-file', {}));
      this.leave(this.sheet());
    } catch (e) {
      this.fileError.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** (its own, so a test can look) */
  leave(to: string): void { location.assign(to); }

  constructor() {
    privatePage(`${LEADS_PAGE.title} · Admin`);
    effect(() => { this.kind(); this.status(); void this.page.load(); });
  }

  /** what the member asked about, as the partner got it (amounts in dollars) */
  details(l: StaffLead): [string, string][] {
    return Object.entries(l.details || {}).map(([k, v]) => [k.replace('_', ' '), ['amount', 'deposit', 'balloon'].includes(k) ? money(Number(v)) : String(v)]);
  }
}
