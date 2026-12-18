import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NEWSLETTER_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

interface NewsletterSettings { enabled?: boolean; weekday?: number; hour?: number; [k: string]: unknown }
interface NewsletterData { settings: NewsletterSettings; members: number; title: string; body: string }

/**
 * Newsletter (/admin/newsletter = GET /api/admin/newsletter): when the weekly email goes (settings "newsletter"), this
 * week's exactly as it would go now, and sending it now (newsletter-send). Only members who ticked "News and featured
 * listings" get it.
 */
@Component({
  selector: 'tb-admin-newsletter',
  imports: [StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      <p class="muted" style="margin:0">{{ w.lede(d.members) }}</p>
      @if (notice(); as n) { <div class="notice ok" role="status" data-testid="newsletter-notice">{{ n }}</div> }
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="newsletter-settings">
        <label class="checkrow" style="font-weight:600"><input type="checkbox" [checked]="enabled()" (change)="enabled.set($any($event.target).checked)" data-testid="newsletter-on" />{{ w.every }}</label>
        <div class="grid2">
          <label class="field"><span>{{ w.day }}</span>
            <select class="input" [value]="weekday()" (change)="weekday.set(+$any($event.target).value)" data-testid="newsletter-day">
              @for (d of w.days; track d; let i = $index) { <option [value]="i" [selected]="i === weekday()">{{ d }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ w.hour }}</span>
            <select class="input" [value]="hour()" (change)="hour.set(+$any($event.target).value)" data-testid="newsletter-hour">
              @for (h of hours; track h) { <option [value]="h" [selected]="h === hour()">{{ w.hourLabel(h) }}</option> }
            </select>
          </label>
        </div>
        <span class="pill-row" style="align-items:center">
          <button type="button" class="btn btn-dark" style="height:44px" [disabled]="saving()" (click)="save(d.settings)" data-testid="newsletter-save">{{ saving() ? w.saving : w.save }}</button>
          @if (said(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status">{{ s.text }}</span> }
        </span>
      </div>
      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px">
        <h2 style="font-size:22px;font-weight:800">{{ w.preview(d.title) }}</h2>
        <pre style="white-space:pre-wrap;font-size:13px;background:var(--panel);padding:16px;border-radius:14px;margin:0;overflow-wrap:anywhere" data-testid="newsletter-preview">{{ d.body }}</pre>
        <span><tb-staff-action action="newsletter-send" [label]="w.send" tone="blue" [confirmText]="w.sendConfirm(d.members)" testid="newsletter-send" (done)="sent($event)" /></span>
      </div>
    }
  `,
})
export class AdminNewsletterPage {
  private readonly api = inject(Api);
  readonly w = NEWSLETTER_PAGE;
  readonly hours = Array.from({ length: 24 }, (_, h) => h);
  readonly page = staffData(() => firstValueFrom(this.api.get<NewsletterData>('/api/admin/newsletter')));
  readonly enabled = signal(false);
  readonly weekday = signal(4);
  readonly hour = signal(17);
  readonly saving = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);
  readonly notice = signal<string | null>(null);

  constructor() {
    privatePage(`${NEWSLETTER_PAGE.title} · Admin`);
    // the form starts from what's saved (and again after each load)
    effect(() => {
      const s = this.page.data()?.settings;
      if (!s) return;
      this.enabled.set(!!s.enabled);
      this.weekday.set(typeof s.weekday === 'number' ? s.weekday : 4);
      this.hour.set(typeof s.hour === 'number' ? s.hour : 17);
    });
    void this.page.load();
  }

  async save(current: NewsletterSettings): Promise<void> {
    this.saving.set(true);
    this.said.set(null);
    try {
      await firstValueFrom(this.api.post('/api/admin/settings', { key: 'newsletter', value: { ...current, enabled: this.enabled(), weekday: this.weekday(), hour: this.hour() } }));
      this.said.set({ ok: true, text: this.w.saved });
      void this.page.load();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.saving.set(false);
    }
  }

  sent(answer: unknown): void {
    const n = Number((answer as { queued?: unknown } | null)?.queued) || 0;
    this.notice.set(this.w.sent(n));
  }
}
