import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  AUTOBILLER_PAGE, AUTOBILLER_SAID, chargeDay, chargeLine, nextLine, offLine, termsPoints, type AutobillerCard, type AutobillerCharge, type MyAutobiller,
} from '@/lib/autobiller';
import { balanceRules } from '@/lib/balance';
import { money } from '@/lib/format';
import { cardLine, fillCard } from '@/lib/savedCards';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';

/** GET /api/autobiller: my_autobiller(), and whether it can be turned on here now. */
export interface AutobillerView extends MyAutobiller { ready: boolean }

const cents = (n: number | null | undefined) => money(Number(n) || 0, true);

/**
 * Autobiller (/account/autobiller; migration 133), the reference site's "post-paid option" for the balance, managed on the website as
 * the reference site's is: on or off, the card it charges, the week's charge, why it last went off, the charges so far. Turning it on
 * (or changing its card) has the member choose one of their saved cards and agree to its terms; their bank checks the card
 * for later charges first, on its own page if it wants to, and comes back here (?setup_intent=, finished by the API, as
 * Stripe's message finishes it too). Turning it off is asked on the page.
 */
@Component({
  selector: 'tb-autobiller',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ab{display:flex;flex-direction:column;gap:22px;min-width:0}
    .ab-state{display:flex;flex-direction:column;gap:8px;padding:18px 20px;border-radius:20px;background:var(--panel)}
    .ab-state.on{box-shadow:inset 5px 0 0 var(--mint)}
    .ab-state b.big{font-size:20px}
    .ab-acts{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px}
    .ab-ask{display:flex;flex-direction:column;gap:8px;padding-top:12px;border-top:1px solid var(--line)}
    .ab-ask .ab-acts{margin-top:0}
    .ab-set{display:flex;flex-direction:column;gap:14px}
    .ab-points{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px;max-width:72ch}
    .ab-agree{display:flex;gap:10px;align-items:flex-start;max-width:72ch;font-size:15px}
    .ab-agree input{margin-top:4px;width:18px;height:18px;flex:none}
    .ab-list{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;font-size:15px}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="autobiller" [profile]="session.me()?.profile ?? null" />
        <div class="ab" data-testid="autobiller-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (checking()) { <div class="notice" role="status" data-testid="autobiller-checking">{{ w.turningOn }}</div> }
          @if (said(); as s) { <div class="notice ok" role="status" data-testid="autobiller-said">{{ s }}</div> }
          @if (error(); as e) { <div class="notice bad" role="alert" data-testid="autobiller-error">{{ e }}</div> }
          @if (failed()) {
            <div class="empty" data-testid="autobiller-failed"><span class="muted">{{ said_.notChecked }}</span><button type="button" class="btn btn-dark" (click)="load()">Try again</button></div>
          } @else if (!data()) {
            <p class="muted">{{ w.loading }}</p>
          } @else {
            @let d = data()!;
            <div class="ab-state" [class.on]="d.on" data-testid="autobiller-state">
              @if (d.on) {
                <b class="big">{{ w.on }}</b>
                <span data-testid="autobiller-card">{{ onLine() }}</span>
                @if (d.since) { <span class="muted" style="font-size:14px">{{ since() }}</span> }
                <span data-testid="autobiller-next">{{ next() }}</span>
                @if (!changing() && !asking()) {
                  <div class="ab-acts">
                    @if (d.ready && d.cards.length > 1) { <button type="button" class="btn btn-soft" (click)="startChange()" data-testid="autobiller-change">{{ w.change }}</button> }
                    <button type="button" class="btn btn-soft" (click)="asking.set(true)" [attr.aria-expanded]="asking()" data-testid="autobiller-off">{{ w.turnOff }}</button>
                  </div>
                }
                @if (asking()) {
                  <div class="ab-ask" role="alert" data-testid="autobiller-off-ask">
                    <b>{{ w.turnOffAsk }}</b>
                    @if (d.charge?.status === 'told') { <span>{{ offCharge(d.charge!) }}</span> }
                    @if (d.owe > 0) { <span>{{ offOwe() }}</span> }
                    <div class="ab-acts">
                      <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="off()" data-testid="autobiller-off-yes">{{ w.turnOffYes }}</button>
                      <button type="button" class="btn btn-soft" (click)="asking.set(false)">{{ w.keepOn }}</button>
                    </div>
                  </div>
                }
              } @else {
                <b class="big">{{ w.off }}</b>
                @if (why(); as y) { <span data-testid="autobiller-why">{{ y }}</span> }
                @if (bankSaid(); as s) { <span class="muted" data-testid="autobiller-bank">{{ s }}</span> }
                @if (d.owe > 0) {
                  <div class="notice" style="margin-top:6px" data-testid="autobiller-owe">{{ owe() }} <a class="blue" routerLink="/account/balance" style="font-weight:700">{{ w.payOwed }}</a></div>
                }
              }
            </div>

            @if (!d.on || changing()) {
              @if (!d.ready) {
                <div class="notice" data-testid="autobiller-not-ready">{{ said_.off }}</div>
              } @else if (!d.authenticated) {
                <div class="notice" data-testid="autobiller-authenticate">{{ authenticate() }} <a class="blue" routerLink="/account/balance" style="font-weight:700">Top up</a></div>
              } @else if (!d.on && d.owe > 0) {
                <!-- what's owed is paid first: the notice above says so -->
              } @else {
                <form class="ab-set" (submit)="turnOn($event)" novalidate data-testid="autobiller-form">
                  @if (!choices().length) {
                    <p style="margin:0" data-testid="autobiller-no-cards">{{ w.noCards }} <a class="blue" routerLink="/account/cards" style="font-weight:700">{{ w.saveCard }}</a></p>
                  } @else {
                    <div class="choice" role="radiogroup" [attr.aria-label]="w.choose" data-testid="autobiller-cards">
                      <b>{{ w.choose }}</b>
                      @for (c of choices(); track c.id) {
                        <label [class.on]="card() === c.id">
                          <input type="radio" name="autobiller-card" [checked]="card() === c.id" (change)="picked.set(c.id)" [attr.data-testid]="'autobiller-card-' + c.id" />
                          <span><b>{{ c.name }}</b><span class="muted">{{ cardLine(c) }}</span></span>
                        </label>
                      }
                    </div>
                    <a class="blue" routerLink="/account/cards" style="font-weight:700;font-size:14px;align-self:flex-start">{{ w.saveAnother }}</a>
                    @if (!d.on) {
                      <h2 style="margin:4px 0 0;font-size:20px">{{ w.terms }}</h2>
                      <ul class="ab-points">@for (p of points; track p) { <li>{{ p }}</li> }</ul>
                      <label class="ab-agree">
                        <input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="autobiller-agree" />
                        <span>{{ w.agree }} <a class="blue" routerLink="/terms" fragment="m-balance">{{ w.readTerms }}</a></span>
                      </label>
                    }
                    <div class="ab-acts">
                      <button class="btn btn-blue" [disabled]="busy() || !card() || (!d.on && !agree())" data-testid="autobiller-on">{{ busy() ? w.turningOn : d.on ? w.changeGo : w.turnOn }}</button>
                      @if (changing()) { <button type="button" class="btn btn-soft" (click)="changing.set(false)">{{ w.keepCard }}</button> }
                    </div>
                    <span class="hint" style="margin:0">{{ w.bankCheck }}</span>
                  }
                </form>
              }
            }

            <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="ab-h">
              <h2 id="ab-h" style="margin:0;font-size:20px">{{ w.history }}</h2>
              @if (!d.charges.length) { <p class="muted" style="margin:0">{{ w.none }}</p> } @else {
                <ul class="ab-list" data-testid="autobiller-charges">
                  @for (c of d.charges; track c.id) { <li [attr.data-testid]="'autobiller-charge-' + c.id">{{ line(c) }}</li> }
                </ul>
              }
            </section>
            <a class="blue" routerLink="/account/balance" style="font-weight:700;align-self:flex-start">Your balance ›</a>
          }
        </div>
      </div>
    </div>
  `,
})
export class AutobillerPage {
  private readonly api = inject(Api);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly session = inject(Session);
  readonly w = AUTOBILLER_PAGE;
  readonly said_ = AUTOBILLER_SAID;
  readonly points = termsPoints();
  readonly data = signal<AutobillerView | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly checking = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly asking = signal(false);
  readonly changing = signal(false);
  readonly agree = signal(false);
  readonly picked = signal<number | null>(null);

  /** the cards it can charge: their saved cards in date, without the one it charges now when changing */
  readonly choices = computed(() => {
    const d = this.data();
    if (!d) return [];
    return d.cards.filter((c) => c.state !== 'expired' && !(d.on && d.card?.id === c.id));
  });
  /** the card chosen: theirs, or the one it charged before, or the first */
  readonly card = computed<number | null>(() => {
    const list = this.choices(), p = this.picked(), was = this.data()?.card?.id;
    if (p != null && list.some((c) => c.id === p)) return p;
    if (was != null && list.some((c) => c.id === was)) return was;
    return list[0]?.id ?? null;
  });
  readonly onLine = computed(() => fillCard(AUTOBILLER_PAGE.onLine, { card: this.data()?.card?.name ?? 'card' }));
  readonly since = computed(() => fillCard(AUTOBILLER_PAGE.since, { day: this.dayOf(this.data()?.since) }));
  readonly next = computed(() => { const d = this.data(); return d ? nextLine(d) : ''; });
  readonly why = computed(() => { const d = this.data(); return d ? offLine(d) : null; });
  readonly bankSaid = computed(() => { const d = this.data(); return d?.off?.why === 'failed' && d.off.note ? fillCard(AUTOBILLER_PAGE.bankSaid, { note: d.off.note }) : null; });
  readonly owe = computed(() => fillCard(AUTOBILLER_PAGE.owe, { owed: cents(this.data()?.owe) }));
  readonly offOwe = computed(() => fillCard(AUTOBILLER_PAGE.turnOffOwe, { owed: cents(this.data()?.owe) }));
  readonly authenticate = computed(() => fillCard(AUTOBILLER_PAGE.notAuthenticated, { min: money(balanceRules(null).minTopup) }));

  constructor() {
    privatePage(AUTOBILLER_PAGE.menu);
    afterNextRender(() => void this.start());
  }

  line(c: AutobillerCharge): string { return chargeLine(c); }
  cardLine(c: AutobillerCard): string { return cardLine(c); }
  offCharge(c: AutobillerCharge): string { return fillCard(AUTOBILLER_PAGE.turnOffCharge, { total: cents(c.total), day: chargeDay(c.due_on) }); }
  private dayOf(iso: string | null | undefined): string {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Brisbane' });
  }

  private async start(): Promise<void> {
    if (!(await this.session.member('/account/autobiller'))) return;
    // back from the bank's own page: finished now (Stripe's message finishes it too, once)
    const si = this.query.get('setup_intent');
    if (si && /^seti_[A-Za-z0-9_]+$/.test(si)) {
      this.checking.set(true);
      try {
        const r = await firstValueFrom(this.api.post<{ autobiller: AutobillerView }>('/api/autobiller', { op: 'checked', setupIntent: si }));
        this.data.set(r.autobiller);
        this.said.set(AUTOBILLER_PAGE.turnedOn);
      } catch (e) {
        this.error.set(errorText(e, AUTOBILLER_SAID.notChecked));
      } finally {
        this.checking.set(false);
      }
      this.location.replaceState('/account/autobiller');
      if (this.data()) return;
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<AutobillerView>('/api/autobiller')));
    } catch {
      this.failed.set(true);
    }
  }

  startChange(): void {
    this.picked.set(null);
    this.changing.set(true);
    this.said.set(null);
    this.error.set(null);
  }

  /** Turning it on, or changing its card: their bank checks the card first (its own page, if it wants one). */
  async turnOn(e: Event): Promise<void> {
    e.preventDefault();
    const d = this.data(), card = this.card();
    if (!d || card == null) return;
    const changing = d.on;
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ redirect?: string; autobiller?: AutobillerView }>('/api/autobiller', { op: 'on', card, agree: true, version: d.version }));
      if (r.redirect) { location.href = r.redirect; return; }
      if (r.autobiller) this.data.set(r.autobiller);
      this.changing.set(false);
      this.agree.set(false);
      this.said.set(changing ? fillCard(AUTOBILLER_PAGE.changed, { card: r.autobiller?.card?.name ?? '' }) : AUTOBILLER_PAGE.turnedOn);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async off(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ autobiller?: AutobillerView }>('/api/autobiller', { op: 'off' }));
      if (r.autobiller) this.data.set(r.autobiller); else await this.load();
      this.asking.set(false);
      this.said.set(AUTOBILLER_PAGE.turnedOff);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
