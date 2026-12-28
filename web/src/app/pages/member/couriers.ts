import { ChangeDetectionStrategy, Component, afterNextRender, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { COURIER_FORM, COURIER_PAGE, type CourierBooking } from '@/lib/courier';
import { moneyAuto } from '@/lib/format';
import { SERVICE_SAID } from '@/lib/services';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Session } from '../../core/session';
import { AccountNav } from '../../shared/account-nav';
import { COURIER_TONES } from '../../shared/courier-parts';
import type { ServiceBought } from '../../shared/service-pay';

/**
 * The couriers a member has booked (/account/couriers; migration 162), newest first, each with where it is, and "Send something else" for
 * anything that isn't a sale. Stripe's page comes back here (?session= or ?payment_intent=): the payment's confirmed, the courier
 * booked, and the booking opened.
 */
@Component({
  selector: 'tb-couriers-page',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .cs{display:flex;flex-direction:column;gap:22px;min-width:0}
    .cs-row{display:flex;gap:6px 20px;flex-wrap:wrap;align-items:center;padding:16px 0;border-top:1px solid var(--line);color:inherit}
    .cs-row .t{display:flex;flex-direction:column;gap:2px;flex:1 1 280px;min-width:0;overflow-wrap:anywhere}
    .cs-row b{font-size:17px}
    .cs-row .p{font-weight:700;white-space:nowrap}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="couriers" [profile]="session.me()?.profile ?? null" />
        <div class="cs" data-testid="couriers-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (checking()) { <div class="notice" role="status" data-testid="couriers-checking">{{ w.confirming }}</div> }
          @if (error(); as e) { <div class="notice bad" role="alert" data-testid="couriers-error">{{ e }}</div> }
          @if (on() === true) { <a class="btn btn-blue" routerLink="/account/couriers/new" style="align-self:flex-start" data-testid="couriers-new">{{ w.other }}</a> }
          @else if (on() === false) { <div class="notice" data-testid="couriers-off">{{ off }}</div> }
          @if (failed()) {
            <div class="empty"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
          } @else if (list(); as rows) {
            @if (rows.length) {
              <div data-testid="couriers-list">
                @for (b of rows; track b.id) {
                  <a class="cs-row" [routerLink]="['/account/couriers', b.id]" [attr.data-testid]="'courier-' + b.id">
                    <span class="t"><b>{{ b.contents }}</b><span class="muted">{{ b.route }}, {{ b.carrier }}</span><span class="muted">{{ b.line }}</span></span>
                    @if (b.price) { <span class="p">{{ money(b.price) }}</span> }
                    <span class="tag" [style.background]="tones[b.tone]">{{ b.title }}</span>
                  </a>
                }
              </div>
            } @else if (!checking()) {
              <p class="muted" style="margin:0" data-testid="couriers-none">{{ w.none }} <a class="blue" routerLink="/sell/dashboard" style="font-weight:700">My listings ›</a></p>
            }
          } @else {
            <p class="muted">{{ w.loading }}</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class CouriersPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly session = inject(Session);
  readonly w = COURIER_PAGE;
  readonly off = COURIER_FORM.off;
  readonly tones = COURIER_TONES;
  readonly money = moneyAuto;
  readonly list = signal<CourierBooking[] | null>(null);
  /** whether one can be booked now (null until it's known) */
  readonly on = signal<boolean | null>(null);
  readonly failed = signal(false);
  readonly checking = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    privatePage(COURIER_PAGE.title);
    afterNextRender(() => void this.start());
  }

  private async start(): Promise<void> {
    if (!(await this.session.member('/account/couriers'))) return;
    const sid = this.query.get('session'), pi = this.query.get('payment_intent');
    const paid = sid && /^cs_[A-Za-z0-9_]+$/.test(sid) ? { sessionId: sid } : pi && /^pi_[A-Za-z0-9_]+$/.test(pi) ? { intentId: pi } : null;
    if (paid) {
      this.checking.set(true);
      try {
        const b = await firstValueFrom(this.api.post<ServiceBought>('/api/services/confirm', paid));
        if (b.courier) { await this.router.navigate(['/account/couriers', b.courier.id], { replaceUrl: true }); return; }
      } catch (e) {
        this.error.set(errorText(e, SERVICE_SAID.notPaid));
      } finally {
        this.checking.set(false);
      }
      this.location.replaceState('/account/couriers');
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      const d = await firstValueFrom(this.api.get<{ on: boolean; couriers: CourierBooking[] }>('/api/couriers'));
      this.on.set(d.on === true);
      this.list.set(d.couriers);
    } catch {
      this.failed.set(true);
    }
  }
}
