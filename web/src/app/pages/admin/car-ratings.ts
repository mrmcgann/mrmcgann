import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { RATING_GRADES } from '@/lib/carRatings';
import { dateTime } from '@/lib/format';
import { CAR_RATINGS_ADMIN } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Staff, staffData } from '../../core/staff';
import { StaffState } from '../../shared/staff-state';

/** GET /api/admin/car-ratings (admin_ratings()). */
export interface CarRatingsAdmin {
  safety: boolean; edition: number; models: number; cars: number; rated: number; off: number; km_year: number; prices: Record<string, number>;
  unrated: { make: string; model: string; from_year: number | null; to_year: number | null; n: number; lot: number }[];
  fuel: { models: number; at: string | null };
}

/**
 * Car ratings (/admin/car-ratings, migration 158): the safety ratings on or off, how many cars for sale have one and the
 * ones that don't, and what a year's fuel is worked out on ('car-ratings', admin_ratings_set()).
 */
@Component({
  selector: 'tb-admin-car-ratings',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="ratings-counts">
        <h2 style="font-size:22px;font-weight:800">{{ w.safety }}</h2>
        <p class="muted" style="margin:0">{{ w.safetyFrom(d.edition, d.models) }}</p>
        <div class="rows">@for (c of w.counts; track c[1]) { <div><span>{{ c[0] }}</span><b [attr.data-testid]="'ratings-count-' + c[1]">{{ d[c[1]].toLocaleString('en-AU') }}</b></div> }</div>
        @if (staff.can('car-ratings')) {
          <label class="checkrow" style="font-weight:600"><input type="checkbox" [checked]="safety()" (change)="safety.set($any($event.target).checked)" data-testid="ratings-on" />{{ w.show }}</label>
          <span class="hint" style="margin:0">{{ w.showHint }}</span>
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:14px" data-testid="ratings-fuel">
        <h2 style="font-size:22px;font-weight:800">{{ w.fuel }}</h2>
        <p class="muted" style="margin:0" data-testid="ratings-guide">{{ d.fuel.models && d.fuel.at ? w.fuelFrom(d.fuel.models, when(d.fuel.at)) : w.fuelNone }}</p>
        @if (staff.can('car-ratings')) {
          <b>{{ w.prices }}</b>
          <span class="hint" style="margin:0">{{ w.pricesLead }}</span>
          <div class="grid3">
            @for (g of grades; track g[0]) {
              <label class="field"><span>{{ g[1] }}</span><input class="input" inputmode="decimal" [value]="prices()[g[0]] || ''" (input)="price(g[0], $any($event.target).value)" [attr.data-testid]="'ratings-price-' + g[0]" /></label>
            }
            <label class="field"><span>{{ w.km }}</span><input class="input" inputmode="numeric" [value]="km()" (input)="km.set($any($event.target).value)" data-testid="ratings-km" /></label>
          </div>
        }
      </div>

      @if (staff.can('car-ratings')) {
        <span class="pill-row" style="align-items:center">
          <button type="button" class="btn btn-dark" style="height:44px" [disabled]="saving()" (click)="save()" data-testid="ratings-save">{{ saving() ? w.saving : w.save }}</button>
          @if (said(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="ratings-said">{{ s.text }}</span> }
        </span>
      }

      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="ratings-unrated">
        <h2 style="font-size:22px;font-weight:800">{{ w.unrated }}</h2>
        @if (d.unrated.length) {
          <p class="muted" style="margin:0;max-width:760px">{{ w.unratedLead }}</p>
          <div style="overflow-x:auto">
            <table class="table"><thead><tr>@for (c of w.unratedColumns; track c) { <th>{{ c }}</th> }</tr></thead>
              <tbody>@for (u of d.unrated; track u.lot) {
                <tr><td><a class="blue" [routerLink]="['/admin/listings', u.lot]">{{ u.make }} {{ u.model }}</a></td><td>{{ w.years(u.from_year, u.to_year) }}</td><td>{{ u.n.toLocaleString('en-AU') }}</td></tr>
              }</tbody></table>
          </div>
        } @else { <p class="muted" style="margin:0">{{ w.unratedNone }}</p> }
      </div>
    }
  `,
})
export class AdminCarRatingsPage {
  private readonly api = inject(Api);
  readonly staff = inject(Staff);
  readonly w = CAR_RATINGS_ADMIN;
  readonly grades = RATING_GRADES;
  readonly page = staffData(() => firstValueFrom(this.api.get<CarRatingsAdmin>('/api/admin/car-ratings')));
  readonly safety = signal(true);
  readonly km = signal('');
  readonly prices = signal<Record<string, string>>({});
  readonly saving = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly when = dateTime;

  constructor() {
    privatePage(`${CAR_RATINGS_ADMIN.title} · Admin`);
    // the form starts from what's saved (and again after each load)
    effect(() => {
      const d = this.page.data();
      if (!d) return;
      this.safety.set(d.safety);
      this.km.set(String(d.km_year));
      this.prices.set(Object.fromEntries(Object.entries(d.prices).map(([k, v]) => [k, String(v)])));
    });
    void this.page.load();
  }

  price(grade: string, value: string): void {
    this.prices.update((p) => ({ ...p, [grade]: value }));
  }

  async save(): Promise<void> {
    this.saving.set(true);
    this.said.set(null);
    try {
      const answer = await firstValueFrom(this.api.post<{ note?: string }>('/api/admin/car-ratings', { safety: this.safety(), kmYear: this.km().trim(), prices: this.prices() }));
      this.said.set({ ok: true, text: answer?.note || '' });
      void this.page.load();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.saving.set(false);
    }
  }
}
