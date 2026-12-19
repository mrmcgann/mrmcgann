import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Lot } from '@/lib/types';
import { money } from '@/lib/format';
import { ASKING_WORDS, saleLines } from '@/lib/buyWords';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { errorText } from '../core/errors';
import { WatchButton } from './watch-button';
import { ReportButton } from './report-button';
import type { LotMe } from './bid-panel';

/**
 * An asking-price listing's box (migration 64), the Trade Me Motors way: its price, and the seller's contact instead of
 * a bid box. Their number shows only to a signed-in member who asks for it (never in the page, which the edge keeps for
 * everyone), and "Email the seller" sends the message, the member's name and email to the seller, who replies direct.
 * The words are both websites' (ASKING_WORDS in src/lib/buyWords.ts).
 */
@Component({
  selector: 'tb-asking-box',
  imports: [WatchButton, ReportButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let l = lot();
    <div class="bidbox" data-testid="asking-box">
      <div class="big2">
        <div>
          <div class="k">{{ w.label }}</div>
          <div class="v" data-testid="asking-price">{{ money(l.asking_price ?? l.start_price) }}</div>
          @if (l.near_offer) { <div class="muted" style="font-size:15px;font-weight:600" data-testid="asking-near">{{ w.nearOffer }}</div> }
          @if (sale(); as s) {
            <div class="sale-line" data-testid="asking-was"><span class="was-price">{{ s.was }}</span>@if (s.off) {<span class="tag" style="background:var(--sun)">{{ s.off }}</span>}</div>
          }
        </div>
      </div>
      @if (listed() || sale()) {
        <div class="timeline">@if (listed()) {<span>{{ listed() }}</span>}@if (sale(); as s) {<span data-testid="asking-sale-ends">{{ s.ends }}</span>}</div>
      }
      @if (l.status !== 'live') {
        <div class="soft" style="background:var(--panel)"><b>{{ w.closed }}</b></div>
      } @else if (me()?.is_seller) {
        <div class="notice ok" data-testid="asking-own">{{ w.own }}</div>
      } @else {
        <div style="display:flex;flex-direction:column;gap:12px" data-testid="asking-contact">
          <b style="font-size:17px">{{ w.contact }}</b>
          @if (l.show_phone !== false) {
            <div style="display:flex;flex-direction:column;gap:6px">
              @if (phone(); as p) {
                <a class="btn btn-blue" [href]="'tel:' + p.tel" data-testid="asking-phone">{{ p.phone }}</a>
              } @else {
                <button type="button" class="btn btn-blue" (click)="showPhone()" [disabled]="phoneBusy()" data-testid="asking-show-phone">{{ phoneBusy() ? '…' : signedIn() ? w.phone : w.phoneSignIn }}</button>
              }
              <span class="hint" style="margin:0">{{ w.phoneNote }}</span>
              @if (phoneError()) { <div class="notice bad" role="alert">{{ phoneError() }}</div> }
            </div>
          } @else {
            <span class="muted" style="font-size:15px">{{ w.emailOnly }}</span>
          }
          <form (submit)="send($event)" style="display:flex;flex-direction:column;gap:10px" novalidate data-testid="asking-email">
            <label class="field"><span>{{ w.email }}</span>
              <textarea class="input" [value]="text()" (input)="text.set($any($event.target).value)" maxlength="2000" [placeholder]="w.emailHint" style="min-height:110px" data-testid="asking-message"></textarea>
              <span class="hint">{{ w.emailLead }}</span>
            </label>
            @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" [attr.role]="m.ok ? 'status' : 'alert'" data-testid="asking-sent">{{ m.text }}</div> }
            <button class="btn btn-dark" style="height:48px" [disabled]="busy() || (signedIn() && text().trim().length < 10)" data-testid="asking-send">
              {{ busy() ? 'Sending…' : signedIn() ? w.send : w.emailSignIn }}
            </button>
          </form>
        </div>
      }
      <tb-watch-button [lotId]="l.id" [title]="l.title" [watched]="me()?.watched ?? false" variant="button" (changed)="changed.emit()" />
    </div>
    <div class="soft" style="gap:6px" data-testid="asking-safe">
      <b style="font-size:17px">{{ w.safeTitle }}</b>
      <span class="muted" style="font-size:14px">{{ w.buying }}</span>
      <ul class="mlot-list" style="font-size:14px;margin:4px 0 0">@for (s of w.safety; track s) { <li>{{ s }}</li> }</ul>
      <tb-report-button [lotId]="l.id" />
    </div>
  `,
})
export class AskingBox {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly lot = input.required<Lot>();
  readonly me = input<LotMe | null>(null);
  /** "Listed 3 days ago", worked out once by the page */
  readonly listed = input('');
  readonly changed = output<void>();
  /** a store's sale (migration 67): the price it was for the 28 days before, how much off, and when the sale ends */
  readonly sale = computed(() => (this.lot().status === 'live' ? saleLines(this.lot()) : null));
  readonly w = ASKING_WORDS;
  readonly money = money;
  readonly phone = signal<{ phone: string; tel: string } | null>(null);
  readonly phoneBusy = signal(false);
  readonly phoneError = signal('');
  readonly text = signal('');
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  signedIn() { return this.session.hasCookie(); }

  private signIn() {
    return this.router.navigate(['/signin'], { queryParams: { next: `/lot/${this.lot().id}` }, fragment: 'bid' });
  }

  async showPhone() {
    if (!this.signedIn()) { await this.signIn(); return; }
    this.phoneBusy.set(true);
    this.phoneError.set('');
    try {
      const d = await firstValueFrom(this.api.get<{ phone: string; tel: string }>(`/api/lots/${this.lot().id}/phone`));
      this.phone.set({ phone: String(d.phone), tel: String(d.tel || '') });
    } catch (x) {
      if ((x as { status?: number }).status === 401) { await this.signIn(); return; }
      this.phoneError.set(errorText(x));
    } finally {
      this.phoneBusy.set(false);
    }
  }

  async send(e: Event) {
    e.preventDefault();
    if (!this.signedIn()) { await this.signIn(); return; }
    this.busy.set(true);
    this.msg.set(null);
    try {
      await firstValueFrom(this.api.post(`/api/lots/${this.lot().id}/enquiry`, { message: this.text() }));
      this.msg.set({ ok: true, text: ASKING_WORDS.sent });
      this.text.set('');
    } catch (x) {
      if ((x as { status?: number }).status === 401) { await this.signIn(); return; }
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
