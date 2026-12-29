import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BOOSTS_PAGE, boostResultsLine, boostWhyNot, type Boost, type DealerBoosts } from '@/lib/boosts';
import { moneyAuto } from '@/lib/format';
import { SERVICE_SAID } from '@/lib/services';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { ServicePay, type ServiceBought } from '../../shared/service-pay';

/**
 * Boosts (/dealer/boosts; migration 165, register section 119), as the reference site has them: the one that comes with a
 * Premium or Ultimate package (each listing back at the top of its level every two weeks, by itself, and the next to go),
 * and the one its owner buys for 7 days (everything up but cars, parts and gear before every listing that isn't boosted),
 * at the price for what it lifts now. Running, the next one lined up, and the last ones with the views and leads their
 * listings had beside the days before. Everyone on the team sees it; only the owner buys, from the balance, on the
 * business's account or by card (Stripe's page comes back here).
 */
@Component({
  selector: 'tb-dealer-boosts',
  imports: [RouterLink, ServicePay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .bo-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:20px;align-items:start}
    .bo-card{gap:14px}
    .bo-card h3{font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .bo-card h4{font-size:15px;font-weight:800;margin:0}
    .bo-card p{margin:0;line-height:1.55;max-width:68ch}
    .bo-notes{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:var(--ink2);line-height:1.5}
    .bo-next{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
    .bo-next li{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid var(--line)}
    .bo-next a{min-width:0;overflow-wrap:anywhere;font-weight:700}
    .bo-next span{color:var(--muted);white-space:nowrap}
    .bo-state{display:flex;flex-direction:column;gap:6px;padding:16px 18px;border-radius:16px;background:var(--mint)}
    .bo-state.wait{background:var(--panel)}
    .bo-state b{font-size:16px}
    .bo-price{display:flex;flex-direction:column;gap:4px;padding-top:14px;border-top:1px solid var(--line)}
    .bo-price b{font-size:22px;font-weight:800;letter-spacing:-0.01em}
    .bo-pay{display:flex;flex-direction:column;gap:14px;padding:18px;border-radius:16px;background:var(--panel);--field:#FFFFFF}
    .bo-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
    .bo-list li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 32px;padding:14px 0;border-top:1px solid var(--line);line-height:1.5}
    .bo-did,.bo-cost{display:flex;flex-direction:column;gap:2px;min-width:0}
    .bo-cost{text-align:right;white-space:nowrap}
    @media (max-width:900px){.bo-two{grid-template-columns:minmax(0,1fr)}}
    @media (max-width:520px){.bo-next li{flex-direction:column;gap:2px}.bo-list li{grid-template-columns:minmax(0,1fr)}.bo-cost{text-align:left}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (error(); as e) { <div class="notice bad" role="alert" data-testid="bo-error">{{ e }}</div> }
    @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="bo-said">{{ s }}</p> }
    @if (failed()) {
      <div class="empty" data-testid="bo-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!page()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @let p = page()!;
      @let o = p.offer;
      <div class="bo-two">
        <section class="admin-card dl-card bo-card" aria-labelledby="bo-with-h" data-testid="bo-package">
          <h3 id="bo-with-h">{{ w.fromPackage }}</h3>
          @if (p.again.on) {
            <p>{{ w.packageOn(p.plan) }}</p>
            <p class="muted" data-testid="bo-covered">{{ w.covered(p.again.listings) }}</p>
            @if (p.again.next.length) {
              <h4>{{ w.next }}</h4>
              <ul class="bo-next" data-testid="bo-next">
                @for (n of p.again.next; track n.id) { <li><a [routerLink]="['/lot', n.id]">{{ n.title }}</a><span>{{ n.on }}</span></li> }
              </ul>
            }
          } @else {
            <p data-testid="bo-no-package">{{ w.packageOff }}</p>
            @if (p.owner) { <span><a class="btn btn-soft" routerLink="/account/store">{{ w.changePackage }}</a></span> }
          }
        </section>

        <section class="admin-card dl-card bo-card" aria-labelledby="bo-buy-h" data-testid="bo-buy">
          <h3 id="bo-buy-h">{{ w.bought }}</h3>
          @if (p.running; as r) {
            <div class="bo-state" data-testid="bo-running">
              <b>{{ w.running }}</b>
              <span>{{ w.until(r.ends) }}</span>
              <span>{{ results(r.results) || w.tooSoon }}</span>
            </div>
          }
          @if (p.waiting; as r) {
            <div class="bo-state wait" data-testid="bo-waiting"><b>{{ w.waiting }}</b><span>{{ w.from(r.starts) }}</span></div>
          }
          <p>{{ w.does }}</p>
          <ul class="bo-notes">
            <li>{{ w.lifts(o.cars) }}@if (!o.cars && o.cars_up) { <span data-testid="bo-cars"> {{ w.carsStay(o.cars_up) }}</span> }</li>
            <li>{{ w.fair }}</li>
          </ul>
          @if (whyNot(); as y) {
            <p class="muted" data-testid="bo-why">{{ y.line }}@if (y.to && p.owner) { <a class="blue" [routerLink]="y.to" style="font-weight:700">{{ y.go }} ›</a> }</p>
          } @else {
            <div class="bo-price">
              <b data-testid="bo-total">{{ w.total(o.listings, o.price ?? 0) }}</b>
              <span class="muted">{{ w.each(o.each ?? 0) }}</span>
            </div>
            @if (!p.owner) {
              <p class="muted" data-testid="bo-owner-only">{{ w.ownerOnly }}</p>
            } @else if (!buying()) {
              <span><button type="button" class="btn btn-dark" (click)="start()" data-testid="bo-go">{{ p.running ? w.goNext : w.go(o.listings) }}</button></span>
            } @else {
              <div class="bo-pay" data-testid="bo-pay">
                <span>{{ p.running ? w.startsNext(p.running.ends) : w.startsNow }}</span>
                <tb-service-pay [price]="o.price ?? 0" [what]="{ kind: 'boost', listings: o.listings }" back="/dealer/boosts" (bought)="done($event)" />
                <span><button type="button" class="btn btn-soft" style="background:#FFFFFF" (click)="buying.set(false)">{{ w.notNow }}</button></span>
              </div>
            }
          }
        </section>
      </div>

      <section class="admin-card dl-card" aria-labelledby="bo-past-h" data-testid="bo-past">
        <h3 id="bo-past-h" style="font-size:20px;font-weight:800;letter-spacing:-0.01em;margin:0">{{ w.past }}</h3>
        @if (!p.past.length) {
          <p class="muted" style="margin:0">{{ p.running ? w.pastRunning : w.pastNone }}</p>
        } @else {
          <p class="muted" style="margin:0">{{ w.pastLede }}</p>
          <ul class="bo-list">
            @for (b of p.past; track b.id) {
              <li [attr.data-testid]="'bo-past-' + b.id">
                <span class="bo-did">
                  <b>{{ w.ran(b.starts, b.ends) }}</b>
                  <span>{{ results(b.results) || w.short }}</span>
                  @if (b.status === 'stopped') { <span class="muted">{{ w.stopped }}</span> }
                </span>
                <span class="bo-cost">
                  <b>{{ money(b.sale.amount) }}</b>
                  <span class="muted">{{ b.sale.what }}, {{ b.ref }}</span>
                  @if (b.sale.how === 'account') { <span class="muted">{{ w.onAccount }}</span> } @else { <a class="blue" [href]="'/api/services/' + b.sale.id + '/invoice'" target="_blank" rel="noopener">{{ w.invoice }}</a> }
                  @if (b.sale.status === 'refunded') { <span class="muted">{{ w.refunded }}</span> }
                </span>
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
})
export class DealerBoostsPage {
  private readonly api = inject(Api);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly w = BOOSTS_PAGE;
  readonly money = moneyAuto;
  readonly results = boostResultsLine;
  readonly page = signal<DealerBoosts | null>(null);
  readonly failed = signal(false);
  readonly error = signal('');
  readonly said = signal('');
  /** the pay box, once its button's pressed */
  readonly buying = signal(false);
  readonly whyNot = computed(() => { const p = this.page(); return p ? boostWhyNot(p.offer) : null; });

  constructor() {
    afterNextRender(() => void this.begin());
  }

  /** Back from Stripe's page or the bank's check, it's confirmed first, so the page shows it. */
  private async begin(): Promise<void> {
    const sid = this.query.get('session'), pi = this.query.get('payment_intent');
    const paid = sid && /^cs_[A-Za-z0-9_]+$/.test(sid) ? { sessionId: sid } : pi && /^pi_[A-Za-z0-9_]+$/.test(pi) ? { intentId: pi } : null;
    if (paid) {
      this.location.replaceState('/dealer/boosts');
      try {
        this.done(await firstValueFrom(this.api.post<ServiceBought>('/api/services/confirm', paid)));
      } catch (e) {
        this.error.set(errorText(e, SERVICE_SAID.notPaid));
      }
    }
    if (!this.page()) await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.page.set(await firstValueFrom(this.api.get<DealerBoosts>('/api/dealer/boosts')));
    } catch {
      this.failed.set(true);
    }
  }

  start(): void {
    this.said.set('');
    this.error.set('');
    this.buying.set(true);
  }

  /** Paid for: running, lined up behind the one that is, or given straight back when it couldn't go ahead. */
  done(d: ServiceBought): void {
    this.buying.set(false);
    this.said.set(d.sale.status === 'refunded' ? this.w.gaveBack : this.mine(d.boosts?.waiting, d) ? this.w.linedUp : this.w.started);
    if (d.boosts) this.page.set(d.boosts);
    else void this.load();
  }

  private mine(b: Boost | null | undefined, d: ServiceBought): boolean { return b?.sale.id === d.sale.id; }
}
