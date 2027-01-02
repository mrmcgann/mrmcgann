import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SAVED_CARDS_PAGE, cardFunding, cardLine, fillCard, type SavedCard, type SavedCards } from '@/lib/savedCards';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { AccountNav } from '../../shared/account-nav';

/** GET /api/cards: the member's saved cards (the one used last first), how many they can save, and whether one can be added now. */
export interface CardsView extends SavedCards { adding: boolean; /** the card AutoPay charges, while it's on (migration 133) */ autopay?: number | null }

/**
 * Saved cards (/account/cards; migration 132), the way the reference site keeps a member's Payment methods: each card by its brand,
 * last four digits and expiry (Stripe keeps the card itself), adding one on Stripe's own page (it comes back here with
 * ?saved=, checked by the API: Stripe's message keeps it too), and removing one, asked on the page.
 */
@Component({
  selector: 'tb-saved-cards',
  imports: [RouterLink, AccountNav],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sc{display:flex;flex-direction:column;gap:22px;min-width:0}
    .sc-list{display:flex;flex-direction:column;gap:10px}
    .sc-row{display:grid;grid-template-columns:72px minmax(0,1fr) auto;gap:16px;align-items:center;padding:14px 16px;border-radius:18px;background:var(--panel);--field:#FFFFFF}
    .sc-face{width:72px;height:46px;border-radius:9px;background:linear-gradient(135deg,var(--blueberry),var(--blue));color:#fff;display:flex;align-items:flex-end;justify-content:flex-end;
      padding:6px 8px;font-size:12px;font-weight:800;letter-spacing:.02em;box-sizing:border-box}
    .sc-face.mastercard{background:linear-gradient(135deg,var(--tangerine),var(--coral));color:var(--ink)}
    .sc-face.amex{background:linear-gradient(135deg,var(--blueberry),var(--navy))}
    .sc-face.gone{background:var(--line);color:var(--ink2)}
    .sc-what{display:flex;flex-direction:column;gap:3px;min-width:0}
    .sc-what b{font-size:16px}
    .sc-what span{font-size:14px}
    .sc-soon{color:var(--urgent);font-weight:700}
    .sc-bad{color:var(--berry-ink);font-weight:700}
    .sc-ask{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding-top:10px;border-top:1px solid var(--line)}
    .sc-ask span{flex:1 1 240px}
    .sc-add{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
    .sc-facts{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px;max-width:72ch}
    @media (max-width:520px){.sc-row{grid-template-columns:56px minmax(0,1fr)}.sc-face{width:56px;height:36px;font-size:10px}.sc-row>button{grid-column:2;justify-self:start}}
  `,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="cards" [profile]="session.me()?.profile ?? null" />
        <div class="sc" data-testid="cards-page">
          <div style="display:flex;flex-direction:column;gap:8px">
            <h1 class="d2">{{ w.title }}</h1>
            <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
          </div>
          @if (checking()) { <div class="notice" role="status" data-testid="cards-checking">{{ w.checking }}</div> }
          @if (said(); as s) { <div class="notice ok" role="status" data-testid="cards-said">{{ s }}</div> }
          @if (error(); as e) { <div class="notice bad" role="alert" data-testid="cards-error">{{ e }}</div> }
          @if (failed()) {
            <div class="empty" data-testid="cards-failed"><span class="muted">{{ w.notSaved }}</span><button type="button" class="btn btn-dark" (click)="load()">Try again</button></div>
          } @else if (!data()) {
            <p class="muted">Loading…</p>
          } @else {
            @let d = data()!;
            @if (d.cards.length) {
              <div class="sc-list" data-testid="cards-list">
                @for (c of d.cards; track c.id) {
                  <div class="sc-row" [attr.data-testid]="'card-' + c.id">
                    <span class="sc-face" [class.mastercard]="c.brand === 'mastercard'" [class.amex]="c.brand === 'amex'" [class.gone]="c.state === 'expired'" aria-hidden="true">{{ c.last4 }}</span>
                    <span class="sc-what">
                      <b>{{ c.name }}</b>
                      <span [class.sc-soon]="c.state === 'expiring'" [class.sc-bad]="c.state === 'expired'" [attr.data-testid]="'card-line-' + c.id">{{ line(c) }}@if (funding(c)) { · {{ funding(c) }}}</span>
                      @if (d.autopay === c.id) { <span class="muted" [attr.data-testid]="'card-autopay-' + c.id"><a class="blue" routerLink="/account/autopay">{{ w.autopay }}</a></span> }
                    </span>
                    <button type="button" class="btn btn-soft" (click)="asking.set(c.id)" [attr.aria-expanded]="asking() === c.id" [attr.data-testid]="'card-remove-' + c.id">{{ w.remove }}</button>
                    @if (asking() === c.id) {
                      <div class="sc-ask" role="alert" [attr.data-testid]="'card-ask-' + c.id">
                        <span><b>{{ removeAsk(c) }}</b>&ngsp;<span class="muted">{{ d.autopay === c.id ? w.removeAutoPay + ' ' : '' }}{{ w.removeLead }}</span></span>
                        <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="remove(c)" [attr.data-testid]="'card-remove-yes-' + c.id">{{ busy() ? w.removing : w.removeYes }}</button>
                        <button type="button" class="btn btn-soft" (click)="asking.set(null)">{{ w.keepIt }}</button>
                      </div>
                    }
                  </div>
                }
              </div>
            } @else {
              <p class="muted" style="margin:0" data-testid="cards-none">{{ w.none }}</p>
            }
            @if (!d.adding) {
              <div class="notice" data-testid="cards-off">{{ w.off }}</div>
            } @else if (d.cards.length >= d.max) {
              <p class="muted" style="margin:0" data-testid="cards-full">{{ full(d.max) }}</p>
            } @else {
              <div class="sc-add">
                <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="add()" data-testid="cards-add">{{ adding() ? w.adding : w.add }}</button>
                <span class="hint" style="margin:0">{{ w.addWeb }}</span>
              </div>
            }
            <ul class="sc-facts muted">
              <li>{{ w.keep }}</li>
              <li>{{ w.own }}</li>
              <li>{{ w.reminder }}</li>
              <li>{{ w.wallets }}</li>
            </ul>
            <a class="blue" routerLink="/account/balance" style="font-weight:700;align-self:flex-start">Your balance ›</a>
          }
        </div>
      </div>
    </div>
  `,
})
export class SavedCardsPage {
  private readonly api = inject(Api);
  private readonly location = inject(Location);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly session = inject(Session);
  readonly w = SAVED_CARDS_PAGE;
  readonly data = signal<CardsView | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly checking = signal(false);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  /** which card's removal is being asked on the page */
  readonly asking = signal<number | null>(null);
  readonly count = computed(() => this.data()?.cards.length ?? 0);

  constructor() {
    privatePage(SAVED_CARDS_PAGE.menu);
    afterNextRender(() => void this.start());
  }

  line(c: SavedCard): string { return cardLine(c); }
  funding(c: SavedCard): string { return cardFunding(c.funding); }
  removeAsk(c: SavedCard): string { return fillCard(SAVED_CARDS_PAGE.removeAsk, { card: c.name ?? '' }); }
  full(max: number): string { return fillCard(SAVED_CARDS_PAGE.full, { max }); }

  private async start(): Promise<void> {
    if (!(await this.session.member('/account/cards'))) return;
    // back from Stripe's page: kept now (Stripe's message keeps it too, once)
    const sid = this.query.get('saved');
    if (sid && /^cs_[A-Za-z0-9_]+$/.test(sid)) {
      this.checking.set(true);
      try {
        const d = await firstValueFrom(this.api.post<{ card?: SavedCard }>('/api/cards', { op: 'added', sessionId: sid }));
        if (d.card?.name) this.said.set(fillCard(SAVED_CARDS_PAGE.added, { card: d.card.name }));
      } catch (e) {
        this.error.set(errorText(e, SAVED_CARDS_PAGE.notSaved));
      } finally {
        this.checking.set(false);
      }
      this.location.replaceState('/account/cards');
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<CardsView>('/api/cards')));
    } catch {
      this.failed.set(true);
    }
  }

  /** Stripe's own page in setup mode (or, in test mode without Stripe, a test card saved at once). */
  async add(): Promise<void> {
    this.busy.set(true);
    this.adding.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ url?: string; added?: boolean; card?: SavedCard }>('/api/cards', { op: 'add', back: '/account/cards' }));
      if (d.url) { location.href = d.url; return; }
      if (d.card?.name) this.said.set(fillCard(SAVED_CARDS_PAGE.added, { card: d.card.name }));
      await this.load();
    } catch (e) {
      this.error.set(errorText(e, SAVED_CARDS_PAGE.notSaved));
    } finally {
      this.busy.set(false);
      this.adding.set(false);
    }
  }

  async remove(c: SavedCard): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.said.set(null);
    try {
      await firstValueFrom(this.api.post('/api/cards', { op: 'remove', id: c.id }));
      this.asking.set(null);
      this.said.set(fillCard(SAVED_CARDS_PAGE.removed, { card: c.name ?? '' }));
      await this.load();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
