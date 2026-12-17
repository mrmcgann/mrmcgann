import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { Partner, PartnerKind } from '@/lib/types';
import { LEAD_WORDS, REFERRER_NOTE, consentText, isPostcode } from '@/lib/partners';
import { Api } from '../core/api';
import { Session, type Me } from '../core/session';
import { errorText } from '../core/errors';
import { Modal } from './modal';

/**
 * "Ask them to call me" (the first website's LeadForm): a signed-in member with a verified mobile agrees, in so many
 * words, to us passing their verified details to one named partner (POST /api/leads: the API sends their own verified
 * name, mobile and email, never what the page says, and keeps the exact consent words). Finance and insurance here.
 */
@Component({
  selector: 'tb-lead-form',
  imports: [RouterLink, Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (me(); as m) {
      @if (need(m); as n) {
        <tb-modal [title]="w.title(kind(), partner().name)" (closed)="closed.emit()">
          <p style="font-size:17px;line-height:1.5;margin:0">{{ n === 'signin' ? w.signIn : w.mobile(partner().name) }}</p>
          @if (n === 'signin') {
            <a class="btn btn-blue" routerLink="/signin" [queryParams]="{ next: here }">{{ w.signInButton }}</a>
            <a class="btn btn-soft" routerLink="/join" [queryParams]="{ next: here }">{{ w.joinButton }}</a>
          } @else {
            <a class="btn btn-blue" routerLink="/join" [queryParams]="{ step: m.missing[0] || 2, next: here }">{{ w.continueButton }}</a>
          }
          @if (partner().referral_url) { <p class="hint" style="margin:0">{{ w.direct(partner().name) }}</p> }
        </tb-modal>
      } @else {
        <tb-modal [title]="ref() ? w.sentTitle : w.title(kind(), partner().name)" (closed)="closed.emit()">
          @if (ref(); as r) {
            <p style="font-size:17px;line-height:1.5" data-testid="lead-sent">{{ w.sent(partner().name, kind()) }} {{ w.reference }} <b>{{ r }}</b>. {{ w.emailed }}</p>
            <button class="btn btn-blue" (click)="closed.emit()">{{ w.done }}</button>
          } @else {
            <form (submit)="send($event)" style="display:flex;flex-direction:column;gap:12px" novalidate data-testid="lead-form">
              @if (about()) { <div class="notice" style="font-size:14px"><b>{{ w.about }}</b> {{ about() }}</div> }
              <div class="rows" style="font-size:15px">
                <div><span class="muted">{{ w.name }}</span><b>{{ name(m) }}</b></div>
                <div><span class="muted">{{ w.mobileLabel }}</span><b>{{ m.profile?.mobile }}</b></div>
                <div><span class="muted">{{ w.email }}</span><b>{{ m.user?.email }}</b></div>
              </div>
              <label class="field"><span>{{ w.postcode(kind(), needPostcode()) }}</span>
                <input class="input" inputmode="numeric" maxlength="4" autocomplete="postal-code" [value]="postcode()" (input)="postcode.set(digits($any($event.target).value))" data-testid="lead-postcode" /></label>
              <label class="consent"><input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="lead-agree" /> <span>{{ consent() }}</span></label>
              <span class="hint" style="display:flex;gap:12px;flex-wrap:wrap">
                <a class="blue" routerLink="/privacy" target="_blank">{{ w.ourPrivacy }}</a>
                @if (partner().privacy_url; as u) { <a class="blue" [href]="u" target="_blank" rel="noopener noreferrer">{{ w.theirPrivacy(partner().name) }}</a> }
              </span>
              @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
              <button class="btn btn-blue" [disabled]="busy()" data-testid="lead-send">{{ busy() ? w.sending : w.send(kind()) }}</button>
              <p class="hint" style="margin:0">{{ note() }}</p>
            </form>
          }
        </tb-modal>
      }
    }
  `,
})
export class LeadForm implements OnInit {
  readonly partner = input.required<Partner>();
  readonly kind = input.required<PartnerKind>();
  readonly lotId = input<number | null>(null);
  /** what's sent with it (the loan or the cover), as the page has it */
  readonly details = input<Record<string, string | number>>({});
  /** what it's about: a listing's title, or what was typed */
  readonly about = input<string | null>(null);
  readonly needPostcode = input(false);
  readonly closed = output<void>();
  readonly w = LEAD_WORDS;
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  readonly here = inject(Router).url;
  readonly me = signal<Me | null>(null);
  readonly postcode = signal('');
  readonly agree = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');
  readonly ref = signal<string | null>(null);
  readonly consent = computed(() => consentText(this.partner(), !!this.about() || !!this.lotId()));
  readonly note = computed(() => REFERRER_NOTE[this.kind()]);

  async ngOnInit() {
    const m = await this.session.load();
    this.postcode.set(m.profile?.postcode || '');
    this.me.set(m);
  }

  /** what they still have to do first: sign in, or give their details and check their mobile */
  need(m: Me): 'signin' | 'mobile' | null {
    return !m.user ? 'signin' : m.missing.includes(2) || m.missing.includes(3) ? 'mobile' : null;
  }

  name(m: Me): string { return [m.profile?.first_name, m.profile?.last_name].filter(Boolean).join(' '); }

  digits(v: string): string { return v.replace(/\D/g, ''); }

  async send(e: Event) {
    e.preventDefault();
    const pc = this.postcode().trim();
    if ((this.needPostcode() || pc) && !isPostcode(pc)) { this.err.set(LEAD_WORDS.badPostcode); return; }
    if (!this.agree()) { this.err.set(LEAD_WORDS.tick); return; }
    this.busy.set(true);
    this.err.set('');
    try {
      const about = this.about();
      const r = await firstValueFrom(this.api.post<{ ref: string }>('/api/leads', {
        partnerId: this.partner().id, kind: this.kind(), lotId: this.lotId() ?? undefined, postcode: pc, consent: true,
        details: { ...this.details(), ...(about && !this.lotId() ? { vehicle: about } : {}) },
      }));
      this.ref.set(r.ref);
    } catch (x) {
      this.err.set(errorText(x) || LEAD_WORDS.failed);
    } finally {
      this.busy.set(false);
    }
  }
}
