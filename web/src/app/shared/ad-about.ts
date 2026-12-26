import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AD_OPTIONS, AD_REPORT_NOTE_MAX, AD_REPORT_REASONS, adWhy } from '@/lib/adOptions';
import type { AdChosen, AdSpot, Banner } from '@/lib/ads';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { Modal } from './modal';

let made = 0;

/**
 * An ad's options on the website, as the apps have them (migration 121; register section 69): "About this ad", opened
 * from the button beside every banner and native ad. Why it's there (adWhy(): one of ours, a spot a business booked by
 * the day or the week, views shared with other ads, or what a campaign was aimed at; and for a business's Deal Booster,
 * migration 149, why it's this person's, `chosen`), what advertisers never learn, the way to turn off ads based on what
 * they look at (Recently viewed), and reporting it, logged in or not: POST /api/ads/report (ad_complain(), at most 10 an
 * hour from one network), which our team sees in the queue (the kind "adcomplaint") and deals with from Admin, Ads.
 */
@Component({
  selector: 'tb-ad-about',
  imports: [Modal, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ab-why{display:flex;flex-direction:column;gap:8px}
    .ab-h{font-size:17px;font-weight:800;letter-spacing:-0.01em}
    .ab-form{display:flex;flex-direction:column;gap:14px}
    .ab-form fieldset{border:0;padding:0;margin:0;min-width:0}
    .ab-form legend{font-weight:700;margin-bottom:8px;padding:0}
  `,
  template: `
    <tb-modal [title]="w.title" [described]="id" (closed)="closed.emit()">
      <div class="ab-why" [id]="id">
        <h3 class="ab-h">{{ w.whyTitle }}</h3>
        <p data-testid="ad-about-why">{{ why() }}</p>
        <p class="muted" data-testid="ad-about-never">{{ w.never }}</p>
        <p class="muted" data-testid="ad-about-personal">{{ w.personal }} <a routerLink="/account/recently-viewed" fragment="ads" (click)="closed.emit()" data-testid="ad-about-switch">{{ w.personalLink }}</a></p>
      </div>
      <h3 class="ab-h">{{ w.report }}</h3>
      @if (sent()) {
        <div class="notice ok" role="status" data-testid="ad-about-sent">{{ w.sent }}</div>
        <button type="button" class="btn btn-soft" (click)="closed.emit()" data-testid="ad-about-close">{{ w.close }}</button>
      } @else {
        <form class="ab-form" (submit)="send($event)" novalidate data-testid="ad-about-form">
          <p class="muted">{{ w.reportLede }}</p>
          <fieldset class="choice">
            <legend>{{ w.reasonsTitle }}</legend>
            @for (r of reasons; track r[0]) {
              <label [class.on]="reason() === r[0]" [attr.data-testid]="'ad-about-reason-' + r[0]">
                <input type="radio" [name]="id + '-reason'" [value]="r[0]" [checked]="reason() === r[0]" (change)="pick(r[0])" />
                <span>{{ r[1] }}</span>
              </label>
            }
          </fieldset>
          <label class="field"><span>{{ w.note }}</span>
            <textarea class="input" rows="3" [attr.maxlength]="max" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="ad-about-note"></textarea>
          </label>
          @if (err()) { <div class="notice bad" role="alert" data-testid="ad-about-error">{{ err() }}</div> }
          <button class="btn btn-blue" [disabled]="busy()" data-testid="ad-about-send">{{ busy() ? w.sending : w.send }}</button>
          <button type="button" class="btn btn-soft" (click)="closed.emit()" data-testid="ad-about-close">{{ w.close }}</button>
        </form>
      }
    </tb-modal>
  `,
})
export class AdAbout {
  readonly banner = input.required<Banner>();
  readonly spot = input.required<AdSpot>();
  /** why a business's Deal Booster is this person's (adChosen()), when it is one */
  readonly chosen = input<AdChosen | null>(null);
  readonly closed = output<void>();
  private readonly api = inject(Api);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  readonly w = AD_OPTIONS;
  readonly reasons = AD_REPORT_REASONS;
  readonly max = AD_REPORT_NOTE_MAX;
  /** what describes the dialog: why the ad's there, read out with its title */
  readonly id = `ad-about-${++made}`;
  readonly why = computed(() => adWhy(this.banner(), this.chosen()));
  readonly reason = signal<string | null>(null);
  readonly note = signal('');
  readonly busy = signal(false);
  readonly sent = signal(false);
  readonly err = signal('');

  pick(r: string) {
    this.reason.set(r);
    this.err.set('');
  }

  async send(e: Event) {
    e.preventDefault();
    const reason = this.reason();
    if (!reason) { this.err.set(this.w.pick); return; }
    if (this.busy()) return;
    this.busy.set(true);
    this.err.set('');
    try {
      const note = this.note().trim();
      await firstValueFrom(this.api.post('/api/ads/report', { id: this.banner().id, s: this.spot(), reason, ...(note ? { note } : {}) }));
      this.sent.set(true);
      // the form's gone, so the keyboard goes on to the way out
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-testid="ad-about-close"]')?.focus(), { injector: this.injector });
    } catch (x) {
      this.err.set(errorText(x, this.w.failed));
    } finally {
      this.busy.set(false);
    }
  }
}
