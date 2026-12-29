import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SHOWROOM, SHOWROOM_SHOW, fillShowroom } from '@/lib/newCars';
import { NEW_CARS_ADMIN, staffWhen } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import type { ShowroomState } from '../../core/site';
import { StaffState } from '../../shared/staff-state';

/** GET /api/admin/new-cars (admin_new_cars()). */
export interface NewCarsAdmin {
  settings: { show?: string; name?: string; url?: string }; state: ShowroomState | null; new: number; demo: number; businesses: number; models: number; makes: number;
  mark: { at: string; value: { source?: string | null } } | null;
}

/** The New Car Showroom, our own team's side (/admin/new-cars, migration 168): what the menus open, what's in it, and the data company its versions and prices come from. */
@Component({
  selector: 'tb-admin-new-cars',
  imports: [RouterLink, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .an{display:flex;flex-direction:column;gap:14px}
    .an h2{margin:0;font-size:22px;font-weight:800}
    .an-pick{display:flex;gap:12px;align-items:flex-start}
    .an-pick input{width:20px;height:20px;flex-shrink:0;margin:2px 0 0}
  `,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    <tb-staff-state [loading]="!shown()" [failed]="page.failed()" (again)="page.load()" />
    @if (shown(); as d) {
      <div class="admin-card an" data-testid="new-cars-show">
        <h2>{{ w.show }}</h2>
        <b data-testid="new-cars-now">{{ now(d) }}</b>
        @for (s of kinds; track s[0]) {
          <label class="an-pick"><input type="radio" name="an-show" [checked]="show() === s[0]" (change)="show.set(s[0])" [attr.data-testid]="'new-cars-' + s[0]" /><span><b>{{ s[1] }}</b><br /><span class="muted">{{ s[2] }}</span></span></label>
        }
        @if (show() === 'partner') {
          <div class="grid2">
            <label class="field"><span>{{ w.name }}</span><input class="input" maxlength="60" [value]="name()" (input)="name.set($any($event.target).value)" data-testid="new-cars-name" /></label>
            <label class="field"><span>{{ w.url }}</span><input class="input" placeholder="https://" maxlength="500" [value]="url()" (input)="url.set($any($event.target).value)" data-testid="new-cars-url" /></label>
          </div>
        }
        @if (said(); as s) { <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="new-cars-said">{{ s.text }}</div> }
        <button type="button" class="btn btn-dark" style="align-self:flex-start" [disabled]="busy()" (click)="save()" data-testid="new-cars-save">{{ w.save }}</button>
      </div>
      <div class="admin-card an" data-testid="new-cars-here">
        <span>{{ here(d) }}</span>
        <h2>{{ w.data }}</h2>
        <span data-testid="new-cars-data">{{ data(d) }}</span>
        <a class="blue" [routerLink]="showroom" style="font-weight:700;align-self:flex-start">{{ w.open }} ›</a>
      </div>
    }
  `,
})
export class AdminNewCarsPage {
  private readonly api = inject(Api);
  readonly w = NEW_CARS_ADMIN;
  readonly kinds = SHOWROOM_SHOW;
  readonly showroom = SHOWROOM;
  readonly page = staffData(() => firstValueFrom(this.api.get<NewCarsAdmin>('/api/admin/new-cars')));
  readonly shown = signal<NewCarsAdmin | null>(null);
  readonly show = signal('auto');
  readonly name = signal('');
  readonly url = signal('');
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);

  constructor() {
    privatePage(`${NEW_CARS_ADMIN.title} · Admin`);
    effect(() => { const d = this.page.data(); if (d) untracked(() => this.take(d)); });
    void this.page.load();
  }
  private take(d: NewCarsAdmin): void {
    this.shown.set(d);
    this.show.set(d.settings.show ?? 'auto');
    this.name.set(d.settings.name ?? '');
    this.url.set(d.settings.url ?? '');
  }
  now(d: NewCarsAdmin): string { return !d.state ? this.w.now.off : d.state.show === 'partner' ? fillShowroom(this.w.now.partner, { name: d.state.name }) : this.w.now.ours; }
  here(d: NewCarsAdmin): string { return d.new + d.demo ? fillShowroom(this.w.here, { new: d.new, demo: d.demo, businesses: d.businesses }) : this.w.hereNone; }
  data(d: NewCarsAdmin): string {
    const source = d.mark?.value?.source;
    return !source ? this.w.dataNone : d.models ? fillShowroom(this.w.dataOn, { models: d.models, source, when: staffWhen(d.mark!.at) }) : `${source}. ${this.w.dataOld}`;
  }
  async save(): Promise<void> {
    this.busy.set(true);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ newCars: NewCarsAdmin; note: string }>('/api/admin/new-cars-set', { show: this.show(), name: this.name(), url: this.url() }));
      this.take(d.newCars);
      this.said.set({ ok: true, text: d.note });
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, 'That didn’t save. Try again.') });
    } finally {
      this.busy.set(false);
    }
  }
}
